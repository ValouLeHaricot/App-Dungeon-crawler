"""Fixtures procédurales (bpy) pour les tests de la fabrique, et mesures utilisées par les tests.

Les générateurs de GLB n'ont pas d'effet durable sur la scène courante : ils construisent leurs
objets, les exportent seuls (sélection), puis les suppriment. On peut donc les appeler au milieu
d'un test sans invalider le corps déjà chargé.
"""
import math
import tempfile
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

BODY_HEIGHT = 1.8
BODY_RADIUS = 0.2
ARM_Z = 1.3          # hauteur des bras
ARM_START, ARM_END = 0.15, 1.5   # les bras (|x|) partent du torse ; très longs pour porter une épée entière
# (nom, tête, queue, parent, connecté) — "LegRoot" porte le mot-clé « leg » exigé par load_body.
BONES = [
    ("LegRoot", (0, 0, 0.0), (0, 0, 0.9), None, False),
    ("Spine", (0, 0, 0.9), (0, 0, 1.5), "LegRoot", True),
    ("Head", (0, 0, 1.5), (0, 0, 1.8), "Spine", True),
    ("RightArm", (0.2, 0, ARM_Z), (0.55, 0, ARM_Z), "Spine", False),
    ("RightHand", (0.55, 0, ARM_Z), (ARM_END, 0, ARM_Z), "RightArm", True),
    ("LeftArm", (-0.2, 0, ARM_Z), (-0.55, 0, ARM_Z), "Spine", False),
    ("LeftHand", (-0.55, 0, ARM_Z), (-ARM_END, 0, ARM_Z), "LeftArm", True),
]


def reset_scene() -> None:
    """Scène totalement vide (appelée au début de chaque test)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _tmp_glb(name: str) -> Path:
    return Path(tempfile.mkdtemp(prefix="fabrique_")) / name


def _link(obj: bpy.types.Object) -> None:
    bpy.context.scene.collection.objects.link(obj)


def _export_only(objs: list, path: Path, animations: bool = False) -> None:
    """Exporte uniquement `objs`, puis les retire de la scène avec leurs données."""
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True,
        export_animations=animations, export_apply=False,
    )
    datas = [o.data for o in objs]
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for d in datas:
        if isinstance(d, bpy.types.Mesh):
            bpy.data.meshes.remove(d)
        elif isinstance(d, bpy.types.Armature):
            bpy.data.armatures.remove(d)
    for act in list(bpy.data.actions):
        if act.users == 0:
            bpy.data.actions.remove(act)


def _add_cylinder(bm, radius: float, z0: float, z1: float, rings: int, seg: int = 16, matrix=None) -> None:
    """Ajoute un cylindre fermé d'axe z (transformé par `matrix` si donnée) à `bm`."""
    matrix = matrix or Matrix.Identity(4)
    grid = []
    for i in range(rings + 1):
        z = z0 + (z1 - z0) * i / rings
        grid.append([bm.verts.new(matrix @ Vector((radius * math.cos(2 * math.pi * k / seg),
                                                   radius * math.sin(2 * math.pi * k / seg), z)))
                     for k in range(seg)])
    for i in range(rings):
        for k in range(seg):
            bm.faces.new((grid[i][k], grid[i][(k + 1) % seg], grid[i + 1][(k + 1) % seg], grid[i + 1][k]))
    bm.faces.new(grid[0][::-1])
    bm.faces.new(grid[-1])


def _finish(bm, name: str) -> bpy.types.Mesh:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def _cylinder_mesh(name: str, radius: float, z0: float, z1: float, rings: int, seg: int = 16,
                   matrix=None) -> bpy.types.Mesh:
    bm = bmesh.new()
    _add_cylinder(bm, radius, z0, z1, rings, seg, matrix)
    return _finish(bm, name)


def _along_x(side: int, z: float = ARM_Z) -> Matrix:
    """Matrice qui couche l'axe z du cylindre sur l'axe x (côté +1 ou -1), à la hauteur `z`."""
    return Matrix.Translation((0, 0, z)) @ Matrix.Rotation(math.radians(90 * side), 4, "Y")


def _body_mesh() -> bpy.types.Mesh:
    bm = bmesh.new()
    _add_cylinder(bm, BODY_RADIUS, 0.0, BODY_HEIGHT, rings=18)
    for side in (1, -1):
        _add_cylinder(bm, 0.05, ARM_START, ARM_END, rings=27, matrix=_along_x(side))
    return _finish(bm, "Body")


