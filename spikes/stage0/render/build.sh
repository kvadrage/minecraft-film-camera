#!/usr/bin/env bash
# Build the render-spike packs (throwaway): .build/bp = src/behavior_pack + render_spike.js; .build/rp = src/resource_pack
# + the generated overlay (make_render_assets.py). Then:
#   SCENE_BP_DIR=spikes/stage0/render/.build/bp SCENE_RP_DIR=spikes/stage0/render/.build/rp tools/client-emu/scene.sh start
#   tools/client-emu/scene.sh console 'scriptevent filmcam_r:op {"op":"glyphs"}'
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
python3 "$here/make_render_assets.py"
rm -rf "$here/.build/bp" "$here/.build/rp"
cp -R "$root/src/behavior_pack" "$here/.build/bp"
cp -R "$root/src/resource_pack" "$here/.build/rp"
cp -R "$here/.build/rp_overlay/." "$here/.build/rp/"
cp "$here/render_spike.js" "$here/.build/bp/scripts/render_spike.js"
printf 'import "./main.js";\nimport "./render_spike.js";\n' > "$here/.build/bp/scripts/spike_entry.js"
python3 - "$here/.build/bp/manifest.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
for mod in m["modules"]:
    if mod["type"] == "script":
        mod["entry"] = "scripts/spike_entry.js"
m["header"]["name"] += " (RENDER SPIKE)"
json.dump(m, open(sys.argv[1], "w"), indent=2)
PY
echo "built $here/.build/{bp,rp}"
