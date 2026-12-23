"""Rendu des calques couleur + profondeur (fabrique, tâche 5).

Le rendu de la fixture est fait une seule fois par module (il coûte plusieurs secondes) ;
chaque test lit les fichiers produits.
"""
import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from factory.render import RenderSpec, render_layers
from pixel.palette import darkest, load_palette
from tests.fixtures import (
    BODY_HEIGHT, BODY_RADIUS, _cylinder_mesh, _export_only, _link, _tmp_glb, make_test_character,
    make_test_helmet, reset_scene,
)

HERO_PX = 56


def spec(out: Path, anims: list) -> RenderSpec:
    reset_scene()
    return RenderSpec(body=make_test_character(), items=[make_test_helmet()], anims=anims, out=out)


@pytest.fixture(scope="module")
def rendered(tmp_path_factory):
    out = tmp_path_factory.mktemp("rendu")
    counts = render_layers(spec(out, anims=["bend"]))
    return out, counts


def make_sunken_helmet() -> Path:
    """Casque 1 cm plus étroit que la tête, dessus au ras du crâne : sa paroi est enfoncée dans le corps
    et son dessus coïncide avec celui de la tête ; seul le biais de profondeur le fait gagner."""
    import bpy
    obj = bpy.data.objects.new("Serre", _cylinder_mesh("Serre", BODY_RADIUS - 0.01, 1.4, BODY_HEIGHT, rings=8))
    _link(obj)
    path = _tmp_glb("casque_serre.glb")
    _export_only([obj], path)
    return path


@pytest.fixture(scope="module")
def sunken(tmp_path_factory):
    out = tmp_path_factory.mktemp("rendu_serre")
    reset_scene()
    spec = RenderSpec(body=make_test_character(), items=[make_sunken_helmet()], anims=["bend"], out=out)
    return out, render_layers(spec)


def color_frames(out: Path, layer: str, anim: str = "bend", pattern: str = "*") -> list:
    """Images couleur `<dir>_<frame>.png` (sans les `.depth.png`, ruling R2), triées."""
    return sorted(p for p in (out / layer / anim).glob(f"{pattern}.png") if not p.name.endswith(".depth.png"))


def frame_path(out: Path, layer: str, direction: int, frame: int, anim: str = "bend") -> Path:
    return out / layer / anim / f"{direction}_{frame}.png"


def load(path: Path) -> Image.Image:
    with Image.open(path) as img:
        img.load()
        return img


def rgba(path: Path) -> np.ndarray:
    return np.array(load(path))


def alpha(out: Path, layer: str, direction: int = 0, frame: int = 0) -> np.ndarray:
    return rgba(frame_path(out, layer, direction, frame))[..., 3]


def depth(out: Path, layer: str, direction: int = 0, frame: int = 0) -> np.ndarray:
    img = load(frame_path(out, layer, direction, frame).with_suffix(".depth.png"))
    assert img.mode == "L"
    return np.array(img).astype(int)


def opaque_height(img: Image.Image) -> int:
    rows = np.flatnonzero((np.array(img)[..., 3] > 0).any(axis=1))
    return int(rows[-1] - rows[0] + 1)


def only_palette_colors(arr: np.ndarray) -> bool:
    pal = {tuple(int(v) for v in c) for c in load_palette()}
    opaque = arr[..., 3] == 255
    return set(np.unique(arr[..., 3])) <= {0, 255} and {tuple(int(v) for v in c) for c in arr[opaque][:, :3]} <= pal


def edge_pixels(arr: np.ndarray) -> np.ndarray:
    """Pixels opaques ayant un voisin (4-connexité) transparent ou hors image."""
    a = np.pad(arr[..., 3] > 0, 1)
    inner = a[1:-1, 1:-1]
    return inner & ~(a[:-2, 1:-1] & a[2:, 1:-1] & a[1:-1, :-2] & a[1:-1, 2:])


def outline_is_darkest(arr: np.ndarray) -> bool:
    edges = edge_pixels(arr)
    return bool(edges.any()) and bool((arr[edges][:, :3] == darkest(load_palette())).all())


def test_frame_counts_and_size(rendered):
    out, counts = rendered
    assert set(counts) == {"corps", "casque_test"}
    for layer, anims in counts.items():
        assert anims["bend"] >= 2
        assert len(color_frames(out, layer)) == 8 * anims["bend"]
    img = load(color_frames(out, "corps", pattern="0_*")[0])
    assert abs(opaque_height(img) - HERO_PX) <= 2


def test_eight_directions(rendered):
    out, _ = rendered
    assert {p.name.split("_")[0] for p in color_frames(out, "corps")} == set(map(str, range(8)))


