"""Nettoyage des images de décor ChatGPT : retrouve la grille de « pixels d'art », retire le
fond magenta, ramène tout à la palette du jeu et recadre.

Entrées typiques : PNG de 1024–1536 px sur fond #FF00FF, pixel d'art de 3 à 4,5 px (souvent
non entier), bruit de type JPEG, bavures roses anti-crénelées autour des formes.
"""
from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from .palette import ASSETS, srgb_to_oklab, load_palette, quantize

BACKGROUND = (255, 0, 255)

# Distance OKLab au magenta #FF00FF sous laquelle un pixel est du fond. Calibrée sur la
# palette : la couleur de palette la plus proche du magenta en est à 0,31, le bruit JPEG q80
# du fond reste sous ~0,05, et 0,15 absorbe les mélanges contenant au moins ~65 % de magenta
# (bavures anti-crénelées). Le vote par cellule rattrape le reste.
BACKGROUND_DISTANCE = 0.15

PERIOD_RANGE = (2.5, 8.0)  # taille de pixel d'art plausible (visée : 3 à 4,5), en pixels image
PERIOD_STEP = 0.002  # assez fin pour que la dérive reste < 0,2 px sur 500 px d'image
# Confiance minimale : pic de cohérence / médiane de la cohérence sur toutes les périodes.
# Mesuré : bruit blanc 2,7–3,3 ; grilles synthétiques (JPEG q80) ~15.
MIN_CONFIDENCE = 4.0
MAX_AXIS_DISAGREEMENT = 0.15  # écart relatif toléré entre périodes horizontale et verticale
HALF_PERIOD_RATIO = 0.8  # une demi-période qui garde 80 % de la cohérence du pic est préférée
NEAR_BACKGROUND_PX = 2  # rayon (px image) autour du fond où la couleur est contaminée par le rose
CELL_INSET = 0.2  # fraction de cellule ignorée sur chaque bord au vote (évite les mélanges)


class DecorError(Exception):
    """Image de décor inutilisable."""


class PixelGridError(DecorError):
    """Aucune grille de pixels d'art détectable."""


@dataclass(frozen=True)
class DecorMeta:
    """Entrée de `assets/decor/index.json` produite par le nettoyage.

    Convention d'ancre (la même que le héros, `rendu.json` « anchor ») : (anchor_x, anchor_y) est un
    **coin de pixel** (x vers la droite, y vers le bas, depuis le coin haut-gauche de l'image) : le point
    au sol de la pièce. On pose l'image en mettant ce coin sur le point voulu ; en miroir horizontal,
    anchor_x devient width − anchor_x. Pour le décor : milieu du bord bas de la rangée opaque la plus
    basse (`bottom_anchor`).

    `pixel_size` : taille détectée d'un pixel d'art, en pixels de l'image source ; `scale` : facteur
    appliqué (un pixel de sortie couvre `scale` pixels d'art ; > 1 réduit la pièce).

    L'index peut aussi porter, par pièce, des clés écrites à la main ou par le décor provisoire et
    gardées par le nettoyage : `place` [dx, dy] (pixels de jeu, ancre par rapport au centre de sa
    case, pour une pièce non mirrorée) et `mount` [dx, dy] (objet accroché : ancre par rapport au
    milieu de la face du mur, au sol). Valeurs par défaut : voir `essai/iso.js`.
    """
    width: int
    height: int
    anchor_x: int
    anchor_y: int
    pixel_size: float = 0.0
    scale: float = 1.0


