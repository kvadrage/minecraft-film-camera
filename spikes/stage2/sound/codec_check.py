#!/usr/bin/env python3
"""Compare a decoded lossy file with its source WAV (pure Python, stdlib only).

  python3 codec_check.py <source.wav> <decoded.wav> [--json]

The decoded file is what `ffmpeg -i x.ogg -c:a pcm_f32le x.dec.wav` gives (any channel count, f32 or s16). Reports:
lag (best alignment within ±64 samples), length difference, whether all channels are identical, the overall SNR,
the SNR per band (0–1 k, 1–4 k, 4–8 k, 8–16 k, 16 k+ via the error's band energies), the worst 5-ms segment SNR,
the pre-echo (error energy in the 20 ms before the first event, relative to the first event's energy) and the peaks.
"""
import json
import math
import struct
import sys
import wave


def read_wav(path):
    """Returns (rate, channels list of float lists). Handles PCM16 and IEEE float32 (WAVE_FORMAT_EXTENSIBLE too)."""
    data = open(path, "rb").read()
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE", path
    i, fmt, raw = 12, None, None
    while i + 8 <= len(data):
        cid, size = data[i:i + 4], struct.unpack("<I", data[i + 4:i + 8])[0]
        body = data[i + 8:i + 8 + size]
        if cid == b"fmt ":
            tag, ch, rate, _, _, bits = struct.unpack("<HHIIHH", body[:16])
            if tag == 0xFFFE:
                tag = struct.unpack("<H", body[24:26])[0]
            fmt = (tag, ch, rate, bits)
        elif cid == b"data":
            raw = body
        i += 8 + size + (size & 1)
    tag, ch, rate, bits = fmt
    if tag == 1 and bits == 16:
        vals = [v / 32768.0 for v in struct.unpack("<%dh" % (len(raw) // 2), raw)]
    elif tag == 3 and bits == 32:
        vals = list(struct.unpack("<%df" % (len(raw) // 4), raw))
    else:
        raise ValueError(f"unsupported wav format {fmt}")
    return rate, [vals[c::ch] for c in range(ch)]


def db(x):
    return 10 * math.log10(x) if x > 0 else -999.0


def biquad(x, kind, f0, rate, q=0.707):
    w0 = 2 * math.pi * f0 / rate
    cw, sw = math.cos(w0), math.sin(w0)
    alpha = sw / (2 * q)
    if kind == "lp":
        b = ((1 - cw) / 2, 1 - cw, (1 - cw) / 2)
    else:
        b = ((1 + cw) / 2, -(1 + cw), (1 + cw) / 2)
    a0, a1, a2 = 1 + alpha, -2 * cw, 1 - alpha
    b0, b1, b2 = (v / a0 for v in b)
    a1, a2 = a1 / a0, a2 / a0
    y, x1, x2, y1, y2 = [], 0.0, 0.0, 0.0, 0.0
    for xi in x:
        yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1, y2, y1 = x1, xi, y1, yi
        y.append(yi)
    return y


def band(x, lo, hi, rate):
    y = x
    for _ in range(2):  # 4th order
        if lo:
            y = biquad(y, "hp", lo, rate)
        if hi:
            y = biquad(y, "lp", hi, rate)
    return y


def main():
    src_path, dec_path = sys.argv[1], sys.argv[2]
    sr, (src,) = read_wav(src_path)
    dr, dec_ch = read_wav(dec_path)
    assert sr == dr, (sr, dr)
    same = all(max(abs(a - b) for a, b in zip(dec_ch[0], c)) < 1e-6 for c in dec_ch[1:])
    dec = dec_ch[0]
    # best lag
    best, lag = -1e30, 0
    for L in range(-64, 65):
        s = sum(src[i] * dec[i + L] for i in range(max(0, -L), min(len(src), len(dec) - L)))
        if s > best:
            best, lag = s, L
    n = min(len(src), len(dec) - max(lag, 0))
    s = src[:n]
    d = [dec[i + lag] if 0 <= i + lag < len(dec) else 0.0 for i in range(n)]
    e = [a - b for a, b in zip(d, s)]
    es, ee = sum(v * v for v in s), sum(v * v for v in e)
    bands = {}
    for name, lo, hi in (("0-1k", None, 1000), ("1-4k", 1000, 4000), ("4-8k", 4000, 8000), ("8-16k", 8000, 16000),
                         ("16k+", 16000, None)):
        sb, eb = band(s, lo, hi, sr), band(e, lo, hi, sr)
        bands[name] = {"signal_db": round(db(sum(v * v for v in sb) / n), 1),
                       "error_db": round(db(sum(v * v for v in eb) / n), 1),
                       "snr_db": round(db(sum(v * v for v in sb)) - db(sum(v * v for v in eb)), 1)}
    seg = int(0.005 * sr)
    worst = None
    for i in range(0, n - seg, seg):
        ps = sum(v * v for v in s[i:i + seg])
        pe = sum(v * v for v in e[i:i + seg])
        if ps > 1e-6 * seg:  # only segments where the source is above −60 dBFS RMS
            snr = db(ps) - db(pe)
            if worst is None or snr < worst[0]:
                worst = (snr, round(i * 1000 / sr, 1))
    thr = 10 ** (-30 / 20)
    first = next(i for i, v in enumerate(s) if abs(v) > thr)
    pre_lo = max(0, first - int(0.020 * sr))
    pre_err = sum(v * v for v in e[pre_lo:first])
    ev_energy = sum(v * v for v in s[first:first + int(0.010 * sr)])
    out = {
        "source": src_path.split("/")[-1], "decoded": dec_path.split("/")[-1], "rate": sr,
        "decoded_channels": len(dec_ch), "channels_identical": same, "lag_samples": lag,
        "len_source": len(src), "len_decoded": len(dec),
        "snr_db": round(db(es) - db(ee), 1),
        "worst_5ms_snr_db": [round(worst[0], 1), worst[1]] if worst else None,
        "pre_echo_db_rel_first_event": round(db(pre_err) - db(ev_energy), 1) if pre_err > 0 else None,
        "first_event_ms": round(first * 1000 / sr, 2),
        "peak_source_dbfs": round(20 * math.log10(max(abs(v) for v in s)), 2),
        "peak_decoded_dbfs": round(20 * math.log10(max(abs(v) for v in dec)), 2),
        "bands": bands,
    }
    print(json.dumps(out) if "--json" in sys.argv else json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
