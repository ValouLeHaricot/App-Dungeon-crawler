"""Planches de sprites et ligne de commande de la fabrique (tâche 6).

Le rendu de la fixture (petit héros pour la vitesse) est fait une fois par module.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from factory.__main__ import main
from tests.fixtures import make_test_character, make_test_helmet, reset_scene

TOOLS = Path(__file__).resolve().parent.parent
HERO_PX = 24


def load(path):
    with Image.open(path) as im:
        return im.copy()


def run_cli(out: Path, extra=()) -> int:
    reset_scene()
    body, helmet = make_test_character(), make_test_helmet()
    return main(["--body", str(body), "--items", str(helmet), "--anims", "bend",
                 "--out", str(out), "--hero-px", str(HERO_PX), *extra])


@pytest.fixture(scope="module")
def sheets(tmp_path_factory):
    out = tmp_path_factory.mktemp("planches")
    assert run_cli(out) == 0
    return out


def test_all_layers_share_cell_and_anchor(sheets):
    metas = [json.loads(p.read_text()) for p in sheets.glob("*.json") if p.name != "index.json"]
    assert len(metas) == 2
    assert len({(tuple(m["cell"]), tuple(m["anchor"])) for m in metas}) == 1


def test_cli_writes_layer_index_body_first(sheets):
    """`index.json` liste les calques (corps d'abord) : la page d'essai ne peut pas lister un dossier."""
    index = json.loads((sheets / "index.json").read_text())
    assert index == {"calques": ["corps", "casque_test"]}


def _frame(atlas, m, anim, k, i):
    """Image (couleur RGBA, profondeur) de la cellule reconstruite depuis l'atlas."""
    cw, ch = m["cell"]
    x, y, w, h, ox, oy = m["anims"][anim]["rects"][k][i]
    color, depth = np.zeros((ch, cw, 4), np.uint8), np.zeros((ch, cw), np.uint8)
    color[oy:oy + h, ox:ox + w] = atlas[y:y + h, x:x + w]
    depth[oy:oy + h, ox:ox + w] = atlas[y:y + h, x + w:x + 2 * w, 0]
    return color, depth


def test_atlas_dimensions_match_json_and_stay_under_4096(sheets):
    """R32 : atlas serré, taille dans le JSON, aucun côté au-delà de 4096 ; un rectangle par image."""
    from factory.pack import MAX_ATLAS_SIDE
    m = json.loads((sheets / "corps.json").read_text())
    with Image.open(sheets / "corps.png") as img:
        size = img.size
    assert MAX_ATLAS_SIDE == 4096
    assert list(size) == m["atlas"] and max(size) <= MAX_ATLAS_SIDE
    bend = m["anims"]["bend"]
    assert (bend["fps"], bend["frames"], bend["loop"]) == (12, 5, False)
    assert m["directions"] == 8 and len(bend["rects"]) == 8 and all(len(r) == 5 for r in bend["rects"])
    # Serré : bien plus petit que la grille de cellules (2 × 5 colonnes × 8 lignes).
    cw, ch = m["cell"]
    assert size[0] * size[1] < 0.6 * (2 * 5 * cw) * (8 * ch)


def test_depth_rect_matches_color_opacity(sheets):
    """Rectangle de profondeur à droite de la couleur : R=G=B=profondeur ≥ 1, alpha 255 exactement là
    où la couleur est opaque ; chaque rectangle est recadré (bords opaques)."""
    m = json.loads((sheets / "casque_test.json").read_text())
    a = np.asarray(load(sheets / "casque_test.png"))
    seen = 0
    for dirs in m["anims"]["bend"]["rects"]:
        for x, y, w, h, ox, oy in dirs:
            if not w:
                continue
            seen += 1
            color, depth = a[y:y + h, x:x + w], a[y:y + h, x + w:x + 2 * w]
            assert ((color[..., 3] > 0) == (depth[..., 3] == 255)).all()
            assert set(np.unique(depth[..., 3])) <= {0, 255}
            assert (depth[..., 0] == depth[..., 1]).all() and (depth[..., 1] == depth[..., 2]).all()
            assert depth[depth[..., 3] == 255][:, 0].min() >= 1
            op = color[..., 3] > 0
            assert op[0].any() and op[-1].any() and op[:, 0].any() and op[:, -1].any()
    assert seen > 0


def test_cells_match_rendered_frames(sheets, tmp_path):
    """Une image reconstruite depuis l'atlas (rectangle + décalage) est exactement l'image rendue."""
    from factory.pack import pack
    from factory.render import RenderSpec, render_layers
    reset_scene()
    out = tmp_path / "rendu"
    render_layers(RenderSpec(body=make_test_character(), items=[], anims=["bend"], hero_px=HERO_PX, out=out))
    pack(out / "corps", tmp_path / "c.png", tmp_path / "c.json")
    m = json.loads((tmp_path / "c.json").read_text())
    atlas = np.asarray(load(tmp_path / "c.png"))
    for k, i in ((3, 2), (0, 0), (7, 4)):
        color = np.asarray(load(out / "corps" / "bend" / f"{k}_{i}.png"))
        depth = np.asarray(load(out / "corps" / "bend" / f"{k}_{i}.depth.png"))
        got_c, got_d = _frame(atlas, m, "bend", k, i)
        op = color[..., 3] > 0
        assert (got_c[op] == color[op]).all() and not got_c[~op][..., 3].any()
        assert (got_d[op] == depth[op]).all()


def test_cli_reports_missing_anim_in_french_without_traceback(tmp_path):
    reset_scene()
    body = make_test_character()
    r = subprocess.run(
        [sys.executable, "-m", "factory", "--body", str(body), "--anims", "inconnue", "--out", str(tmp_path / "o")],
        cwd=TOOLS, capture_output=True, text=True)
    assert r.returncode == 1
    assert "introuvable" in r.stderr and "bend" in r.stderr
    assert "Traceback" not in r.stderr


def test_multi_anim_rects_and_empty_frames(tmp_path):
    """Deux animations de longueurs différentes, images de tailles différentes, une image vide."""
    cw, ch, dirs = 6, 5, 8
    frames = {"idle": 2, "walk": 5}
    layer = tmp_path / "corps"
    for anim, n in frames.items():
        (layer / anim).mkdir(parents=True)
        for k in range(dirs):
            for i in range(n):
                c = np.zeros((ch, cw, 4), np.uint8)
                if not (anim == "walk" and i == 3):            # walk, image 3 : vide
                    c[1:2 + i % 3, k % 4:k % 4 + 2] = (200, 100 + k, 50 + i, 255)
                Image.fromarray(c).save(layer / anim / f"{k}_{i}.png")
                Image.new("L", (cw, ch), 77 + i).save(layer / anim / f"{k}_{i}.depth.png")
    (tmp_path / "rendu.json").write_text(json.dumps({
        "cell": [cw, ch], "anchor": [2, 3], "fps": 12, "directions": dirs,
        "anims": {a: {"frames": n, "loop": a == "idle"} for a, n in frames.items()}}))
    from factory.pack import pack
    pack(layer, tmp_path / "s.png", tmp_path / "s.json")
    m = json.loads((tmp_path / "s.json").read_text())
    atlas = np.asarray(load(tmp_path / "s.png"))
    assert [len(m["anims"][a]["rects"][0]) for a in frames] == [2, 5]
    assert m["anims"]["walk"]["rects"][5][3][2:4] == [0, 0]
    assert m["anims"]["walk"]["rects"][6][4] == [*m["anims"]["walk"]["rects"][6][4][:2], 2, 2, 2, 1]
    color, depth = _frame(atlas, m, "walk", 6, 4)
    assert tuple(color[1, 2]) == (200, 106, 54, 255) and depth[1, 2] == 81 and not color[0].any()


def test_atlas_larger_than_4096_is_refused(tmp_path):
    from factory.pack import build_atlas, layout
    with pytest.raises(ValueError, match="4096"):
        layout([(3000, 3000), (3000, 3000)])
    big = (np.full((5000, 10, 4), 255, np.uint8), np.ones((5000, 10), np.uint8))
    with pytest.raises(ValueError, match="atlas impossible"):
        build_atlas({"idle": [[big]]})


def test_grid_sheet_is_repacked_without_loss(tmp_path):
    """Ancien format (grille, moitié gauche couleur / moitié droite profondeur) → atlas, sans rendu."""
    from factory.pack import repack_grid_sheet
    cw, ch, cols = 4, 3, 2
    rng = np.random.default_rng(1)
    grid = np.zeros((16 * ch, 2 * cols * cw, 4), np.uint8)
    cells = {}
    for a, (row0, n) in {"idle": (0, 2), "walk": (8, 1)}.items():
        for k in range(8):
            for i in range(n):
                c = np.zeros((ch, cw, 4), np.uint8)
                c[1, 1:3] = (*rng.integers(0, 255, 3), 255)
                d = np.where(c[..., 3] > 0, rng.integers(1, 255), 0).astype(np.uint8)
                y = (row0 + k) * ch
                grid[y:y + ch, i * cw:(i + 1) * cw] = c
                grid[y:y + ch, (cols + i) * cw:(cols + i + 1) * cw, :3] = d[..., None]
                grid[y:y + ch, (cols + i) * cw:(cols + i + 1) * cw, 3] = np.where(c[..., 3] > 0, 255, 0)
                cells[a, k, i] = (c, d)
    Image.fromarray(grid).save(tmp_path / "g.png")
    (tmp_path / "g.json").write_text(json.dumps({"cell": [cw, ch], "anchor": [2, 3], "directions": 8, "anims": {
        "idle": {"fps": 12, "frames": 2, "loop": True, "row0": 0},
        "walk": {"fps": 12, "frames": 1, "loop": True, "row0": 8}}}))
    repack_grid_sheet(tmp_path / "g.png", tmp_path / "g.json", tmp_path / "a.png", tmp_path / "a.json")
    m = json.loads((tmp_path / "a.json").read_text())
    atlas = np.asarray(load(tmp_path / "a.png"))
    assert (m["cell"], m["anchor"], m["anims"]["walk"]["frames"], m["anims"]["idle"]["loop"]) == ([cw, ch], [2, 3], 1, True)
    for (a, k, i), (c, d) in cells.items():
        got_c, got_d = _frame(atlas, m, a, k, i)
        assert (got_c == c).all() and (got_d == d).all()


def test_single_layer_atlas_without_depth_keeps_every_colour_pixel(sheets, tmp_path):
    """`drop_depth` : mêmes images, même place dans la cellule, atlas deux fois plus petit environ ; une
    seconde fois, rien ne change."""
    from factory.pack import drop_depth
    before, meta = np.asarray(load(sheets / "corps.png")), json.loads((sheets / "corps.json").read_text())
    for ext in ("png", "json"):
        (tmp_path / f"corps.{ext}").write_bytes((sheets / f"corps.{ext}").read_bytes())
    drop_depth(tmp_path / "corps.png", tmp_path / "corps.json")
    after, m = np.asarray(load(tmp_path / "corps.png")), json.loads((tmp_path / "corps.json").read_text())
    assert m["depth"] is False and m["atlas"] == [after.shape[1], after.shape[0]] and m["cell"] == meta["cell"]
    assert after.shape[0] * after.shape[1] < 0.6 * before.shape[0] * before.shape[1]
    for anim, info in meta["anims"].items():
        for k, images in enumerate(info["rects"]):
            for i, (x, y, w, h, ox, oy) in enumerate(images):
                nx, ny, *rest = m["anims"][anim]["rects"][k][i]
                assert rest == [w, h, ox, oy]
                assert (after[ny:ny + h, nx:nx + w] == before[y:y + h, x:x + w]).all()
    drop_depth(tmp_path / "corps.png", tmp_path / "corps.json")
    assert (np.asarray(load(tmp_path / "corps.png")) == after).all()
