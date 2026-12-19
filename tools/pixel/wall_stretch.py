"""Murs plus hauts sans déformation (ruling R35) : la face est allongée en répétant une bande d'assises
de pierre de son milieu ; la base (plinthe, gravats) et le haut (chaperon, bannière, torche) gardent
leurs pixels.

Les images ChatGPT sont des tronçons à peine plus hauts que longs. Un agrandissement vertical étirerait
les pierres ; on « redresse » donc la face (chaque colonne décalée pour que les assises, parallèles à
la base isométrique, deviennent horizontales), on y choisit une bande de rangées [r0, r1) dont les deux
coutures tombent sur des rangées qui se ressemblent (joints de mortier), on l'insère autant de fois
qu'il faut juste au-dessus de r1, puis on remet la pente.

Décorations (bannière, torche) : elles pendent du haut du mur. Toute la colonne de pierre sous elles
serait recopiée avec elles ; elles sont donc d'abord détachées (boîte autour des pixels rouges de
bannière, ou de la flamme et de son support), la pierre derrière elles est reprise de colonnes voisines
sans décoration, puis elles sont recollées après l'allongement à leur place par rapport au haut du mur
(ou à la base si elles sont sous la bande). Choix justifié sur image (task-8d) : une bannière accrochée
au chaperon et une torche au-dessus de la tête du héros, comme dans le concept.

Le nombre de rangées insérées varie (linéairement) d'une colonne à l'autre pour rendre le dessus
exactement parallèle à la base : les tronçons posés bout à bout n'ont plus de dent de scie.
"""
from __future__ import annotations

import numpy as np
from scipy import ndimage

# Couleurs de bannière (rouges de la palette, absents de la pierre) ; flamme : r > 0,9, v > 0,55.
BANNER_COLORS = ((0x44, 0x1A, 0x15), (0x5A, 0x19, 0x15), (0x72, 0x20, 0x1A), (0x95, 0x29, 0x1E))
MIN_BANNER_PX = 30   # amas rouges plus petits : reflets rougeâtres de la pierre près d'une torche
# Boîte d'une décoration : marge autour de ses pixels, et rangées ajoutées au-dessus (tringle).
DECOR_MARGIN, DECOR_ROD = 2, 5
# Une torche : sa flamme, plus le support dessous (multiple de la hauteur de la flamme).
TORCH_DROP = 4.0
TORCH_SIDE = 6   # support plus large que la flamme
# Partie d'un amas couleur flamme gardée autour du point de flamme (x, y) : la pierre éclairée qui le
# prolonge n'est pas la torche.
FLAME_REACH = (6, 12)
# Zone de la face (fractions de sa hauteur depuis le dessus) où la bande peut être prise : sous le
# chaperon, au-dessus des gravats et de la plinthe.
BAND_ZONE = (0.3, 0.72)
MIN_BAND = 8


def unshear(rgba: np.ndarray, shift: np.ndarray) -> tuple[np.ndarray, int]:
    """Décale chaque colonne x de `shift[x]` rangées vers le bas (valeurs quelconques) ; renvoie l'image
    et le décalage `lift` ajouté partout (rangée y → y + shift[x] + lift)."""
    lift = -int(shift.min())
    h, w = rgba.shape[:2]
    out = np.zeros((h + int(shift.max()) + lift, w, 4), dtype=rgba.dtype)
    for x in range(w):
        s = int(shift[x]) + lift
        out[s:s + h, x] = rgba[:, x]
    return out, lift


