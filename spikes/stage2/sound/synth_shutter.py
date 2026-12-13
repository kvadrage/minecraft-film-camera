#!/usr/bin/env python3
"""Film Camera v0.2 spike (wish 4) — ORIGINAL analog-SLR shutter and film-advance sounds, synthesized from scratch.

Pure Python, standard library only (no numpy, no samples, nothing downloaded). Deterministic: the same seeds give
byte-identical WAVs. Physical model, per event (mirror slap, curtain stops, mirror return, ratchet clicks):
  * an excitation — a very short noise burst (the metal-on-metal impact) and a smooth half-sine "push" (the body),
  * a bank of damped two-pole resonators (modal synthesis): metallic modes 1.5–9.4 kHz with 2–22 ms decay plus a
    "cloud" of 10 short random modes 1.5–8 kHz (so the ring reads as a mechanical 'shk', not a tuned 'tink'), and the
    mirror box / body 96–1500 Hz with 5–55 ms decay,
  * the impact click itself (the burst, high-passed), a rebound, small "chatter" impacts after the big ones,
    band-passed noise for a curtain's travel ("swish"),
  * a tiny "hand-held near the ear" room (early reflections + a short diffuse tail, mixed low),
then a 16 kHz low-pass, a 20 Hz DC blocker, raised-cosine fades (start and end samples exactly 0), peak normalisation
(the loudest-peaking take of a sound at -3 dBFS, its other takes matched to the same loudest-10-ms level), TPDF dither,
16-bit mono 48 kHz.

  python3 synth_shutter.py <out_dir> [--takes N]     → <out_dir>/<name>.wav (+ _t2.._tN takes) and metrics.json
"""
import json
import math
import os
import random
import struct
import sys
import wave

SR = 48000
PEAK_DBFS = -3.0


def n_of(ms):
    return int(round(ms * SR / 1000.0))


# ── filters ──────────────────────────────────────────────────────────────────────────────────────────────────────────
def biquad(x, kind, f0, q=0.707):
    """RBJ cookbook biquad (Direct Form I): kind lp | hp | bp (0 dB peak)."""
    w0 = 2 * math.pi * f0 / SR
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2 * q)
    if kind == "lp":
        b0, b1, b2 = (1 - cw) / 2, 1 - cw, (1 - cw) / 2
    elif kind == "hp":
        b0, b1, b2 = (1 + cw) / 2, -(1 + cw), (1 + cw) / 2
    elif kind == "bp":
        b0, b1, b2 = alpha, 0.0, -alpha
    else:
        raise ValueError(kind)
    a0, a1, a2 = 1 + alpha, -2 * cw, 1 - alpha
    b0, b1, b2, a1, a2 = b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0
    y = [0.0] * len(x)
    x1 = x2 = y1 = y2 = 0.0
    for i, xi in enumerate(x):
        yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1, y2, y1 = x1, xi, y1, yi
        y[i] = yi
    return y


def onepole_lp(x, fc):
    a = math.exp(-2 * math.pi * fc / SR)
    y, s = [0.0] * len(x), 0.0
    for i, xi in enumerate(x):
        s = (1 - a) * xi + a * s
        y[i] = s
    return y


def dc_block(x, fc=20.0):
    r = 1 - 2 * math.pi * fc / SR
    y, xp, yp = [0.0] * len(x), 0.0, 0.0
    for i, xi in enumerate(x):
        yp = xi - xp + r * yp
        xp = xi
        y[i] = yp
    return y


def resonator(exc, f, t60_ms, n):
    """A damped two-pole resonator (one vibration mode) driven by exc; unit peak."""
    r = 10 ** (-3.0 / (t60_ms / 1000.0 * SR))  # −60 dB after t60
    a1, a2 = 2 * r * math.cos(2 * math.pi * f / SR), r * r
    y = [0.0] * n
    y1 = y2 = 0.0
    m = len(exc)
    for i in range(n):
        yi = (exc[i] if i < m else 0.0) + a1 * y1 - a2 * y2
        y2, y1 = y1, yi
        y[i] = yi
    peak = max(abs(v) for v in y) or 1.0
    return [v / peak for v in y]


