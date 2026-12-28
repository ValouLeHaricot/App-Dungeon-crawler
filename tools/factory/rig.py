"""Chargement d'un héros Meshy riggé et habillage par des pièces d'équipement non riggées.

Tout est calculé en espace monde, scène en pose de repos. Les armures (casque, plastron) reçoivent les poids
de déformation du corps (Data Transfer, face la plus proche interpolée) puis un modificateur Armature :
elles suivent donc la déformation du corps au lieu d'être attachées à un seul os. Les pièces tenues
(épée, bouclier) sont au contraire rigides (ruling R14) : l'épée à 100 % sur l'os de la main, le
bouclier, sanglé sur l'avant-bras, rigide entre le bras et l'avant-bras (voir SHIELD_FOREARM_SHARE),
et réorienté à chaque action pour garder sa face vers l'extérieur (`orient_shields`, Task 8e).
"""
import math
import re
from dataclasses import dataclass
from pathlib import Path

import bpy
import bmesh  # noqa: E402 - module fourni par bpy, importable après lui
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

# Mots-clés (minuscules) de reconnaissance des os du héros.
REQUIRED_BONES = {
    "tête": ("head",),
    "torse": ("spine", "chest"),
    "jambes": ("leg", "thigh"),
}

# Emplacement d'équipement selon le préfixe du nom de fichier.
SLOT_BY_PREFIX = {"casque": "head", "plastron": "torso", "epee": "hand_r", "hache": "hand_r", "bouclier": "hand_l"}

# Os d'ancrage par emplacement : mots-clés, et mot-clé de côté facultatif.
ANCHORS = {
    "head": (("head",), None),
    "torso": (("spine", "chest"), None),
    "hand_r": (("hand",), "right"),
    "hand_l": (("hand",), "left"),
}
# Taille cible (longueur) des pièces tenues en main, en fraction de la hauteur du corps.
HELD_SIZE = {"hand_r": 0.5, "hand_l": 0.3}
# Pièce tenue par une poignée : la main serre ce point, à cette fraction de la longueur depuis le
# pommeau.
GRIP_FROM_POMMEL = {"hand_r": 0.17}
# Armes d'hast (préfixes de nom de fichier) : le bout large est le fer, pas la garde. Tenues au bout
# étroit du manche (même GRIP_FROM_POMMEL), fer au bout opposé, tranchant (côté du fer le plus loin de
# l'axe du manche) tourné vers les jointures comme le tranchant d'une épée.
HAFTED_PREFIXES = ("hache",)
# Lame trop fine : à 112 px de haut, un pixel vaut 1/112 de la hauteur du corps. Sous BLADE_MIN
# (épaisseur médiane), la lame vue sur la tranche passe entre les centres des pixels, seuls points
# échantillonnés par le rendu (render.py, FILTER_WIDTH) : elle se casse en morceaux, que le contour cerne
# un à un. Sa section est alors épaissie à BLADE_TARGET (≥ 1 px : un centre touché par colonne quel que
# soit l'angle) ; la longueur ne change pas. Une lame plus épaisse n'est jamais touchée.
BLADE_MIN = 0.8 / 112
BLADE_TARGET = 1.35 / 112
BLADE_SLICES = 40
# Bras de la garde, épaissis avec la lame : à moins de GUARD_REACH × la longueur de l'axe de la garde.
GUARD_REACH, GUARD_SLICES = 0.05, 8
# Bouclier (convention des prompts : face vers l'avant -Y, pointe en bas -Z) sanglé sur l'avant-bras :
# pointe vers la main, face tournée vers le haut en T-pose (donc vers l'extérieur bras baissé) inclinée
# de SHIELD_TILT_DEG vers l'avant ; centre à SHIELD_ALONG du coude au poignet, décollé de l'avant-bras
# de FOREARM_RADIUS (fraction de la hauteur du corps) plus la demi-épaisseur du bouclier.
# Task 8e : le bras baissé du héros Meshy n'a pas la même torsion d'une action à l'autre (≈ 60°
# d'écart entre Walking et Idle_11) ; un calage fixe en T-pose laissait la face du bouclier vers
# l'avant en marche, et le bouclier traversait la cuisse (15 % de ses sommets dans le corps en
# moyenne). À chaque action (`use_action`), le bouclier tourne donc autour de l'axe coude → poignet
# du repos pour que sa face pointe, en moyenne sur les images de l'action, vers l'extérieur inclinée
# de SHIELD_TILT_DEG vers l'avant. Il est rigide entre le bras (os parent de l'avant-bras, s'il s'agit
# d'un os de bras du même côté) et l'avant-bras : SHIELD_FOREARM_SHARE de la rotation de
# l'avant-bras (mélange par quaternions duaux, donc sans déformation) ; tout sur l'avant-bras, le
# coude qui plie en marche (jusqu'à ≈ 60°) le couchait vers l'avant comme une planche.
# Combat (tâche 2, rulings C15 et C16) : avec les coudes très pliés des animations de La Crypte, le
# bouclier à 30 % de l'avant-bras restait derrière le bras ou se couchait en collier sur les épaules.
# Tenue « combat » (`SHIELD_HOLDS["combat"]`, atlas de combat seulement) : tout sur l'avant-bras pour
# chaque action, comme La Crypte (socket sur LeftForeArm), face visée par rapport au torse comme son
# `makeShieldAim` (gear.js : n = L(1 - 0,75 g) + F(0,25 + 0,9 g), g = 1 en garde et en frappe) ; la
# garde (idle, parry, block) est en plus tournée vers l'extérieur de SHIELD_GUARD_OUT_DEG pour qu'une
# part du bouclier se voie à côté du corps en k = 5 (dos à la caméra, C16). La tenue par défaut
# (exploration, « locomotion ») reste celle de la tâche 8e, inchangée.
SHIELD_SLOT = "hand_l"
SHIELD_TILT_DEG = 45.0
SHIELD_FOREARM_SHARE = 0.3
SHIELD_ALONG = 0.6
FOREARM_RADIUS = 0.03
# Casque : englobe la région de la tête avec une marge HEAD_FIT sur chaque axe.
HEAD_FIT = 1.15
# Armures recalées : centrées en x, y sur leur région ; leur sommet dépasse celui de la région de
# ARMOUR_ABOVE × leur hauteur. Le casque descend ainsi sur la nuque au lieu de laisser le crâne
# dépasser, et le plastron (souvent prolongé d'une jupe ou de tassettes) part des épaules vers le bas.
# Casque : 0,15 mesuré sur le casque Meshy à heaume fermé (avec 0,05 le crâne perçait le dessus du
# heaume dans 20 à 30 % de ses pixels en idle/walk).
ARMOUR_ABOVE = {"head": 0.15, "torso": 0.05}
HELM_ABOVE = ARMOUR_ABOVE["head"]
# Plastron : largeur (x) de sa bande médiane en hauteur (TORSO_BAND, fractions de sa hauteur, sous
# les manches en T-pose) = TORSO_FIT × largeur de la région du torse.
TORSO_FIT = 1.15
TORSO_BAND = (0.35, 0.65)
# Une armure qui recoupe déjà sa région et dont la taille est à ce facteur près de la cible est
# gardée telle quelle (pièce modélisée sur ce corps).
SIZE_TOLERANCE = 1.25
# Manches et brassards du plastron (ruling R30) : la T-pose d'un plastron Meshy ne coïncide pas avec
# celle du corps (manches plus basses, inclinées vers l'avant). Leur axe, mesuré par tranches le long du
# bras entre SLEEVE_FIT_FROM et SLEEVE_FIT_TO × longueur épaule–poignet (tranches de SLEEVE_SLICE), est
# ramené sur l'axe des os du bras ; correction nulle avant SLEEVE_RAMP_FROM × la longueur (0 :
# l'articulation de l'épaule), entière à partir de SLEEVE_FIT_FROM, et seulement à moins d'un rayon de
# manche de l'axe (fondu jusqu'à 2 rayons).
SLEEVE_FIT_FROM, SLEEVE_FIT_TO, SLEEVE_SLICE, SLEEVE_RAMP_FROM = 0.35, 1.2, 0.05, 0.0
# Plastron : aucun sommet à moins de ARMOUR_SKIN_GAP (m) sous la surface du corps (sinon la peau du
# héros torse nu traverse l'armure) ; ≈ 0,4 pixel de jeu à 112 px pour 1,8 m.
ARMOUR_SKIN_GAP = 0.006
# Avant de repousser, les arêtes plus longues que SKIN_MAX_EDGE (m) sont subdivisées : une grande face
# plane (pièce décimée) laisserait sinon le corps bombé ressortir en son milieu.
SKIN_MAX_EDGE = 0.02
SKIN_SUBDIVISIONS = 10   # passes au plus (chaque passe coupe en deux les arêtes trop longues)
# Prise de l'épée (R30) : nombre d'images examinées pour trouver le poing le plus fermé de l'attaque.
FIST_SAMPLES = 24
# Actions d'un autre GLB (`import_actions`) : au-delà de cet écart de rotation au repos sur un os commun,
# les squelettes n'ont pas le même repos et les actions sont reciblées image par image.
RETARGET_TOLERANCE_DEG = 1.0
# Ruling R17 : au-delà de ce nombre de faces, une pièce est décimée avant calage et transfert de poids
# (les pièces Meshy font jusqu'à 2,5 M de faces ; à ~56 px de haut la différence est invisible).
MAX_PIECE_FACES = 25_000
# Avant du personnage : -Y Blender (= +Z glTF, convention Meshy).
FORWARD = Vector((0.0, -1.0, 0.0))


