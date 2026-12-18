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


def test_sheet_dimensions_match_json(sheets):
    m = json.loads((sheets / "corps.json").read_text())
    with Image.open(sheets / "corps.png") as img:
        size = img.size
    rows = len(m["anims"]) * m["directions"]
    cols = max(a["frames"] for a in m["anims"].values())
    assert size == (2 * cols * m["cell"][0], rows * m["cell"][1])
    assert m["anims"]["bend"] == {"fps": 12, "frames": 5, "loop": False, "row0": 0}
    assert m["directions"] == 8


def test_depth_half_matches_color_opacity(sheets):
    """Moitié droite : R=G=B=profondeur, alpha 255 exactement là où la couleur (moitié gauche) est opaque."""
    m = json.loads((sheets / "casque_test.json").read_text())
    a = np.asarray(load(sheets / "casque_test.png"))
    half = a.shape[1] // 2
    color, depth = a[:, :half], a[:, half:]
    assert ((color[..., 3] > 0) == (depth[..., 3] == 255)).all()
    assert set(np.unique(depth[..., 3])) <= {0, 255}
    assert (depth[..., 0] == depth[..., 1]).all() and (depth[..., 1] == depth[..., 2]).all()
    assert depth[depth[..., 3] == 255][:, 0].min() >= 1
    assert color[..., 3].any()


def test_cells_match_rendered_frames(sheets, tmp_path):
    """Une cellule de la planche est exactement l'image rendue (couleur à gauche, profondeur à droite)."""
    from factory.pack import pack
    from factory.render import RenderSpec, render_layers
    reset_scene()
    out = tmp_path / "rendu"
    render_layers(RenderSpec(body=make_test_character(), items=[], anims=["bend"], hero_px=HERO_PX, out=out))
    pack(out / "corps", tmp_path / "c.png", tmp_path / "c.json")
    m = json.loads((tmp_path / "c.json").read_text())
    cw, ch = m["cell"]
    sheet = np.asarray(load(tmp_path / "c.png"))
    cols = m["anims"]["bend"]["frames"]
    k, i = 3, 2
    color = np.asarray(load(out / "corps" / "bend" / f"{k}_{i}.png"))
    depth = np.asarray(load(out / "corps" / "bend" / f"{k}_{i}.depth.png"))
    y = (m["anims"]["bend"]["row0"] + k) * ch
    assert (sheet[y:y + ch, i * cw:(i + 1) * cw] == color).all()
    assert (sheet[y:y + ch, (cols + i) * cw:(cols + i + 1) * cw, 0] == depth).all()


def test_cli_reports_missing_anim_in_french_without_traceback(tmp_path):
    reset_scene()
    body = make_test_character()
    r = subprocess.run(
        [sys.executable, "-m", "factory", "--body", str(body), "--anims", "inconnue", "--out", str(tmp_path / "o")],
        cwd=TOOLS, capture_output=True, text=True)
    assert r.returncode == 1
    assert "introuvable" in r.stderr and "bend" in r.stderr
    assert "Traceback" not in r.stderr


def test_multi_anim_rows_columns_and_empty_cells(tmp_path):
    """Deux animations de longueurs différentes : row0 avance de `directions`, cols = max, reste transparent."""
    cw, ch, dirs = 4, 3, 8
    frames = {"idle": 2, "walk": 5}
    layer = tmp_path / "corps"
    for anim, n in frames.items():
        (layer / anim).mkdir(parents=True)
        for k in range(dirs):
            for i in range(n):
                Image.new("RGBA", (cw, ch), (200, 100, 50, 255)).save(layer / anim / f"{k}_{i}.png")
                Image.new("L", (cw, ch), 77).save(layer / anim / f"{k}_{i}.depth.png")
    (tmp_path / "rendu.json").write_text(json.dumps({
        "cell": [cw, ch], "anchor": [2, 3], "fps": 12, "directions": dirs,
        "anims": {a: {"frames": n, "loop": a == "idle"} for a, n in frames.items()}}))
    from factory.pack import pack
    pack(layer, tmp_path / "s.png", tmp_path / "s.json")
    m = json.loads((tmp_path / "s.json").read_text())
    assert m["anims"]["idle"]["row0"] == 0 and m["anims"]["walk"]["row0"] == 8
    sheet = np.asarray(load(tmp_path / "s.png"))
    assert sheet.shape == (16 * ch, 2 * 5 * cw, 4)
    for half in (0, 5):                       # couleur, puis profondeur
        gap = sheet[0:8 * ch, (half + 2) * cw:(half + 5) * cw]      # idle : images 2..4 absentes
        assert not gap.any()
        assert sheet[0:ch, half * cw:(half + 2) * cw].any()
    assert sheet[8 * ch:, 4 * cw:5 * cw].any()          # walk : 5e image présente
    assert sheet[8 * ch, 5 * cw, 0] == 77 and sheet[8 * ch, 5 * cw, 3] == 255