def mix_into(dst, src, at, gain=1.0):
    for i, v in enumerate(src):
        j = at + i
        if 0 <= j < len(dst):
            dst[j] += gain * v


# ── excitations ──────────────────────────────────────────────────────────────────────────────────────────────────────
def burst(rng, decay_ms, attack_ms=0.02):
    """Impact excitation: white noise under a fast attack / exponential decay envelope."""
    n = n_of(decay_ms * 6) + 2
    out = []
    for i in range(n):
        t = i * 1000.0 / SR
        env = (1 - math.exp(-t / attack_ms)) * math.exp(-t / decay_ms)
        out.append(env * rng.uniform(-1, 1))
    return out


def push(width_ms):
    """Body excitation: one smooth half-sine (low-frequency energy only)."""
    n = max(2, n_of(width_ms))
    return [math.sin(math.pi * i / (n - 1)) for i in range(n)]


# ── one mechanical impact ────────────────────────────────────────────────────────────────────────────────────────────
CLOUD = (10, 1500.0, 8000.0, 1.5, 6.0, 0.2)  # count, band Hz, t60 range ms, gain: the inharmonic metal "cloud"


def strike(rng, *, metal, body, click=0.25, exc_ms=0.12, push_ms=2.0, metal_gain=1.0, body_gain=1.0,
           bounce=None, tail_ms=60, detune=0.012, cloud=CLOUD):
    """metal/body: [(Hz, t60 ms, gain)]; bounce: (delay ms, relative gain) — the part hits its stop twice; cloud: many
    short random modes in the metal band, so the ring reads as a mechanical 'shk' rather than a tuned 'tink'."""
    n = n_of(tail_ms)
    out = [0.0] * n
    exc = burst(rng, exc_ms)
    if click:  # the impact itself: the burst, high-passed (a dry 'tick' on top of the ring)
        mix_into(out, biquad(exc, "hp", 2500, 0.6), 0, click * 2.2)
    for f, t60, g in metal:
        f *= 1 + rng.uniform(-detune, detune)
        mix_into(out, resonator(exc, f, t60 * rng.uniform(0.9, 1.1), n), 0, metal_gain * g * rng.choice((-1, 1)))
    if cloud:
        k, flo, fhi, tlo, thi, cg = cloud
        for _ in range(k):
            f = math.exp(rng.uniform(math.log(flo), math.log(fhi)))
            mix_into(out, resonator(exc, f, rng.uniform(tlo, thi), n), 0,
                     metal_gain * cg * rng.uniform(0.4, 1.0) * rng.choice((-1, 1)))
    p = push(push_ms)
    for f, t60, g in body:
        f *= 1 + rng.uniform(-detune, detune)
        mix_into(out, resonator(p, f, t60 * rng.uniform(0.9, 1.1), n), 0, body_gain * g * rng.choice((-1, 1)))
    if bounce:
        d, g = bounce
        echo = strike(rng, metal=metal, body=body[:1], click=click, exc_ms=exc_ms * 0.8, push_ms=push_ms * 0.7,
                      metal_gain=metal_gain, body_gain=body_gain * 0.5, bounce=None, tail_ms=tail_ms, detune=detune)
        mix_into(out, echo, n_of(d), g)
    return out


def swish(rng, dur_ms, f0=5200, q=0.9):
    """A curtain's travel: band-passed noise swelling over dur_ms, cut at the stop (2 ms release)."""
    n = n_of(dur_ms + 2)
    noise = [rng.uniform(-1, 1) for _ in range(n)]
    s = biquad(biquad(noise, "bp", f0, q), "hp", 1800, 0.7)
    out = []
    for i, v in enumerate(s):
        t = i * 1000.0 / SR
        env = (t / dur_ms) ** 1.5 if t < dur_ms else math.exp(-(t - dur_ms) / 0.6)
        out.append(v * env)
    peak = max(abs(v) for v in out) or 1.0
    return [v / peak for v in out]


