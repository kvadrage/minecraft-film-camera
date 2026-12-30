#!/usr/bin/env bash
# Build the stage-2 capture spike pack (throwaway): .build/filmcam_bp = manifest (script entry scripts/cap_spike.js,
# no RP dependency) + pack icon + src/behavior_pack/scripts (the REAL core, data and engine modules, unchanged) +
# scripts/cap_*.js + opt/capture_plan_opt.js as scripts/core/capture_plan_opt.js (the scratch copy for the
# optimization trials). Items/blocks/recipes are left out (not needed; main.js is never loaded).
#   spikes/stage2/capture/build.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
out="$here/.build/filmcam_bp"
mkdir -p "$out"
# rewrite in place (the dir is bind-mounted into a running server)
rsync -a --delete --exclude 'scripts/cap_*.js' --exclude 'scripts/core/capture_plan_opt.js' --exclude manifest.json \
  --exclude items --exclude blocks --exclude recipes "$root/src/behavior_pack/" "$out/"
cp "$here"/scripts/cap_*.js "$out/scripts/"
cp "$here/opt/capture_plan_opt.js" "$out/scripts/core/capture_plan_opt.js"
python3 -I - "$root/src/behavior_pack/manifest.json" "$out/manifest.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
m["header"]["name"] += " (CAPTURE SPIKE v0.2)"
for mod in m["modules"]:
    if mod["type"] == "script":
        mod["entry"] = "scripts/cap_spike.js"
m["dependencies"] = [d for d in m["dependencies"] if "uuid" not in d]
json.dump(m, open(sys.argv[2], "w"), indent=2)
PY
for f in "$out"/scripts/cap_*.js "$out/scripts/core/capture_plan_opt.js"; do node --check "$f"; done
echo "built $out"
