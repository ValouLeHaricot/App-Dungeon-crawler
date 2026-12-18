"""Décor provisoire pour la page d'essai (ruling R12), en attendant les images ChatGPT nettoyées.

Dessine, à la résolution du jeu et uniquement avec la palette, les 12 pièces attendues par la page
(`NAMES`) en projection isométrique 2:1 (case `TILE` = 32 × 16, murs d'environ 3 hauteurs de case),
puis les écrit dans `assets/decor/<nom>.png` avec leur entrée dans `assets/decor/index.json`
(même format que `decor_clean` : largeur, hauteur, ancre = coin de pixel au milieu du bord bas de la
rangée la plus basse, `bottom_anchor`), plus leur placement `place` (ou `mount` pour les objets
accrochés). **Une pièce dont le PNG existe déjà n'est jamais touchée**, et les entrées existantes de
l'index sont gardées telles quelles : les vraies images remplacent les provisoires simplement en
supprimant les PNG provisoires puis en relançant `python -m pixel.decor_clean` (qui garde `place` et
`mount` ; les corriger dans l'index si la vraie pièce tombe mal).

    cd tools && python -m pixel.placeholders [--out ../assets/decor]

Repère de dessin : la case de référence occupe x, y ∈ [0, 1] (unités de case) ; un point (x, y, z)
(z en pixels, vers le haut) tombe à l'écran en (ox + 16·(x − y), oy + 8·(x + y) − z). Le centre de
la case, C, est le coin de pixel (ox + 0, oy + 8). `anchor_offsets()` donne, pour chaque pièce,
la position de l'ancre (coin de pixel) par rapport à C : c'est sa clé `place` dans l'index.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

from pixel.decor_clean import bottom_anchor
from pixel.palette import ASSETS, load_palette

TILE_W, TILE_H = 32, 16
WALL_H = 60          # ~3 hauteurs de case
THICK = 0.25         # épaisseur des murs, en cases
NAMES = ["sol_dalles_a", "sol_dalles_b", "mur_arriere_droit", "mur_arriere_coin", "mur_avant_ruine",
         "arche_grille", "pilier", "torche_murale", "banniere_rouge", "coffre", "tonneau", "squelette_sol"]

# Indices dans la palette (32 couleurs, du plus sombre au plus clair).
INK = 0
STONE_DARK, STONE_MORTAR = 3, 7
STONE = {"top": (21, 24, 25), "left": (15, 18, 21), "right": (11, 15, 18)}
FLOOR = (11, 15, 18, 21)
WOOD = (8, 12, 14, 16, 19)
IRON = (3, 11, 15, 21, 24)
RED = (5, 6, 9, 13)
FLAME = (17, 23, 28, 30, 31)
BONE = (24, 27, 29, 31)
TRANSPARENT = -1
# Objets accrochés : ancre par rapport au milieu de la face du mur arrière, au sol (clé `mount`).
MOUNT = {"torche_murale": (0, -21), "banniere_rouge": (0, -11)}

CANVAS = 160
OX, OY = 80, 100     # projection du point (0, 0, 0)


def _hash(*vals: int) -> int:
    h = 2166136261
    for v in vals:
        h = ((h ^ (v & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    return h


def project(x: float, y: float, z: float) -> tuple[float, float]:
    return OX + 16 * (x - y), OY + 8 * (x + y) - z


class Canvas:
    """Image d'indices de palette (−1 = transparent) sur laquelle on peint des volumes isométriques."""

    def __init__(self) -> None:
        self.px = np.full((CANVAS, CANVAS), TRANSPARENT, dtype=np.int16)
        ys, xs = np.mgrid[0:CANVAS, 0:CANVAS]
        self.sx = xs + 0.5 - OX        # centre de pixel, relatif à l'origine
        self.sy = ys + 0.5 - OY

    def box(self, x0, x1, y0, y1, z0, z1, shade) -> None:
        """Pavé [x0,x1]×[y0,y1]×[z0,z1] ; `shade(face, u, v, z) -> indice` pour chaque pixel visible.

        Faces vues par la caméra : "top" (z = z1), "left" (y = y1, tournée vers le bas-gauche de
        l'écran) et "right" (x = x1, tournée vers le bas-droite). u : position le long de la face
        (cases), v : second axe du dessus (cases), z : hauteur (pixels).
        """
        sx, sy = self.sx, self.sy
        # Face y = y1 : x = sx/16 + y1 ; z = 8(x + y1) − sy.
        x = sx / 16 + y1
        z = 8 * (x + y1) - sy
        m = (x >= x0) & (x < x1) & (z >= z0) & (z < z1)
        self._paint(m, shade, "left", x, None, z)
        # Face x = x1 : y = x1 − sx/16 ; z = 8(x1 + y) − sy.
        y = x1 - sx / 16
        z = 8 * (x1 + y) - sy
        m = (y >= y0) & (y < y1) & (z >= z0) & (z < z1)
        self._paint(m, shade, "right", y, None, z)
        # Dessus z = z1 : x − y = sx/16 ; x + y = (sy + z1)/8.
        d, s = sx / 16, (sy + z1) / 8
        x, y = (s + d) / 2, (s - d) / 2
        m = (x >= x0) & (x < x1) & (y >= y0) & (y < y1)
        self._paint(m, shade, "top", x, y, np.full_like(x, z1))

    def _paint(self, mask, shade, face, u, v, z) -> None:
        for r, c in zip(*np.nonzero(mask)):
            idx = shade(face, float(u[r, c]), None if v is None else float(v[r, c]), float(z[r, c]))
            if idx is not None:
                self.px[r, c] = idx

    def put(self, left: int, top: int, sprite: list[str], colors: dict) -> None:
        """Pose un petit dessin ASCII (un caractère par pixel, '.' = rien) en (left, top)."""
        for j, row in enumerate(sprite):
            for i, ch in enumerate(row):
                if ch != ".":
                    self.px[top + j, left + i] = colors[ch]