def bottom_anchor(opaque: np.ndarray) -> tuple[int, int]:
    """Ancre (coin de pixel) d'un masque opaque rogné : milieu du bord bas de sa dernière rangée."""
    last = np.nonzero(opaque[-1])[0]
    return int((last.min() + last.max() + 1) // 2), int(opaque.shape[0])


def _edge_profiles(img: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    """Force des contours verticaux (par colonne) et horizontaux (par ligne), en luminance.

    Le profil en x vaut, à l'indice x, la somme sur les lignes de |L[x] - L[x-1]| (indice 0 : 0).
    """
    rgb = np.asarray(img.convert("RGB"), dtype=np.float64) / 255.0
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    lum = np.cbrt(lin @ np.array([0.2126, 0.7152, 0.0722]))
    dx = np.abs(np.diff(lum, axis=1))
    dy = np.abs(np.diff(lum, axis=0))
    # Un contour d'art est net ; le bruit JPEG est faible : on l'écarte pour ne garder que les marches.
    dx = np.where(dx > 0.04, dx, 0.0)
    dy = np.where(dy > 0.04, dy, 0.0)
    px = np.concatenate([[0.0], dx.sum(axis=0)])
    py = np.concatenate([[0.0], dy.sum(axis=1)])
    return px, py


def _coherence(profile: np.ndarray, periods: np.ndarray) -> np.ndarray:
    """Phaseur de cohérence Σ e(x)·exp(-2πi·x/p) / Σ e(x) pour chaque période."""
    x = np.arange(len(profile), dtype=np.float64)
    out = np.empty(len(periods), dtype=np.complex128)
    for start in range(0, len(periods), 256):
        chunk = periods[start : start + 256]
        out[start : start + len(chunk)] = np.exp(-2j * np.pi * x[None, :] / chunk[:, None]) @ profile
    return out / profile.sum()


def _phase(phasor: complex, period: float) -> float:
    return float((-np.angle(phasor) * period / (2 * np.pi)) % period)


def _detect_axis(profile: np.ndarray) -> tuple[float, float, float]:
    """(période, phase, confiance) du profil de contours.

    La période est le maximum de la cohérence de phase R(p) = |Σ e(x)·exp(-2πi·x/p)| / Σ e(x)
    pour p de 2,5 à 8 par pas de 0,002 ; la phase est l'abscisse d'un contour modulo p ;
    la confiance est R(pic) / médiane(R). Un art dont les contours ne tombent qu'une cellule
    sur deux donne le même pic à p et 2p : on préfère alors la plus petite des deux.
    """
    if profile.sum() <= 0:
        raise PixelGridError("aucun contour dans l'image")
    periods = np.arange(PERIOD_RANGE[0], PERIOD_RANGE[1] + PERIOD_STEP / 2, PERIOD_STEP)
    phasors = _coherence(profile, periods)
    coherence = np.abs(phasors)
    best = int(coherence.argmax())
    half = periods[best] / 2
    if half >= PERIOD_RANGE[0]:
        h = int(round((half - PERIOD_RANGE[0]) / PERIOD_STEP))
        lo = max(h - 4, 0)
        window = coherence[lo : h + 5]
        if window.max() >= HALF_PERIOD_RATIO * coherence[best]:
            best = lo + int(window.argmax())
    period = float(periods[best])
    confidence = float(coherence[best] / max(np.median(coherence), 1e-12))
    return period, _phase(phasors[best], period), confidence


def _detect_grid(img: Image.Image) -> tuple[tuple[float, float], tuple[float, float]]:
    """((période x, phase x), (période y, phase y)) ; PixelGridError si la grille est douteuse."""
    px, py = _edge_profiles(img)
    (period_x, phase_x, conf_x), (period_y, phase_y, conf_y) = _detect_axis(px), _detect_axis(py)
    if min(conf_x, conf_y) < MIN_CONFIDENCE:
        raise PixelGridError(
            f"taille de pixel introuvable (confiance {min(conf_x, conf_y):.1f} < {MIN_CONFIDENCE:g})"
        )
    # Un axe peut avoir trouvé le double de l'autre (contours une cellule sur deux) : on
    # ramène alors cet axe à la plus petite période.
    for ratio, small, big in ((period_x / period_y, period_y, "x"), (period_y / period_x, period_x, "y")):
        if abs(ratio - 2) < 2 * MAX_AXIS_DISAGREEMENT:
            profile = px if big == "x" else py
            phasor = _coherence(profile, np.array([small]))[0]
            if big == "x":
                period_x, phase_x = small, _phase(phasor, small)
            else:
                period_y, phase_y = small, _phase(phasor, small)
    if abs(period_x - period_y) > MAX_AXIS_DISAGREEMENT * max(period_x, period_y):
        raise PixelGridError(
            f"tailles de pixel incohérentes (horizontale {period_x:.2f}, verticale {period_y:.2f})"
        )
    return (period_x, phase_x), (period_y, phase_y)


def detect_pixel_size(img: Image.Image) -> float:
    """Taille moyenne d'un pixel d'art en pixels image ; PixelGridError si non détectable."""
    (period_x, _), (period_y, _) = _detect_grid(img)
    return (period_x + period_y) / 2


def _boundaries(period: float, phase: float, length: int) -> np.ndarray:
    """Bornes entières des cellules entièrement contenues dans [0, length]."""
    first = int(np.ceil((0 - phase) / period))
    last = int(np.floor((length - phase) / period))
    return np.rint(phase + period * np.arange(first, last + 1)).astype(int).clip(0, length)


def _dilate(mask: np.ndarray, radius: int) -> np.ndarray:
    """Dilatation carrée (rayon `radius`) d'un masque booléen."""
    out = mask.copy()
    for axis in (0, 1):
        acc = out.copy()
        for shift in range(1, radius + 1):
            fwd = [slice(None)] * 2
            back = [slice(None)] * 2
            fwd[axis], back[axis] = slice(shift, None), slice(None, -shift)
            acc[tuple(fwd)] |= out[tuple(back)]
            acc[tuple(back)] |= out[tuple(fwd)]
        out = acc
    return out


def _cell_votes(
    labels: np.ndarray, xs: np.ndarray, ys: np.ndarray, inset_x: int, inset_y: int, ignore: int | None = None
) -> tuple[np.ndarray, np.ndarray]:
    """(étiquette majoritaire, effectif) de chaque cellule (zone centrale, rétrécie de l'inset),
    par images intégrales par classe ; l'étiquette `ignore` ne vote pas."""
    x0, x1 = xs[:-1] + inset_x, xs[1:] - inset_x
    y0, y1 = ys[:-1] + inset_y, ys[1:] - inset_y
    x1, y1 = np.maximum(x1, x0 + 1), np.maximum(y1, y0 + 1)
    best = np.full((len(y0), len(x0)), -1, dtype=np.int32)
    best_count = np.zeros(best.shape, dtype=np.int64)
    for cls in np.unique(labels):
        if cls == ignore:
            continue
        integral = np.zeros((labels.shape[0] + 1, labels.shape[1] + 1), dtype=np.int64)
        integral[1:, 1:] = (labels == cls).cumsum(axis=0).cumsum(axis=1)
        counts = (
            integral[y1][:, x1] - integral[y0][:, x1] - integral[y1][:, x0] + integral[y0][:, x0]
        )
        better = counts > best_count
        best[better] = cls
        best_count[better] = counts[better]
    return best, best_count


def clean_decor(src: Path, out: Path, palette: np.ndarray, scale: float = 1.0) -> DecorMeta:
    """Écrit `out` : l'art à 1 px par pixel d'art, 100 % palette, fond transparent, recadré.

    `scale` multiplie la période de la grille avant le vote (un pixel de sortie couvre `scale` pixels
    d'art détectés) : remet une pièce générée trop grande ou trop petite à l'échelle des autres sans
    rééchantillonner l'image de sortie.
    """
    if scale <= 0:
        raise DecorError(f"facteur d'échelle {scale} invalide (doit être > 0)")
    img = Image.open(src).convert("RGBA")
    (period_x, phase_x), (period_y, phase_y) = _detect_grid(img)
    pixel_size = (period_x + period_y) / 2
    period_x, period_y = period_x * scale, period_y * scale

    arr = np.array(img)
    h, w = arr.shape[:2]
    background = (arr[..., 3] < 128) | (
        np.sqrt(((srgb_to_oklab(arr[..., :3]) - srgb_to_oklab(np.array(BACKGROUND))) ** 2).sum(axis=-1))
        < BACKGROUND_DISTANCE
    )
    arr[background] = 0
    snapped = np.array(quantize(Image.fromarray(arr), palette))

    pal = np.asarray(palette, dtype=np.uint8)
    key = lambda rgb: (rgb[..., 0].astype(np.int64) << 16) | (rgb[..., 1].astype(np.int64) << 8) | rgb[..., 2]
    lookup = np.full(1 << 24, len(pal), dtype=np.int32)  # len(pal) = fond
    lookup[key(pal)] = np.arange(len(pal))
    labels = np.where(snapped[..., 3] == 255, lookup[key(snapped[..., :3])], len(pal))

    xs, ys = _boundaries(period_x, phase_x, w), _boundaries(period_y, phase_y, h)
    if len(xs) < 2 or len(ys) < 2:
        raise PixelGridError("image trop petite pour la grille détectée")
    inset = (int(round(period_x * CELL_INSET)), int(round(period_y * CELL_INSET)))

    # 1) fond ou art ? vote de toutes les étiquettes, fond compris.
    first, _ = _cell_votes(labels, xs, ys, *inset)
    is_art = first != len(pal)
    # 2) quelle couleur ? les pixels voisins du fond sont teintés de rose (chroma JPEG, bavures) :
    #    on les écarte du vote tant qu'une cellule a des pixels sûrs, sinon on s'en contente.
    skip = len(pal) + 1  # étiquette « ne vote pas »
    clean = np.where(_dilate(labels == len(pal), NEAR_BACKGROUND_PX), skip, labels)
    art_only = np.where(labels == len(pal), skip, labels)
    votes = np.full(first.shape, len(pal), dtype=np.int32)
    todo = is_art.copy()
    for source, cell_inset in ((clean, inset), (clean, (0, 0)), (art_only, inset), (art_only, (0, 0))):
        color, count = _cell_votes(source, xs, ys, *cell_inset, ignore=skip)
        found = todo & (count > 0)
        votes[found] = color[found]
        todo &= ~found
    is_art &= ~todo
    opaque = is_art
    if not opaque.any():
        raise DecorError("image vide : que du fond")
    rows, cols = np.where(opaque)
    top, bottom, left, right = rows.min(), rows.max(), cols.min(), cols.max()
    votes, opaque = votes[top : bottom + 1, left : right + 1], opaque[top : bottom + 1, left : right + 1]

    art = np.zeros((*votes.shape, 4), dtype=np.uint8)
    art[opaque, :3] = pal[votes[opaque]]
    art[opaque, 3] = 255

    anchor_x, anchor_y = bottom_anchor(opaque)
    meta = DecorMeta(width=art.shape[1], height=art.shape[0], anchor_x=anchor_x, anchor_y=anchor_y,
                     pixel_size=round(pixel_size, 3), scale=scale)
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(art).save(out)
    return meta


def parse_scale(text: str) -> tuple[str, float]:
    """`mur_arriere_droit=1.5` → ("mur_arriere_droit", 1.5)."""
    name, _, value = text.partition("=")
    try:
        factor = float(value)
    except ValueError:
        factor = 0.0
    if not name.strip() or factor <= 0:
        raise ValueError(f"--scale « {text} » : attendu nom=facteur (facteur > 0)")
    return name.strip(), factor


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Nettoie des images de décor (grille, fond, palette).",
        epilog="L'index est mis à jour pièce par pièce : les clés place/mount d'une pièce sont gardées, "
               "les pièces absentes de ce lot aussi (supprimer à la main une entrée périmée).")
    parser.add_argument("images", nargs="+", type=Path)
    parser.add_argument("--out", type=Path, default=ASSETS / "decor")
    parser.add_argument("--scale", action="append", default=[], metavar="NOM=FACTEUR",
                        help="un pixel de sortie couvre FACTEUR pixels d'art (> 1 réduit la pièce) ; "
                             "gardé dans l'index et réutilisé aux relances ; répétable")
    args = parser.parse_args(argv)
    try:
        scales = dict(parse_scale(t) for t in args.scale)
    except ValueError as err:
        print(f"Erreur : {err}", file=sys.stderr)
        return 1

    palette = load_palette()
    index_path = args.out / "index.json"
    previous = json.loads(index_path.read_text()) if index_path.exists() else {}
    index: dict[str, dict] = {}
    refused = 0
    for src in args.images:
        scale = scales.get(src.stem, previous.get(src.stem, {}).get("scale", 1.0))
        try:
            meta = clean_decor(src, args.out / f"{src.stem}.png", palette, scale)
        except (DecorError, OSError) as err:
            refused += 1
            print(f"Image refusée : {src.name} — {err}. Régénérer l'image dans ChatGPT.", file=sys.stderr)
            continue
        index[src.stem] = {**previous.get(src.stem, {}), **asdict(meta)}
        print(f"{src.name} : pixel d'art détecté {meta.pixel_size:.2f} px image, facteur {meta.scale:g} "
              f"→ {args.out / (src.stem + '.png')} ({meta.width}×{meta.height} pixels de jeu)")
    if index:
        args.out.mkdir(parents=True, exist_ok=True)
        index_path.write_text(json.dumps({**previous, **index}, indent=2, ensure_ascii=False) + "\n")
    return 1 if refused else 0


if __name__ == "__main__":
    sys.exit(main())
