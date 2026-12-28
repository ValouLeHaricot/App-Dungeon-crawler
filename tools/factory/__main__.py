"""Ligne de commande : `python -m factory --body corps.glb --items casque.glb ... --anims idle,walk --out assets/hero/`.

`--anims` accepte des noms logiques seuls (`idle,walk,attack,hit` : l'action est cherchée par nom) ou
associés au nom de l'action du GLB (`idle=Idle_03,walk=Walking,attack=Attack,hit=Hit_Reaction`).
Monstres (La Crypte) : `--items` vide, `--scale` (facteur de taille), `--dirs 1` (direction de combat
seule), `--in-place` (déplacement intégré retiré, sauf `--keep-root-motion death,knock`) ; leurs JPG
`<corps>_base|_mr|_normal.jpg` posés à côté du GLB sont appliqués d'office.
`--preview` : pose de repos, une image par direction, tous calques composés dans `<out>/apercu.png`,
avec le temps de chaque rendu et une estimation de la durée du rendu complet.
"""
from __future__ import annotations

import argparse
import contextlib
import json
import sys
import tempfile
from pathlib import Path

from factory.coups import COUPS, STYLES
from factory.pack import pack_all, pack_into
from factory.render import RenderSpec, render_layers, render_preview
from factory.rig import RigError, parse_fit


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="factory", description="Rend un héros Meshy en planches de sprites pixel art.")
    p.add_argument("--body", required=True, type=Path, help="GLB du corps (avec armature et animations)")
    p.add_argument("--items", nargs="*", default=[], type=Path, help="GLB des pièces d'équipement")
    p.add_argument("--anims", default="",
                   help="animations séparées par des virgules : idle,walk,attack,hit ou idle=Idle_03,walk=Walking,…")
    p.add_argument("--anims-from", type=Path, default=None,
                   help="GLB au même squelette (mêmes noms d'os) dont les animations s'ajoutent à celles du corps")
    p.add_argument("--out", required=True, type=Path, help="dossier de sortie : <calque>.png + <calque>.json")
    p.add_argument("--hero-px", type=int, default=56, help="hauteur du héros en pixels de jeu (56)")
    p.add_argument("--scale", type=float, default=1.0,
                   help="facteur de taille : hauteur au repos = hero-px × facteur (1)")
    p.add_argument("--dirs", default="",
                   help="directions rendues, séparées par des virgules (ex. 1) ; toutes par défaut")
    p.add_argument("--elevation", type=float, default=30.0, help="hauteur de la caméra en degrés (30 ; combat : 18)")
    p.add_argument("--vue", type=float, default=None, metavar="K",
                   help="direction réelle (fractionnaire) de la caméra pour la seule direction de --dirs, qui garde "
                        "son étiquette (combat : 4.8 pour 5, 0.75 pour 1)")
    p.add_argument("--style", default=None, choices=list(COUPS),
                   help="style d'arme : écrit les instants de ses coups dans corps.json ; epee2 et hache2 : clips à "
                        "deux mains de factory/coups.py, faits avec les --source")
    p.add_argument("--exploration", action="store_true",
                   help="avec --style epee2 ou hache2 : attente et marche d'exploration (12 images/s)")
    p.add_argument("--source", action="append", default=[], metavar="NOM=GLB",
                   help="animations d'un autre GLB pour --style (hero, king, jailer, meshy) ; répétable")
    p.add_argument("--in-place", action="store_true",
                   help="retire la translation horizontale des hanches des animations (comme La Crypte)")
    p.add_argument("--keep-root-motion", default="",
                   help="avec --in-place : animations qui gardent leur déplacement (ex. death,knock)")
    p.add_argument("--base-gain", type=float, default=1.0,
                   help="multiplie la couleur de base des textures JPG externes (monstres trop sombres) (1)")
    p.add_argument("--weapon", default="", metavar="ARME[:NIVEAU]",
                   help="arme de La Crypte tenue en main droite : boneSword, flail, greatsword (niveau 1)")
    p.add_argument("--eyes", default="", metavar="X,Y,Z;X,Y,Z",
                   help="yeux luisants sur l'os Head, points de repos en repère glTF (y vers le haut)")
    p.add_argument("--shield-hold", default="locomotion", choices=["locomotion", "combat"],
                   help="tenue du bouclier : locomotion (exploration, défaut) ou combat (tout sur l'avant-bras, "
                        "garde visible de dos)")
    p.add_argument("--fps", type=int, default=12, help="images par seconde (12)")
    p.add_argument("--fit", action="append", default=[], metavar="PIÈCE=ÉCHELLE[,DX,DY,DZ]",
                   help="corrige le calage automatique d'une pièce : échelle multiplicative, décalage en mètres "
                        "(axes Blender, y vers l'arrière, z vers le haut) ; répétable")
    p.add_argument("--only", default="", metavar="CALQUE,…",
                   help="ne rend que ces calques, dans un dossier --out déjà rendu avec les mêmes pièces "
                        "(les autres calques sont recadrés si la cellule commune change)")
    p.add_argument("--reprise", type=Path, default=None, metavar="DOSSIER",
                   help="garde les images rendues dans ce dossier : relancée après une interruption, la même commande "
                        "ne refait que ce qui manque ou dont la pose, le calage ou la vue ont changé (le vider si une "
                        "texture change)")
    p.add_argument("--preview", action="store_true",
                   help="aperçu rapide (pose de repos, 1 image par direction, calques composés) dans <out>/apercu.png")
    return p


