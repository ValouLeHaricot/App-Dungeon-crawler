"""Ligne de commande : `python -m factory --body corps.glb --items casque.glb ... --anims idle,walk --out assets/hero/`."""
from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path

from factory.pack import pack_all
from factory.render import RenderSpec, render_layers
from factory.rig import RigError


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="factory", description="Rend un héros Meshy en planches de sprites pixel art.")
    p.add_argument("--body", required=True, type=Path, help="GLB du corps (avec armature et animations)")
    p.add_argument("--items", nargs="*", default=[], type=Path, help="GLB des pièces d'équipement")
    p.add_argument("--anims", required=True, help="animations séparées par des virgules (ex. idle,walk,attack,hit)")
    p.add_argument("--out", required=True, type=Path, help="dossier de sortie : <calque>.png + <calque>.json")
    p.add_argument("--hero-px", type=int, default=56, help="hauteur du héros en pixels de jeu (56)")
    p.add_argument("--fps", type=int, default=12, help="images par seconde (12)")
    return p


def main(argv: list | None = None) -> int:
    args = build_parser().parse_args(argv)
    anims = [a.strip() for a in args.anims.split(",") if a.strip()]
    if not anims:
        print("Erreur : aucune animation demandée (--anims).", file=sys.stderr)
        return 1
    try:
        with tempfile.TemporaryDirectory(prefix="fabrique_") as tmp:
            spec = RenderSpec(body=args.body, items=list(args.items), anims=anims,
                              fps=args.fps, hero_px=args.hero_px, out=Path(tmp))
            render_layers(spec)
            layers = pack_all(Path(tmp), args.out)
        # Liste des calques pour la page d'essai, qui ne peut pas lister un dossier par HTTP.
        (args.out / "index.json").write_text(json.dumps({"calques": layers}, ensure_ascii=False) + "\n")
    except (RigError, ValueError, FileNotFoundError) as err:
        print(f"Erreur : {err}", file=sys.stderr)
        return 1
    except Exception as err:  # noqa: BLE001 - jamais de trace brute pour l'utilisateur
        print(f"Erreur inattendue ({type(err).__name__}) : {err}", file=sys.stderr)
        return 1
    print(f"{len(layers)} calque(s) écrit(s) dans {args.out} : {', '.join(layers)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