def test_every_color_frame_has_a_depth_frame_of_the_same_size(rendered):
    out, _ = rendered
    sizes = set()
    for layer in ("corps", "casque_test"):
        for p in color_frames(out, layer):
            d = p.with_suffix(".depth.png")
            assert d.exists(), d
            sizes |= {load(p).size, load(d).size}
    assert len(sizes) == 1


def test_outline_and_palette(rendered):
    out, _ = rendered
    for layer in ("corps", "casque_test"):
        for p in color_frames(out, layer):
            arr = rgba(p)
            assert only_palette_colors(arr), p
            assert outline_is_darkest(arr), p


def test_lit_from_the_left(rendered):
    """Soleil chaud venant de la gauche : la moitié gauche du corps (face caméra) est plus claire."""
    out, _ = rendered
    arr = rgba(frame_path(out, "corps", 0, 0)).astype(float)
    inner = (arr[..., 3] > 0) & ~edge_pixels(arr.astype(np.uint8))
    lum = arr[..., :3] @ [0.2126, 0.7152, 0.0722]
    cols = np.flatnonzero(inner.any(axis=0))
    mid = (cols[0] + cols[-1]) / 2
    xs = np.arange(arr.shape[1])[None, :].repeat(arr.shape[0], 0)
    assert lum[inner & (xs < mid)].mean() > lum[inner & (xs > mid)].mean() + 10


def test_background_depth_is_zero_and_figure_depth_positive(rendered):
    out, _ = rendered
    for layer in ("corps", "casque_test"):
        a, d = alpha(out, layer), depth(out, layer)
        assert (d[a == 0] == 0).all()
        assert (d[a > 0] > 0).all()


def test_armor_wins_depth_where_overlapping(rendered):
    """Au repos, dans les 8 directions : là où casque et corps se recouvrent, le casque est devant."""
    out, _ = rendered
    for direction in range(8):
        body_d, helm_d = depth(out, "corps", direction), depth(out, "casque_test", direction)
        both = (alpha(out, "corps", direction) > 0) & (alpha(out, "casque_test", direction) > 0)
        assert both.sum() > 20
        assert (helm_d[both] >= body_d[both]).mean() > 0.98, direction


def _erode(mask: np.ndarray) -> np.ndarray:
    p = np.pad(mask, 1)
    return mask & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]


def _grow(mask: np.ndarray, radius: int) -> np.ndarray:
    p = np.pad(mask, radius)
    h, w = mask.shape
    return np.logical_or.reduce([p[radius + dy:radius + dy + h, radius + dx:radius + dx + w]
                                 for dy in range(-radius, radius + 1) for dx in range(-radius, radius + 1)])


def shallow_traversal(out: Path, piece: str, direction: int, frame: int, rim: int = 0) -> tuple:
    """(pixels où le corps passe devant la pièce de peu, pixels où les deux surfaces se recouvrent).

    Contours exclus (pas de géométrie propre), ainsi que `rim` pixels au bord de la pièce (rayons
    rasants). « De peu » : 1 à 8 niveaux (≈ 1 à 11 cm ici), loin (> 2 px) de toute zone où le corps
    est nettement devant (occultation légitime, ex. dos plié vu de derrière, dont le bord a un
    écart faible).
    """
    body_rgba = rgba(frame_path(out, "corps", direction, frame))
    piece_rgba = rgba(frame_path(out, piece, direction, frame))
    piece_surface = (piece_rgba[..., 3] > 0) & ~edge_pixels(piece_rgba)
    for _ in range(rim):
        piece_surface = _erode(piece_surface)
    surface = (body_rgba[..., 3] > 0) & ~edge_pixels(body_rgba) & piece_surface
    gap = depth(out, "corps", direction, frame) - depth(out, piece, direction, frame)
    shallow = surface & (gap > 0) & (gap <= 8) & ~_grow(surface & (gap > 8), 2)
    return int(shallow.sum()), int(surface.sum())


def test_body_does_not_poke_through_armor_during_animation(rendered):
    """Pendant `bend`, la surface du corps ne traverse pas celle du casque de peu."""
    out, counts = rendered
    for direction in range(8):
        for f in range(counts["corps"]["bend"]):
            shallow, surface = shallow_traversal(out, "casque_test", direction, f)
            assert surface > 20 and shallow <= 0.05 * surface, (direction, f, shallow, surface)


def test_sunken_armor_still_wins_thanks_to_the_bias(sunken):
    """Pièce qui traverse le corps de 1 cm (≈ 0,7 niveau) : le biais de +2 niveaux la garde devant,
    au repos comme pendant l'animation (hors bord rasant de la pièce)."""
    out, counts = sunken
    for direction in range(8):
        for f in range(counts["corps"]["bend"]):
            shallow, surface = shallow_traversal(out, "casque_serre", direction, f, rim=1)
            assert surface > 20 and shallow <= 0.05 * surface, (direction, f, shallow, surface)