def _weights_for_z(z: float) -> dict:
    if z <= 0.8:
        return {"LegRoot": 1.0}
    if z < 1.0:
        t = (z - 0.8) / 0.2
        return {"LegRoot": 1 - t, "Spine": t}
    if z <= 1.4:
        return {"Spine": 1.0}
    if z < 1.6:
        t = (z - 1.4) / 0.2
        return {"Spine": 1 - t, "Head": t}
    return {"Head": 1.0}


def _arm_weights(ax: float) -> dict:
    """Poids d'un sommet de bras à la distance `ax` de l'axe du corps (côté choisi par l'appelant)."""
    if ax < 0.3:
        t = (ax - 0.2) / 0.1
        return {"Spine": 1 - t, "ARM": t}
    if ax <= 0.5:
        return {"ARM": 1.0}
    if ax < 0.6:
        t = (ax - 0.5) / 0.1
        return {"ARM": 1 - t, "HAND": t}
    return {"HAND": 1.0}


FIST_FINGERS = (("Index", -0.03), ("Pinky", 0.03))    # doigts du poing de test (côté pouce : -Y, l'avant)
PHALANX = 0.03
CURL_DEG = 70


# Actions du bras gauche (option `arm_actions`) : rotations monde (axe, degrés) appliquées à un os
# dont le parent reste au repos, aux images 1 et 10. Bras baissé le long du corps (Ry -90° amène -X
# sur -Z), puis tourné sur lui-même de τ autour de la verticale : « marche » τ = 70° → 80°,
# « garde » τ = -40° → -30° (deux torsions différentes, comme Walking et Idle_11 sur le héros Meshy).
# « coude » (avec `forearm`) : avant-bras plié de 60° vers l'avant, bras au repos.
ARM_DOWN = (("Y", -90.0),)
ARM_ACTIONS = {
    "marche": ("LeftArm", ((("Z", 70.0),) + ARM_DOWN, (("Z", 80.0),) + ARM_DOWN)),
    "garde": ("LeftArm", ((("Z", -40.0),) + ARM_DOWN, (("Z", -30.0),) + ARM_DOWN)),
    "coude": ("LeftForeArm", ((), (("Z", 60.0),))),
    # « vrille » : bras baissé qui tourne sur lui-même de 110° pendant l'action (de τ = -40° à 70°).
    "vrille": ("LeftArm", ((("Z", -40.0),) + ARM_DOWN, (("Z", 70.0),) + ARM_DOWN)),
    # « parade » (avec `forearm`) : avant-bras levé à la verticale devant l'épaule (Ry 90° amène -X sur
    # +Z), puis torse tourné de 40° vers la droite de l'écran (Rz), le bras suivant le torse.
    "parade": (("Spine", ((), (("Z", 40.0),))),
               ("LeftForeArm", ((("Y", 90.0),), (("Z", 40.0), ("Y", 90.0))))),
}
ELBOW_X = -0.375     # coude gauche de l'option `forearm`


def _world_rotation(turns) -> Matrix:
    """Produit des rotations monde (axe, degrés), appliquées de droite à gauche."""
    m = Matrix.Identity(3)
    for axis, deg in turns:
        m = m @ Matrix.Rotation(math.radians(deg), 3, axis)
    return m


def _key_arm_actions(arm, prefix: str, names) -> None:
    """Une action par nom de ARM_ACTIONS, rangées en pistes NLA (exportées toutes). Une action peut
    animer plusieurs os (parents d'abord) : la rotation monde d'un os s'entend alors avec celle de son
    plus proche ancêtre animé."""
    ad = arm.animation_data
    for name in names:
        entries = ARM_ACTIONS[name]
        if isinstance(entries[0], str):
            entries = (entries,)
        ad.action = bpy.data.actions.new(name)
        turned = {}
        for bone, keys in entries:
            pb = arm.pose.bones[prefix + bone]
            rest = pb.bone.matrix_local.to_3x3()
            ancestor = next((p.name for p in pb.parent_recursive if p.name in turned), None)
            pb.rotation_mode = "QUATERNION"
            turned[pb.name] = [_world_rotation(turns) for turns in keys]
            for i, (frame, world) in enumerate(zip((1, 10), turned[pb.name])):
                parent = turned[ancestor][i] if ancestor else Matrix.Identity(3)
                pb.rotation_quaternion = (rest.inverted() @ parent.inverted() @ world @ rest).to_quaternion()
                pb.keyframe_insert("rotation_quaternion", frame=frame)
            pb.rotation_quaternion = (1, 0, 0, 0)
        track = ad.nla_tracks.new()
        track.strips.new(name, 1, ad.action)
    ad.action = None