@dataclass(frozen=True)
class ShieldPose:
    """Tenue du bouclier pour une action : part de la rotation de l'avant-bras (le reste au bras) et
    visée de la face, « outward » (extérieur incliné de SHIELD_TILT_DEG vers l'avant, fixe dans le
    monde) ou « chest » (avant du torse tourné de `outward_deg` vers l'extérieur du bras, et qui suit
    la rotation du torse à chaque image)."""
    forearm_share: float
    aim: str
    outward_deg: float = 0.0


# Garde vue de dos (k = 5) : 0° la cache entièrement derrière le corps (C16).
SHIELD_GUARD_OUT_DEG = 50.0
_GUARD = ShieldPose(1.0, "chest", SHIELD_GUARD_OUT_DEG)
# Garde levée du combat (factory/coups_bouclier.py), épaule gauche vers l'ennemi : à cet angle du torse, la face se voit
# de trois quarts, à côté du corps ; plus fermée, seul le dos sombre du bouclier se montre.
SHIELD_RAISED_OUT_DEG = 80.0
_RAISED = ShieldPose(1.0, "chest", SHIELD_RAISED_OUT_DEG)
# makeShieldAim de La Crypte : frappe (g = 1) atan(0,25 / 1,15) ≈ 12° de l'avant vers l'extérieur ;
# le reste (g = 0 : course, esquive, coup reçu, mort) atan(1 / 0,25) ≈ 76°.
_STRIKE = ShieldPose(1.0, "chest", math.degrees(math.atan2(0.25, 1.15)))
_CARRY = ShieldPose(1.0, "chest", math.degrees(math.atan2(1.0, 0.25)))
SHIELD_LOCOMOTION = ShieldPose(SHIELD_FOREARM_SHARE, "outward")
# Tenues par nom logique d'animation ; "*" : toute autre animation.
SHIELD_HOLDS = {
    "locomotion": {"parry": _GUARD, "block": _GUARD, "*": SHIELD_LOCOMOTION},
    "combat": {"idle": _GUARD, "parry": _RAISED, "block": _RAISED,
               **{a: _STRIKE for a in ("attack", "slashr", "upper", "thrust", "finish")}, "*": _CARRY},
}


@dataclass(frozen=True)
class Fit:
    """Correction manuelle du calage d'une pièce (`--fit nom=échelle[,dx,dy,dz]`) : appliquée après le
    calage automatique, échelle multiplicative autour du point d'ancrage puis décalage en mètres
    (axes Blender : x, y vers l'arrière du héros, z vers le haut)."""
    scale: float = 1.0
    offset: tuple = (0.0, 0.0, 0.0)


def parse_fit(text: str) -> tuple:
    """`casque_1=1.1,0,0,0.02` → ("casque_1", Fit(1.1, (0, 0, 0.02)))."""
    name, sep, values = text.partition("=")
    try:
        nums = [float(v) for v in values.split(",")] if sep else []
    except ValueError:
        nums = []
    if not name.strip() or len(nums) not in (1, 4) or nums[0] <= 0:
        raise ValueError(f"--fit « {text} » : attendu nom=échelle ou nom=échelle,dx,dy,dz (échelle > 0)")
    return name.strip(), Fit(nums[0], tuple(nums[1:]) if len(nums) == 4 else (0.0, 0.0, 0.0))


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


def use_action(armature, action, anim: str | None = None) -> list:
    """Active l'action sur l'armature ; renvoie les images (scène) à échantillonner. `anim` : nom
    logique de l'animation (parry, walk…), qui choisit la tenue du bouclier (`SHIELD_HOLDS`) ; à
    défaut, le nom de l'action.

    Créneau (slot, Blender ≥ 4.4) : un créneau d'objet, de préférence celui qui porte le nom de
    l'armature (les autres peuvent viser un autre objet du fichier).
    """
    ad = armature.animation_data or armature.animation_data_create()
    for track in ad.nla_tracks:
        track.mute = True
    ad.action = action
    slots = [sl for sl in getattr(action, "slots", []) if sl.target_id_type == "OBJECT"]
    if slots:
        named = [sl for sl in slots if sl.name_display == armature.name]
        ad.action_slot = (named or slots)[0]
    orient_shields(armature, action, anim)
    return list(action.frame_range)


def bone_key(name: str) -> str:
    """Nom d'os comparable d'un squelette à l'autre : sans préfixe (`mixamorig:`), en minuscules,
    nombres sans zéros de tête (`Spine01` de La Crypte = `Spine1` de Mixamo)."""
    base = name.rsplit(":", 1)[-1].lower()
    return re.sub(r"\d+", lambda m: str(int(m.group())), base)


def match_bones(source: dict, target: dict) -> dict:
    """{os source: os du corps} ; `source`, `target` : {nom d'os: profondeur dans la hiérarchie}. Les os
    se correspondent par `bone_key`. Une famille numérotée (`Spine`, `Spine1`, `Spine2`…, même nom aux
    chiffres près) présente en nombre égal des deux côtés est appariée dans l'ordre de la profondeur :
    La Crypte numérote sa colonne depuis le haut (Spine02 sous Spine01 sous Spine), Mixamo depuis le
    bas."""
    def families(bones):
        out = {}
        for name in bones:
            out.setdefault(re.sub(r"\d+", "", bone_key(name)), []).append(name)
        return out

    by_key = {}
    for name in sorted(target, key=lambda n: (target[n], n)):
        by_key.setdefault(bone_key(name), name)
    mapping = {s: by_key[bone_key(s)] for s in source if bone_key(s) in by_key}
    src_families, dst_families = families(source), families(target)
    for stem, names in src_families.items():
        others = dst_families.get(stem, [])
        if len(names) > 1 and len(names) == len(others):
            pairs = zip(sorted(names, key=lambda n: source[n]), sorted(others, key=lambda n: target[n]))
            mapping.update(dict(pairs))
    return mapping


def _rotation(matrix) -> Quaternion:
    return matrix.to_3x3().normalized().to_quaternion()


def _action_curves(action) -> list:
    return [fc for layer in getattr(action, "layers", []) for strip in layer.strips
            for bag in strip.channelbags for fc in bag.fcurves]


def _rest_angle_deg(a: Quaternion, b: Quaternion) -> float:
    """Écart (degrés, 0–180) entre deux rotations ; q et -q sont la même rotation, alors que
    `rotation_difference(...).angle` va de 0 à 360° (358° pour deux os presque identiques)."""
    ang = a.rotation_difference(b).angle
    return math.degrees(min(ang, 2 * math.pi - ang))


def _same_rest(source, armature, mapping: dict) -> bool:
    """Repos identiques (à RETARGET_TOLERANCE_DEG près pour chaque os, même échelle d'armature) : les
    courbes de l'une valent pour l'autre."""
    scales = source.matrix_world.to_scale(), armature.matrix_world.to_scale()
    if any(abs(a - b) > 0.01 * max(abs(b), 1e-9) for a, b in zip(*scales)):
        return False
    for src, dst in mapping.items():
        a = _rotation(source.matrix_world @ source.data.bones[src].matrix_local)
        b = _rotation(armature.matrix_world @ armature.data.bones[dst].matrix_local)
        if _rest_angle_deg(a, b) > RETARGET_TOLERANCE_DEG:
            return False
    return True


