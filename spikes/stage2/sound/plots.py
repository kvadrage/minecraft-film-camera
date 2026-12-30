#!/usr/bin/env python3
"""Pictures of the synthesized sounds for the owner — pure Python (no numpy, no Pillow).

  python3 plots.py <wav_dir> <out.png> [name ...]

One panel per sound (default: the five take-1 files): a 1-ms loudness envelope (dB) with the event marks from
metrics.json, and a spectrogram (Hann 8 ms, hop 1 ms, log frequency 120 Hz–16 kHz, 70 dB range). Time runs at 3 px per
ms; grid lines every 10 ms (brighter every 50 ms) and at 250 Hz, 500 Hz, 1, 2, 4, 8, 16 kHz.
"""
import cmath
import json
import math
import os
import struct
import sys
import wave
import zlib

# ── a tiny 5×7 bitmap font (upper case, digits, a few signs) ─────────────────────────────────────────────────────────
F = {
    "A": "0E 11 11 1F 11 11 11", "B": "1E 11 11 1E 11 11 1E", "C": "0E 11 10 10 10 11 0E", "D": "1E 11 11 11 11 11 1E",
    "E": "1F 10 10 1E 10 10 1F", "F": "1F 10 10 1E 10 10 10", "G": "0E 11 10 17 11 11 0F", "H": "11 11 11 1F 11 11 11",
    "I": "0E 04 04 04 04 04 0E", "J": "07 02 02 02 02 12 0C", "K": "11 12 14 18 14 12 11", "L": "10 10 10 10 10 10 1F",
    "M": "11 1B 15 15 11 11 11", "N": "11 11 19 15 13 11 11", "O": "0E 11 11 11 11 11 0E", "P": "1E 11 11 1E 10 10 10",
    "Q": "0E 11 11 11 15 12 0D", "R": "1E 11 11 1E 14 12 11", "S": "0F 10 10 0E 01 01 1E", "T": "1F 04 04 04 04 04 04",
    "U": "11 11 11 11 11 11 0E", "V": "11 11 11 11 11 0A 04", "W": "11 11 11 15 15 15 0A", "X": "11 11 0A 04 0A 11 11",
    "Y": "11 11 0A 04 04 04 04", "Z": "1F 01 02 04 08 10 1F", "0": "0E 11 13 15 19 11 0E", "1": "04 0C 04 04 04 04 0E",
    "2": "0E 11 01 02 04 08 1F", "3": "1F 02 04 02 01 11 0E", "4": "02 06 0A 12 1F 02 02", "5": "1F 10 1E 01 01 11 0E",
    "6": "06 08 10 1E 11 11 0E", "7": "1F 01 02 04 08 08 08", "8": "0E 11 11 0E 11 11 0E", "9": "0E 11 11 0F 01 02 0C",
    ".": "00 00 00 00 00 0C 0C", ",": "00 00 00 00 0C 04 08", "-": "00 00 00 1F 00 00 00", ":": "00 0C 0C 00 0C 0C 00",
    "/": "01 01 02 04 08 10 10", "(": "02 04 08 08 08 04 02", ")": "08 04 02 02 02 04 08", " ": "00 00 00 00 00 00 00",
    "=": "00 00 1F 00 1F 00 00", "+": "00 04 04 1F 04 04 00", "%": "18 19 02 04 08 13 03", "'": "04 04 08 00 00 00 00",
    "_": "00 00 00 00 00 00 1F", "<": "02 04 08 10 08 04 02", ">": "08 04 02 01 02 04 08",
}