# --- textures ---------------------------------------------------------------------------------

def stone_shade(seed: int, opening=None):
    """Pierre appareillée : rangs de 5 px, blocs de ~0,3 case décalés un rang sur deux."""
    def shade(face, u, v, z):
        if opening and face == "left":
            hit = opening(u, z)
            if hit is not None:
                return hit
        if face == "top":
            tone = STONE["top"]
            bx, by = int(u * 4), int(v * 4)
            mortar = (u * 4) % 1 < 0.12 or (v * 4) % 1 < 0.12
            h = _hash(seed, bx, by, 7)
            return STONE_MORTAR if mortar else tone[h % len(tone)]
        tone = STONE[face]
        row = int(z // 5)
        off = 0.5 if row % 2 else 0.0
        bu = u / 0.3 + off
        if z % 5 < 1 or bu % 1 < 0.1:
            return STONE_MORTAR
        h = _hash(seed, int(bu), row, 1 if face == "left" else 2)
        base = tone[h % len(tone)]
        if _hash(seed, int(u * 64), int(z)) % 11 == 0:   # grain
            return max(base - 3, STONE_DARK)
        return base
    return shade


def wood_shade(seed: int, bands=()):
    def shade(face, u, v, z):
        if any(lo <= (u if face != "top" else u) < hi for lo, hi in bands):
            return IRON[2] if face != "right" else IRON[1]
        tone = {"top": WOOD[3:], "left": WOOD[2:4], "right": WOOD[1:3]}[face]
        plank = int(z // 3) if face != "top" else int((v or 0) * 8)
        if face != "top" and z % 3 < 0.6:
            return WOOD[0]
        return tone[_hash(seed, plank, int(u * 10)) % len(tone)]
    return shade


# --- pièces -----------------------------------------------------------------------------------

def _floor(variant: str) -> np.ndarray:
    """Losange 32 × 16 qui pave sans trou ni recouvrement au pas (16, 8) : un pixel appartient à la
    case si son centre est strictement dans le losange (jamais d'égalité, voir le test de pavage)."""
    img = np.full((TILE_H, TILE_W), TRANSPARENT, dtype=np.int16)
    seed = 11 if variant == "a" else 23
    for yy in range(TILE_H):
        for xx in range(TILE_W):
            if abs(xx + 0.5 - TILE_W / 2) / (TILE_W / 2) + abs(yy + 0.5 - TILE_H / 2) / (TILE_H / 2) >= 1:
                continue
            # Coordonnées de grille dans la case (0..1).
            d, s = (xx + 0.5 - 16) / 16, (yy + 0.5) / 8
            gx, gy = (s + d) / 2, (s - d) / 2
            if variant == "a":   # quatre dalles
                cell = (int(gx * 2), int(gy * 2))
                edge = min(gx * 2 % 1, gy * 2 % 1) < 0.09
            else:                # deux grandes dalles, une fissure
                cell = (int(gx * 2), 0)
                edge = gx * 2 % 1 < 0.06 or abs(gy - 0.3 - 0.15 * math.sin(gx * 9)) < 0.035
            if edge:
                img[yy, xx] = STONE_MORTAR
                continue
            h = _hash(seed, *cell)
            base = FLOOR[h % 3]
            if _hash(seed, xx, yy) % 9 == 0:
                base = FLOOR[(h + 1) % 4]
            img[yy, xx] = base
    return img


def _wall_back(c: Canvas) -> None:
    c.box(0, 1, -THICK, 0, 0, WALL_H, stone_shade(3))


def _corner(c: Canvas) -> None:
    c.box(-THICK, 0, -THICK, 0, 0, WALL_H + 4, stone_shade(5))


def _ruin(c: Canvas) -> None:
    """Mur avant écroulé : colonnes de hauteurs inégales le long du bord x = 1."""
    steps = [22, 26, 14, 18, 8, 12, 6, 10]
    for i, h in enumerate(steps):
        c.box(1, 1 + THICK, i / 8, (i + 1) / 8, 0, h, stone_shade(9))


def _arch(c: Canvas) -> None:
    def opening(u, z):
        cx, half, spring = 1.0, 0.62, 30
        du = abs(u - cx)
        if du > half:
            return None
        top = spring + math.sqrt(max(half * half - du * du, 0)) * 26
        if z >= top:
            return None
        if z >= top - 3:                            # claveaux de l'arc
            return STONE["left"][2] if int(u * 10) % 2 else STONE["left"][1]
        bar = (u * 8) % 1 < 0.3 or z % 9 < 1.2      # herse
        return IRON[2] if bar else STONE_DARK
    c.box(0, 2, -THICK, 0, 0, WALL_H, stone_shade(4, opening))


def _pillar(c: Canvas) -> None:
    c.box(0.15, 0.85, 0.15, 0.85, 0, 6, stone_shade(6))
    c.box(0.25, 0.75, 0.25, 0.75, 6, WALL_H - 2, stone_shade(6))
    c.box(0.15, 0.85, 0.15, 0.85, WALL_H - 2, WALL_H + 4, stone_shade(6))


def _chest(c: Canvas) -> None:
    c.box(0.15, 0.85, 0.3, 0.75, 0, 9, wood_shade(2, bands=((0.25, 0.33), (0.67, 0.75))))
    c.box(0.17, 0.83, 0.32, 0.73, 9, 13, wood_shade(5, bands=((0.25, 0.33), (0.67, 0.75))))
    lx, ly = project(0.85, 0.52, 9)
    c.px[int(ly) - 1:int(ly) + 2, int(lx) - 2:int(lx)] = FLAME[1]     # serrure


def _barrel(c: Canvas) -> None:
    w, h = 14, 18
    left, bottom = OX - w // 2, OY + 8 + 3       # au centre de la case, un peu vers l'avant
    for i in range(w):
        t = (i + 0.5) / w * 2 - 1
        bulge = int(round(1.5 * (1 - t * t)))
        light = 0.5 + 0.5 * math.cos((t + 0.35) * 1.6)
        tone = WOOD[1 + min(3, int(light * 3.99))]
        for j in range(h):
            y = bottom - j
            hoop = j in (3, 4, h - 5, h - 4)
            c.px[y, left + i] = IRON[1 + int(light * 2.5)] if hoop else (WOOD[0] if i % 4 == 0 else tone)
        for j in range(bulge):            # bombé des douves
            c.px[bottom - h // 2 + j, left + i] = tone
    for i in range(w):                    # couvercle elliptique
        t = (i + 0.5) / w * 2 - 1
        e = int(round(3 * math.sqrt(max(0.0, 1 - t * t))))
        for j in range(-e, e + 1):
            c.px[bottom - h - j, left + i] = WOOD[3] if abs(j) < e else WOOD[1]


TORCH = [
    "..a..",
    ".aba.",
    ".bcb.",
    "abdcb",
    "bcddc",
    ".cdc.",
    ".wvw.",
    "..w..",
    "..w..",
    ".iii.",
    "..w..",
    "..i..",
]
BANNER = [
    "kkkkkkkkkkkkkk",
    ".rrrrrrrrrrrr.",
    ".rssrrrrrrssr.",
    ".rrrrrppprrrr.",
    ".rrrrrppprrrr.",
    ".rrrrrppprrrr.",
    ".rrpppppppppr.",
    ".rrpppppppppr.",
    ".rrrrrppprrrr.",
    ".rrrrrppprrrr.",
    ".rrrrrppprrrr.",
    ".rrrrrppprrrr.",
    ".rsrrrrrrrrsr.",
    ".rrrrrrrrrrrr.",
    ".rsrrrrrrrrsr.",
    ".rrrrrrrrrrrr.",
    ".rrr.rrrr.rrr.",
    ".rr..rrr..rrr.",
    ".r....r....r..",
]
SKELETON = [   # couché sur le sol, déjà dessiné en isométrique
    "..bb................",
    ".bBBb...............",
    ".bkBk...............",
    "..bBb.b.............",
    "....bbbb.b..........",
    "...b.bBbbb.b........",
    ".....b.bBbbb........",
    "......b.bBbb.bbbb...",
    "..........bbb....b..",
    "...........b.b....b.",
    "..........b...b.....",
    ".........b.....bb...",
]


def _torch(c: Canvas) -> None:
    rows = len(TORCH)
    c.put(OX - 2, OY - rows, TORCH, {"a": FLAME[1], "b": FLAME[2], "c": FLAME[3], "d": FLAME[4],
                                      "w": WOOD[2], "v": WOOD[3], "i": IRON[2]})


def _banner(c: Canvas) -> None:
    """Bannière inclinée comme la face d'un mur arrière droit (un pixel vers le bas tous les deux)."""
    cols = {"k": WOOD[2], "r": RED[3], "s": RED[2], "p": BONE[2]}
    h = len(BANNER)
    for j, row in enumerate(BANNER):
        for i, ch in enumerate(row):
            if ch != ".":
                c.px[OY - h + j + i // 2, OX - 7 + i] = cols[ch]


def _skeleton(c: Canvas) -> None:
    c.put(OX - 10, OY + 8 - 7, SKELETON, {"b": BONE[1], "B": BONE[3], "k": STONE_DARK})


DRAW = {
    "mur_arriere_droit": _wall_back, "mur_arriere_coin": _corner, "mur_avant_ruine": _ruin,
    "arche_grille": _arch, "pilier": _pillar, "coffre": _chest, "tonneau": _barrel,
    "torche_murale": _torch, "banniere_rouge": _banner, "squelette_sol": _skeleton,
}


# Pièces posées bout à bout : pas de contour sur leurs côtés, sinon un trait noir à chaque jointure.
TILEABLE = {"mur_arriere_droit", "mur_avant_ruine", "arche_grille"}


def _outline(px: np.ndarray, sides: bool = True) -> np.ndarray:
    solid = px >= 0
    grown = solid.copy()
    grown[1:] |= solid[:-1]
    grown[:-1] |= solid[1:]
    if sides:
        grown[:, 1:] |= solid[:, :-1]
        grown[:, :-1] |= solid[:, 1:]
    out = px.copy()
    out[grown & ~solid] = INK
    return out


def render_piece(name: str) -> tuple[np.ndarray, tuple[int, int]]:
    """(indices de palette rognés, (dx, dy) du pixel d'ancre par rapport au centre de case C)."""
    if name.startswith("sol_dalles"):
        px, cx, cy = _floor(name[-1]), TILE_W // 2, TILE_H // 2
    else:
        c = Canvas()
        DRAW[name](c)
        px, cx, cy = _outline(c.px, sides=name not in TILEABLE), OX, OY + 8
    ys, xs = np.nonzero(px >= 0)
    top, left = ys.min(), xs.min()
    px = px[top:ys.max() + 1, left:xs.max() + 1]
    ax, ay = bottom_anchor(px >= 0)
    return px, (int(left + ax - cx), int(top + ay - cy))


def to_rgba(px: np.ndarray, palette: np.ndarray) -> Image.Image:
    rgba = np.zeros((*px.shape, 4), dtype=np.uint8)
    solid = px >= 0
    rgba[solid, :3] = palette[px[solid]]
    rgba[solid, 3] = 255
    return Image.fromarray(rgba)


def anchor_offsets() -> dict:
    return {name: render_piece(name)[1] for name in NAMES}


def write_missing(out: Path, palette: np.ndarray) -> list[str]:
    """Écrit les pièces absentes de `out` et leur entrée d'index ; renvoie les noms écrits."""
    out.mkdir(parents=True, exist_ok=True)
    index_path = out / "index.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else {}
    written = []
    for name in NAMES:
        if (out / f"{name}.png").exists():
            continue
        px, offset = render_piece(name)
        to_rgba(px, palette).save(out / f"{name}.png")
        ax, ay = bottom_anchor(px >= 0)
        entry = {"width": px.shape[1], "height": px.shape[0], "anchor_x": ax, "anchor_y": ay}
        entry.update({"mount": list(MOUNT[name])} if name in MOUNT else {"place": list(offset)})
        index.setdefault(name, entry)
        written.append(name)
    if written:
        index_path.write_text(json.dumps(index, indent=2, ensure_ascii=False) + "\n")
    return written


def main(argv: list | None = None) -> int:
    p = argparse.ArgumentParser(prog="pixel.placeholders", description=__doc__.splitlines()[0])
    p.add_argument("--out", type=Path, default=ASSETS / "decor")
    p.add_argument("--offsets", action="store_true", help="affiche les décalages place (ancre − centre de case)")
    args = p.parse_args(argv)
    if args.offsets:
        for name, off in anchor_offsets().items():
            print(f"{name}: {list(off)}")
        return 0
    written = write_missing(args.out, load_palette())
    print(f"{len(written)} pièce(s) provisoire(s) écrite(s) dans {args.out}" + (f" : {', '.join(written)}" if written else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
