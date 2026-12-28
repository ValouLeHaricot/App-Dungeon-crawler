"""Clips du jeu au bouclier dont les bras sont réécrits : les autres sont ceux de La Crypte, tels quels.

- `block` (action « Garde », et face à un monstre qui attaque) et `parry` : dans La Crypte le bouclier se lève contre la
  poitrine, donc caché par le dos du chevalier vu d'ici. Le corps reste celui de l'attente, ramassé ; l'épaule gauche
  avance et le bras tend le bouclier vers l'ennemi, à côté du corps à l'écran.
- `upper` (geste vers le haut) : l'épée passait de la cuisse à l'arrière du casque entre deux images, pointée vers
  l'ennemi (vue en bout). Le bras droit remonte devant le corps, lame de profil.

Même durée et même cadence que l'action d'origine, qui reste dans la scène sous un autre nom.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, fields

import bpy
from mathutils import Matrix, Vector

from factory.rig import _fist_grip, use_action
from factory.squelette import Skeleton, slerp3

ORIGINAL = "origine:"          # préfixe des actions remplacées
WRIST_ROLL = 65.0              # ° autour du manche : le fer d'une hache se voit de face, pas par la tranche


@dataclass(frozen=True)
class Arms:
    """Bras à l'image `at`, en mètres depuis le haut du buste (droite, vers l'ennemi, haut) et en degrés. `shield` :
    poignet gauche ; `sword` : poing droit, `aim` : direction de l'arme (azimut, + à gauche ; élévation). `twist`,
    `lean` : buste tourné (+ gauche) et penché. Un bras à None reste celui de l'animation."""
    at: float
    shield: tuple | None = None
    sword: tuple | None = None
    aim: tuple = (0.0, 0.0)
    twist: float = 0.0
    lean: float = 0.0


RAISED = dict(shield=(0.40, 0.36, 0.10), sword=(0.30, 0.02, -0.34), aim=(-60, -18), twist=-65, lean=-22)
GUARD = [Arms(0, **RAISED), Arms(10, **{**RAISED, "shield": (0.40, 0.36, 0.115)}), Arms(20, **RAISED)]
PARRY = [Arms(0, **RAISED), Arms(3, **RAISED),
         Arms(4, shield=(0.46, 0.44, 0.16), sword=(0.30, -0.04, -0.34), aim=(-60, -18), twist=-72, lean=-8),
         Arms(6, shield=(0.34, 0.32, 0.12), sword=(0.30, -0.02, -0.34), aim=(-60, -18), twist=-56, lean=-30),
         Arms(10, **RAISED), Arms(19, **RAISED)]
UPPER = [Arms(7, sword=(0.26, 0.10, -0.40), aim=(-75, -55)), Arms(9, sword=(0.30, 0.10, -0.42), aim=(-80, -62)),
         Arms(10, sword=(0.26, 0.34, -0.26), aim=(-62, -28)), Arms(11, sword=(0.20, 0.46, 0.02), aim=(-50, 22)),
         Arms(12, sword=(0.16, 0.36, 0.30), aim=(-40, 62)), Arms(14, sword=(0.14, 0.26, 0.36), aim=(-30, 80))]


def write_clips(armature, fists, fps: float, anims) -> None:
    """Remplace les actions `block`, `parry`, `upper` d'`armature` parmi `anims`. `fists` : action aux poings fermés."""
    wanted = [n for n in ("block", "parry", "upper") if n in anims]
    if not wanted:
        return
    bones = Skeleton(armature)
    bones.grasp([_fist_grip(armature, slot, fists) for slot in ("hand_r", "hand_l")])
    idle = _sampled(bones, "idle", fps)
    for name in wanted:
        own = _sampled(bones, name, fps)
        if name == "upper":
            poses = [_posed(bones, body, _at(UPPER, i)) if UPPER[0].at <= i <= UPPER[-1].at else body
                     for i, body in enumerate(own)]
        else:
            keys, count = (GUARD, 21) if name == "block" else (PARRY, len(own))
            poses = [_posed(bones, idle[i % (len(idle) - 1)], _at(keys, i)) for i in range(count)]
            if name == "block":                       # le bouclier se lève depuis l'attente
                poses[:3] = [_mixed(bones, idle[i], poses[i], i / 3) for i in range(3)]
        old = bpy.data.actions[name]
        old.name = ORIGINAL + name
        bones.write(name, poses, fps)