def _rename_bones(action, mapping: dict) -> None:
    """Courbes `pose.bones["source"]…` renvoyées sur les os du corps."""
    for fc in _action_curves(action):
        m = re.match(r'pose\.bones\["(.+?)"\](.*)', fc.data_path)
        if m and m.group(1) in mapping and mapping[m.group(1)] != m.group(1):
            fc.data_path = f'pose.bones["{mapping[m.group(1)]}"]{m.group(2)}'


def _object_actions() -> list:
    """Actions de la scène qui animent un objet (pas les clés de forme)."""
    return [a for a in bpy.data.actions
            if not getattr(a, "slots", None) or any(sl.target_id_type == "OBJECT" for sl in a.slots)]


def _tightest_fist(armature, actions) -> dict:
    """Pose (rotation de base par os) des os sous les deux mains, à l'image où les doigts sont le plus
    repliés parmi `actions` (celles du corps) ; {} sans doigts ou sans action."""
    hands = []
    for slot in ("hand_r", "hand_l"):
        try:
            hands.append(armature.pose.bones[_hand_bone(armature, slot)])
        except RigError:
            continue
    chains = [c for h in hands for c in _finger_chains(h)]
    if not chains or not actions:
        return {}
    held = [b for h in hands for b in h.children_recursive]
    ad = armature.animation_data or armature.animation_data_create()
    saved = (ad.action, getattr(ad, "action_slot", None), bpy.context.scene.frame_current)
    best = None
    try:
        for action in actions:
            first, last = use_action(armature, action)
            for i in range(FIST_SAMPLES + 1):
                frame = first + (last - first) * i / FIST_SAMPLES
                bpy.context.scene.frame_set(int(frame), subframe=frame - int(frame))
                curl = sum((c[-1].tail - c[0].parent.head).length for c in chains)
                if best is None or curl < best[0]:
                    best = (curl, {b.name: b.matrix_basis.to_quaternion() for b in held},
                            f"« {action.name} » image {frame:.1f}")
    finally:
        ad.action = saved[0]
        if saved[1] is not None and hasattr(ad, "action_slot"):
            ad.action_slot = saved[1]
        bpy.context.scene.frame_set(saved[2])
    print(f"doigts absents de l'animation source : poing de {best[2]}")
    return best[1]


def _retarget(source, src_action, armature, mapping: dict, held: dict):
    """Action de `source` rejouée sur `armature` aux repos différents (La Crypte en A, Meshy en T).

    À chaque image (pas d'une image de scène, plus la dernière clé), chaque os du corps prend la
    rotation monde de son homologue, corrigée de l'écart de direction des os au repos :
    R = Rsource · Rsource_repos⁻¹ · C · Rcorps_repos, où C est la plus petite rotation qui amène
    la direction (tête → queue) de l'os du corps au repos sur celle de l'os source au repos. La racine
    (hanches) se déplace comme celle de la source, mise à l'échelle des hauteurs de hanches. Les os
    sans homologue sous les mains prennent la pose `held` (poing), les autres restent au repos. Toutes
    les rotations sont écrites (une action qui en omettrait garderait la pose de la précédente)."""
    targets = {dst: src for src, dst in mapping.items()}
    world_t = armature.matrix_world
    q_world_t = _rotation(world_t)
    rest_src = {s: source.matrix_world @ source.data.bones[s].matrix_local for s in mapping}
    correction, offset = {}, {}
    for dst, src in targets.items():
        rest_dst = world_t @ armature.data.bones[dst].matrix_local
        d_src = (rest_src[src].to_3x3().normalized() @ Vector((0.0, 1.0, 0.0))).normalized()
        d_dst = (rest_dst.to_3x3().normalized() @ Vector((0.0, 1.0, 0.0))).normalized()
        correction[dst] = d_dst.rotation_difference(d_src)
        offset[dst] = _rotation(rest_src[src]).inverted() @ correction[dst] @ _rotation(rest_dst)
    order = sorted(armature.data.bones, key=lambda b: len(b.parent_recursive))
    root = next((b for b in order if b.parent is None and b.name in targets), None)
    if root is not None:
        src_root = targets[root.name]
        root_rest_src = rest_src[src_root].translation
        root_rest_dst = world_t @ root.head_local
        ratio = root_rest_dst.z / root_rest_src.z if abs(root_rest_src.z) > 1e-6 else 1.0

    f0, f1 = src_action.frame_range
    frames = [f0 + i for i in range(int(math.floor(f1 - f0)) + 1)]
    if f1 - frames[-1] > 1e-3:
        frames.append(f1)
    use_action(source, src_action)
    keys = {b.name: [] for b in order}
    root_keys = []
    for f in frames:
        bpy.context.scene.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
        pose = {}
        for bone in order:
            rest = bone.matrix_local
            base = rest if bone.parent is None else \
                pose[bone.parent.name] @ bone.parent.matrix_local.inverted() @ rest
            if bone.name in targets:
                src_pb = source.pose.bones[targets[bone.name]]
                q = q_world_t.inverted() @ _rotation(source.matrix_world @ src_pb.matrix) @ offset[bone.name]
                head = base.translation
                if bone is root:
                    moved = (source.matrix_world @ src_pb.head) - root_rest_src
                    head = world_t.inverted() @ (root_rest_dst + moved * ratio)
                pose[bone.name] = Matrix.Translation(head) @ q.to_matrix().to_4x4()
            elif bone.name in held:
                pose[bone.name] = base @ held[bone.name].to_matrix().to_4x4()
            else:
                pose[bone.name] = base
            basis = base.inverted() @ pose[bone.name]
            q = basis.to_quaternion()
            if keys[bone.name] and keys[bone.name][-1].dot(q) < 0:
                q.negate()
            keys[bone.name].append(q)
            if bone is root:
                root_keys.append(basis.translation.copy())

    name = re.sub(r"\.\d{3}$", "", src_action.name)
    bpy.data.actions.remove(src_action)
    return write_action(armature, name, frames, keys, {root.name: root_keys} if root is not None else {})


def write_action(armature, name: str, frames, rotations: dict, locations: dict):
    """Action `name` : `rotations` {os: [quaternion de base par image]}, `locations` {os: [vecteur]},
    clés aux images de scène `frames`, interpolation linéaire. L'action active n'est pas changée."""
    action = bpy.data.actions.new(name)
    ad = armature.animation_data or armature.animation_data_create()
    saved = ad.action
    ad.action = action
    try:
        for path, count, tracks in (("rotation_quaternion", 4, rotations), ("location", 3, locations)):
            for bone, values in tracks.items():
                if path == "rotation_quaternion":
                    armature.pose.bones[bone].rotation_mode = "QUATERNION"
                for i in range(count):
                    fc = action.fcurve_ensure_for_datablock(armature, f'pose.bones["{bone}"].{path}', index=i,
                                                            group_name=bone)
                    fc.keyframe_points.add(len(frames))
                    fc.keyframe_points.foreach_set("co", [x for f, v in zip(frames, values) for x in (f, v[i])])
                    for k in fc.keyframe_points:
                        k.interpolation = "LINEAR"
                    fc.update()
    finally:
        ad.action = saved
    return action


