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
from pixel import wall_stretch
from pixel.palette import srgb_to_oklab

ROOT = Path(__file__).resolve().parent.parent
INCOMING = ROOT / "incoming" / "decor"
OUT = ROOT / "assets" / "decor"
FLOOR = "sol_dalles_a"
# R35 : échelles découplées. Sol et objets : case de TILE_W × TILE_W/2 (la cellule source suit la
# largeur du sol). Murs : exactement une case de long, hauts de WALL_HEIGHT (≈ 2,2 × le héros de
# HERO_PX, du pied de la face au sommet du chaperon), allongés par répétition d'assises (wall_stretch).
TILE_W = 160
HERO_PX = 112
WALL_HEIGHT = round(2.2 * HERO_PX)
# Facteurs par pièce (> 1 réduit) par rapport à l'échelle du sol (objets seulement ; les murs sont mis
# à la longueur d'une case).
# Retour auteur 22/12 : coffre, tonneau et squelette trop gros → réduits de 30 %.
SCALES = {"banniere_rouge": 1.5, "coffre": 1.43, "tonneau": 1.43, "squelette_sol": 1.43}
FLAMES = ("mur_arriere_droit", "mur_arriere_droit_b", "torche_murale")
# Pièces posées sur l'arête arrière droite de leur case (mirrorées : arrière gauche), face vers le bas
# à gauche ; le bas droit de leur face tombe sur le coin droit de la case.
BACK_WALLS = ("mur_arriere_droit", "mur_arriere_droit_b", "mur_arriere_droit_c", "arche_grille", "torche_murale")
# Murs droits : une case de long, hauteur WALL_HEIGHT, bouts gauches coupés (raccord sans couture).
STRAIGHT_WALLS = ("mur_arriere_droit", "mur_arriere_droit_b", "mur_arriere_droit_c", "arche_grille")
# L'arche n'est pas allongée (la grille deviendrait une fente haute et étroite) : elle garde sa hauteur
# dessinée et elle est posée, sans son chaperon, au pied d'un mur nu de WALL_HEIGHT (le mur de
# référence sans sa bannière). La couture est prise sur le joint le plus sombre sous le chaperon, dans
# ARCH_CUT (fractions de la hauteur de face depuis le dessus).
ARCH = "arche_grille"
ARCH_CUT = (0.15, 0.24)
CORNER = "mur_arriere_coin"
# Part de la largeur du coin gardée autour de sa colonne centrale (voir `crop_corner`).
CORNER_KEEP = 0.3
WALL_REFERENCE = "mur_arriere_droit_c"
# Mur en ruine : même orientation, posé sur l'arête avant gauche (mirroré : avant droite), bas droit de
# la face sur le coin bas de la case. Une case de long ; reste bas (ne cache pas le héros).
FRONT_WALLS = ("mur_avant_ruine",)
# Objets posés au milieu de la case : bas de l'image à cette fraction de la demi-hauteur de case
# sous le centre.
PROPS = {"coffre": 0.6, "tonneau": 0.45, "pilier": 0.45, "squelette_sol": 0.7, "banniere_rouge": 0.0}
# Empreinte au sol des objets qui bloquent le passage : demi-côté (cases) du carré de grille couvert,
# tiré de la largeur de l'image (`footprint` dans l'index, lu par la collision de la page).
BLOCKING_PROPS = ("coffre", "tonneau", "pilier")
# Pente isométrique d'une base de mur (1 pour 2) ; une base dessinée autrement est redressée par
# décalage vertical des colonnes (pixels entiers).
ISO_SLOPE = 0.5
# Partie de la face (fractions de sa longueur) où se mesurent ligne de base et hauteur : loin des chants.
FACE_SPAN = (0.2, 0.8)
# Longueur de face gardée en plus d'une case à la mise à l'échelle, coupée ensuite côté gauche : le bout
# gauche dessiné (chaperon en débord, pilastre) ferait une couture à chaque raccord.
START_CUT = 1 / 6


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
    end = face["end"]
    shift = [round((face["slope"] - ISO_SLOPE) * (end - x)) if x < end else 0 for x in range(rgba.shape[1])]
    if not any(shift):
        return False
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
    ne font plus de marche au raccord (R30). `width`, `height` et l'ancre (bas de la colonne du milieu) sont mis à jour."""
    with Image.open(path) as im:
        rgba = np.array(im.convert("RGBA"))
    mid, half = rgba.shape[1] // 2, round(rgba.shape[1] * CORNER_KEEP / 2)
    x0, x1 = mid - half, mid + half
    out = rgba[:, x0:x1]
    rows = np.nonzero(out[..., 3].any(axis=1))[0]
    out = out[rows.min():rows.max() + 1]
    Image.fromarray(out).save(path)
    # Ancre : bas de la colonne du milieu (le coin intérieur), dans l'image gardée.
    entry["anchor_x"] = out.shape[1] // 2
    entry["anchor_y"] = int(np.nonzero(out[:, out.shape[1] // 2, 3])[0].max() + 1)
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


def wall_shift(alpha: np.ndarray) -> np.ndarray:
    """Décalage par colonne qui rend horizontales les assises d'un mur d'arête arrière droite (base à
    pente ISO_SLOPE descendant vers la droite jusqu'au bas droit de la face, chant au-delà)."""
    end = wall_face(alpha)["end"]
    x = np.arange(alpha.shape[1])
    return np.where(x < end, (end - x) // 2, 0)


def corner_shift(alpha: np.ndarray) -> np.ndarray:
    """Idem pour le coin : ses deux ailes descendent de part et d'autre de la colonne du milieu."""
    x = np.arange(alpha.shape[1])
    return -(np.abs(x - alpha.shape[1] // 2) // 2)


def _stretch_file(path: Path, entry: dict, shift: np.ndarray, target: float, cols: tuple) -> dict:
    with Image.open(path) as im:
        rgba = np.array(im.convert("RGBA"))
    lights = entry.get("lights", [])
    out, moved, info = wall_stretch.stretch(rgba, shift, target, cols, flames=lights,
                                            points=[[entry["anchor_x"], entry["anchor_y"]]])
    Image.fromarray(out).save(path)
    if lights:
        entry["lights"] = [[int(x), int(y)] for x, y in moved[:len(lights)]]
    entry["anchor_y"] = int(moved[-1][1])
    entry["width"], entry["height"] = out.shape[1], out.shape[0]
    return info


def stretch_wall(path: Path, entry: dict, target: float) -> dict:
    """Mur droit (ou arche) allongé jusqu'à `target` px de face (R35)."""
    alpha = _alpha(path)
    face = wall_face(alpha)
    start = int(np.argmax(alpha.any(axis=0)))
    cols = (round(start + (face["end"] - start) * 0.1), face["end"] - 1)
    return _stretch_file(path, entry, wall_shift(alpha), target, cols)


def face_height(alpha: np.ndarray, shift: np.ndarray, cols: tuple) -> float:
    """Hauteur médiane (pied → sommet) de la face redressée sur les colonnes `cols`."""
    face, _ = wall_stretch.unshear(alpha[..., None].astype(np.uint8), shift)
    a = face[..., 0] > 0
    xs = [x for x in range(*cols) if a[:, x].any()]
    return float(np.median([a.shape[0] - np.argmax(a[::-1, x]) - np.argmax(a[:, x]) for x in xs]))


def arch_on_wall(arch: np.ndarray, wall: np.ndarray) -> np.ndarray:
    """Arche (sans son chaperon ni son chant) collée sur un mur nu, les deux redressés à 2:1 et alignés
    par le bas droit de leur face, sans sortir de la silhouette du mur (sa base reste exactement sur la
    ligne des autres tronçons). Renvoie l'image du mur, arche comprise."""
    fa, fw = wall_face(arch[..., 3] > 0), wall_face(wall[..., 3] > 0)
    dx = fw["end"] - fa["end"]
    dy = round(fw["intercept"] + fw["slope"] * fw["end"]) - round(fa["intercept"] + fa["slope"] * fa["end"])
    shift = wall_shift(arch[..., 3] > 0)
    face, lift = wall_stretch.unshear(arch, shift)
    alpha = face[..., 3] > 0
    start = int(np.argmax(alpha.any(axis=0)))
    cols = [x for x in range(start + (fa["end"] - start) // 10, fa["end"]) if alpha[:, x].any()]
    top = float(np.median([np.argmax(alpha[:, x]) for x in cols]))
    rows = range(round(top + ARCH_CUT[0] * fa["height"]), round(top + ARCH_CUT[1] * fa["height"]) + 1)
    lum = face[..., :3].astype(float).sum(-1)
    cut = min(rows, key=lambda r: lum[r, cols][alpha[r, cols]].mean() if alpha[r, cols].any() else 1e9)
    out = wall.copy()
    for x in range(min(arch.shape[1], fa["end"] + 1)):
        for y in range(arch.shape[0]):
            if arch[y, x, 3] and y + shift[x] + lift >= cut:
                X, Y = x + dx, y + dy
                if 0 <= X < out.shape[1] and 0 <= Y < out.shape[0] and wall[Y, X, 3]:
                    out[Y, X] = arch[y, x]   # dans la silhouette du mur : base et chant restent les siens
    return out


def crop_start(path: Path, entry: dict, tile_w: int, end: int | None = None) -> None:
    """Ne garde que la dernière demi-largeur de case de la face (et le chant à droite) : les tronçons
    posés bout à bout se touchent exactement, sans montrer le bout gauche dessiné de chacun."""
    with Image.open(path) as im:
        rgba = np.array(im.convert("RGBA"))
    # `end` : bas droit de la face s'il est connu (arche : celui du mur nu sous elle).
    x0 = max(0, (wall_face(rgba[..., 3] > 0)["end"] if end is None else end) - tile_w // 2)
    out = rgba[:, x0:]
    rows = np.nonzero(out[..., 3].any(axis=1))[0]
    out = out[rows.min():rows.max() + 1]
    Image.fromarray(out).save(path)
    entry["anchor_x"] -= x0
    entry["anchor_y"] -= int(rows.min())
    if "lights" in entry:
        entry["lights"] = [[x - x0, y - int(rows.min())] for x, y in entry["lights"] if x >= x0]
    entry["width"], entry["height"] = out.shape[1], out.shape[0]


def wall_scales(folder: Path, tile_w: int) -> dict:
    """Facteurs (> 1 réduit) : chaque mur droit, l'arche et la ruine font une case de long (face de
    tile_w/2 px de large, plus START_CUT pour les murs droits, coupé ensuite) ; le coin garde la
    hauteur d'aile du mur de référence."""
    scales, heights = {}, {}
    for name in (*STRAIGHT_WALLS, *FRONT_WALLS):
        path = folder / f"{name}.png"
        if path.exists():
            alpha = _alpha(path)
            face = wall_face(alpha)
            length = face["end"] - int(np.argmax(alpha.any(axis=0)))
            wanted = tile_w / 2 * (1 + START_CUT if name in STRAIGHT_WALLS else 1)
            scales[name] = length / wanted
            heights[name] = face["height"]
    reference = WALL_REFERENCE if WALL_REFERENCE in heights else next((n for n in STRAIGHT_WALLS if n in heights), None)
    if (folder / f"{CORNER}.png").exists() and reference:
        wing = corner_wing(_alpha(folder / f"{CORNER}.png"))["height"]
        scales[CORNER] = scales[reference] * wing / heights[reference]
    return scales


def footprint(width: int, tile_w: int) -> float:
    """Demi-côté (cases) du carré de grille dont le losange a la largeur de l'image."""
    return round(min(0.5, max(0.15, width / (2 * tile_w))), 3)


def build(incoming: Path, out: Path, tile_w: int = TILE_W, flames=FLAMES, wall_height: float = WALL_HEIGHT) -> dict:
    """Nettoie `incoming/*.png` dans `out` (case de `tile_w` px), murs à la longueur d'une case et à
    `wall_height` px de haut, `place` calculé ; renvoie l'index écrit."""
    images = sorted(Path(incoming).glob("*.png"))
    cell = _source_width(Path(incoming) / f"{FLOOR}.png") / tile_w
    print(f"— case {tile_w} px, cellule {cell:.3f} px source, murs de {wall_height} px")
    with tempfile.TemporaryDirectory(prefix="decor_mesure_") as tmp:
        _clean(images, Path(tmp), cell, SCALES)
        walls = wall_scales(Path(tmp), tile_w)
    for name, f in walls.items():
        print(f"{name} : facteur {f:.3f} (une case de long)")
    scales = {**SCALES, **walls}
    index = _clean(images, Path(out), cell, scales, [n for n in flames if (Path(incoming) / f"{n}.png").exists()])
    for name in STRAIGHT_WALLS:
        if name in index:
            shear_to_iso(Path(out) / f"{name}.png", index[name])
    reference = WALL_REFERENCE if WALL_REFERENCE in index else next((n for n in STRAIGHT_WALLS if n in index), None)
    insert = wall_height - wall_face(_alpha(Path(out) / f"{reference}.png"))["height"] if reference else 0
    plain = None
    if ARCH in index and reference:
        # Mur nu de la hauteur visée : le mur de référence allongé sans sa bannière.
        ref_path = Path(out) / f"{reference}.png"
        with Image.open(ref_path) as im:
            ref = np.array(im.convert("RGBA"))
        alpha = ref[..., 3] > 0
        face = wall_face(alpha)
        start = int(np.argmax(alpha.any(axis=0)))
        plain, moved, _ = wall_stretch.stretch(
            ref, wall_shift(alpha), wall_height, (round(start + (face["end"] - start) * 0.1), face["end"] - 1),
            points=[[index[reference]["anchor_x"], index[reference]["anchor_y"]]], decorations=False)
        with Image.open(Path(out) / f"{ARCH}.png") as im:
            arch = np.array(im.convert("RGBA"))
        Image.fromarray(arch_on_wall(arch, plain)).save(Path(out) / f"{ARCH}.png")
        index[ARCH].update(width=plain.shape[1], height=plain.shape[0], anchor_x=index[reference]["anchor_x"],
                           anchor_y=int(moved[0][1]))
        print(f"{ARCH} : arche gardée à sa hauteur, posée au pied d'un mur nu de {wall_height} px")
    for name in STRAIGHT_WALLS:
        if name == ARCH and plain is not None:
            crop_start(Path(out) / f"{name}.png", index[name], tile_w, wall_face(plain[..., 3] > 0)["end"])
            continue
        if name in index:
            info = stretch_wall(Path(out) / f"{name}.png", index[name], wall_height)
            print(f"{name} : face allongée de {info['inserted']:.0f} px (bande {info.get('band')}, "
                  f"{len(info.get('boxes', []))} décoration(s) détachée(s))")
            crop_start(Path(out) / f"{name}.png", index[name], tile_w)
    if CORNER in index:
        path = Path(out) / f"{CORNER}.png"
        crop_corner(path, index[CORNER])
        alpha = _alpha(path)
        shift = corner_shift(alpha)
        cols = (0, alpha.shape[1])
        # Même nombre de rangées que les murs : le pilier d'angle garde son surplomb dessiné.
        _stretch_file(path, index[CORNER], shift, face_height(alpha, shift, cols) + insert, cols)
    for name, entry in index.items():
        entry["place"] = placement(name, entry, _alpha(Path(out) / f"{name}.png"), tile_w)
        if name in BLOCKING_PROPS:
            entry["footprint"] = footprint(entry["width"], tile_w)
    if index[FLOOR]["width"] != tile_w:
        print(f"attention : {FLOOR} fait {index[FLOOR]['width']} px de large au lieu de {tile_w}")
    (Path(out) / "index.json").write_text(json.dumps(index, indent=2, ensure_ascii=False) + "\n")
    return index


def main() -> int:
    build(INCOMING, OUT)
    return 0


if __name__ == "__main__":
    sys.exit(main())
