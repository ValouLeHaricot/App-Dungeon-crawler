"""Prise à deux mains (factory/deux_mains.py) sur un mannequin, puis clips écrits (factory/coups.py) sur le
vrai chevalier (sauté sans incoming/). Les mesures relisent la pose de Blender, pas celle du calcul."""
import math
from pathlib import Path

import bpy
import numpy as np
import pytest
from mathutils import Matrix, Vector

from factory import coups
from factory.deux_mains import ROLL_BONE, Pose, TwoHands, two_bone_ik
from factory.rig import Fit, _fist_grip, attach_equipment, import_sources, load_body, use_action
from tests.fixtures import reset_scene

INCOMING = Path(__file__).resolve().parents[2] / "incoming"
SPACING = 0.12

# Mannequin de 1,8 m en T, en mètres : x vers sa gauche, avant -y.
_BONES = [("Hips", (0, 0, 0.95), (0, 0, 1.05), None), ("Spine", (0, 0, 1.05), (0, 0, 1.2), "Hips"),
          ("Spine2", (0, 0, 1.2), (0, 0, 1.45), "Spine"), ("Head", (0, 0, 1.5), (0, 0, 1.75), "Spine2")]
for _side, _s in (("Left", 1), ("Right", -1)):
    _BONES += [(f"{_side}Arm", (_s * 0.18, 0, 1.4), (_s * 0.46, 0, 1.4), "Spine2"),
               (f"{_side}ForeArm", (_s * 0.46, 0, 1.4), (_s * 0.72, 0, 1.4), f"{_side}Arm"),
               (f"{_side}Hand", (_s * 0.72, 0, 1.4), (_s * 0.80, 0, 1.4), f"{_side}ForeArm"),
               (f"{_side}UpLeg", (_s * 0.1, 0, 0.92), (_s * 0.1, 0, 0.5), "Hips"),
               (f"{_side}Leg", (_s * 0.1, 0, 0.5), (_s * 0.1, 0, 0.08), f"{_side}UpLeg"),
               (f"{_side}Foot", (_s * 0.1, 0, 0.08), (_s * 0.1, -0.15, 0.02), f"{_side}Leg")]
    for _finger, _y in (("Index", -0.03), ("Pinky", 0.03)):
        for _n in range(3):
            _BONES.append((f"{_side}Hand{_finger}{_n + 1}", (_s * (0.80 + 0.03 * _n), _y, 1.4),
                           (_s * (0.83 + 0.03 * _n), _y, 1.4),
                           f"{_side}Hand{_finger}{_n}" if _n else f"{_side}Hand"))


def _dummy():
    """(armature, bâton d'un mètre dans le poing droit, action « grip » aux doigts repliés)."""
    reset_scene()
    arm = bpy.data.objects.new("Armature", bpy.data.armatures.new("Armature"))
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    for name, head, tail, parent in _BONES:
        bone = arm.data.edit_bones.new(name)
        bone.head, bone.tail = head, tail
        bone.parent = arm.data.edit_bones[parent] if parent else None
    bpy.ops.object.mode_set(mode="OBJECT")
    grip = bpy.data.actions.new("grip")
    grip.use_fake_user = True
    arm.animation_data_create().action = grip
    for pb in arm.pose.bones:
        if "Index" in pb.name or "Pinky" in pb.name:
            pb.rotation_mode = "XYZ"
            for frame, deg in ((1, 60), (10, 75)):
                pb.rotation_euler = (math.radians(deg), 0, 0)
                pb.keyframe_insert("rotation_euler", frame=frame)
    centre, axis = _fist_grip(arm, "hand_r", grip)
    rest = arm.data.bones["RightHand"].matrix_local
    at, along = rest @ centre, (rest.to_3x3() @ axis).normalized()
    side = along.orthogonal().normalized() * 0.01
    points = [at + along * t + s * side for t in (-0.2, 0.0, 0.4, 0.8) for s in (-1, 1)]
    mesh = bpy.data.meshes.new("Baton")
    mesh.from_pydata([tuple(p) for p in points], [], [(i, i + 1, i + 3, i + 2) for i in (0, 2, 4)])
    stick = bpy.data.objects.new("Baton", mesh)
    bpy.context.scene.collection.objects.link(stick)
    stick.modifiers.new("Armature", "ARMATURE").object = arm
    return arm, stick, grip