def import_actions(armature: bpy.types.Object, glb: Path) -> list:
    """Ruling R31 : importe les actions d'un autre GLB pour les jouer sur `armature`. Les os se
    correspondent par nom sans préfixe ni casse (`bone_key`). Mêmes noms d'os (R31 : heros_corps →
    heros_torse_nu), ou même repos : les courbes sont gardées, renvoyées sur les os du corps. Repos différents (La
    Crypte, en A, sans doigts) : l'action est reciblée image par image (`_retarget`), doigts du corps
    fermés en poing (`_tightest_fist`). Les objets du GLB sont retirés. Une action dont le nom existe
    déjà dans la scène est écartée (celle du corps l'emporte). Renvoie les noms des actions ajoutées."""
    glb = Path(glb)
    before_objects = set(bpy.context.scene.objects)
    before_actions = set(bpy.data.actions)
    existing = {a.name for a in before_actions}
    held = None
    bpy.ops.import_scene.gltf(filepath=str(glb))
    new_objects = [o for o in bpy.context.scene.objects if o not in before_objects]
    sources = [o for o in new_objects if o.type == "ARMATURE"]
    source = sources[0] if sources else None
    source_bones = {b.name for b in source.data.bones} if source else set()
    mapping = match_bones({b.name: len(b.parent_recursive) for b in source.data.bones} if source else {},
                          {b.name: len(b.parent_recursive) for b in armature.data.bones})
    # R31 : mêmes noms d'os (heros_corps → heros_torse_nu, même squelette Meshy) → courbes gardées
    # même si le repos diffère de quelques degrés (doigts ~26° sur les vrais fichiers). Reciblage
    # seulement quand les noms ont dû être appariés (La Crypte) et que les repos diffèrent.
    same_names = bool(mapping) and all(s == d for s, d in mapping.items())
    same = same_names or (bool(mapping) and _same_rest(source, armature, mapping))
    added, skipped = [], []
    try:
        for action in [a for a in bpy.data.actions if a not in before_actions]:
            base = re.sub(r"\.\d{3}$", "", action.name)
            if base in existing or not mapping:
                skipped.append(base)
                bpy.data.actions.remove(action)
                continue
            if same:
                _rename_bones(action, mapping)
            else:
                if held is None:
                    held = _tightest_fist(armature, [a for a in _object_actions() if a in before_actions])
                action = _retarget(source, action, armature, mapping, held)
            action.use_fake_user = True
            added.append(action.name)
    finally:
        datas = [o.data for o in new_objects if o.data is not None]
        for o in new_objects:
            bpy.data.objects.remove(o, do_unlink=True)
        for d in datas:
            if isinstance(d, bpy.types.Mesh) and d.users == 0:
                bpy.data.meshes.remove(d)
            elif isinstance(d, bpy.types.Armature) and d.users == 0:
                bpy.data.armatures.remove(d)
    if not mapping:
        raise RigError(f"{glb.name} : aucun os commun avec le corps (os du fichier : "
                       f"{', '.join(sorted(source_bones)) or 'aucun'})")
    missing = source_bones - set(mapping)
    if missing:
        print(f"{glb.name} : {len(missing)} os absents du corps, ignorés : {', '.join(sorted(missing))}")
    if not same:
        print(f"{glb.name} : repos différent de celui du corps, actions reciblées ({len(mapping)} os)")
    renamed = [f"{s} → {d}" for s, d in sorted(mapping.items()) if bone_key(s) != bone_key(d)]
    if renamed:
        print(f"{glb.name} : os appariés dans l'ordre de la hiérarchie : {', '.join(renamed)}")
    if skipped:
        print(f"{glb.name} : actions déjà présentes sur le corps, gardées telles quelles : {', '.join(skipped)}")
    print(f"{glb.name} : {len(added)} action(s) importée(s) : {', '.join(added) or 'aucune'}")
    return added


def import_sources(armature, sources: dict) -> None:
    """Importe les actions de plusieurs GLB (`{nom: glb}`) aux noms qui se recouvrent (« idle »,
    « attack »…) : celles de chaque source prennent le préfixe `nom:`, celles du corps `corps:`."""
    def prefix(name):
        for action in _object_actions():
            if ":" not in action.name:
                action.name = f"{name}:{action.name.rsplit('|', 1)[-1]}"
                action.use_fake_user = True

    prefix("corps")
    for name, glb in sources.items():
        import_actions(armature, glb)
        prefix(name)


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
    _decimate(meshes[0], glb.name)
    return meshes[0]


