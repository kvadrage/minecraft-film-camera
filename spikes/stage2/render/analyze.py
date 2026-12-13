#!/usr/bin/env python3
"""analyze.py — measurements on retail screenshots for the v0.2 render spike (throwaway; FINDINGS.md).

  analyze.py runs <shot.png> <y> [x0 x1]           colour runs along one screen row (run length, mean RGB)
  analyze.py box <shot.png>                         the picture's bounding box: the white 1-px border of a chart
  analyze.py chart <shot.png> <W> <H> [json]        a chart at W×H: the white border → per-pixel geometry; every patch's
                                                    centre sampled (5×5 screen px) vs the intended 12-bit colour; the
                                                    column/row seams inside patches (dark lines: the advance gap)
  analyze.py picture <shot.png> <W> <H> <ref.png> <box>   a picture sampled at every pixel centre inside box
                                                    "x0,y0,x1,y1" (from a chart of the same variant) vs its reference
                                                    (pics.py preview, 8 px per pixel): mean / p95 / max channel error
Screens are the emulator's 2400×1080 PNGs (adb screencap -p). ffmpeg does the decoding (rawvideo rgb24).
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load(path):
    """(w, h, bytes rgb24) of a PNG via ffmpeg."""
    probe = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                            "-of", "csv=p=0", str(path)], check=True, capture_output=True, text=True).stdout.strip()
    w, h = map(int, probe.split(","))
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(path), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         check=True, capture_output=True).stdout
    return w, h, raw


def px(img, x, y):
    w, _, raw = img
    o = (y * w + x) * 3
    return raw[o], raw[o + 1], raw[o + 2]


def runs(img, y, x0, x1, tol=12):
    out = []
    start, cur = x0, px(img, x0, y)
    for x in range(x0 + 1, x1 + 1):
        c = px(img, x, y) if x < x1 else None
        if c is None or max(abs(c[i] - cur[i]) for i in range(3)) > tol:
            out.append((start, x - start, cur))
            if c is not None:
                start, cur = x, c
    return out


def is_white(c):
    return min(c) >= 235


def column_box(img, cx):
    """(y0, y1) of the chart's white top / bottom border down column cx (see border_box), or (None, None)."""
    w, h, _ = img
    back = lambda c: max(abs(v - 20) for v in c) <= 8
    grey = lambda c: max(abs(v - 198) for v in c) <= 6
    green = lambda c: c[0] < 70 and c[1] > 100 and c[2] < 60
    col = []
    start, cur = 0, px(img, cx, 0)
    for y in range(1, h + 1):
        c = px(img, cx, y) if y < h else None
        if c is None or max(abs(c[i] - cur[i]) for i in range(3)) > 12:
            col.append((start, y - start, cur))
            if c is not None:
                start, cur = y, c
    y0 = y1 = None
    seen_bar = False
    for k, (s0, n, c) in enumerate(col):
        if grey(c) and n >= 30:
            seen_bar = True
        elif seen_bar and y0 is None and is_white(c):
            y0 = s0
        if green(c) and y0 is not None:
            for j in range(k - 1, 0, -1):
                if is_white(col[j][2]) and back(col[j + 1][2]):
                    y1 = col[j][0] + col[j][1] - 1
                    break
            break
    return y0, y1


def border_box(img, cx=None, cy=None):
    """The chart's white 1-pixel border inside the dark backing (20,20,20): on the centre row the first white run that
    follows a backing run (x0) and the last white run followed by a backing run (x1); on the centre column of that
    span the first white run below the dialog's grey title bar (y0) and the last white run before the backing run
    that precedes the first green button (y1)."""
    w, h, _ = img
    cy = cy or h // 2
    back = lambda c: max(abs(v - 20) for v in c) <= 8
    grey = lambda c: max(abs(v - 198) for v in c) <= 6
    green = lambda c: c[0] < 70 and c[1] > 100 and c[2] < 60
    rr = runs(img, cy, 0, w)
    x0 = x1 = None
    for k in range(1, len(rr)):
        if is_white(rr[k][2]) and back(rr[k - 1][2]) and x0 is None:
            x0 = rr[k][0]
        if k + 1 < len(rr) and is_white(rr[k][2]) and back(rr[k + 1][2]):
            x1 = rr[k][0] + rr[k][1] - 1
    if x0 is None or x1 is None:
        return None
    for f in ([None] if cx else [0.20 + 0.007 * k for k in range(16)]):
        y0, y1 = column_box(img, cx or int(x0 + (x1 - x0) * f))
        if y0 is not None and y1 is not None:
            break
    if y0 is None or y1 is None:
        return None
    return x0, y0, x1, y1


