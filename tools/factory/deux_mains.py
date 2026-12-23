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

from factory.rig import _apply, _fist_grip, bone_key, use_action, write_action

ROLL_BONE = "Arme_roulis"
REACH = 0.985            # part de la longueur du bras au-delà de laquelle l'arme se rapproche
MIN_REACH = 0.16         # m : poignet jamais plus près de l'épaule
CHEST_CLEARANCE = 0.12   # m : poings au moins à cette distance devant l'axe du torse, sous le menton
SOLVER_STEPS = 24
FOREARM_TWIST = 0.5      # part de la torsion de la main reprise par l'avant-bras
SIDES = ("Right", "Left")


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


def _unscaled(matrix) -> Matrix:
    loc, rot, _ = matrix.decompose()
    return Matrix.Translation(loc) @ rot.to_matrix().to_4x4()


def _slerp3(a: Matrix, b: Matrix, u: float) -> Matrix:
    return a.to_quaternion().slerp(b.to_quaternion(), u).to_matrix()


def two_bone_ik(start: Vector, end: Vector, pole: Vector, upper: float, lower: float) -> tuple:
    """(articulation, bout) d'une chaîne `upper` + `lower` partant de `start` vers `end`, pliée du côté de
    `pole` ; le bout reste sur la droite start → end, à portée."""
    d = end - start
    dist = min(max(d.length, abs(upper - lower) + 0.02), upper + lower - 0.002)
    u = d.normalized()
    along = (upper ** 2 - lower ** 2 + dist ** 2) / (2 * dist)
    side = (pole - u * pole.dot(u)).normalized()
    return start + u * along + side * math.sqrt(max(upper ** 2 - along ** 2, 0.0)), start + u * dist


