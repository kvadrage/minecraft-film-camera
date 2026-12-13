#!/usr/bin/env python3
"""Generate Film Camera art (pure Python, no Pillow).

    python3 tools/make-assets.py        # rewrites the files below; commit them together with this script

Writes:
  src/behavior_pack/pack_icon.png and src/resource_pack/pack_icon.png  (the same 512x512 picture: a 32x32
                                                                         pixel-art film camera scaled x16)
Item icons, block textures and the photo glyph sheets will be added here when those items exist.
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


# -- a tiny RGBA image + PNG writer ------------------------------------------------------------------
class Img:
    def __init__(self, w, h, fill=(0, 0, 0, 0)):
        self.w, self.h = w, h
        self.px = [[fill] * w for _ in range(h)]

    def put(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][x] = c if len(c) == 4 else (*c, 255)

    def rect(self, x, y, w, h, c):
        for j in range(y, y + h):
            for i in range(x, x + w):
                self.put(i, j, c)

    def disc(self, cx, cy, r, c):
        for j in range(int(cy - r - 1), int(cy + r + 2)):
            for i in range(int(cx - r - 1), int(cx + r + 2)):
                if (i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2 <= r * r:
                    self.put(i, j, c)

    def scaled(self, k):
        out = Img(self.w * k, self.h * k)
        out.px = [[self.px[y // k][x // k] for x in range(self.w * k)] for y in range(self.h * k)]
        return out

    def png(self, path, rgb=False):
        rows = []
        for row in self.px:
            line = bytearray([0])
            for c in row:
                line += bytes(c[:3] if rgb else c)
            rows.append(bytes(line))
        raw = b"".join(rows)

        def chunk(tag, data):
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

        color_type = 2 if rgb else 6
        ihdr = struct.pack(">IIBBBBB", self.w, self.h, 8, color_type, 0, 0, 0)
        data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_bytes(data)


def mix(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)) + (255,)


# -- palette -------------------------------------------------------------------------------------------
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


def main():
    icon = pack_icon().scaled(16)
    for pack in ("behavior_pack", "resource_pack"):
        icon.png(ROOT / "src" / pack / "pack_icon.png", rgb=True)
    print("wrote src/{behavior_pack,resource_pack}/pack_icon.png (512x512)")


if __name__ == "__main__":
    main()
