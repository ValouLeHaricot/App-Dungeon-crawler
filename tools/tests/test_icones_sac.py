"""Planche d'icônes du sac : pièces du héros telles quelles, palette, contour, planche livrée à jour."""
import json

import numpy as np
from PIL import Image

from pixel.icones_sac import CELL, DRAWINGS, KEPT, VIEWS, build, piece
from pixel.palette import ASSETS, load_palette


def cells(folder):
    index = json.loads((folder / "pieces.json").read_text())
    with Image.open(folder / "pieces.png") as im:
        sheet = np.array(im)
    assert sheet.shape == (CELL, CELL * len(index["names"]), 4) and index["cell"] == CELL
    return {n: sheet[:, i * CELL:(i + 1) * CELL] for i, n in enumerate(index["names"])}


def test_every_piece_of_the_hero_has_its_icon_pixel_for_pixel(tmp_path):
    build(tmp_path)
    icons = cells(tmp_path)
    layers = [n for n in json.loads((ASSETS / "hero/index.json").read_text())["calques"] if n != "corps"]
    assert sorted(icons) == sorted([*layers, *KEPT, *DRAWINGS])
    for name in layers:
        a = icons[name][..., 3] > 0
        ys, xs = np.nonzero(a)
        src = piece(ASSETS / "hero", name, VIEWS[name])
        sy, sx = np.nonzero(src[..., 3])
        assert np.array_equal(icons[name][ys, xs], src[sy, sx]), name
        assert a.sum() > 150, name


def test_palette_hard_alpha_and_dark_outline(tmp_path):
    build(tmp_path)
    palette = [tuple(int(v) for v in c) for c in load_palette()]
    for name, icon in cells(tmp_path).items():
        assert set(np.unique(icon[..., 3])) <= {0, 255}, name
        a = np.pad(icon[..., 3] > 0, 1)
        assert {tuple(int(v) for v in c) for c in icon[icon[..., 3] > 0][:, :3]} <= set(palette), name
        inside = a[1:-1, 1:-1] & a[:-2, 1:-1] & a[2:, 1:-1] & a[1:-1, :-2] & a[1:-1, 2:]
        edge = icon[(icon[..., 3] > 0) & ~inside][:, :3]
        assert (edge.max(axis=1) <= 40).mean() > 0.95, name


def test_committed_sheet_is_the_one_the_script_makes(tmp_path):
    build(tmp_path)
    made, kept = cells(tmp_path), cells(ASSETS / "icones")
    assert list(made) == list(kept)
    for name in made:
        assert np.array_equal(made[name], kept[name]), name
