#!/usr/bin/env python3
"""Analyse what the retail client actually played: the emulator's screen recording carries the guest audio (Vorbis,
44.1 kHz stereo). Pure Python + ffmpeg for the decode.

  python3 emu_analyse.py <recording.webm|decoded.wav> <scene-log.txt> <wav_dir> <out_prefix>

<scene-log.txt>: the scene server's log with the probe's `FILMCAM_S {"seq":"emu",…}` lines (one per step, with the
server's Date.now()). <wav_dir>: synth_shutter.py's WAVs (templates). Writes <out_prefix>.json (per step: onset, L/R
level, presence, the envelope match against every template), <out_prefix>.txt (a table) and <out_prefix>.png (the
recording's L/R envelopes with the step numbers).

Alignment: step 0 is a vanilla click at the player; its onset in the recording (the first event 20 dB over the noise
floor) anchors the server timestamps; each later step is searched ±250 ms around its predicted time (the template
match for our sounds, the energy onset otherwise).
"""
import json
import math
import os
import re
import struct
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from codec_check import read_wav  # noqa: E402
from plots import Img  # noqa: E402

FF = "/opt/homebrew/bin/ffmpeg"
TEMPLATES = {"A": "shutter_a_classic", "A2": "shutter_a_classic_t2", "A3": "shutter_a_classic_t3",
             "B": "shutter_b_crisp", "B2": "shutter_b_crisp_t2", "B3": "shutter_b_crisp_t3",
             "C": "shutter_c_heavy", "C2": "shutter_c_heavy_t2", "C3": "shutter_c_heavy_t3",
             "LEVER": "winder_lever", "LEVER2": "winder_lever_t2", "LEVER3": "winder_lever_t3",
             "MOTOR": "winder_motor", "MOTOR2": "winder_motor_t2", "MOTOR3": "winder_motor_t3"}
WIN_MS = 150  # measurement window after an onset


def env_db(x, sr, ms_from=0.0, ms_to=None):
    """1-ms RMS envelope in dB."""
    out = []
    n = len(x)
    ms_to = ms_to if ms_to is not None else n * 1000.0 / sr
    t = ms_from
    while t < ms_to:
        a, b = int(round(t * sr / 1000)), int(round((t + 1) * sr / 1000))
        a, b = max(0, a), min(n, b)
        if b <= a:
            out.append(-120.0)
        else:
            s = sum(v * v for v in x[a:b]) / (b - a)
            out.append(10 * math.log10(s + 1e-14))
        t += 1.0
    return out


def pearson(a, b):
    n = min(len(a), len(b))
    if n < 5:
        return 0.0
    a, b = a[:n], b[:n]
    ma, mb = sum(a) / n, sum(b) / n
    sa = math.sqrt(sum((v - ma) ** 2 for v in a))
    sb = math.sqrt(sum((v - mb) ** 2 for v in b))
    if sa == 0 or sb == 0:
        return 0.0
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (sa * sb)


def clamp_floor(e, rng=45.0):
    top = max(e)
    return [max(v, top - rng) for v in e]