def parse_anims(text: str) -> tuple:
    """`idle=Idle_03,walk` → (["idle", "walk"], {"idle": "Idle_03"})."""
    names, actions = [], {}
    for part in (a.strip() for a in text.split(",")):
        if not part:
            continue
        logical, sep, action = (x.strip() for x in part.partition("="))
        if not logical or (sep and not action) or logical in names:
            raise ValueError(f"--anims : « {part} » invalide (nom ou nom=action, chaque nom une fois)")
        names.append(logical)
        if sep:
            actions[logical] = action
    return names, actions


def parse_dirs(text: str) -> list | None:
    """`1,5` → [1, 5] ; vide → None (toutes les directions)."""
    if not text.strip():
        return None
    try:
        return [int(k) for k in text.split(",")]
    except ValueError:
        raise ValueError(f"--dirs « {text} » invalide (entiers séparés par des virgules)") from None


def parse_sources(style: str | None, texts: list) -> dict:
    """`["hero=a.glb"]` → {"hero": Path("a.glb")} ; vérifie que le style a toutes ses sources."""
    sources = {}
    for text in texts:
        name, _, glb = text.partition("=")
        if not name.strip() or not glb.strip():
            raise ValueError(f"--source « {text} » invalide (nom=fichier.glb)")
        sources[name.strip()] = Path(glb.strip())
    missing = [n for n in STYLES[style].sources if n not in sources] if style in STYLES else []
    if missing:
        raise ValueError(f"--style {style} : --source manquante(s) : {', '.join(missing)}")
    return sources


def parse_weapon(text: str) -> tuple:
    """`greatsword:4` → ("greatsword", 4) ; vide → (None, 1)."""
    if not text.strip():
        return None, 1
    look, _, level = text.partition(":")
    try:
        return look.strip(), int(level) if level else 1
    except ValueError:
        raise ValueError(f"--weapon « {text} » invalide (arme ou arme:niveau)") from None


def parse_eyes(text: str) -> list:
    """`-0.04,1.88,0.1;0.05,1.88,0.1` → [(-0.04, 1.88, 0.1), (0.05, 1.88, 0.1)]."""
    points = []
    for part in (p for p in text.split(";") if p.strip()):
        try:
            xyz = tuple(float(v) for v in part.split(","))
        except ValueError:
            xyz = ()
        if len(xyz) != 3:
            raise ValueError(f"--eyes « {part} » invalide (x,y,z séparés par des virgules, points par ;)")
        points.append(xyz)
    return points


def main(argv: list | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        anims, actions = parse_anims(args.anims)
        fits = dict(parse_fit(f) for f in args.fit)
        if args.scale <= 0:
            raise ValueError("--scale doit être positif")
        weapon, level = parse_weapon(args.weapon)
        extra = {"scale": args.scale, "dirs": parse_dirs(args.dirs), "in_place": args.in_place,
                 "base_gain": args.base_gain, "weapon": weapon, "weapon_level": level,
                 "eyes": parse_eyes(args.eyes), "shield_hold": args.shield_hold,
                 "elevation": args.elevation, "view": args.vue, "style": args.style,
                 "exploration": args.exploration, "sources": parse_sources(args.style, args.source),
                 "only": [n.strip() for n in args.only.split(",") if n.strip()],
                 "keep_root_motion": tuple(a.strip() for a in args.keep_root_motion.split(",") if a.strip())}
        inputs = [args.body, *args.items] + ([args.anims_from] if args.anims_from else []) + list(extra["sources"].values())
        missing = [str(f) for f in inputs if not Path(f).is_file()]
        if missing:
            raise FileNotFoundError(f"fichier(s) introuvable(s) : {', '.join(missing)}")
        if not anims and not args.preview:
            print("Erreur : aucune animation demandée (--anims).", file=sys.stderr)
            return 1
        if args.preview:
            spec = RenderSpec(body=args.body, items=list(args.items), anims=anims, actions=actions, fits=fits,
                              anims_from=args.anims_from, fps=args.fps, hero_px=args.hero_px, out=args.out,
                              **extra)
            png = args.out / "apercu.png"
            cost = render_preview(spec, png)
            print(f"Aperçu écrit : {png}")
            print(f"Rendu moyen (un calque, une direction, couleur + profondeur) : {cost['seconds_per_render']:.2f} s")
            if cost["renders_full"]:
                print(f"Rendu complet estimé : {cost['renders_full']} rendus × {cost['seconds_per_render']:.2f} s "
                      f"≈ {cost['estimate_s'] / 60:.1f} min")
            return 0
        with contextlib.nullcontext(args.reprise) if args.reprise else \
                tempfile.TemporaryDirectory(prefix="fabrique_") as tmp:
            spec = RenderSpec(body=args.body, items=list(args.items), anims=anims, actions=actions, fits=fits,
                              anims_from=args.anims_from, fps=args.fps, hero_px=args.hero_px, out=Path(tmp),
                              **extra)
            render_layers(spec)
            layers = (pack_into if spec.only else pack_all)(Path(tmp), args.out)
        # Liste des calques pour la page d'essai, qui ne peut pas lister un dossier par HTTP.
        if not args.only:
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
