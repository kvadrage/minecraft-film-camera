#!/usr/bin/env bash
# Encode every <in_dir>/*.wav (mono 16-bit 48 kHz from synth_shutter.py) to <out_dir>/*.ogg with the ffmpeg build on
# this Mac (/opt/homebrew/bin/ffmpeg 9.1: no libvorbis, only the experimental native 'vorbis' encoder, which refuses
# anything but 2 channels — "Current FFmpeg Vorbis encoder only supports 2 channels"). So the OGG is DUAL MONO: the
# mono signal on both channels at full level (pan filter; '-ac 2' would upmix at −3 dB), quality -q:a 100 (q 8 is the
# default; measured in FINDINGS: q 100 keeps the band SNR ≥ 36 dB below 16 kHz for +5 KB).
# Checks each file with ffprobe (codec, channels, rate, duration) and decodes it back (codec_check.py: SNR, pre-echo).
#   encode.sh <in_dir> <out_dir> [log]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
in="$1"; out="$2"; log="${3:-$out/encode-log.jsonl}"
FF=/opt/homebrew/bin/ffmpeg; FP=/opt/homebrew/bin/ffprobe
Q="${OGG_Q:-100}"
mkdir -p "$out"; : > "$log"
for w in "$in"/*.wav; do
  b="$(basename "$w" .wav)"
  [[ "$b" == demo_* ]] && continue
  o="$out/$b.ogg"
  "$FF" -hide_banner -loglevel error -y -i "$w" -af "pan=stereo|c0=c0|c1=c0" -c:a vorbis -strict -2 -q:a "$Q" "$o"
  probe="$("$FP" -v error -select_streams a:0 -show_entries stream=codec_name,channels,sample_rate,duration -of json "$o")"
  "$FF" -hide_banner -loglevel error -y -i "$o" -c:a pcm_f32le "$out/.$b.dec.wav"
  chk="$(python3 -I "$here/codec_check.py" "$w" "$out/.$b.dec.wav" --json)"
  rm -f "$out/.$b.dec.wav"
  python3 -I - "$b" "$(stat -f %z "$o")" "$probe" "$chk" >> "$log" <<'PY'
import json, sys
name, size, probe, chk = sys.argv[1], int(sys.argv[2]), json.loads(sys.argv[3]), json.loads(sys.argv[4])
s = probe["streams"][0]
print(json.dumps({"file": name + ".ogg", "bytes": size, "codec": s["codec_name"], "channels": s["channels"],
                  "rate": int(s["sample_rate"]), "duration_s": float(s["duration"]), "snr_db": chk["snr_db"],
                  "band_snr_db": {k: v["snr_db"] for k, v in chk["bands"].items()},
                  "worst_5ms_snr_db": chk["worst_5ms_snr_db"], "pre_echo_db": chk["pre_echo_db_rel_first_event"],
                  "peak_dbfs": [chk["peak_source_dbfs"], chk["peak_decoded_dbfs"]],
                  "channels_identical": chk["channels_identical"]}))
PY
done
python3 -I - "$log" <<'PY'
import json, sys
rows = [json.loads(l) for l in open(sys.argv[1])]
for r in rows:
    print(f"{r['file']:24s} {r['bytes']:6d} B  {r['codec']} {r['channels']}ch {r['rate']} Hz {r['duration_s']:.3f} s  "
          f"SNR {r['snr_db']:5.1f} dB (<1k {r['band_snr_db']['0-1k']}, 1-4k {r['band_snr_db']['1-4k']}, "
          f"4-8k {r['band_snr_db']['4-8k']}, 8-16k {r['band_snr_db']['8-16k']})  pre-echo {r['pre_echo_db']} dB  "
          f"peak {r['peak_dbfs'][0]}→{r['peak_dbfs'][1]} dBFS  L=R {r['channels_identical']}")
PY