def decoration_boxes(face: np.ndarray, flames=()) -> list:
    """Boîtes [r0, r1, c0, c1) des décorations d'une face redressée : amas de rouges de bannière, et
    flamme (amas couleur flamme qui contient un point de `flames`, en coordonnées de la face) avec
    son support."""
    h, w = face.shape[:2]
    opaque = face[..., 3] > 0
    rgb = face[..., :3]
    red = opaque & np.any([(rgb == c).all(-1) for c in BANNER_COLORS], axis=0)
    boxes = []
    labels, n = ndimage.label(ndimage.binary_closing(red, np.ones((3, 3))) | red, np.ones((3, 3)))
    for i, sl in enumerate(ndimage.find_objects(labels), start=1):
        if (red[sl] & (labels[sl] == i)).sum() >= MIN_BANNER_PX:
            boxes.append([sl[0].start - DECOR_ROD, sl[0].stop, sl[1].start, sl[1].stop])
    f = rgb.astype(float) / 255
    flame = opaque & (f[..., 0] > 0.9) & (f[..., 1] > 0.55)
    labels, _ = ndimage.label(flame, np.ones((3, 3)))
    for x, y in flames:
        if 0 <= y < h and 0 <= x < w and labels[y, x]:
            ys, xs = np.nonzero(labels == labels[y, x])
            near = (np.abs(xs - x) <= FLAME_REACH[0]) & (np.abs(ys - y) <= FLAME_REACH[1])
            ys, xs = ys[near], xs[near]   # sans la pierre éclairée autour
            top, bottom = ys.min(), ys.max() + 1
            boxes.append([top, bottom + round(TORCH_DROP * (bottom - top)), xs.min() - TORCH_SIDE, xs.max() + 1 + TORCH_SIDE])
    boxes = [[max(0, r0 - DECOR_MARGIN), min(h, r1 + DECOR_MARGIN), max(0, c0 - DECOR_MARGIN), min(w, c1 + DECOR_MARGIN)]
             for r0, r1, c0, c1 in boxes]
    # Boîtes qui se touchent fusionnées (une bannière à motif clair se découpe en plusieurs amas rouges).
    merged = True
    while merged:
        merged = False
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                a, b = boxes[i], boxes[j]
                if a[0] <= b[1] and b[0] <= a[1] and a[2] <= b[3] and b[2] <= a[3]:
                    boxes[i] = [min(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), max(a[3], b[3])]
                    del boxes[j]
                    merged = True
                    break
            if merged:
                break
    return boxes


def _overlaps(a, b) -> bool:
    return a[0] < b[1] and b[0] < a[1] and a[2] < b[3] and b[2] < a[3]


def stone_only(face: np.ndarray, boxes: list, cols: tuple) -> np.ndarray:
    """Copie de la face où chaque boîte de décoration est remplie de la pierre des mêmes rangées, prise
    dans des colonnes voisines (la plus proche, à gauche d'abord) qui ne recouvrent aucune boîte pas
    encore remplie, dans `cols` [c0, c1). Une boîte qu'aucune source ne peut remplir lève ValueError
    (sa décoration serait recopiée à chaque bande)."""
    out = face.copy()
    pending = sorted(boxes, key=lambda b: b[3] - b[2])
    while pending:
        r0, r1, c0, c1 = box = pending.pop(0)
        width = c1 - c0
        for p in sorted(range(-(cols[1] - cols[0]), cols[1] - cols[0] + 1), key=lambda p: (abs(p), p > 0)):
            src = [r0, r1, c0 + p, c1 + p]
            if abs(p) >= width and src[2] >= cols[0] and src[3] <= cols[1] \
                    and not any(_overlaps(src, b) for b in pending):
                out[r0:r1, c0:c1] = out[r0:r1, c0 + p:c1 + p]
                break
        else:
            raise ValueError(f"décoration {box} : pas de pierre voisine pour la remplacer")
    return out


def choose_band(stone: np.ndarray, cols: tuple, top: float, height: float, insert: float) -> tuple:
    """Bande [r0, r1) et nombre de copies n : coutures entre rangées qui se ressemblent (la rangée qui
    suit la bande copiée doit ressembler à celle qui suit la bande d'origine), hauteur insérée proche
    de `insert`, peu de copies."""
    lab = stone[:, cols[0]:cols[1], :3].astype(float)
    z0, z1 = round(top + BAND_ZONE[0] * height), round(top + BAND_ZONE[1] * height)
    best = None
    for r0 in range(z0, z1 - MIN_BAND + 1):
        for r1 in range(r0 + MIN_BAND, z1 + 1):
            b = r1 - r0
            n = max(1, round(insert / b))
            seam = np.abs(lab[r0] - lab[r1]).mean() + np.abs(lab[r0 - 1] - lab[r1 - 1]).mean()
            cost = seam + 2.0 * abs(n * b - insert) + 6.0 * n
            if best is None or cost < best[0]:
                best = (cost, r0, r1, n)
    if best is None:
        raise ValueError("face trop basse pour y prendre une bande d'assises")
    return best[1], best[2], best[3]


def _fit(xs, ys):
    slope, intercept = np.polyfit(xs, ys, 1)
    return lambda x: intercept + slope * np.asarray(x, dtype=float)


