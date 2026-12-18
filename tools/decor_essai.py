"""Décor réel de la page d'essai : nettoie `incoming/decor/*.png` dans `assets/decor/` (pixels fins,
ruling R26 ; case de TILE_W × TILE_W/2 px de jeu, décor ×3 par rapport au héros : ×2 en R27 puis ×1,5
en R33), puis
écrit dans l'index le placement `place` de chaque pièce.

    cd tools && python3 decor_essai.py

Taille : les images ChatGPT remplissent chacune leur toile, leurs proportions entre elles ne
veulent donc rien dire, et leur grille d'art (4,5 à 8 px, souvent non détectable) est bien plus fine
que la densité visée. Le nettoyage se fait donc en mode `--cell` : un pixel de jeu couvre CELL pixels
source, calé pour que `sol_dalles_a` fasse exactement une case de large ; `SCALES` ajuste les autres
pièces. Murs à torche et torche murale portent des flammes cuites : leurs centres vont dans `lights`
(ruling R18).

Murs (ruling R30, « les murs ne sont pas alignés ») : chaque image de mur est un tronçon autonome, de
hauteur propre (de 43 à 50 px de jeu pour une case de 72) ; posés bout à bout, leurs dessus faisaient
des marches. Un premier nettoyage mesure la hauteur de face de chaque mur droit (et d'une aile du
coin) ; le second les met tous à la hauteur du mur par défaut (`WALL_REFERENCE`), puis chaque mur est
posé par la ligne de base de sa face (droite ajustée sur le bas de la face), et non par son pixel le
plus bas (qui est le bas de son chant, d'épaisseur variable). Du coin, seule la colonne centrale est
gardée : la page pose des murs droits sur les deux arêtes de sa case, le coin couvre leur raccord. Des murs régénérés plus hauts passent
sans changement de code : la hauteur de référence est mesurée, pas fixée.

Placement (`place`, ancre par rapport au centre de la case, pièce non mirrorée, pixels de jeu) : voir
`placement`.
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from pixel.decor_clean import BACKGROUND, BACKGROUND_DISTANCE
from pixel.decor_clean import main as clean_main
from pixel.palette import srgb_to_oklab

ROOT = Path(__file__).resolve().parent.parent
INCOMING = ROOT / "incoming" / "decor"
OUT = ROOT / "assets" / "decor"
FLOOR = "sol_dalles_a"
TILE_W = 216   # R33 : 144 × 1,5 (la cellule source suit : CELL ÷ 1,5)
# Facteurs par pièce (> 1 réduit) par rapport à l'échelle du sol (avant mise à hauteur des murs).
SCALES = {"banniere_rouge": 1.5}
FLAMES = ("mur_arriere_droit", "mur_arriere_droit_b", "torche_murale")
# Pièces posées sur l'arête arrière droite de leur case (mirrorées : arrière gauche), face vers le bas
# à gauche ; le bas droit de leur face tombe sur le coin droit de la case.
BACK_WALLS = ("mur_arriere_droit", "mur_arriere_droit_b", "mur_arriere_droit_c", "arche_grille", "torche_murale")
# Murs droits et coin mis à la même hauteur de face (la torche murale n'est pas un mur).
STRAIGHT_WALLS = ("mur_arriere_droit", "mur_arriere_droit_b", "mur_arriere_droit_c", "arche_grille")
CORNER = "mur_arriere_coin"
# Part de la largeur du coin gardée autour de sa colonne centrale (voir `crop_corner`).
CORNER_KEEP = 0.3
WALL_REFERENCE = "mur_arriere_droit_c"
# Mur en ruine : même orientation, posé sur l'arête avant gauche (mirroré : avant droite), bas droit de
# la face sur le coin bas de la case. Dessus déchiqueté : pas de mise à hauteur.
FRONT_WALLS = ("mur_avant_ruine",)
# Objets posés au milieu de la case : bas de l'image à cette fraction de la demi-hauteur de case
# sous le centre.
PROPS = {"coffre": 0.6, "tonneau": 0.45, "pilier": 0.45, "squelette_sol": 0.7, "banniere_rouge": 0.0}
# Pente isométrique d'une base de mur (1 pour 2) ; une base dessinée plus ou moins pentue (l'arche :
# 0,33) est redressée par décalage vertical des colonnes, au-delà de cette tolérance.
ISO_SLOPE, SLOPE_TOLERANCE = 0.5, 0.04
# Partie de la face (fractions de sa longueur) où se mesurent ligne de base et hauteur : loin des chants.
FACE_SPAN = (0.2, 0.8)


def _source_width(path: Path) -> int:
    rgb = np.array(Image.open(path).convert("RGB"))
    art = np.sqrt(((srgb_to_oklab(rgb) - srgb_to_oklab(np.array(BACKGROUND))) ** 2).sum(-1)) >= BACKGROUND_DISTANCE
    cols = np.nonzero(art.any(axis=0))[0]
    return int(cols.max() - cols.min() + 1)


def _profiles(alpha: np.ndarray) -> tuple:
    """(bas, haut) par colonne : coin de pixel sous le pixel le plus bas, ligne du pixel le plus haut ;
    -1 pour une colonne vide."""
    filled = alpha.any(axis=0)
    bottom = np.where(filled, alpha.shape[0] - np.argmax(alpha[::-1], axis=0), -1)
    top = np.where(filled, np.argmax(alpha, axis=0), -1)
    return bottom, top


def wall_face(alpha: np.ndarray) -> dict:
    """Face d'un mur d'arête arrière droite (base qui descend vers la droite) : `end` colonne du bas
    droit de la face (pixel le plus bas, le plus à gauche à égalité), `slope`/`intercept` de la droite
    ajustée sur le bas de la face (y = intercept + slope · x, coins de pixel), `height` hauteur médiane
    de la face (bas − haut) sur FACE_SPAN."""
    bottom, top = _profiles(alpha)
    end = int(np.argmax(bottom))
    start = int(np.argmax(bottom >= 0))
    x0, x1 = (round(start + (end - start) * f) for f in FACE_SPAN)
    xs = np.arange(x0, max(x1, x0 + 2))
    xs = xs[bottom[xs] >= 0]
    slope, intercept = np.polyfit(xs, bottom[xs], 1)
    return {"end": end, "slope": float(slope), "intercept": float(intercept),
            "height": float(np.median(bottom[xs] - top[xs]))}


def corner_wing(alpha: np.ndarray) -> dict:
    """Face de l'aile droite du coin (moitié droite de l'image), comme `wall_face`."""
    return wall_face(alpha[:, alpha.shape[1] // 2:])


def shear_to_iso(path: Path, entry: dict) -> bool:
    """Redresse la face d'un mur d'arête arrière droite à la pente ISO_SLOPE : chaque colonne à gauche
    du bas droit de la face est décalée verticalement (pixels entiers, l'art n'est pas rééchantillonné),
    le bas droit reste en place ; l'image est agrandie au besoin et `height`/`anchor_y` mis à jour.
    Renvoie True si l'image a changé."""
    with Image.open(path) as im:
        rgba = np.array(im.convert("RGBA"))
    face = wall_face(rgba[..., 3] > 0)
    if abs(face["slope"] - ISO_SLOPE) <= SLOPE_TOLERANCE:
        return False
    end = face["end"]
    shift = [round((face["slope"] - ISO_SLOPE) * (end - x)) if x < end else 0 for x in range(rgba.shape[1])]
    up, down = max(0, -min(shift)), max(0, max(shift))
    out = np.zeros((rgba.shape[0] + up + down, rgba.shape[1], 4), dtype=np.uint8)
    for x, dy in enumerate(shift):
        out[up + dy:up + dy + rgba.shape[0], x] = rgba[:, x]
    rows = np.nonzero(out[..., 3].any(axis=1))[0]
    out = out[rows.min():rows.max() + 1]
    Image.fromarray(out).save(path)
    entry["anchor_y"] += up - int(rows.min())
    entry["height"] = out.shape[0]
    if "lights" in entry:
        entry["lights"] = [[x, y + up + shift[x] - int(rows.min())] for x, y in entry["lights"]]
    print(f"{path.stem} : base redressée de la pente {face['slope']:.2f} à {ISO_SLOPE}")
    return True


