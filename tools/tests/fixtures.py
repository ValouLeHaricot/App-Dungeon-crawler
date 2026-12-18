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
from mathutils import Euler, Vector
from mathutils.bvhtree import BVHTree

BODY_HEIGHT = 1.8
BODY_RADIUS = 0.2
# (nom, tête z, queue z, parent) — "LegRoot" porte le mot-clé « leg » exigé par load_body.
BONES = [("LegRoot", 0.0, 0.9, None), ("Spine", 0.9, 1.5, "LegRoot"), ("Head", 1.5, 1.8, "Spine")]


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


def _cylinder_mesh(name: str, radius: float, z0: float, z1: float, rings: int, seg: int = 16) -> bpy.types.Mesh:
    bm = bmesh.new()
    grid = []
    for i in range(rings + 1):
        z = z0 + (z1 - z0) * i / rings
        grid.append([bm.verts.new((radius * math.cos(2 * math.pi * k / seg),
                                   radius * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)])
    for i in range(rings):
        for k in range(seg):
            bm.faces.new((grid[i][k], grid[i][(k + 1) % seg], grid[i + 1][(k + 1) % seg], grid[i + 1][k]))
    bm.faces.new(grid[0][::-1])
    bm.faces.new(grid[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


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


def make_test_character() -> Path:
    """GLB : corps cylindrique de 1,8 m, armature LegRoot/Spine/Head, action `bend` (torse plié de 60°)."""
    body = bpy.data.objects.new("Body", _cylinder_mesh("Body", BODY_RADIUS, 0.0, BODY_HEIGHT, rings=18))
    _link(body)
    for name, *_ in BONES:
        body.vertex_groups.new(name=name)
    for v in body.data.vertices:
        for name, w in _weights_for_z(v.co.z).items():
            if w > 0:
                body.vertex_groups[name].add([v.index], w, "REPLACE")

    arm_data = bpy.data.armatures.new("Armature")
    arm = bpy.data.objects.new("Armature", arm_data)
    _link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for name, z0, z1, parent in BONES:
        b = arm_data.edit_bones.new(name)
        b.head, b.tail = (0, 0, z0), (0, 0, z1)
        if parent:
            b.parent = arm_data.edit_bones[parent]
            b.use_connect = True
    bpy.ops.object.mode_set(mode="OBJECT")

    body.parent = arm
    body.modifiers.new("Armature", "ARMATURE").object = arm

    arm.animation_data_create()
    arm.animation_data.action = bpy.data.actions.new("bend")
    pb = arm.pose.bones["Spine"]
    pb.rotation_mode = "XYZ"
    pb.rotation_euler = Euler((0, 0, 0))
    pb.keyframe_insert("rotation_euler", frame=1)
    pb.rotation_euler = Euler((math.radians(60), 0, 0))
    pb.keyframe_insert("rotation_euler", frame=10)
    pb.rotation_euler = Euler((0, 0, 0))

    path = _tmp_glb("personnage_test.glb")
    _export_only([arm, body], path, animations=True)
    return path


def make_test_helmet(offset=(0, 0, 0), scale: float = 1.0) -> Path:
    """GLB sans armature : casque (cylindre) posé sur la tête du personnage de test.

    Le fichier s'appelle `casque_test.glb` : le préfixe donne l'emplacement d'équipement.
    """
    mesh = _cylinder_mesh("Casque", BODY_RADIUS + 0.01, 1.6, BODY_HEIGHT, rings=4)
    obj = bpy.data.objects.new("Casque", mesh)
    _link(obj)
    obj.scale = (scale, scale, scale)
    obj.location = offset
    path = _tmp_glb("casque_test.glb")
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
