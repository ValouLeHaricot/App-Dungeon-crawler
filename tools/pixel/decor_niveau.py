"""Pièces de décor de l'étage généré, provisoires (spec niveau, section 8), fabriquées à partir du décor
déjà nettoyé et de la palette, en attendant de vraies images :

- `escalier` : trémie dans une dalle, marches qui descendent vers le mur du fond, de plus en plus sombres ;
- `escalier_ferme` : la même trémie sous une grille de fer (le gardien de l'étage vit encore) ;
- `arche_ouverte` : passage ouvert dans un mur du fond (entrée de couloir), le héros y passe debout ;
- `mur_arriere_nu` : le mur du fond sans sa bannière ;
- `coffre_ouvert` : le coffre, couvercle relevé, vide ;
- `mur_bout` : le pilier d'angle sans son aile droite, au bout nu d'un mur (en miroir : sans la gauche).

    cd tools && python -m pixel.decor_niveau [--out ../assets/decor]

Chaque entrée de l'index porte `"provisoire": true`. Une pièce sans cette marque (vraie image passée par
`decor_clean`) n'est jamais touchée. À relancer après `decor_essai.py`, qui refait l'index de zéro.

Repère : comme la page, la case fait 160 × 80 px ; le point (x, y) de la case (centre (0, 0), bords ± 0,5),
à `d` px sous le sol, est à l'écran en (80·(x − y), 40·(x + y) + d) depuis le centre de la case.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image

from pixel.palette import ASSETS, load_palette, srgb_to_oklab

HALF_W, HALF_H = 80, 40                 # demi-case (px)
INK = 1                                 # contour (indice de palette)

# Escalier : trémie de ± HOLE case, STEPS marches de STEP_DROP px vers le fond (y décroissant).
HOLE = 0.41
STEPS, STEP_DROP = 5, 6
TREADS = (26, 20, 16, 10, 4)            # dessus de marche, du sol vers l'ombre
EDGES = (12, 8, 4, 3, 1)                # ligne d'ombre au nez de chaque marche
SIDE = (16, 14, 8, 4, 3)                # flanc gauche de la trémie, selon la profondeur

# Grille de l'escalier fermé : barreaux dans les deux sens (cases), traverse un peu plus épaisse.
BAR_STEP, BAR_HALF = 0.164, 0.022

# Arche ouverte : baie dans la face du mur (u : px depuis le bord gauche, v : px au-dessus du pied).
BAY = (12, 68)
SPRING, RISE = 104, 34                  # naissance de l'arc, flèche
VOUSSOIR, REVEAL = 8, 10                # largeur des claveaux, épaisseur visible du mur dans la baie
ARCH_STONE = (19, 20, 16, 20)

# Bout de mur : première colonne de l'aile droite du pilier d'angle, bas du chapiteau à cette colonne
# (il remonte ensuite de 1 px sur 2 vers la droite).
WING, CAPITAL = 40, 29

# Coffre ouvert : ligne de jonction couvercle / caisse (px depuis le haut, pente 1 pour 2), relevé.
LID_LIFT = 15


def load_piece(folder: Path, name: str) -> np.ndarray:
    with Image.open(folder / f"{name}.png") as im:
        return np.array(im.convert("RGBA"))


def hole_depth(x: float, y: float) -> float:
    """Profondeur du sol (px) sous le point (x, y) de la case de l'escalier."""
    if abs(x) >= HOLE or abs(y) >= HOLE:
        return 0.0
    return (step_at(y) + 1) * STEP_DROP


def step_at(y: float) -> int:
    return min(STEPS - 1, int((HOLE - y) / (2 * HOLE) * STEPS))


