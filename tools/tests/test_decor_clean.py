import io
import json

import numpy as np
import pytest
from PIL import Image

from pixel.decor_clean import DecorMeta, PixelGridError, clean_decor, detect_pixel_size, main
from pixel.palette import srgb_to_oklab, load_palette

MAGENTA = (255, 0, 255)


def spread_palette(n=12) -> np.ndarray:
    """n couleurs de palette bien séparées (farthest-point en OKLab) : deux couleurs de palette
    voisines (ΔE ~ 0,03) ne survivent pas à un JPEG q80, ce qui est une limite des données, pas
    du nettoyage ; le motif de test n'utilise donc que des couleurs que le JPEG laisse distinctes."""
    pal = load_palette()
    lab = srgb_to_oklab(pal)
    chosen = [0]
    while len(chosen) < n:
        gap = np.sqrt(((lab[:, None] - lab[chosen][None]) ** 2).sum(-1)).min(axis=1)
        chosen.append(int(gap.argmax()))
    return pal[chosen]


def make_motif(w=40, h=30, seed=1) -> np.ndarray:
    """Motif d'art (h, w, 3) en couleurs de palette, par blocs 2×2 pour ressembler à du décor."""
    rng = np.random.default_rng(seed)
    pal = spread_palette()
    small = rng.integers(0, len(pal), size=((h + 1) // 2, (w + 1) // 2))
    idx = np.kron(small, np.ones((2, 2), dtype=int))[:h, :w]
    return pal[idx]


def make_dirty(scale=3.5, motif=None, offset=(31, 17), canvas=(220, 180), quality=80) -> Image.Image:
    """Motif agrandi SANS interpolation, la cellule i commençant à floor(i*scale), posé sur du
    magenta, puis compressé en JPEG (bruit, bavures de chroma autour du bord)."""
    motif = make_motif() if motif is None else motif
    h, w = motif.shape[:2]

    def cells(n):
        bounds = np.floor(np.arange(n + 1) * scale).astype(int)
        return np.searchsorted(bounds, np.arange(bounds[-1]), side="right") - 1

    big = motif[cells(h)][:, cells(w)]
    img = Image.new("RGB", canvas, MAGENTA)
    img.paste(Image.fromarray(big), offset)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality)
    buf.seek(0)
    return Image.open(buf).convert("RGBA")


def save(img: Image.Image, tmp_path, name="in.png"):
    path = tmp_path / name
    img.save(path)
    return path


def only_palette_colors(arr: np.ndarray) -> bool:
    pal = {tuple(int(v) for v in c) for c in load_palette()}
    alpha = arr[..., 3]
    if not np.isin(alpha, (0, 255)).all():
        return False
    return all(tuple(int(v) for v in px[:3]) in pal for px in arr[alpha == 255])


def test_detects_non_integer_pixel_size():
    assert abs(detect_pixel_size(make_dirty(scale=3.5)) - 3.5) < 0.25


@pytest.mark.parametrize("scale", [3.0, 4.0, 4.5])
def test_detects_other_pixel_sizes(scale):
    assert abs(detect_pixel_size(make_dirty(scale=scale)) - scale) < 0.25


def test_clean_recovers_art_size_palette_and_transparency(tmp_path):
    meta = clean_decor(save(make_dirty(scale=3.5), tmp_path), tmp_path / "o.png", load_palette())
    out = np.array(Image.open(tmp_path / "o.png"))
    assert (meta.width, meta.height) == (40, 30)  # après détourage
    assert out.shape == (30, 40, 4)
    assert (out[..., 3] == 255).all()  # recadré : le fond ne reste que hors du résultat
    assert only_palette_colors(out)


@pytest.mark.parametrize("quality, min_match", [(95, 0.9), (80, 0.75)])
def test_clean_reproduces_the_original_art(tmp_path, quality, min_match):
    # À q80 (4:2:0), le bruit de JPEG fait basculer certaines cellules vers une couleur de palette
    # voisine : on exige seulement que la grille et la majorité des couleurs soient retrouvées.
    motif = make_motif()
    clean_decor(save(make_dirty(scale=3.5, motif=motif, quality=quality), tmp_path), tmp_path / "o.png", load_palette())
    out = np.array(Image.open(tmp_path / "o.png"))
    assert out.shape[:2] == motif.shape[:2]
    assert (out[..., 3] == 255).all()
    assert (out[..., :3] == motif).all(axis=2).mean() > min_match


def test_magenta_background_and_fringe_become_transparent(tmp_path):
    # motif aux coins vides : le fond (et ses bavures roses de JPEG) doit sortir transparent
    motif = make_motif()
    img = make_dirty(scale=3.5, motif=motif, canvas=(220, 180))
    arr = np.array(img)
    arr[:5, :, :3] = (255, 40, 235)  # bande rose pâle type bavure anti-crénelée
    path = save(Image.fromarray(arr), tmp_path)
    meta = clean_decor(path, tmp_path / "o.png", load_palette())
    out = np.array(Image.open(tmp_path / "o.png"))
    assert (meta.width, meta.height) == (40, 30)
    assert out[..., 3].min() == 255  # recadrage : plus aucun fond dans le résultat


def test_transparent_corners_when_art_is_not_rectangular(tmp_path):
    motif = make_motif()
    big = np.array(make_dirty(scale=3.5, motif=motif))
    # troue le coin haut-gauche de l'art (cellules 0..5 × 0..5) avec du magenta
    y0, x0 = 17, 31
    big[y0 : y0 + 20, x0 : x0 + 20, :3] = MAGENTA
    meta = clean_decor(save(Image.fromarray(big), tmp_path), tmp_path / "o.png", load_palette())
    out = np.array(Image.open(tmp_path / "o.png"))
    assert (meta.width, meta.height) == (40, 30)
    assert out[0, 0, 3] == 0
    assert out[-1, -1, 3] == 255
    assert only_palette_colors(out)


def test_anchor_is_middle_of_last_opaque_row(tmp_path):
    motif = make_motif()
    big = np.array(make_dirty(scale=3.5, motif=motif))
    # rogne le bas à gauche : la dernière ligne n'est opaque que de la colonne 10 à 29
    ys, xs = 17 + int(29 * 3.5), 31
    big[ys:, xs : xs + int(10 * 3.5), :3] = MAGENTA
    big[ys:, xs + int(30 * 3.5) :, :3] = MAGENTA
    meta = clean_decor(save(Image.fromarray(big), tmp_path), tmp_path / "o.png", load_palette())
    assert (meta.width, meta.height, meta.anchor_x, meta.anchor_y) == (40, 30, 20, 30)   # coin de pixel
    assert meta.pixel_size == pytest.approx(3.5, abs=0.05) and meta.scale == 1.0


def test_rejects_image_without_pixel_grid():
    with pytest.raises(PixelGridError):
        detect_pixel_size(Image.effect_noise((300, 300), 80).convert("RGBA"))


def test_rejects_smooth_image_without_pixel_grid():
    x = np.linspace(0, 255, 300)
    grad = np.tile(x, (300, 1)).astype(np.uint8)
    img = Image.fromarray(np.stack([grad, grad // 2, grad // 3], axis=2)).convert("RGBA")
    with pytest.raises(PixelGridError):
        detect_pixel_size(img)


def test_clean_refuses_image_without_pixel_grid(tmp_path):
    noise = Image.effect_noise((300, 300), 80).convert("RGBA")
    with pytest.raises(PixelGridError):
        clean_decor(save(noise, tmp_path), tmp_path / "o.png", load_palette())
    assert not (tmp_path / "o.png").exists()


def test_cli_writes_images_and_index_and_continues_after_refusal(tmp_path, capsys):
    good = save(make_dirty(scale=3.5), tmp_path, "mur.png")
    bad = save(Image.effect_noise((300, 300), 80).convert("RGBA"), tmp_path, "bruit.png")
    out_dir = tmp_path / "assets" / "decor"
    code = main([str(bad), str(good), "--out", str(out_dir)])
    captured = capsys.readouterr()
    assert code == 1
    assert "bruit.png" in captured.err and "refus" in captured.err.lower()
    assert (out_dir / "mur.png").exists() and not (out_dir / "bruit.png").exists()
    index = json.loads((out_dir / "index.json").read_text())
    entry = index["mur"]
    assert set(index) == {"mur"}
    assert (entry["width"], entry["height"], entry["anchor_x"], entry["anchor_y"], entry["scale"]) == (40, 30, 20, 30, 1.0)
    assert "pixel d'art détecté 3.5" in captured.out and "40×30" in captured.out


def test_cli_exit_code_zero_when_all_ok(tmp_path):
    good = save(make_dirty(scale=3.5), tmp_path, "mur.png")
    assert main([str(good), "--out", str(tmp_path / "out")]) == 0


def test_cli_merges_into_existing_index(tmp_path):
    out_dir = tmp_path / "decor"
    first = save(make_dirty(scale=3.5), tmp_path, "mur.png")
    second = save(make_dirty(scale=4.0), tmp_path, "sol.png")
    assert main([str(first), "--out", str(out_dir)]) == 0
    assert main([str(second), "--out", str(out_dir)]) == 0
    assert set(json.loads((out_dir / "index.json").read_text())) == {"mur", "sol"}
    assert main([str(first), "--out", str(out_dir)]) == 0  # relance : mise à jour, pas de doublon
    assert set(json.loads((out_dir / "index.json").read_text())) == {"mur", "sol"}


def test_scale_factor_regrids_exactly(tmp_path):
    """Facteur 2 : chaque pixel de sortie couvre exactement 2 × 2 cellules de la grille détectée et
    reprend la couleur de l'une d'elles (aucun mélange, aucun rééchantillonnage)."""
    src = save(make_dirty(scale=3.5), tmp_path)
    one = clean_decor(src, tmp_path / "x1.png", load_palette())
    two = clean_decor(src, tmp_path / "x2.png", load_palette(), scale=2)
    assert (two.width, two.height, two.scale) == (20, 15, 2) and two.pixel_size == one.pixel_size
    ref = np.array(Image.open(tmp_path / "x1.png").convert("RGBA"))[..., :3]
    out = np.array(Image.open(tmp_path / "x2.png").convert("RGBA"))[..., :3]
    best = 0.0
    for oy in (0, 1):            # le recadrage des deux sorties peut différer d'une cellule
        for ox in (0, 1):
            m = np.pad(ref, ((1, 3), (1, 3), (0, 0)), mode="edge")[1 - oy:, 1 - ox:]
            hit = np.zeros(out.shape[:2], dtype=bool)
            for a in (0, 1):
                for b in (0, 1):
                    hit |= (out == m[a:a + 2 * two.height:2, b:b + 2 * two.width:2]).all(axis=-1)
            best = max(best, hit.mean())
    assert best > 0.97


def test_cli_scale_is_recorded_reused_and_keeps_placement(tmp_path):
    out_dir = tmp_path / "decor"
    out_dir.mkdir()
    (out_dir / "index.json").write_text(json.dumps({"mur": {"width": 1, "height": 1, "anchor_x": 0,
                                                            "anchor_y": 1, "place": [15, 0]}}))
    src = save(make_dirty(scale=3.5), tmp_path, "mur.png")
    assert main([str(src), "--out", str(out_dir), "--scale", "mur=2"]) == 0
    entry = json.loads((out_dir / "index.json").read_text())["mur"]
    assert (entry["width"], entry["scale"], entry["place"]) == (20, 2, [15, 0])
    assert main([str(src), "--out", str(out_dir)]) == 0          # relance : facteur gardé
    assert json.loads((out_dir / "index.json").read_text())["mur"]["width"] == 20
    assert main([str(src), "--out", str(out_dir), "--scale", "mur=x"]) == 1


def test_cell_mode_downsamples_without_grid_detection(tmp_path):
    """`cell` : un pixel de sortie couvre `cell` pixels de l'image source, sans détection de grille
    (images refusées par la détection, ou réduites bien en dessous de leur grille d'art). Une image
    lisse (sans grille) passe, sa taille de sortie suit la boîte de l'objet / cell."""
    rng = np.random.default_rng(3)
    pal = spread_palette()
    img = Image.new("RGB", (300, 200), MAGENTA)
    blocks = pal[rng.integers(0, len(pal), size=(4, 6))]
    art = np.kron(blocks, np.ones((30, 30, 1), dtype=np.uint8)).astype(np.uint8)   # 180 × 120
    img.paste(Image.fromarray(art), (60, 40))
    src = save(img.resize((300, 200), Image.BILINEAR), tmp_path)    # bords lissés : pas de grille nette
    meta = clean_decor(src, tmp_path / "out.png", load_palette(), cell=10.0)
    assert (meta.width, meta.height) == (18, 12)
    assert meta.cell == 10.0 and meta.scale == 1.0
    with Image.open(tmp_path / "out.png") as out:
        a = np.array(out)
    assert set(np.unique(a[..., 3])) <= {0, 255}
    # Chaque bloc de 30 px source → 3 × 3 pixels de sortie de sa couleur (centre du bloc).
    for by in range(4):
        for bx in range(6):
            assert tuple(a[by * 3 + 1, bx * 3 + 1, :3]) == tuple(blocks[by, bx])


def test_cell_mode_scale_multiplies_the_cell(tmp_path):
    img = Image.new("RGB", (300, 200), MAGENTA)
    img.paste(Image.fromarray(np.full((120, 180, 3), spread_palette()[3], dtype=np.uint8)), (60, 40))
    src = save(img, tmp_path)
    meta = clean_decor(src, tmp_path / "out.png", load_palette(), scale=2.0, cell=10.0)
    assert (meta.width, meta.height) == (9, 6)


def test_flame_lights_are_centres_of_flame_clusters(tmp_path):
    """Pièce avec flammes cuites dans l'image (ruling R18) : `lights` = pixel [colonne, rangée] du cœur
    jaune le plus proche du barycentre de chaque amas de pixels de flamme."""
    from pixel.decor_clean import flame_lights
    art = np.zeros((20, 30, 4), dtype=np.uint8)
    art[..., :3], art[..., 3] = (89, 55, 41), 255
    art[1:8, 2:6, :3] = (242, 153, 54)          # flamme 1 orange…
    art[3:6, 3, :3] = (249, 227, 164)           # … à cœur jaune (colonne 3, rangées 3-5) : pixel (3, 4)
    art[10, 20:23, :3] = (250, 244, 222)        # flamme 2, tout cœur (rangée 10, colonnes 20-22) : (21, 10)
    art[14:18, 8:14, :3] = (242, 153, 54)       # pierre éclairée orange, sans cœur : ignorée
    art[16:18, 25:28, :3] = (242, 153, 54)      # reflet (tringle de bannière) : un seul pixel de cœur…
    art[17, 26, :3] = (249, 227, 164)           # … pas une flamme (MIN_FLAME_CORE)
    assert flame_lights(art) == [[3, 4], [21, 10]]


def test_cli_flames_and_cell_are_recorded(tmp_path):
    img = Image.new("RGB", (300, 200), MAGENTA)
    block = np.full((120, 180, 3), (89, 55, 41), dtype=np.uint8)
    block[20:60, 30:50] = (249, 227, 164)
    img.paste(Image.fromarray(block), (60, 40))
    src = save(img, tmp_path, "mur_test.png")
    out = tmp_path / "decor"
    assert main([str(src), "--out", str(out), "--cell", "10", "--flames", "mur_test"]) == 0
    entry = json.loads((out / "index.json").read_text())["mur_test"]
    assert entry["cell"] == 10.0 and len(entry["lights"]) == 1
    x, y = entry["lights"][0]
    assert 3 <= x <= 4 and 2 <= y <= 5                 # dans la flamme (colonnes 3-4, rangées 2-5)


def test_cell_mode_takes_the_mean_colour_not_the_majority(tmp_path):
    """Damier fin noir / crème : la couleur majoritaire serait l'une des deux ; la moyenne est un
    intermédiaire (lissage du grain source à forte réduction)."""
    pal = load_palette()
    dark, light = pal[0], pal[-1]
    yy, xx = np.mgrid[0:100, 0:100]
    board = np.where(((xx + yy) % 2 == 0)[..., None], dark, light).astype(np.uint8)
    img = Image.new("RGB", (200, 200), MAGENTA)
    img.paste(Image.fromarray(board), (50, 50))
    src = save(img, tmp_path)
    clean_decor(src, tmp_path / "out.png", load_palette(), cell=20.0)
    with Image.open(tmp_path / "out.png") as out:
        centre = tuple(np.array(out)[2, 2, :3])
    assert centre not in (tuple(dark), tuple(light))
