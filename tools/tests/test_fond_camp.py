"""Image du camp : taille, palette, flammes trouvées, image livrée à jour, index des décors du combat intact."""
import json

import numpy as np
import pytest
from PIL import Image

from pixel.fond_camp import FLAMES, SIZE, SOURCE_SIZE, build
from pixel.palette import ASSETS, REPO_ROOT, load_palette


def painted(path, flames=True):
    a = np.full((SOURCE_SIZE[1], SOURCE_SIZE[0], 3), (60, 40, 34), np.uint8)
    a[1100:] = (13, 8, 10)
    if flames:
        k = SOURCE_SIZE[0] / SIZE[0]
        for x0, y0, x1, y1 in FLAMES.values():
            x, y = round((x0 + x1) / 2 * k), round((y0 + y1) / 2 * k)           # au centre de la zone
            a[y - 8:y + 8, x - 8:x + 8] = (249, 227, 164)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(a).save(path)


def test_size_palette_and_flames(tmp_path):
    painted(tmp_path / "src/camp.png")
    entry = build(tmp_path / "src", tmp_path / "out")
    with Image.open(tmp_path / "out/camp.png") as im:
        a = np.array(im.convert("RGB"))
    assert (a.shape[1], a.shape[0]) == SIZE == (entry["w"], entry["h"])
    palette = {tuple(int(v) for v in c) for c in load_palette()}
    assert {tuple(int(v) for v in c) for c in np.unique(a.reshape(-1, 3), axis=0)} <= palette
    assert "#%02x%02x%02x" % tuple(a[-1, 0]) == entry["fill"]
    for flame, (x0, y0, x1, y1) in zip([entry["fire"], *entry["torches"]], FLAMES.values()):
        assert abs(flame["x"] - (x0 + x1) / 2) <= 1.5 and abs(flame["y"] - (y0 + y1) / 2) <= 1.5
    assert sorted(p.name for p in (tmp_path / "out").iterdir()) == ["camp.json", "camp.png"]


def test_missing_flame_is_said(tmp_path):
    painted(tmp_path / "src/camp.png", flames=False)
    with pytest.raises(ValueError, match="aucune flamme"):
        build(tmp_path / "src", tmp_path / "out")


@pytest.mark.skipif(not (REPO_ROOT / "incoming/fonds/camp.png").exists(), reason="image source absente")
def test_delivered_picture_is_up_to_date(tmp_path):
    entry = build(out=tmp_path)
    assert entry == json.loads((ASSETS / "fonds/camp.json").read_text())
    with Image.open(tmp_path / "camp.png") as new, Image.open(ASSETS / "fonds/camp.png") as old:
        assert np.array_equal(np.array(new.convert("RGB")), np.array(old.convert("RGB")))
