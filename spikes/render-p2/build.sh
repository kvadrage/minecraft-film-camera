#!/usr/bin/env bash
# Build the P2 render-probe behavior pack (throwaway): .build/bp = src/behavior_pack + render_probe.js + probe_pic.js
# + scripts/probe_entry.js (imports main.js, then the probe). The resource pack is src/resource_pack as it is.
#   spikes/render-p2/build.sh
#   cd <main checkout> && SCENE_BP_DIR=<this worktree>/spikes/render-p2/.build/bp \
#     SCENE_RP_DIR=<this worktree>/src/resource_pack CLIENT_BDS_VERSION=1.26.70.3 tools/client-emu/scene.sh start
#   scratch r.sh '{"op":"who"}'   (= scene.sh console 'scriptevent filmcam_r:op {"op":"who"}', answer: FILMCAM_R {…})
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="$here/.build/bp"
rm -rf "$out"
mkdir -p "$here/.build"
cp -R "$root/src/behavior_pack" "$out"
cp "$here/render_probe.js" "$here/probe_pic.js" "$out/scripts/"
printf 'import "./main.js";\nimport "./render_probe.js";\n' > "$out/scripts/probe_entry.js"
python3 - "$out/manifest.json" <<'PY'
import json, sys
path = sys.argv[1]
m = json.load(open(path))
for mod in m["modules"]:
    if mod["type"] == "script":
        mod["entry"] = "scripts/probe_entry.js"
m["header"]["name"] += " (RENDER PROBE P2)"
json.dump(m, open(path, "w"), indent=2)
PY
# The pure part must develop and render in node before it goes to the game.
node --input-type=module -e '
const pic = await import(process.argv[1]);
const fine = pic.fineBody("color"), simple = pic.simpleBody("color");
const rows = fine.split("\n"), srows = simple.split("\n");
if (rows.length !== 61 || rows[0].length !== 80) throw new Error(`fine body ${rows.length} lines × ${rows[0].length}`);
if (srows.length !== 15 || srows[0].length !== 36) throw new Error(`simple body ${srows.length} lines × ${srows[0].length}`);
console.log(`fine ${rows.length - 1}×${rows[0].length} (${fine.length} chars), simple ${srows.length - 1}×${srows[0].length}`);
' "$out/scripts/probe_pic.js"
for f in "$out"/scripts/render_probe.js "$out"/scripts/probe_pic.js "$out"/scripts/probe_entry.js; do node --check "$f"; done
echo "built $out"
