"""Armes des atlas livrés (assets/hero et assets/hero-combat) : d'un seul tenant à chaque image, et
épée longue plus longue que l'épée rouillée (ruling N5)."""
import json
import math
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

ASSETS = Path(__file__).resolve().parents[2] / "assets"
WEAPONS = ("epee_1", "epee_longue", "hache_bucheron", "hache_double")
TARGETS = ("hero", "hero-combat")


def _shapes(target: str, weapon: str):
    """(anim, k, image, masque opaque) de chaque image non vide."""
    meta = json.loads((ASSETS / target / f"{weapon}.json").read_text())
    with Image.open(ASSETS / target / f"{weapon}.png") as im:
        alpha = np.array(im.convert("RGBA"))[..., 3] > 0
    for anim, info in meta["anims"].items():
        for k, rects in enumerate(info["rects"]):
            for i, (x, y, w, h, _, _) in enumerate(rects):
                if w and h:
                    yield anim, k, i, alpha[y:y + h, x:x + w]


def _parts(mask: np.ndarray) -> int:
    """Nombre de morceaux (8-connexité)."""
    left, count = {tuple(p) for p in np.argwhere(mask)}, 0
    while left:
        count += 1
        todo = [left.pop()]
        while todo:
            y, x = todo.pop()
            near = {(y + dy, x + dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1)} & left
            left -= near
            todo.extend(near)
    return count


@pytest.mark.parametrize("target", TARGETS)
@pytest.mark.parametrize("weapon", WEAPONS)
def test_weapon_is_in_one_piece_in_every_frame(target, weapon):
    shapes = list(_shapes(target, weapon))
    assert shapes
    broken = [(anim, k, i) for anim, k, i, mask in shapes if _parts(mask) > 1]
    assert not broken, f"{len(broken)} image(s) en morceaux : {broken[:5]}"


@pytest.mark.parametrize("target", TARGETS)
def test_long_sword_reads_longer_than_the_rusty_one(target):
    def longest(weapon):
        return max(math.hypot(m.shape[0] - 1, m.shape[1] - 1) for *_, m in _shapes(target, weapon))
    assert longest("epee_longue") / longest("epee_1") >= 1.2
