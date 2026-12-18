"""Palette unique du jeu : extraction (k-means OKLab), chargement, quantification."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
ASSETS = REPO_ROOT / "assets"
CONCEPT = REPO_ROOT / "docs/superpowers/specs/ref/concept-chevalier-torches.png"

_KMEANS_ITERATIONS = 40


def _srgb_to_oklab(rgb: np.ndarray) -> np.ndarray:
    """sRGB 0..255 (…, 3) -> OKLab float64 (…, 3), formules de Björn Ottosson."""
    c = np.asarray(rgb, dtype=np.float64) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    l = np.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    m = np.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    s = np.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return np.stack(
        [
            0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
        ],
        axis=-1,
    )


def _luminance(rgb: tuple[int, int, int]) -> float:
    r, g, b = rgb
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _kmeans(points: np.ndarray, k: int, rng: np.random.Generator) -> np.ndarray:
    """K-means (init k-means++) ; renvoie les indices de centre de chaque point."""
    centers = [points[rng.integers(len(points))]]
    d2 = ((points - centers[0]) ** 2).sum(axis=1)
    for _ in range(1, k):
        total = d2.sum()
        probs = d2 / total if total > 0 else None
        centers.append(points[rng.choice(len(points), p=probs)])
        d2 = np.minimum(d2, ((points - centers[-1]) ** 2).sum(axis=1))
    centers = np.array(centers)
    for _ in range(_KMEANS_ITERATIONS):
        dist = ((points[:, None, :] - centers[None, :, :]) ** 2).sum(axis=2)
        labels = dist.argmin(axis=1)
        new = centers.copy()
        for i in range(k):
            members = points[labels == i]
            if len(members):
                new[i] = members.mean(axis=0)
        if np.allclose(new, centers):
            break
        centers = new
    return labels


def _cluster_colors(colors: np.ndarray, k: int, rng: np.random.Generator) -> list[tuple[int, int, int]]:
    """k couleurs représentatives d'un ensemble de couleurs distinctes (RGB uint8)."""
    if k <= 0 or len(colors) == 0:
        return []
    if len(colors) <= k:
        return [tuple(int(v) for v in c) for c in colors]
    labels = _kmeans(_srgb_to_oklab(colors), k, rng)
    out = []
    for i in range(k):
        members = colors[labels == i]
        if len(members):
            out.append(tuple(int(v) for v in np.rint(members.astype(np.float64).mean(axis=0))))
    return out


# Réserves : petites zones à fort impact visuel (bannières, sang, flammes, acier)
# qu'un k-means pondéré par la fréquence noierait dans les bruns dominants.
# Ordre = priorité (un pixel n'appartient qu'à la première réserve qui le revendique).
_RED_CHROMA, _RED_HUE_MAX = 0.09, 32.0  # rouges des bannières et du sang (teinte OKLab ~27°)
_ACCENT_CHROMA = 0.11  # autres couleurs saturées : flammes, cuivre
_BRIGHT_LIGHTNESS = 0.75  # flammes, reflets
_STEEL_LIGHTNESS, _STEEL_CHROMA = 0.6, 0.04  # acier : gris clairs neutres
_COOL_HUES, _COOL_CHROMA = (150.0, 300.0), 0.02  # teintes froides (bleus-gris de l'acier)
_RESERVE_SLOTS = {"red": 3, "accent": 3, "bright": 3, "steel": 3, "cool": 2}
_MIN_DELTA_E = 0.03  # deux couleurs plus proches que ça en OKLab comptent pour une seule


def _closest_distance(candidate: np.ndarray, chosen_lab: np.ndarray) -> float:
    return float(np.sqrt(((chosen_lab - candidate) ** 2).sum(axis=1).min()))