def crop_corner(path: Path, entry: dict) -> None:
    """Ne garde du coin que sa colonne centrale (CORNER_KEEP de sa largeur) : les murs droits posés
    sur les deux arêtes de la case du coin font les ailes, et les pilastres plus hauts du bout des ailes
    ne font plus de marche au raccord (R30). `width` et `anchor_x` sont mis à jour."""
    with Image.open(path) as im:
        rgba = np.array(im.convert("RGBA"))
    mid, half = rgba.shape[1] // 2, round(rgba.shape[1] * CORNER_KEEP / 2)
    x0, x1 = mid - half, mid + half
    out = rgba[:, x0:x1]
    rows = np.nonzero(out[..., 3].any(axis=1))[0]
    out = out[rows.min():rows.max() + 1]
    Image.fromarray(out).save(path)
    entry["anchor_x"] -= x0
    entry["anchor_y"] -= int(rows.min())
    entry["width"], entry["height"] = out.shape[1], out.shape[0]


def placement(name: str, entry: dict, alpha: np.ndarray, tile_w: int) -> list:
    """`place` [dx, dy] de l'ancre (anchor_x, anchor_y) par rapport au centre de la case."""
    half_w, half_h = tile_w // 2, tile_w // 4
    ax, ay = entry["anchor_x"], entry["anchor_y"]
    if name.startswith("sol_"):
        # Losange du dessus : son coin haut est le haut de l'image, son centre une demi-hauteur plus bas.
        return [ax - entry["width"] // 2, ay - half_h]
    if name in BACK_WALLS or name in FRONT_WALLS:
        face = wall_face(alpha)
        base = round(face["intercept"] + face["slope"] * face["end"])
        target = (half_w, 0) if name in BACK_WALLS else (0, half_h)
        # Enfoncé de tile_w/36 px : la base couvre le liseré sombre du bord du sol (sinon visible comme
        # une fente noire le long du mur en miroir).
        return [ax - face["end"] + target[0], ay - base + target[1] + tile_w // 36]
    if name == CORNER:
        # Coin intérieur (bas de la colonne du milieu) sur le coin haut de la case.
        mid = entry["width"] // 2
        bottom = int(np.nonzero(alpha[:, mid])[0].max() + 1)
        return [ax - mid, ay - bottom - half_h + tile_w // 36]
    return [0, round(PROPS.get(name, 0.5) * half_h)]


def _clean(images, out: Path, cell: float, scales: dict, flames=()) -> dict:
    index_path = out / "index.json"
    if index_path.exists():
        index_path.unlink()                         # index refait de zéro : aucune entrée périmée
    argv = [str(p) for p in images] + ["--out", str(out), "--cell", f"{cell:.4f}"]
    argv += [a for name, f in scales.items() for a in ("--scale", f"{name}={f:.4f}")]
    argv += [a for name in flames for a in ("--flames", name)]
    if clean_main(argv) != 0:
        raise SystemExit(1)
    return json.loads(index_path.read_text())


def _alpha(path: Path) -> np.ndarray:
    with Image.open(path) as im:
        return np.array(im)[..., 3] > 0


def wall_scales(folder: Path, names) -> dict:
    """Facteurs (> 1 réduit) qui mettent chaque mur droit et le coin à la hauteur de face de
    WALL_REFERENCE (ou du premier mur présent)."""
    heights = {}
    for name in names:
        path = folder / f"{name}.png"
        if path.exists():
            alpha = _alpha(path)
            heights[name] = (corner_wing(alpha) if name == CORNER else wall_face(alpha))["height"]
    if not heights:
        return {}
    reference = heights.get(WALL_REFERENCE, next(iter(heights.values())))
    return {name: h / reference for name, h in heights.items()}


def build(incoming: Path, out: Path, tile_w: int = TILE_W, flames=FLAMES) -> dict:
    """Nettoie `incoming/*.png` dans `out` (case de `tile_w` px), murs mis à hauteur, `place` calculé ;
    renvoie l'index écrit."""
    images = sorted(Path(incoming).glob("*.png"))
    cell = _source_width(Path(incoming) / f"{FLOOR}.png") / tile_w
    print(f"— case {tile_w} px, cellule {cell:.3f} px source")
    with tempfile.TemporaryDirectory(prefix="decor_mesure_") as tmp:
        _clean(images, Path(tmp), cell, SCALES)
        walls = wall_scales(Path(tmp), (*STRAIGHT_WALLS, CORNER))
    for name, f in walls.items():
        print(f"{name} : hauteur de face ramenée à celle de {WALL_REFERENCE} (facteur {f:.3f})")
    scales = {**SCALES, **{n: SCALES.get(n, 1.0) * f for n, f in walls.items()}}
    index = _clean(images, Path(out), cell, scales, [n for n in flames if (Path(incoming) / f"{n}.png").exists()])
    for name in STRAIGHT_WALLS:
        if name in index:
            shear_to_iso(Path(out) / f"{name}.png", index[name])
    if CORNER in index:
        crop_corner(Path(out) / f"{CORNER}.png", index[CORNER])
    for name, entry in index.items():
        entry["place"] = placement(name, entry, _alpha(Path(out) / f"{name}.png"), tile_w)
    if index[FLOOR]["width"] != tile_w:
        print(f"attention : {FLOOR} fait {index[FLOOR]['width']} px de large au lieu de {tile_w}")
    (Path(out) / "index.json").write_text(json.dumps(index, indent=2, ensure_ascii=False) + "\n")
    return index


def main() -> int:
    build(INCOMING, OUT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
