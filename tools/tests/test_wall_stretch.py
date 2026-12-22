"""Murs allongés par répétition d'assises (pixel/wall_stretch.py, ruling R35)."""
import numpy as np
import pytest

from pixel import wall_stretch
from pixel.wall_stretch import BANNER_COLORS

STONE, MORTAR, TOP = (0x71, 0x3D, 0x25), (0x2E, 0x1A, 0x19), (0x9B, 0x60, 0x3C)
RED = BANNER_COLORS[3]


def _face(h=60, w=40, banner=True):
    """Face déjà redressée (shift nul) : chaperon de 6 rangées, assises de 6 rangées séparées par un
    joint de mortier, bannière rouge accrochée sous le chaperon (rangées 8 à 30, colonnes 24 à 32)."""
    img = np.zeros((h, w, 4), dtype=np.uint8)
    img[..., 3] = 255
    img[..., :3] = STONE
    img[::6, :, :3] = MORTAR
    for r in range(h):                       # joints verticaux décalés d'une assise à l'autre
        img[r, (r // 6 % 2) * 5::10, :3] = MORTAR
    img[:6, :, :3] = TOP
    if banner:
        img[8:30, 24:32, :3] = RED
    return img


def test_face_reaches_the_target_height_with_whole_courses():
    img = _face(banner=False)
    out, _, info = wall_stretch.stretch(img, np.zeros(40, int), 132, (0, 40))
    assert out.shape[0] == 132
    assert (out[:6, :, :3] == TOP).all(), "le chaperon reste en haut"
    assert (out[-10:] == img[-10:]).all(), "la base garde ses pixels"
    # Coutures sur des joints de mortier : chaque assise insérée fait toujours 5 rangées de pierre.
    col = (out[:, 2, :3] == MORTAR).all(-1)
    runs = np.diff(np.nonzero(col)[0])
    assert set(runs[1:-1]) <= {6}, runs


def test_banner_is_neither_repeated_nor_stretched_and_stays_under_the_coping():
    img = _face()
    out, _, info = wall_stretch.stretch(img, np.zeros(40, int), 132, (0, 40))
    red = (out[..., :3] == RED).all(-1)
    assert red.sum() == 22 * 8, "bannière recopiée ou coupée"
    rows = np.nonzero(red.any(axis=1))[0]
    assert (rows.min(), rows.max()) == (8, 29), "bannière toujours accrochée sous le chaperon"
    assert len(info["boxes"]) == 2   # toile, et embouts de la tringle


def test_baked_flame_moves_with_its_decoration():
    img = _face(banner=False)
    img[10:14, 6:9, :3] = (0xFA, 0xF4, 0xDE)          # flamme (cœur clair) sous le chaperon
    img[14:24, 7, :3] = (0x15, 0x14, 0x1F)            # support
    out, moved, _ = wall_stretch.stretch(img, np.zeros(40, int), 132, (0, 40), flames=[[7, 11]],
                                         points=[[20, 60]])
    x, y = moved[0]
    assert tuple(out[y, x, :3]) == (0xFA, 0xF4, 0xDE)
    assert moved[1] == [20, 132], "l'ancre au sol suit la base"
    assert not ((out[30:, 7, :3] == (0x15, 0x14, 0x1F)).all(-1)).any(), "support recopié dans les assises"


def test_top_becomes_parallel_to_the_base():
    """Un dessus dessiné en pente (4 rangées sur 40 colonnes) devient parallèle à la base : chaque
    colonne reçoit ce qu'il faut pour atteindre la hauteur visée (pas de dent de scie bout à bout)."""
    img = _face(banner=False)
    for x in range(40):
        img[:x // 10, x, 3] = 0
    out, _, _ = wall_stretch.stretch(img, np.zeros(40, int), 132, (0, 40))
    top = np.argmax(out[..., 3] > 0, axis=0)
    assert top.max() - top.min() <= 2   # ±1 px autour de la droite ajustée (sans correction : 4)


def test_undecorated_face_too_low_for_a_band_is_refused():
    with pytest.raises(ValueError):
        wall_stretch.stretch(_face(h=12, banner=False), np.zeros(40, int), 80, (0, 40))


PLINTH, GLOW, CORE, IRON = (0x80, 0x67, 0x5F), (0xF2, 0x99, 0x36), (0xFA, 0xF4, 0xDE), (0x15, 0x14, 0x1F)


def test_torch_with_a_tall_glow_leaves_the_plinth_at_the_base_and_its_glow_out_of_the_copies():
    """Fix 1 (C1) : une torche dont la lueur cuite descend loin sur la face ne fait remonter ni la
    plinthe ni des gravats au-dessus de la bande, et sa lueur n'est pas recopiée jusqu'au sol. Fix 2 :
    la plaque du support, plus large que la flamme, part entière avec la torche."""
    img = _face(banner=False)
    img[52:, :, :3] = PLINTH                          # plinthe (8 dernières rangées)
    img[6:50, 0:22, :3] = GLOW                        # lueur cuite très haute, jusqu'à la plinthe
    img[10:15, 6:9, :3] = CORE                        # cœur de flamme
    img[15:20, 7, :3] = IRON                          # tige
    img[20:24, 4:21, :3] = IRON                       # plaque du support, plus large que la boîte de flamme
    out, moved, info = wall_stretch.stretch(img, np.zeros(40, int), 132, (0, 40), flames=[[7, 12]])
    plinth_rows = np.nonzero((out[..., :3] == PLINTH).all(-1).any(axis=1))[0]
    assert plinth_rows.min() >= 132 - 8, f"plinthe recollée en hauteur (rangée {plinth_rows.min()})"
    r0, r1 = info["band"]
    inserted = out[r1:132 - (60 - r1)]
    assert not (inserted[..., :3] == GLOW).all(-1).any(), "lueur recopiée dans les assises"
    assert (out[..., :3] == IRON).all(-1).sum() == 4 * 17 + 5, "support recopié ou coupé (bord de plaque laissé dans la pierre)"
    x, y = moved[0]
    assert tuple(out[y, x, :3]) == CORE
    torch = next(b for b in info["boxes"] if b[0] <= 12 < b[1] and b[2] <= 7 < b[3])
    assert torch[2] <= 4 and torch[3] >= 21, f"boîte de torche {torch} : plaque coupée (colonnes 4 à 20)"


def test_banner_rod_ends_leave_with_the_banner():
    """Fix 2 : les embouts de la tringle, plus larges que la toile, partent avec la bannière (sinon un
    mur nu, sans ses décorations, garde deux embouts flottants)."""
    img = _face()
    knob = (0xC8, 0x6B, 0x2B)
    img[7, 20:36, :3] = IRON                          # tringle
    img[6:9, 20:22, :3] = knob                        # embouts, hors de la toile (colonnes 24 à 32)
    img[6:9, 34:36, :3] = knob
    out, _, _ = wall_stretch.stretch(img, np.zeros(40, int), 132, (0, 40), decorations=False)
    assert not (out[..., :3] == knob).all(-1).any(), "embout de tringle resté sur le mur nu"
    assert not (out[..., :3] == RED).all(-1).any()
