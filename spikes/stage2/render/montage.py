#!/usr/bin/env python3
"""montage.py OUT.jpg COLS PANEL_W 'title' spec... — a captioned grid of screenshot crops for the owner (no Pillow).

spec = PATH[@x,y,w,h][^ZOOM]|caption   (crop in the source's pixels; ^ZOOM: nearest-neighbour zoom before fitting,
for close-ups of glyph seams). Every panel is fitted to PANEL_W wide; captions use the repo's 3×5 pixel font
(tools/assets/icons.py). Name-free: only in-game frames of the scene (no menus, no chat) go in.
"""
import subprocess
import sys
import zlib
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools/assets"))
import icons  # noqa: E402

BG = (34, 34, 38)
INK = (232, 232, 226)


def panel(spec, pw):
    path, _, cap = spec.partition("|")
    zoom = 1
    if "^" in path:
        path, z = path.split("^")
        zoom = int(z)
    crop = None
    if "@" in path:
        path, c = path.split("@")
        crop = [int(v) for v in c.split(",")]
    vf = []
    if crop:
        vf.append(f"crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]}")
    if zoom > 1:
        vf.append(f"scale=iw*{zoom}:ih*{zoom}:flags=neighbor")
    vf.append(f"scale={pw}:-2:flags={'neighbor' if zoom > 1 else 'area'}")
    out = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", path, "-vf", ",".join(vf), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         check=True, capture_output=True).stdout
    h = len(out) // (pw * 3)
    return pw, h, out, cap


def text(canvas, W, s, x, y, k=3):
    for ch in s:
        rows = icons._glyph(ch)
        for j, r in enumerate(rows):
            for i, c in enumerate(r):
                if c == "#":
                    for dy in range(k):
                        for dx in range(k):
                            o = ((y + j * k + dy) * W + x + i * k + dx) * 3
                            canvas[o:o + 3] = bytes(INK)
        x += (len(rows[0]) + 1) * k


def main():
    out, cols, pw, title = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
    panels = [panel(s, pw) for s in sys.argv[5:]]
    gap, cap_h, k = 12, 24, 3
    rows = [panels[i:i + cols] for i in range(0, len(panels), cols)]
    W = cols * pw + (cols + 1) * gap
    H = 40 + sum(max(p[1] for p in r) + cap_h + gap for r in rows) + gap
    canvas = bytearray(bytes(BG) * (W * H))
    text(canvas, W, title.upper(), gap, 12, k)
    y = 40
    for r in rows:
        x = gap
        for (w, h, px, cap) in r:
            text(canvas, W, cap.upper(), x, y + 4, 2 if len(cap) * 8 > w else k)
            for j in range(h):
                o = ((y + cap_h + j) * W + x) * 3
                canvas[o:o + w * 3] = px[j * w * 3:(j + 1) * w * 3]
            x += pw + gap
        y += max(p[1] for p in r) + cap_h + gap
    raw = b"".join(b"\0" + bytes(canvas[j * W * 3:(j + 1) * W * 3]) for j in range(H))

    def ch(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    png = Path(out).with_suffix(".tmp.png")
    png.write_bytes(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw, 6)) + ch(b"IEND", b""))
    subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "85", str(png), "--out", out], check=True, capture_output=True)
    png.unlink()
    print(out, f"{W}x{H}")


if __name__ == "__main__":
    main()