def _vertices(obj) -> np.ndarray:
    ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = ev.to_mesh()
    pts = np.array([tuple(ev.matrix_world @ v.co) for v in mesh.vertices])
    ev.to_mesh_clear()
    return pts


def _bones(arm) -> dict:
    out = {}
    for pb in arm.pose.bones:
        loc, rot, _ = (arm.matrix_world @ pb.matrix).decompose()
        out[pb.name] = (np.array(loc), rot)
    return out


class _Grip:
    """Mesures de la prise dans la pose affichée : centre des poings (mesuré sur l'action aux poings
    fermés) et axe du manche porté par l'os de roulis."""

    def __init__(self, hands, fists):
        self.arm = hands.armature
        self.hands = [(hands.name(s), _fist_grip(self.arm, slot, fists)[0])
                      for s, slot in (("RightHand", "hand_r"), ("LeftHand", "hand_l"))]

    def measure(self) -> tuple:
        """(écart du poing gauche à l'axe du manche, distance le long du manche entre les poings)."""
        world = self.arm.matrix_world
        right, left = (np.array(world @ self.arm.pose.bones[n].matrix @ c) for n, c in self.hands)
        bone = self.arm.pose.bones[ROLL_BONE]
        axis = np.array((world.to_3x3() @ (bone.tail - bone.head)).normalized())
        assert np.linalg.norm(np.array(world @ bone.head) - right) < 0.002      # manche dans le poing droit
        away = left - right
        along = away @ axis
        return np.linalg.norm(away - along * axis), -along


def _frames(arm, action, count, step):
    use_action(arm, action, action.name)
    for i in range(count):
        frame = i * step
        bpy.context.scene.frame_set(math.floor(frame), subframe=frame - math.floor(frame))
        bpy.context.view_layer.update()
        yield i


# --- mannequin ----------------------------------------------------------------------------------

def test_two_bone_ik_reaches_and_bends_towards_the_pole():
    joint, end = two_bone_ik(Vector((0, 0, 0)), Vector((0.4, 0, 0)), Vector((0, 0, -1)), 0.3, 0.25)
    assert (end - Vector((0.4, 0, 0))).length < 1e-6 and joint.z < -0.05
    assert math.isclose(joint.length, 0.3, abs_tol=1e-6) and math.isclose((end - joint).length, 0.25, abs_tol=1e-6)
    _, far = two_bone_ik(Vector((0, 0, 0)), Vector((2, 0, 0)), Vector((0, 0, -1)), 0.3, 0.25)
    assert far.x < 0.55                                          # hors de portée : bras tendu, pas étiré


def test_both_fists_hold_the_haft_and_the_weapon_stays_rigid():
    arm, stick, grip = _dummy()
    hands = TwoHands(arm, stick, grip, SPACING)
    grips, scene = _Grip(hands, grip), bpy.context.scene     # avant `bake`, qui passe les doigts en quaternions
    rest = _vertices(stick)
    bones = hands.current()
    # Trois prises : devant le buste, haute, et hors de portée (l'arme doit revenir vers le corps).
    asked = [((0.0, -0.35, 1.2), (0.0, -0.5, 1.0)), ((0.1, -0.3, 1.45), (-1.0, -0.3, 0.2)), ((0.0, -1.4, 1.3), (0, -1, 0))]
    poses = [hands.solve(Pose(bones, grip=Vector(g), haft=Vector(h))) for g, h in asked]
    assert all(p.error < 0.001 for p in poses)
    assert (poses[0].grip - Vector(asked[0][0])).length < 0.005 and poses[2].grip.y > -0.9
    action = hands.bake("essai", poses, 10)
    in_hand = None
    for i in _frames(arm, action, 3, scene.render.fps / 10):
        off, apart = grips.measure()
        assert off < 0.01 and abs(apart - SPACING) < 0.01, (i, off, apart)
        now = _vertices(stick)
        assert np.allclose(np.linalg.norm(now - now[0], axis=1), np.linalg.norm(rest - rest[0], axis=1), atol=1e-4)
        inverse = (arm.matrix_world @ arm.pose.bones["RightHand"].matrix).inverted()
        local = np.array([tuple(inverse @ Vector(p)) for p in now])
        in_hand = local if in_hand is None else in_hand
        assert np.allclose(local, in_hand, atol=1e-4)            # rigide dans la main droite
        # Coudes : sous la droite épaule → poignet, le gauche du côté gauche.
        for side in ("Left", "Right"):
            a, e, w = (np.array(arm.pose.bones[side + b].head) for b in ("Arm", "ForeArm", "Hand"))
            u = (w - a) / np.linalg.norm(w - a)
            bend = (e - a) - ((e - a) @ u) * u
            assert np.linalg.norm(bend) < 0.01 or bend[2] < 0 or (side == "Left" and bend[0] > 0), (i, side, bend)


