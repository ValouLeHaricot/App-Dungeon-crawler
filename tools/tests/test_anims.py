"""Choix des actions (noms Meshy/Mixamo), créneaux, échantillonnage des boucles, déplacement intégré
et aperçu rapide de la fabrique."""
import numpy as np
import pytest
from PIL import Image

from factory.__main__ import main, parse_anims
from factory.render import (
    LOOP_ANIMS, RenderSpec, _sample_frames, _use_action, find_action, render_preview, root_motion_warnings,
)
from factory.rig import RigError, import_actions, load_body
from tests.fixtures import make_test_character, make_test_helmet, make_test_sword, reset_scene
import bpy  # noqa: E402 - après factory (chemins)


@pytest.fixture(autouse=True)
def empty_scene():
    reset_scene()
    yield


def _actions(*names):
    for n in names:
        a = bpy.data.actions.new(n)
        a.use_fake_user = True


def test_find_action_ignores_case_and_armature_prefix():
    _actions("Armature|Walking", "Idle_03", "Attack")
    assert find_action("walk").name == "Armature|Walking"
    assert find_action("IDLE").name == "Idle_03"
    assert find_action("attack").name == "Attack"


def test_find_action_prefers_exact_name_over_substring():
    _actions("walk", "walk_back")
    assert find_action("walk").name == "walk"


def test_find_action_ambiguity_and_absence_list_available_actions():
    _actions("Idle_02", "Idle_03", "Walking")
    with pytest.raises(RigError, match=r"« idle » ambiguë : Idle_02, Idle_03 .*--anims idle=<nom>.*Walking"):
        find_action("idle")
    with pytest.raises(RigError, match=r"« hit » introuvable.*Idle_02, Idle_03, Walking"):
        find_action("hit")


def test_find_action_with_explicit_mapping():
    _actions("Armature|Idle_02", "Idle_03")
    assert find_action("idle", "Idle_03").name == "Idle_03"
    assert find_action("idle", "idle_02").name == "Armature|Idle_02"
    with pytest.raises(RigError, match="« Nope » introuvable"):
        find_action("idle", "Nope")


def test_parse_anims():
    assert parse_anims("idle=Idle_03, walk=Walking,attack ,hit") == (
        ["idle", "walk", "attack", "hit"], {"idle": "Idle_03", "walk": "Walking"})
    for bad in ("idle=", "=Idle", "idle,idle"):
        with pytest.raises(ValueError, match="--anims"):
            parse_anims(bad)


def test_use_action_picks_the_object_slot_of_the_armature():
    _, arm = load_body(make_test_character())
    action = bpy.data.actions["bend"]
    other = action.slots.new(id_type="OBJECT", name="Autre")
    action.slots.active = other
    arm.animation_data.action = None
    _use_action(arm, action)
    assert arm.animation_data.action_slot.name_display == arm.name


def test_loops_are_evenly_spaced_including_the_wrap():
    """Boucle de 1 s à 24 i/s (25 clés de 1 à 25) échantillonnée à 7 i/s : 7 images, même pas partout,
    y compris entre la dernière et la première du tour suivant."""
    scene = bpy.context.scene
    fps = scene.render.fps / scene.render.fps_base
    frames = _sample_frames((1.0, 1.0 + fps), 7, loop=True)
    steps = [b - a for a, b in zip(frames, frames[1:] + [frames[0] + fps])]
    assert len(frames) == 7 and max(steps) - min(steps) < 1e-9
    once = _sample_frames((1.0, 1.0 + fps), 7, loop=False)
    assert len(once) == 8 and once[-1] == 1.0 + fps


def _walk_action(arm, distance):
    """Action `walk` qui déplace la racine de `distance` m à l'horizontale (x local de l'os = x monde)."""
    action = bpy.data.actions.new("walk")
    arm.animation_data.action = action
    pb = arm.pose.bones["LegRoot"]
    for frame, x in ((1, 0.0), (25, distance)):
        pb.location = (x, 0, 0)
        pb.keyframe_insert("location", frame=frame)
    pb.location = (0, 0, 0)
    return action


def test_root_motion_in_walk_is_reported_in_french():
    _, arm = load_body(make_test_character())
    moving = _walk_action(arm, 1.2)
    frames = _sample_frames(list(moving.frame_range), 12, loop=True)
    assert "walk" in LOOP_ANIMS
    warnings = root_motion_warnings(arm, {"walk": (moving, frames)}, 1.8)
    assert len(warnings) == 1 and "déplace les hanches" in warnings[0] and "sur place" in warnings[0]


def test_walk_in_place_is_not_reported():
    _, arm = load_body(make_test_character())
    still = _walk_action(arm, 0.02)
    frames = _sample_frames(list(still.frame_range), 12, loop=True)
    assert root_motion_warnings(arm, {"walk": (still, frames)}, 1.8) == []