def stairs(tile: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Dalle `tile` percée d'une trémie. Chaque pixel suit son rayon sous le sol (x et y reculent de
    1/80 de case par px de profondeur) jusqu'à une marche ou un flanc."""
    out = tile.copy()
    for r in range(2 * HALF_H):
        for c in range(tile.shape[1]):
            sx, sy = c + 0.5 - HALF_W, r + 0.5 - HALF_H
            x0, y0 = (sx / HALF_W + sy / HALF_H) / 2, (sy / HALF_H - sx / HALF_W) / 2
            if abs(x0) >= HOLE or abs(y0) >= HOLE:
                edge = max(abs(x0), abs(y0))
                if edge < HOLE + 0.02:
                    out[r, c, :3] = palette[INK]
                elif edge < HOLE + 0.07 and out[r, c, 3]:       # margelle claire autour de la trémie
                    along = y0 if abs(x0) > abs(y0) else x0
                    joint = (along + 0.5) * 6 % 1 < 0.07
                    out[r, c, :3] = palette[12 if joint else 20 if (x0 > HOLE or y0 > HOLE) else 22]
                continue
            d = 0.0
            while d < hole_depth(x0 - d / 80, y0 - d / 80):
                d += 0.25
            x, y = x0 - d / 80, y0 - d / 80
            k = step_at(y)
            if x <= -HOLE:                                      # flanc gauche
                color = SIDE[min(STEPS - 1, int(d / STEP_DROP))]
            elif y <= -HOLE:                                    # fond de la trémie : l'ombre
                color = 1
            else:
                run = 2 * HOLE / STEPS
                far = (HOLE - y) / run - k                      # 0 : bord avant, 1 : nez de marche
                color = EDGES[k] if far > 0.82 else TREADS[k]
            out[r, c] = (*palette[color], 255)
    return out


def grille(open_stairs: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Escalier fermé : la trémie dans l'ombre, sous une grille au ras de la dalle (barreaux de fer dans
    les deux sens, reflet en haut, ombre portée dessous)."""
    out = open_stairs.copy()
    bar = np.zeros(out.shape[:2], dtype=int)            # 1 : dessus d'un barreau, 2 : son arête éclairée
    hole = np.zeros(out.shape[:2], dtype=bool)
    for r in range(2 * HALF_H):
        for c in range(out.shape[1]):
            sx, sy = c + 0.5 - HALF_W, r + 0.5 - HALF_H
            x, y = (sx / HALF_W + sy / HALF_H) / 2, (sy / HALF_H - sx / HALF_W) / 2
            if abs(x) >= HOLE or abs(y) >= HOLE:
                continue
            hole[r, c] = True
            off = [v - round(v / BAR_STEP) * BAR_STEP for v in (x, y)]
            if min(abs(o) for o in off) < BAR_HALF:
                bar[r, c] = 2 if min(off) < -BAR_HALF / 3 else 1
    for r, c in zip(*np.nonzero(hole)):
        if bar[r, c]:
            out[r, c, :3] = palette[18 if bar[r, c] == 2 else 11]
        else:
            shadow = bar[r - 2, c] if r >= 2 else 0
            lit = out[r, c, :3].astype(int).sum() > 330     # les premières marches se devinent dessous
            out[r, c, :3] = palette[3 if lit and not shadow else INK]
    return out


def face_xy(u: int, v: float, height: int, foot_x: int = 0) -> tuple[int, float]:
    """Pixel de l'image d'un mur du fond pour le point (u, v) de sa face (base en pente 1 pour 2)."""
    return foot_x + u, height - (81 - u) / 2 - v


def bay_top(u: float) -> float:
    """Hauteur de la baie en u (arc en ellipse), négatif hors de la baie."""
    mid, half = (BAY[0] + BAY[1]) / 2, (BAY[1] - BAY[0]) / 2
    t = (u + 0.5 - mid) / half
    return SPRING + RISE * (1 - t * t) ** 0.5 if abs(t) < 1 else -1.0


def bare_wall(banner_wall: np.ndarray, arch_wall: np.ndarray) -> np.ndarray:
    """Mur nu : le haut du mur de l'arche (sans bannière), le bas du mur à bannière (sans arche)."""
    if banner_wall.shape != arch_wall.shape:
        raise ValueError(f"murs de tailles différentes : {banner_wall.shape} et {arch_wall.shape}")
    out = banner_wall.copy()
    h, w = out.shape[:2]
    for u in range(w):
        cut = int(face_xy(min(u, 80), 122, h)[1])
        out[:cut, u] = arch_wall[:cut, u]
    return out