class Img:
    def __init__(self, w, h, bg=(14, 14, 18)):
        self.w, self.h = w, h
        self.px = [bytearray(bytes(bg) * w) for _ in range(h)]

    def set(self, x, y, c):
        if 0 <= x < self.w and 0 <= y < self.h:
            self.px[y][3 * x:3 * x + 3] = bytes(c)

    def rect(self, x0, y0, x1, y1, c):
        for y in range(max(0, y0), min(self.h, y1)):
            for x in range(max(0, x0), min(self.w, x1)):
                self.px[y][3 * x:3 * x + 3] = bytes(c)

    def text(self, x, y, s, c=(230, 230, 230), scale=2):
        for ch in s.upper():
            rows = F.get(ch, F[" "]).split()
            for ry, r in enumerate(rows):
                bits = int(r, 16)
                for rx in range(5):
                    if bits & (1 << (4 - rx)):
                        self.rect(x + rx * scale, y + ry * scale, x + (rx + 1) * scale, y + (ry + 1) * scale, c)
            x += 6 * scale
        return x

    def save(self, path):
        raw = b"".join(b"\0" + bytes(r) for r in self.px)

        def ch(t, d):
            return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
        with open(path, "wb") as fh:
            fh.write(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", self.w, self.h, 8, 2, 0, 0, 0)) +
                     ch(b"IDAT", zlib.compress(raw, 9)) + ch(b"IEND", b""))


def fft(a):
    n = len(a)
    j = 0
    for i in range(1, n):
        bit = n >> 1
        while j & bit:
            j ^= bit
            bit >>= 1
        j |= bit
        if i < j:
            a[i], a[j] = a[j], a[i]
    size = 2
    while size <= n:
        w = cmath.exp(-2j * math.pi / size)
        half = size // 2
        tw = [w ** k for k in range(half)]
        for start in range(0, n, size):
            for k in range(half):
                u = a[start + k]
                v = a[start + k + half] * tw[k]
                a[start + k] = u + v
                a[start + k + half] = u - v
        size *= 2
    return a


MAGMA = [(0.0, (0, 0, 4)), (0.15, (28, 16, 68)), (0.35, (114, 31, 129)), (0.55, (183, 55, 121)),
         (0.75, (241, 96, 93)), (0.9, (254, 175, 119)), (1.0, (252, 253, 191))]


def cmap(v):
    v = min(1.0, max(0.0, v))
    for (a, ca), (b, cb) in zip(MAGMA, MAGMA[1:]):
        if v <= b:
            t = (v - a) / (b - a)
            return tuple(int(ca[i] + (cb[i] - ca[i]) * t) for i in range(3))
    return MAGMA[-1][1]


def read_mono(path):
    with wave.open(path) as w:
        sr, n, ch = w.getframerate(), w.getnframes(), w.getnchannels()
        x = struct.unpack("<%dh" % (n * ch), w.readframes(n))
    return sr, [v / 32768.0 for v in x[::ch]]


PX_PER_MS = 3
F_LO, F_HI = 120.0, 16000.0


