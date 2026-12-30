#!/usr/bin/env bash
# Stage-0 spike on the headless BDS (docs/DESIGN.md "Этап 0"): the E2E test build + spikes/stage0/spike.js.
#   spikes/stage0/run.sh            start (or restart) the E2E server with the spike loaded; cheats ON by default
#   ALLOW_CHEATS=false spikes/stage0/run.sh
#   SPIKE_NOGT=1 spikes/stage0/run.sh   production module versions only (no gametest): prints the API surface and exits
#   spikes/stage0/op.sh '{"op":"api"}'      one op, prints its FILMCAM_SPIKE answer (see spike.js for the ops)
#   spikes/stage0/photo.sh <name> '{"op":"photo",...}'   an op that returns a picture → tests/e2e/.build/spike-<name>.png
#   (cd tests/e2e && docker compose stop)   when done
# Needs the E2E world of that version (tests/e2e/run.sh creates it) and the lock /tmp/bedrock-locks/filmcam-e2e.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
e2e="$(cd "$here/../../tests/e2e" && pwd)"
export BDS_VERSION="${BDS_VERSION:-1.26.13.1}"
export ALLOW_CHEATS="${ALLOW_CHEATS:-true}"
cd "$e2e"
[[ -f ".data-$BDS_VERSION/worlds/filmcam-e2e/level.dat" ]] || { echo "no E2E world for $BDS_VERSION: run BDS_VERSION=$BDS_VERSION tests/e2e/run.sh first" >&2; exit 2; }
python3 build_test_pack.py >/dev/null
if [[ "${SPIKE_NOGT:-0}" == 1 ]]; then
  # production module versions only: no gametest (it is a beta module and may pull a beta @minecraft/server)
  cp "$here/api_probe.js" .build/filmcam_bp/scripts/api_probe.js
  printf 'import "./main.js";\nimport "./api_probe.js";\n' > .build/filmcam_bp/scripts/e2e_entry.js
  python3 -I - .build/filmcam_bp/manifest.json <<'PY'
import json, sys
m = json.load(open(sys.argv[1]))
m["dependencies"] = [d for d in m["dependencies"] if d.get("module_name") != "@minecraft/server-gametest"]
json.dump(m, open(sys.argv[1], "w"), indent=4)
PY
  marker=FILMCAM_SPIKE_API
else
  cp "$here/spike.js" .build/filmcam_bp/scripts/spike.js
  printf 'import "./main.js";\nimport "./e2e_tests.js";\nimport "./spike.js";\n' > .build/filmcam_bp/scripts/e2e_entry.js
  marker=FILMCAM_SPIKE_LOADED
fi
docker compose up -d >/dev/null
start=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
docker compose restart >/dev/null
for ((i = 0; i < 300; i += 2)); do
  docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep -q "$marker" && break
  sleep 2
done
docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep -q "$marker" || { echo "the spike module did not load" >&2; docker logs filmcam-bds 2>&1 | tail -n 30 >&2; exit 1; }
docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep -E "\[(ERROR)\]|\]\[error\]|-error" | grep -v FILMCAM_ || true
[[ "${SPIKE_NOGT:-0}" == 1 ]] && docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep -m1 "$marker" | sed "s/.*$marker //"
echo "spike loaded on BDS $BDS_VERSION (cheats $ALLOW_CHEATS, nogt ${SPIKE_NOGT:-0})"