def test_preview_composites_all_layers_per_direction(tmp_path, capsys):
    spec = RenderSpec(body=make_test_character(), items=[make_test_helmet(), make_test_sword()],
                      anims=["bend"], hero_px=24, out=tmp_path)
    cost = render_preview(spec, tmp_path / "apercu.png")
    with Image.open(tmp_path / "apercu.png") as im:
        w, h = im.size
        assert im.mode == "RGBA" and w % (8 * 4) == 0 and h % 4 == 0
    out = capsys.readouterr().out
    assert out.count("direction ") == 8 * 3 and "action « bend »" in out
    frames = len(_sample_frames(list(bpy.data.actions["bend"].frame_range), 12, loop=False))
    assert cost["renders_full"] == 3 * 8 * frames and cost["estimate_s"] > 0


def test_preview_has_one_row_per_outfit(tmp_path, capsys):
    """Deux casques : deux tenues (lignes), jamais deux casques superposés ; pose = 1re image d'idle."""
    helmet = make_test_helmet()
    other = tmp_path / "casque_b.glb"
    other.write_bytes(helmet.read_bytes())
    spec = RenderSpec(body=make_test_character(), items=[helmet, make_test_sword(), other],
                      anims=["idle"], actions={"idle": "bend"}, hero_px=24, out=tmp_path)
    render_preview(spec, tmp_path / "apercu.png")
    out = capsys.readouterr().out
    assert "tenue 1 : corps, casque_test, epee_test" in out and "tenue 2 : corps, casque_b" in out
    assert "première image de idle" in out
    with Image.open(tmp_path / "apercu.png") as im:
        px = np.array(im)
    half = px.shape[0] // 2
    assert px.shape[0] % (2 * 4) == 0 and (px[:half, ..., 3] > 0).any() and (px[half:, ..., 3] > 0).any()


def test_cli_preview_writes_only_the_preview(tmp_path, capsys):
    code = main(["--body", str(make_test_character()), "--items", str(make_test_helmet()),
                 "--out", str(tmp_path), "--hero-px", "24", "--preview",
                 "--fit", "casque_test=1.05"])
    assert code == 0
    assert sorted(p.name for p in tmp_path.iterdir()) == ["apercu.png"]
    out = capsys.readouterr().out
    assert "Aperçu écrit" in out and "correction --fit ×1.05" in out


def test_cli_rejects_fit_for_unknown_piece(tmp_path, capsys):
    code = main(["--body", str(make_test_character()), "--out", str(tmp_path), "--anims", "bend",
                 "--fit", "casque_9=1.1"])
    assert code == 1 and "casque_9" in capsys.readouterr().err


def _right_hand_tip(arm):
    bpy.context.view_layer.update()
    return arm.matrix_world @ arm.pose.bones["RightHand"].tail


def test_actions_are_imported_from_another_glb_with_the_same_bones():
    """Ruling R31 : le corps (torse nu) n'a pas toutes les animations ; elles viennent d'un autre GLB
    au même squelette, appliquées à l'armature du corps par nom d'os. Les objets du second GLB ne
    restent pas dans la scène."""
    source = make_test_character(action="wave")
    body, arm = load_body(make_test_character())
    before = set(bpy.context.scene.objects)
    names = import_actions(arm, source)
    assert names == ["wave"]
    assert set(bpy.context.scene.objects) == before
    rest = _right_hand_tip(arm)
    action = find_action("wave")
    frames = _use_action(arm, action)
    bpy.context.scene.frame_set(int(frames[1]))
    raised = _right_hand_tip(arm)
    assert (raised - rest).length > 0.5           # le bras du corps se lève vraiment
    assert find_action("bend").name == "bend"      # les actions du corps restent


def test_imported_action_with_a_name_already_on_the_body_is_skipped(capsys):
    source = make_test_character()                 # porte aussi « bend »
    body, arm = load_body(make_test_character())
    assert import_actions(arm, source) == []
    assert find_action("bend").name == "bend"
    assert "déjà" in capsys.readouterr().out


def test_actions_from_a_different_skeleton_are_refused():
    source = make_test_character(prefix="autre_", action="wave")
    body, arm = load_body(make_test_character())
    with pytest.raises(RigError, match="aucun os commun"):
        import_actions(arm, source)


def test_cli_anims_from_renders_an_action_of_the_other_glb(tmp_path, capsys):
    code = main(["--body", str(make_test_character()), "--anims-from", str(make_test_character(action="wave")),
                 "--anims", "idle=wave", "--out", str(tmp_path), "--hero-px", "24", "--preview"])
    assert code == 0, capsys.readouterr().err
    assert "action « wave »" in capsys.readouterr().out