def _decimate(piece, name: str) -> None:
    """Réduit la pièce à MAX_PIECE_FACES faces au plus (fusion d'arêtes, UV conservées)."""
    faces = len(piece.data.polygons)
    if faces <= MAX_PIECE_FACES:
        return
    mod = piece.modifiers.new("Decimation", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = MAX_PIECE_FACES / faces
    with bpy.context.temp_override(object=piece, active_object=piece):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    print(f"{name} : {faces} faces, décimé à {len(piece.data.polygons)}")


def _anchor_names(body, slot) -> dict:
    keywords, side = ANCHORS[slot]
    return {
        g.index: g.name for g in body.vertex_groups
        if _match(g.name, keywords) and (side is None or side in g.name.lower())
    }


def _anchor_region(body, armature, slot):
    """Boîte englobante (monde, repos) des sommets du corps dont l'os dominant est l'os d'ancrage."""
    keywords, side = ANCHORS[slot]
    names = _anchor_names(body, slot)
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


def _hand_bone(armature, slot) -> str:
    """Os principal de la main : parmi les os qui correspondent, le plus proche de la racine (la main
    plutôt que les phalanges `RightHandIndex1`…)."""
    keywords, side = ANCHORS[slot]
    bones = [b for b in armature.data.bones if _match(b.name, keywords) and side in b.name.lower()]
    if not bones:
        raise RigError(f"aucun os de main ({side}) ; os trouvés : {', '.join(b.name for b in armature.data.bones)}")
    return min(bones, key=lambda b: (len(b.parent_recursive), len(b.name))).name


def _apply(piece, matrix) -> None:
    piece.data.transform(matrix)
    piece.data.update()
    bpy.context.view_layer.update()


def _armour_scale(points, region, slot: str, name: str) -> float:
    """Échelle qui met la pièce à sa taille cible. Plastron : largeur de sa bande médiane (TORSO_BAND)
    = TORSO_FIT × largeur du torse. Casque : il englobe la tête sur chaque axe avec une marge HEAD_FIT
    (plus petite échelle telle que chaque dimension ≥ HEAD_FIT × celle de la tête)."""
    lo, hi = _bbox(points)
    if _max_dim((lo, hi)) <= 1e-9:
        raise RigError(f"{name} : pièce de taille nulle, recalage impossible")
    if slot == "torso":
        z0, z1 = (lo.z + (hi.z - lo.z) * f for f in TORSO_BAND)
        band = [p.x for p in points if z0 <= p.z <= z1] or [p.x for p in points]
        width = max(band) - min(band)
        if width <= 1e-9:
            raise RigError(f"{name} : pièce de taille nulle, recalage impossible")
        return TORSO_FIT * (region[1].x - region[0].x) / width
    dims, head = hi - lo, region[1] - region[0]
    return HEAD_FIT * max(head[i] / dims[i] for i in range(3) if dims[i] > 1e-9)


def _fit_armour(piece, region, slot: str, name: str, fit) -> tuple:
    """Recale casque/plastron (échelle uniforme + translation) ; renvoie (recalé, échelle, translation)."""
    points = _world_vertices(piece)
    box = _bbox(points)
    needed = _armour_scale(points, region, slot, name)
    margin = Vector((0.25 * _max_dim(region),) * 3)
    near = (region[0] - margin, region[1] + margin)
    if fit is None and _overlaps(box, near) and 1 / SIZE_TOLERANCE <= needed <= SIZE_TOLERANCE:
        return False, 1.0, Vector()
    scale = needed * (fit.scale if fit else 1.0)
    center = (box[0] + box[1]) / 2
    destination = (region[0] + region[1]) / 2
    height = (box[1].z - box[0].z) * scale
    destination.z = region[1].z + ARMOUR_ABOVE[slot] * height - height / 2
    destination += Vector(fit.offset if fit else (0, 0, 0))
    _apply(piece, Matrix.Translation(destination) @ Matrix.Scale(scale, 4) @ Matrix.Translation(-center))
    if not _overlaps(_bbox(_world_vertices(piece)), region):
        raise RigError(f"{name} : recalage impossible, la pièce ne recoupe pas le corps")
    return True, scale, destination - center


def _blade_axis(points, hafted: bool = False) -> tuple:
    """(axe long, signe pommeau → pointe) d'une pièce à poignée. Le pommeau est du côté où la pièce
    est la plus large (garde) ; arme d'hast (`hafted`) : du côté le plus étroit (le fer est au bout
    large). À largeur égale : lame vers l'avant si l'axe est y, vers le haut si z."""
    lo, hi = _bbox(points)
    dims = hi - lo
    axis = max(range(3), key=lambda i: dims[i])
    others = [i for i in range(3) if i != axis]

    def width(sel):
        pts = [p for p in points if sel((p[axis] - lo[axis]) / dims[axis])]
        return max((max(p[i] for p in pts) - min(p[i] for p in pts)) for i in others) if pts else 0.0

    low_end, high_end = width(lambda t: t < 0.35), width(lambda t: t > 0.65)
    if abs(low_end - high_end) > 0.1 * max(low_end, high_end):
        return axis, (1.0 if (low_end > high_end) != hafted else -1.0)   # pommeau du côté large (épée)
    return axis, {0: 1.0, 1: -1.0, 2: 1.0}[axis]


def _arm_axis(armature, slot: str) -> tuple:
    """(épaule, poignet) monde au repos : tête de l'os de bras le plus haut de la chaîne de la main
    (os dont le nom contient « arm » : Arm, ForeArm), tête de l'os de la main."""
    hand = armature.data.bones[_hand_bone(armature, slot)]
    upper = hand
    while upper.parent is not None and "arm" in upper.parent.name.lower():
        upper = upper.parent
    return armature.matrix_world @ upper.head_local, armature.matrix_world @ hand.head_local


def _perpendicular_basis(d):
    """Deux vecteurs unitaires orthogonaux à d (le premier au plus près de la verticale)."""
    e1 = np.array([0.0, 0.0, 1.0]) - d * d[2]
    if np.linalg.norm(e1) < 1e-6:
        e1 = np.array([0.0, 1.0, 0.0]) - d * d[1]
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(d, e1)


def _sleeve_centres(rel, axis, t_range, step):
    """Centres (boîte englobante dans le plan perpendiculaire à `axis`) des tranches de sommets
    perpendiculaires à `axis`, sur `t_range` ; renvoie (centres (n, 3) relatifs, demi-largeurs)."""
    e1, e2 = _perpendicular_basis(axis)
    t, u, w = rel @ axis, rel @ e1, rel @ e2
    centres, radii = [], []
    for a in np.arange(t_range[0], t_range[1], step):
        sel = (t >= a) & (t < a + step)
        if sel.sum() >= 8:
            cu, cw = (u[sel].min() + u[sel].max()) / 2, (w[sel].min() + w[sel].max()) / 2
            centres.append(axis * (a + step / 2) + e1 * cu + e2 * cw)
            radii.append(max(u[sel].max() - u[sel].min(), w[sel].max() - w[sel].min()) / 2)
    return np.array(centres).reshape(-1, 3), radii


def _align_sleeves(piece, armature, name: str) -> list:
    """Ramène les manches du plastron sur l'axe des bras (voir SLEEVE_*) ; renvoie, par bras corrigé,
    (côté, écart moyen corrigé en m). Une manche inclinée coupée perpendiculairement au bras donne des
    ellipses centrées sur son axe : le centre de chaque tranche est juste si le maillage est dense
    devant la largeur des tranches (cas des pièces Meshy, même décimées)."""
    count = len(piece.data.vertices)
    co = np.empty(count * 3)
    piece.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    report = []
    for slot, side in (("hand_r", "droit"), ("hand_l", "gauche")):
        shoulder, wrist = (np.array(v) for v in _arm_axis(armature, slot))
        length = float(np.linalg.norm(wrist - shoulder))
        if length <= 1e-9:
            continue
        d = (wrist - shoulder) / length
        rel = co - shoulder
        span = (SLEEVE_FIT_FROM * length, SLEEVE_FIT_TO * length)
        centres, radii = _sleeve_centres(rel, d, span, SLEEVE_SLICE * length)
        if len(centres) < 3:
            continue
        e1, e2 = _perpendicular_basis(d)
        t, u, w = rel @ d, rel @ e1, rel @ e2
        ct = centres @ d
        fu, fw = np.polyfit(ct, centres @ e1, 1), np.polyfit(ct, centres @ e2, 1)
        du, dw = np.polyval(fu, t), np.polyval(fw, t)
        ramp = np.clip((t - SLEEVE_RAMP_FROM * length) / ((SLEEVE_FIT_FROM - SLEEVE_RAMP_FROM) * length), 0, 1)
        ramp = ramp * ramp * (3 - 2 * ramp)
        near = np.clip(2 - np.hypot(u - du, w - dw) / max(radii), 0, 1)
        k = (ramp * near)[:, None]
        co = co - k * (du[:, None] * e1 + dw[:, None] * e2)
        report.append((side, float(np.mean(np.hypot(centres @ e1, centres @ e2)))))
    piece.data.vertices.foreach_set("co", co.ravel())
    piece.data.update()
    bpy.context.view_layer.update()
    for side, offset in report:
        print(f"{name} : manche du bras {side} recentrée sur l'os (écart moyen {offset * 100:.1f} cm)")
    return report


def _height_above(tree, point) -> float:
    """Hauteur signée du point au-dessus de la surface la plus proche (négative à l'intérieur)."""
    location, normal, _, _ = tree.find_nearest(point)
    return float("inf") if location is None else (point - location).dot(normal)


def _push_outside(piece, body, name: str) -> int:
    """Repousse hors du corps (au repos) les sommets de la pièce situés sous sa surface ou à moins de
    ARMOUR_SKIN_GAP au-dessus : point le plus proche de la surface + normale × écart. Les arêtes plus
    longues que SKIN_MAX_EDGE et proches du corps sont d'abord subdivisées. Renvoie le nombre de
    sommets déplacés."""
    deps = bpy.context.evaluated_depsgraph_get()
    ev = body.evaluated_get(deps)
    mesh = ev.to_mesh()
    verts = [ev.matrix_world @ v.co for v in mesh.vertices]
    tree = BVHTree.FromPolygons(verts, [tuple(p.vertices) for p in mesh.polygons])
    ev.to_mesh_clear()
    bm = bmesh.new()
    bm.from_mesh(piece.data)
    for _ in range(SKIN_SUBDIVISIONS):
        long_edges = [e for e in bm.edges if e.calc_length() > SKIN_MAX_EDGE
                      and _height_above(tree, (e.verts[0].co + e.verts[1].co) / 2) < 2 * SKIN_MAX_EDGE]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=False)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(piece.data)
    bm.free()
    moved = 0
    for v in piece.data.vertices:
        location, normal, _, _ = tree.find_nearest(v.co)
        if location is not None and (v.co - location).dot(normal) < ARMOUR_SKIN_GAP:
            v.co = location + normal * ARMOUR_SKIN_GAP
            moved += 1
    piece.data.update()
    bpy.context.view_layer.update()
    if moved:
        print(f"{name} : {moved} sommet(s) sous la peau repoussé(s) hors du corps")
    return moved


def _finger_chains(hand) -> list:
    """Chaînes de phalanges (jusqu'à 3 os) des doigts de la main, pouce exclu."""
    chains = []
    for child in hand.children:
        if "thumb" in child.name.lower():
            continue
        chain = [child]
        while len(chain) < 3 and chain[-1].children:
            chain.append(chain[-1].children[0])
        if len(chain) >= 2:
            chains.append(chain)
    return chains


def _fist_grip(armature, slot: str, action) -> tuple | None:
    """Repère de prise mesuré sur le poing fermé : pose de `action` où les doigts sont le plus repliés
    (bouts des doigts au plus près du poignet). Centre du poing = moyenne des centroïdes des
    articulations de chaque doigt (têtes des phalanges + bout) ; axe = du centroïde de l'auriculaire
    (« pinky ») à celui de l'index (à défaut : du dernier doigt au premier), ramené dans le plan de la
    paume. Renvoie (centre, axe) dans le repère
    de l'os de la main, ou None (pas d'action, moins de deux doigts)."""
    if action is None:
        return None
    name = _hand_bone(armature, slot)
    chains = _finger_chains(armature.pose.bones[name])
    if len(chains) < 2:
        return None
    ad = armature.animation_data or armature.animation_data_create()
    saved = (ad.action, getattr(ad, "action_slot", None), armature.data.pose_position,
             bpy.context.scene.frame_current, [t.mute for t in ad.nla_tracks])
    try:
        armature.data.pose_position = "POSE"
        first, last = use_action(armature, action)
        hand = armature.pose.bones[name]

        def curl():
            return sum((c[-1].tail - hand.head).length for c in chains)

        best = None
        for i in range(FIST_SAMPLES + 1):
            frame = first + (last - first) * i / FIST_SAMPLES
            bpy.context.scene.frame_set(int(frame), subframe=frame - int(frame))
            if best is None or curl() < best[0]:
                inverse = hand.matrix.inverted()
                centres = [inverse @ (sum([b.head for b in c] + [c[-1].tail], Vector()) / (len(c) + 1))
                           for c in chains]
                best = (curl(), centres)
        centres = best[1]
        by_name = {c[0].name.lower(): centre for c, centre in zip(chains, centres)}
        index_side = next((v for k, v in by_name.items() if "index" in k), None)
        pinky_side = next((v for k, v in by_name.items() if "pinky" in k or "little" in k), None)
        if index_side is None or pinky_side is None:
            index_side, pinky_side = centres[0], centres[-1]
        axis = index_side - pinky_side
        # La poignée est plaquée contre la paume : l'axe est ramené dans le plan de la paume (repos :
        # direction des doigts, y de l'os, et ligne des jointures, têtes des premières phalanges).
        rest = armature.data.bones[name].matrix_local.inverted()
        heads = {c[0].name.lower(): rest @ armature.data.bones[c[0].name].head_local for c in chains}
        knuckles = (next((v for k, v in heads.items() if "index" in k), None),
                    next((v for k, v in heads.items() if "pinky" in k or "little" in k), None))
        if None not in knuckles:
            palm = Vector((0.0, 1.0, 0.0)).cross(knuckles[0] - knuckles[1])
            if palm.length > 1e-9:
                palm.normalize()
                axis = axis - palm * axis.dot(palm)
        axis = axis.normalized()
        return sum(centres, Vector()) / len(centres), axis
    finally:
        ad.action = saved[0]
        if saved[1] is not None and hasattr(ad, "action_slot"):
            ad.action_slot = saved[1]
        for track, mute in zip(ad.nla_tracks, saved[4]):
            track.mute = mute
        armature.data.pose_position = saved[2]
        bpy.context.scene.frame_set(saved[3])


