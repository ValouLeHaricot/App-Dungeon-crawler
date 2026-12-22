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


def _wall(path, height, thickness=4, run=TILE / 2 + 3, slope=0.5, top_slope=None, cap=0, grille=0):
    """Tronçon de mur d'arête arrière droite : face (base qui descend de `slope` par pixel vers la
    droite, 1 pour 2 en isométrie juste, `run` px de long), dessus et chant droit d'épaisseur
    `thickness`, hauteur de face `height` à gauche ; dessus de pente `top_slope` (par défaut celle de la
    base : un dessus moins pentu fait une dent de scie bout à bout) ; `cap` : bout gauche dessiné
    (pilastre plus clair et plus haut, comme les tronçons ChatGPT) ; `grille` : hauteur d'une grille
    sombre posée sur la base au milieu de la face (l'arche)."""
    t = thickness
    top_slope = slope if top_slope is None else top_slope
    im = Image.new("RGB", (int((run + t + 4) * CELL), int((height + t / 2 + run * slope + 4 + cap) * CELL)), MAGENTA)
    d = ImageDraw.Draw(im)
    pal = [tuple(int(v) for v in c) for c in load_palette()]
    back = lambda p: (p[0] + t, p[1] - t / 2)    # noqa: E731 - vers l'arrière (haut droite)
    y0 = 2 + cap
    tl, tr = (2, y0 + t / 2), (2 + run, y0 + t / 2 + run * top_slope)
    bl, br = (tl[0], y0 + t / 2 + height), (tr[0], y0 + t / 2 + height + run * slope)
    _poly(d, [tl, tr, back(tr), back(tl)], pal[20])           # dessus
    _poly(d, [tr, back(tr), back(br), br], pal[8])            # chant droit
    _poly(d, [tl, tr, br, bl], pal[16])                       # face
    for k in range(1, int(height + run * slope) // 5):        # joints de mortier (assises)
        d.line([(tl[0] * CELL, (tl[1] + 5 * k) * CELL), (tr[0] * CELL, (tl[1] + 5 * k + run * slope) * CELL)],
               fill=pal[4], width=CELL)
    if cap:
        _poly(d, [(2, 2), (2 + cap, 2 + cap / 2), (2 + cap, bl[1] + cap / 2), (2, bl[1])], pal[25])
    if grille:
        x0, x1 = 2 + run * 0.3, 2 + run * 0.7
        b0, b1 = bl[1] + (x0 - 2) * slope - 1, bl[1] + (x1 - 2) * slope - 1
        _poly(d, [(x0, b0 - grille), (x1, b1 - grille), (x1, b1), (x0, b0)], pal[3])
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


WALL_H = 60       # hauteur de mur visée (pixels de jeu) pour la case de test


@pytest.fixture
def walls_built(tmp_path):
    incoming, out = tmp_path / "incoming", tmp_path / "out"
    incoming.mkdir()
    _floor(incoming / "sol_dalles_a.png")
    _wall(incoming / "mur_arriere_droit_c.png", height=24, top_slope=0.35, cap=3)   # dessus trop peu pentu
    _wall(incoming / "mur_arriere_droit.png", height=30, run=TILE / 2 + 9)        # plus haut, plus long
    _wall(incoming / "arche_grille.png", height=24, run=TILE * 0.75, slope=0.33, grille=14)   # base trop peu pentue
    _wall(incoming / "mur_avant_ruine.png", height=12, run=TILE * 0.6)
    _corner(incoming / "mur_arriere_coin.png", height=24)
    index = decor_essai.build(incoming, out, tile_w=TILE, flames=(), wall_height=WALL_H)
    return index, out


def _compose(index, out, names):
    """Pose les pièces `names` [(nom, i)] sur l'arête arrière droite des cases (i, 0), dans cet ordre,
    comme la page (ancre au centre de la case + place). Renvoie (RGBA, x et y du coin haut de la case
    0)."""
    canvas = np.zeros((300, 300, 4), dtype=np.uint8)
    ox, oy = 60, 160
    for name, i in names:
        e = index[name]
        with Image.open(out / f"{name}.png") as im:
            a = np.array(im.convert("RGBA"))
        cx, cy = ox + i * TILE // 2, oy + i * TILE // 4
        x0, y0 = cx + e["place"][0] - e["anchor_x"], cy + e["place"][1] - e["anchor_y"]
        sub = canvas[y0:y0 + a.shape[0], x0:x0 + a.shape[1]]
        sub[a[..., 3] > 0] = a[a[..., 3] > 0]
    return canvas, ox, oy - TILE // 4


ROW = [("mur_arriere_droit_c", 0), ("mur_arriere_coin", 0), ("mur_arriere_droit", 1), ("arche_grille", 2),
       ("mur_arriere_droit_c", 3), ("mur_arriere_droit_c", 4)]


def test_wall_segments_join_without_steps_or_gaps(walls_built):
    """R36 : dessus des tronçons sur une même droite 2:1 (ni marche ni dent de scie au raccord), base
    sur l'arête de la case."""
    index, out = walls_built
    canvas, x_top, y_top = _compose(index, out, ROW)
    alpha = canvas[..., 3] > 0
    xs = np.arange(x_top + TILE // 4, x_top + 5 * TILE // 2 - 4)
    edge = y_top + (xs - x_top) / 2                         # arête arrière droite des cases (0..4, 0)
    top = np.array([np.argmax(alpha[:, x]) for x in xs])
    bottom = np.array([alpha.shape[0] - np.argmax(alpha[::-1, x]) for x in xs])
    rise = top - edge
    # Aux raccords (tous les TILE/2 px), le dessus continue : escalier de pixels 2:1 compris, 1 px de
    # saut au plus ; et sur toute la longueur il reste parallèle à l'arête (pas de dent de scie).
    for j in range(1, 5):
        i = int(np.searchsorted(xs, x_top + j * TILE // 2))
        jump = rise[i + 1] - rise[i - 2]
        assert abs(jump) <= 1.5, f"marche de {jump} px au raccord {j}"
    # Case de test de 36 px : la base des tronçons synthétiques, tramée à cette échelle, garde ±1 px
    # d'escalier ; la dent de scie corrigée en faisait 2 de plus par case (vrais murs : vérifieur).
    assert rise.max() - rise.min() <= 4, f"dessus pas parallèle à l'arête ({rise.min()}..{rise.max()})"
    assert (bottom >= edge - 0.5).all(), "fente entre le sol et la base des murs"   # escalier 2:1 : ½ px
    assert np.abs(bottom - edge).max() <= 3


def test_drawn_wall_ends_do_not_show_at_joins(walls_built):
    """R36 : le bout gauche dessiné d'un tronçon (pilastre) ne fait pas de couture à chaque raccord."""
    index, out = walls_built
    canvas, *_ = _compose(index, out, ROW)
    cap = tuple(int(v) for v in load_palette()[25])
    assert not (canvas[..., :3] == cap).all(-1).any()


def test_walls_are_one_tile_long_and_wall_height_tall(walls_built):
    """R35 : chaque mur droit (arche comprise) fait une case de long et WALL_H de haut ; la ruine reste
    basse."""
    index, out = walls_built
    for name in ("mur_arriere_droit_c", "mur_arriere_droit", "arche_grille"):
        alpha = np.array(Image.open(out / f"{name}.png"))[..., 3] > 0
        face = decor_essai.wall_face(alpha)
        assert face["end"] - int(np.argmax(alpha.any(axis=0))) == TILE // 2, name
        assert face["height"] == pytest.approx(WALL_H, abs=1.5), name
    ruin = decor_essai.wall_face(np.array(Image.open(out / "mur_avant_ruine.png"))[..., 3] > 0)
    assert ruin["height"] < WALL_H / 2


def test_wall_drawn_with_a_shallow_base_is_sheared_to_the_iso_slope(walls_built):
    index, out = walls_built
    face = decor_essai.wall_face(np.array(Image.open(out / "arche_grille.png"))[..., 3] > 0)
    assert face["slope"] == pytest.approx(0.5, abs=0.04)


def test_blocking_props_have_a_footprint_from_their_width():
    """R36 : la collision d'un objet suit sa largeur (pas toute la case)."""
    assert decor_essai.footprint(80, 160) == 0.25
    assert decor_essai.footprint(400, 160) == 0.5
    assert decor_essai.footprint(10, 160) == 0.15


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


def test_arch_keeps_its_drawn_height_at_the_foot_of_a_tall_wall(walls_built):
    """Fix 1 (I1) : l'arche n'est pas allongée (la grille resterait une fente haute et étroite) : elle
    garde sa hauteur dessinée, au pied d'un mur nu de WALL_H."""
    index, out = walls_built
    rgba = np.array(Image.open(out / "arche_grille.png").convert("RGBA"))
    alpha = rgba[..., 3] > 0
    assert decor_essai.wall_face(alpha)["height"] == pytest.approx(WALL_H, abs=1.5)
    grille = (rgba[..., :3] == tuple(int(v) for v in load_palette()[3])).all(-1) & alpha
    heights = [np.ptp(np.nonzero(grille[:, x])[0]) + 1 for x in range(grille.shape[1]) if grille[:, x].sum() > 2]
    face_h = WALL_H
    # Dessinée à 14 / 24 de la face d'origine (≈ 0,58) ; allongée elle en ferait autant de WALL_H.
    assert max(heights) < 0.35 * face_h, f"grille allongée ({max(heights)} px pour un mur de {face_h})"
    bottom = decor_essai._profiles(alpha)[0]
    cols = [x for x in range(grille.shape[1]) if grille[:, x].sum() > 2]
    gap = np.median([bottom[x] - np.nonzero(grille[:, x])[0].max() for x in cols])
    assert gap <= 4, f"grille décollée de la base ({gap} px)"
