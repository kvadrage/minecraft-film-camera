#!/usr/bin/env bash
# One world through two versions of the add-on and back (docs/v0.3-PLAN.md, gate 4). Runs under run-locked.sh, which
# takes the slot's lock and a run token:
#
#   E2E_SLOT=5 E2E_RUN_SH=tests/e2e/run-upgrade.sh tests/e2e/run-locked.sh --bot
#   … BDS_VERSION=1.26.70.3 …  without --bot (no bot protocol is known for it)
#   … --steps "back again"     goes on from the world an earlier run kept before that step
#   … --steps lost             `again` with nobody near for five minutes: a snapshot left on the ground
#
# Steps: make (genuine old data in a new world, by the released version), forward (this version), back (the released
# one again), again (this version). Each runs scripts/e2e_upgrade_walk.js inside that version's own test build; --bot
# adds a real client whose inventory lives through all four (bot/upgrade_bot.mjs). upgrade_report.mjs then compares the
# dumps and develops the old records with the old version's own modules.
# UPGRADE_FROM   the released version's tag (v0.2.1-beta): its src/ and tests/e2e/ come from git archive
# UPGRADE_OUT    where the logs, the old sources and a copy of the world after each step go (<build>/upgrade-<version>)
set -euo pipefail
cd "$(dirname "$0")"

export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
FROM="${UPGRADE_FROM:-v0.2.1-beta}"
STEPS="make forward back again"
BOT=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --bot) BOT=1;;
    --steps) STEPS="$2"; shift;;
    *) echo "run-upgrade.sh: unknown flag $1" >&2; exit 2;;
  esac
  shift
done
if [[ $BOT == 1 && -z "${BOT_PROTOCOL:-}" ]]; then
  case "$BDS_VERSION" in
    1.26.6*) export BOT_PROTOCOL=1.26.60;;
    *) echo "run-upgrade.sh --bot: no bot protocol known for BDS $BDS_VERSION" >&2; exit 2;;
  esac
fi
SLOT="${E2E_SLOT:-}"
SUF="${SLOT:+-s$SLOT}"
C="filmcam-bds$SUF"
export BDS_CONTAINER="$C" E2E_DATA=".data-$BDS_VERSION$SUF" E2E_BUILD=".build$SUF" ALLOW_CHEATS=true
if [[ -n "$SLOT" ]]; then export E2E_BOT_PORT="${E2E_BOT_PORT:-$((19170 + SLOT))}"; fi
OUT="${UPGRADE_OUT:-$PWD/$E2E_BUILD/upgrade-$BDS_VERSION}"
WORLD="$E2E_DATA/worlds/filmcam-e2e"
PACK="$E2E_BUILD/filmcam_bp"
mkdir -p "$OUT" "$PACK"
dc() { docker compose -p "filmcam-e2e$SUF" "$@"; }
log_lines() { if docker inspect "$C" >/dev/null 2>&1; then docker logs "$C" 2>&1 | wc -l | tr -d ' '; else echo 0; fi; }
since() { docker logs "$C" 2>&1 | tail -n +"$1" | LC_ALL=C tr -d '\000'; }
wait_for() { # <start-line> <regex> <timeout-seconds>
  for ((i = 0; i < $3; i += 2)); do
    since "$1" | grep -aE "$2" >/dev/null && return 0
    docker ps --format '{{.Names}}' | grep -x "$C" >/dev/null || { echo "container stopped" >&2; return 1; }
    sleep 2
  done
  echo "timeout waiting for: $2" >&2
  return 1
}
run_event() { # <scriptevent id and message> <done-regex> <timeout>
  local s
  s=$(( $(log_lines) + 1 ))
  for _ in 1 2 3 4 5 6; do
    ./bds-cmd.sh "scriptevent $1"
    if wait_for "$s" "Script event ${1%% *} has been sent" 10 2>/dev/null; then wait_for "$s" "$2" "$3"; return; fi
  done
  echo "server never acknowledged scriptevent $1" >&2
  return 1
}

if [[ ! -d "$E2E_DATA" ]]; then
  main="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/tests/e2e"
  for src in ".data-$BDS_VERSION" "$main/.data-$BDS_VERSION"; do
    if [[ -d "$src" ]]; then echo "== cloning a cache of BDS $BDS_VERSION"; cp -cR "$src" "$E2E_DATA"; break; fi
  done
  [[ -d "$E2E_DATA" ]] || { echo "no cache of BDS $BDS_VERSION: run tests/e2e/run.sh once" >&2; exit 2; }
fi
docker rm "$C" >/dev/null 2>&1 || true   # a stopped one of another checkout or version; docker refuses a running one
if docker inspect "$C" >/dev/null 2>&1; then echo "$C is running: not ours" >&2; exit 2; fi
trap 'dc stop >/dev/null 2>&1 || true' EXIT