def _drop_arm(bone, prefix: str, degrees: float):
    """Os de bras ou de main (doigts compris) tourné vers le bas de `degrees` autour de son épaule."""
    name, head, tail, parent, connected = bone
    short = name[len(prefix):]
    side = next((s for s in ("Right", "Left") if short.startswith(s)), None)
    if side is None:
        return bone
    sx = 1 if side == "Right" else -1
    shoulder = Vector((sx * 0.2, 0, ARM_Z))
    turn = Matrix.Rotation(math.radians(sx * degrees), 3, "Y")
    head, tail = (tuple(shoulder + turn @ (Vector(p) - shoulder)) for p in (head, tail))
    return name, head, tail, parent, connected


def make_test_character(prefix: str = "", fingers: bool = False, action: str = "bend",
                        fist: bool = False, forearm: bool = False, arm_actions=(), arm_drop_deg: float = 0.0) -> Path:
    """GLB : corps cylindrique de 1,8 m, armature LegRoot/Spine/Head, action `bend` (torse plié de 60°).

    `action` : nom de l'action exportée ; « wave » lève le bras droit de 90° (seul l'os RightArm tourne),
    pour les tests d'import d'actions depuis un autre GLB au même squelette.

    `prefix` précède chaque nom d'os (ex. « mixamorig: » comme les exports Meshy/Mixamo) ; `fingers`
    ajoute au bout de chaque main des os de doigts sans sommets (`<côté>HandIndex1`, `…Thumb1`).
    `fist` : chaînes de 3 phalanges (Index, Pinky ; voir FIST_FINGERS) au bout de chaque main, droites
    au repos, et action supplémentaire « grip » qui les replie de CURL_DEG par phalange (poing fermé).
    `forearm` : bras gauche en deux os, LeftArm (épaule → coude ELBOW_X) puis LeftForeArm (coude →
    main), comme un squelette Mixamo ; les sommets du bras restent sur LeftArm. `arm_actions` : noms
    d'actions supplémentaires de ARM_ACTIONS. `arm_drop_deg` : pose de repos en A (bras et mains, doigts
    compris, baissés de cet angle autour de l'épaule ; le maillage reste en T), comme le héros de La
    Crypte face au héros Meshy en T.
    """
    base = BONES
    if forearm:
        base = [b for b in BONES if b[0] not in ("LeftArm", "LeftHand")] + [
            ("LeftArm", (-0.2, 0, ARM_Z), (ELBOW_X, 0, ARM_Z), "Spine", False),
            ("LeftForeArm", (ELBOW_X, 0, ARM_Z), (-0.55, 0, ARM_Z), "LeftArm", True),
            ("LeftHand", (-0.55, 0, ARM_Z), (-ARM_END, 0, ARM_Z), "LeftForeArm", True),
        ]
    bones = [(prefix + n, h, t, prefix + p if p else None, c) for n, h, t, p, c in base]
    if fingers:
        for side, sx in (("Right", 1), ("Left", -1)):
            for finger, dy in (("Index1", 0.02), ("Thumb1", -0.03)):
                bones.append((f"{prefix}{side}Hand{finger}", (sx * ARM_END, dy, ARM_Z),
                              (sx * (ARM_END + 0.08), dy, ARM_Z), f"{prefix}{side}Hand", False))
    if fist:
        for side, sx in (("Right", 1), ("Left", -1)):
            for finger, dy in FIST_FINGERS:
                for n in range(3):
                    parent = f"{prefix}{side}Hand" + (f"{finger}{n}" if n else "")
                    x0 = sx * (ARM_END + n * PHALANX)
                    bones.append((f"{prefix}{side}Hand{finger}{n + 1}", (x0, dy, ARM_Z),
                                  (x0 + sx * PHALANX, dy, ARM_Z), parent, n > 0))
    if arm_drop_deg:
        bones = [_drop_arm(b, prefix, arm_drop_deg) for b in bones]
    body = bpy.data.objects.new("Body", _body_mesh())
    _link(body)
    for bone in bones:
        body.vertex_groups.new(name=bone[0])
    for v in body.data.vertices:
        ax = abs(v.co.x)
        if ax > BODY_RADIUS + 1e-6:
            side = "Right" if v.co.x > 0 else "Left"
            weights = {k.replace("ARM", f"{side}Arm").replace("HAND", f"{side}Hand"): w
                       for k, w in _arm_weights(ax).items()}
        else:
            weights = _weights_for_z(v.co.z)
        for name, w in weights.items():
            if w > 0:
                body.vertex_groups[prefix + name].add([v.index], w, "REPLACE")

    arm_data = bpy.data.armatures.new("Armature")
    arm = bpy.data.objects.new("Armature", arm_data)
    _link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for name, head, tail, parent, connected in bones:
        b = arm_data.edit_bones.new(name)
        b.head, b.tail = head, tail
        if parent:
            b.parent = arm_data.edit_bones[parent]
            b.use_connect = connected
    bpy.ops.object.mode_set(mode="OBJECT")

    body.parent = arm
    body.modifiers.new("Armature", "ARMATURE").object = arm

    arm.animation_data_create()
    arm.animation_data.action = bpy.data.actions.new(action)
    # bend : torse +60°, tête -40° (relatif au torse, donc la zone de fondu torse/tête se déforme
    # vraiment), main droite +60° (relatif à l'avant-bras). wave : bras droit +90°.
    keys = (("RightArm", 90),) if action == "wave" else (("Spine", 60), ("Head", -40), ("RightHand", 60))
    for bone, degrees in keys:
        pb = arm.pose.bones[prefix + bone]
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = Euler((0, 0, 0))
        pb.keyframe_insert("rotation_euler", frame=1)
        pb.rotation_euler = Euler((math.radians(degrees), 0, 0))
        pb.keyframe_insert("rotation_euler", frame=10)
        pb.rotation_euler = Euler((0, 0, 0))

    if fist:
        track = arm.animation_data.nla_tracks.new()
        track.strips.new(action, 1, arm.animation_data.action)
        arm.animation_data.action = bpy.data.actions.new("grip")
        for pb in arm.pose.bones:
            if any(f in pb.name for f, _ in FIST_FINGERS):
                pb.rotation_mode = "XYZ"
                pb.keyframe_insert("rotation_euler", frame=1)
                pb.rotation_euler = Euler((math.radians(CURL_DEG), 0, 0))
                pb.keyframe_insert("rotation_euler", frame=10)
                pb.rotation_euler = Euler((0, 0, 0))
        track = arm.animation_data.nla_tracks.new()
        track.strips.new("grip", 1, arm.animation_data.action)
        arm.animation_data.action = None
    if arm_actions:
        if arm.animation_data.action is not None:
            track = arm.animation_data.nla_tracks.new()
            track.strips.new(action, 1, arm.animation_data.action)
        _key_arm_actions(arm, prefix, arm_actions)

    path = _tmp_glb("personnage_test.glb")
    _export_only([arm, body], path, animations=True)
    return path


