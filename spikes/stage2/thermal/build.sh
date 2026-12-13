#!/usr/bin/env bash
# Build the v0.2 thermal spike packs (throwaway; src/ is only read, never changed):
#   1. the BDS slot-3 test build  tests/e2e/.build-s3/filmcam_bp = tests/e2e/build_test_pack.py (src + the E2E files +
#      @minecraft/server-gametest) + overlay/scripts (the scratch modules) + scripts/th_probe.js + scripts/th_sims.js,
#      entry e2e_entry.js = main.js + th_probe.js + th_sims.js (the E2E suite itself is not imported);
#   2. the retail scene BP  .build/bp_scene = src/behavior_pack + overlay/scripts + th_probe.js (no gametest), entry
#      th_entry.js = main.js + th_probe.js, name "(THERMAL SPIKE)";
#   3. the retail scene RP  .build/rp_scene = src/resource_pack + rp_overlay (filmcam:heat_b, filmcam:heat_ring).
# Scene (from the main checkout): SCENE_BP_DIR=<here>/.build/bp_scene SCENE_RP_DIR=<here>/.build/rp_scene \
#   CLIENT_BDS_VERSION=1.26.70.3 tools/client-emu/scene.sh start
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
python3 -I "$here/make_rp.py" >/dev/null

# 1. BDS test build (slot 3)
( cd "$root/tests/e2e" && E2E_BUILD=.build-s3 python3 build_test_pack.py >/dev/null )
bp="$root/tests/e2e/.build-s3/filmcam_bp"
cp -R "$here/overlay/scripts/." "$bp/scripts/"
cp "$here/scripts/th_probe.js" "$here/scripts/th_sims.js" "$bp/scripts/"
printf 'import "./main.js";\nimport "./th_probe.js";\nimport "./th_sims.js";\n' > "$bp/scripts/e2e_entry.js"
python3 -I - "$bp/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]; m = json.load(open(p))
m["header"]["name"] = m["header"]["name"].replace(" (E2E TEST BUILD)", "") + " (THERMAL SPIKE, BDS)"
json.dump(m, open(p, "w"), indent=4)
PY

# 2. scene BP
sbp="$here/.build/bp_scene"
rm -rf "$sbp"; mkdir -p "$here/.build"
cp -R "$root/src/behavior_pack" "$sbp"
cp -R "$here/overlay/scripts/." "$sbp/scripts/"
cp "$here/scripts/th_probe.js" "$sbp/scripts/"
printf 'import "./main.js";\nimport "./th_probe.js";\n' > "$sbp/scripts/th_entry.js"
python3 -I - "$sbp/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]; m = json.load(open(p))
for mod in m["modules"]:
    if mod["type"] == "script":
        mod["entry"] = "scripts/th_entry.js"
m["header"]["name"] += " (THERMAL SPIKE)"
json.dump(m, open(p, "w"), indent=2)
PY

# 3. scene RP
srp="$here/.build/rp_scene"
rm -rf "$srp"
cp -R "$root/src/resource_pack" "$srp"
cp -R "$here/rp_overlay/." "$srp/"

for f in "$bp"/scripts/th_*.js "$bp"/scripts/core/thermal*.js "$bp"/scripts/core/standing.js "$bp"/scripts/engine/vf_*.js "$sbp"/scripts/th_entry.js; do node --check "$f"; done
echo "built $bp, $sbp, $srp"