def extract_palette(path: Path, n: int = 32) -> list[tuple[int, int, int]]:
    """n couleurs dominantes de l'image, triées de la plus sombre à la plus claire.

    Le clustering porte sur les couleurs distinctes (pas sur les pixels) pour que les
    aplats sombres répétés ne monopolisent pas la palette ; des emplacements sont
    réservés aux rouges, aux saturées, aux hautes lumières et aux gris d'acier, et les
    couleurs quasi identiques (ΔE OKLab < 0.03) sont fusionnées puis remplacées par
    les couleurs de l'image les plus éloignées de la palette.
    """
    pixels = np.array(Image.open(path).convert("RGB")).reshape(-1, 3)
    colors = np.unique(pixels, axis=0)
    rng = np.random.default_rng(0)
    lab = _srgb_to_oklab(colors)
    chroma = np.hypot(lab[:, 1], lab[:, 2])
    hue = np.degrees(np.arctan2(lab[:, 2], lab[:, 1])) % 360
    pools = {
        "red": (chroma > _RED_CHROMA) & (hue > 10) & (hue < _RED_HUE_MAX),
        "accent": chroma > _ACCENT_CHROMA,
        "bright": lab[:, 0] > _BRIGHT_LIGHTNESS,
        "steel": (lab[:, 0] > _STEEL_LIGHTNESS) & (chroma < _STEEL_CHROMA),
        "cool": (hue > _COOL_HUES[0]) & (hue < _COOL_HUES[1]) & (chroma > _COOL_CHROMA),
    }
    scale = min(1.0, (n - 1) / sum(_RESERVE_SLOTS.values()))
    candidates: list[tuple[int, int, int]] = []
    taken = np.zeros(len(colors), dtype=bool)
    for name, mask in pools.items():
        mask = mask & ~taken
        candidates += _cluster_colors(colors[mask], int(_RESERVE_SLOTS[name] * scale), rng)
        taken |= mask
    candidates += _cluster_colors(colors[~taken], n - len(candidates), rng)

    chosen: list[tuple[int, int, int]] = []
    chosen_lab = np.empty((0, 3))
    for c in candidates:
        c_lab = _srgb_to_oklab(np.array(c))
        if len(chosen) < n and (not len(chosen) or _closest_distance(c_lab, chosen_lab) >= _MIN_DELTA_E):
            chosen.append(c)
            chosen_lab = np.vstack([chosen_lab, c_lab])
    while len(chosen) < n:
        dist = np.sqrt(((lab[:, None, :] - chosen_lab[None, :, :]) ** 2).sum(axis=2).min(axis=1))
        i = int(dist.argmax())
        chosen.append(tuple(int(v) for v in colors[i]))
        chosen_lab = np.vstack([chosen_lab, lab[i]])
    return sorted(chosen, key=_luminance)


def load_palette(path: Path = ASSETS / "palette.json") -> np.ndarray:
    """Palette (n, 3) uint8 depuis un JSON de la forme {"colors": ["#rrggbb", ...]}."""
    data = json.loads(Path(path).read_text())
    return np.array(
        [[int(h[i : i + 2], 16) for i in (1, 3, 5)] for h in data["colors"]], dtype=np.uint8
    )


def quantize(img: Image.Image, palette: np.ndarray) -> Image.Image:
    """RGBA, alpha seuillé à 128 (0/255), pixels opaques ramenés à la couleur de palette
    la plus proche en espace OKLab."""
    arr = np.array(img.convert("RGBA"))
    h, w = arr.shape[:2]
    opaque = arr[..., 3] >= 128
    out = np.zeros_like(arr)
    if opaque.any():
        pal = np.asarray(palette, dtype=np.uint8)
        pal_lab = _srgb_to_oklab(pal)
        colors, inverse = np.unique(arr[opaque][:, :3], axis=0, return_inverse=True)
        lab = _srgb_to_oklab(colors)
        nearest = ((lab[:, None, :] - pal_lab[None, :, :]) ** 2).sum(axis=2).argmin(axis=1)
        out[opaque, :3] = pal[nearest][inverse.reshape(-1)]
        out[opaque, 3] = 255
    return Image.fromarray(out.reshape(h, w, 4))


def darkest(palette) -> tuple[int, int, int]:
    """Couleur la plus sombre (la palette est triée par luminance)."""
    return tuple(int(v) for v in palette[0])


def main() -> None:
    parser = argparse.ArgumentParser(description="Extrait la palette du concept art.")
    parser.add_argument("--concept", type=Path, default=CONCEPT)
    parser.add_argument("--out", type=Path, default=ASSETS / "palette.json")
    parser.add_argument("-n", type=int, default=32)
    args = parser.parse_args()
    colors = extract_palette(args.concept, args.n)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"colors": ["#%02x%02x%02x" % c for c in colors]}, indent=2) + "\n")
    print(f"{len(colors)} couleurs -> {args.out}")


if __name__ == "__main__":
    main()