def room(x, early=((2.9, 0.11), (4.7, 0.08), (7.6, 0.055), (12.3, 0.035)), tail=0.045, rt_ms=130, lp=4500):
    """Hand-held, small room: a few low-passed early reflections + a short Schroeder tail, mixed low."""
    y = list(x)
    soft = onepole_lp(x, lp)
    for d, g in early:
        mix_into(y, soft, n_of(d), g)
    if tail:
        combs = (7.13, 9.71, 11.37, 13.93)
        acc = [0.0] * len(x)
        for d in combs:
            dn = n_of(d)
            fb = 10 ** (-3.0 * d / rt_ms)
            buf = [0.0] * len(x)
            s = 0.0
            for i in range(len(x)):
                fbv = buf[i - dn] if i >= dn else 0.0
                s = 0.6 * s + 0.4 * fbv  # damping in the loop
                buf[i] = soft[i] + fb * s
            for i in range(len(x)):
                acc[i] += buf[i]
        for d, g in ((5.0, 0.7), (1.7, 0.7)):  # two allpasses
            dn = n_of(d)
            out = [0.0] * len(acc)
            for i in range(len(acc)):
                xd = acc[i - dn] if i >= dn else 0.0
                yd = out[i - dn] if i >= dn else 0.0
                out[i] = -g * acc[i] + xd + g * yd
            acc = out
        mix_into(y, acc, 0, tail / len(combs))
    return y


# ── finishing ────────────────────────────────────────────────────────────────────────────────────────────────────────
def finish(x, rng, fade_in_ms=0.5, fade_out_ms=18.0, peak_dbfs=PEAK_DBFS):
    # 4th-order Butterworth low-pass at 16 kHz: nothing inaudible above it for a resampler to fold back (a game mixer
    # converting 48 → 44.1 kHz with a cheap interpolator), and the Vorbis encoder has nothing to drop there
    x = biquad(biquad(x, "lp", 16000, 0.5412), "lp", 16000, 1.3066)
    x = dc_block(x)
    n = len(x)
    fi, fo = n_of(fade_in_ms), n_of(fade_out_ms)
    for i in range(fi):
        x[i] *= 0.5 - 0.5 * math.cos(math.pi * i / fi)
    for i in range(fo):
        x[n - 1 - i] *= 0.5 - 0.5 * math.cos(math.pi * i / fo)  # x[n-1] gets 0
    peak = max(abs(v) for v in x)
    target = 10 ** (peak_dbfs / 20)
    x = [v * target / peak for v in x]
    out = []
    for i, v in enumerate(x):  # TPDF dither (±1 LSB), then 16-bit; the faded ends stay exactly 0
        d = (rng.random() - rng.random()) if 0 < i < n - 1 and abs(v) > 1e-6 else 0.0
        out.append(max(-32768, min(32767, int(round(v * 32767 + d)))))
    out[0] = out[-1] = 0
    return out


def write_wav(path, pcm):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(struct.pack("<%dh" % len(pcm), *pcm))


def metrics(pcm, events):
    n = len(pcm)
    f = [v / 32768.0 for v in pcm]
    peak = max(abs(v) for v in f)
    dc = sum(f) / n
    # "active" = from the first to the last sample above −40 dBFS
    thr = 10 ** (-40 / 20)
    idx = [i for i, v in enumerate(f) if abs(v) > thr]
    a, b = idx[0], idx[-1]
    rms_active = math.sqrt(sum(v * v for v in f[a:b + 1]) / (b - a + 1))
    # loudest 10 ms window (a rough short-term loudness proxy)
    w = n_of(10)
    s = sum(v * v for v in f[:w])
    best = s
    for i in range(w, n):
        s += f[i] * f[i] - f[i - w] * f[i - w]
        best = max(best, s)
    return {
        "samples": n, "duration_ms": round(n * 1000 / SR, 1), "sample_rate": SR, "channels": 1, "bits": 16,
        "peak_dbfs": round(20 * math.log10(peak), 2), "dc_offset": round(dc, 7),
        "dc_offset_dbfs": round(20 * math.log10(abs(dc)), 1) if dc else None,
        "rms_active_dbfs": round(20 * math.log10(rms_active), 2),
        "max_rms_10ms_dbfs": round(10 * math.log10(best / w), 2),
        "first_sample": pcm[0], "last_sample": pcm[-1],
        "first_audible_ms": round(a * 1000 / SR, 2), "last_audible_ms": round(b * 1000 / SR, 2),
        "events_ms": events,
    }


