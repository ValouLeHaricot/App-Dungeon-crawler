"""Assemblage des images rendues d'un calque en un atlas serré (couleur + profondeur), ruling R32.

Chaque image d'animation est recadrée à ses pixels opaques ; le rectangle obtenu (largeur w, hauteur h)
est rangé dans l'atlas deux fois côte à côte : la couleur (RGBA) en (x, y), la profondeur en (x + w, y)
(R=G=B=profondeur 1..255, A=255 là où la couleur est opaque, 0 ailleurs). Le JSON garde la cellule et
l'ancre communes à tous les calques et donne, par animation et par direction, la liste des rectangles
[x, y, w, h, ox, oy] : (ox, oy) est la place du rectangle dans la cellule (coin haut-gauche). Une
image vide a w = h = 0. `dirs` (par animation) liste les directions rendues (toutes par défaut) ; la
liste de rectangles d'une direction non rendue est vide (`rects` garde une entrée par direction,
indice = k). `glow` (si le rendu en a) : par direction et image, les points émissifs visibles
[[x, y], …] en pixels de la cellule (yeux luisants : la page les garde émissifs, voir essai/main.js).
Calque du corps seulement, si le rendu en a : `vue` {elevation, k} (prise de vue réelle de la direction
rendue) et `coups` {geste: {clip, w, r, h, e}} (instants des coups, voir factory/coups.py).

Budget (R32) : aucun côté d'atlas ne dépasse MAX_ATLAS_SIDE (4096, taille de texture garantie sur les
téléphones) ; une planche en grille de cellules faisait 8888 × 6112 (≈ 207 Mo de mémoire GPU).

Planche seule (monstre d'exploration, un calque) : la profondeur ne sert qu'à composer des calques ;
`drop_depth` la retire (`"depth": false` dans le JSON, rectangles de couleur seuls) et l'atlas pèse
moitié moins sur le GPU.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

MAX_ATLAS_SIDE = 4096
_WIDTH_STEP = 16


def _crop(color: np.ndarray, depth: np.ndarray):
    """(couleur, profondeur, ox, oy) recadrés aux pixels opaques ; None pour une image vide."""
    opaque = color[..., 3] > 0
    if not opaque.any():
        return None
    rows, cols = np.flatnonzero(opaque.any(axis=1)), np.flatnonzero(opaque.any(axis=0))
    y0, y1, x0, x1 = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    return color[y0:y1, x0:x1], depth[y0:y1, x0:x1], int(x0), int(y0)


def _shelves(sizes: list, width: int) -> tuple:
    """Rangement en étagères (tailles triées par hauteur décroissante) : positions, hauteur totale."""
    pos, x, y, shelf = [None] * len(sizes), 0, 0, 0
    for i in sorted(range(len(sizes)), key=lambda i: (-sizes[i][1], -sizes[i][0])):
        w, h = sizes[i]
        if x + w > width:
            x, y, shelf = 0, y + shelf, 0
        pos[i] = (x, y)
        x, shelf = x + w, max(shelf, h)
    return pos, y + shelf


def layout(sizes: list, max_side: int = MAX_ATLAS_SIDE) -> tuple:
    """Positions [(x, y)] des rectangles `sizes` [(w, h)] et taille (W, H) de l'atlas le plus petit en
    surface parmi les largeurs essayées ; ValueError si aucun ne tient dans max_side × max_side."""
    if not sizes:
        return [], (1, 1)
    widest = max(w for w, _ in sizes)
    best = None
    start = max(widest, int(math.sqrt(sum(w * h for w, h in sizes))) // 2)
    for width in range(start, max_side + 1, _WIDTH_STEP):
        pos, height = _shelves(sizes, width)
        used = max(x + sizes[i][0] for i, (x, _) in enumerate(pos))
        if height <= max_side and (best is None or used * height < best[1][0] * best[1][1]):
            best = (pos, (used, height))
    if best is None:
        raise ValueError(f"atlas impossible en {max_side} × {max_side} px "
                         f"({sum(w * h for w, h in sizes) / 1e6:.1f} Mpx à ranger)")
    return best


def build_atlas(frames: dict, max_side: int = MAX_ATLAS_SIDE) -> tuple:
    """`frames[anim][k][i]` = (couleur RGBA, profondeur L), images de la taille de la cellule.

    Renvoie (atlas RGBA, rects) avec `rects[anim][k][i]` = [x, y, w, h, ox, oy]."""
    crops, sizes, keys = [], [], []
    for anim, dirs in frames.items():
        for k, images in enumerate(dirs):
            for i, (color, depth) in enumerate(images):
                c = _crop(color, depth)
                if c is not None:
                    crops.append(c)
                    sizes.append((2 * c[0].shape[1], c[0].shape[0]))
                    keys.append((anim, k, i))
    pos, (aw, ah) = layout(sizes, max_side)
    atlas = np.zeros((ah, aw, 4), dtype=np.uint8)
    rects = {a: [[[0, 0, 0, 0, 0, 0] for _ in images] for images in dirs] for a, dirs in frames.items()}
    for (anim, k, i), (color, depth, ox, oy), (x, y) in zip(keys, crops, pos):
        h, w = depth.shape
        atlas[y:y + h, x:x + w] = color
        atlas[y:y + h, x + w:x + 2 * w, :3] = depth[..., None]
        atlas[y:y + h, x + w:x + 2 * w, 3] = np.where(color[..., 3] > 0, 255, 0)
        rects[anim][k][i] = [x, y, w, h, ox, oy]
    return atlas, rects


def _write_json(sheet: dict, out_json: Path) -> None:
    out_json.write_text(json.dumps(sheet, separators=(",", ":"), ensure_ascii=False) + "\n")


def _write(atlas: np.ndarray, rects: dict, meta: dict, out_png: Path, out_json: Path, extra=()) -> None:
    out_png, out_json = Path(out_png), Path(out_json)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(atlas).save(out_png, optimize=True)
    dirs = meta.get("dirs", list(range(meta["directions"])))
    anims = {name: {"fps": meta["fps"], "frames": info["frames"], "loop": info["loop"], "dirs": dirs,
                    "rects": rects[name], **({"glow": info["glow"]} if "glow" in info else {})}
             for name, info in meta["anims"].items()}
    _write_json(
        {"cell": list(meta["cell"]), "anchor": list(meta["anchor"]), "directions": meta["directions"],
         "atlas": [atlas.shape[1], atlas.shape[0]], **{k: meta[k] for k in extra if k in meta}, "anims": anims},
        out_json)


def pack(layer_dir: Path, out_png: Path, out_json: Path, meta_path: Path | None = None) -> None:
    """Atlas + JSON d'un calque rendu dans `layer_dir` (`<anim>/<k>_<i>.png` et `.depth.png`).

    `meta_path` : `rendu.json` du rendu (par défaut `layer_dir/../rendu.json`).
    """
    layer_dir = Path(layer_dir)
    meta_path = Path(meta_path) if meta_path else layer_dir.parent / "rendu.json"
    meta = json.loads(meta_path.read_text())
    cw, ch = meta["cell"]
    rendered = set(meta.get("dirs", range(meta["directions"])))
    frames = {}
    for name, info in meta["anims"].items():
        frames[name] = []
        for k in range(meta["directions"]):
            images = []
            for i in range(info["frames"] if k in rendered else 0):
                stem = layer_dir / name / f"{k}_{i}"
                with Image.open(stem.with_suffix(".png")) as im:
                    color = np.array(im.convert("RGBA"))
                with Image.open(stem.with_suffix(".depth.png")) as im:
                    depth = np.array(im.convert("L"))
                if color.shape[:2] != (ch, cw) or depth.shape != (ch, cw):
                    raise ValueError(f"{stem} : taille d'image différente de la cellule {cw}×{ch}")
                images.append((color, depth))
            frames[name].append(images)
    try:
        atlas, rects = build_atlas(frames)
    except ValueError as e:
        raise ValueError(f"calque « {layer_dir.name} » : {e}") from None
    _write(atlas, rects, meta, out_png, out_json, ("vue", "coups") if layer_dir.name == "corps" else ())


def pack_all(render_dir: Path, out_dir: Path) -> list:
    """Atlas + JSON de chaque calque de `render_dir/rendu.json` dans `out_dir`; renvoie les calques."""
    render_dir, out_dir = Path(render_dir), Path(out_dir)
    layers = json.loads((render_dir / "rendu.json").read_text())["layers"]
    for layer in layers:
        pack(render_dir / layer, out_dir / f"{layer}.png", out_dir / f"{layer}.json", render_dir / "rendu.json")
    return layers


def _reframe(sheet: dict, cell: list, anchor: list) -> dict:
    """JSON d'un calque ramené à une autre cellule commune : l'ancre tombe toujours sur un pixel entier
    (render.py, `_place_camera`), donc seules les places dans la cellule changent, pas la planche."""
    dx, dy = anchor[0] - sheet["anchor"][0], anchor[1] - sheet["anchor"][1]
    for info in sheet["anims"].values():
        for rect in (r for rects in info["rects"] for r in rects if r[2] and r[3]):
            rect[4], rect[5] = rect[4] + dx, rect[5] + dy
            if min(rect[4:]) < 0 or rect[4] + rect[2] > cell[0] or rect[5] + rect[3] > cell[1]:
                raise ValueError(f"image hors de la nouvelle cellule {cell} : rendu complet nécessaire")
        for points in info.get("glow", []):
            for image in points:
                image[:] = [[x + dx, y + dy] for x, y in image]
    return {**sheet, "cell": list(cell), "anchor": list(anchor)}


def pack_into(render_dir: Path, out_dir: Path) -> list:
    """Range un rendu partiel (`--only`) dans un dossier d'atlas complet : les calques rendus sont
    remplacés, les autres recadrés (`_reframe`). Rien n'est écrit si les animations diffèrent."""
    render_dir, out_dir = Path(render_dir), Path(out_dir)
    meta = json.loads((render_dir / "rendu.json").read_text())
    layers = json.loads((out_dir / "index.json").read_text())["calques"]
    absent = set(meta["layers"]) - set(layers)
    if absent:
        raise ValueError(f"--only : {', '.join(sorted(absent))} absent de {out_dir / 'index.json'}")
    wanted = {a: (meta["fps"], v["frames"], v["loop"], meta["dirs"]) for a, v in meta["anims"].items()}
    others = {}
    for layer in layers:
        sheet = json.loads((out_dir / f"{layer}.json").read_text())
        if {a: (v["fps"], v["frames"], v["loop"], v["dirs"]) for a, v in sheet["anims"].items()} != wanted:
            raise ValueError(f"--only : animations différentes de celles de « {layer} » : rendu complet nécessaire")
        if layer not in meta["layers"]:
            others[layer] = _reframe(sheet, meta["cell"], meta["anchor"])
    rendered = pack_all(render_dir, out_dir)
    for layer, sheet in others.items():
        _write_json(sheet, out_dir / f"{layer}.json")
    return rendered


