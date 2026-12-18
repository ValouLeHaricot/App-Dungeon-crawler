"""Décor réel de la page d'essai, aux deux densités (ruling R19) : nettoie `incoming/decor/*.png` dans
`assets/decor/` (« gros pixels », case de 36 × 18 px de jeu) et `assets/decor-fin/` (« pixels fins »,
case de 72 × 36), puis écrit dans chaque index le placement `place` de chaque pièce.

    cd tools && python3 decor_essai.py

Taille : les images ChatGPT remplissent chacune leur toile, leurs proportions entre elles ne
veulent donc rien dire, et leur grille d'art (4,5 à 8 px, souvent non détectable) est bien plus fine
que la densité visée. Le nettoyage se fait donc en mode `--cell` : un pixel de jeu couvre CELL pixels
source, calé pour que `sol_dalles_a` fasse exactement une case de large ; les murs, l'arche, le coin et
le mur en ruine (« one floor tile wide ») gardent cette échelle, qui les met bien sur une arête de
case ; `SCALES` ajuste les autres pièces. Murs à torche et torche murale portent des flammes cuites :
leurs centres vont dans `lights` (ruling R18).

Placement (`place`, ancre par rapport au centre de la case, pièce non mirrorée, pixels de jeu) : calculé
sur l'image nettoyée, voir `placement`.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from pixel.decor_clean import BACKGROUND, BACKGROUND_DISTANCE
from pixel.decor_clean import main as clean_main
from pixel.palette import srgb_to_oklab

ROOT = Path(__file__).resolve().parent.parent
INCOMING = ROOT / "incoming" / "decor"
FLOOR = "sol_dalles_a"
# densité : (dossier, largeur de case en pixels de jeu)
# « fin » d'abord : ses flammes (cœur jaune encore visible) donnent celles de « gros » (÷ 2), où la
# réduction fond parfois le cœur dans l'orange.
DENSITIES = {"fin": ("decor-fin", 72), "gros": ("decor", 36)}
# Facteurs par pièce (> 1 réduit) par rapport à l'échelle du sol.
SCALES = {"banniere_rouge": 1.5}
FLAMES = ("mur_arriere_droit", "mur_arriere_droit_b", "torche_murale")
# Pièces posées sur l'arête arrière droite de leur case (mirrorées : arrière gauche), face vers le bas
# à gauche ; le point le plus bas de leur base (bas droit de la face) tombe sur le coin droit de la
# case. Une base dessinée moins pentue que 2:1 (l'arche) passe alors devant l'arête sur toute la case :
# elle recouvre un peu le sol au lieu de laisser un coin vide entre le sol et le mur.
BACK_WALLS = ("mur_arriere_droit", "mur_arriere_droit_b", "mur_arriere_droit_c", "arche_grille", "torche_murale")
# Mur en ruine : même orientation, posé sur l'arête avant gauche (mirroré : avant droite), point le
# plus bas sur le coin bas de la case.
FRONT_WALLS = ("mur_avant_ruine",)
# Objets posés au milieu de la case : bas de l'image à cette fraction de la demi-hauteur de case
# sous le centre.
PROPS = {"coffre": 0.6, "tonneau": 0.45, "pilier": 0.45, "squelette_sol": 0.7, "banniere_rouge": 0.0}


def _source_width(path: Path) -> int:
    rgb = np.array(Image.open(path).convert("RGB"))
    art = np.sqrt(((srgb_to_oklab(rgb) - srgb_to_oklab(np.array(BACKGROUND))) ** 2).sum(-1)) >= BACKGROUND_DISTANCE
    cols = np.nonzero(art.any(axis=0))[0]
    return int(cols.max() - cols.min() + 1)


def _lowest(alpha: np.ndarray) -> tuple:
    """Coin de pixel bas gauche du pixel le plus bas de la pièce (le plus à gauche à égalité)."""
    rows = np.where(alpha.any(axis=0), alpha.shape[0] - 1 - np.argmax(alpha[::-1], axis=0), -1)
    col = int(np.argmax(rows))
    return col, int(rows[col] + 1)


def placement(name: str, entry: dict, alpha: np.ndarray, tile_w: int) -> list:
    """`place` [dx, dy] de l'ancre (anchor_x, anchor_y) par rapport au centre de la case."""
    half_w, half_h = tile_w // 2, tile_w // 4
    ax, ay = entry["anchor_x"], entry["anchor_y"]
    if name.startswith("sol_"):
        # Losange du dessus : son coin haut est le haut de l'image, son centre une demi-hauteur plus bas.
        return [ax - entry["width"] // 2, ay - half_h]
    if name in BACK_WALLS or name in FRONT_WALLS:
        bx, by = _lowest(alpha)
        target = (half_w, 0) if name in BACK_WALLS else (0, half_h)
        # Enfoncé d'un pixel « gros » : la base couvre le liseré sombre du bord du sol (sinon visible
        # comme une fente noire le long du mur en miroir).
        return [ax - bx + target[0], ay - by + target[1] + tile_w // 36]
    if name == "mur_arriere_coin":
        # Coin intérieur (bas de la colonne du milieu) sur le coin haut de la case.
        mid = entry["width"] // 2
        bottom = int(np.nonzero(alpha[:, mid])[0].max() + 1)
        return [ax - mid, ay - bottom - half_h]
    return [0, round(PROPS.get(name, 0.5) * half_h)]


def main() -> int:
    images = sorted(INCOMING.glob("*.png"))
    floor_src = _source_width(INCOMING / f"{FLOOR}.png")
    fine_lights = {}
    for label, (folder, tile_w) in DENSITIES.items():
        out = ROOT / "assets" / folder
        index_path = out / "index.json"
        if index_path.exists():
            index_path.unlink()                         # index refait de zéro : aucune entrée périmée
        cell = floor_src / tile_w
        argv = [str(p) for p in images] + ["--out", str(out), "--cell", f"{cell:.4f}"]
        argv += [a for name, f in SCALES.items() for a in ("--scale", f"{name}={f}")]
        if label == "fin":
            argv += [a for name in FLAMES for a in ("--flames", name)]
        print(f"— densité {label} : case {tile_w} px, cellule {cell:.3f} px source")
        if clean_main(argv) != 0:
            return 1
        index = json.loads(index_path.read_text())
        for name, entry in index.items():
            with Image.open(out / f"{name}.png") as im:
                alpha = np.array(im)[..., 3] > 0
            entry["place"] = placement(name, entry, alpha, tile_w)
            if label == "fin" and "lights" in entry:
                fine_lights[name] = entry["lights"]
            elif name in fine_lights:
                entry["lights"] = [[x // 2, y // 2] for x, y in fine_lights[name]]
        if index[FLOOR]["width"] != tile_w:
            print(f"attention : {FLOOR} fait {index[FLOOR]['width']} px de large au lieu de {tile_w}")
        index_path.write_text(json.dumps(index, indent=2, ensure_ascii=False) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
