"""Icônes du sac et du haut d'écran : une seule petite planche, découpée d'avance dans les atlas du héros.

    cd tools && python -m pixel.icones_sac [--out ../assets/icones]

Écrit `pieces.png` (une rangée de cases de CELL px, fond transparent) et `pieces.json` ({ cell, names }, dans l'ordre
des cases). Chaque pièce est la première image de `idle` dans la direction où elle se lit le mieux (VIEWS), telle
quelle : pixels, palette et contour d'un pixel de la planche. Le sac et la pièce d'or sont dessinés ici, en palette.
À relancer après `fabriquer_heros.sh`. Les armes à deux mains (KEPT) ne sont plus dans l'atlas du héros, où une seule main
les tenait bien dégagées : leur case est reprise de la planche livrée.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image

from pixel.palette import ASSETS, load_palette

CELL = 56                               # l'épée longue, en biais, fait 50 × 56
# Pièce → direction (0 = de face) : armes en biais, écu face au regard, armures et casques de face.
VIEWS = {
    "casque_1": 0, "casque_2": 0, "casque_capuche": 0,
    "plastron_1": 0, "plastron_2": 0, "plastron_templier": 0,
    "epee_1": 7, "epee_longue": 7, "hache_bucheron": 7, "hache_double": 7,
    "bouclier_1": 1,
}
KEPT = ("epee_longue", "hache_double")
# Dessins : une lettre par pixel → indice de palette ; '.' = transparent.
INKS = {"#": 1, "d": 8, "b": 12, "m": 16, "l": 19, "h": 22, "r": 9, "R": 13, "o": 23, "y": 28, "Y": 30}
DRAWINGS = {
    "sac": """
        .......##......##.......
        ......#hh#.##.#hh#......
        ......#lhh#hh#hhl#......
        .......#mlhllhlm#.......
        ........#mlmmlm#........
        .......#yooRRooy#.......
        .......#RrRrrRrR#.......
        ........#bmllmb#R#......
        .......#bmllhlmb#R#.....
        ......#bmllhhllmb#r#....
        .....#bmllhhllllmb#.....
        ....#bmllhhhlllllmb#....
        ...#bmllhhhlllllllmb#...
        ...#bmllhhllllllllmb#...
        ..#dbmllhhlllllllmmbd#..
        ..#dbmlllhlllllllmmbd#..
        ..#dbmmlllllllllmmmbd#..
        ..#ddbmmlllllllmmmbdd#..
        ..#ddbbmmmlllmmmmbbdd#..
        ...#ddbbmmmmmmmmbbdd#...
        ....##ddbbbbbbbbdd##....
        ......############......
    """,
    "or": """
        ...####...
        .##oooo##.
        .#oyyyyo#.
        #oyYYyyoo#
        #oyYyoyoo#
        #oyyyoyoo#
        #ooyyyyoo#
        .#ooooor#.
        .##orrr##.
        ...####...
    """,
}


def piece(folder: Path, name: str, direction: int) -> np.ndarray:
    """Première image de `idle` de la pièce, vue de `direction` (RGBA)."""
    meta = json.loads((folder / f"{name}.json").read_text())
    x, y, w, h = meta["anims"]["idle"]["rects"][direction][0][:4]
    with Image.open(folder / f"{name}.png") as im:
        return np.array(im.convert("RGBA").crop((x, y, x + w, y + h)))


def delivered(name: str) -> np.ndarray:
    """Case de la pièce dans la planche livrée (assets/icones)."""
    x = CELL * json.loads((ASSETS / "icones/pieces.json").read_text())["names"].index(name)
    with Image.open(ASSETS / "icones/pieces.png") as im:
        return np.array(im.convert("RGBA").crop((x, 0, x + CELL, CELL)))


def drawing(name: str) -> np.ndarray:
    rows = DRAWINGS[name].split()
    palette = load_palette()
    out = np.zeros((len(rows), len(rows[0]), 4), np.uint8)
    for y, row in enumerate(rows):
        for x, letter in enumerate(row):
            if letter != ".":
                out[y, x] = [*palette[INKS[letter]], 255]
    return out


def build(out: Path, hero: Path = ASSETS / "hero") -> list[str]:
    images = {name: delivered(name) if name in KEPT else piece(hero, name, k) for name, k in VIEWS.items()}
    images |= {name: drawing(name) for name in DRAWINGS}
    sheet = np.zeros((CELL, CELL * len(images), 4), np.uint8)
    for i, (name, img) in enumerate(images.items()):
        h, w = img.shape[:2]
        if max(h, w) > CELL:
            raise ValueError(f"{name} : {w} × {h} px ne tient pas dans une case de {CELL}")
        x, y = i * CELL + (CELL - w) // 2, (CELL - h) // 2
        sheet[y:y + h, x:x + w] = img
    out.mkdir(parents=True, exist_ok=True)
    Image.fromarray(sheet).save(out / "pieces.png")
    (out / "pieces.json").write_text(json.dumps({"cell": CELL, "names": list(images)}) + "\n")
    return list(images)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, default=ASSETS / "icones")
    print(build(ap.parse_args().out))


if __name__ == "__main__":
    main()