def repack_grid_sheet(sheet_png: Path, sheet_json: Path, out_png: Path, out_json: Path) -> None:
    """Convertit une planche de l'ancien format (grille de cellules, moitié gauche couleur, moitié droite
    profondeur, `row0` par animation) en atlas serré, sans nouveau rendu (les rendus bruts ne sont pas
    gardés par la fabrique)."""
    Image.MAX_IMAGE_PIXELS = None
    old = json.loads(Path(sheet_json).read_text())
    with Image.open(sheet_png) as im:
        sheet = np.array(im.convert("RGBA"))
    cw, ch = old["cell"]
    cols = max(a["frames"] for a in old["anims"].values())
    frames = {}
    for name, a in old["anims"].items():
        frames[name] = []
        for k in range(old["directions"]):
            y = (a["row0"] + k) * ch
            frames[name].append([(sheet[y:y + ch, i * cw:(i + 1) * cw],
                                  sheet[y:y + ch, (cols + i) * cw:(cols + i + 1) * cw, 0])
                                 for i in range(a["frames"])])
    atlas, rects = build_atlas(frames)
    meta = {"cell": old["cell"], "anchor": old["anchor"], "directions": old["directions"],
            "fps": next(iter(old["anims"].values()))["fps"],
            "anims": {n: {"frames": a["frames"], "loop": a["loop"]} for n, a in old["anims"].items()}}
    _write(atlas, rects, meta, out_png, out_json)


