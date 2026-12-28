"""Image peinte du camp, réduite à l'échelle du chevalier d'exploration et ramenée à la palette.

    cd tools && python -m pixel.fond_camp [--src ../incoming/fonds] [--out ../assets/fonds]

Lit `camp.png` (1024 × 1536) ; écrit `camp.png` (744 × 1116 : les dalles descendent jusqu'aux boutons sur un écran de 932 px
de haut, le feu et la porte tiennent ensemble dans la largeur d'un téléphone) et `camp.json` : { file, w, h, fill, fire, torches } en pixels de l'image depuis son coin
haut-gauche. `fill` : couleur unie sous l'image ; `fire` : cœur du feu de camp ; `torches` : celui des deux torches de la
porte. Mêmes outils que les décors du combat (fond_combat), sans toucher à leur index.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

from pixel.fond_combat import despeckle, reduce, to_palette
from pixel.palette import ASSETS, REPO_ROOT, load_palette

SOURCE_SIZE = (1024, 1536)
SIZE = (744, 1116)
FADE = 60                               # rangées du bas qui se fondent dans la couleur unie
# Les dalles du premier plan s'éteignent trop tôt pour un écran de 932 px : de la rangée `LIFT[0]` à `LIFT[1]` (image source),
# elles sont éclaircies de plus en plus, jusqu'à `LIFT[2]` fois ; le fondu qui les suit reste celui de l'image.
LIFT = (840, 1040, 2.4)
# Où chercher chaque flamme (x0, y0, x1, y1), en pixels de l'image réduite : la lune, la lanterne et les lames sont claires aussi.
FLAMES = {"fire": (100, 392, 180, 452), "left": (258, 132, 298, 196), "right": (522, 132, 562, 196)}


def flame(a: np.ndarray, box: tuple[int, int, int, int]) -> dict:
    """Centre des pixels de flamme (rouge fort, vert moyen au moins, moins de bleu) dans `box`."""
    x0, y0, x1, y1 = box
    r, g, b = np.moveaxis(a[y0:y1, x0:x1].astype(int), 2, 0)
    hot = (r > 230) & (g > 140) & (b < r - 40)
    if not hot.any():
        raise ValueError(f"camp : aucune flamme dans {box}")
    y, x = ndimage.center_of_mass(hot)
    return {"x": x0 + round(x), "y": y0 + round(y)}


def build(src: Path = REPO_ROOT / "incoming/fonds", out: Path = ASSETS / "fonds") -> dict:
    palette = load_palette()
    with Image.open(src / "camp.png") as im:
        if im.size != SOURCE_SIZE:
            raise ValueError(f"camp.png : {im.width} × {im.height} px, {SOURCE_SIZE[0]} × {SOURCE_SIZE[1]} attendus")
        a = np.array(im.convert("RGB")).astype(np.float32)
    first, last, gain = LIFT
    a *= np.interp(np.arange(len(a)), (first, last, last + 60), (1, gain, 1))[:, None, None]
    a = reduce(a.clip(0, 255).astype(np.uint8), SIZE)
    colors, counts = np.unique(to_palette(a[-FADE:], palette).reshape(-1, 3), axis=0, return_counts=True)
    fill = colors[counts.argmax()]
    k = np.linspace(0, 1, FADE)[:, None, None]
    a[-FADE:] = np.rint(a[-FADE:] * (1 - k) + fill * k)
    a = despeckle(to_palette(a, palette))
    entry = {"file": "camp.png", "w": SIZE[0], "h": SIZE[1], "fill": "#%02x%02x%02x" % tuple(fill),
             "fire": flame(a, FLAMES["fire"]), "torches": [flame(a, FLAMES["left"]), flame(a, FLAMES["right"])]}
    out.mkdir(parents=True, exist_ok=True)
    indexed = Image.new("P", (1, 1))
    indexed.putpalette(palette.reshape(-1).tolist())
    Image.fromarray(a).quantize(palette=indexed, dither=Image.Dither.NONE).save(out / "camp.png", optimize=True)
    (out / "camp.json").write_text(json.dumps(entry, indent=2) + "\n")
    return entry


def main() -> None:
    parser = argparse.ArgumentParser(description="Réduit l'image peinte du camp à l'échelle et à la palette du jeu.")
    parser.add_argument("--src", type=Path, default=REPO_ROOT / "incoming/fonds")
    parser.add_argument("--out", type=Path, default=ASSETS / "fonds")
    args = parser.parse_args()
    print(build(args.src, args.out))


if __name__ == "__main__":
    main()
