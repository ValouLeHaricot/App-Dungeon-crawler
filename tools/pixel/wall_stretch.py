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
# Une torche : son cœur de flamme (jaune-blanc), plus le support de fer dessous, suivi rangée par rangée
# (pixels presque noirs de la palette, dans TORCH_SIDE colonnes de part et d'autre du cœur) jusqu'à
# deux rangées sans fer, au plus TORCH_DROP fois la hauteur du cœur, et jamais sous la zone de bande
# (la plinthe et les gravats restent à leur place).
IRON_COLORS = ((0x0D, 0x08, 0x0A), (0x15, 0x14, 0x1F), (0x44, 0x1A, 0x15), (0x38, 0x29, 0x27))
TORCH_DROP = 3.0
TORCH_SIDE = 6
TORCH_GROW = 8
# Tringle d'une bannière : ses embouts dépassent la toile de ROD_SIDE colonnes sur ses ROD_ROWS
# premières rangées (boîte à part, non fusionnée : la bannière garde sa boîte étroite).
ROD_SIDE, ROD_ROWS = 5, 10
# Partie d'un amas couleur flamme gardée autour du point de flamme (x, y) : la pierre éclairée qui le
# prolonge n'est pas la torche.
FLAME_REACH = (6, 12)
# Zone de la face (fractions de sa hauteur depuis le dessus) où la bande peut être prise : sous le
# chaperon, au-dessus des gravats et de la plinthe.
BAND_ZONE = (0.3, 0.72)
# Pierre éclairée en orange vif par une torche cuite : dans les copies de la bande, elle est assombrie
# (× UNLIT, puis ramenée à la palette), sinon la lueur serait recopiée en bande lumineuse jusqu'au sol.
UNLIT = 0.62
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


def decoration_boxes(face: np.ndarray, flames=(), floor_row: int | None = None) -> list:
    """Boîtes [r0, r1, c0, c1) des décorations d'une face redressée : amas de rouges de bannière, et
    torche (cœur de flamme autour d'un point de `flames`, en coordonnées de la face, et son support).
    Aucune boîte ne descend sous `floor_row`."""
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
    core = opaque & (f[..., 0] > 0.95) & (f[..., 1] > 0.8)
    iron = opaque & np.any([(rgb == c).all(-1) for c in IRON_COLORS], axis=0)
    lit = opaque & (f[..., 0] > 0.85) & (f[..., 1] > 0.45)
    floor_row = h if floor_row is None else floor_row
    torches = []
    for x, y in flames:
        if not (0 <= y < h and 0 <= x < w):
            continue
        ys, xs = np.nonzero(core)
        near = (np.abs(xs - x) <= FLAME_REACH[0]) & (np.abs(ys - y) <= FLAME_REACH[1])
        if not near.any():
            continue
        ys, xs = ys[near], xs[near]   # le cœur seul : ni la lueur ni la pierre éclairée autour
        top, bottom = int(ys.min()), int(ys.max()) + 1
        c0, c1 = int(xs.min()) - TORCH_SIDE, int(xs.max()) + 1 + TORCH_SIDE
        limit = min(floor_row, bottom + round(TORCH_DROP * (bottom - top)))
        row, empty = bottom, 0
        while row < limit and empty < 2:
            empty = 0 if iron[row, max(0, c0):c1].any() else empty + 1
            row += 1
        r1 = max(bottom, row - empty)
        # La plaque du support peut être plus large que la flamme : la boîte s'étend aux amas de fer
        # qu'elle touche (au plus TORCH_GROW colonnes de chaque côté), sinon le bord de la plaque resterait
        # dans la pierre et serait recopié en pointillé jusqu'au sol.
        lab, _ = ndimage.label(iron[top:r1], np.ones((3, 3)))
        touched = set(np.unique(lab[:, max(0, c0):c1])) - {0}
        if touched:
            cols = np.nonzero(np.isin(lab, list(touched)).any(axis=0))[0]
            c0 = max(c0 - TORCH_GROW, min(c0, int(cols.min())))
            c1 = min(c1 + TORCH_GROW, max(c1, int(cols.max()) + 1))
        torches.append([top, r1, c0, c1])
    # Marge ; une bannière garde toute sa longueur, une torche ne descend jamais sous `floor_row`.
    boxes = [[max(0, r0 - DECOR_MARGIN), min(h, r1 + DECOR_MARGIN), max(0, c0 - DECOR_MARGIN), min(w, c1 + DECOR_MARGIN)]
             for r0, r1, c0, c1 in boxes]
    rods = [[r0, min(h, r0 + ROD_ROWS), max(0, c0 - ROD_SIDE), min(w, c1 + ROD_SIDE)] for r0, r1, c0, c1 in boxes]
    boxes += [[max(0, r0 - DECOR_MARGIN), min(h, floor_row, r1 + DECOR_MARGIN), max(0, c0 - DECOR_MARGIN), min(w, c1 + DECOR_MARGIN)]
              for r0, r1, c0, c1 in torches]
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
    return boxes + [r for r in rods if not any(b[0] <= r[0] and r[1] <= b[1] and b[2] <= r[2] and r[3] <= b[3] for b in boxes)]


def _overlaps(a, b) -> bool:
    return a[0] < b[1] and b[0] < a[1] and a[2] < b[3] and b[2] < a[3]


