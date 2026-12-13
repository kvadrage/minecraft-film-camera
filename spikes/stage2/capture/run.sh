#!/usr/bin/env bash
# Stage-2 capture spike on a headless BDS in E2E slot 4 (container filmcam-bds-s4, data tests/e2e/.data-<v>-s4,
# world filmcam-cap = a fresh FLAT creative world, no experiments). Needs the slot lock /tmp/bedrock-locks/filmcam-e2e-s4
# (held by the caller); takes a free run token /tmp/bedrock-locks/filmcam-run-{1,2,3} while the server runs.
#   spikes/stage2/capture/run.sh            build + (re)start, wait for FILMCAM_CAP_LOADED
#   spikes/stage2/capture/run.sh stop       stop the container, release the run token
#   BDS_VERSION=1.26.70.3 spikes/stage2/capture/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
e2e="$root/tests/e2e"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
SLOT="${CAP_SLOT:-4}"
export BDS_CONTAINER="filmcam-bds-s$SLOT" E2E_DATA=".data-$BDS_VERSION-s$SLOT" E2E_BUILD=".build-s$SLOT" E2E_BOT_PORT="$((19170 + SLOT))"
export ALLOW_CHEATS=true DEFAULT_PLAYER_PERMISSION_LEVEL=operator
export CAP_BP_DIR="$here/.build/filmcam_bp" CAP_LEVEL="${CAP_LEVEL:-filmcam-cap}"
DC=(docker compose -p "filmcam-e2e-s$SLOT" -f "$e2e/docker-compose.yml" -f "$here/compose.cap.yml")
C="$BDS_CONTAINER"
data="$e2e/$E2E_DATA"; world="$data/worlds/$CAP_LEVEL"
logdir="$here/logs"; mkdir -p "$logdir"
[[ -d "/tmp/bedrock-locks/filmcam-e2e-s$SLOT" ]] || { echo "take the slot lock /tmp/bedrock-locks/filmcam-e2e-s$SLOT first" >&2; exit 2; }
token_file="$here/.build/run-token"
release_token() { [[ -s "$token_file" ]] && rm -rf "$(cat "$token_file")" && rm -f "$token_file"; true; }
if [[ "${1:-}" == stop ]]; then "${DC[@]}" stop >/dev/null 2>&1 || true; release_token; echo stopped; exit 0; fi
if [[ ! -s "$token_file" ]]; then
  got=""
  for i in 1 2 3; do if mkdir "/tmp/bedrock-locks/filmcam-run-$i" 2>/dev/null; then got="/tmp/bedrock-locks/filmcam-run-$i"; break; fi; done
  [[ -n "$got" ]] || { echo "no free run token (three BDS already run)" >&2; exit 3; }
  echo "filmcam capture spike slot $SLOT $(date)" > "$got/owner"; mkdir -p "$here/.build"; echo "$got" > "$token_file"
fi
lines() { docker logs "$C" 2>&1 | wc -l | tr -d ' '; }
wait_log() { for ((i = 0; i < $3; i += 2)); do docker logs "$C" 2>&1 | tail -n +"$1" | LC_ALL=C tr -d '\000' | grep -aE "$2" >/dev/null && return 0; sleep 2; done; return 1; }
"$here/build.sh"
[[ -d "$data" ]] || { echo "no $data (run E2E_SLOT=$SLOT BDS_VERSION=$BDS_VERSION tests/e2e/run.sh once)" >&2; exit 2; }
if [[ ! -f "$world/level.dat" ]]; then
  echo "== creating $CAP_LEVEL on BDS $BDS_VERSION"
  "${DC[@]}" up -d >/dev/null
  s=$(( $(lines) + 1 )); "${DC[@]}" restart >/dev/null
  wait_log "$s" "Server started" 600 || { echo "no 'Server started'" >&2; exit 1; }
  "${DC[@]}" stop >/dev/null
fi
python3 -I - "$world" "$CAP_BP_DIR/manifest.json" <<'PY'
import json, sys, pathlib
m = json.loads(pathlib.Path(sys.argv[2]).read_text())
pathlib.Path(sys.argv[1], "world_behavior_packs.json").write_text(json.dumps([{"pack_id": m["header"]["uuid"], "version": m["header"]["version"]}]))
PY
"${DC[@]}" up -d >/dev/null
s=$(( $(lines) + 1 )); "${DC[@]}" restart >/dev/null
if ! wait_log "$s" "FILMCAM_CAP_LOADED" 600; then echo "the spike did not load" >&2; docker logs "$C" 2>&1 | tail -n +"$s" | tail -40 >&2; exit 1; fi
docker logs "$C" 2>&1 | tail -n +"$s" > "$logdir/boot-$BDS_VERSION.txt"
echo "== errors/warnings since start:"; grep -naE " (ERROR|WARN)\]|\]\[(error|warning)\]|Error" "$logdir/boot-$BDS_VERSION.txt" | grep -v FILMCAM_ | head -20 || echo "   (none)"
echo "== capture spike loaded on BDS $BDS_VERSION ($C, world $CAP_LEVEL)"