# ── the camera parts ─────────────────────────────────────────────────────────────────────────────────────────────────
# Mode tables: (Hz, t60 ms, gain). The body/box modes sit at 250–1400 Hz (small speakers reproduce them; < 150 Hz is
# kept small), the metallic modes at 1.5–7 kHz decay within 3–25 ms.
# Variant A — classic 35 mm SLR with a cloth focal-plane shutter at 1/60 s: warm "ka-chunk".
A_SLAP_METAL = [(1850, 16, 0.5), (2760, 13, 0.45), (3560, 10, 0.35), (5100, 6, 0.2)]
A_SLAP_BODY = [(150, 30, 0.3), (290, 34, 0.8), (520, 28, 1.0), (880, 20, 0.7), (1320, 14, 0.4)]
A_CURT_METAL = [(2480, 14, 1.0), (3170, 11, 0.8), (3890, 9, 0.9), (4620, 7, 0.6), (5710, 5, 0.45), (7300, 3, 0.3)]
A_CURT_BODY = [(330, 22, 0.45), (610, 18, 0.6), (1130, 12, 0.5)]
A_RET_METAL = [(2050, 14, 0.5), (2940, 11, 0.42), (4310, 7, 0.3)]
A_RET_BODY = [(240, 30, 0.6), (480, 24, 0.8), (935, 16, 0.5), (1400, 10, 0.3)]
TICK_METAL = [(3300, 4, 0.8), (5200, 2.5, 0.6), (7900, 1.5, 0.4)]

# Variant B — compact SLR with a vertical metal-blade shutter at 1/250 s: crisp, bright "tsk-chk".
B_SLAP_METAL = [(2210, 11, 0.5), (3330, 9, 0.45), (4480, 7, 0.35), (6200, 4, 0.25)]
B_SLAP_BODY = [(260, 20, 0.45), (470, 18, 0.7), (760, 14, 0.75), (1240, 10, 0.45)]
B_CURT_METAL = [(3310, 11, 1.0), (4090, 9, 0.95), (4910, 7, 0.8), (5850, 5, 0.55), (7600, 3, 0.4), (9400, 2, 0.25)]
B_CURT_BODY = [(420, 14, 0.35), (820, 11, 0.45), (1480, 8, 0.4)]
B_RET_METAL = [(2620, 10, 0.5), (3720, 8, 0.4), (5300, 5, 0.3)]
B_RET_BODY = [(300, 18, 0.45), (640, 14, 0.6), (1150, 9, 0.35)]

# Variant C — heavy professional body at 1/30 s: big, slow "KA-CHUNK" (curtains 34 ms apart).
C_SLAP_METAL = [(1620, 22, 0.45), (2380, 17, 0.42), (3150, 13, 0.35), (4400, 8, 0.22)]
C_SLAP_BODY = [(120, 45, 0.4), (210, 44, 0.8), (380, 38, 1.0), (640, 28, 0.8), (1050, 18, 0.45)]
C_CURT_METAL = [(2240, 18, 1.0), (2930, 14, 0.85), (3640, 11, 0.85), (4470, 8, 0.6), (5520, 5, 0.45), (6900, 3, 0.3)]
C_CURT_BODY = [(300, 28, 0.5), (560, 22, 0.6), (990, 14, 0.45)]
C_RET_METAL = [(1880, 18, 0.55), (2710, 14, 0.45), (3950, 9, 0.35)]
C_RET_BODY = [(190, 40, 0.7), (402, 30, 0.9), (760, 20, 0.55), (1210, 12, 0.3)]


def chatter(rng, put, name, t_ms, count, span_ms, gain, metal):
    """Small secondary impacts right after a main one (latches, levers, spring ends): makes a burst dense."""
    for k in range(count):
        dt = rng.uniform(1.2, span_ms)
        put(f"{name} chatter", t_ms + dt, strike(rng, metal=metal[:3], body=[(rng.uniform(700, 1500), 8, 0.4)],
                                                 click=0.3, exc_ms=0.05, push_ms=0.6, tail_ms=25),
            gain * rng.uniform(0.5, 1.0) / (1 + k * 0.5), log=False)


