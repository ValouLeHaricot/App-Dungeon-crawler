"""Accessoires des monstres de La Crypte, fabriqués dans Blender (ruling C10) : armes tenues et yeux
luisants. Dans La Crypte ils sont faits en code (three.js) et ne sont pas dans les GLB :
`src/main.js` (ENEMY_WEAPON, makeSockets, attachEyes) et `src/world/gear.js` (makeWeapon, metal).

Armes (dimensions et couleurs de `makeWeapon`, en mètres, poignée à l'origine, lame vers +Y three.js,
ici +Z local) : `boneSword` (squelette), `flail` (geôlier), `greatsword` (roi, niveau 4 : runes
rouges). Écarts assumés : le fléau de La Crypte est un pendule simulé (la boule pend sous la
main) ; un sprite ne le simule pas, la chaîne est donc rendue tendue au bout du manche, comme en
plein moulinet. Les arêtes biseautées (bevel) sont rendues par un contour élargi d'autant.

Tenue (comme `makeSockets(ch, { fist: true, axis: 'grip', aim: V(0, 0.8, 1) })`) : rigide, 100 % sur
l'os de la main droite ; poignée au centre de la main (sommets dominés par cet os, au repos) ; lame
dans la direction `aim` (vers l'avant et le haut) ramenée perpendiculaire à l'os de la main ; plat de
la lame le long de l'os (la main n'a pas d'os de doigts : pas de poing mesurable).

Visée par animation (`makeWeaponAim`, gear.js) : les animations ont été faites mains vides, La Crypte
tourne donc le poignet à chaque image pour que la lame vise une direction qui dépend du clip joué :
garde (idle) lame vers le haut et l'avant (≈ 50°), port (walk, run) vers l'avant et basse, coups
(attack, thrust, spin, slam, combo, sweep, charge, reap, leap) dans le prolongement du bras un peu
relevée ; autres clips (hit, death, scream, cast…) : poignet laissé tel quel. Rotation limitée à
1,9 rad. `aim_weapon` l'applique à l'image courante (régime établi : sans le lissage temporel de La
Crypte, qui rattrape la cible en ≈ 0,1 s).

Yeux (`attachEyes`) : par œil, un cœur émissif (taille 0,035, couleur de flamme de la palette, pour
que la page le garde émissif près d'un point déclaré, voir `glow_points`) et un halo rouge
translucide (0,16 dans La Crypte, ici 0,05 de diamètre : à 112 px un halo de 0,16 couvrirait le
visage), rigides sur l'os Head, aux positions de repos de La Crypte (repère glTF, y vers le haut).

Couleurs : sRGB de La Crypte ; le métal est réduit (pas de carte d'environnement dans la fabrique,
voir `factory.textures`).
"""
from __future__ import annotations

import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

from factory.rig import _anchor_region, _hand_bone

WEAPONS = ("boneSword", "flail", "greatsword")
AIM_GLTF = (0.0, 0.8, 1.0)                     # makeSockets aim, repère glTF (x, y haut, z avant)
# Classes de clips de makeWeaponAim (gear.js).
GUARD = {"idle", "block", "parry"}
CARRY = {"stand", "walk", "run"}
SWING = {"attack", "slashr", "upper", "thrust", "finish", "spin", "slam", "combo", "sweep", "charge", "reap", "leap"}
MAX_WRIST_TURN = 1.9
FORWARD = Vector((0.0, -1.0, 0.0))             # avant du personnage (+z glTF)
UP = Vector((0.0, 0.0, 1.0))
METALLIC = 0.3
# Couleur de flamme de la palette (#f29936) : r > 0,9 et g > 0,55, la règle des pixels émissifs de la page.
EYE_CORE = "#f29936"
EYE_CORE_SIZE = 0.035
EYE_HALO = (0.8, 0.03, 0.02)
EYE_HALO_SIZE = 0.05
EYE_HALO_STRENGTH = 0.4


def gltf_to_blender(p) -> Vector:
    """Point glTF (x, y haut, z avant) → Blender (x, y arrière, z haut)."""
    return Vector((p[0], -p[2], p[1]))


def _linear(hex_color: str) -> tuple:
    c = np.array([int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]) / 255.0
    return tuple(float(v) for v in np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4))


# --- matériaux (gear.js) -----------------------------------------------------------------------

def _principled(name, hex_color, roughness, metallic=0.0, emission=None, strength=0.0):
    mat = bpy.data.materials.new(name)
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*_linear(hex_color), 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def _emission(name, color, strength=1.0, halo=False):
    mat = bpy.data.materials.new(name)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    emit = nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = (*color, 1.0)
    emit.inputs["Strength"].default_value = strength
    if halo:                                    # lueur ajoutée à ce qui est derrière (sprite additif)
        add = nodes.new("ShaderNodeAddShader")
        links.new(nodes.new("ShaderNodeBsdfTransparent").outputs[0], add.inputs[0])
        links.new(emit.outputs[0], add.inputs[1])
        links.new(add.outputs[0], out.inputs["Surface"])
    else:
        links.new(emit.outputs[0], out.inputs["Surface"])
    return mat


