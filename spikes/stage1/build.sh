#!/usr/bin/env bash
# Build the stage-1 spike variant of the E2E test build (never shipped; src/ untouched):
#   tests/e2e/.build/filmcam_bp = tests/e2e/build_test_pack.py output + spikes/stage1/pack/bp + spikes/stage1/scripts
#   spikes/stage1/.build/filmcam_rp = src/resource_pack + spikes/stage1/pack/rp (lang lines appended)
#   NOEXP=1  production-like manifest (no @minecraft/server-gametest) and the no-experiment probe only
#   FRAME_INTERACT=1  the photo-frame custom component also registers onPlayerInteract (default: onBreak only, as §1)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
e2e="$root/tests/e2e"
bp="$e2e/.build/filmcam_bp"
rp="$here/.build/filmcam_rp"
python3 "$e2e/build_test_pack.py" >/dev/null
cp -R "$here/pack/bp/." "$bp/"
[[ "${CONTROL:-0}" == 1 ]] && cp -R "$here/pack_control/bp/." "$bp/"
for f in "$here"/scripts/*.js; do cp "$f" "$bp/scripts/"; done
printf 'export const FRAME_INTERACT = %s;\nexport const NOEXP = %s;\n' \
  "$([[ "${FRAME_INTERACT:-0}" == 1 ]] && echo true || echo false)" "$([[ "${NOEXP:-0}" == 1 ]] && echo true || echo false)" > "$bp/scripts/s1_flags.js"
if [[ "${NOEXP:-0}" == 1 ]]; then
  printf 'import "./main.js";\nimport "./s1_noexp.js";\n' > "$bp/scripts/e2e_entry.js"
  python3 -I - "$bp/manifest.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
m["dependencies"] = [d for d in m["dependencies"] if d.get("module_name") != "@minecraft/server-gametest"]
json.dump(m, open(sys.argv[1], "w"), indent=4)
PY
else
  printf 'import "./main.js";\nimport "./e2e_tests.js";\nimport "./s1_entry.js";\n' > "$bp/scripts/e2e_entry.js"
fi
rm -rf "$rp"; mkdir -p "$rp"
cp -R "$root/src/resource_pack/." "$rp/"
cp -R "$here/pack/rp/." "$rp/"
for f in "$rp"/texts/*.add; do
  lang="$rp/texts/$(basename "$f" .add).lang"
  printf '\n' >> "$lang"; cat "$f" >> "$lang"; rm "$f"
done
echo "built $bp (noexp ${NOEXP:-0}, frame_interact ${FRAME_INTERACT:-0}) and $rp"
