"""Glyph pages of the photo viewers (spec §9 "Sheets"; F10; src/behavior_pack/scripts/core/glyphs.js, core/develop.js).

    font/glyph_E2.png … glyph_F1.png  true colour (v0.2): glyph U+E200 + c for the rgb444 code c = r·256 + g·16 + b
                       (core/develop.js TC codes) — page E2 + r, glyph g·16 + b at cell (column b, row g); one pixel of
                       colour (LEVELS[r], LEVELS[g], LEVELS[b]) where LEVELS are the 16 perceptual levels of develop.js
    font/glyph_F2.png  greys (v0.2, the B/W process's fine ramp): glyph U+F200 + g = grey (g, g, g), g = 0…255; U+F200
                       is U+E200 + 4096, so every TC code c is the glyph U+E200 + c
    font/glyph_F3, F4, F6, F7, F8.png  the added colours of a P3 picture (v0.3): the five pages in this order hold the
                       1,280 colours of scripts/data/photo_palette_v1.js (rrggbb each), 256 a page; a code of
                       core/photo/palette.js is the glyph U+E200 + code here too, so its pages skip F5
    font/glyph_F5.png  v0.1 pictures (P1 snapshots): glyph U+F500 + i = one pixel of colour DISPLAY256[i]
Every page: 256x256, 16x16 cells, a solid ink 9x10 at the cell's top-left -> advance 9 + 1 = 10, line pitch 10
(FINE_ADVANCE, LINE_PITCH). Page F6 was v0.1's simple tier, retired in v0.2. No page the client leaves free (E2..F8)
is left after v0.3.

F10 (retail 1.26.70.3): 1 sheet texel = 1 GUI px, the game trims a glyph to its opaque width and adds a 1-texel gap;
line pitch 10 texels and ink taller than 10 is covered by the next line. So the ink is fully opaque, fills the whole
pitch and everything else in a cell is fully transparent (the render spike: any 10th column with alpha >= 1 widens
the advance). The stage-2 render spike drew the same pages with linear levels (17*v) and measured them pixel-exact on
retail 1.26.70.3: glyph colours render without gamma or tint. Vanilla 1.26.70.3 uses only PUA pages E0 and E1.
DISPLAY256 comes from tools/data/palettes_v1.json (written by tools/gen-data.mjs with the same colours as
src/behavior_pack/scripts/data/palettes_v1.js), the added colours from the one place that has them, the generated
script module (tools/build-photo-palette.mjs); tests/unit/rp_ui.test.mjs decodes every page and checks every cell
against develop.js (LEVELS), core/photo/palette.js (codeRgb) and the palettes.
"""
import json
import re
from pathlib import Path

from png import Img

ROOT = Path(__file__).resolve().parents[2]
PALETTES = ROOT / "tools" / "data" / "palettes_v1.json"
PHOTO_PALETTE = ROOT / "src" / "behavior_pack" / "scripts" / "data" / "photo_palette_v1.js"

SHEET = 256
CELL = 16
INK = (9, 10)  # w, h — every picture glyph
# core/develop.js LEVELS = round(255 * (k / 15) ** 1.5): the perceptual levels of an rgb444 channel (frozen)
LEVELS = (0, 4, 12, 23, 35, 49, 65, 81, 99, 119, 139, 160, 182, 206, 230, 255)
assert len(LEVELS) == 16 and all(LEVELS[k] < LEVELS[k + 1] for k in range(15))
TC_PAGE = 0xE2  # pages E2..F1 (colours), then F2 (greys)
GREY_PAGE = TC_PAGE + 16
TC_FILES = tuple(f"font/glyph_{TC_PAGE + r:02X}.png" for r in range(16))
GREY_FILE = f"font/glyph_{GREY_PAGE:02X}.png"
P1_FILE = "font/glyph_F5.png"
# core/photo/palette.js PAGES: the added colours, 256 a page in this order
EXTRA_FILES = tuple(f"font/glyph_{p:02X}.png" for p in (0xF3, 0xF4, 0xF6, 0xF7, 0xF8))
FILES = TC_FILES + (GREY_FILE, P1_FILE) + EXTRA_FILES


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


def load_photo_palette(path=PHOTO_PALETTE):
    """The added colours in their order as (r, g, b) tuples, from the module's one string of rrggbb."""
    found = re.findall(r'^export const EXTRA_HEX = "([0-9a-f]*)";$', Path(path).read_text(encoding="utf-8"), re.M)
    if len(found) != 1 or len(found[0]) != 6 * 256 * len(EXTRA_FILES):
        raise ValueError(f"{path}: expected one EXTRA_HEX of {256 * len(EXTRA_FILES)} colours")
    b = bytes.fromhex(found[0])
    return [tuple(b[i:i + 3]) for i in range(0, len(b), 3)]


def cell_origin(i):
    """Top-left texel of glyph i (0..255) on a 16x16-cell page."""
    return (i % 16) * CELL, (i // 16) * CELL


def page(colour_of):
    """A page whose glyph i is a 9x10 ink of colour_of(i)."""
    im = Img(SHEET, SHEET)
    for i in range(256):
        x, y = cell_origin(i)
        im.rect(x, y, INK[0], INK[1], colour_of(i))
    return im


def glyph_tc(r):
    """Page E2 + r: glyph g*16 + b = the rgb444 colour (r, g, b) on the perceptual levels."""
    return page(lambda i: (LEVELS[r], LEVELS[i >> 4], LEVELS[i & 15]))


def glyph_grey():
    """Page F2: glyph g = grey g."""
    return page(lambda g: (g, g, g))


def glyph_f5(display256):
    return page(lambda i: display256[i])


def build(rp):
    rp = Path(rp)
    for r in range(16):
        glyph_tc(r).png(rp / TC_FILES[r])
    glyph_grey().png(rp / GREY_FILE)
    display256, _pal16 = load_palettes()
    glyph_f5(display256).png(rp / P1_FILE)
    extra = load_photo_palette()
    for k, name in enumerate(EXTRA_FILES):
        page(lambda i, k=k: extra[256 * k + i]).png(rp / name)