FILL_STRIP = 8   # largeur (colonnes) des bandes verticales de pierre recopiées dans une boîte


def stone_only(face: np.ndarray, boxes: list, cols: tuple) -> np.ndarray:
    """Copie de la face où chaque boîte de décoration est remplie de la pierre des mêmes rangées, prise
    dans des colonnes voisines, dans `cols` [c0, c1). Les boîtes sont remplies par bandes verticales de
    FILL_STRIP colonnes, chacune copiée depuis la source la plus proche qui ne touche aucun pixel encore
    à remplir : une large boîte (torche et sa lueur) se remplit de proche en proche depuis la pierre
    nue, même entourée d'autres décorations. Une boîte impossible à remplir lève ValueError (sa
    décoration serait recopiée à chaque bande)."""
    out = face.copy()
    todo = np.zeros(face.shape[:2], dtype=bool)
    for r0, r1, c0, c1 in boxes:
        todo[r0:r1, c0:c1] = True
    span = cols[1] - cols[0]

    def fill(r0, r1, c0, c1) -> bool:
        for p in sorted(range(-span, span + 1), key=lambda p: (abs(p), p > 0)):
            if abs(p) < c1 - c0 or c0 + p < cols[0] or c1 + p > cols[1] or todo[r0:r1, c0 + p:c1 + p].any():
                continue
            out[r0:r1, c0:c1] = out[r0:r1, c0 + p:c1 + p]
            todo[r0:r1, c0:c1] = False
            return True
        return False

    # D'un bloc d'abord (la pierre recopiée garde son appareil) ; par bandes en dernier recours.
    pending = sorted(boxes, key=lambda b: b[3] - b[2])
    while pending:
        if any(fill(*b) and not pending.remove(b) for b in list(pending)):
            continue
        strips = [[b[0], b[1], x, min(b[3], x + FILL_STRIP)] for b in pending for x in range(b[2], b[3], FILL_STRIP)]
        while strips:
            done = [s_ for s_ in strips if fill(*s_)]
            if not done:
                raise ValueError(f"décoration {pending[0]} : pas de pierre voisine pour la remplacer")
            strips = [s_ for s_ in strips if s_ not in done]
        pending = []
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


def unlit(img: np.ndarray) -> np.ndarray:
    """Copie où la pierre éclairée en orange vif (lueur cuite d'une torche) est assombrie et ramenée à
    la couleur de palette la plus proche."""
    from .palette import load_palette
    palette = load_palette().astype(float)
    rgb = img[..., :3].astype(float)
    lit = (img[..., 3] > 0) & (rgb[..., 0] >= 0.78 * 255) & (rgb[..., 1] > 0.38 * 255) & (rgb[..., 0] > 1.6 * rgb[..., 2])
    out = img.copy()
    if lit.any():
        dark = rgb[lit] * UNLIT
        out[lit, :3] = palette[np.argmin(((dark[:, None] - palette[None]) ** 2).sum(-1), axis=1)].astype(img.dtype)
    return out


def _fit(xs, ys):
    slope, intercept = np.polyfit(xs, ys, 1)
    return lambda x: intercept + slope * np.asarray(x, dtype=float)


def stretch(rgba: np.ndarray, shift: np.ndarray, target: float, face_cols: tuple, flames=(),
            points=(), decorations: bool = True) -> tuple[np.ndarray, list, dict]:
    """Allonge la face d'un mur jusqu'à `target` px (du pied de la face au sommet du chaperon).

    `shift[x]` : décalage (rangées vers le bas) qui rend les assises de la colonne x horizontales ;
    `face_cols` [c0, c1) : colonnes de la face (hors chants) où mesurer ; `flames` : points [x, y] de
    flammes cuites ; `points` : autres points [x, y] (coins de pixel, ex. l'ancre au sol) à suivre, avec
    la base ; `decorations=False` : mur nu (décorations remplacées par la pierre voisine, pas recollées).
    Renvoie (image, [flammes…, points…] dans la nouvelle image, infos)."""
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
    floor_row = round(float(np.median(top)) + BAND_ZONE[1] * height)
    boxes = decoration_boxes(face, ufl, floor_row)
    stone = stone_only(face, boxes, (int(xs.min()), int(xs.max()) + 1))
    r0, r1, n = choose_band(stone, (int(xs.min()), int(xs.max()) + 1), float(np.median(top)), height,
                            float(np.mean(insert)))
    # Chaque colonne reçoit exactement ce qu'il faut pour atteindre `target` : la dernière copie de la
    # bande est partielle de |insert − n·bande| rangées (le choix de la bande rend cet écart petit).
    band = r1 - r0
    kmax = int(insert.max())
    out = np.zeros((h + kmax, w, 4), dtype=rgba.dtype)
    copies = unlit(stone)
    for x in range(w):
        k = int(insert[x])
        out[kmax - k:kmax - k + r1, x] = stone[:r1, x]
        out[kmax - k + r1:kmax + r1, x] = copies[r0 + (np.arange(k) % band), x]
        out[kmax + r1:kmax + h, x] = stone[r1:, x]
    # Décorations recollées : avec le haut si elles commencent au-dessus de la bande, sinon avec la base.
    for b0, b1, c0, c1 in (boxes if decorations else []):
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
