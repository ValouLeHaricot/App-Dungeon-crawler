"""Décors peints du combat : taille, palette, bas uni, torches, reprise à l'identique, décor livré à jour."""
import json

import numpy as np
import pytest
from PIL import Image

from pixel.fond_combat import BRIGHT, SIZE, SOURCES, SOURCE_SIZE, build
from pixel.palette import ASSETS, load_palette


def painted(path, size=SOURCE_SIZE):
    """Image d'essai : sol brun bruité, deux flammes claires, bas presque noir."""
    rng = np.random.default_rng(3)
    w, h = size
    a = np.full((h, w, 3), (110, 62, 38), np.int16) + rng.integers(-20, 20, (h, w, 1), dtype=np.int16)
    a[h // 2:] = (24, 13, 14)
    a[h - 40:, ::7] = (110, 62, 38)                     # des dalles jusqu'au bord : le bas doit finir uni quand même
    for x in (300, 700):
        a[200:260, x:x + 40] = (252, 236, 170)
    Image.fromarray(a.clip(0, 255).astype(np.uint8)).save(path)


@pytest.fixture()
def made(tmp_path):
    src, out = tmp_path / "src", tmp_path / "out"
    src.mkdir()
    painted(src / "crypte.png")
    painted(src / "trone.png")
    return src, out, build(src, out)


def test_size_palette_and_plain_bottom(made):
    _, out, index = made
    palette = {tuple(int(v) for v in c) for c in load_palette()}
    for name, entry in index.items():
        with Image.open(out / entry["file"]) as im:
            a = np.array(im.convert("RGB"))
        assert (a.shape[1], a.shape[0]) == SIZE == (430, 464) == (entry["w"], entry["h"]), name
        assert {tuple(int(v) for v in c) for c in np.unique(a.reshape(-1, 3), axis=0)} <= palette, name
        fill = tuple(int(entry["fill"][i:i + 2], 16) for i in (1, 3, 5))
        assert fill in palette and (a[-1] == fill).all(), f"{name} : la couleur unie prolonge le bas sans bord visible"


def test_index_lists_only_the_images_present(made):
    _, out, index = made
    assert list(index) == ["crypte", "trone"]
    assert json.loads((out / "index.json").read_text()) == index
    assert index["crypte"]["top"] == 6


def test_torches_are_found_in_world_pixels(made):
    torches = made[2]["crypte"]["torches"]
    assert len(torches) == 2
    for t, x in zip(torches, (320, 720)):
        assert abs(t["x"] - x * 430 / 1024) <= 2 and abs(t["y"] - 230 * 0.42) <= 2


def test_wall_keeps_its_proportions_and_the_floor_is_flattened(tmp_path):
    """Un carré de 100 px reste carré sur le mur ; au sol, sa hauteur est réduite à 0,62."""
    a = np.full((SOURCE_SIZE[1], SOURCE_SIZE[0], 3), (110, 62, 38), np.uint8)
    a[200:300, 400:500] = a[600:700, 400:500] = (13, 8, 10)
    Image.fromarray(a).save(tmp_path / "crypte.png")
    build(tmp_path, tmp_path / "out")
    with Image.open(tmp_path / "out/crypte.png") as im:
        dark = np.array(im.convert("RGB"))[..., 0] < 40
    wall, floor = dark[:168], dark[168:300]
    assert abs(wall.any(axis=1).sum() - 42) <= 1 and abs(wall.any(axis=0).sum() - 42) <= 1
    assert abs(floor.any(axis=1).sum() - 26) <= 1 and abs(floor.any(axis=0).sum() - 42) <= 1


def test_same_bytes_when_run_again(made, tmp_path):
    src, out, _ = made
    build(src, tmp_path / "again")
    for f in sorted(out.iterdir()):
        assert f.read_bytes() == (tmp_path / "again" / f.name).read_bytes(), f.name


def test_wrong_size_is_refused(tmp_path):
    painted(tmp_path / "crypte.png", (800, 1536))
    with pytest.raises(ValueError, match="800"):
        build(tmp_path, tmp_path / "out")


def test_missing_source_keeps_the_delivered_backdrop(made):
    src, out, index = made
    (src / "trone.png").unlink()
    assert build(src, out) == index
    assert (out / "trone.png").exists()


def test_delivered_backdrops():
    index = json.loads((ASSETS / "fonds/index.json").read_text())
    assert "crypte" in index and set(index) <= set(SOURCES)
    palette = {tuple(int(v) for v in c) for c in load_palette()}
    for entry in index.values():
        with Image.open(ASSETS / "fonds" / entry["file"]) as im:
            a = np.array(im.convert("RGB"))
        assert (a.shape[1], a.shape[0]) == SIZE
        assert {tuple(int(v) for v in c) for c in np.unique(a.reshape(-1, 3), axis=0)} <= palette
        assert 1 <= len(entry["torches"]) <= 4
        for t in entry["torches"]:                      # chaque torche est bien sur une flamme peinte
            near = a[t["y"] - 6:t["y"] + 7, t["x"] - 6:t["x"] + 7].reshape(-1, 3)
            assert (near.min(axis=1) >= BRIGHT).any()
