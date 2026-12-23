"""Pièces provisoires de l'étage généré : escalier, arche ouverte, mur nu, coffre ouvert."""
import json
import shutil

import numpy as np
import pytest
from PIL import Image

from pixel.decor_niveau import BAY, STEPS, build, load_piece
from pixel.palette import ASSETS, load_palette

NAMES = ["escalier", "escalier_ferme", "mur_arriere_nu", "arche_ouverte", "coffre_ouvert", "mur_bout"]
SOURCES = ["sol_dalles_a", "mur_arriere_droit_c", "arche_grille", "coffre", "mur_arriere_coin"]


@pytest.fixture
def folder(tmp_path):
    index = json.loads((ASSETS / "decor/index.json").read_text())
    for name in SOURCES:
        shutil.copy(ASSETS / "decor" / f"{name}.png", tmp_path)
    (tmp_path / "index.json").write_text(json.dumps({n: index[n] for n in SOURCES}))
    return tmp_path


def test_pieces_use_only_the_palette_with_hard_alpha(folder):
    assert build(folder) == NAMES
    allowed = {tuple(c) for c in load_palette()}
    index = json.loads((folder / "index.json").read_text())
    for name in NAMES:
        rgba = load_piece(folder, name)
        assert set(np.unique(rgba[..., 3])) <= {0, 255}, name
        assert {tuple(c) for c in rgba[rgba[..., 3] == 255][:, :3]} <= allowed, name
        assert (index[name]["width"], index[name]["height"]) == (rgba.shape[1], rgba.shape[0])
        assert index[name]["provisoire"] is True


def test_committed_pieces_are_the_ones_the_script_makes(folder):
    build(folder)
    for name in NAMES:
        assert np.array_equal(load_piece(folder, name), load_piece(ASSETS / "decor", name)), name


def test_stairs_go_down_into_the_dark_within_the_tile(folder):
    build(folder)
    stairs, tile = load_piece(folder, "escalier"), load_piece(folder, "sol_dalles_a")
    assert np.array_equal(stairs[..., 3], tile[..., 3])              # même losange que la dalle
    # Du bord avant gauche de la trémie vers le fond (y de grille décroissant) : une marche claire et une
    # ligne d'ombre par marche, de plus en plus sombres.
    lum = stairs[..., :3].astype(int).sum(-1)
    line = [int(lum[round(40 + 40 * (0.1 + y)), round(80 + 80 * (0.1 - y))]) for y in np.linspace(0.38, -0.38, 160)]
    treads = [v for i, v in enumerate(line) if (i == 0 or v != line[i - 1]) and v > 60]
    peaks = [v for i, v in enumerate(treads) if (i == 0 or treads[i - 1] < v) and (i == len(treads) - 1 or treads[i + 1] < v)]
    assert len(peaks) >= STEPS - 1 and peaks == sorted(peaks, reverse=True)
    assert line[-1] < 30


def test_shut_stairs_are_the_same_tile_darkened_under_a_grille(folder):
    build(folder)
    shut, stairs = load_piece(folder, "escalier_ferme"), load_piece(folder, "escalier")
    assert np.array_equal(shut[..., 3], stairs[..., 3])
    changed = (shut != stairs).any(-1)
    assert changed.any() and not changed[:4].any() and not changed[80:].any()     # la margelle ne bouge pas
    steps = changed & (stairs[..., :3].astype(int).sum(-1) > 200)                  # les marches éclairées
    assert shut[steps][:, :3].mean() < 0.5 * stairs[steps][:, :3].mean()


def test_arch_is_open_down_to_the_floor_and_high_enough_for_the_hero(folder):
    build(folder)
    arch, wall = load_piece(folder, "arche_ouverte"), load_piece(folder, "mur_arriere_nu")
    assert arch.shape == wall.shape
    middle = (BAY[0] + BAY[1]) // 2
    column = arch[:, middle, 3]
    opening = np.nonzero((column == 0) & (wall[:, middle, 3] > 0))[0]
    assert len(opening) >= 125 and opening[-1] == np.nonzero(wall[:, middle, 3])[0][-1]
    assert np.array_equal(arch[:100], wall[:100])                    # le haut du mur ne change pas


def test_wall_end_keeps_the_post_and_loses_one_wing(folder):
    build(folder)
    end, corner = load_piece(folder, "mur_bout"), load_piece(folder, "mur_arriere_coin")
    assert end.shape == corner.shape
    assert np.array_equal(end[:, :39], corner[:, :39])
    assert not end[40:, 40:, 3].any() and end[:20, 40:, 3].any()     # plus d'aile, le chapiteau déborde


def test_real_images_are_never_overwritten(folder):
    build(folder)
    real = Image.new("RGBA", (5, 7), (0, 0, 0, 255))
    real.save(folder / "escalier.png")
    index = json.loads((folder / "index.json").read_text())
    index["escalier"] = {"width": 5, "height": 7, "anchor_x": 2, "anchor_y": 7}
    (folder / "index.json").write_text(json.dumps(index))
    assert build(folder) == NAMES[1:]
    with Image.open(folder / "escalier.png") as im:
        assert im.size == (5, 7)
    assert json.loads((folder / "index.json").read_text())["escalier"] == index["escalier"]