def _thicken_section(points, axis: int, target: float, slices: int) -> np.ndarray:
    """Épaissit à `target` la section d'une tige allongée selon `axis` : chaque axe de section est écarté
    de son milieu, tranche par tranche (interpolé), là où il est sous la cible, sans jamais la dépasser."""
    points = points.copy()
    t = points[:, axis] - points[:, axis].min()
    index = np.minimum((t / t.max() * slices).astype(int), slices - 1)
    used = [i for i in range(slices) if (index == i).sum() >= 3]
    centres = (np.array(used) + 0.5) * t.max() / slices
    for a in (i for i in range(3) if i != axis):
        lo = np.array([points[index == i, a].min() for i in used])
        hi = np.array([points[index == i, a].max() for i in used])
        factor = np.interp(t, centres, np.maximum(target / np.maximum(hi - lo, 1e-9), 1.0))
        middle = np.interp(t, centres, (lo + hi) / 2)
        offset = points[:, a] - middle
        limit = np.maximum(np.abs(offset), target / 2)
        points[:, a] = middle + np.clip(offset * factor, -limit, limit)
    return points


def _thicken_blade(piece, min_ratio: float, target_ratio: float) -> bool:
    """Épaissit la section d'une épée à lame trop fine (voir BLADE_MIN), puis celle des deux bras de sa
    garde ; `min_ratio` et `target_ratio` : épaisseurs en fraction de la longueur de la pièce, qui ne
    change pas. Renvoie True si l'épée a changé."""
    points = np.array(_world_vertices(piece))
    axis, _ = _blade_axis([Vector(p) for p in points])
    others = [i for i in range(3) if i != axis]
    t = points[:, axis] - points[:, axis].min()
    length = t.max()
    index = np.minimum((t / length * BLADE_SLICES).astype(int), BLADE_SLICES - 1)
    sections = [np.ptp(points[index == i][:, others], axis=0).min()
                for i in range(BLADE_SLICES) if (index == i).sum() >= 3]
    if np.median(sections) >= min_ratio * length:
        return False
    target = target_ratio * length
    points = _thicken_section(points, axis, target, BLADE_SLICES)
    # Bras de la garde : de part et d'autre de la lame, autour du bout de garde le plus écarté.
    wide = max(others, key=lambda i: np.ptp(points[:, i]))
    out = points[:, wide] - (points[:, wide].min() + points[:, wide].max()) / 2
    at = np.median(t[np.abs(out) > 0.8 * np.abs(out).max()])
    for side in (1, -1):
        arm = (np.abs(t - at) < GUARD_REACH * length) & (side * out > target / 2)
        if arm.sum() >= 3:
            points[arm] = _thicken_section(points[arm], wide, target, GUARD_SLICES)
    inverse = piece.matrix_world.inverted()
    for v, p in zip(piece.data.vertices, points):
        v.co = inverse @ Vector(p)
    piece.data.update()
    return True


def _is_hafted(glb: Path) -> bool:
    return glb.stem.lower().startswith(HAFTED_PREFIXES)


def _fit_in_fist(piece, grip, hand_rest, body_height: float, slot: str, fit, hafted: bool = False) -> tuple:
    """Épée dans le poing (R30) : poignée (GRIP_FROM_POMMEL depuis le pommeau) au centre du poing,
    lame le long de l'axe du poing côté index, garde dans le sens des doigts (tranchants vers les
    phalanges) ; `grip` = (centre, axe) dans le repère de l'os de la main, `hand_rest` = matrice
    monde de cet os au repos. Arme d'hast (`hafted`, HAFTED_PREFIXES) : tenue par le bout étroit du
    manche, axe du manche pris sur ses seuls sommets, tranchant du fer vers les phalanges. Renvoie
    (recalé, échelle, translation du point de prise)."""
    points = _world_vertices(piece)
    axis, sign = _blade_axis(points, hafted)
    blade = Vector((0.0, 0.0, 0.0))
    blade[axis] = sign
    target = (hand_rest.to_3x3() @ grip[1]).normalized()
    centre = hand_rest @ grip[0]
    rotation = (Matrix.Rotation(math.pi, 4, _perpendicular(blade)) if blade.dot(target) < -0.99
                else blade.rotation_difference(target).to_matrix().to_4x4())
    _apply(piece, rotation)
    points = _world_vertices(piece)
    t = [p.dot(target) for p in points]
    pommel, length = min(t), max(t) - min(t)
    # Garde : sommets du côté pommeau (≤ 35 % de la longueur), direction de plus grand écart autour
    # de la lame ; tournée vers l'axe des doigts de la main (y de l'os) projeté autour de la lame.
    near = [p - target * p.dot(target) for p in points if p.dot(target) - pommel < 0.35 * length]
    mid = sum(near, Vector()) / len(near)
    if hafted:
        # Fer : sommets du bout opposé (≥ 65 % de la longueur) ; tranchant = le plus loin du manche.
        far = [p - target * p.dot(target) for p in points if p.dot(target) - pommel > 0.65 * length]
        guard = max((p - mid for p in far), key=lambda v: v.length)
    else:
        guard = max((p - mid for p in near), key=lambda v: v.length)
    fingers = hand_rest.to_3x3() @ Vector((0.0, 1.0, 0.0))
    fingers = fingers - target * fingers.dot(target)
    if guard.length > 1e-9 and fingers.length > 1e-9:
        guard, fingers = guard.normalized(), fingers.normalized()
        if guard.dot(fingers) < 0 and not hafted:
            guard = -guard
        angle = math.atan2(guard.cross(fingers).dot(target), guard.dot(fingers))
        _apply(piece, Matrix.Rotation(angle, 4, target))
    points = _world_vertices(piece)
    t = [p.dot(target) for p in points]
    pommel, length = min(t), max(t) - min(t)
    # Arme d'hast : axe du manche sur ses seuls sommets (le fer, d'un seul côté, le décalerait).
    axis_points = [p - target * p.dot(target) for p, tp in zip(points, t)
                   if not hafted or tp - pommel < 0.35 * length]
    on_axis = sum(axis_points, Vector()) / len(axis_points)
    handle = on_axis + target * (pommel + GRIP_FROM_POMMEL[slot] * length)
    scale = HELD_SIZE[slot] * body_height / length * (fit.scale if fit else 1.0)
    destination = centre + Vector(fit.offset if fit else (0, 0, 0))
    _apply(piece, Matrix.Translation(destination) @ Matrix.Scale(scale, 4) @ Matrix.Translation(-handle))
    return True, scale, destination - handle


def _perpendicular(v):
    other = Vector((1.0, 0.0, 0.0)) if abs(v.x) < 0.9 else Vector((0.0, 1.0, 0.0))
    return v.cross(other).normalized()