# ── the two test builds: each version's own pack and harness, and this checkout's walk ──
OLD="$OUT/old"
if [[ ! -d "$OLD" ]]; then
  mkdir -p "$OLD"
  git -C "$(git rev-parse --show-toplevel)" archive "$FROM" src tests/e2e package.json | tar -x -C "$OLD"
fi
build() { # <tests/e2e dir> <target>
  python3 - "$1" "$2" <<'PY'
import json, os, pathlib, shutil, subprocess, sys
here, out = pathlib.Path(sys.argv[1]).resolve(), pathlib.Path(sys.argv[2])
subprocess.run([sys.executable, str(here / "build_test_pack.py")], check=True, env={**os.environ, "E2E_BUILD": ".build-walk"})
if out.exists(): shutil.rmtree(out)
shutil.move(str(here / ".build-walk" / "filmcam_bp"), out)
shutil.rmtree(here / ".build-walk")
shutil.copy("scripts/e2e_upgrade_walk.js", out / "scripts" / "e2e_upgrade_walk.js")
(out / "scripts" / "e2e_entry.js").write_text("".join(f'import "./{f}.js";\n' for f in ("main", "e2e_harness", "e2e_upgrade_walk")))
PY
}
build "$OLD/tests/e2e" "$OUT/pack-old"
build "$PWD" "$OUT/pack-new"
version_of() { python3 -c 'import json,sys; print(".".join(map(str, json.load(open(sys.argv[1]))["header"]["version"])))' "$1/manifest.json"; }

use_pack() { find "$PACK" -mindepth 1 -delete; cp -R "$1/." "$PACK/"; }   # the mounted folder itself stays
use_world() { rm -rf "$WORLD"; mkdir -p "$(dirname "$WORLD")"; cp -cR "$1" "$WORLD"; }
if [[ " $STEPS " == *" make "* ]]; then
  echo "== a new world on BDS $BDS_VERSION"
  rm -rf "$WORLD"
  use_pack "$OUT/pack-old"
  dc up -d >/dev/null
  wait_for 1 "Server started" 900
  dc stop >/dev/null
  python3 -I enable_beta_apis.py "$WORLD/level.dat"
  rm -rf "$OUT/world-0"; cp -cR "$WORLD" "$OUT/world-0"
fi

RC=0
for STEP in $STEPS; do
  case "$STEP" in
    make) BEFORE=0; BUILD=old;;
    forward) BEFORE=make; BUILD=new;;
    back) BEFORE=forward; BUILD=old;;
    again|lost) BEFORE=back; BUILD=new;;
    *) echo "unknown step $STEP" >&2; exit 2;;
  esac
  use_world "$OUT/world-$BEFORE"
  use_pack "$OUT/pack-$BUILD"
  # the host switches by hand: only this version is installed and the world's pack list names it
  python3 - "$PACK/manifest.json" "$WORLD/world_behavior_packs.json" <<'PY'
import json, pathlib, sys
h = json.loads(pathlib.Path(sys.argv[1]).read_text())["header"]
pathlib.Path(sys.argv[2]).write_text(json.dumps([{"pack_id": h["uuid"], "version": h["version"]}]))
PY
  if [[ $BOT == 1 ]]; then sed -i '' 's/^transport=.*/transport=raknet/' "$E2E_DATA/server.properties"; fi
  V="$(version_of "$PACK")"
  echo "== $STEP: Film Camera $V on BDS $BDS_VERSION"
  S=$(( $(log_lines) + 1 ))
  dc up -d >/dev/null
  wait_for "$S" "FilmCamera\] v$V loaded" 600
  run_event "filmcam_walk:step $STEP" "FILMCAM_E2E \{\"done\":true,\"phase\":\"$STEP\"" 3600 || RC=1
  if [[ $BOT == 1 && $RC == 0 ]]; then
    bot/setup.sh >/dev/null
    node bot/upgrade_bot.mjs "$STEP" > "$OUT/$STEP-bot.log" 2>&1 || true
  fi
  run_event "filmcam_walk:dump $STEP.end" "FILMCAM_WALK \{\"dumped\":\"$STEP.end\"" 300 || RC=1
  dc stop >/dev/null
  since "$S" > "$OUT/$STEP.log"
  rm -rf "$OUT/world-$STEP"; cp -cR "$WORLD" "$OUT/world-$STEP"
  [[ $RC == 0 ]] || { echo "== $STEP did not finish: $OUT/$STEP.log" >&2; exit 1; }
done
node upgrade_report.mjs "$OUT"
