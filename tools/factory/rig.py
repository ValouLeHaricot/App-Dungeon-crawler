"""Chargement d'un héros Meshy riggé et habillage par des pièces d'équipement non riggées.

Tout est calculé en espace monde, scène en pose de repos. Les pièces d'équipement reçoivent les poids
de déformation du corps (Data Transfer, face la plus proche interpolée) puis un modificateur Armature :
elles suivent donc la déformation du corps au lieu d'être attachées à un seul os.
"""
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

# Mots-clés (minuscules) de reconnaissance des os du héros.
REQUIRED_BONES = {
    "tête": ("head",),
    "torse": ("spine", "chest"),
    "jambes": ("leg", "thigh"),
}

# Emplacement d'équipement selon le préfixe du nom de fichier.
SLOT_BY_PREFIX = {"casque": "head", "plastron": "torso", "epee": "hand_r", "bouclier": "hand_l"}

# Os d'ancrage par emplacement : mots-clés, et mot-clé de côté facultatif.
ANCHORS = {
    "head": (("head",), None),
    "torso": (("spine", "chest"), None),
    "hand_r": (("hand",), "right"),
    "hand_l": (("hand",), "left"),
}
# Taille cible (plus grande dimension) en fraction de la hauteur du corps, pour les pièces tenues en main ;
# pour la tête et le torse, la cible est la taille de la région du corps concernée.
HELD_SIZE = {"hand_r": 0.5, "hand_l": 0.3}
# Une pièce dont la taille s'écarte de plus de ce facteur de la cible est jugée à une autre échelle.
SIZE_TOLERANCE = 2.0


class RigError(Exception):
    """Entrée 3D inutilisable (squelette inattendu, pièce impossible à recaler)."""


def _clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _match(name: str, keywords) -> bool:
    low = name.lower()
    return any(k in low for k in keywords)


def _world_vertices(obj: bpy.types.Object) -> list:
    return [obj.matrix_world @ v.co for v in obj.data.vertices]


def _bbox(points) -> tuple:
    lo = Vector((min(p[i] for p in points) for i in range(3)))
    hi = Vector((max(p[i] for p in points) for i in range(3)))
    return lo, hi


def _max_dim(box) -> float:
    return max(box[1] - box[0])


def _overlaps(a, b) -> bool:
    return all(min(a[1][i], b[1][i]) > max(a[0][i], b[0][i]) for i in range(3))


def load_body(glb: Path) -> tuple:
    """Charge le héros ; retourne (maillage, armature). Vide la scène au préalable."""
    glb = Path(glb)
    _clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(glb))
    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if not armatures:
        objets = ", ".join(sorted(o.name for o in bpy.context.scene.objects)) or "aucun"
        raise RigError(f"{glb.name} : aucune armature trouvée (objets présents : {objets} ; os trouvés : aucun)")
    armature = armatures[0]
    bones = [b.name for b in armature.data.bones]
    missing = [part for part, kws in REQUIRED_BONES.items() if not any(_match(b, kws) for b in bones)]
    if missing:
        raise RigError(
            f"{glb.name} : os non reconnus pour {', '.join(missing)} ; os trouvés : {', '.join(bones) or 'aucun'}"
        )
    meshes = [
        o for o in bpy.context.scene.objects
        if o.type == "MESH" and any(m.type == "ARMATURE" and m.object == armature for m in o.modifiers)
    ]
    if not meshes:
        raise RigError(f"{glb.name} : aucun maillage déformé par l'armature ; os trouvés : {', '.join(bones)}")
    body = max(meshes, key=lambda o: len(o.data.vertices))
    return body, armature


def _slot_for(glb: Path) -> str:
    stem = glb.stem.lower()
    for prefix, slot in SLOT_BY_PREFIX.items():
        if stem.startswith(prefix):
            return slot
    raise RigError(
        f"{glb.name} : emplacement d'équipement inconnu ; le nom doit commencer par "
        f"{', '.join(SLOT_BY_PREFIX)}"
    )


