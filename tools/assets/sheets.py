"""Glyph pages of the photo viewers (spec §9 "Sheets"; F10; src/behavior_pack/scripts/core/glyphs.js).

    font/glyph_F5.png  fine tier: glyph U+F500 + i = one pixel of colour DISPLAY256[i]; 256x256, 16x16 cells, ink 9x10
                       at the cell's top-left -> advance 9 + 1 = 10, line pitch 10 (FINE_ADVANCE, LINE_PITCH)
    font/glyph_F6.png  simple tier: glyph U+F600 + pair = two stacked pixels, top PAL16[pair >> 4], bottom
                       PAL16[pair & 15]; ink 4x10 (two 4x5 pixels) at the cell's top-left -> advance 5 (SIMPLE_ADVANCE)

F10 (retail 1.26.70.3): 1 sheet texel = 1 GUI px, the game trims a glyph to its opaque width and adds a 1-texel gap;
line pitch 10 texels and ink taller than 10 is covered by the next line. So the ink is fully opaque, fills the whole
pitch and everything else in a cell is fully transparent. Only these two (rare) pages are shipped.
The colours come from tools/data/palettes_v1.json (written by tools/gen-data.mjs with the same colours as
src/behavior_pack/scripts/data/palettes_v1.js); tests/unit/rp_ui.test.mjs decodes both PNGs and checks every cell.
"""
import json
from pathlib import Path

from png import Img

ROOT = Path(__file__).resolve().parents[2]
PALETTES = ROOT / "tools" / "data" / "palettes_v1.json"

SHEET = 256
CELL = 16
F5_INK = (9, 10)  # w, h
F6_PIXEL = (4, 5)  # one of the two stacked pixels
FILES = ("font/glyph_F5.png", "font/glyph_F6.png")


def load_palettes(path=PALETTES):
    """(DISPLAY256, PAL16) as lists of (r, g, b) tuples, validated."""
    d = json.loads(Path(path).read_text(encoding="utf-8"))
    if d.get("v") != 1:
        raise ValueError(f"{path}: expected v 1")

    def colours(name, n):
        lst = d.get(name)
        if not isinstance(lst, list) or len(lst) != n:
            raise ValueError(f"{path}: {name} must hold {n} colours")
        out = []
        for c in lst:
            if not (isinstance(c, list) and len(c) == 3 and all(isinstance(v, int) and 0 <= v <= 255 for v in c)):
                raise ValueError(f"{path}: {name} has a bad colour {c!r}")
            out.append(tuple(c))
        return out

    return colours("DISPLAY256", 256), colours("PAL16", 16)


def cell_origin(i):
    """Top-left texel of glyph i (0..255) on a 16x16-cell page."""
    return (i % 16) * CELL, (i // 16) * CELL


def glyph_f5(display256):
    im = Img(SHEET, SHEET)
    for i, c in enumerate(display256):
        x, y = cell_origin(i)
        im.rect(x, y, F5_INK[0], F5_INK[1], c)
    return im


def glyph_f6(pal16):
    im = Img(SHEET, SHEET)
    pw, ph = F6_PIXEL
    for pair in range(256):
        x, y = cell_origin(pair)
        im.rect(x, y, pw, ph, pal16[pair >> 4])
        im.rect(x, y + ph, pw, ph, pal16[pair & 15])
    return im


def build(rp):
    display256, pal16 = load_palettes()
    glyph_f5(display256).png(Path(rp) / FILES[0])
    glyph_f6(pal16).png(Path(rp) / FILES[1])