def main():
    rec, log, wav_dir, prefix = sys.argv[1:5]
    if rec.endswith(".webm"):
        dec = prefix + ".rec.wav"
        subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", "-i", rec, "-vn", "-c:a", "pcm_f32le", dec],
                       check=True)
        rec = dec
    sr, chans = read_wav(rec)
    L, R = chans[0], chans[1] if len(chans) > 1 else chans[0]
    mono = [(a + b) / 2 for a, b in zip(L, R)]
    eL, eR, eM = env_db(L, sr), env_db(R, sr), env_db(mono, sr)
    floor = sorted(eM)[len(eM) // 4]  # the quiet quartile
    steps = []
    for line in open(log, encoding="utf-8", errors="replace"):
        m = re.search(r'FILMCAM_S (\{"seq":\s*"emu".*\})\s*$', line)
        if m:
            steps.append(json.loads(m.group(1)))
    steps.sort(key=lambda s: s["i"])
    if not steps:
        sys.exit("no FILMCAM_S seq lines in the log")
    # templates (1-ms envelopes of the source files, clamped 45 dB under their peak)
    tmpl = {}
    for k, nm in TEMPLATES.items():
        p = os.path.join(wav_dir, nm + ".wav")
        if os.path.exists(p):
            tsr, (tx,) = read_wav(p)
            tmpl[k] = clamp_floor(env_db(tx, tsr)[:WIN_MS])
    # anchor: every onset in the recording (a rise 20 dB over the floor, ≥ 300 ms after the previous one); the offset
    # that lines up the most onsets with the steps' server timestamps (±80 ms) wins — robust to a missing step (the
    # negative control, a sound past its range) and to a stray sound
    onsets, last = [], -10_000
    for i, v in enumerate(eM):
        if v > floor + 20 and i - last > 300:
            onsets.append(i)
            last = i
        elif v > floor + 20:
            last = i
    ms0 = steps[0]["ms"]
    rel = [st["ms"] - ms0 for st in steps]
    best = (-1, 0, onsets[0] if onsets else 0)
    for o in onsets[:12]:
        for k in range(min(4, len(rel))):  # the onset may belong to step 0..3
            off = o - rel[k]
            hits = sum(1 for r in rel if any(abs(off + r - x) <= 80 for x in onsets))
            err = sum(min(abs(off + r - x) for x in onsets) for r in rel if any(abs(off + r - x) <= 80 for x in onsets))
            if hits > best[0] or (hits == best[0] and err < best[1]):
                best = (hits, err, off)
    anchor = best[2]
    print(f"alignment: {best[0]}/{len(rel)} steps line up with an onset (offset {anchor} ms, {len(onsets)} onsets)")
    rows = []
    for st in steps:
        pred = anchor + (st["ms"] - ms0)
        lo, hi = max(0, pred - 250), min(len(eM) - 1, pred + 250)
        # energy onset: the first ms in the window that rises 15 dB above the window's 20th-percentile level
        seg = eM[lo:hi]
        base = sorted(seg)[len(seg) // 5] if seg else floor
        onset = next((lo + i for i, v in enumerate(seg) if v > max(base, floor) + 15), None)
        rec_m = {}
        if onset is not None:
            a = max(0, onset - 5)
            winL, winR = L[int(a * sr / 1000):int((a + WIN_MS) * sr / 1000)], R[int(a * sr / 1000):int((a + WIN_MS) * sr / 1000)]
            rl = 10 * math.log10(sum(v * v for v in winL) / max(1, len(winL)) + 1e-14)
            rr = 10 * math.log10(sum(v * v for v in winR) / max(1, len(winR)) + 1e-14)
            pk = max(max(abs(v) for v in winL), max(abs(v) for v in winR))
            # 10 ms loudest (mono)
            m10 = max(sum(10 ** (v / 10) for v in eM[t:t + 10]) / 10 for t in range(a, a + WIN_MS - 10))
            seg_env = clamp_floor(eM[a:a + WIN_MS])
            matches = {}
            for k, te in tmpl.items():
                best = max(pearson(seg_env[d:], te) for d in range(0, 21))
                matches[k] = round(best, 3)
            top = sorted(matches.items(), key=lambda kv: -kv[1])[:3]
            rec_m = {"onset_ms": onset, "late_ms": onset - pred, "L_db": round(rl, 1), "R_db": round(rr, 1),
                     "L_minus_R_db": round(rl - rr, 1), "peak_dbfs": round(20 * math.log10(pk + 1e-12), 1),
                     "max10ms_db": round(10 * math.log10(m10 + 1e-14), 1), "best_match": top}
        rows.append({"i": st["i"], "note": st["step"].get("note"), "sound": st["step"]["sound"],
                     "at": st["step"].get("at"), "ok": st["res"].get("ok"), "pred_ms": pred,
                     "present": bool(onset is not None), **rec_m})
    ref = next((r for r in rows if r["note"].startswith("A, stereo OGG")), None)
    for r in rows:
        if ref and r.get("max10ms_db") is not None and ref.get("max10ms_db") is not None:
            r["rel_to_A_ogg_db"] = round(r["max10ms_db"] - ref["max10ms_db"], 1)
    out = {"recording": os.path.basename(rec), "rate": sr, "noise_floor_db": round(floor, 1), "anchor_ms": anchor,
           "steps": rows}
    json.dump(out, open(prefix + ".json", "w"), indent=1)
    with open(prefix + ".txt", "w") as fh:
        fh.write(f"noise floor (1-ms RMS, quiet quartile) {floor:.1f} dB; anchor {anchor} ms\n")
        fh.write(f"{'i':>2} {'note':34s} {'present':7s} {'late':>5s} {'L dB':>6s} {'R dB':>6s} {'L-R':>5s} "
                 f"{'max10':>6s} {'vsA':>5s}  best envelope matches\n")
        for r in rows:
            if r["present"]:
                bm = " ".join(f"{k}:{v}" for k, v in r["best_match"])
                fh.write(f"{r['i']:2d} {r['note'][:34]:34s} {'yes':7s} {r['late_ms']:5d} {r['L_db']:6.1f} "
                         f"{r['R_db']:6.1f} {r['L_minus_R_db']:5.1f} {r['max10ms_db']:6.1f} "
                         f"{r.get('rel_to_A_ogg_db', 0):5.1f}  {bm}\n")
            else:
                fh.write(f"{r['i']:2d} {r['note'][:34]:34s} {'NO':7s}\n")
    print(open(prefix + ".txt").read())
    # picture: L (top) and R (bottom) envelopes over the whole sequence, step numbers at the predicted times
    t_end = min(len(eM), rows[-1]["pred_ms"] + 1500)
    t_beg = max(0, anchor - 500)
    scale = 0.25  # px per ms
    W, H = int((t_end - t_beg) * scale) + 80, 300
    img = Img(W, H)
    for ch, (e, y0, col) in enumerate(((eL, 20, (90, 170, 255)), (eR, 160, (255, 150, 90)))):
        img.text(4, y0, "L" if ch == 0 else "R", (230, 230, 230), 2)
        for px in range(W - 80):
            t0 = t_beg + int(px / scale)
            v = max(e[t0:t0 + int(1 / scale)] or [-120])
            hgt = int(max(0.0, min(1.0, (v - (floor - 5)) / 70)) * 110)
            img.rect(40 + px, y0 + 110 - hgt, 41 + px, y0 + 110, col)
    for r in rows:
        x = 40 + int((r["pred_ms"] - t_beg) * scale)
        img.rect(x, 0, x + 1, 14, (255, 210, 90))
        img.text(x + 2, 2, str(r["i"]), (255, 210, 90), 1)
    img.save(prefix + ".png")


if __name__ == "__main__":
    main()