class TwoHands:
    """Prise de `weapon` (déjà calée dans le poing droit par `attach_equipment`) à deux mains.

    `fist_action` : action aux poings fermés (`_fist_grip`). `spacing` : distance entre les poings (m).
    `grip_at` : place du poing droit, fraction de la longueur depuis le bout du manche (None : inchangée) ;
    `size` : facteur de taille de l'arme."""

    def __init__(self, armature, weapon, fist_action, spacing: float, grip_at: float | None = None,
                 size: float = 1.0):
        self.armature, self.weapon, self.spacing = armature, weapon, spacing
        self.names = {bone_key(b.name): b.name for b in armature.data.bones}
        arm = armature.data.bones[self.name("RightArm")]
        self.chest = next(b.name for b in arm.parent_recursive if "spine" in b.name.lower())
        fists = [_fist_grip(armature, slot, fist_action) for slot in ("hand_r", "hand_l")]
        self._close_fists(fist_action)
        self._place_weapon(fists[0], grip_at, size)
        self.world = armature.matrix_world.copy()
        self.rest = {b.name: _unscaled(self.world @ b.matrix_local) for b in armature.data.bones}
        self.order = sorted(armature.data.bones, key=lambda b: len(b.parent_recursive))
        self.centre, self.axis = {}, {}
        for side, (centre, axis) in zip(SIDES, fists):
            hand = armature.data.bones[self.name(side + "Hand")]
            rest = self.rest[hand.name]
            m = self.world @ hand.matrix_local
            self.centre[side] = rest.inverted() @ (m @ centre)
            self.axis[side] = (rest.to_3x3().inverted() @ (m.to_3x3() @ axis)).normalized()
        self.lengths = {}
        for chain in (("Arm", "ForeArm", "Hand"), ("UpLeg", "Leg", "Foot")):
            for side in SIDES:
                a, b, c = (self.rest.get(self.names.get(bone_key(side + part))) for part in chain)
                if a and b and c:
                    self.lengths[side + chain[0]] = ((b.translation - a.translation).length,
                                                     (c.translation - b.translation).length)

    def name(self, short: str) -> str:
        return self.names[bone_key(short)]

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

    def current(self) -> dict:
        """Matrices monde des os dans la pose affichée."""
        return {b.name: _unscaled(self.world @ self.armature.pose.bones[b.name].matrix) for b in self.order}

    def forward(self, bones: dict) -> dict:
        """Mêmes rotations, positions recalculées depuis la racine (longueurs d'os du repos)."""
        out = {}
        for b in self.order:
            rot = bones[b.name].to_quaternion().to_matrix().to_4x4()
            if b.parent is None:
                place = bones[b.name].translation
            else:
                place = (out[b.parent.name] @ self.rest[b.parent.name].inverted() @ self.rest[b.name]).translation
            out[b.name] = Matrix.Translation(place) @ rot
        return out

    def turned(self, bones: dict, root: str, turn: Matrix) -> dict:
        """`root` et tout ce qui en dépend, transformés par `turn` (monde)."""
        moved = {root, *(b.name for b in self.armature.data.bones[root].children_recursive)}
        return {n: turn @ m if n in moved else m for n, m in bones.items()}

    def _bend(self, bones, side, chain, end, pole, last_rot) -> float:
        """Plie `side` + `chain` (haut, milieu, bout) pour amener le bout en `end` ; écart restant (m)."""
        upper, lower, tip = (self.name(side + part) for part in chain)
        start = bones[upper].translation
        joint, reached = two_bone_ik(start, end, pole, *self.lengths[side + chain[0]])
        for bone, child, a, b in ((upper, lower, start, joint), (lower, tip, joint, reached)):
            old = bones[bone].to_3x3()
            # Direction de l'os = vers la tête du suivant au repos (les queues glTF n'y sont pas toujours).
            local = self.rest[bone].to_3x3().inverted() @ (self.rest[child].translation - self.rest[bone].translation)
            rot = (old @ local).rotation_difference(b - a).to_matrix() @ old
            if chain[0] == "Arm" and bone == lower:
                rot = rot @ self._forearm_twist(rot, bone, tip, last_rot)
            bones[bone] = Matrix.Translation(a) @ rot.to_4x4()
        bones[tip] = Matrix.Translation(reached) @ last_rot.to_4x4()
        return (reached - end).length

    def _forearm_twist(self, rot, forearm, hand, hand_rot) -> Matrix:
        def turn(fore, h):
            z = fore.inverted() @ (h @ Vector((0, 0, 1)))
            return math.atan2(z.x, z.z)
        angle = turn(rot, hand_rot) - turn(self.rest[forearm].to_3x3(), self.rest[hand].to_3x3())
        angle = (angle + math.pi) % (2 * math.pi) - math.pi
        return Matrix.Rotation(angle * FOREARM_TWIST, 3, "Y")

    def _hand_along(self, side, haft, forearm) -> Matrix:
        """Rotation de la main : axe du poing sur le manche, main au mieux dans l'axe de l'avant-bras."""
        axis, y = self.axis[side], Vector((0, 1, 0))
        y = (y - axis * y.dot(axis)).normalized()
        out = forearm - haft * forearm.dot(haft)
        out = (out if out.length > 1e-3 else haft.orthogonal()).normalized()
        local = Matrix((axis, y, axis.cross(y))).transposed()
        return Matrix((haft, out, haft.cross(out))).transposed() @ local.transposed()

    def torso(self, bones) -> tuple:
        """(centre, avant, gauche, haut) du torse."""
        turn = bones[self.chest].to_3x3() @ self.rest[self.chest].to_3x3().inverted()
        return (bones[self.chest].translation, *(turn @ Vector(v) for v in ((0, -1, 0), (1, 0, 0), (0, 0, 1))))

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
            rot = {"Right": hand if hand is not None else self._hand_along("Right", haft, fore["Right"]),
                   "Left": self._hand_along("Left", haft, fore["Left"])}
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
        error = max([self._bend(w, s, chain, wrist[s], pole[s], rot[s]) for s in SIDES][:len(holds)])
        if pose.left_free > 0:
            for part in chain:
                n = self.name("Left" + part)
                w[n] = Matrix.Translation(w[n].translation) @ _slerp3(w[n], source[n], pose.left_free).to_4x4()
            w = self.forward(w)
        return replace(pose, bones=w, source=source, grip=grip, haft=haft, hand=rot["Right"], error=error)

    def plant(self, bones: dict, side: str, ankle: Vector, turn: float, pitch: float = 0.0) -> None:
        """Pose le pied : cheville en `ankle` (monde), pied du repos tourné de `turn`° autour de la
        verticale puis basculé de `pitch`° (pointe vers le bas), genou vers l'avant du pied. Sur place."""
        yaw = Matrix.Rotation(math.radians(turn), 3, "Z")
        foot = self.name(side + "Foot")
        toes = [b.name for b in self.armature.data.bones[foot].children_recursive]
        rot = yaw @ Matrix.Rotation(math.radians(pitch), 3, "X") @ self.rest[foot].to_3x3()
        self._bend(bones, side, ("UpLeg", "Leg", "Foot"), ankle, yaw @ Vector((0, -1, 0)), rot)
        for toe in toes:
            bones[toe] = bones[foot] @ self.rest[foot].inverted() @ self.rest[toe]

    def ankle(self, bones: dict, side: str) -> tuple:
        """(position de la cheville, lacet en degrés du pied par rapport au repos)."""
        m = bones[self.name(side + "Foot")]
        d = m.to_3x3() @ self.rest[self.name(side + "Foot")].to_3x3().inverted() @ Vector((0, -1, 0))
        return m.translation.copy(), math.degrees(math.atan2(d.x, -d.y))

    def blend(self, a: Pose, b: Pose, u: float) -> Pose:
        """Fondu de deux poses résolues (u = 0 : a), à résoudre : la prise est mêlée relativement au torse."""
        if u <= 0 or u >= 1:
            return a if u <= 0 else b
        bones = {n: Matrix.Translation(m.translation.lerp(b.source[n].translation, u))
                 @ _slerp3(m, b.source[n], u).to_4x4() for n, m in a.source.items()}
        bones = self.forward(bones)
        offsets = [p.grip - p.bones[self.chest].translation for p in (a, b)]
        return Pose(bones, grip=bones[self.chest].translation + offsets[0].lerp(offsets[1], u),
                    hand=_slerp3(a.hand, b.hand, u), roll=a.roll + (b.roll - a.roll) * u,
                    left_free=a.left_free + (b.left_free - a.left_free) * u)

    def bake(self, name: str, poses: list, fps: float) -> bpy.types.Action:
        """Écrit des poses résolues dans une action, une par 1/`fps` s à partir de l'image de scène 0."""
        scene = bpy.context.scene
        step = scene.render.fps / scene.render.fps_base / fps
        frames = [i * step for i in range(len(poses))]
        rotations, locations = {b.name: [] for b in self.order}, {}
        rotations[ROLL_BONE] = []
        inverse, root = self.world.inverted(), self.order[0]
        locations[root.name] = []
        for pose in poses:
            for b in self.order:
                rest = self.rest[b.name] if b.parent is None else \
                    pose.bones[b.parent.name] @ self.rest[b.parent.name].inverted() @ self.rest[b.name]
                if b.name in self.fingers:
                    q = self.fingers[b.name].copy()
                elif b.name == ROLL_BONE:
                    q = Quaternion((0, 1, 0), math.radians(pose.roll))
                else:
                    q = (rest.inverted() @ pose.bones[b.name]).to_quaternion()
                track = rotations[b.name]
                if track and track[-1].dot(q) < 0:
                    q.negate()
                track.append(q)
            head = inverse @ pose.bones[root.name].translation
            locations[root.name].append(root.matrix_local.inverted() @ head)
        action = write_action(self.armature, name, frames, rotations, locations)
        action.use_fake_user = True
        return action
