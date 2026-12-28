"""Os d'un personnage en repère monde, sans échelle : lire une pose, la tourner, plier un bras ou une jambe vers un
point (cinématique inverse à deux os), l'écrire dans une action. Une pose est un dict {os: matrice monde}."""
from __future__ import annotations

import math

import bpy
from mathutils import Matrix, Vector

from factory.rig import bone_key, write_action

FOREARM_TWIST = 0.5      # part de la torsion de la main reprise par l'avant-bras
SIDES = ("Right", "Left")


def unscaled(matrix) -> Matrix:
    loc, rot, _ = matrix.decompose()
    return Matrix.Translation(loc) @ rot.to_matrix().to_4x4()


def slerp3(a: Matrix, b: Matrix, u: float) -> Matrix:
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


class Skeleton:
    """Os de `armature` : noms sans préfixe (`name`), repos, longueurs des bras et des jambes."""

    def __init__(self, armature):
        self.armature = armature
        self.names = {bone_key(b.name): b.name for b in armature.data.bones}
        arm = armature.data.bones[self.name("RightArm")]
        self.chest = next(b.name for b in arm.parent_recursive if "spine" in b.name.lower())
        self.measure()

    def measure(self) -> None:
        """Repos et ordre des os (à refaire si un os est ajouté)."""
        armature = self.armature
        self.world = armature.matrix_world.copy()
        self.rest = {b.name: unscaled(self.world @ b.matrix_local) for b in armature.data.bones}
        self.order = sorted(armature.data.bones, key=lambda b: len(b.parent_recursive))
        self.lengths = {}
        for chain in (("Arm", "ForeArm", "Hand"), ("UpLeg", "Leg", "Foot")):
            for side in SIDES:
                a, b, c = (self.rest.get(self.names.get(bone_key(side + part))) for part in chain)
                if a and b and c:
                    self.lengths[side + chain[0]] = ((b.translation - a.translation).length,
                                                     (c.translation - b.translation).length)

    def grasp(self, fists: list) -> None:
        """Prise de chaque main (`_fist_grip`, droite puis gauche) : centre et axe du poing dans le repère de sa main."""
        self.centre, self.axis = {}, {}
        for side, (centre, axis) in zip(SIDES, fists):
            hand = self.armature.data.bones[self.name(side + "Hand")]
            rest, m = self.rest[hand.name], self.world @ hand.matrix_local
            self.centre[side] = rest.inverted() @ (m @ centre)
            self.axis[side] = (rest.to_3x3().inverted() @ (m.to_3x3() @ axis)).normalized()

    def name(self, short: str) -> str:
        return self.names[bone_key(short)]

    def current(self) -> dict:
        """Matrices monde des os dans la pose affichée."""
        return {b.name: unscaled(self.world @ self.armature.pose.bones[b.name].matrix) for b in self.order}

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

    def bend(self, bones, side, chain, end, pole, last_rot) -> float:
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

    def hand_along(self, side, haft, forearm) -> Matrix:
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

    def plant(self, bones: dict, side: str, ankle: Vector, turn: float, pitch: float = 0.0) -> None:
        """Pose le pied : cheville en `ankle` (monde), pied du repos tourné de `turn`° autour de la
        verticale puis basculé de `pitch`° (pointe vers le bas), genou vers l'avant du pied. Sur place."""
        yaw = Matrix.Rotation(math.radians(turn), 3, "Z")
        foot = self.name(side + "Foot")
        toes = [b.name for b in self.armature.data.bones[foot].children_recursive]
        rot = yaw @ Matrix.Rotation(math.radians(pitch), 3, "X") @ self.rest[foot].to_3x3()
        self.bend(bones, side, ("UpLeg", "Leg", "Foot"), ankle, yaw @ Vector((0, -1, 0)), rot)
        for toe in toes:
            bones[toe] = bones[foot] @ self.rest[foot].inverted() @ self.rest[toe]

    def ankle(self, bones: dict, side: str) -> tuple:
        """(position de la cheville, lacet en degrés du pied par rapport au repos)."""
        m = bones[self.name(side + "Foot")]
        d = m.to_3x3() @ self.rest[self.name(side + "Foot")].to_3x3().inverted() @ Vector((0, -1, 0))
        return m.translation.copy(), math.degrees(math.atan2(d.x, -d.y))

    def write(self, name: str, poses: list, fps: float, fixed: dict | None = None) -> bpy.types.Action:
        """Écrit des poses dans une action, une par 1/`fps` s à partir de l'image de scène 0. `fixed` : os écrits à part,
        {nom: [rotation locale par image]}."""
        scene, fixed = bpy.context.scene, fixed or {}
        step = scene.render.fps / scene.render.fps_base / fps
        rotations = {b.name: [] for b in self.order}
        inverse, root = self.world.inverted(), self.order[0]
        locations = {root.name: []}
        for i, bones in enumerate(poses):
            for b in self.order:
                if b.name in fixed:
                    q = fixed[b.name][i].copy()
                else:
                    rest = self.rest[b.name] if b.parent is None else \
                        bones[b.parent.name] @ self.rest[b.parent.name].inverted() @ self.rest[b.name]
                    q = (rest.inverted() @ bones[b.name]).to_quaternion()
                track = rotations[b.name]
                if track and track[-1].dot(q) < 0:
                    q.negate()
                track.append(q)
            head = inverse @ bones[root.name].translation
            locations[root.name].append(root.matrix_local.inverted() @ head)
        action = write_action(self.armature, name, [i * step for i in range(len(poses))], rotations, locations)
        action.use_fake_user = True
        return action
