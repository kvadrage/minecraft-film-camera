#!/usr/bin/env bash
# SPIKE v0.2 thermal on the headless BDS of E2E slot 3 (container filmcam-bds-s3, data tests/e2e/.data-<v>-s3, build
# tests/e2e/.build-s3, world filmcam-th). Hold /tmp/bedrock-locks/filmcam-e2e-s3 and one run token
# /tmp/bedrock-locks/filmcam-run-N while it runs (docs/agents/PROTOCOL.md).
#   BDS_VERSION=1.26.66.1 spikes/stage2/thermal/bds.sh start     build + (re)start (default 1.26.66.1)
#   spikes/stage2/thermal/bds.sh op '{"op":"…"}' [timeout-s]       one probe op → its FILMCAM_TH answer (+ logs/ops-<v>.jsonl)
#   spikes/stage2/thermal/bds.sh wait '<regex>' [timeout-s]        wait for a log line (FILMCAM_THW results)
#   spikes/stage2/thermal/bds.sh cmd '<console command>'  |  log [n]  |  reload  |  stop
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
e2e="$root/tests/e2e"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
export BDS_CONTAINER=filmcam-bds-s3 E2E_DATA=".data-$BDS_VERSION-s3" E2E_BUILD=.build-s3 E2E_BOT_PORT=19173
export ALLOW_CHEATS=true DEFAULT_PLAYER_PERMISSION_LEVEL=member
C=$BDS_CONTAINER
DC=(docker compose -p filmcam-e2e-s3 -f "$e2e/docker-compose.yml" -f "$here/compose.th.yml")
data="$e2e/$E2E_DATA"
logs="$here/logs"; mkdir -p "$logs"
lines() { docker logs "$C" 2>&1 | wc -l | tr -d ' '; }
since() { docker logs "$C" 2>&1 | tail -n +"$1" | LC_ALL=C tr -d '\000'; }
waitre() { # start regex timeout
  for ((i = 0; i < $3 * 2; i++)); do since "$1" | grep -aE "$2" >/dev/null && return 0; sleep 0.5; done; return 1; }
need_locks() {
  [[ -d /tmp/bedrock-locks/filmcam-e2e-s3 ]] || { echo "take /tmp/bedrock-locks/filmcam-e2e-s3 first" >&2; exit 2; }
  ls -d /tmp/bedrock-locks/filmcam-run-* >/dev/null 2>&1 || { echo "take a run token first" >&2; exit 2; }
}
case "${1:-}" in
  start)
    need_locks
    [[ -f "$data/worlds/filmcam-e2e/level.dat" ]] || { echo "no slot-3 E2E world for $BDS_VERSION ($data)" >&2; exit 2; }
    "$here/build.sh"
    if [[ ! -f "$data/worlds/filmcam-th/level.dat" ]]; then
      "${DC[@]}" stop >/dev/null 2>&1 || true
      cp -cR "$data/worlds/filmcam-e2e" "$data/worlds/filmcam-th"; echo filmcam-th > "$data/worlds/filmcam-th/levelname.txt"
    fi
    python3 -I - "$data/worlds/filmcam-th" "$e2e/.build-s3/filmcam_bp/manifest.json" <<'PY'
import json, sys, pathlib
m = json.loads(pathlib.Path(sys.argv[2]).read_text())
pathlib.Path(sys.argv[1], "world_behavior_packs.json").write_text(json.dumps([{"pack_id": m["header"]["uuid"], "version": m["header"]["version"]}]))
PY
    "${DC[@]}" up -d >/dev/null
    s=$(( $(lines) + 1 ))
    "${DC[@]}" restart >/dev/null
    waitre "$s" "FILMCAM_TH_SIMS loaded" 300 || { since "$s" | tail -30; exit 1; }
    waitre "$s" "Server started" 300 || true
    since "$s" > "$logs/boot-$BDS_VERSION.txt"
    echo "== content log errors since start:"; grep -aE "\[(ERROR|WARN)\]|\]\[(error|warning)\]|Error" "$logs/boot-$BDS_VERSION.txt" | grep -v FILMCAM | head -20 || echo "   (none)"
    echo "== spike up on BDS $BDS_VERSION (slot 3, world filmcam-th)";;
  reload)
    "$here/build.sh" >/dev/null; s=$(( $(lines) + 1 )); "$e2e/bds-cmd.sh" reload; waitre "$s" "FILMCAM_TH_SIMS loaded" 120 && echo reloaded;;
  op)
    s=$(( $(lines) + 1 ))
    for attempt in 1 2 3; do
      "$e2e/bds-cmd.sh" "scriptevent filmcam_th:op $2"
      if waitre "$s" "FILMCAM_TH \{" "${3:-30}"; then break; fi
    done
    l=$(since "$s" | grep -a -m1 "FILMCAM_TH {" || true)
    [[ -n "$l" ]] || { echo "no answer"; since "$s" | tail -5; exit 1; }
    echo "${l#*FILMCAM_TH }" | tee -a "$logs/ops-$BDS_VERSION.jsonl";;
  wait)
    s=$(( $(lines) - 400 )); (( s < 1 )) && s=1
    waitre "$s" "$2" "${3:-60}" && since "$s" | grep -a "$2" | tail -1 | sed 's/.*FILMCAM_THW //' | tee -a "$logs/ops-$BDS_VERSION.jsonl";;
  cmd) "$e2e/bds-cmd.sh" "$2"; sleep 1; docker logs "$C" 2>&1 | tail -3;;
  log) docker logs "$C" 2>&1 | tail -n "${2:-30}";;
  stop) "${DC[@]}" stop >/dev/null; echo stopped;;
  *) echo "usage: $0 start|op|wait|cmd|log|reload|stop" >&2; exit 2;;
esac
