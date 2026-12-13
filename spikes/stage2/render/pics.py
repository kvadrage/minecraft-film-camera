#!/usr/bin/env python3
"""pics.py — test pictures for the v0.2 render spike (throwaway; spikes/stage2/render/FINDINGS.md).

  pics.py static <out.js> <preview_dir>
      chart (white border + 8×6 patches of 48 known 12-bit colours: the colour-error target), grad (hue × value, the
      16 grey levels, 1-px detail, a sky ramp) and synth (a procedural Minecraft-like scene) at 80×60, 120×90 and
      160×120 (+ grad 240×180 for the limit test), plus synth_old80: the same scene the way v0.1 develops it
      (COLOR128 nearest after the 4×4 Bayer dither, DITHER_AMP 32: core/develop.js) as DISPLAY256 indices for page F5.
  pics.py fromimg <in.png> <name> <out.js> <preview_dir> [crop=x,y,w,h] [append]
      a real picture (a retail screenshot crop, a capture spike PNG) at 80×60, 120×90, 160×120 (plain rounding and
      a 4×4-Bayer-dithered '_d' copy), plus <name>_old80 (v0.1 COLOR128). 'append' keeps the pictures already in out.js.
Picture kinds in the JS module: c12 = 3 hex digits per pixel (r, g, b 0..15 → glyph U+E200 + r·256 + g·16 + b);
f5 = 2 hex digits per pixel (a DISPLAY256 index → glyph U+F500 + index). The previews are the pictures as they should
look (each pixel 8×8), the reference for the colour-error measurement.
"""
import json
import math
import random
import re
import struct
import subprocess
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SIZES = [(80, 60), (120, 90), (160, 120)]
BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
DITHER_AMP = 32  # core/develop.js


def display256():
    return [tuple(c) for c in json.loads((ROOT / "tools/data/palettes_v1.json").read_text())["DISPLAY256"]]


# -- PNG -----------------------------------------------------------------------------------------------------------------
def write_png(path, w, h, rgb, k=1):
    """rgb: list of (r,g,b) 0..255, row-major; k: nearest-neighbour upscale."""
    rows = []
    for y in range(h * k):
        row = bytearray([0])
        for x in range(w * k):
            row += bytes(rgb[(y // k) * w + x // k])
        rows.append(bytes(row))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w * k, h * k, 8, 2, 0, 0, 0))
                           + chunk(b"IDAT", zlib.compress(b"".join(rows), 6)) + chunk(b"IEND", b""))


def read_scaled(path, w, h, crop=None):
    """An image cropped and box-filtered (ffmpeg 'area') to w×h → list of (r,g,b)."""
    vf = (f"crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]}," if crop else "") + f"scale={w}:{h}:flags=area"
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(path), "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         check=True, capture_output=True).stdout
    assert len(raw) == w * h * 3, (len(raw), w, h)
    return [tuple(raw[i:i + 3]) for i in range(0, len(raw), 3)]


