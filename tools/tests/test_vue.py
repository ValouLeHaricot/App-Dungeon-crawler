"""Prise de vue des planches de combat : caméra plus basse et direction décalée, étiquettes inchangées."""
import json
import math

import numpy as np
import pytest
from PIL import Image

from factory.__main__ import main
from factory.render import ELEVATION_DEG, RenderSpec, _camera_basis, render_layers
from tests.fixtures import make_test_character, reset_scene


@pytest.fixture(autouse=True)
def empty_scene():
    reset_scene()
    yield


def test_elevation_and_fractional_direction_place_the_camera():
    assert ELEVATION_DEG == 30.0
    for given, expected in ((_camera_basis(5, 8), 30.0), (_camera_basis(4.8, 8, 18.0), 18.0)):
        right, up, forward = given
        assert math.isclose(math.degrees(math.asin(-forward[2])), expected, abs_tol=1e-9)
        assert abs(right @ up) < 1e-12 and abs(right[2]) < 1e-12
    a, b = _camera_basis(5, 8, 18.0)[0], _camera_basis(4.8, 8, 18.0)[0]
    assert math.isclose(math.degrees(math.acos(a @ b)), 9.0, abs_tol=1e-6)
    a, b = _camera_basis(1, 8, 18.0)[0], _camera_basis(0.75, 8, 18.0)[0]
    assert math.isclose(math.degrees(math.acos(a @ b)), 11.25, abs_tol=1e-6)


def _render(out, **kw):
    reset_scene()
    render_layers(RenderSpec(body=make_test_character(), items=[], anims=["bend"], hero_px=40, dirs=[5], out=out, **kw))
    meta = json.loads((out / "rendu.json").read_text())
    with Image.open(out / "corps" / "bend" / "5_0.png") as im:
        return meta, np.array(im)


def test_default_view_is_unchanged_and_a_view_keeps_label_and_height(tmp_path):
    plain, image = _render(tmp_path / "a")
    same, again = _render(tmp_path / "b", elevation=30.0)
    assert plain["elevation_deg"] == 30.0 and "vue" not in plain and same["cell"] == plain["cell"]
    assert (image == again).all()
    low, other = _render(tmp_path / "c", elevation=18.0, view=4.8)
    assert low["vue"] == {"elevation": 18.0, "k": 4.8} and low["dirs"] == [5] and low["elevation_deg"] == 18.0
    assert other.shape != image.shape or (other != image).any()
    # La taille visée vaut dans la vue demandée : 40 px au repos, contour compris (corps droit, 1re image).
    for im in (image, other):
        rows = np.flatnonzero((im[..., 3] > 0).any(axis=1))
        assert abs(rows[-1] - rows[0] + 1 - 40) <= 1


def test_a_view_needs_one_single_direction(tmp_path):
    with pytest.raises(ValueError, match="une seule direction"):
        RenderSpec(body=tmp_path, items=[], anims=[], out=tmp_path, view=4.8).rendered_dirs()


def test_cli_writes_the_view_in_the_body_sheet(tmp_path):
    assert main(["--body", str(make_test_character()), "--anims", "bend", "--hero-px", "24", "--dirs", "1",
                 "--elevation", "18", "--vue", "0.75", "--out", str(tmp_path / "o")]) == 0
    sheet = json.loads((tmp_path / "o" / "corps.json").read_text())
    assert sheet["vue"] == {"elevation": 18.0, "k": 0.75} and sheet["anims"]["bend"]["dirs"] == [1]
    assert len(sheet["anims"]["bend"]["rects"][1]) > 0 and "coups" not in sheet


def test_interrupted_render_resumes_where_it_stopped(tmp_path, monkeypatch):
    """`--reprise` : seules les images manquantes sont refaites, et la planche est la même."""
    from factory import render
    args = ["--body", str(make_test_character()), "--anims", "bend", "--hero-px", "24", "--dirs", "1",
            "--reprise", str(tmp_path / "images")]
    assert main([*args, "--out", str(tmp_path / "a")]) == 0
    images = sorted((tmp_path / "images" / "corps" / "bend").glob("1_*.depth.png"))
    images[1].unlink()
    calls, original = [], render._render_layer
    monkeypatch.setattr(render, "_render_layer", lambda *a: calls.append(1) or original(*a))
    assert main([*args, "--out", str(tmp_path / "b")]) == 0
    assert len(calls) == 1 and len(images) > 1
    assert (tmp_path / "a" / "corps.png").read_bytes() == (tmp_path / "b" / "corps.png").read_bytes()


def test_resumed_render_redoes_only_the_images_whose_pose_changed(tmp_path, monkeypatch):
    """Un clip retouché n'est jamais mêlé à ses anciennes images ; le reste est gardé, recadré si la cellule change."""
    from factory import render
    calls, original, posed = [], render._render_layer, render._pose
    monkeypatch.setattr(render, "_render_layer", lambda *a: calls.append(1) or original(*a))

    def run(out, images):
        reset_scene()
        calls.clear()
        assert main(["--body", str(make_test_character()), "--anims", "bend", "--hero-px", "24", "--dirs", "1",
                     "--reprise", str(images), "--out", str(out)]) == 0
        return len(calls)

    total = run(tmp_path / "a", tmp_path / "images")
    assert total > 1 and run(tmp_path / "a", tmp_path / "images") == 0

    # Première image du clip : le personnage lève tout son corps, la cellule grandit.
    def raised(armature, frame, anim, objs):
        posed(armature, frame, anim, objs)
        armature.location.z = 0.5 if frame == start[0] else 0.0
        render.bpy.context.view_layer.update()
    start = []
    frames = render._sample_frames
    monkeypatch.setattr(render, "_sample_frames", lambda *a: start.clear() or (start.append((f := frames(*a))[0]) or f))
    monkeypatch.setattr(render, "_pose", raised)
    assert run(tmp_path / "b", tmp_path / "images") == 1
    run(tmp_path / "c", tmp_path / "neuf")
    assert (tmp_path / "b" / "corps.png").read_bytes() == (tmp_path / "c" / "corps.png").read_bytes()
    assert (tmp_path / "b" / "corps.json").read_bytes() == (tmp_path / "c" / "corps.json").read_bytes()
