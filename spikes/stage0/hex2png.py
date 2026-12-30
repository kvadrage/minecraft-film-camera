#!/usr/bin/env python3
"""spike-<name>.jsonl (FILMCAM_SPIKE_PART lines + the answer) -> a scaled PNG. Usage: hex2png.py in.jsonl out.png [scale]"""
import json, struct, sys, zlib
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip().startswith("{")]
answer = lines[-1]["result"]
parts = sorted((l for l in lines if "s" in l), key=lambda l: l["i"])
hexs = "".join(p["s"] for p in parts)
w, h, k = answer["w"], answer["h"], int(sys.argv[3]) if len(sys.argv) > 3 else 12
px = [tuple(int(hexs[i:i + 2], 16) for i in (n * 6, n * 6 + 2, n * 6 + 4)) for n in range(w * h)]
rows = []
for y in range(h * k):
    row = bytearray([0])
    for x in range(w * k):
        row += bytes(px[(y // k) * w + x // k])
    rows.append(bytes(row))
def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w * k, h * k, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")
open(sys.argv[2], "wb").write(png)
print(f"wrote {sys.argv[2]} ({w}x{h} x{k})")
