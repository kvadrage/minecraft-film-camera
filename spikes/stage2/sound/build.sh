#!/usr/bin/env bash
# Build the sound spike (throwaway; src/ is only read):
#   .build/wav/            synth_shutter.py --takes 3 (mono 16-bit 48 kHz WAVs, metrics.json, the listening demo)
#   .build/ogg/            encode.sh (dual-mono OGG Vorbis, ffprobe + decode checks in encode-log.jsonl)
#   .build/filmcam_rp      src/resource_pack + sounds/sound_definitions.json (pack/) + sounds/filmcam/*.ogg (take k of
#                          variant x = shutter_x_k.ogg) + sounds/filmcam/test/a_mono_wav.wav (the mono WAV test)
#   .build/filmcam_bp      src/behavior_pack + probe/sound_probe.js + scripts/probe_entry.js (main.js, then the probe)
#   TARGET=bds             the BP also gets probe/sound_probe_sim.js and the @minecraft/server-gametest dependency
#                          (simulated players; the E2E world copy has Beta APIs); it keeps its RP dependency (the RP is
#                          attached to the BDS world too)
#   BROKEN=1               .build/filmcam_rp_broken: the same RP with a malformed sound_definitions.json and a
#                          definition naming a missing file (BDS control: it validates nothing in the RP)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
b="${BUILD_DIR:-$here/.build}"   # BUILD_DIR=…/.build-scene keeps a running BDS's mounted .build untouched
mkdir -p "$b"
python3 -I "$here/synth_shutter.py" "$b/wav" --takes 3 > "$b/synth.txt"
"$here/encode.sh" "$b/wav" "$b/ogg" "$b/ogg/encode-log.jsonl" > "$b/encode.txt"

# ── RP ──
rp="$b/filmcam_rp"
rm -rf "$rp"; cp -R "$root/src/resource_pack" "$rp"
mkdir -p "$rp/sounds/filmcam/test"
cp "$here/pack/sound_definitions.json" "$rp/sounds/sound_definitions.json"
for v in shutter_a_classic:shutter_a shutter_b_crisp:shutter_b shutter_c_heavy:shutter_c winder_lever:winder_lever winder_motor:winder_motor; do
  src="${v%%:*}"; dst="${v##*:}"
  cp "$b/ogg/$src.ogg" "$rp/sounds/filmcam/${dst}_1.ogg"
  cp "$b/ogg/${src}_t2.ogg" "$rp/sounds/filmcam/${dst}_2.ogg"
  cp "$b/ogg/${src}_t3.ogg" "$rp/sounds/filmcam/${dst}_3.ogg"
done
cp "$b/wav/shutter_a_classic.wav" "$rp/sounds/filmcam/test/a_mono_wav.wav"
python3 -I - "$rp/sounds/sound_definitions.json" "$rp" <<'PY'
import json, os, sys
d = json.load(open(sys.argv[1]))
missing = [s["name"] for ev in d["sound_definitions"].values() for s in ev["sounds"]
           if not any(os.path.exists(os.path.join(sys.argv[2], s["name"] + ext)) for ext in (".ogg", ".wav", ".fsb"))]
if missing:
    sys.exit(f"sound_definitions names missing files: {missing}")
print(f"RP sounds: {len(d['sound_definitions'])} events, every file present")
PY
if [[ "${BROKEN:-0}" == 1 ]]; then
  rb="$b/filmcam_rp_broken"
  rm -rf "$rb"; cp -R "$rp" "$rb"
  python3 -I - "$rb/sounds/sound_definitions.json" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
s = s.replace('"filmcam.test.flat": {', '"filmcam.test.missing": { "category": "player", "sounds": [ "sounds/filmcam/no_such_file" ] },\n        "filmcam.test.flat": {')
s = s.rstrip().rstrip("}") + ",,, }"   # a JSON syntax error at the end
open(p, "w").write(s)
PY
fi

# ── BP ──
bp="$b/filmcam_bp"
rm -rf "$bp"; cp -R "$root/src/behavior_pack" "$bp"
cp "$here/probe/sound_probe.js" "$bp/scripts/"
entry='import "./main.js";\nimport "./sound_probe.js";\n'
if [[ "${TARGET:-scene}" == bds ]]; then
  cp "$here/probe/sound_probe_sim.js" "$bp/scripts/"
  entry+='import "./sound_probe_sim.js";\n'
fi
printf "$entry" > "$bp/scripts/probe_entry.js"
python3 -I - "$bp/manifest.json" "${TARGET:-scene}" <<'PY'
import json, sys
path, target = sys.argv[1], sys.argv[2]
m = json.load(open(path))
for mod in m["modules"]:
    if mod["type"] == "script":
        mod["entry"] = "scripts/probe_entry.js"
m["header"]["name"] += " (SOUND PROBE)"
if target == "bds":
    m["dependencies"].append({"module_name": "@minecraft/server-gametest", "version": "1.0.0-beta"})
json.dump(m, open(path, "w"), indent=2)
PY
for f in "$bp"/scripts/sound_probe*.js "$bp"/scripts/probe_entry.js; do node --check "$f"; done
echo "built $bp (${TARGET:-scene}) and $rp${BROKEN:+ (+ broken RP)}"