def test_outline_sits_just_behind_the_pixels_it_surrounds(rendered):
    """Le contour prend la profondeur de son voisin le plus proche, reculée de 2 niveaux : il ne masque
    pas la surface d'un autre calque posée au même endroit."""
    out, _ = rendered
    arr, d = rgba(frame_path(out, "corps", 0, 0)), depth(out, "corps")
    ring = edge_pixels(arr)
    surface = np.pad(np.where((arr[..., 3] > 0) & ~ring, d, 0), 1)
    near = np.maximum.reduce([surface[:-2, 1:-1], surface[2:, 1:-1], surface[1:-1, :-2], surface[1:-1, 2:]])
    beside = ring & (near > 2)
    assert beside.sum() > 50
    assert (d[beside] <= near[beside] - 2).all() and (d[ring] >= 1).all()


def test_metadata_describes_cell_anchor_and_depth(rendered):
    out, counts = rendered
    meta = json.loads((out / "rendu.json").read_text())
    w, h = load(frame_path(out, "corps", 0, 0)).size
    assert meta["cell"] == [w, h]
    assert meta["directions"] == 8 and meta["fps"] == 12
    assert meta["anims"] == {"bend": {"frames": counts["corps"]["bend"], "loop": False}}
    assert sorted(meta["layers"]) == ["casque_test", "corps"]
    ax, ay = meta["anchor"]
    assert ax == w // 2 and 0 < ay < h
    # Au repos, face caméra : le corps est centré sur l'ancre, et ses pieds sont autour de l'ancre.
    a = alpha(out, "corps", 0, 0) > 0
    cols, rows = np.flatnonzero(a.any(axis=0)), np.flatnonzero(a.any(axis=1))
    assert abs((cols[0] + cols[-1] + 1) / 2 - ax) <= 1
    assert ay - 4 <= rows[-1] + 1 <= ay + 6


def test_direction_zero_bows_toward_camera_and_directions_turn_clockwise(rendered):
    """Le personnage de test s'incline vers l'avant (-Y Blender = +Z glTF) pendant `bend`.

    k=0 : face caméra, il s'incline vers la caméra (plus proche) ; k=4 : dos à la caméra.
    Sens horaire à l'écran : k=2 regarde vers la gauche de l'écran, k=6 vers la droite.
    """
    out, counts = rendered
    last = counts["corps"]["bend"] - 1
    near = depth(out, "corps", 0, last)[alpha(out, "corps", 0, last) > 0].mean()
    far = depth(out, "corps", 4, last)[alpha(out, "corps", 4, last) > 0].mean()
    assert near > far + 5
    ax = json.loads((out / "rendu.json").read_text())["anchor"][0]
    for direction, sign in ((2, -1), (6, 1)):
        a = alpha(out, "corps", direction, last) > 0
        top = a[: np.flatnonzero(a.any(axis=1))[0] + 10]       # la tête, en haut de l'image
        x = np.nonzero(top)[1].mean() + 0.5
        assert sign * (x - ax) > 3, (direction, x, ax)


def test_non_looping_anim_ends_on_its_final_key_pose(rendered):
    """`bend` (clés 1 → 10 à 24 i/s, 0,375 s) n'est pas une boucle : arrondi(0,375 × 12) + 1 = 5 images,
    la dernière sur la dernière clé. Les boucles (idle, walk) ne répètent pas leur dernière clé."""
    import bpy
    from factory.render import _sample_frames
    out, counts = rendered
    assert counts["corps"]["bend"] == 5
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    span = (1.0, 1.0 + 0.375 * fps)
    once = _sample_frames(span, 12, loop=False)
    assert len(once) == 5 and once[0] == span[0] and once[-1] == span[1]
    looped = _sample_frames(span, 12, loop=True)
    assert len(looped) == 4 and looped[0] == span[0] and looped[-1] < span[1]
    # La dernière image rendue montre bien la pose finale : torse plié au maximum (sommet le plus bas).
    tops = [np.flatnonzero((alpha(out, "corps", 0, f) > 0).any(axis=1))[0] for f in range(5)]
    assert tops[-1] == max(tops)


def test_equipment_depth_fits_in_8_bits():
    """Le biais d'équipement ne doit jamais faire déborder un niveau 8 bits (sinon 256 → 0 = fond)."""
    from factory.render import DEPTH_BODY_RANGE, EQUIPMENT_DEPTH_BIAS
    assert DEPTH_BODY_RANGE[1] + EQUIPMENT_DEPTH_BIAS <= 255


# --- monstres (combat, tâche 5) ----------------------------------------------------------------

@pytest.fixture(scope="module")
def monster(tmp_path_factory):
    """Personnage de test rendu comme un monstre : sans équipement, taille 1,3 × 112 px (roi de La
    Crypte), directions 0 (où la hauteur au repos est définie) et 1 (combat) seulement."""
    out = tmp_path_factory.mktemp("monstre")
    reset_scene()
    spec = RenderSpec(body=make_test_character(), items=[], anims=["bend"], hero_px=112, scale=1.3,
                      dirs=[1, 0], out=out)
    return out, render_layers(spec)


