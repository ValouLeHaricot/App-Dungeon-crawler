"""Décor provisoire de la page d'essai (tâche 7, ruling R12)."""
import json

import numpy as np
from PIL import Image

from pixel.decor_clean import bottom_anchor
from pixel.palette import load_palette
from pixel.placeholders import NAMES, TILE_H, TILE_W, render_piece, write_missing


def test_every_piece_is_palette_only_with_hard_alpha(tmp_path):
    palette = load_palette()
    write_missing(tmp_path, palette)
    allowed = {tuple(c) for c in palette}
    for name in NAMES:
        rgba = np.array(Image.open(tmp_path / f"{name}.png").convert("RGBA"))
        assert set(np.unique(rgba[..., 3])) <= {0, 255}, name
        assert {tuple(c) for c in rgba[rgba[..., 3] == 255][:, :3]} <= allowed, name


def test_index_matches_images_and_bottom_row_anchor(tmp_path):
    write_missing(tmp_path, load_palette())
    index = json.loads((tmp_path / "index.json").read_text())
    assert set(index) == set(NAMES)
    for name, meta in index.items():
        with Image.open(tmp_path / f"{name}.png") as im:
            alpha = np.array(im)[..., 3]
        assert (meta["width"], meta["height"]) == (alpha.shape[1], alpha.shape[0])
        assert meta["anchor_y"] == alpha.shape[0]                    # coin de pixel, bord bas
        last = np.nonzero(alpha[-1])[0]
        assert meta["anchor_x"] == (last.min() + last.max() + 1) // 2   # règle de decor_clean
        assert ("mount" in meta) != ("place" in meta)
    assert index["sol_dalles_a"]["place"] == [0, TILE_H // 2]           # bas du losange
    assert set(n for n in NAMES if "mount" in index[n]) == {"torche_murale", "banniere_rouge"}


def test_floor_tiles_pave_without_gap_or_overlap():
    px, (dx, dy) = render_piece("sol_dalles_a")
    assert px.shape[0] == TILE_H and px.shape[1] <= TILE_W
    ax, ay = bottom_anchor(px >= 0)
    cover = np.zeros((TILE_H * 6, TILE_W * 4), dtype=int)
    for gx in range(-4, 8):
        for gy in range(-4, 8):
            # Même règle de pose que la page : coin d'ancre en C + (dx, dy).
            x = 48 + (gx - gy) * TILE_W // 2 + dx - ax
            y = (gx + gy) * TILE_H // 2 + dy - ay
            for r, c in zip(*np.nonzero(px >= 0)):
                if 0 <= y + r < cover.shape[0] and 0 <= x + c < cover.shape[1]:
                    cover[y + r, x + c] += 1
    inner = cover[TILE_H:-TILE_H, TILE_W:-TILE_W]
    assert inner.min() == 1 and inner.max() == 1


def test_existing_files_and_index_entries_are_never_overwritten(tmp_path):
    real = Image.new("RGBA", (5, 7), (255, 0, 0, 255))
    real.save(tmp_path / "coffre.png")
    (tmp_path / "index.json").write_text(json.dumps(
        {"coffre": {"width": 5, "height": 7, "anchor_x": 2, "anchor_y": 6},
         "autre": {"width": 1, "height": 1, "anchor_x": 0, "anchor_y": 0}}))
    written = write_missing(tmp_path, load_palette())
    assert "coffre" not in written and len(written) == len(NAMES) - 1
    with Image.open(tmp_path / "coffre.png") as im:
        assert im.size == (5, 7)
    index = json.loads((tmp_path / "index.json").read_text())
    assert index["coffre"]["width"] == 5 and "autre" in index
    assert write_missing(tmp_path, load_palette()) == []