def shutter(seed, v):
    """v: one of VARIANTS' dicts. Returns (float buffer, event list)."""
    rng = random.Random(seed)
    j = lambda: rng.uniform(-0.5, 0.5)  # ±0.5 ms timing jitter per take
    gj = lambda: 10 ** (rng.uniform(-0.8, 0.8) / 20)  # ±0.8 dB level jitter per event
    buf = [0.0] * n_of(v["length_ms"])
    ev = []

    def put(name, t_ms, sig, g, log=True):
        t_ms = round(t_ms, 2)
        mix_into(buf, sig, n_of(t_ms), g)
        if log:
            ev.append([name, t_ms])

    t0 = v["lead_ms"]
    put("release lever tick", t0, strike(rng, metal=TICK_METAL, body=[(900, 6, 0.3)], click=0.4, exc_ms=0.05,
                                         push_ms=0.6, tail_ms=20), 0.12 * gj())
    t = t0 + v["slap_at"] + j()
    put("mirror up (slap)", t, strike(rng, metal=v["slap_metal"], body=v["slap_body"], click=0.2, exc_ms=v["slap_exc"],
                                      push_ms=v["slap_push"], metal_gain=0.7, body_gain=1.0,
                                      bounce=(v["slap_bounce"], 0.22), tail_ms=110), v["g_slap"] * gj())
    chatter(rng, put, "mirror up", t, 3, 9.0, 0.16 * v["g_slap"], v["slap_metal"])
    c1 = t0 + v["curt1_at"] + j()
    c2 = c1 + v["curt_gap"] + j()
    for k, (c, g) in enumerate(((c1, v["g_curt1"]), (c2, v["g_curt2"]))):
        travel = v["travel_ms"]
        put(f"curtain {k + 1} travel", c - travel, swish(rng, travel, f0=v["swish_f"]), v["g_swish"] * gj())
        put(f"curtain {k + 1} stop", c, strike(rng, metal=v["curt_metal"], body=v["curt_body"], click=0.35,
                                               exc_ms=0.06, push_ms=1.0, metal_gain=1.0, body_gain=0.8,
                                               bounce=(rng.uniform(1.6, 2.4), 0.25), tail_ms=70), g * gj())
        chatter(rng, put, f"curtain {k + 1}", c, 2, 5.0, 0.18 * g, v["curt_metal"])
    r = c2 + v["ret_after"] + j()
    put("mirror down", r, strike(rng, metal=v["ret_metal"], body=v["ret_body"], click=0.3, exc_ms=0.1,
                                 push_ms=1.6, metal_gain=0.8, body_gain=0.9, tail_ms=90), v["g_ret"] * gj())
    chatter(rng, put, "mirror down", r, 2, 6.0, 0.18 * v["g_ret"], v["ret_metal"])
    put("mirror bounce", r + v["ret_bounce"], strike(rng, metal=v["ret_metal"], body=v["ret_body"][:1], click=0.2,
                                                     exc_ms=0.08, push_ms=1.0, tail_ms=40), v["g_ret"] * 0.3 * gj())
    put("aperture reopens", r + v["ret_bounce"] + v["aperture_after"],
        strike(rng, metal=TICK_METAL, body=[(1400, 5, 0.3)], click=0.35, exc_ms=0.05, push_ms=0.5, tail_ms=20),
        0.1 * gj())
    out = room(buf, tail=v["room"])
    return out, ev