def panel(img, y0, title, sr, x, events, dur_ms):
    w = int(dur_ms * PX_PER_MS)
    left = 70
    img.text(left, y0, title, (240, 240, 240), 2)
    # envelope
    ey0, eh = y0 + 22, 70
    img.rect(left, ey0, left + w, ey0 + eh, (24, 24, 30))
    step = sr // 1000
    env = []
    for i in range(0, len(x) - step + 1, step):
        r = math.sqrt(sum(v * v for v in x[i:i + step]) / step)
        env.append(20 * math.log10(r + 1e-9))
    for ms, e in enumerate(env):
        hgt = int(max(0.0, min(1.0, (e + 60) / 60)) * eh)
        img.rect(left + ms * PX_PER_MS, ey0 + eh - hgt, left + (ms + 1) * PX_PER_MS, ey0 + eh, (90, 170, 255))
    for db_ in (-20, -40):
        yy = ey0 + int(-db_ / 60 * eh)
        for xx in range(left, left + w, 4):
            img.set(xx, yy, (80, 80, 90))
    img.text(4, ey0 + 2, "0 DB", (150, 150, 160), 1)
    img.text(4, ey0 + int(20 / 60 * eh) - 3, "-20", (150, 150, 160), 1)
    img.text(4, ey0 + int(40 / 60 * eh) - 3, "-40", (150, 150, 160), 1)
    for name, t in events:
        if isinstance(t, (int, float)):
            xx = left + int(t * PX_PER_MS)
            img.rect(xx - 1, ey0 - 6, xx + 2, ey0, (255, 210, 90))
    # spectrogram
    sy0, sh = ey0 + eh + 6, 200
    win, nfft = int(0.008 * sr), 1024
    hann = [0.5 - 0.5 * math.cos(2 * math.pi * i / (win - 1)) for i in range(win)]
    rows = []
    for r in range(sh):
        f = F_LO * (F_HI / F_LO) ** (1 - r / (sh - 1))
        rows.append(f * nfft / sr)
    cols = []
    pad = [0.0] * (win // 2)
    xs = pad + x + pad
    for ms in range(int(dur_ms)):
        c = ms * step
        seg = [complex(xs[c + i] * hann[i]) for i in range(win)] + [0j] * (nfft - win)
        mag = [abs(v) for v in fft(seg)[:nfft // 2 + 1]]
        col = []
        for b in rows:
            i0 = int(b)
            t = b - i0
            m = mag[i0] * (1 - t) + mag[min(i0 + 1, nfft // 2)] * t
            col.append(20 * math.log10(m / (win / 4) + 1e-9))
        cols.append(col)
    top = max(max(c) for c in cols)
    for ms, col in enumerate(cols):
        for r, v in enumerate(col):
            c = cmap((v - (top - 70)) / 70)
            for k in range(PX_PER_MS):
                img.set(left + ms * PX_PER_MS + k, sy0 + r, c)
    for fr, lab in ((250, "250"), (500, "500"), (1000, "1K"), (2000, "2K"), (4000, "4K"), (8000, "8K"), (16000, "16K")):
        r = int((1 - math.log(fr / F_LO) / math.log(F_HI / F_LO)) * (sh - 1))
        for xx in range(left, left + w, 3):
            img.set(xx, sy0 + r, (120, 120, 130))
        img.text(left - 30 if len(lab) < 3 else left - 36, sy0 + r - 3, lab, (170, 170, 180), 1)
    img.text(4, sy0 + sh // 2 - 3, "HZ", (170, 170, 180), 1)
    for ms in range(0, int(dur_ms) + 1, 10):
        xx = left + ms * PX_PER_MS
        c = (200, 200, 210) if ms % 50 == 0 else (90, 90, 100)
        img.rect(xx, sy0 + sh, xx + 1, sy0 + sh + (8 if ms % 50 == 0 else 4), c)
        if ms % 50 == 0:
            img.text(xx - 6, sy0 + sh + 10, f"{ms}", (200, 200, 210), 1)
    img.text(left + w + 14, sy0 + sh + 2, "MS", (200, 200, 210), 1)
    return sy0 + sh + 26


def main():
    wav_dir, out = sys.argv[1], sys.argv[2]
    names = sys.argv[3:] or ["shutter_a_classic", "shutter_b_crisp", "shutter_c_heavy", "winder_lever", "winder_motor"]
    meta = json.load(open(os.path.join(wav_dir, "metrics.json")))
    labels = {"shutter_a_classic": "A  CLASSIC SLR, 1/60 S", "shutter_b_crisp": "B  CRISP METAL BLADES, 1/250 S",
              "shutter_c_heavy": "C  HEAVY PRO BODY, 1/30 S", "winder_lever": "LEVER FILM ADVANCE",
              "winder_motor": "MOTOR DRIVE ADVANCE"}
    data = []
    for nm in names:
        sr, x = read_mono(os.path.join(wav_dir, nm + ".wav"))
        m = meta[nm + ".wav"]
        data.append((nm, sr, x, m))
    dur = max(m["duration_ms"] for *_, m in data)
    W = 70 + int(dur * PX_PER_MS) + 40
    H = len(data) * 336 + 10
    img = Img(W, H)
    y = 8
    for nm, sr, x, m in data:
        ev = [e for e in m["events_ms"] if isinstance(e[1], (int, float))]
        title = f"{labels.get(nm, nm.upper())}   PEAK {m['peak_dbfs']} DBFS   LOUDEST 10 MS {m['max_rms_10ms_dbfs']} DBFS"
        y = panel(img, y, title, sr, x, ev, m["duration_ms"]) + 12
    img.save(out)
    print(f"{out} {W}x{H}")


if __name__ == "__main__":
    main()
