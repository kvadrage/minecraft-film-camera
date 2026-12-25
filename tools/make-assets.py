#!/usr/bin/env python3
"""Generate the Film Camera art and the resource-pack JSON that goes with it — the single entry point (pure Python,
no Pillow, deterministic: a second run changes no byte; files are written only when their content differs — for a
PNG, when the decoded picture differs, so a Python with another zlib build (zlib-ng) neither fails --check nor
rewrites the committed PNGs, although its compressed bytes differ).

    python3 tools/make-assets.py            # rewrites the files below; commit them together with the generator
    python3 tools/make-assets.py --check    # writes nothing; exit 1 if a generated file is missing or differs

Modules (tools/assets/, imported after this script puts that directory first on sys.path):
  png.py       Img (put/get/blend/rect/disc/line/blit/scale/png), read_png, same_png, the output sink emit()/write_json()
  sheets.py    src/resource_pack/font/glyph_E2.png … glyph_F2.png (v0.2 true colour + greys, core/develop.js LEVELS),
               glyph_F3, F4, F6, F7, F8.png (v0.3's added colours, scripts/data/photo_palette_v1.js),
               glyph_F5.png (v0.1 P1 pictures; spec §9 "Sheets", F10; tools/data/palettes_v1.json)
  overlay.py   src/resource_pack/textures/ui/filmcam/vf_{mask,plain,night,thermal}.png   (spec §2 "Overlay", F4)
  particle.py  src/resource_pack/particles/filmcam_heat.json + textures/particle/filmcam/heat.png   (spec §5, F6)
  ui.py        src/resource_pack/ui/hud_screen.json, ui/server_form.json  (modifications only; core/ui_codes.js)
  icons.py     src/resource_pack/textures/items/filmcam/*.png, textures/blocks/filmcam/*.png, item_texture.json,
               terrain_texture.json (spec §1, §10) + the owner's contact sheet docs/p2/looks.png — the "icons" hook
This script itself draws the pack icon: src/behavior_pack/pack_icon.png and src/resource_pack/pack_icon.png (the same
512x512 picture: a 32x32 pixel-art film camera scaled x16, RGB).
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "tools" / "assets"
sys.dont_write_bytecode = True  # no tools/assets/__pycache__ in the working tree
sys.path.insert(0, str(ASSETS))

import png  # noqa: E402  (tools/assets/png.py)
import overlay  # noqa: E402
import particle  # noqa: E402
import sheets  # noqa: E402
import ui  # noqa: E402
from png import Img, mix  # noqa: E402

BP = ROOT / "src" / "behavior_pack"
RP = ROOT / "src" / "resource_pack"

# -- pack icon palette -------------------------------------------------------------------------------------
SKY_TOP = (58, 44, 92)
SKY_LOW = (236, 132, 74)
BODY = (38, 38, 44)
BODY_HI = (70, 70, 80)
LEATHER = (92, 60, 44)
LEATHER_HI = (122, 82, 58)
PLATE = (196, 198, 204)
PLATE_LO = (140, 142, 150)
LENS_RING = (24, 24, 28)
LENS_RIM = (160, 162, 170)
GLASS = (40, 70, 120)
GLASS_HI = (120, 180, 230)
RED = (210, 44, 40)
FILM = (30, 22, 18)
FILM_HOLE = (236, 210, 150)


def pack_icon():
    im = Img(32, 32)
    for y in range(32):  # sunset backdrop
        im.rect(0, y, 32, 1, mix(SKY_TOP, SKY_LOW, y / 31))
    # film strip along the bottom
    im.rect(0, 26, 32, 5, FILM)
    for x in range(1, 32, 4):
        im.rect(x, 27, 2, 1, FILM_HOLE)
        im.rect(x, 29, 2, 1, FILM_HOLE)
    # camera body: top plate, leather wrap, dark ends
    im.rect(4, 9, 24, 3, PLATE)
    im.rect(4, 11, 24, 1, PLATE_LO)
    im.rect(4, 12, 24, 11, LEATHER)
    for y in range(13, 23, 2):
        for x in range(5 + (y % 4), 27, 4):
            im.put(x, y, LEATHER_HI)
    im.rect(4, 12, 3, 11, BODY)
    im.rect(25, 12, 3, 11, BODY)
    im.rect(4, 22, 24, 1, BODY)
    # prism hump with the viewfinder window, shutter button, flash shoe
    im.rect(12, 6, 8, 3, PLATE)
    im.rect(13, 5, 6, 1, PLATE_LO)
    im.rect(14, 7, 4, 1, BODY_HI)
    im.rect(23, 7, 3, 2, RED)
    im.rect(6, 8, 4, 1, PLATE_LO)
    # lens
    im.disc(16, 17, 6.2, LENS_RING)
    im.disc(16, 17, 5.0, LENS_RIM)
    im.disc(16, 17, 4.0, LENS_RING)
    im.disc(16, 17, 3.2, GLASS)
    im.disc(14.8, 15.8, 1.2, GLASS_HI)
    im.put(17, 19, GLASS_HI)
    return im


def main(argv):
    check = "--check" in argv
    png.begin(check=check)

    # 1. pack icons (BP and RP: the same picture)
    icon = pack_icon().scale(16)
    for pack in (BP, RP):
        icon.png(pack / "pack_icon.png", rgb=True)

    # 2. glyph pages E2-F8 of the photo viewers
    sheets.build(RP)
    # 3. viewfinder overlay textures
    overlay.build(RP)
    # 4. thermal marker particle
    particle.build(RP)
    # 5. JSON UI modifications (they name the overlay textures above)
    ui.build(RP)

    # 6. ===== HOOK "icons" — item icons, block textures, item/terrain atlases (tools/assets/icons.py) =====
    #    icons.build(rp) and icons.contact_sheet(path) write through png.emit / Img.png / png.write_json like the
    #    steps above, so --check and the "only changed files are written" rule cover them too.
    import icons  # noqa: E402

    icons.build(RP)
    icons.contact_sheet(ROOT / "docs" / "p2" / "looks.png")
    # ===== end of HOOK "icons" =====

    files = png.report()
    changed = [(p, s) for p, s in files if s != "same"]
    for p, s in changed:
        shown = p.relative_to(ROOT) if p.is_relative_to(ROOT) else p
        print(f"{'would ' if check else ''}{'write' if s == 'new' else 'update'} {shown}")
    if check:
        print(f"{len(files)} generated files, {len(changed)} out of date")
        return 1 if changed else 0
    print(f"{len(files)} generated files, {len(changed)} written")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