def open_arch(wall: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Perce une baie dans le mur nu : claveaux et piédroits, flanc gauche de la baie dans l'épaisseur."""
    out = wall.copy()
    h = wall.shape[0]
    outer = lambda u: _ring(u, VOUSSOIR)
    for u in range(81):
        for y in range(h):
            v = h - (81 - u) / 2 - (y + 0.5)
            if v > outer(u) or not wall[y, u, 3]:
                continue
            if v > bay_top(u):                                  # claveau ou piédroit
                out[y, u, :3] = palette[_stone(u, v)]
                continue
            # Baie : le flanc gauche recule vers le haut à droite (épaisseur du mur).
            back = u - BAY[0]
            inner = v - back                                    # hauteur du même point ramené au bord
            if back < REVEAL and v >= back:
                joint = back == REVEAL - 1 or int(inner) % 21 == 0
                out[y, u] = (*palette[INK if joint else 4 if inner >= SPRING else 8 if back > 5 else 12], 255)
            else:
                out[y, u] = 0
    return out


def _ring(u: float, width: float) -> float:
    """Hauteur du bord extérieur de l'encadrement de la baie."""
    mid, half = (BAY[0] + BAY[1]) / 2, (BAY[1] - BAY[0]) / 2 + width
    t = (u + 0.5 - mid) / half
    return SPRING + (RISE + width) * (1 - t * t) ** 0.5 if abs(t) < 1 else -1.0


def _stone(u: int, v: float) -> int:
    """Couleur d'un point de l'encadrement : pierres séparées par un joint, contour sombre."""
    if v > _ring(u, VOUSSOIR - 1.3) or (v <= SPRING and (u < BAY[0] - VOUSSOIR + 1 or u >= BAY[1] + VOUSSOIR - 1)):
        return INK
    if bay_top(u - 1) < 0 <= bay_top(u) or v < bay_top(u) + 1.2 and v > SPRING:
        return INK
    grain = (u * 7 + int(v) * 13 + (u * int(v)) % 5) % 11 == 0
    if v <= SPRING:
        k, part = divmod(v, 21)
        lit = part > 19 or u in (BAY[0] - VOUSSOIR + 1, BAY[1] + 1)          # arête haute et gauche éclairées
        return INK if part < 1.2 else 26 if lit else 14 if grain or part < 3 else ARCH_STONE[int(k + (u > 40)) % 4]
    mid, half = (BAY[0] + BAY[1]) / 2, (BAY[1] - BAY[0]) / 2 + VOUSSOIR / 2
    angle = np.arctan2((v - SPRING) / (RISE + VOUSSOIR / 2), (u + 0.5 - mid) / half) / np.pi * 9
    k, part = divmod(angle, 1)
    return INK if part < 0.12 else 26 if v > _ring(u, VOUSSOIR - 2.8) else 14 if grain else ARCH_STONE[int(k) % 4]


def open_chest(chest: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Coffre fermé → ouvert : la caisse garde ses pixels, l'intérieur est sombre et le couvercle, relevé
    contre l'arrière, est vu par sa tranche."""
    h, w = chest.shape[:2]
    out = np.zeros((h + LID_LIFT, w, 4), dtype=np.uint8)
    # Rebord de la caisse vu de dessus : coins gauche, avant, droit et arrière (px, image fermée).
    left, front, right = (3, 34), (54, 52), (82, 32)
    back = (left[0] + right[0] - front[0], left[1] + right[1] - front[1])
    rim = lambda x: (left[1] + (front[1] - left[1]) * (x - left[0]) / (front[0] - left[0]) if x < front[0]
                     else front[1] + (right[1] - front[1]) * (x - front[0]) / (right[0] - front[0]))
    far = lambda x: (left[1] + (back[1] - left[1]) * (x - left[0]) / (back[0] - left[0]) if x < back[0]
                     else back[1] + (right[1] - back[1]) * (x - back[0]) / (right[0] - back[0]))
    for x in range(w):
        near = rim(min(max(x, left[0]), right[0]))
        away = far(min(max(x, left[0]), right[0]))
        for y in range(h):
            if y >= near and chest[y, x, 3]:
                out[y + LID_LIFT, x] = chest[y, x]
        if not left[0] <= x <= right[0]:
            continue
        for y in range(int(away), int(near) + 1):               # intérieur, bord clair
            edge = y - away < 2 or near - y < 2
            out[y + LID_LIFT, x] = (*palette[23 if near - y < 2 else 12 if edge else 1 if y - away > 5 else 4], 255)
        # Couvercle relevé : un panneau debout le long du bord arrière gauche → droit, dessus arrondi.
        if x >= back[0]:
            t = (x - back[0]) / (right[0] - back[0])
            top = away - 26 - 7 * (1 - (2 * t - 1) ** 2) ** 0.5
            for y in range(int(top), int(away)):
                s = min(y - top, 40)
                iron = min(abs(t - m) for m in (0.06, 0.5, 0.94)) < 0.06
                color = INK if s < 1.2 or t < 0.03 or t > 0.97 else 23 if s < 3 else 15 if iron else (10, 8, 10, 7)[int(s // 6) % 4]
                if 0 <= y + LID_LIFT:
                    out[y + LID_LIFT, x] = (*palette[color], 255)
    return _outline(out, palette)


def wall_end(corner: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Pilier d'angle dont l'aile droite est retirée : le chapiteau garde son débord, le fût un bord net."""
    out = corner.copy()
    for x in range(WING, corner.shape[1]):
        out[CAPITAL - (x - WING) // 2:, x] = 0
    outlined = _outline(out, palette)
    out[:, WING - 1:] = outlined[:, WING - 1:]
    return out


def _outline(rgba: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Contour de 1 px : les pixels du bord de la silhouette prennent la couleur d'encre."""
    solid = np.pad(rgba[..., 3] > 0, 1)
    inside = solid[:-2, 1:-1] & solid[2:, 1:-1] & solid[1:-1, :-2] & solid[1:-1, 2:]
    out = rgba.copy()
    out[(rgba[..., 3] > 0) & ~inside, :3] = palette[INK]
    return out


def to_palette(rgba: np.ndarray, palette: np.ndarray) -> np.ndarray:
    """Couleurs ramenées à la palette, alpha franc."""
    out = rgba.copy()
    solid = rgba[..., 3] >= 128
    lab = srgb_to_oklab(rgba[solid][:, :3])
    out[solid, :3] = palette[((lab[:, None] - srgb_to_oklab(palette)[None]) ** 2).sum(-1).argmin(1)]
    out[..., 3] = np.where(solid, 255, 0)
    out[~solid] = 0
    return out


def build(out: Path) -> list[str]:
    """Écrit les pièces absentes ou provisoires de `out` ; renvoie leurs noms."""
    palette = load_palette()
    index_path = out / "index.json"
    index = json.loads(index_path.read_text())
    wall = bare_wall(load_piece(out, "mur_arriere_droit_c"), load_piece(out, "arche_grille"))
    chest = index["coffre"]
    hole = stairs(load_piece(out, "sol_dalles_a"), palette)
    pieces = {
        "escalier": (hole, index["sol_dalles_a"], {}),
        "escalier_ferme": (grille(hole, palette), index["sol_dalles_a"], {}),
        "mur_arriere_nu": (wall, index["mur_arriere_droit_c"], {}),
        "arche_ouverte": (open_arch(wall, palette), index["mur_arriere_droit_c"], {}),
        "coffre_ouvert": (open_chest(load_piece(out, "coffre"), palette), chest, {"anchor_y": chest["anchor_y"] + LID_LIFT}),
        "mur_bout": (wall_end(load_piece(out, "mur_arriere_coin"), palette), index["mur_arriere_coin"], {}),
    }
    written = []
    for name, (image, model, changes) in pieces.items():
        if name in index and not index[name].get("provisoire"):
            continue
        Image.fromarray(to_palette(image, palette)).save(out / f"{name}.png")
        index[name] = {**{k: model[k] for k in ("anchor_x", "anchor_y", "place", "footprint") if k in model}, **changes,
                       "width": image.shape[1], "height": image.shape[0], "provisoire": True}
        written.append(name)
    index_path.write_text(json.dumps(index, indent=2, ensure_ascii=False) + "\n")
    return written


def main(argv: list | None = None) -> int:
    p = argparse.ArgumentParser(prog="pixel.decor_niveau", description=__doc__.splitlines()[0])
    p.add_argument("--out", type=Path, default=ASSETS / "decor")
    written = build(p.parse_args(argv).out)
    print(f"{len(written)} pièce(s) provisoire(s) écrite(s) : {', '.join(written)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
