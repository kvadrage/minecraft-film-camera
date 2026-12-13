#!/usr/bin/env python3
"""timing.py NAME '<show op json>' [secs] — how long a picture form takes to open on the retail client.

Records the emulator screen (adb screenrecord → a temporary mp4 under /sdcard/Download, pulled and deleted), sends the
probe op with "mark": true (the probe flips day ↔ night in the same tick as form.show(): both packets reach the client
together), then reads every frame's timestamp and finds
  t_sky    the first frame whose sky (left edge, outside the dialog) changed brightness  = the request has arrived;
  t_frame  the first frame with the dialog's grey title bar                              = the form screen is up;
  t_pic    the first frame whose picture area holds the picture (≥ 90 % of the probe points within 40 of the
           final frame's values)                                                         = the picture is drawn.
Prints {sky_to_dialog_ms, sky_to_picture_ms} (client-side cost of the form, network excluded). Frames: 1200×540.
The emulator renders with SwiftShader (-gpu software, CPU): absolute times are pessimistic for real devices.
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAIN = Path(os.environ.get("FILMCAM_MAIN") or subprocess.run(["git", "-C", str(HERE), "worktree", "list"], capture_output=True, text=True).stdout.split()[0])
ADB = [str(MAIN / "tools/client-emu/avd.sh"), "adb"]
TMP = Path(os.environ.get("SPIKE_OUT", str(HERE / ".build"))) / "timing"
W, H = 1200, 540


def frames(mp4):
    """[(pts_seconds, rgb bytes W×H)] of every frame (variable frame rate kept)."""
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time",
                          "-of", "csv=p=0", str(mp4)], check=True, capture_output=True, text=True).stdout.split()
    pts = [float(x) for x in out if x]
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(mp4), "-vf", f"scale={W}:{H}", "-fps_mode", "passthrough",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], check=True, capture_output=True).stdout
    n = len(raw) // (W * H * 3)
    return [(pts[i] if i < len(pts) else None, raw[i * W * H * 3:(i + 1) * W * H * 3]) for i in range(n)]


def px(buf, x, y):
    o = (y * W + x) * 3
    return buf[o], buf[o + 1], buf[o + 2]


def main():
    name, op = sys.argv[1], json.loads(sys.argv[2])
    secs = int(sys.argv[3]) if len(sys.argv) > 3 else 8
    op["mark"] = True
    TMP.mkdir(parents=True, exist_ok=True)
    dev = f"/sdcard/Download/v02r_{name}.mp4"
    subprocess.run([str(HERE / "op.sh"), json.dumps({"op": "time", "t": 6000})], check=True, capture_output=True)  # start in daylight
    time.sleep(1.0)
    rec = subprocess.Popen(ADB + ["shell", "screenrecord", "--size", f"{W}x{H}", "--bit-rate", "12000000", "--time-limit", str(secs), dev])
    time.sleep(1.5)
    t_send = time.time()
    subprocess.run([str(HERE / "op.sh"), json.dumps(op)], check=True, capture_output=True)
    rec.wait()
    subprocess.run(ADB + ["shell", "input", "keyevent", "4"], check=True)  # close the form
    time.sleep(0.5)
    mp4 = TMP / f"{name}.mp4"
    subprocess.run(ADB + ["pull", dev, str(mp4)], check=True, capture_output=True)
    subprocess.run(ADB + ["shell", "rm", "-f", dev], check=True)
    fr = frames(mp4)
    # probe points: sky at the left edge; the title bar of the dialog; a 9×7 grid over the picture area
    sky = lambda b: sum(px(b, 40, 40))
    bar = lambda b: px(b, 420, 50)
    grid = [(380 + i * 440 // 8, 100 + j * 320 // 6) for i in range(9) for j in range(7)]
    last = fr[-1][1]
    s0 = sky(fr[0][1])
    t_sky = t_first = t_frame = t_pic = None
    for t, b in fr:
        if t is None:
            continue
        if t_sky is None and abs(sky(b) - s0) > 150:
            t_sky = t
        if t_sky is None:
            continue
        c = bar(b)
        if t_first is None and max(c) - min(c) <= 15 and sum(c) >= 120:
            t_first = t  # the dialog starts fading in (grey over the dark night sky)
        if t_frame is None and all(185 <= v <= 210 for v in c):
            t_frame = t  # fully faded in
        if t_pic is None and t_first is not None:
            ok = sum(1 for (x, y) in grid if max(abs(px(b, x, y)[k] - px(last, x, y)[k]) for k in range(3)) <= 40)
            if ok >= 0.9 * len(grid):
                t_pic = t
    res = {"name": name, "frames": len(fr), "fps": round(len(fr) / max(1e-6, (fr[-1][0] or 1) - (fr[0][0] or 0)), 1),
           "t_sky": t_sky, "t_first": t_first, "t_dialog": t_frame, "t_pic": t_pic,
           "sky_to_first_ms": round((t_first - t_sky) * 1000) if t_sky is not None and t_first is not None else None,
           "sky_to_dialog_ms": round((t_frame - t_sky) * 1000) if t_sky is not None and t_frame is not None else None,
           "sky_to_picture_ms": round((t_pic - t_sky) * 1000) if t_sky is not None and t_pic is not None else None,
           "send_to_sky_ms_rough": None}
    # save the frames around the events (for a look)
    for tag, t in (("sky", t_sky), ("first", t_first), ("dialog", t_frame), ("pic", t_pic)):
        if t is None:
            continue
        i = next(k for k, (tt, _) in enumerate(fr) if tt == t)
        for k in (i - 1, i):
            if 0 <= k < len(fr):
                subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                                "-i", "-", str(TMP / f"{name}-{tag}{'-prev' if k < i else ''}.png")], input=fr[k][1], check=True)
    print(json.dumps(res))


if __name__ == "__main__":
    main()