VARIANTS = {
    "shutter_a_classic": dict(
        about="Classic 35 mm SLR, cloth focal-plane shutter at 1/60 s: warm two-part 'ka-chunk' "
              "(mirror slap, curtains 17 ms apart, mirror return)",
        length_ms=240, lead_ms=2.0, slap_at=6.0, slap_exc=0.35, slap_push=2.2, slap_bounce=3.1,
        slap_metal=A_SLAP_METAL, slap_body=A_SLAP_BODY, curt_metal=A_CURT_METAL, curt_body=A_CURT_BODY,
        ret_metal=A_RET_METAL, ret_body=A_RET_BODY, curt1_at=21.0, curt_gap=17.0, travel_ms=9.0, swish_f=5200,
        ret_after=22.0, ret_bounce=7.5, aperture_after=4.0,
        g_slap=1.0, g_curt1=0.62, g_curt2=0.78, g_swish=0.035, g_ret=0.6, room=0.07),
    "shutter_b_crisp": dict(
        about="Compact SLR, vertical metal-blade shutter at 1/250 s: bright, tight 'tsk-chk' "
              "(damped mirror, curtains 11 ms apart, strong 3–6 kHz ring)",
        length_ms=190, lead_ms=2.0, slap_at=4.0, slap_exc=0.2, slap_push=1.5, slap_bounce=2.4,
        slap_metal=B_SLAP_METAL, slap_body=B_SLAP_BODY, curt_metal=B_CURT_METAL, curt_body=B_CURT_BODY,
        ret_metal=B_RET_METAL, ret_body=B_RET_BODY, curt1_at=14.0, curt_gap=11.0, travel_ms=3.8, swish_f=6400,
        ret_after=18.0, ret_bounce=5.5, aperture_after=3.0,
        g_slap=0.72, g_curt1=0.8, g_curt2=0.95, g_swish=0.03, g_ret=0.45, room=0.05),
    "shutter_c_heavy": dict(
        about="Heavy professional SLR at 1/30 s: big, slow 'KA-CHUNK' "
              "(deep mirror slap, curtains 34 ms apart, loud mirror return)",
        length_ms=300, lead_ms=2.0, slap_at=7.0, slap_exc=0.45, slap_push=2.8, slap_bounce=3.6,
        slap_metal=C_SLAP_METAL, slap_body=C_SLAP_BODY, curt_metal=C_CURT_METAL, curt_body=C_CURT_BODY,
        ret_metal=C_RET_METAL, ret_body=C_RET_BODY, curt1_at=25.0, curt_gap=34.0, travel_ms=11.0, swish_f=4600,
        ret_after=24.0, ret_bounce=9.0, aperture_after=4.5,
        g_slap=1.0, g_curt1=0.58, g_curt2=0.72, g_swish=0.04, g_ret=0.75, room=0.08),
}


# ── film advance ─────────────────────────────────────────────────────────────────────────────────────────────────────
RATCHET_METAL = [(3050, 3.2, 1.0), (4380, 2.6, 0.8), (5960, 2.0, 0.55), (8200, 1.4, 0.3)]
RATCHET_BODY = [(920, 5, 0.35), (1650, 4, 0.25)]


def lever_winder(seed):
    """Manual lever advance: lever start, a ~190 ms ratchet (pawl over the sprocket gear, 7–13 ms apart, faster in the
    middle) with gear friction, the end stop, then the spring-return tick."""
    rng = random.Random(seed)
    buf = [0.0] * n_of(330)
    ev = []
    t0 = 2.0
    mix_into(buf, strike(rng, metal=TICK_METAL, body=[(700, 8, 0.5)], click=0.3, exc_ms=0.08, push_ms=1.2,
                         tail_ms=30), n_of(t0), 0.35)
    ev.append(["lever start", t0])
    t, k, end = t0 + 9.0, 0, t0 + 196.0
    clicks = []
    while t < end - 6:
        u = (t - t0) / (end - t0)  # 0..1 along the stroke
        speed = 0.55 + 0.45 * math.sin(math.pi * min(1.0, u * 1.15)) ** 0.7  # accelerate, cruise, slow at the end
        g = (0.42 + 0.25 * speed) * 10 ** (rng.uniform(-1.5, 1.5) / 20)
        mix_into(buf, strike(rng, metal=RATCHET_METAL, body=RATCHET_BODY, click=0.45, exc_ms=0.04, push_ms=0.5,
                             tail_ms=18, detune=0.02), n_of(t), g)
        clicks.append(round(t, 2))
        t += 7.0 / speed * rng.uniform(0.92, 1.08)
        k += 1
    # friction whirr under the clicks: band-passed noise with the same swell
    n0, n1 = n_of(t0 + 6), n_of(end)
    noise = biquad(biquad([rng.uniform(-1, 1) for _ in range(n1 - n0)], "bp", 2300, 0.8), "hp", 900, 0.7)
    for i in range(len(noise)):
        u = i / len(noise)
        noise[i] *= 0.24 * math.sin(math.pi * u) ** 0.6
    mix_into(buf, noise, n0, 1.0)
    mix_into(buf, strike(rng, metal=[(2380, 7, 0.8), (3420, 5, 0.6), (5050, 3.5, 0.4)],
                         body=[(205, 26, 0.7), (640, 14, 0.6), (1180, 8, 0.4)], click=0.3, exc_ms=0.1, push_ms=1.8,
                         bounce=(2.2, 0.2), tail_ms=70), n_of(end), 0.9)
    ev.append(["end stop", round(end, 2)])
    back = end + 68.0
    mix_into(buf, strike(rng, metal=TICK_METAL, body=[(760, 9, 0.5), (1500, 5, 0.3)], click=0.35, exc_ms=0.06,
                         push_ms=1.0, tail_ms=40), n_of(back), 0.45)
    ev.append(["lever spring-return tick", back])
    ev.append(["ratchet clicks", {"count": len(clicks), "first_ms": clicks[0], "last_ms": clicks[-1]}])
    return room(buf, tail=0.04), ev