def _fit_held(piece, region, body_height: float, slot: str, name: str, fit, hafted: bool = False) -> tuple:
    """Pièce tenue : couchée lame vers l'avant (épée), mise à la taille, point de prise sur le centre
    de la main ; renvoie (recalé, échelle, translation du point de prise). Sert quand le poing ne peut
    pas être mesuré (voir `_fist_grip`)."""
    points = _world_vertices(piece)
    lo, hi = _bbox(points)
    if _max_dim((lo, hi)) <= 1e-9:
        raise RigError(f"{name} : pièce de taille nulle, recalage impossible")
    hand = (region[0] + region[1]) / 2
    if slot in GRIP_FROM_POMMEL:
        axis, sign = _blade_axis(points, hafted)
        direction = Vector((0.0, 0.0, 0.0))
        direction[axis] = sign
        if direction.dot(FORWARD) < -0.99:
            rotation = Matrix.Rotation(math.pi, 4, "Z")
        else:
            rotation = direction.rotation_difference(FORWARD).to_matrix().to_4x4()
        _apply(piece, rotation)
        lo, hi = _bbox(_world_vertices(piece))
        length = hi.y - lo.y
        grip = Vector(((lo.x + hi.x) / 2, hi.y - GRIP_FROM_POMMEL[slot] * length, (lo.z + hi.z) / 2))
    else:
        length = _max_dim((lo, hi))
        grip = (lo + hi) / 2
    scale = HELD_SIZE[slot] * body_height / length * (fit.scale if fit else 1.0)
    destination = hand + Vector(fit.offset if fit else (0, 0, 0))
    _apply(piece, Matrix.Translation(destination) @ Matrix.Scale(scale, 4) @ Matrix.Translation(-grip))
    return True, scale, destination - grip


def _fit_shield(piece, armature, body_height: float, body_centre, name: str, fit) -> tuple:
    """Bouclier sanglé sur l'avant-bras (voir SHIELD_*), calé en T-pose ; renvoie (recalé, échelle,
    translation, os de l'avant-bras). Garde sur la pièce ce qu'il faut pour le réorienter à chaque
    action (`orient_shields`) : coude, axe coude → poignet, face actuelle, face voulue."""
    hand = armature.data.bones[_hand_bone(armature, SHIELD_SLOT)]
    forearm = hand.parent or hand
    elbow = armature.matrix_world @ forearm.head_local
    wrist = armature.matrix_world @ hand.head_local
    if (wrist - elbow).length <= 1e-9:
        elbow = armature.matrix_world @ hand.head_local
        wrist = armature.matrix_world @ hand.tail_local
    along = (wrist - elbow).normalized()
    tilt = math.radians(SHIELD_TILT_DEG)
    face = Vector((0.0, 0.0, 1.0)) * math.cos(tilt) + FORWARD * math.sin(tilt)
    face = (face - along * face.dot(along)).normalized()
    model = Matrix((FORWARD, (0.0, 0.0, -1.0), FORWARD.cross(Vector((0.0, 0.0, -1.0))))).transposed()
    target = Matrix((face, along, face.cross(along))).transposed()
    rotation = (target @ model.transposed()).to_4x4()
    lo, hi = _bbox(_world_vertices(piece))
    dims = hi - lo
    if max(dims) <= 1e-9:
        raise RigError(f"{name} : pièce de taille nulle, recalage impossible")
    scale = HELD_SIZE[SHIELD_SLOT] * body_height / dims.z * (fit.scale if fit else 1.0)
    center = (lo + hi) / 2
    gap = FOREARM_RADIUS * body_height + dims.y * scale / 2
    destination = elbow + (wrist - elbow) * SHIELD_ALONG + face * gap + Vector(fit.offset if fit else (0, 0, 0))
    _apply(piece, Matrix.Translation(destination) @ rotation @ Matrix.Scale(scale, 4) @ Matrix.Translation(-center))
    outward = elbow - Vector(body_centre)
    outward.z = 0.0
    outward -= FORWARD * outward.dot(FORWARD)
    if outward.length <= 1e-9:
        raise RigError(f"{name} : avant-bras sur l'axe du corps, côté extérieur indéterminé")
    wanted = outward.normalized() * math.cos(tilt) + FORWARD * math.sin(tilt)
    piece["shield_elbow"] = list(elbow)
    piece["shield_axis"] = list(along)
    piece["shield_face"] = list(rotation.to_3x3() @ Vector((0.0, -1.0, 0.0)))
    piece["shield_wanted"] = list(wanted.normalized())
    piece["shield_out"] = list(outward.normalized())
    return True, scale, destination - center, forearm.name


def _shield_bones(armature, forearm: str) -> tuple:
    """(bras, avant-bras, torse) du bouclier : le bras est le parent de l'avant-bras s'il s'agit d'un os
    de bras du même côté (sinon None : tout sur l'avant-bras) ; le torse, le plus proche ancêtre dont
    le nom contient spine ou chest (None s'il n'y en a pas)."""
    bone = armature.data.bones[forearm]
    side = ANCHORS[SHIELD_SLOT][1]
    upper = bone.parent
    if upper is None or "arm" not in upper.name.lower() or side not in upper.name.lower():
        upper = None
    chest = next((b.name for b in bone.parent_recursive if _match(b.name, ("spine", "chest"))), None)
    return (upper.name if upper else None), forearm, chest


def _set_shield_share(shield, share: float) -> None:
    """Poids du bouclier : `share` sur l'avant-bras, le reste sur le bras (s'il y en a un). Avec un os de
    roulis (tenue de combat), tout le poids va à cet os, enfant de l'avant-bras ; `shield_bones` garde
    l'os dont la rotation mène le bouclier hors roulis (l'avant-bras)."""
    roll = shield.get("shield_roll_bone")
    if roll:
        group = shield.vertex_groups.get(roll) or shield.vertex_groups.new(name=roll)
        group.add(list(range(len(shield.data.vertices))), 1.0, "REPLACE")
        shield["shield_bones"] = {shield["shield_forearm"]: 1.0}
        return
    upper = shield.get("shield_upper")
    weights = [(upper, 1.0 - share), (shield["shield_forearm"], share)] if upper else \
        [(shield["shield_forearm"], 1.0)]
    every = list(range(len(shield.data.vertices)))
    for name, w in weights:
        group = shield.vertex_groups.get(name) or shield.vertex_groups.new(name=name)
        group.add(every, w, "REPLACE")
    shield["shield_bones"] = dict(weights)


def _bone_rotation(armature, name: str):
    """Rotation monde (quaternion) qui mène l'os `name` du repos à sa pose actuelle."""
    rest = armature.matrix_world @ armature.data.bones[name].matrix_local
    pose = armature.matrix_world @ armature.pose.bones[name].matrix
    return (pose @ rest.inverted()).to_quaternion()


def _blended_rotation(armature, weights):
    """Rotation mélangée comme le fait le modificateur Armature en quaternions duaux : somme pondérée
    des quaternions (ramenés dans le même hémisphère), normalisée."""
    total = None
    for name, w in weights:
        q = _bone_rotation(armature, name)
        if total is None:
            total = Vector(q) * w
        else:
            total += Vector(q) * (w if Vector(q).dot(total) >= 0 else -w)
    return Quaternion(total).normalized()


