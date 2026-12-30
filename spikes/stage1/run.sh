#!/usr/bin/env bash
# Stage-1 spikes on the headless BDS (docs/v0.1-SPEC.md §16): build the spike variant of the E2E test build and
# (re)start filmcam-bds on a separate world with it.
#   spikes/stage1/run.sh                      BDS 1.26.66.1, world filmcam-s1 (a copy of the E2E world), cheats on
#   BDS_VERSION=1.26.70.3 spikes/stage1/run.sh
#   BOTS=1 spikes/stage1/run.sh               cheats OFF, transport raknet (real-client bots on UDP 19143; 1.26.66.1 only)
#   NOEXP=1 spikes/stage1/run.sh              a fresh world WITHOUT experiments + a production-like manifest (S1)
#   FRAME_INTERACT=1 spikes/stage1/run.sh     the frame component also registers onPlayerInteract
#   RUN_TAG=x spikes/stage1/run.sh            boot log logs/boot-<version>-<world>[…]-x.txt (keeps the S1–S10 ones)
#   spikes/stage1/run.sh stop                 stop the container
# Then: spikes/stage1/op.sh '{"op":…}'  /  spikes/stage1/cmd.sh '<console command>'.
# Needs the E2E world of that version (tests/e2e/run.sh creates it) and the lock /tmp/bedrock-locks/filmcam-e2e.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
e2e="$root/tests/e2e"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
if [[ "${BOTS:-0}" == 1 ]]; then export ALLOW_CHEATS=false; else export ALLOW_CHEATS="${ALLOW_CHEATS:-true}"; fi
export DEFAULT_PLAYER_PERMISSION_LEVEL=member
if [[ "${NOEXP:-0}" == 1 ]]; then export S1_LEVEL=filmcam-s1-noexp; else export S1_LEVEL="${S1_LEVEL:-filmcam-s1}"; fi
export S1_RP_DIR="$here/.build/filmcam_rp"
DC=(docker compose -f "$e2e/docker-compose.yml" -f "$here/compose.s1.yml")
data="$e2e/.data-$BDS_VERSION"
world="$data/worlds/$S1_LEVEL"
logdir="$here/logs"; mkdir -p "$logdir"

if [[ "${1:-}" == stop ]]; then "${DC[@]}" stop >/dev/null; echo stopped; exit 0; fi
[[ -f "$data/worlds/filmcam-e2e/level.dat" ]] || { echo "no E2E world for $BDS_VERSION: run BDS_VERSION=$BDS_VERSION tests/e2e/run.sh first" >&2; exit 2; }

wait_log() { # <start-line> <regex> <timeout-s>
  for ((i = 0; i < $3; i += 2)); do
    docker logs filmcam-bds 2>&1 | tail -n +"$1" | grep -qE "$2" && return 0
    sleep 2
  done
  return 1
}

"$here/build.sh"

if [[ ! -f "$world/level.dat" ]]; then
  if [[ "${NOEXP:-0}" == 1 ]]; then
    echo "== creating $S1_LEVEL (no experiments) on BDS $BDS_VERSION"
    "${DC[@]}" up -d >/dev/null
    start=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
    "${DC[@]}" restart >/dev/null
    wait_log "$start" "Server started" 600 || { echo "world creation: no 'Server started'" >&2; exit 1; }
    "${DC[@]}" stop >/dev/null
  else
    "${DC[@]}" stop >/dev/null 2>&1 || true
    cp -R "$data/worlds/filmcam-e2e" "$world"
    echo "$S1_LEVEL" > "$world/levelname.txt"
  fi
fi
if [[ "${BOTS:-0}" == 1 ]] && grep -q '^transport=' "$data/server.properties"; then
  sed -i '' 's/^transport=.*/transport=raknet/' "$data/server.properties"
fi
python3 -I - "$world" "$e2e/.build/filmcam_bp/manifest.json" "$S1_RP_DIR/manifest.json" <<'PY'
import json, sys, pathlib
w = pathlib.Path(sys.argv[1])
for f, mf in (("world_behavior_packs.json", sys.argv[2]), ("world_resource_packs.json", sys.argv[3])):
    m = json.loads(pathlib.Path(mf).read_text())
    (w / f).write_text(json.dumps([{"pack_id": m["header"]["uuid"], "version": m["header"]["version"]}]))
PY

"${DC[@]}" up -d >/dev/null
start=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
"${DC[@]}" restart >/dev/null
marker=FILMCAM_S1_LOADED; [[ "${NOEXP:-0}" == 1 ]] && marker=FILMCAM_S1_NOEXP_DONE
if ! wait_log "$start" "$marker" 600; then
  echo "the spike module did not report $marker" >&2; docker logs filmcam-bds 2>&1 | tail -n +"$start" | tail -40 >&2; exit 1
fi
sleep 2
tag="$BDS_VERSION-$S1_LEVEL"; [[ "${BOTS:-0}" == 1 ]] && tag+=-bots; [[ "${FRAME_INTERACT:-0}" == 1 ]] && tag+=-fi; true
[[ -n "${RUN_TAG:-}" ]] && tag+="-$RUN_TAG"; true   # RUN_TAG=s13: keep earlier boot logs (S11+ runs)
docker logs filmcam-bds 2>&1 | tail -n +"$start" > "$logdir/boot-$tag.txt"
echo "== content log (errors/warnings) since start:"
grep -nE " (ERROR|WARN)\]|\]\[(error|warning)\]|-error|-warning|Error|Warning" "$logdir/boot-$tag.txt" | grep -v "FILMCAM_" || echo "   (none)"
echo "== spike loaded on BDS $BDS_VERSION, world $S1_LEVEL, cheats $ALLOW_CHEATS (boot log: spikes/stage1/logs/boot-$tag.txt)"
