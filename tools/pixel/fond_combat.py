"""Décors peints du combat : une image par étage, réduite à l'échelle des personnages, sol couché pour une caméra à
hauteur des yeux, et ramenée à la palette.

    cd tools && python -m pixel.fond_combat [--src ../incoming/fonds] [--out ../assets/fonds]

Lit `crypte.png`, `geoles.png` et `trone.png` (1024 × 1536), celles qui existent ; écrit pour chacune une image de
430 × 464 et `index.json` : { nom: { file, w, h, top, fill, torches: [{ x, y }] } }, en pixels du monde
depuis le coin haut-gauche de l'image. `top` : rangées du haut hors de l'écran ; `fill` : couleur unie sous l'image ;
`torches` : cœur des flammes peintes. L'image source, peinte vue de haut, est coupée à la ligne du sol (`FLOOR_LINE`, la
même sur les trois) : au-dessus, le mur est réduit à 0,42 ; au-dessous, le sol l'est autant en largeur, et encore à 0,62
en hauteur. Un décor déjà livré dont la source manque reste tel quel.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

from pixel.palette import ASSETS, REPO_ROOT, load_palette, quantize

SOURCES = ("crypte", "geoles", "trone")
SOURCE_SIZE = (1024, 1536)
SCALE = 0.42
FLOOR_LINE = 400                        # rangée de la source où finit le mur
FLOOR_FLAT = 0.62                       # le sol, vu de plus bas, est moins haut
WALL = round(FLOOR_LINE * SCALE)
SIZE = (round(SOURCE_SIZE[0] * SCALE), WALL + round((SOURCE_SIZE[1] - FLOOR_LINE) * SCALE * FLOOR_FLAT))
TOP = 6
FADE = 36                               # rangées du bas qui se fondent dans la couleur unie
BRIGHT = 160                            # cœur de flamme : couleurs de palette dont tous les canaux dépassent ce seuil
FLAME_AREA = 16                         # pixels : une flamme en compte au moins autant (pas un reflet)
MAX_TORCHES = 4


def reduce(a: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    """Chaque pixel est la médiane de sa cellule : contours plus nets qu'une moyenne, moins de pixels isolés qu'un
    point pris au hasard (les pixels peints, d'environ 4 px, ne tombent pas juste à cette échelle)."""
    def spans(n: int, m: int) -> dict[int, tuple[np.ndarray, np.ndarray]]:
        """Pour chaque largeur de cellule : les pixels d'arrivée, et les colonnes (ou rangées) lues pour chacun."""
        edges = np.linspace(0, n, m + 1)
        # Une colonne à peine entamée (moins de 0,3 px) ne compte pas.
        first, last = np.floor(edges[:-1] + 0.3).astype(int), np.ceil(edges[1:] - 0.3).astype(int)
        return {k: (at := np.nonzero(last - first == k)[0], first[at][:, None] + np.arange(k)) for k in np.unique(last - first)}

    cols, rows = spans(a.shape[1], size[0]), spans(a.shape[0], size[1])
    out = np.zeros((size[1], size[0], 3), np.uint8)
    for y, from_y in rows.values():
        for x, from_x in cols.values():
            out[np.ix_(y, x)] = np.median(a[from_y[:, :, None, None], from_x[None, None]], axis=(1, 3))
    return out


def to_palette(a: np.ndarray, palette: np.ndarray) -> np.ndarray:
    return np.array(quantize(Image.fromarray(a), palette))[..., :3]


def despeckle(a: np.ndarray) -> np.ndarray:
    """Un pixel sans aucun voisin de sa couleur prend celle qu'ont au moins 3 de ses 4 voisins."""
    out = a.copy()
    mid = a[1:-1, 1:-1]
    sides = np.stack([a[:-2, 1:-1], a[2:, 1:-1], a[1:-1, :-2], a[1:-1, 2:]])
    same = (sides[:, None] == sides[None]).all(axis=-1).sum(axis=1)       # voisins de même couleur que chacun
    alone = ~(sides == mid).all(axis=-1).any(axis=0)
    fix = alone & (same.max(axis=0) >= 3)
    best = np.take_along_axis(sides, same.argmax(axis=0)[None, ..., None], axis=0)[0]
    out[1:-1, 1:-1][fix] = best[fix]
    return out


def torches(a: np.ndarray) -> list[dict]:
    """Cœur des flammes, de gauche à droite : les plus grandes taches claires du mur."""
    labels, n = ndimage.label(a[:WALL].min(axis=2) >= BRIGHT)
    areas = ndimage.sum_labels(np.ones_like(labels), labels, range(1, n + 1))
    big = [i + 1 for i in np.argsort(-areas, kind="stable") if areas[i] >= FLAME_AREA][:MAX_TORCHES]
    centers = ndimage.center_of_mass(labels > 0, labels, big)
    return sorted(({"x": round(x), "y": round(y)} for y, x in centers), key=lambda t: t["x"])


def backdrop(path: Path, palette: np.ndarray) -> tuple[np.ndarray, dict]:
    with Image.open(path) as im:
        if im.size != SOURCE_SIZE:
            raise ValueError(f"{path.name} : {im.width} × {im.height} px, {SOURCE_SIZE[0]} × {SOURCE_SIZE[1]} attendus")
        source = np.array(im.convert("RGB"))
    a = np.vstack([reduce(source[:FLOOR_LINE], (SIZE[0], WALL)), reduce(source[FLOOR_LINE:], (SIZE[0], SIZE[1] - WALL))])
    # Couleur unie : la plus fréquente des dernières rangées ; elles s'y fondent.
    colors, counts = np.unique(to_palette(a[-FADE:], palette).reshape(-1, 3), axis=0, return_counts=True)
    fill = colors[counts.argmax()]
    k = np.linspace(0, 1, FADE)[:, None, None]
    a[-FADE:] = np.rint(a[-FADE:] * (1 - k) + fill * k)
    out = despeckle(to_palette(a, palette))
    return out, {"w": SIZE[0], "h": SIZE[1], "top": TOP, "fill": "#%02x%02x%02x" % tuple(fill), "torches": torches(out)}


def build(src: Path = REPO_ROOT / "incoming/fonds", out: Path = ASSETS / "fonds") -> dict:
    palette = load_palette()
    out.mkdir(parents=True, exist_ok=True)
    listing = out / "index.json"
    index = json.loads(listing.read_text()) if listing.exists() else {}
    for name in SOURCES:
        if not (src / f"{name}.png").exists():
            continue
        a, entry = backdrop(src / f"{name}.png", palette)
        Image.fromarray(a).quantize(palette=_pil_palette(palette), dither=Image.Dither.NONE).save(out / f"{name}.png", optimize=True)
        index[name] = {"file": f"{name}.png", **entry}
    index = {name: index[name] for name in SOURCES if name in index}
    listing.write_text(json.dumps(index, indent=2) + "\n")
    return index


def _pil_palette(palette: np.ndarray) -> Image.Image:
    im = Image.new("P", (1, 1))
    im.putpalette(palette.reshape(-1).tolist())
    return im


def main() -> None:
    parser = argparse.ArgumentParser(description="Réduit les décors peints du combat à l'échelle et à la palette du jeu.")
    parser.add_argument("--src", type=Path, default=REPO_ROOT / "incoming/fonds")
    parser.add_argument("--out", type=Path, default=ASSETS / "fonds")
    args = parser.parse_args()
    for name, entry in build(args.src, args.out).items():
        print(f"{name} : {entry['w']} × {entry['h']}, fond {entry['fill']}, torches {entry['torches']}")


if __name__ == "__main__":
    main()
