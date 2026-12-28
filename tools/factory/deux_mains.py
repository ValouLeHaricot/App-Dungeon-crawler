"""Prise à deux mains : l'arme est rigide dans le poing droit, le poing gauche serre la poignée plus bas.

Les animations d'origine tiennent une arme d'une main (ou deux mains à côté l'une de l'autre) : à chaque
image, les deux bras sont donc résolus (cinématique inverse à deux os) pour que les deux poings soient
sur le manche. Quand une main ne peut pas atteindre sa place, c'est l'arme qui se rapproche du corps.

Une image est une `Pose` : matrices monde (mètres, sans échelle) des os, plus la prise voulue (centre du
poing droit) et l'orientation de l'arme, donnée par la rotation de la main droite (`hand`, animation
d'origine) ou par la direction du manche (`haft`, du poing droit vers la pointe). `TwoHands.solve`
renvoie la même image, bras résolus, prête à être écrite dans une action (`bake`).

Un os `Arme_roulis`, enfant de la main droite et le long du manche, porte l'arme : son roulis la fait
tourner autour du manche (une hache à plat pendant une taille se verrait sinon par la tranche).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, replace

import bpy
from mathutils import Matrix, Quaternion, Vector

from factory.rig import _apply, _fist_grip, use_action
from factory.squelette import SIDES, Skeleton, slerp3, two_bone_ik

ROLL_BONE = "Arme_roulis"
REACH = 0.985            # part de la longueur du bras au-delà de laquelle l'arme se rapproche
MIN_REACH = 0.16         # m : poignet jamais plus près de l'épaule
CHEST_CLEARANCE = 0.12   # m : poings au moins à cette distance devant l'axe du torse, sous le menton
SOLVER_STEPS = 24


@dataclass
class Pose:
    """Une image ; `grip` absent : prise de la main droite de l'animation. `left_free` : 0 = main gauche
    sur le manche, 1 = bras gauche de l'animation (chute). Pose résolue : `source`, les os d'avant (les
    fondus partent d'eux, pour ne pas résoudre deux fois les bras), et `error`, écart des poings au manche (m)."""
    bones: dict
    grip: Vector | None = None
    haft: Vector | None = None
    hand: Matrix | None = None
    roll: float = 0.0
    left_free: float = 0.0
    source: dict | None = None
    error: float = 0.0


class TwoHands(Skeleton):
    """Prise de `weapon` (déjà calée dans le poing droit par `attach_equipment`) à deux mains.

    `fist_action` : action aux poings fermés (`_fist_grip`). `spacing` : distance entre les poings (m).
    `grip_at` : place du poing droit, fraction de la longueur depuis le bout du manche (None : inchangée) ;
    `size` : facteur de taille de l'arme."""

    def __init__(self, armature, weapon, fist_action, spacing: float, grip_at: float | None = None,
                 size: float = 1.0):
        super().__init__(armature)
        self.weapon, self.spacing = weapon, spacing
        fists = [_fist_grip(armature, slot, fist_action) for slot in ("hand_r", "hand_l")]
        self._close_fists(fist_action)
        self._place_weapon(fists[0], grip_at, size)
        self.measure()
        self.grasp(fists)

    def _close_fists(self, action) -> None:
        use_action(self.armature, action)
        bpy.context.scene.frame_set(int(sum(action.frame_range) / 2))
        self.fingers = {b.name: b.matrix_basis.to_quaternion() for side in SIDES
                        for b in self.armature.pose.bones[self.name(side + "Hand")].children_recursive}

    def _place_weapon(self, fist, grip_at, size) -> None:
        """Taille et point de prise, puis os de roulis le long du manche."""
        arm, hand = self.armature, self.name("RightHand")
        m = arm.matrix_world @ arm.data.bones[hand].matrix_local
        centre, axis = m @ fist[0], (m.to_3x3() @ fist[1]).normalized()

        def span():
            t = [(self.weapon.matrix_world @ v.co - centre).dot(axis) for v in self.weapon.data.vertices]
            return min(t), max(t)
        low, high = span()
        shift = 0.0 if grip_at is None else -(grip_at * (high - low) + low) * size
        # Les sommets sont en espace monde au repos (attach_equipment, matrice monde de la pièce neutre).
        _apply(self.weapon, Matrix.Translation(centre + axis * shift) @ Matrix.Scale(size, 4)
               @ Matrix.Translation(-centre))
        self.butt, self.tip = span()
        previous = bpy.context.view_layer.objects.active
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode="EDIT")
        try:
            eb = arm.data.edit_bones.new(ROLL_BONE)
            inverse = arm.matrix_world.inverted()
            eb.head, eb.tail = inverse @ centre, inverse @ (centre + axis * 0.2)
            eb.parent = arm.data.edit_bones[hand]
        finally:
            bpy.ops.object.mode_set(mode="OBJECT")
            bpy.context.view_layer.objects.active = previous
        self.weapon.vertex_groups.clear()
        self.weapon.vertex_groups.new(name=ROLL_BONE).add(list(range(len(self.weapon.data.vertices))), 1.0, "REPLACE")

    # --- poses ----------------------------------------------------------------------------------

    def solve(self, pose: Pose) -> Pose:
        """Les deux poings sur le manche ; renvoie une pose explicite (prise, main, manche atteints)."""
        w = self.forward(pose.bones)
        source = dict(w)
        right = w[self.name("RightHand")]
        centre, fwd, left, up = self.torso(w)
        hand = pose.hand if pose.hand is not None else (right.to_3x3() if pose.haft is None else None)
        haft = (hand @ self.axis["Right"] if hand is not None else pose.haft).normalized()
        grip = (right @ self.centre["Right"] if pose.grip is None else pose.grip).copy()
        shoulder = {s: w[self.name(s + "Arm")].translation for s in SIDES}
        elbow = w[self.name("RightForeArm")].translation
        # Coudes : le droit comme dans l'animation, tiré vers le bas et l'extérieur ; le gauche en bas, dehors.
        pole = {"Right": (elbow - (shoulder["Right"] + right.translation) / 2).normalized() * 0.6
                - (up * 0.6 + left * 0.5) * 0.5,
                "Left": left * 0.55 - up * 0.8 - fwd * 0.15}
        fore = {"Right": (grip - shoulder["Right"]).normalized(),
                "Left": (grip - haft * self.spacing - shoulder["Left"]).normalized()}
        reach = {s: sum(self.lengths[s + "Arm"]) for s in SIDES}
        holds = SIDES if pose.left_free < 1 else ("Right",)

        def wrists():
            rot = {"Right": hand if hand is not None else self.hand_along("Right", haft, fore["Right"]),
                   "Left": self.hand_along("Left", haft, fore["Left"])}
            at = {"Right": grip, "Left": grip - haft * self.spacing}
            return rot, {s: at[s] - rot[s] @ self.centre[s] for s in SIDES}

        for _ in range(SOLVER_STEPS):
            rot, wrist = wrists()
            move = Vector()
            for s in holds:
                d = wrist[s] - shoulder[s]
                move -= d.normalized() * max(d.length - reach[s] * REACH, 0.0) * (0.6 if s == "Right" else 1.0)
                move += d.normalized() * max(MIN_REACH - d.length, 0.0)
            for q in (grip, grip - haft * self.spacing)[:len(holds)]:
                if (q - centre).dot(up) < 0.38 and pose.left_free == 0:
                    move += fwd * max(CHEST_CLEARANCE - (q - centre).dot(fwd), 0.0) * 0.5
            grip = grip + move
            for s in SIDES:
                joint, end = two_bone_ik(shoulder[s], wrist[s] + move, pole[s], *self.lengths[s + "Arm"])
                fore[s] = (end - joint).normalized()
        rot, wrist = wrists()
        chain = ("Arm", "ForeArm", "Hand")
        error = max([self.bend(w, s, chain, wrist[s], pole[s], rot[s]) for s in SIDES][:len(holds)])
        if pose.left_free > 0:
            for part in chain:
                n = self.name("Left" + part)
                w[n] = Matrix.Translation(w[n].translation) @ slerp3(w[n], source[n], pose.left_free).to_4x4()
            w = self.forward(w)
        return replace(pose, bones=w, source=source, grip=grip, haft=haft, hand=rot["Right"], error=error)

    def blend(self, a: Pose, b: Pose, u: float) -> Pose:
        """Fondu de deux poses résolues (u = 0 : a), à résoudre : la prise est mêlée relativement au torse."""
        if u <= 0 or u >= 1:
            return a if u <= 0 else b
        bones = {n: Matrix.Translation(m.translation.lerp(b.source[n].translation, u))
                 @ slerp3(m, b.source[n], u).to_4x4() for n, m in a.source.items()}
        bones = self.forward(bones)
        offsets = [p.grip - p.bones[self.chest].translation for p in (a, b)]
        return Pose(bones, grip=bones[self.chest].translation + offsets[0].lerp(offsets[1], u),
                    hand=slerp3(a.hand, b.hand, u), roll=a.roll + (b.roll - a.roll) * u,
                    left_free=a.left_free + (b.left_free - a.left_free) * u)

    def bake(self, name: str, poses: list, fps: float) -> bpy.types.Action:
        """Écrit des poses résolues dans une action, une par 1/`fps` s : doigts fermés, arme à son roulis."""
        fixed = {bone: [q] * len(poses) for bone, q in self.fingers.items()}
        fixed[ROLL_BONE] = [Quaternion((0, 1, 0), math.radians(p.roll)) for p in poses]
        return self.write(name, [p.bones for p in poses], fps, fixed)