def test_roll_turns_the_weapon_around_the_haft_only():
    arm, stick, grip = _dummy()
    hands = TwoHands(arm, stick, grip, SPACING)
    pose = dict(grip=Vector((0, -0.35, 1.2)), haft=Vector((-1, 0, 0)))
    bones = hands.current()
    action = hands.bake("roulis", [hands.solve(Pose(bones, roll=r, **pose)) for r in (0.0, 90.0)], 10)
    a, b = (_vertices(stick) for _ in _frames(arm, action, 2, bpy.context.scene.render.fps / 10))
    middle = lambda p: (p[::2] + p[1::2]) / 2  # noqa: E731 - axe du bâton
    assert np.allclose(middle(a), middle(b), atol=1e-3)
    assert abs((a[1] - a[0]) @ (b[1] - b[0])) < 1e-5             # section tournée de 90°


def test_grip_place_and_size_of_the_weapon():
    arm, stick, grip = _dummy()
    hands = TwoHands(arm, stick, grip, SPACING, grip_at=0.45, size=1.2)
    assert math.isclose(hands.tip - hands.butt, 1.2, abs_tol=1e-3)
    assert math.isclose(-hands.butt / 1.2, 0.45, abs_tol=1e-3)


def test_left_hand_lets_go_and_blend_ends_on_both_poses():
    arm, stick, grip = _dummy()
    hands = TwoHands(arm, stick, grip, SPACING)
    bones = hands.current()
    held = hands.solve(Pose(bones, grip=Vector((0, -0.35, 1.2)), haft=Vector((0, -0.5, 1))))
    free = hands.solve(Pose(bones, left_free=1.0))
    assert (free.bones["LeftHand"].translation - bones["LeftHand"].translation).length < 1e-4
    assert hands.blend(held, free, 0) is held and hands.blend(held, free, 1) is free
    half = hands.solve(hands.blend(held, hands.solve(Pose(bones, grip=Vector((0.1, -0.3, 1.3)), haft=Vector((-1, 0, 0)))), 0.5))
    assert half.error < 0.001


def test_planted_foot_stays_where_it_is_told():
    arm, stick, grip = _dummy()
    hands = TwoHands(arm, stick, grip, SPACING)
    bones = {n: Matrix.Translation((0, -0.1, -0.08)) @ m for n, m in hands.current().items()}
    hands.plant(bones, "Left", Vector((0.12, -0.2, 0.08)), 30)
    ankle, turn = hands.ankle(bones, "Left")
    assert (ankle - Vector((0.12, -0.2, 0.08))).length < 1e-4 and math.isclose(turn, 30, abs_tol=0.01)
    assert bones["LeftLeg"].translation.y < -0.1                 # genou vers l'avant


# --- instants des coups --------------------------------------------------------------------------

def test_every_style_has_a_move_for_every_gesture():
    assert set(coups.COUPS) == {"bouclier", "epee2", "hache2"}
    for style, moves in coups.COUPS.items():
        assert {"tap", "left", "right", "up", "down", "final"} <= set(moves), style
        assert ("lourd" in moves) == (style == "hache2")
        assert all(m["w"] < m["r"] < m["h"] < m["e"] for m in moves.values()), style


# --- vrai chevalier -------------------------------------------------------------------------------

