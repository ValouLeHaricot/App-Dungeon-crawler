"""Décor de la page d'essai (tools/decor_essai.py) : murs mis à la même hauteur et posés par la ligne
de base de leur face, pour qu'ils se raccordent bout à bout (ruling R30, « les murs ne sont pas
alignés »)."""
import numpy as np
import pytest
from PIL import Image, ImageDraw

import decor_essai
from pixel.palette import load_palette

TILE = 36          # case de test (pixels de jeu)
CELL = 10          # pixels source par pixel de jeu
MAGENTA = (255, 0, 255)


def _poly(draw, points, color):
    draw.polygon([(x * CELL, y * CELL) for x, y in points], fill=color)


def _floor(path):
    im = Image.new("RGB", ((TILE + 4) * CELL, (TILE // 2 + 4) * CELL), MAGENTA)
    pal = [tuple(int(v) for v in c) for c in load_palette()]
    _poly(ImageDraw.Draw(im), [(2, 2 + TILE / 4), (2 + TILE / 2, 2), (2 + TILE, 2 + TILE / 4),
                               (2 + TILE / 2, 2 + TILE / 2)], pal[12])
    im.save(path)


def _wall(path, height, thickness=4, run=TILE / 2 + 3, slope=0.5):
    """Tronçon de mur d'arête arrière droite : face (base qui descend de `slope` par pixel vers la
    droite, 1 pour 2 en isométrie juste, `run` px de long), dessus et chant droit d'épaisseur
    `thickness`, hauteur de face `height`."""
    t = thickness
    im = Image.new("RGB", (int((run + t + 4) * CELL), int((height + t / 2 + run * slope + 4) * CELL)), MAGENTA)
    d = ImageDraw.Draw(im)
    pal = [tuple(int(v) for v in c) for c in load_palette()]
    back = lambda p: (p[0] + t, p[1] - t / 2)    # noqa: E731 - vers l'arrière (haut droite)
    tl, tr = (2, 2 + t / 2), (2 + run, 2 + t / 2 + run * slope)
    bl, br = (tl[0], tl[1] + height), (tr[0], tr[1] + height)
    _poly(d, [tl, tr, back(tr), back(tl)], pal[20])           # dessus
    _poly(d, [tr, back(tr), back(br), br], pal[8])            # chant droit
    _poly(d, [tl, tr, br, bl], pal[16])                       # face
    im.save(path)


def _corner(path, height=20, run=TILE / 2 - 4, pilaster=12):
    """Coin de mur : deux ailes en V depuis le coin intérieur (bas de la colonne du milieu), même hauteur
    que les murs, chaque aile finie par un pilastre plus haut de `pilaster` (cas du coin ChatGPT)."""
    w, h = 2 * run + 8, height + pilaster + run / 2 + 6
    im = Image.new("RGB", (int(w * CELL), int(h * CELL)), MAGENTA)
    d = ImageDraw.Draw(im)
    pal = [tuple(int(v) for v in c) for c in load_palette()]
    cx, base = w / 2, h - 2 - run / 2
    for side in (1, -1):
        end = (cx + side * run, base + run / 2)
        _poly(d, [(cx, base - height), (cx, base), end, (end[0], end[1] - height)], pal[16])
        px = end[0] - side * 3
        _poly(d, [(px, end[1] - 1.5 - height - pilaster), (end[0], end[1] - height - pilaster),
                  end, (px, end[1] - 1.5)], pal[8])
    im.save(path)


@pytest.fixture
def walls_built(tmp_path):
    incoming, out = tmp_path / "incoming", tmp_path / "out"
    incoming.mkdir()
    _floor(incoming / "sol_dalles_a.png")
    _wall(incoming / "mur_arriere_droit_c.png", height=20)
    _wall(incoming / "mur_arriere_droit.png", height=26)      # tronçon généré plus haut
    _wall(incoming / "arche_grille.png", height=20, run=TILE * 0.75, slope=0.33)   # base trop peu pentue
    _corner(incoming / "mur_arriere_coin.png")
    index = decor_essai.build(incoming, out, tile_w=TILE, flames=())
    return index, out


def _compose(index, out, names):
    """Pose les pièces `names` [(nom, i)] sur l'arête arrière droite des cases (i, 0), dans cet ordre,
    comme la page (ancre au centre de la case + place). Renvoie (alpha, x et y du coin haut de la case
    0)."""
    canvas = np.zeros((200, 300), dtype=bool)
    ox, oy = 60, 80
    for name, i in names:
        e = index[name]
        with Image.open(out / f"{name}.png") as im:
            a = np.array(im)[..., 3] > 0
        cx, cy = ox + i * TILE // 2, oy + i * TILE // 4
        x0, y0 = cx + e["place"][0] - e["anchor_x"], cy + e["place"][1] - e["anchor_y"]
        canvas[y0:y0 + a.shape[0], x0:x0 + a.shape[1]] |= a
    return canvas, ox, oy - TILE // 4


def test_wall_segments_join_without_steps_or_gaps(walls_built):
    index, out = walls_built
    # Comme la page : mur droit sur la case du coin, le coin par-dessus, puis les murs suivants.
    canvas, x_top, y_top = _compose(index, out, [
        ("mur_arriere_droit_c", 0), ("mur_arriere_coin", 0), ("mur_arriere_droit", 1), ("arche_grille", 2),
        ("mur_arriere_droit_c", 3)])
    xs = np.arange(x_top + 4, x_top + 4 * TILE // 2 - 4)
    edge = y_top + (xs - x_top) / 2                         # arête arrière droite des cases (0..3, 0)
    top = np.array([np.argmax(canvas[:, x]) for x in xs])
    bottom = np.array([canvas.shape[0] - np.argmax(canvas[::-1, x]) for x in xs])
    rise = top - edge
    # Dessus sur une même droite 2:1 à 2 px près (escalier de pixels compris) : pas de marche.
    assert rise.max() - rise.min() <= 2.0, "marche sur le dessus des murs au raccord"
    assert (bottom >= edge).all(), "fente entre le sol et la base des murs"
    assert np.abs(bottom - edge).max() <= 3


def test_walls_are_scaled_to_the_reference_height(walls_built):
    index, out = walls_built
    heights = {n: decor_essai.wall_face(np.array(Image.open(out / f"{n}.png"))[..., 3] > 0)["height"]
               for n in ("mur_arriere_droit_c", "mur_arriere_droit")}
    assert heights["mur_arriere_droit"] == pytest.approx(heights["mur_arriere_droit_c"], abs=1.0)


def test_wall_drawn_with_a_shallow_base_is_sheared_to_the_iso_slope(walls_built):
    index, out = walls_built
    face = decor_essai.wall_face(np.array(Image.open(out / "arche_grille.png"))[..., 3] > 0)
    assert face["slope"] == pytest.approx(0.5, abs=0.04)


def test_shear_moves_baked_flames_with_their_column(tmp_path):
    """Les flammes cuites (`lights`) suivent le décalage de leur colonne quand la base est redressée."""
    pal = [tuple(int(v) for v in c) for c in load_palette()]
    w, h, slope = 40, 40, 0.3
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    for x in range(w):
        base = 25 + round(slope * x) if x < 34 else 25 + round(slope * 34) - (x - 34)
        rgba[max(0, base - 20):base, x] = (*pal[16], 255)
    flame = (*pal[30], 255)
    rgba[12, 5] = flame
    path = tmp_path / "arche_grille.png"
    Image.fromarray(rgba).save(path)
    entry = {"anchor_x": 20, "anchor_y": h, "height": h, "lights": [[5, 12]]}
    assert decor_essai.shear_to_iso(path, entry)
    x, y = entry["lights"][0]
    out = np.array(Image.open(path))
    assert tuple(out[y, x]) == flame