def stretch(rgba: np.ndarray, shift: np.ndarray, target: float, face_cols: tuple, flames=(),
            points=()) -> tuple[np.ndarray, list, dict]:
    """Allonge la face d'un mur jusqu'à `target` px (du pied de la face au sommet du chaperon).

    `shift[x]` : décalage (rangées vers le bas) qui rend les assises de la colonne x horizontales ;
    `face_cols` [c0, c1) : colonnes de la face (hors chants) où mesurer ; `flames` : points [x, y] de
    flammes cuites ; `points` : autres points [x, y] (coins de pixel, ex. l'ancre au sol) à suivre, avec
    la base. Renvoie (image, [flammes…, points…] dans la nouvelle image, infos)."""
    face, lift = unshear(rgba, shift)
    h, w = face.shape[:2]
    alpha = face[..., 3] > 0
    xs = np.arange(*face_cols)
    xs = xs[alpha[:, xs].any(axis=0)]
    top = np.array([np.argmax(alpha[:, x]) for x in xs])
    bottom = np.array([h - np.argmax(alpha[::-1, x]) for x in xs])
    top_fit, bottom_fit = _fit(xs, top), _fit(xs, bottom)
    height = float(np.median(bottom - top))
    cols = np.arange(w).clip(xs.min(), xs.max())
    insert = np.round(target - (bottom_fit(cols) - top_fit(cols))).astype(int)
    if insert.max() <= 0:
        return rgba, [list(p) for p in (*flames, *points)], {"inserted": 0}
    ufl = [[x, y + int(shift[x]) + lift] for x, y in flames]
    boxes = decoration_boxes(face, ufl)
    stone = stone_only(face, boxes, (int(xs.min()), int(xs.max()) + 1))
    r0, r1, n = choose_band(stone, (int(xs.min()), int(xs.max()) + 1), float(np.median(top)), height,
                            float(np.mean(insert)))
    # Chaque colonne reçoit exactement ce qu'il faut pour atteindre `target` : la dernière copie de la
    # bande est partielle de |insert − n·bande| rangées (le choix de la bande rend cet écart petit).
    band = r1 - r0
    kmax = int(insert.max())
    out = np.zeros((h + kmax, w, 4), dtype=rgba.dtype)
    for x in range(w):
        k = int(insert[x])
        rows = np.concatenate([np.arange(r1), r0 + (np.arange(k) % band), np.arange(r1, h)])
        out[kmax - k:kmax - k + len(rows), x] = stone[rows, x]
    # Décorations recollées : avec le haut si elles commencent au-dessus de la bande, sinon avec la base.
    for b0, b1, c0, c1 in boxes:
        k = int(insert[(c0 + c1) // 2])
        dy = kmax - k + (k if b0 >= r1 else 0)
        patch = face[b0:b1, c0:c1]
        mask = patch[..., 3] > 0
        out[b0 + dy:b1 + dy, c0:c1][mask] = patch[mask]

    def move(x, y, with_base):
        xc = int(np.clip(x, 0, w - 1))
        yu = y + int(shift[xc]) + lift
        k = int(insert[xc])
        in_box = next((b for b in boxes if b[0] <= yu < b[1] and b[2] <= x < b[3]), None)
        if in_box is not None:
            k_box = int(insert[(in_box[2] + in_box[3]) // 2])
            return x, yu + kmax - k_box + (k_box if in_box[0] >= r1 else 0)
        return x, yu + kmax - k + (k if with_base or yu >= r1 else 0)

    moved = [move(x, y, False) for x, y in flames] + [move(x, y, True) for x, y in points]
    # Remise en pente : colonne x remontée de son décalage.
    top_shift = int(shift.max())
    back = np.zeros((out.shape[0] + top_shift - int(shift.min()), w, 4), dtype=rgba.dtype)
    for x in range(w):
        s = top_shift - int(shift[x])
        back[s:s + out.shape[0], x] = out[:, x]
    rows = np.nonzero(back[..., 3].any(axis=1))[0]
    back = back[rows.min():rows.max() + 1]
    final = [[x, y + top_shift - int(shift[int(np.clip(x, 0, w - 1))]) - lift - int(rows.min())] for x, y in moved]
    return back, final, {"inserted": float(np.mean(insert)), "band": [r0, r1], "copies": n,
                         "boxes": boxes, "height_before": height}