# -- 12-bit ----------------------------------------------------------------------------------------------------------------
def quant(pix, w, dither=False):
    """8-bit pixels → 12-bit (r4, g4, b4) by rounding v / 17; dither: a 4×4 Bayer offset of ±½ step first."""
    out = []
    for i, (r, g, b) in enumerate(pix):
        o = ((BAYER4[((i // w) & 3) * 4 + (i % w & 3)] + 0.5) / 16 - 0.5) * 17 if dither else 0
        out.append(tuple(max(0, min(15, math.floor((v + o) / 17 + 0.5))) for v in (r, g, b)))
    return out


def hex12(px4):
    return "".join(f"{r:x}{g:x}{b:x}" for r, g, b in px4)


def to8(px4):
    return [(17 * r, 17 * g, 17 * b) for r, g, b in px4]


def old80(pix8, w, h, pal):
    """v0.1's colour development of 8-bit pixels: Bayer offset ±16, then the nearest COLOR128 colour via 5-bit buckets."""
    col = pal[:128]
    cache = {}
    out = []
    for i, (r, g, b) in enumerate(pix8):
        x, y = i % w, i // w
        o = ((BAYER4[((y & 3) << 2) | (x & 3)] + 0.5) / 16 - 0.5) * DITHER_AMP
        q = tuple(max(0, min(255, round(v + o))) >> 3 for v in (r, g, b))
        if q not in cache:
            c = tuple((v << 3) | 4 for v in q)
            cache[q] = min(range(128), key=lambda k: sum((col[k][j] - c[j]) ** 2 for j in range(3)))
        out.append(cache[q])
    return out


# -- the test pictures ---------------------------------------------------------------------------------------------------
MC = [(8, 11, 15), (6, 10, 3), (8, 5, 3), (4, 6, 13), (14, 6, 1), (14, 13, 9), (3, 7, 2), (10, 8, 5), (6, 5, 3),
      (10, 2, 2), (15, 7, 1), (15, 12, 2), (7, 11, 1), (3, 11, 13), (7, 3, 10), (11, 4, 11), (4, 3, 2)]


def chart_colours():
    cols = [(r, g, b) for r in (0, 8, 15) for g in (0, 8, 15) for b in (0, 8, 15)]
    cols += [(v, v, v) for v in (2, 4, 6, 10, 12, 14)]
    for c in MC:
        if c not in cols:
            cols.append(c)
    return cols[:48]


def chart(w, h):
    cols = chart_colours()
    px = [(15, 15, 15)] * (w * h)
    xb = [1 + round(i * (w - 2) / 8) for i in range(9)]
    yb = [1 + round(j * (h - 2) / 6) for j in range(7)]
    for j in range(6):
        for i in range(8):
            c = cols[j * 8 + i]
            for y in range(yb[j], yb[j + 1]):
                for x in range(xb[i], xb[i + 1]):
                    px[y * w + x] = c
    patches = [{"c": cols[j * 8 + i], "x0": xb[i], "x1": xb[i + 1], "y0": yb[j], "y1": yb[j + 1]} for j in range(6) for i in range(8)]
    return px, patches


def hsv(hh, s, v):
    i = int(hh * 6) % 6
    f = hh * 6 - math.floor(hh * 6)
    p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
    return [(v, t, p), (q, v, p), (p, v, t), (p, q, v), (t, p, v), (v, p, q)][i]


def grad(w, h):
    px = []
    y1, y2 = round(h * 0.6), round(h * 0.8)
    for y in range(h):
        for x in range(w):
            if y < y1:
                v = 1.0 - 0.65 * y / max(1, y1 - 1)
                c = tuple(round(15 * a) for a in hsv(x / w, 1.0, v))
            elif y < y2:
                g = min(15, x * 16 // w)
                c = (g, g, g)
            elif x < w // 3:
                c = (15, 15, 15) if (x + y) % 2 else (0, 0, 0)
            elif x < 2 * w // 3:
                c = (15, 2, 2) if x % 2 else (2, 13, 15)
            else:
                t = (y - y2) / max(1, h - 1 - y2)
                c = tuple(round(a + (15 - a) * t) for a in (6, 10, 15))
            px.append(c)
    return px


def synth8(W=640, H=480, seed=7):
    """A procedural Minecraft-like noon scene, 8-bit, W×H (downscaled later with a box filter)."""
    rnd = random.Random(seed)
    noise = [rnd.random() for _ in range(4096)]

    def nz(x, y, s):  # blocky texture noise: 16 texels per block of size s px
        return noise[((int(x / s * 16) * 73856093) ^ (int(y / s * 16) * 19349663)) & 4095]

    px = []
    hor = 0.47 * H
    for y in range(H):
        for x in range(W):
            u, v = x / W, y / H
            if y < hor:
                t = y / hor
                c = (110 + 80 * t, 160 + 55 * t, 255)
                if (x - 0.8 * W) ** 2 + (y - 0.15 * H) ** 2 < (0.045 * W) ** 2:
                    c = (255, 250, 220)
                hill = hor - (18 + 14 * math.sin(u * 9) + 8 * math.sin(u * 23)) * H / 480
                if y > hill:
                    c = (95, 140, 110)
            else:
                d = (y - hor) / (H - hor)
                s = 8 + 60 * d
                g = nz(x, y - hor, s)
                c = (70 + 40 * g - 20 * d, 140 + 50 * g - 10 * d, 40 + 20 * g)
            # wall + pillars
            if 0.2 * W < x < 0.62 * W and 0.28 * H < y < 0.49 * H:
                g = nz(x, y, 24)
                c = (225 + 20 * g, 228 + 20 * g, 230 + 20 * g)
                cols = [(161, 39, 35), (240, 118, 19), (248, 198, 39), (112, 185, 25), (58, 175, 217), (53, 57, 157), (121, 42, 172), (189, 68, 179)]
                k = int((x - 0.22 * W) / (0.05 * W))
                if 0 <= k < 8 and (x - 0.22 * W) % (0.05 * W) < 0.03 * W and 0.33 * H < y < 0.41 * H:
                    c = tuple(a * (0.85 + 0.3 * g) for a in cols[k])
            # tree
            if 0.7 * W < x < 0.745 * W and 0.3 * H < y < 0.56 * H:
                g = nz(x, y, 20)
                c = (100 + 30 * g, 78 + 20 * g, 45 + 10 * g)
            if (x - 0.72 * W) ** 2 / (0.11 * W) ** 2 + (y - 0.22 * H) ** 2 / (0.12 * H) ** 2 < 1:
                g = nz(x, y, 16)
                c = (40 + 50 * g, 95 + 60 * g, 30 + 20 * g)
            # pools
            if 0.05 * W < x < 0.38 * W and 0.6 * H < y < 0.75 * H:
                g = nz(x, y, 30)
                c = (45 + 25 * g, 90 + 30 * g, 200 + 30 * g)
            if 0.55 * W < x < 0.85 * W and 0.62 * H < y < 0.78 * H:
                g = nz(x, y, 30)
                c = (230 + 25 * g, 110 + 90 * g, 20 + 30 * g)
            # cow
            if 0.42 * W < x < 0.52 * W and 0.5 * H < y < 0.58 * H:
                g = nz(x, y, 40)
                c = (35, 30, 28) if g < 0.55 else (235, 235, 235)
            if 0.505 * W < x < 0.54 * W and 0.48 * H < y < 0.55 * H:
                c = (60, 45, 40)
            px.append(tuple(max(0, min(255, round(a))) for a in c))
    return px


def box(pix, W, H, w, h):
    """Box filter W×H → w×h (exact area weights)."""
    out = []
    for j in range(h):
        y0, y1 = j * H / h, (j + 1) * H / h
        for i in range(w):
            x0, x1 = i * W / w, (i + 1) * W / w
            acc, area = [0.0, 0.0, 0.0], 0.0
            for y in range(int(y0), min(H, math.ceil(y1))):
                wy = min(y + 1, y1) - max(y, y0)
                for x in range(int(x0), min(W, math.ceil(x1))):
                    wx = min(x + 1, x1) - max(x, x0)
                    a = wx * wy
                    p = pix[y * W + x]
                    acc[0] += p[0] * a
                    acc[1] += p[1] * a
                    acc[2] += p[2] * a
                    area += a
            out.append(tuple(round(v / area) for v in acc))
    return out


# -- output --------------------------------------------------------------------------------------------------------------
def load_js(path):
    p = Path(path)
    if not p.exists():
        return {}
    m = re.search(r"export const \w+ = (\{.*\});", p.read_text(encoding="utf-8"), re.S)
    return json.loads(m.group(1)) if m else {}


def save_js(path, pics, const="PICS"):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text("// GENERATED by spikes/stage2/render/pics.py — test pictures (c12: 3 hex/pixel, f5: 2 hex/pixel)\n"
                          f"export const {const} = " + json.dumps(pics, separators=(",", ":")) + ";\n", encoding="utf-8")


def add_c12(pics, prev, name, w, h, px4):
    pics[name] = {"w": w, "h": h, "kind": "c12", "data": hex12(px4)}
    write_png(Path(prev) / f"{name}.png", w, h, to8(px4), k=max(1, 640 // w))


def add_f5(pics, prev, name, w, h, idx, pal):
    pics[name] = {"w": w, "h": h, "kind": "f5", "data": "".join(f"{i:02x}" for i in idx)}
    write_png(Path(prev) / f"{name}.png", w, h, [pal[i] for i in idx], k=max(1, 640 // w))


def main():
    cmd = sys.argv[1]
    pal = display256()
    if cmd == "static":
        out, prev = sys.argv[2], sys.argv[3]
        pics, meta = {}, {}
        s8 = synth8()
        for w, h in SIZES:
            px, patches = chart(w, h)
            add_c12(pics, prev, f"chart{w}", w, h, px)
            meta[f"chart{w}"] = patches
            add_c12(pics, prev, f"grad{w}", w, h, grad(w, h))
            add_c12(pics, prev, f"synth{w}", w, h, quant(box(s8, 640, 480, w, h), w))
        add_c12(pics, prev, "grad240", 240, 180, grad(240, 180))
        add_f5(pics, prev, "synth_old80", 80, 60, old80(box(s8, 640, 480, 80, 60), 80, 60, pal), pal)
        save_js(out, pics)
        Path(prev, "chart_patches.json").write_text(json.dumps(meta))
        print(f"static pictures: {', '.join(f'{k} {v['w']}x{v['h']}' for k, v in pics.items())}")
    elif cmd == "fromimg":
        src, name, out, prev = sys.argv[2:6]
        rest = sys.argv[6:]
        crop = next((tuple(int(v) for v in a[5:].split(",")) for a in rest if a.startswith("crop=")), None)
        pics = load_js(out) if "append" in rest else {}
        for w, h in SIZES:
            p8 = read_scaled(src, w, h, crop)
            add_c12(pics, prev, f"{name}{w}", w, h, quant(p8, w))
            add_c12(pics, prev, f"{name}{w}_d", w, h, quant(p8, w, dither=True))
            write_png(Path(prev) / f"{name}{w}_src8.png", w, h, p8, k=max(1, 640 // w))
        p8 = read_scaled(src, 80, 60, crop)
        add_f5(pics, prev, f"{name}_old80", 80, 60, old80(p8, 80, 60, pal), pal)
        save_js(out, pics, "DYN")
        print(f"{name}: {', '.join(k for k in pics)}")
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