def _import_piece(glb: Path) -> bpy.types.Object:
    """Importe la pièce, met sa géométrie en espace monde, ne garde qu'un seul maillage."""
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(glb))
    bpy.context.view_layer.update()
    new = [o for o in bpy.context.scene.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    if not meshes or not any(len(o.data.vertices) for o in meshes):
        raise RigError(f"{glb.name} : aucun maillage dans la pièce d'équipement")
    for o in meshes:
        world = o.matrix_world.copy()
        o.parent = None
        o.data.transform(world)
        o.matrix_world = Matrix.Identity(4)
    for o in new:
        if o not in meshes:
            bpy.data.objects.remove(o, do_unlink=True)
    if len(meshes) > 1:
        with bpy.context.temp_override(object=meshes[0], active_object=meshes[0], selected_editable_objects=meshes):
            bpy.ops.object.join()
    return meshes[0]


def _anchor_region(body, armature, slot):
    """Boîte englobante (monde, repos) des sommets du corps dont l'os dominant est l'os d'ancrage."""
    keywords, side = ANCHORS[slot]
    names = {
        g.index: g.name for g in body.vertex_groups
        if _match(g.name, keywords) and (side is None or side in g.name.lower())
    }
    points = []
    for v in body.data.vertices:
        if v.groups:
            top = max(v.groups, key=lambda g: g.weight)
            if top.group in names:
                points.append(body.matrix_world @ v.co)
    if not points:
        raise RigError(
            f"aucun sommet du corps rattaché à l'os d'ancrage ({'/'.join(keywords)}"
            f"{', côté ' + side if side else ''}) ; os trouvés : {', '.join(b.name for b in armature.data.bones)}"
        )
    return _bbox(points)


def _realign(piece, region, body_height: float, slot: str, name: str) -> None:
    """Recale la pièce (échelle uniforme + translation) sur la région d'ancrage si elle est à côté."""
    box = _bbox(_world_vertices(piece))
    size = _max_dim(box)
    if size <= 1e-9:
        raise RigError(f"{name} : pièce de taille nulle, recalage impossible")
    target = HELD_SIZE[slot] * body_height if slot in HELD_SIZE else _max_dim(region)
    margin = Vector((0.25 * _max_dim(region),) * 3)
    near = (region[0] - margin, region[1] + margin)
    ratio = size / target
    if _overlaps(box, near) and 1 / SIZE_TOLERANCE <= ratio <= SIZE_TOLERANCE:
        return
    scale = target / size
    center = (box[0] + box[1]) / 2
    destination = (region[0] + region[1]) / 2
    piece.data.transform(Matrix.Translation(destination) @ Matrix.Scale(scale, 4) @ Matrix.Translation(-center))
    piece.data.update()
    bpy.context.view_layer.update()
    if not _overlaps(_bbox(_world_vertices(piece)), region):
        raise RigError(f"{name} : recalage impossible, la pièce ne recoupe pas le corps")


def _transfer_weights(piece, body) -> None:
    for g in body.vertex_groups:
        piece.vertex_groups.new(name=g.name)
    mod = piece.modifiers.new("PoidsDuCorps", "DATA_TRANSFER")
    mod.object = body
    mod.use_vert_data = True
    mod.data_types_verts = {"VGROUP_WEIGHTS"}
    mod.vert_mapping = "POLYINTERP_NEAREST"
    mod.layers_vgroup_select_src = "ALL"
    mod.layers_vgroup_select_dst = "NAME"
    mod.mix_mode = "REPLACE"
    mod.mix_factor = 1.0
    with bpy.context.temp_override(object=piece, active_object=piece):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def attach_equipment(body: bpy.types.Object, armature: bpy.types.Object, glb: Path) -> bpy.types.Object:
    """Importe une pièce d'équipement, la recale si besoin, lui copie les poids du corps et la lie à l'armature."""
    glb = Path(glb)
    slot = _slot_for(glb)
    previous_pose = armature.data.pose_position
    armature.data.pose_position = "REST"
    try:
        bpy.context.view_layer.update()
        piece = _import_piece(glb)
        piece.name = glb.stem
        region = _anchor_region(body, armature, slot)
        body_box = _bbox([body.matrix_world @ v.co for v in body.data.vertices])
        body_height = body_box[1].z - body_box[0].z
        _realign(piece, region, body_height, slot, glb.name)
        _transfer_weights(piece, body)
        piece.parent = armature
        piece.matrix_parent_inverse = armature.matrix_world.inverted()
        piece.modifiers.new("Armature", "ARMATURE").object = armature
    finally:
        armature.data.pose_position = previous_pose
        bpy.context.view_layer.update()
    return piece