def _materials(level: int) -> dict:
    rust = level <= 1
    return {
        "metal": _principled("Métal", "#7d7468" if rust else "#b4b8be", 0.62 if rust else 0.32, METALLIC),
        "metal_dark": _principled("Métal sombre", "#2b2b30", 0.4, METALLIC),
        "dark": _principled("Sombre", "#4a3d35", 0.5, METALLIC),
        "leather": _principled("Cuir", "#2a1712", 0.8),
        "red": _principled("Rouge", "#8a0d08", 0.6, emission=_linear("#220000"), strength=1.0),
        "rune": _emission("Runes", _linear("#ff2a12"), 1.0),
    }


# --- géométrie (repère local : x largeur, y épaisseur, z le long de la lame) ---------------------

class _Builder:
    def __init__(self):
        self.bm = bmesh.new()
        self.mats = []

    def _index(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _tag(self, geom, mat, matrix=None):
        verts = [g for g in geom if isinstance(g, bmesh.types.BMVert)]
        if matrix is not None:
            bmesh.ops.transform(self.bm, matrix=matrix, verts=verts)
        idx = self._index(mat)
        for f in {f for v in verts for f in v.link_faces}:
            f.material_index = idx

    def box(self, size, at, mat):
        r = bmesh.ops.create_cube(self.bm, size=1.0)
        self._tag(r["verts"], mat, Matrix.Translation(at) @ Matrix.Diagonal((*size, 1.0)))

    def cylinder(self, r0, r1, length, z, mat, matrix=None):
        """Cylindre d'axe z, rayon r0 en bas, r1 en haut, centré en z."""
        r = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=10,
                                  radius1=r0, radius2=r1, depth=length)
        self._tag(r["verts"], mat, (matrix or Matrix.Identity(4)) @ Matrix.Translation((0, 0, z)))

    def sphere(self, radius, at, mat):
        r = bmesh.ops.create_uvsphere(self.bm, u_segments=12, v_segments=10, radius=radius)
        self._tag(r["verts"], mat, Matrix.Translation(at))

    def blade(self, shape, depth, mat, bevel=0.016, thick=0.009, z=0.1):
        """Profil (x, le long) extrudé de `depth` (+ biseau), décalé de `z` (gear.js : y = 0,1)."""
        cx = sum(p[0] for p in shape) / len(shape)
        cz = sum(p[1] for p in shape) / len(shape)
        pts = []
        for x, l in shape:                       # contour élargi de la taille du biseau
            d = Vector((x - cx, l - cz))
            d = d.normalized() * bevel if d.length > 1e-9 else d
            pts.append((x + d.x, l + d.y + z))
        half = depth / 2 + thick
        front = [self.bm.verts.new((x, -half, l)) for x, l in pts]
        back = [self.bm.verts.new((x, half, l)) for x, l in pts]
        faces = [self.bm.faces.new(front), self.bm.faces.new(list(reversed(back)))]
        n = len(pts)
        for i in range(n):
            faces.append(self.bm.faces.new((front[i], back[i], back[(i + 1) % n], front[(i + 1) % n])))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        idx = self._index(mat)
        for f in faces:
            f.material_index = idx

    def spikes(self, centre, radius, count, length, base, mat):
        """`count` pointes coniques réparties sur une sphère (spirale de Fibonacci, déterministe)."""
        golden = math.pi * (3 - math.sqrt(5))
        for i in range(count):
            zc = 1 - 2 * (i + 0.5) / count
            ring = math.sqrt(1 - zc * zc)
            d = Vector((ring * math.cos(golden * i), ring * math.sin(golden * i), zc))
            m = Matrix.Translation(Vector(centre) + d * (radius + length / 2)) @ \
                Vector((0, 0, 1)).rotation_difference(d).to_matrix().to_4x4()
            r = bmesh.ops.create_cone(self.bm, cap_ends=True, segments=5, radius1=base, radius2=0.0,
                                      depth=length)
            self._tag(r["verts"], mat, m)

    def object(self, name):
        mesh = bpy.data.meshes.new(name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        for mat in self.mats:
            mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def build_weapon(look: str, level: int = 1) -> bpy.types.Object:
    """Arme de `makeWeapon(look, level)` : poignée à l'origine, lame vers +z local."""
    if look not in WEAPONS:
        raise ValueError(f"arme « {look} » inconnue ({', '.join(WEAPONS)})")
    m = _materials(level)
    b = _Builder()
    if look == "boneSword":
        b.blade([(-0.034, 0), (-0.028, 0.78), (0, 0.92), (0.028, 0.78), (0.034, 0)], 0.004, m["metal"])
        b.box((0.28, 0.045, 0.038), (0, 0, 0.09), m["dark"])
        b.cylinder(0.02, 0.017, 0.19, -0.01, m["leather"])
        b.sphere(0.034, (0, 0, -0.125), m["dark"])
    elif look == "greatsword":
        blade = m["metal_dark"] if level >= 2 else m["metal"]
        b.blade([(-0.06, 0), (-0.05, 1.3), (0, 1.5), (0.05, 1.3), (0.06, 0)], 0.008, blade)
        if level >= 4:                           # runes rouges (emissiveMap de metal(4)) : une rainure
            for side in (-1, 1):
                b.box((0.022, 0.004, 1.05), (0, side * 0.0145, 0.1 + 0.62), m["rune"])
        b.box((0.5, 0.07, 0.06), (0, 0, 0.09), m["dark"])
        b.cylinder(0.028, 0.025, 0.34, -0.08, m["leather"])
        b.sphere(0.05, (0, 0, -0.27), m["red"])
    else:  # flail
        b.cylinder(0.03, 0.025, 0.5, 0.12, m["leather"])
        for i in range(7):                       # maillons (gear.js : 7 tores de 0,022), chaîne tendue
            z = 0.37 + 0.03 + i * 0.05
            rot = Matrix.Rotation(math.pi / 2 * (i % 2), 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "X")
            b.cylinder(0.022, 0.022, 0.014, 0, m["dark"], matrix=Matrix.Translation((0, 0, z)) @ rot)
        ball = (0, 0, 0.37 + 0.03 + 6 * 0.05 + 0.02 + 0.11)
        b.sphere(0.11, ball, m["dark"])
        b.spikes(ball, 0.11, 16, 0.09, 0.022, m["metal"])
    return b.object(f"arme_{look}")


# --- tenue ---------------------------------------------------------------------------------------

def _rigid_on(obj, armature, bone: str) -> None:
    obj.vertex_groups.new(name=bone).add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
    obj.parent = armature
    obj.matrix_parent_inverse = armature.matrix_world.inverted()
    obj.modifiers.new("Armature", "ARMATURE").object = armature


def hold_weapon(body, armature, look: str, level: int = 1) -> bpy.types.Object:
    """Construit l'arme et la met, rigide, dans la main droite (voir l'en-tête)."""
    previous = armature.data.pose_position
    armature.data.pose_position = "REST"
    bpy.context.view_layer.update()
    try:
        weapon = build_weapon(look, level)
        bone = _hand_bone(armature, "hand_r")
        lo, hi = _anchor_region(body, armature, "hand_r")
        grip = (lo + hi) / 2
        rest = armature.matrix_world @ armature.data.bones[bone].matrix_local
        along = (rest.to_3x3() @ Vector((0, 1, 0))).normalized()        # axe de l'os de la main
        aim = gltf_to_blender(AIM_GLTF).normalized()
        blade = (aim - along * aim.dot(along)).normalized()
        flat = (along - blade * along.dot(blade)).normalized()
        basis = Matrix((flat, blade.cross(flat), blade)).transposed()  # colonnes : x, y, z locaux
        weapon.data.transform(Matrix.Translation(grip) @ basis.to_4x4())
        weapon.data.update()
        _rigid_on(weapon, armature, bone)
        # Direction de la lame dans le repère de l'os de la main (pour la visée par animation).
        weapon["lame_os"] = list(rest.to_3x3().inverted() @ blade)
        weapon["os_main"] = bone
    finally:
        armature.data.pose_position = previous
        bpy.context.view_layer.update()
    print(f"arme {look} (niveau {level}) dans la main ({bone}), poignée en "
          f"({grip.x:+.3f}, {grip.y:+.3f}, {grip.z:+.3f}) m")
    return weapon


def add_eyes(armature, points_gltf, bone_name: str = "Head") -> list:
    """Yeux luisants rigides sur `bone_name` aux points de repos `points_gltf` ; renvoie les objets
    (cœurs puis halos). Le centre des cœurs sert aux points émissifs (`glow_points`)."""
    if bone_name not in armature.data.bones:
        raise ValueError(f"os « {bone_name} » absent : yeux impossibles à poser")
    core = _emission("Œil", _linear(EYE_CORE))
    halo = _emission("Halo de l'œil", EYE_HALO, EYE_HALO_STRENGTH, halo=True)
    objs = []
    for kind, size, mat in (("coeur", EYE_CORE_SIZE, core), ("halo", EYE_HALO_SIZE, halo)):
        for i, p in enumerate(points_gltf):
            b = _Builder()
            b.sphere(size / 2, gltf_to_blender(p), mat)
            obj = b.object(f"oeil_{kind}_{i}")
            _rigid_on(obj, armature, bone_name)
            objs.append(obj)
    return objs


def glow_points(armature, points_gltf, bone_name: str = "Head") -> np.ndarray:
    """Positions monde (n, 3) des points de repos `points_gltf`, rigides sur l'os, pose courante."""
    pb = armature.pose.bones[bone_name]
    rest_inv = armature.data.bones[bone_name].matrix_local.inverted()
    m = armature.matrix_world @ pb.matrix @ rest_inv @ armature.matrix_world.inverted()
    return np.array([tuple(m @ gltf_to_blender(p)) for p in points_gltf])


def _upper_arm(hand):
    """Os du bras (RightArm) : premier parent dont le nom contient « arm » sans « fore »."""
    bone = hand.parent
    while bone is not None:
        low = bone.name.lower()
        if "arm" in low and "fore" not in low:
            return bone
        bone = bone.parent
    return hand.parent or hand


def _aim_goal(clip: str, armature, hand, blade: Vector):
    """Direction visée par makeWeaponAim pour `clip` (monde), ou None si le poignet reste tel quel."""
    world = armature.matrix_world
    hand_pos = world @ hand.head
    out = hand_pos - world.translation
    out.z = 0.0
    out -= FORWARD * out.dot(FORWARD)
    if out.length > 1e-3:
        out.normalize()
    if clip in GUARD:
        target = (UP * 0.8 + FORWARD * 0.62 + out * 0.18).normalized()
        goal = target * 0.8 + blade * 0.2
    elif clip in CARRY:
        target = (UP * -0.55 + FORWARD * 0.8 + out * 0.3).normalized()
        goal = target * 0.85 + blade * 0.15
    elif clip in SWING:
        arm = _upper_arm(hand)
        target = (hand_pos - world @ arm.head).normalized() + UP * 0.3
        target = (target + FORWARD * 0.25).normalized()
        goal = target * 0.7 + blade * 0.3
    else:
        return None
    return goal.normalized() if goal.length > 1e-6 else None


def blade_direction(armature, weapon) -> Vector:
    """Direction monde de la lame dans la pose courante."""
    hand = armature.pose.bones[weapon["os_main"]]
    return ((armature.matrix_world.to_3x3() @ hand.matrix.to_3x3()) @ Vector(weapon["lame_os"])).normalized()


def aim_weapon(armature, weapon, clip: str) -> float:
    """Tourne le poignet (os de la main, autour de sa tête) pour que la lame vise la direction de
    makeWeaponAim pour `clip`, dans la pose courante (à rappeler après chaque changement d'image).
    Renvoie l'angle appliqué (rad)."""
    hand = armature.pose.bones[weapon["os_main"]]
    blade = blade_direction(armature, weapon)
    goal = _aim_goal(clip, armature, hand, blade)
    if goal is None:
        return 0.0
    angle = min(blade.angle(goal), MAX_WRIST_TURN)
    axis = blade.cross(goal)
    if angle < 1e-3 or axis.length < 1e-9:
        return 0.0
    turn = armature.matrix_world.to_3x3().inverted() @ Matrix.Rotation(angle, 3, axis.normalized()) @ \
        armature.matrix_world.to_3x3()
    turn = turn.normalized().to_4x4()
    pivot = hand.head.copy()
    hand.matrix = Matrix.Translation(pivot) @ turn @ Matrix.Translation(-pivot) @ hand.matrix
    bpy.context.view_layer.update()
    return angle


def _wrist_curves(armature, bone: str) -> list:
    """Courbes de l'action active qui animent l'os `bone` (rotation, position, échelle)."""
    ad = armature.animation_data
    action = ad.action if ad else None
    if action is None:
        return []
    prefix = f'pose.bones["{bone}"].'
    return [fc for layer in action.layers for strip in layer.strips for bag in strip.channelbags
            for fc in bag.fcurves if fc.data_path.startswith(prefix)]


def release_wrist(armature, weapon) -> None:
    """Avant de changer d'image : poignet rendu à l'animation (courbes actives, base remise à zéro)."""
    for fc in _wrist_curves(armature, weapon["os_main"]):
        fc.mute = False
    armature.pose.bones[weapon["os_main"]].matrix_basis = Matrix.Identity(4)


def hold_wrist(armature, weapon) -> None:
    """Après `aim_weapon` : courbes du poignet coupées, pour que l'évaluation faite au rendu ne remette
    pas la pose animée par-dessus la visée (jusqu'au prochain `release_wrist`)."""
    for fc in _wrist_curves(armature, weapon["os_main"]):
        fc.mute = True
    bpy.context.view_layer.update()