@pytest.fixture(scope="module", params=list(coups.STYLES))
def knight(request):
    crypte, meshy, plus = INCOMING / "crypte", INCOMING / "meshy", INCOMING / "meshy-plus"
    if not (crypte / "hero.glb").is_file():
        pytest.skip("modèles sources absents (incoming/)")
    reset_scene()
    style = coups.STYLES[request.param]
    body, arm = load_body(meshy / "heros_torse_nu.glb")
    glbs = {n: crypte / f"{n}.glb" for n in ("hero", "king", "jailer")} | {"meshy": meshy / "heros_corps.glb"}
    import_sources(arm, {n: glbs[n] for n in style.sources})
    fists = bpy.data.actions[coups.FIST]
    weapon = attach_equipment(body, arm, plus / f"{style.weapon}.glb",
                              Fit(1.25) if style.weapon == "epee_longue" else None, grip_action=fists)
    hands = TwoHands(arm, weapon, fists, style.spacing, style.grip_at, style.size)
    combat, exploration = coups.build_combat(request.param, hands), coups.build_exploration(request.param, hands)
    return request.param, hands, _Grip(hands, fists), combat, exploration


def test_real_hands_never_leave_the_haft(knight):
    style, hands, grips, combat, exploration = knight
    for where, clips, fps in (("combat", combat, 10), ("exploration", exploration, 12)):
        for name, poses in clips.items():
            action = hands.bake(f"{where}.{name}", poses, fps)
            for i in _frames(hands.armature, action, len(poses), bpy.context.scene.render.fps / fps):
                off, apart = grips.measure()
                if name != "death" or poses[i].left_free == 0:
                    assert off < 0.01 and abs(apart - hands.spacing) < 0.01, (style, where, name, i, off, apart)
    assert combat["death"][-1].left_free == 1


def test_real_moves_start_and_end_in_guard(knight):
    style, _, _, combat, _ = knight
    guard = combat["idle"][0]
    for name in {m["clip"] for m in coups.COUPS[style].values()}:
        for pose in (combat[name][0], combat[name][-1]):
            for bone, m in guard.bones.items():
                other = pose.bones[bone]
                angle = m.to_quaternion().rotation_difference(other.to_quaternion()).angle
                assert math.degrees(min(angle, 2 * math.pi - angle)) < 5, (style, name, bone)
                assert (m.translation - other.translation).length < 0.03, (style, name, bone)


def test_real_instants_are_inside_their_clip(knight):
    style, _, _, combat, exploration = knight
    for gesture, m in coups.COUPS[style].items():
        assert m["e"] <= (len(combat[m["clip"]]) - 1) / coups.COMBAT_FPS, (style, gesture)
    assert {"idle", "run", "dodge", "parry", "block", "hit", "death"} <= set(combat)
    assert set(exploration) == {"idle", "walk"}


def test_real_spin_steps_instead_of_sliding(knight):
    """Tournoiement : un tour complet du bassin, et à chaque image au moins un pied immobile au sol."""
    style, hands, _, combat, _ = knight
    if style != "hache2":
        pytest.skip("propre à la double hache")
    poses = combat["lourd"]
    hips = hands.name("Hips")
    turned = 0.0
    for a, b in zip(poses, poses[1:]):
        x, y = (p.bones[hips].to_3x3() @ Vector((1, 0, 0)) for p in (a, b))
        turned += math.degrees(math.atan2(x.x * y.y - x.y * y.x, x.x * y.x + x.y * y.y))
    assert abs(turned - 360) < 15
    for i in range(3, len(poses) - 3):                        # hors fondus avec la garde
        moved = [(hands.ankle(poses[i].bones, s)[0] - hands.ankle(poses[i + 1].bones, s)[0]).length
                 for s in ("Left", "Right")]
        assert min(moved) < 0.02, (i, moved)


def test_cli_asks_for_the_sources_of_a_two_handed_style(tmp_path, capsys):
    from factory.__main__ import main
    assert main(["--body", "x.glb", "--style", "hache2", "--source", "hero=a.glb", "--out", str(tmp_path)]) == 1
    assert "--source manquante(s) : king, jailer, meshy" in capsys.readouterr().err