def drop_depth(png: Path, json_path: Path) -> None:
    """Retire, sur place, la profondeur d'un atlas à un seul calque ; sans effet si c'est déjà fait."""
    sheet = json.loads(Path(json_path).read_text())
    if sheet.get("depth") is False:
        return
    Image.MAX_IMAGE_PIXELS = None
    with Image.open(png) as im:
        source = np.array(im.convert("RGBA"))
    rects = [r for info in sheet["anims"].values() for images in info["rects"] for r in images if r[2] and r[3]]
    pos, (aw, ah) = layout([(w, h) for _, _, w, h, _, _ in rects])
    atlas = np.zeros((ah, aw, 4), dtype=np.uint8)
    for rect, (nx, ny) in zip(rects, pos):
        x, y, w, h = rect[:4]
        atlas[ny:ny + h, nx:nx + w] = source[y:y + h, x:x + w]
        rect[:2] = [nx, ny]
    Image.fromarray(atlas).save(png, optimize=True)
    _write_json({**sheet, "atlas": [aw, ah], "depth": False}, Path(json_path))


if __name__ == "__main__":
    # Sur place : python3 -m factory.pack DOSSIER (planches de l'ancien format → atlas) ;
    # python3 -m factory.pack --sans-profondeur DOSSIER (atlas à un calque, sans sa profondeur).
    import sys
    if sys.argv[1] == "--sans-profondeur":
        drop_depth(Path(sys.argv[2]) / "corps.png", Path(sys.argv[2]) / "corps.json")
        raise SystemExit
    folder = Path(sys.argv[1])
    for layer in json.loads((folder / "index.json").read_text())["calques"]:
        repack_grid_sheet(folder / f"{layer}.png", folder / f"{layer}.json",
                          folder / f"{layer}.png", folder / f"{layer}.json")
        print(f"{layer} : atlas {json.loads((folder / f'{layer}.json').read_text())['atlas']}")