def motor_winder(seed):
    """Motor drive: spin-up, a ~200 ms gear whirr (geartrain tone 110→150 Hz with harmonics, gear mesh ~1.3 kHz,
    sprocket ticks), the stop clack."""
    rng = random.Random(seed)
    buf = [0.0] * n_of(290)
    ev = []
    t0, dur = 2.0, 205.0
    n0, n = n_of(t0), n_of(dur)
    ph = 0.0
    tone = [0.0] * n
    for i in range(n):
        t = i * 1000.0 / SR
        spin = min(1.0, t / 28.0) if t < dur - 22 else max(0.0, (dur - t) / 22.0)  # spin up / down
        f = 72 + 78 * spin + 3.0 * math.sin(2 * math.pi * 31 * t / 1000)  # slight wobble
        ph += 2 * math.pi * f / SR
        # a buzzy geartrain: harmonics 1..18 with 1/k^0.8 amplitude
        s = sum(math.sin(k * ph) / k ** 0.8 for k in range(1, 19))
        tone[i] = s * (0.25 + 0.75 * spin) * (1 - math.exp(-t / 3.0))
    tone = biquad(biquad(tone, "bp", 1300, 0.7), "hp", 300, 0.7)
    peak = max(abs(v) for v in tone) or 1
    mix_into(buf, tone, n0, 1.6 / peak)
    noise = biquad([rng.uniform(-1, 1) for _ in range(n)], "bp", 3600, 1.0)
    for i in range(n):
        t = i * 1000.0 / SR
        noise[i] *= 0.12 * min(1.0, t / 25.0) * (1 if t < dur - 20 else max(0.0, (dur - t) / 20))
    mix_into(buf, noise, n0, 1.0)
    t = t0 + 12.0
    count = 0
    while t < t0 + dur - 25:
        mix_into(buf, strike(rng, metal=RATCHET_METAL, body=RATCHET_BODY[:1], click=0.3, exc_ms=0.04, push_ms=0.5,
                             tail_ms=14, detune=0.02), n_of(t), 0.09 * 10 ** (rng.uniform(-2, 2) / 20))
        t += rng.uniform(8.0, 10.0)
        count += 1
    stop = t0 + dur - 8
    mix_into(buf, strike(rng, metal=[(2150, 8, 0.8), (3260, 6, 0.6), (4800, 4, 0.4)],
                         body=[(180, 30, 0.8), (560, 16, 0.6), (1050, 9, 0.4)], click=0.3, exc_ms=0.1, push_ms=2.0,
                         bounce=(2.6, 0.2), tail_ms=75), n_of(stop), 0.85)
    ev += [["motor on", t0], ["sprocket ticks", {"count": count}], ["stop clack", round(stop, 2)]]
    return room(buf, tail=0.04), ev


