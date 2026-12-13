#!/usr/bin/env bash
# Builds the v0.2 render spike packs (throwaway; FINDINGS.md):
#   .build/rp = src/resource_pack + 16 colour glyph pages (E2–F1) + test pages (F2 alpha, F3/F4/F7/F8 mix) + the
#               variant labels in ui/server_form.json (make_rp.py)
#   .build/bp = src/behavior_pack's manifest (entry → scripts/r2_probe.js) + r2_probe.js + the generated r2_pics.js,
#               r2_variants.js and r2_dyn.js (pictures added during a session: pics.py fromimg … then `reload`)
#   spikes/stage2/render/build.sh
#   cd <main checkout> && SCENE_BP_DIR=<worktree>/spikes/stage2/render/.build/bp \
#     SCENE_RP_DIR=<worktree>/spikes/stage2/render/.build/rp CLIENT_BDS_VERSION=1.26.70.3 tools/client-emu/scene.sh start
#   ./op.sh '{"op":"who"}'   (= scene.sh console 'scriptevent filmcam_r2:op {"op":"who"}', answer: FILMCAM_R2 {…})
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
out="$here/.build"
mkdir -p "$out/gen"
python3 "$here/make_rp.py" "$root/src/resource_pack" "$out/rp" "$out/gen"
python3 "$here/pics.py" static "$out/gen/r2_pics.js" "$out/pics"
[[ -f "$out/gen/r2_dyn.js" ]] || echo 'export const DYN = {};' > "$out/gen/r2_dyn.js"
rm -rf "$out/bp"
mkdir -p "$out/bp/scripts"
cp "$root/src/behavior_pack/manifest.json" "$root/src/behavior_pack/pack_icon.png" "$out/bp/"
cp "$here/r2_probe.js" "$out/gen/r2_pics.js" "$out/gen/r2_variants.js" "$out/gen/r2_dyn.js" "$out/bp/scripts/"
python3 - "$out/bp/manifest.json" <<'PY'
import json, sys
path = sys.argv[1]
m = json.load(open(path))
m["modules"] = [mod for mod in m["modules"] if mod["type"] == "script"]
for mod in m["modules"]:
    mod["entry"] = "scripts/r2_probe.js"
m["header"]["name"] += " (RENDER SPIKE v0.2)"
json.dump(m, open(path, "w"), indent=2)
PY
for f in "$out"/bp/scripts/*.js; do node --check "$f"; done
node --input-type=module -e '
const { PICS } = await import(process.argv[1]); const { VARIANTS } = await import(process.argv[2]);
for (const [k, p] of Object.entries(PICS)) { const step = p.kind === "c12" ? 3 : 2; if (p.data.length !== p.w * p.h * step) throw new Error(k); }
console.log(`pictures ${Object.keys(PICS).length}, variants ${Object.keys(VARIANTS).join("")}`);
' "$out/bp/scripts/r2_pics.js" "$out/bp/scripts/r2_variants.js"
echo "built $out/bp and $out/rp"