def make_test_helmet(offset=(0, 0, 0), scale: float = 1.0) -> Path:
    """GLB sans armature : casque (cylindre) posé sur la tête du personnage de test.

    Le fichier s'appelle `casque_test.glb` : le préfixe donne l'emplacement d'équipement.
    """
    # Part de z = 1,4 : le bas du casque traverse la zone de fondu des poids torse/tête (1,4–1,6).
    mesh = _cylinder_mesh("Casque", BODY_RADIUS + 0.01, 1.4, BODY_HEIGHT, rings=8)
    obj = bpy.data.objects.new("Casque", mesh)
    _link(obj)
    obj.scale = (scale, scale, scale)
    obj.location = offset
    path = _tmp_glb("casque_test.glb")
    _export_only([obj], path)
    return path


def make_test_sword(offset=(0, 0, 0), scale: float = 1.0, blade: str = "forward",
                    blade_radius: float = 0.03, guard_radius: float = 0.02) -> Path:
    """GLB `epee_test.glb` : épée de 1 m, pommeau à l'origine, lame vers l'avant (-Y Blender = +Z glTF)
    ou vers le haut (`blade="up"`, ancien prompt) ; garde large à 0,2 m du pommeau. `blade_radius` :
    demi-épaisseur de la lame ; `guard_radius` : celle de la garde."""
    bm = bmesh.new()
    to_y = Matrix.Rotation(math.radians(90), 4, "X")        # axe z du cylindre → -y
    _add_cylinder(bm, 0.02, 0.0, 0.2, rings=2, matrix=to_y)                 # poignée + pommeau
    _add_cylinder(bm, blade_radius, 0.2, 1.0, rings=20, matrix=to_y)        # lame
    guard = Matrix.Translation((0, -0.2, 0)) @ Matrix.Rotation(math.radians(90), 4, "Y")
    _add_cylinder(bm, guard_radius, -0.12, 0.12, rings=8, matrix=guard)     # garde (axe x)
    obj = bpy.data.objects.new("Epee", _finish(bm, "Epee"))
    _link(obj)
    if blade == "up":
        obj.rotation_euler = (math.radians(-90), 0, 0)      # -y → +z
    obj.scale = (scale, scale, scale)
    obj.location = offset
    path = _tmp_glb("epee_test.glb")
    _export_only([obj], path)
    return path