def chart(path, W, H, patches_json=None):
    img = load(path)
    box = border_box(img)
    if not box:
        print("no white border found")
        return None
    x0, y0, x1, y1 = box
    pw, ph = (x1 - x0 + 1) / W, (y1 - y0 + 1) / H
    meta = json.loads(Path(patches_json or HERE / ".build/pics/chart_patches.json").read_text())[f"chart{W}"]
    errs = []
    for p in meta:
        cxp = x0 + (p["x0"] + p["x1"]) / 2 * pw
        cyp = y0 + (p["y0"] + p["y1"]) / 2 * ph
        acc = [0, 0, 0]
        n = 0
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                c = px(img, int(cxp) + dx, int(cyp) + dy)
                for i in range(3):
                    acc[i] += c[i]
                n += 1
        got = tuple(round(a / n) for a in acc)
        want = tuple(17 * v for v in p["c"])
        errs.append({"want": want, "got": got, "err": max(abs(got[i] - want[i]) for i in range(3))})
    # seams: along the middle row of the first patch row, inside each patch, count dark dips
    seam_cols = 0
    total = 0
    for p in meta[:8]:
        yy = int(y0 + (p["y0"] + p["y1"]) / 2 * ph)
        xa, xb = int(x0 + p["x0"] * pw) + 3, int(x0 + p["x1"] * pw) - 3
        base = errs[meta.index(p)]["got"]
        for x in range(xa, xb):
            c = px(img, x, yy)
            total += 1
            if sum(abs(c[i] - base[i]) for i in range(3)) > 40:
                seam_cols += 1
    seam_rows = 0
    tot_r = 0
    for p in meta[::8]:
        xx = int(x0 + (p["x0"] + p["x1"]) / 2 * pw)
        ya, yb = int(y0 + p["y0"] * ph) + 3, int(y0 + p["y1"] * ph) - 3
        base = errs[meta.index(p)]["got"]
        for y in range(ya, yb):
            c = px(img, xx, y)
            tot_r += 1
            if sum(abs(c[i] - base[i]) for i in range(3)) > 40:
                seam_rows += 1
    e = sorted(x["err"] for x in errs)
    res = {"box": box, "size_px": [x1 - x0 + 1, y1 - y0 + 1], "px_per_pixel": [round(pw, 3), round(ph, 3)],
           "patch_err_max": e[-1], "patch_err_median": e[len(e) // 2], "patches_exact": sum(1 for x in e if x == 0),
           "patches_le2": sum(1 for x in e if x <= 2), "patches": len(e),
           "seam_px_fraction_x": round(seam_cols / max(1, total), 3), "seam_px_fraction_y": round(seam_rows / max(1, tot_r), 3),
           "worst": sorted(errs, key=lambda x: -x["err"])[:3]}
    print(json.dumps(res))
    return res


def picture(path, W, H, ref, boxs):
    img = load(path)
    x0, y0, x1, y1 = map(int, boxs.split(","))
    refimg = load(ref)
    rw = refimg[0] // W
    pw, ph = (x1 - x0 + 1) / W, (y1 - y0 + 1) / H
    errs = []
    for j in range(H):
        for i in range(W):
            got = px(img, int(x0 + (i + 0.65) * pw), int(y0 + (j + 0.5) * ph))  # 0.65: inside both labels' ink
            want = px(refimg, i * rw + rw // 2, j * rw + rw // 2)
            errs.append(max(abs(got[k] - want[k]) for k in range(3)))
    errs.sort()
    n = len(errs)
    print(json.dumps({"pixels": n, "mean": round(sum(errs) / n, 2), "p50": errs[n // 2], "p95": errs[int(n * 0.95)],
                      "max": errs[-1], "exact": sum(1 for e in errs if e == 0), "le4": sum(1 for e in errs if e <= 4)}))


def main():
    cmd = sys.argv[1]
    if cmd == "runs":
        img = load(sys.argv[2])
        y = int(sys.argv[3])
        x0 = int(sys.argv[4]) if len(sys.argv) > 4 else 0
        x1 = int(sys.argv[5]) if len(sys.argv) > 5 else img[0]
        for s, n, c in runs(img, y, x0, x1):
            print(f"x={s:5d} n={n:3d} rgb={c}")
    elif cmd == "box":
        print(border_box(load(sys.argv[2])))
    elif cmd == "chart":
        chart(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5] if len(sys.argv) > 5 else None)
    elif cmd == "picture":
        picture(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5], sys.argv[6])
    elif cmd != "search":
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()


def picture_search(path, W, H, ref, pitch, xr, yr):
    """Like picture(), with the picture's top-left found by search: x0 in xr, y0 in yr (ranges "a:b"), the pixel pitch
    given (screen px per picture pixel). Only fully on-screen pixels are compared."""
    img = load(path)
    refimg = load(ref)
    rw = refimg[0] // W
    want = lambda i, j: px(refimg, i * rw + rw // 2, j * rw + rw // 2)
    sw, sh, _ = img
    xa, xb = map(int, xr.split(":"))
    ya, yb = map(int, yr.split(":"))
    sample = [(i, j) for j in range(0, H, 7) for i in range(0, W, 7)]
    best = None
    for y0 in range(ya, yb + 1):
        for x0 in range(xa, xb + 1):
            ok = 0
            for i, j in sample:
                x, y = int(x0 + (i + 0.65) * pitch), int(y0 + (j + 0.5) * pitch)
                if 0 <= x < sw and 0 <= y < sh and px(img, x, y) == want(i, j):
                    ok += 1
            if best is None or ok > best[0]:
                best = (ok, x0, y0)
    _, x0, y0 = best
    errs = []
    for j in range(H):
        for i in range(W):
            x, y = int(x0 + (i + 0.65) * pitch), int(y0 + (j + 0.5) * pitch)
            if 0 <= x < sw and 0 <= y < sh:
                g, w = px(img, x, y), want(i, j)
                errs.append(max(abs(g[k] - w[k]) for k in range(3)))
    errs.sort()
    n = len(errs)
    print(json.dumps({"x0": x0, "y0": y0, "pitch": pitch, "pixels_on_screen": n, "of": W * H, "mean": round(sum(errs) / n, 2),
                      "p95": errs[int(n * 0.95)], "max": errs[-1], "exact": sum(1 for e in errs if e == 0)}))


if __name__ == "__main__" and len(sys.argv) > 1 and sys.argv[1] == "search":
    picture_search(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5], float(sys.argv[6]), sys.argv[7], sys.argv[8])