def test_monster_height_follows_crypte_scale(monster):
    """Hauteur au repos, vue en k = 0 = 112 × facteur ± 2 px."""
    out, counts = monster
    assert set(counts) == {"corps"}
    img = load(frame_path(out, "corps", 0, 0))
    assert abs(opaque_height(img) - round(112 * 1.3)) <= 2
    meta = json.loads((out / "rendu.json").read_text())
    assert meta["scale"] == 1.3 and meta["hero_px"] == 112


def test_only_requested_directions_are_rendered(monster):
    out, counts = monster
    assert {p.name.split("_")[0] for p in color_frames(out, "corps")} == {"0", "1"}
    assert len(color_frames(out, "corps")) == 2 * counts["corps"]["bend"]
    meta = json.loads((out / "rendu.json").read_text())
    assert meta["directions"] == 8 and meta["dirs"] == [0, 1]


def test_render_only_requested_directions(tmp_path):
    """Combat (tâche 2) : le chevalier n'est vu qu'en k = 5 ; `--dirs 5` ne rend que des images 5_*,
    pour le corps comme pour l'équipement, et l'atlas l'écrit (`dirs: [5]` par animation)."""
    from factory.__main__ import main
    reset_scene()
    raw = tmp_path / "rendu"
    spec5 = RenderSpec(body=make_test_character(), items=[make_test_helmet()], anims=["bend"], hero_px=24,
                       dirs=[5], out=raw)
    counts = render_layers(spec5)
    for layer in ("corps", "casque_test"):
        assert {p.name.split("_")[0] for p in color_frames(raw, layer)} == {"5"}
        assert len(color_frames(raw, layer)) == counts[layer]["bend"]
    reset_scene()
    out = tmp_path / "atlas"
    assert main(["--body", str(make_test_character()), "--items", str(make_test_helmet()), "--anims", "bend",
                 "--hero-px", "24", "--dirs", "5", "--out", str(out)]) == 0
    for layer in ("corps", "casque_test"):
        bend = json.loads((out / f"{layer}.json").read_text())["anims"]["bend"]
        assert bend["dirs"] == [5]
        assert [len(r) > 0 for r in bend["rects"]] == [k == 5 for k in range(8)]


def test_only_rerenders_one_layer_and_reframes_the_others(tmp_path):
    """`--only` : même cadrage qu'un rendu complet (toutes les pièces sont chargées), seul le calque
    demandé est rendu, identique. Si la pièce agrandit la cellule commune, les autres calques sont
    recadrés sans rendu : planche intacte, JSON identique à celui d'un rendu complet."""
    from factory.__main__ import main
    reset_scene()
    body, helmet = str(make_test_character()), str(make_test_helmet())
    out, full = tmp_path / "atlas", tmp_path / "complet"
    args = ["--body", body, "--items", helmet, "--anims", "bend", "--hero-px", "24", "--dirs", "5"]

    def files(folder):
        return {p.name: p.read_bytes() for p in folder.iterdir()}

    def run(*more):
        reset_scene()
        return main([*args, *more])

    assert run("--out", str(out)) == 0
    before = files(out)
    (out / "casque_test.png").write_bytes(b"")
    assert run("--out", str(out), "--only", "casque_test") == 0
    assert files(out) == before

    bigger = ("--fit", "casque_test=4")
    assert run("--out", str(full), *bigger) == 0
    assert run("--out", str(out), "--only", "casque_test", *bigger) == 0
    assert json.loads(files(out)["corps.json"])["cell"] != json.loads(before["corps.json"])["cell"]
    assert files(out)["corps.png"] == before["corps.png"]
    assert files(out)["corps.json"] == files(full)["corps.json"]
    assert files(out)["casque_test.png"] == files(full)["casque_test.png"]


def test_only_refuses_unknown_layers_and_other_animations(tmp_path, capsys):
    from factory.__main__ import main
    out = tmp_path / "atlas"
    args = ["--body", str(make_test_character()), "--items", str(make_test_helmet()), "--hero-px", "24",
            "--dirs", "5", "--out", str(out)]
    assert main([*args, "--anims", "bend"]) == 0
    before = {p.name: p.read_bytes() for p in out.iterdir()}
    reset_scene()
    assert main([*args, "--anims", "bend", "--only", "inconnu"]) == 1
    reset_scene()
    assert main([*args, "--anims", "bend", "--fps", "5", "--only", "casque_test"]) == 1
    assert "rendu complet nécessaire" in capsys.readouterr().err
    assert {p.name: p.read_bytes() for p in out.iterdir()} == before
