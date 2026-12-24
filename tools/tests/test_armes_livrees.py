"""Armes des atlas livrés (assets/hero*) : d'un seul tenant à chaque image, et
épée longue plus longue que l'épée rouillée (ruling N5)."""
import json
import math
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from factory.coups import COUPS

ASSETS = Path(__file__).resolve().parents[2] / "assets"
WEAPONS = ("epee_1", "hache_bucheron")      # une arme à deux mains n'est que dans son propre jeu
TARGETS = ("hero", "hero-combat")
TWO_HANDED = {"epee2": "epee_longue", "hache2": "hache_double"}
SETS = [(t, w) for t in TARGETS for w in WEAPONS] + \
    [(f"{folder}-{style}", w) for folder in TARGETS for style, w in TWO_HANDED.items()]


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


@pytest.mark.parametrize("target,weapon", SETS)
def test_weapon_is_in_one_piece_in_every_frame(target, weapon):
    shapes = list(_shapes(target, weapon))
    assert shapes
    broken = [(anim, k, i) for anim, k, i, mask in shapes if _parts(mask) > 1]
    assert not broken, f"{len(broken)} image(s) en morceaux : {broken[:5]}"


@pytest.mark.parametrize("target", TARGETS)
def test_long_sword_reads_longer_than_the_rusty_one(target):
    def longest(folder, weapon):
        return max(math.hypot(m.shape[0] - 1, m.shape[1] - 1) for *_, m in _shapes(folder, weapon))
    assert longest(f"{target}-epee2", "epee_longue") / longest(target, "epee_1") >= 1.2


@pytest.mark.parametrize("folder,style", [("hero-combat", "bouclier"), ("hero-combat-epee2", "epee2"),
                                          ("hero-combat-hache2", "hache2")])
def test_combat_sheets_carry_their_view_and_moves(folder, style):
    body = json.loads((ASSETS / folder / "corps.json").read_text())
    assert body["vue"] == {"elevation": 4, "k": 4.55} and body["coups"] == COUPS[style]
    assert {"idle", "run", "dodge", "parry", "block", "hit", "death"} <= set(body["anims"])
    for gesture, m in body["coups"].items():
        clip = body["anims"][m["clip"]]
        assert 0 <= m["w"] < m["r"] < m["h"] < m["e"] <= (clip["frames"] - 1) / clip["fps"], gesture
        assert clip["dirs"] == [5] and len(clip["rects"][5]) == clip["frames"]
    for monster in ("ghoul", "skeleton", "jailer", "king"):
        sheet = json.loads((ASSETS / "monstres" / monster / "corps.json").read_text())
        assert sheet["vue"] == {"elevation": 18, "k": 0.75} and sheet["anims"]["idle"]["dirs"] == [1]


@pytest.mark.parametrize("folder,style", [(f"{t}-{s}", s) for t in TARGETS for s in TWO_HANDED])
def test_two_handed_sets_share_cell_and_layers(folder, style):
    layers = json.loads((ASSETS / folder / "index.json").read_text())["calques"]
    assert set(layers) == {"corps", "casque_1", "casque_2", "casque_capuche", "plastron_1", "plastron_2",
                           "plastron_templier", TWO_HANDED[style]}
    sheets = [json.loads((ASSETS / folder / f"{n}.json").read_text()) for n in layers]
    assert len({(*s["cell"], *s["anchor"]) for s in sheets}) == 1
    assert all(max(s["atlas"]) <= 4096 for s in sheets)
    if "combat" not in folder:
        assert set(sheets[0]["anims"]) == {"idle", "walk"}
        assert all(len(r) == a["frames"] for a in sheets[0]["anims"].values() for r in a["rects"])
