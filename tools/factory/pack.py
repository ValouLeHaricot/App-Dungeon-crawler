"""Assemblage des images rendues d'un calque en une planche de sprites (couleur + profondeur).

Planche : cellules de taille identique ; ligne = animation × direction (`row0 + k`), colonne = image.
Moitié gauche : couleur (RGBA). Moitié droite : profondeur, stockée en RGBA avec R=G=B=profondeur et
A=255 là où le pixel de couleur est opaque, 0 ailleurs ; une seule image PNG par calque.
Les animations plus courtes que la plus longue laissent des cellules transparentes.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image


def pack(layer_dir: Path, out_png: Path, out_json: Path, meta_path: Path | None = None) -> None:
    """Planche + JSON d'un calque rendu dans `layer_dir` (`<anim>/<k>_<i>.png` et `.depth.png`).

    `meta_path` : `rendu.json` du rendu (par défaut `layer_dir/../rendu.json`).
    """
    layer_dir = Path(layer_dir)
    meta_path = Path(meta_path) if meta_path else layer_dir.parent / "rendu.json"
    meta = json.loads(meta_path.read_text())
    cw, ch = meta["cell"]
    directions = meta["directions"]
    anims = meta["anims"]
    cols = max(a["frames"] for a in anims.values())
    rows = len(anims) * directions
    sheet = np.zeros((rows * ch, 2 * cols * cw, 4), dtype=np.uint8)

    out_anims, row0 = {}, 0
    for name, info in anims.items():
        for k in range(directions):
            for i in range(info["frames"]):
                stem = layer_dir / name / f"{k}_{i}"
                with Image.open(stem.with_suffix(".png")) as im:
                    color = np.array(im.convert("RGBA"))
                with Image.open(stem.with_suffix(".depth.png")) as im:
                    depth = np.array(im.convert("L"))
                if color.shape[:2] != (ch, cw) or depth.shape != (ch, cw):
                    raise ValueError(f"{stem} : taille d'image différente de la cellule {cw}×{ch}")
                y = (row0 + k) * ch
                sheet[y:y + ch, i * cw:(i + 1) * cw] = color
                x = (cols + i) * cw
                sheet[y:y + ch, x:x + cw, :3] = depth[..., None]
                sheet[y:y + ch, x:x + cw, 3] = np.where(color[..., 3] > 0, 255, 0)
        out_anims[name] = {"fps": meta["fps"], "frames": info["frames"], "loop": info["loop"], "row0": row0}
        row0 += directions

    out_png, out_json = Path(out_png), Path(out_json)
    out_png.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(sheet, "RGBA").save(out_png)
    out_json.write_text(json.dumps(
        {"cell": [cw, ch], "anchor": meta["anchor"], "anims": out_anims, "directions": directions},
        indent=2, ensure_ascii=False) + "\n")


def pack_all(render_dir: Path, out_dir: Path) -> list:
    """Planche + JSON de chaque calque de `render_dir/rendu.json` dans `out_dir`; renvoie les calques."""
    render_dir, out_dir = Path(render_dir), Path(out_dir)
    layers = json.loads((render_dir / "rendu.json").read_text())["layers"]
    for layer in layers:
        pack(render_dir / layer, out_dir / f"{layer}.png", out_dir / f"{layer}.json", render_dir / "rendu.json")
    return layers