def orient_shields(armature, action, anim: str | None = None) -> None:
    """Tenue de chaque bouclier lié à `armature` pour `action` (`SHIELD_HOLDS[tenue du bouclier][anim]`,
    nom logique ou, à défaut, nom de l'action ; sinon l'entrée "*") : poids bras / avant-bras, puis rotation autour
    de l'axe coude → poignet du repos pour que sa face pointe au mieux, en moyenne sur toutes les images
    de l'action, vers la face voulue (Task 8e) : l'extérieur incliné vers l'avant, fixe dans le monde,
    ou l'avant du torse, tourné avec lui à chaque image. Le score Σ face(φ)·voulue = A cos φ + B sin φ
    est maximal en φ = atan2(B, A). L'image courante de la scène est rétablie."""
    shields = [o for o in armature.children if "shield_face" in o]
    if not shields:
        return
    name = re.sub(r"\.\d{3}$", "", anim or action.name.rsplit("|", 1)[-1]).lower()
    poses = {}
    for o in shields:
        table = SHIELD_HOLDS[o.get("shield_hold", "locomotion")]
        poses[o.name] = table.get(name, table["*"])
        _set_shield_share(o, poses[o.name].forearm_share)
    scene = bpy.context.scene
    current = (scene.frame_current, scene.frame_subframe)
    f0, f1 = (int(math.floor(action.frame_range[0])), int(math.ceil(action.frame_range[1])))
    rotations, wanted = {}, {}
    for f in range(f0, f1 + 1):
        scene.frame_set(f)
        for o in shields:
            weights = [(n, float(w)) for n, w in o["shield_bones"].items()]
            rotations.setdefault(o.name, []).append(_blended_rotation(armature, weights))
            pose = poses[o.name]
            if pose.aim == "chest":
                chest = o.get("shield_chest")
                turn = _bone_rotation(armature, chest) if chest else Quaternion()
                out = math.radians(pose.outward_deg)
                aim = FORWARD * math.cos(out) + Vector(o["shield_out"]) * math.sin(out)
                wanted.setdefault(o.name, []).append(turn @ aim)
            else:
                wanted.setdefault(o.name, []).append(Vector(o["shield_wanted"]))
    scene.frame_set(current[0], subframe=current[1])
    for o in shields:
        if o.get("shield_roll_bone"):
            _key_shield_roll(armature, action, o, range(f0, f1 + 1), rotations[o.name], wanted[o.name])
            continue
        elbow, axis = Vector(o["shield_elbow"]), Vector(o["shield_axis"])
        face = Vector(o["shield_face"])
        side = axis.cross(face)
        a = sum((q @ face).dot(w) for q, w in zip(rotations[o.name], wanted[o.name]))
        b = sum((q @ side).dot(w) for q, w in zip(rotations[o.name], wanted[o.name]))
        phi = math.atan2(b, a)
        if abs(phi) > 1e-6:
            _apply(o, Matrix.Translation(elbow) @ Matrix.Rotation(phi, 4, axis) @ Matrix.Translation(-elbow))
            o["shield_face"] = list(Matrix.Rotation(phi, 3, axis) @ face)


def _key_shield_roll(armature, action, shield, frames, rotations, wanted) -> None:
    """Tenue de combat : roulis φ de l'os du bouclier autour de l'axe coude → poignet, calculé à chaque
    image (comme makeShieldAim de La Crypte, qui vise à chaque image) et écrit dans `action` : un
    roulis unique par action laissait le bouclier de chant, en planche, quand l'avant-bras tourne
    (thrust, bras tendu). φ suit la précédente (continuité), et la garde si la visée est presque
    dans l'axe de l'avant-bras."""
    axis, face = Vector(shield["shield_axis"]), Vector(shield["shield_face"])
    side = axis.cross(face)
    phis, prev = [], 0.0
    for q, w in zip(rotations, wanted):
        a, b = (q @ face).dot(w), (q @ side).dot(w)
        if math.hypot(a, b) > 0.2:
            phi = math.atan2(b, a)
            prev = phi + 2 * math.pi * round((prev - phi) / (2 * math.pi))
        phis.append(prev)
    bone = shield["shield_roll_bone"]
    path = f'pose.bones["{bone}"].rotation_quaternion'
    for layer in getattr(action, "layers", []):
        for strip in layer.strips:
            for bag in strip.channelbags:
                for fc in [fc for fc in bag.fcurves if fc.data_path == path]:
                    bag.fcurves.remove(fc)
    armature.pose.bones[bone].rotation_mode = "QUATERNION"
    keys = [Quaternion((0.0, 1.0, 0.0), phi) for phi in phis]
    for i in range(4):
        fc = action.fcurve_ensure_for_datablock(armature, path, index=i, group_name=bone)
        fc.keyframe_points.add(len(keys))
        fc.keyframe_points.foreach_set("co", [x for f, k in zip(frames, keys) for x in (float(f), k[i])])
        for k in fc.keyframe_points:
            k.interpolation = "LINEAR"
        fc.update()


def _add_roll_bone(armature, forearm: str, elbow, along) -> str:
    """Os du bouclier (tenue de combat) : enfant de l'avant-bras, du coude le long de l'axe coude →
    poignet du repos ; seul le bouclier en dépend."""
    name = "Bouclier_roulis"
    to_arm = armature.matrix_world.inverted()
    previous = bpy.context.view_layer.objects.active
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        eb = armature.data.edit_bones.new(name)
        eb.head = to_arm @ Vector(elbow)
        eb.tail = to_arm @ (Vector(elbow) + Vector(along) * 0.2)
        eb.parent = armature.data.edit_bones[forearm]
        eb.use_connect = False
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
        bpy.context.view_layer.objects.active = previous
    armature.pose.bones[name].rotation_mode = "QUATERNION"
    return name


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


def attach_equipment(body: bpy.types.Object, armature: bpy.types.Object, glb: Path, fit: Fit | None = None,
                     grip_action=None, shield_hold: str = "locomotion") -> bpy.types.Object:
    """Importe une pièce d'équipement, la recale, la lie à l'armature et affiche une ligne de calage.
    `shield_hold` : tenue du bouclier (clé de SHIELD_HOLDS), « combat » pour l'atlas de combat.

    Armure (casque, plastron) : poids recopiés du corps, elle suit sa déformation. Pièce tenue (épée,
    bouclier ; ruling R14) : rigide comme un objet tenu, 100 % sur l'os de la main (épée) ou de
    l'avant-bras (bouclier). Épée : si `grip_action` (l'attaque) est donnée et la main a des doigts,
    la prise est mesurée sur le poing fermé de cette action (`_fist_grip`, R30).
    """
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
        if slot == SHIELD_SLOT:
            moved, scale, move, bone = _fit_shield(piece, armature, body_height, (body_box[0] + body_box[1]) / 2,
                                                   glb.name, fit)
            upper, forearm, chest = _shield_bones(armature, bone)
            piece["shield_forearm"] = forearm
            if upper:
                piece["shield_upper"] = upper
            if chest:
                piece["shield_chest"] = chest
            if shield_hold not in SHIELD_HOLDS:
                raise ValueError(f"tenue du bouclier « {shield_hold} » inconnue ({', '.join(SHIELD_HOLDS)})")
            piece["shield_hold"] = shield_hold
            if shield_hold == "combat":
                piece["shield_roll_bone"] = _add_roll_bone(armature, forearm, piece["shield_elbow"],
                                                           piece["shield_axis"])
            _set_shield_share(piece, SHIELD_HOLDS[shield_hold]["*"].forearm_share)
        elif slot in HELD_SIZE:
            bone = _hand_bone(armature, slot)
            if slot in GRIP_FROM_POMMEL and not _is_hafted(glb):
                size = HELD_SIZE[slot] * (fit.scale if fit else 1.0)
                if _thicken_blade(piece, BLADE_MIN / size, BLADE_TARGET / size):
                    print(f"{glb.stem} : lame plus fine qu'un pixel, section épaissie")
            grip = _fist_grip(armature, slot, grip_action) if slot in GRIP_FROM_POMMEL else None
            if grip is not None:
                hand_rest = armature.matrix_world @ armature.data.bones[bone].matrix_local
                moved, scale, move = _fit_in_fist(piece, grip, hand_rest, body_height, slot, fit, _is_hafted(glb))
                print(f"{glb.stem} : prise mesurée sur le poing fermé de « {grip_action.name} »")
            else:
                moved, scale, move = _fit_held(piece, region, body_height, slot, glb.name, fit, _is_hafted(glb))
            piece.vertex_groups.new(name=bone).add(list(range(len(piece.data.vertices))), 1.0, "REPLACE")
        else:
            moved, scale, move = _fit_armour(piece, region, slot, glb.name, fit)
            if slot == "torso":
                _align_sleeves(piece, armature, glb.name)
                _push_outside(piece, body, glb.name)
            _transfer_weights(piece, body)
        print(f"{glb.stem} ({slot}) : {'recalé' if moved else 'gardé tel quel'}, échelle {scale:.3f}, "
              f"translation ({move.x:+.3f}, {move.y:+.3f}, {move.z:+.3f}) m"
              + (f", correction --fit ×{fit.scale:g} {tuple(fit.offset)}" if fit else ""))
        piece.parent = armature
        piece.matrix_parent_inverse = armature.matrix_world.inverted()
        deform = piece.modifiers.new("Armature", "ARMATURE")
        deform.object = armature
        # Bouclier sur deux os : mélange par quaternions duaux, rigide (un mélange linéaire l'écraserait).
        deform.use_deform_preserve_volume = slot == SHIELD_SLOT
    finally:
        armature.data.pose_position = previous_pose
        bpy.context.view_layer.update()
    return piece
