import numpy as np
from PIL import Image

from pixel.palette import CONCEPT, darkest, extract_palette, load_palette, quantize


def test_extract_palette_size_and_order():
    pal = extract_palette(CONCEPT, 32)
    assert len(pal) == 32
    lum = [0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b in pal]
    assert lum == sorted(lum)


def test_extract_palette_is_reproducible():
    assert extract_palette(CONCEPT, 8) == extract_palette(CONCEPT, 8)


def test_load_palette_shape_and_dtype():
    pal = load_palette()
    assert pal.shape == (32, 3)
    assert pal.dtype == np.uint8


def test_darkest_is_first_entry():
    pal = load_palette()
    assert darkest(pal) == tuple(int(v) for v in pal[0])


def test_quantize_only_palette_colors_and_binary_alpha():
    pal = load_palette()
    img = Image.open(CONCEPT).convert("RGBA").resize((64, 64))
    out = np.array(quantize(img, pal))
    assert set(np.unique(out[..., 3])) <= {0, 255}
    opaque = out[out[..., 3] == 255][:, :3]
    assert all(tuple(c) in {tuple(p) for p in pal} for c in np.unique(opaque, axis=0))


def test_quantize_thresholds_alpha_at_128():
    pal = load_palette()
    img = Image.new("RGBA", (2, 1))
    img.putpixel((0, 0), (200, 100, 50, 127))
    img.putpixel((1, 0), (200, 100, 50, 128))
    out = np.array(quantize(img, pal))
    assert out[0, 0, 3] == 0
    assert out[0, 1, 3] == 255


def test_quantize_picks_nearest_color_and_keeps_exact_matches():
    pal = np.array([[0, 0, 0], [255, 255, 255], [200, 30, 30]], dtype=np.uint8)
    img = Image.new("RGBA", (3, 1))
    img.putpixel((0, 0), (10, 10, 10, 255))
    img.putpixel((1, 0), (240, 250, 245, 255))
    img.putpixel((2, 0), (200, 30, 30, 255))
    out = np.array(quantize(img, pal))
    assert tuple(out[0, 0, :3]) == (0, 0, 0)
    assert tuple(out[0, 1, :3]) == (255, 255, 255)
    assert tuple(out[0, 2, :3]) == (200, 30, 30)