def make_test_axe(offset=(0, 0, 0), scale: float = 1.0) -> Path:
    """GLB `hache_test.glb` : hache de 1 m, bout du manche à l'origine, manche vers l'avant (-Y) ; fer
    au bout (0,85 à 0,95 m) plus large que tout le reste, tranchant vers le haut (+Z, 0,25 m de l'axe
    du manche) et talon vers le bas (-Z, 0,1 m) : le côté large est le fer, pas une garde."""
    bm = bmesh.new()
    to_y = Matrix.Rotation(math.radians(90), 4, "X")        # axe z du cylindre → -y
    _add_cylinder(bm, 0.02, 0.0, 1.0, rings=6, matrix=to_y)                  # manche
    head = Matrix.Translation((0, -0.9, 0))
    _add_cylinder(bm, 0.05, 0.0, 0.25, rings=2, matrix=head)               # tranchant (+z)
    _add_cylinder(bm, 0.05, -0.1, 0.0, rings=1, matrix=head)               # talon (-z)
    obj = bpy.data.objects.new("Hache", _finish(bm, "Hache"))
    _link(obj)
    obj.scale = (scale, scale, scale)
    obj.location = offset
    path = _tmp_glb("hache_test.glb")
    _export_only([obj], path)
    return path


def make_test_plastron(offset=(0, 0, 0), scale: float = 1.0, sleeve_drop: float = 0.0,
                       sleeve_forward_deg: float = 0.0, trunk_segments: int = 16) -> Path:
    """GLB `plastron_test.glb` : tronc (cylindre r 0,23, z 0,75–1,45) et manches en T-pose (z 1,3, |x|
    jusqu'à 1,2) ; sa plus grande dimension est l'envergure des manches, pas la largeur du torse.

    `sleeve_drop` abaisse les manches (m) et `sleeve_forward_deg` les incline vers l'avant (-Y) autour
    de l'épaule, comme les plastrons Meshy dont la T-pose ne coïncide pas avec celle du corps.
    `trunk_segments` : facettes du tronc (peu nombreuses = grandes faces planes, comme après décimation)."""
    bm = bmesh.new()
    _add_cylinder(bm, 0.23, 0.75, 1.45, rings=7, seg=trunk_segments)
    for side in (1, -1):
        swing = Matrix.Rotation(math.radians(sleeve_forward_deg * side), 4, "Z")
        _add_cylinder(bm, 0.07, 0.2, 1.2, rings=80,
                      matrix=swing @ _along_x(side, ARM_Z - sleeve_drop))
    obj = bpy.data.objects.new("Plastron", _finish(bm, "Plastron"))
    _link(obj)
    obj.scale = (scale, scale, scale)
    obj.location = offset
    path = _tmp_glb("plastron_test.glb")
    _export_only([obj], path)
    return path


SHIELD_BOSS_Y = -0.08     # bout de l'umbo, sur la face avant (-Y)