WINDERS = {
    "winder_lever": ("Manual lever film advance: ~190 ms ratchet (26 pawl clicks), end stop, spring-return tick "
                     "(a separate sound, ~0.4 s after the shutter)", lever_winder),
    "winder_motor": ("Motor drive film advance: ~200 ms gear whirr with sprocket ticks and a stop clack "
                     "(alternative to the lever)", motor_winder),
}


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "out"
    takes = int(sys.argv[sys.argv.index("--takes") + 1]) if "--takes" in sys.argv else 1
    os.makedirs(out_dir, exist_ok=True)
    report = {}
    items = [(name, v["about"], (lambda s, v=v: shutter(s, v))) for name, v in VARIANTS.items()]
    items += [(name, about, fn) for name, (about, fn) in WINDERS.items()]
    for vi, (name, about, fn) in enumerate(items):
        # takes of one sound get the same short-term loudness (the loudest 10 ms): the loudest-sounding takes are
        # turned down from the −3 dBFS peak, so the game's random pick never jumps in level
        made = []
        for take in range(1, takes + 1):
            seed = 1000 * (vi + 1) + take
            sig, ev = fn(seed)
            pcm = finish(list(sig), random.Random(seed + 777))
            made.append((take, seed, sig, ev, metrics(pcm, ev)["max_rms_10ms_dbfs"]))
        target = min(m10 for *_, m10 in made)
        for take, seed, sig, ev, m10 in made:
            pcm = finish(sig, random.Random(seed + 777), peak_dbfs=PEAK_DBFS - (m10 - target))
            fname = name + ("" if take == 1 else f"_t{take}") + ".wav"
            write_wav(os.path.join(out_dir, fname), pcm)
            m = metrics(pcm, ev)
            m["about"] = about
            m["seed"] = seed
            report[fname] = m
            print(f"{fname:28s} {m['duration_ms']:6.1f} ms  peak {m['peak_dbfs']:6.2f} dBFS  "
                  f"rms(active) {m['rms_active_dbfs']:6.2f}  max10ms {m['max_rms_10ms_dbfs']:6.2f}  "
                  f"dc {m['dc_offset']:+.6f}  ends {m['first_sample']},{m['last_sample']}")
    # a listening demo at EQUAL loudness (every piece scaled so its loudest 10 ms sits at DEMO_LEVEL; the single files
    # keep their −3 dBFS peaks): every variant once with 1 s gaps, then each shutter with the lever winder as the game
    # would play them (the winder 0.45 s after the shutter, 6 dB under it)
    DEMO_LEVEL = -20.5
    def load(fname, rel_db=0.0):
        with wave.open(os.path.join(out_dir, fname)) as w:
            pcm = list(struct.unpack("<%dh" % w.getnframes(), w.readframes(w.getnframes())))
        g = 10 ** ((DEMO_LEVEL + rel_db - report[fname]["max_rms_10ms_dbfs"]) / 20)
        return [int(round(v * g)) for v in pcm]
    demo, marks = [], []
    def add(fname, gap_ms, rel_db=0.0):
        marks.append([fname, round(len(demo) * 1000 / SR)])
        demo.extend(load(fname, rel_db))
        demo.extend([0] * n_of(gap_ms))
    for name in list(VARIANTS) + list(WINDERS):
        add(name + ".wav", 1000)
    for name in VARIANTS:
        add(name + ".wav", 450 - VARIANTS[name]["length_ms"] if VARIANTS[name]["length_ms"] < 450 else 0)
        add("winder_lever.wav", 1000, -6.0)
    demo = [0] * n_of(300) + demo
    marks = [[f, t + 300] for f, t in marks]
    write_wav(os.path.join(out_dir, "demo_all_variants.wav"), demo)
    report["demo_all_variants.wav"] = {"about": "listening demo at equal loudness (loudest 10 ms = %.1f dBFS): A, B, C, "
                                                "lever, motor (1 s apart), then A/B/C each followed by the lever winder "
                                                "0.45 s after the shutter, 6 dB under it" % DEMO_LEVEL, "starts_ms": marks,
                                       "duration_ms": round(len(demo) * 1000 / SR)}
    with open(os.path.join(out_dir, "metrics.json"), "w") as fh:
        json.dump(report, fh, indent=1)


if __name__ == "__main__":
    main()