def _sampled(bones: Skeleton, name: str, fps: float) -> list:
    """Poses de l'action `name`, première et dernière clés comprises, à environ `fps` par seconde."""
    action, scene = bpy.data.actions[name], bpy.context.scene
    first, last = use_action(bones.armature, action, name)
    steps = max(1, round((last - first) * scene.render.fps_base / scene.render.fps * fps))
    out = []
    for i in range(steps + 1):
        frame = first + (last - first) * i / steps
        scene.frame_set(math.floor(frame), subframe=frame - math.floor(frame))
        bpy.context.view_layer.update()
        out.append(bones.current())
    return out


def _at(keys: list, frame: float) -> Arms:
    for a, b in zip(keys, keys[1:]):
        if frame <= b.at:
            u = (frame - a.at) / (b.at - a.at)
            mix = lambda x, y: None if x is None else tuple(map(mix, x, y)) if isinstance(x, tuple) else x + (y - x) * u  # noqa: E731
            return Arms(**{f.name: mix(getattr(a, f.name), getattr(b, f.name)) for f in fields(Arms)})
    return keys[-1]


def _posed(bones: Skeleton, body: dict, key: Arms) -> dict:
    pose = bones.forward(body)
    if key.twist or key.lean:
        root = bones.name("Spine")
        turn = Matrix.Rotation(math.radians(key.twist), 4, "Z") @ Matrix.Rotation(math.radians(key.lean), 4, "X")
        at = Matrix.Translation(pose[root].translation)
        pose = bones.turned(pose, root, at @ turn @ at.inverted())
        # Le regard reste sur l'ennemi.
        neck = bones.name("Neck")
        at = Matrix.Translation(pose[neck].translation)
        pose = bones.turned(pose, neck, at @ Matrix.Rotation(math.radians(-key.twist), 4, "Z") @ at.inverted())
    top = pose[bones.chest].translation.copy()
    place = lambda p: top + Vector((-p[0], -p[1], p[2]))  # noqa: E731 - droite du chevalier = -x, ennemi = -y
    chain = ("Arm", "ForeArm", "Hand")
    if key.shield:
        fore, hand = bones.name("LeftForeArm"), bones.name("LeftHand")
        held = pose[fore].to_3x3().inverted() @ pose[hand].to_3x3()
        bones.bend(pose, "Left", chain, place(key.shield), Vector((0.8, 0.0, -0.6)), pose[hand].to_3x3())
        pose[hand] = Matrix.Translation(pose[hand].translation) @ (pose[fore].to_3x3() @ held).to_4x4()
    if key.sword:
        azimuth, elevation = (math.radians(a) for a in key.aim)
        haft = Vector((math.sin(azimuth) * math.cos(elevation), -math.cos(azimuth) * math.cos(elevation), math.sin(elevation)))
        fist, shoulder = place(key.sword), pose[bones.name("RightArm")].translation
        fore = (fist - shoulder).normalized()
        for _ in range(8):                            # main sur le manche, avant-bras vers le poing
            turn = Matrix.Rotation(math.radians(WRIST_ROLL), 3, haft) @ bones.hand_along("Right", haft, fore)
            wrist = fist - turn @ bones.centre["Right"]
            bones.bend(pose, "Right", chain, wrist, Vector((-0.5, 0.4, -0.7)), turn)
            fore = (pose[bones.name("RightHand")].translation - pose[bones.name("RightForeArm")].translation).normalized()
    # Doigts, et os du bouclier : solidaires de leur main et de leur avant-bras.
    return bones.forward({**pose, **_followers(bones, body, pose)})


def _followers(bones: Skeleton, before: dict, after: dict) -> dict:
    out = {}
    for side in ("Right", "Left"):
        for part in ("Hand", "ForeArm"):
            parent = bones.name(side + part)
            moved = after[parent].to_3x3() @ before[parent].to_3x3().inverted()
            for b in bones.armature.data.bones[parent].children_recursive:
                if b.name != bones.name(side + "Hand") and (part == "Hand" or b.name not in out):
                    out[b.name] = Matrix.Translation(after[b.name].translation) @ (moved @ before[b.name].to_3x3()).to_4x4()
    return out


def _mixed(bones: Skeleton, a: dict, b: dict, u: float) -> dict:
    return bones.forward({n: Matrix.Translation(m.translation.lerp(b[n].translation, u)) @ slerp3(m, b[n], u).to_4x4()
                          for n, m in a.items()})