def make_test_shield(offset=(0, 0, 0), scale: float = 1.0) -> Path:
    """GLB `bouclier_test.glb` selon la convention des prompts : disque de 0,27 m de rayon et 0,06 m
    d'épaisseur (axe y), face avant vers -Y portant un umbo (jusqu'à y = SHIELD_BOSS_Y), pointe vers
    le bas (tige jusqu'à z = -0,45) ; centré à l'origine du disque."""
    bm = bmesh.new()
    to_y = Matrix.Rotation(math.radians(90), 4, "X")        # axe z du cylindre → -y
    _add_cylinder(bm, 0.27, -0.03, 0.03, rings=1, matrix=to_y)             # disque
    _add_cylinder(bm, 0.06, 0.03, -SHIELD_BOSS_Y, rings=1, matrix=to_y)    # umbo, côté -y
    _add_cylinder(bm, 0.03, -0.45, -0.2, rings=2)                          # pointe, vers -z
    obj = bpy.data.objects.new("Bouclier", _finish(bm, "Bouclier"))
    _link(obj)
    obj.scale = (scale, scale, scale)
    obj.location = offset
    path = _tmp_glb("bouclier_test.glb")
    _export_only([obj], path)
    return path


def _make_piece(filename, name, radius, z0, z1, rings, side, offset, scale) -> Path:
    obj = bpy.data.objects.new(name, _cylinder_mesh(name, radius, z0, z1, rings, matrix=_along_x(side)))
    _link(obj)
    obj.scale = (scale, scale, scale)
    obj.location = offset
    path = _tmp_glb(filename)
    _export_only([obj], path)
    return path


def make_static_mesh_glb() -> Path:
    """GLB d'un simple cube, sans armature."""
    mesh = _cylinder_mesh("Cube", 0.5, 0.0, 1.0, rings=1, seg=4)
    obj = bpy.data.objects.new("Cube", mesh)
    _link(obj)
    path = _tmp_glb("statique_test.glb")
    _export_only([obj], path)
    return path


def set_frame(armature: bpy.types.Object, action_name: str, last: bool = False) -> None:
    """Applique l'action `action_name` à l'armature et se place sur sa première (ou dernière) image."""
    action = next(a for a in bpy.data.actions if a.name == action_name or a.name.startswith(action_name))
    if armature.animation_data is None:
        armature.animation_data_create()
    armature.animation_data.action = action
    slots = getattr(action, "slots", None)
    if slots:
        armature.animation_data.action_slot = slots[0]
    start, end = action.frame_range
    bpy.context.scene.frame_set(int(round(end if last else start)))
    bpy.context.view_layer.update()


def _evaluated_world_vertices(obj: bpy.types.Object):
    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps)
    mesh = ev.to_mesh()
    verts = [ev.matrix_world @ v.co for v in mesh.vertices]
    polys = [tuple(p.vertices) for p in mesh.polygons]
    ev.to_mesh_clear()
    return verts, polys


def bbox_center(obj: bpy.types.Object) -> Vector:
    """Centre de la boîte englobante monde (pose évaluée)."""
    lo, hi = _world_bbox(obj)
    return (lo + hi) / 2


def max_distance_to_surface(obj: bpy.types.Object, target: bpy.types.Object) -> float:
    """Plus grande distance (m) d'un sommet de `obj` à la surface de `target`, poses évaluées."""
    tverts, tpolys = _evaluated_world_vertices(target)
    tree = BVHTree.FromPolygons(tverts, tpolys)
    verts, _ = _evaluated_world_vertices(obj)
    return max((tree.find_nearest(v)[3] for v in verts), default=0.0)


def _world_bbox(obj: bpy.types.Object):
    verts, _ = _evaluated_world_vertices(obj)
    lo = Vector((min(v[i] for v in verts) for i in range(3)))
    hi = Vector((max(v[i] for v in verts) for i in range(3)))
    return lo, hi


def bbox_overlap(a: bpy.types.Object, b: bpy.types.Object) -> float:
    """Volume (m³) de l'intersection des boîtes englobantes (poses évaluées) ; 0 si disjointes."""
    alo, ahi = _world_bbox(a)
    blo, bhi = _world_bbox(b)
    vol = 1.0
    for i in range(3):
        vol *= max(0.0, min(ahi[i], bhi[i]) - max(alo[i], blo[i]))
    return vol
