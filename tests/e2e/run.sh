#!/usr/bin/env bash
# End-to-end test of the Film Camera addon on a headless Bedrock Dedicated Server.
#
#   tests/e2e/run.sh                 # BDS 1.26.66.1 (default: the owner's iPad build), full suite + restart test
#   BDS_VERSION=1.26.30.5 tests/e2e/run.sh   # the minimum supported game (min_engine_version 1.26.30)
#   BDS_VERSION=1.26.70.3 tests/e2e/run.sh   # the newest build (the retail client in the emulator)
#   tests/e2e/run.sh --keep          # leave the server running afterwards
#   tests/e2e/run.sh --smoke         # load + script-only checks (for BDS builds without world-level simulated players, < 1.21.120)
#   tests/e2e/run.sh --nocheats      # cheats OFF: the tests tagged { nocheats: true } (the players' /filmcam: commands)
#   tests/e2e/run.sh --bots          # cheats OFF, REAL clients (bedrock-protocol bots, tests/e2e/bot/run_bots.mjs)
#   tests/e2e/run.sh --endurance     # only the endurance part: 504 photos and their developments in one session, memory logged
#                                    # (about 30 min); E2E_ENDURANCE="504 nodevelop" or "504 noview" leaves a part out
#   E2E_FILTER="capture:" tests/e2e/run.sh   # only the tests whose names contain one of the comma-separated words
#                                    # (each engine area's tests start with "<area>: "; the persistence phases still run)
#   E2E_SLOT=2 tests/e2e/run.sh      # a parallel slot: container filmcam-bds-s2, data .data-<v>-s2 (an APFS clone,
#                                    # nothing downloaded), build .build-s2, bot port 19172, lock filmcam-e2e-s2.
#                                    # Slots let worktrees test at the same time (docs/agents/PROTOCOL.md).
#
# Requires Docker. First run downloads the itzg/minecraft-bedrock-server image and the
# BDS build (accepts the Minecraft EULA via EULA=TRUE in docker-compose.yml).
# Output: <build>/e2e-<version><mode>.log and <build>/forms-<lang><mode>.md, mode "" (full suite), "-nocheats", "-bots",
# "-smoke" or "-endurance", plus "-filter" with E2E_FILTER — a run never overwrites another mode's evidence.
# Exit code 0 = every check passed.
set -euo pipefail
cd "$(dirname "$0")"

export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
FILTER="${E2E_FILTER:-}"
KEEP=0
SMOKE=0
NOCHEATS=0
BOTS=0
ENDURANCE=0
for a in "$@"; do
  [[ "$a" == "--bots" ]] && BOTS=1 && NOCHEATS=1
  [[ "$a" == "--keep" ]] && KEEP=1
  [[ "$a" == "--smoke" ]] && SMOKE=1   # script-only checks, for BDS builds without world-level simulated players (< 1.21.120)
  [[ "$a" == "--nocheats" ]] && NOCHEATS=1
  [[ "$a" == "--endurance" ]] && ENDURANCE=1
done
# read by build_test_pack.py: without the flag the endurance part is not in the test pack at all
if [[ $ENDURANCE == 1 ]]; then export E2E_ENDURANCE="${E2E_ENDURANCE:-504}"; else unset E2E_ENDURANCE; fi
if [[ $NOCHEATS == 1 ]]; then export ALLOW_CHEATS=false; else export ALLOW_CHEATS=true; fi
if [[ $BOTS == 1 && -z "${BOT_PROTOCOL:-}" ]]; then
  # protocol of the bots' client (bedrock-protocol 3.61.0 knows up to 1.26.60): BDS 1.26.13.x = 1.26.10 (944), 1.26.66.x = 1.26.60
  case "$BDS_VERSION" in
    1.26.6*) export BOT_PROTOCOL=1.26.60;;
    1.26.1*) export BOT_PROTOCOL=1.26.10;;
    *) echo "run.sh --bots: no bot protocol known for BDS $BDS_VERSION (verified: 1.26.13.x, 1.26.66.x); set BOT_PROTOCOL=<x.y.z> to try one" >&2; exit 2;;
  esac
fi
# ── slot: container, compose project, data and build dirs, bot port (E2E_SLOT unset = the classic names) ──
SLOT="${E2E_SLOT:-}"
SUF="${SLOT:+-s$SLOT}"
C="filmcam-bds$SUF"
PROJECT="filmcam-e2e$SUF"
export BDS_CONTAINER="$C"
DATA=".data-$BDS_VERSION$SUF"
export E2E_DATA="$DATA"
export E2E_BUILD=".build$SUF"
if [[ -n "$SLOT" ]]; then export E2E_BOT_PORT="${E2E_BOT_PORT:-$((19170 + SLOT))}"; fi
dc() { docker compose -p "$PROJECT" "$@"; }
if [[ ! -d "$DATA" ]]; then
  # clone (APFS copy-on-write, instant) instead of downloading: from this checkout's classic cache, else from the
  # main checkout's (a worktree has no caches of its own)
  main="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/tests/e2e"
  for src in ".data-$BDS_VERSION" "$main/.data-$BDS_VERSION"; do
    if [[ -d "$src" && "$src" != "$DATA" ]]; then echo "== cloning $src → $DATA"; cp -cR "$src" "$DATA"; break; fi
  done
fi
if [[ ! -d bot/node_modules && -d "$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/tests/e2e/bot/node_modules" ]]; then
  ln -s "$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/tests/e2e/bot/node_modules" bot/node_modules
fi
WORLD="$DATA/worlds/filmcam-e2e"
mkdir -p "$E2E_BUILD"
# one log (and one set of form pages) per mode, so a --nocheats or filtered run never overwrites the full suite's
MODE=""
if [[ $SMOKE == 1 ]]; then MODE="-smoke"; elif [[ $BOTS == 1 ]]; then MODE="-bots"; elif [[ $NOCHEATS == 1 ]]; then MODE="-nocheats"; elif [[ $ENDURANCE == 1 ]]; then MODE="-endurance"; fi
if [[ -n "$FILTER" ]]; then MODE="$MODE-filter"; fi
LOG_OUT="$(pwd)/$E2E_BUILD/e2e-$BDS_VERSION$MODE.log"

log_lines() { docker logs "$C" 2>&1 | wc -l | tr -d ' '; }
# A server log can hold a NUL byte, and grep then prints "Binary file (standard input) matches" instead of the lines:
# since() strips NULs, and every grep of a log reads it as text (-a; tests/unit/e2e_scripts.test.mjs checks both).
since() { docker logs "$C" 2>&1 | tail -n +"$1" | LC_ALL=C tr -d '\000'; }
wait_for() { # <start-line> <regex> <timeout-seconds>
  local start=$1 re=$2 t=$3
  for ((i = 0; i < t; i += 2)); do
    # no grep -q: with pipefail an early grep exit gives docker logs SIGPIPE (141) once the log outgrows the pipe
    # buffer, and the match would read as a failure
    since "$start" | grep -aE "$re" >/dev/null && return 0
    docker ps --format '{{.Names}}' | grep -x "$C" >/dev/null || { echo "container stopped" >&2; return 1; }
    sleep 2
  done
  echo "timeout waiting for: $re" >&2
  return 1
}

python3 build_test_pack.py

# ── first boot: create the world, enable Beta APIs (simulated players), attach pack ──
if [[ ! -f "$WORLD/level.dat" ]]; then
  echo "== first boot of BDS $BDS_VERSION (downloads the server)"
  dc up -d >/dev/null
  wait_for 1 "Server started" 900
  dc stop >/dev/null
fi
if ! python3 -I - "$WORLD/level.dat" <<'EOF'
import sys
data = open(sys.argv[1], 'rb').read()
sys.exit(0 if b'gametest' in data else 1)
EOF
then
  dc stop >/dev/null 2>&1 || true
  python3 -I enable_beta_apis.py "$WORLD/level.dat"
fi
if [[ $BOTS == 1 && -f "$DATA/server.properties" ]]; then
  # the bots speak RakNet (jsp-raknet); BDS >= 1.26.5x defaults to NetherNet but still offers RakNet
  if grep -q '^transport=' "$DATA/server.properties"; then sed -i '' 's/^transport=.*/transport=raknet/' "$DATA/server.properties"; fi
fi
python3 - "$WORLD" <<'EOF'
import json, os, sys, pathlib
m = json.loads(pathlib.Path(os.environ["E2E_BUILD"], "filmcam_bp/manifest.json").read_text())
pathlib.Path(sys.argv[1], "world_behavior_packs.json").write_text(
    json.dumps([{"pack_id": m["header"]["uuid"], "version": m["header"]["version"]}]))
EOF

echo "== starting BDS $BDS_VERSION"
dc up -d >/dev/null
S=$(( $(log_lines) + 1 ))
dc restart >/dev/null   # always pick up the freshly built pack
wait_for "$S" "FilmCamera\] v[0-9.]+ loaded" 600
# BDS writes "[<date> <time> ERROR] [Blocks] …"; its own banner about the NetherNet transport is not ours
LOAD_ERRORS=$(since "$S" | grep -aE "ERROR\]|\]\[error\]|-error|Error" | grep -avE "FILMCAM_E2E|ERROR\][[:space:]]*(=|$)|NetherNet|transport=nethernet|bedrock_server_how_to" || true)

run_event() { # <scriptevent id> <done-regex> <timeout>
  local s
  s=$(( $(log_lines) + 1 ))
  # console input is occasionally dropped right after a (re)start — resend until acknowledged
  local sent=0
  for attempt in 1 2 3 4 5 6; do
    ./bds-cmd.sh "scriptevent $1"
    if wait_for "$s" "Script event ${1%% *} has been sent" 10 2>/dev/null; then sent=1; break; fi
  done
  [[ $sent == 1 ]] || { echo "server never acknowledged scriptevent $1" >&2; return 1; }
  wait_for "$s" "$2" "$3"
  since "$s" >> "$LOG_OUT"
}

# The server's memory from outside, a line every 15 s until the container stops: its process (resident, of that not from
# files, swapped out) and the whole container.
memory_log() {
  # one failed `docker exec` (a loaded Mac) must not end the log
  while [[ "$(docker inspect -f '{{.State.Running}}' "$C" 2>/dev/null)" == true ]]; do
    docker exec "$C" bash -c '
    for p in /proc/[0-9]*; do
      c=$(tr "\0" " " < "$p/cmdline" 2>/dev/null || true)
      [[ "$c" == ./bedrock_server-* ]] || continue
      v() { while read -r k n _; do [[ "$k" == "$1:" ]] && echo "$n"; done < "$p/status"; }
      echo "FILMCAM_MEM {\"t\":\"$(date -u +%FT%TZ)\",\"rssKB\":$(v VmRSS),\"anonKB\":$(v RssAnon),\"swapKB\":$(v VmSwap),\"containerKB\":$(($(cat /sys/fs/cgroup/memory.current) / 1024))}"
    done' >> "$LOG_OUT" 2>/dev/null || true
    sleep 15
  done
}

ENDURANCE_OK=1
: > "$LOG_OUT"
if [[ $SMOKE == 1 ]]; then
  echo "== smoke test"
  run_event filmcam_test:smoke '"phase":"smoke"' 300
elif [[ $BOTS == 1 ]]; then
  echo "== real-client bots (cheats off)"
  bot/setup.sh >/dev/null
  # BOT_PROTOCOL: chosen (or refused) at the top of this script
  node bot/run_bots.mjs >> "$LOG_OUT" 2>&1 || true
  grep -aE 'FILMCAM_E2E \{"done"' "$LOG_OUT" | tail -1 || true
elif [[ $NOCHEATS == 1 ]]; then
  echo "== cheats off: the players' commands"
  # v0.2: ~1,200 checks tagged nocheats (whole flows, the upgrade); 600 s timed out on a loaded Mac (2026-12-17)
  run_event "filmcam_test:run #nocheats${FILTER:+ $FILTER}" 'FILMCAM_E2E \{"done"' 2400
elif [[ $ENDURANCE == 1 ]]; then
  echo "== endurance: $E2E_ENDURANCE"
  memory_log &
  MEMORY=$!
  # a server that stopped, or a run that never ended, leaves its log too: the report below finds no end in it
  run_event "filmcam_test:run endurance:" 'FILMCAM_E2E \{"done"' "${E2E_ENDURANCE_WAIT:-21600}" || true
  kill "$MEMORY" 2>/dev/null || true
  wait "$MEMORY" 2>/dev/null || true
  docker inspect -f 'FILMCAM_SERVER {"running":{{.State.Running}},"exit":{{.State.ExitCode}},"oom":{{.State.OOMKilled}}}' "$C" >> "$LOG_OUT"
  node endurance_report.mjs "$LOG_OUT" || ENDURANCE_OK=0
else
echo "== running suite"
# v0.2: the full suite takes ~18 min alone on emulated BDS, longer with other servers and the emulator running
run_event "filmcam_test:run${FILTER:+ $FILTER}" 'FILMCAM_E2E \{"done"' 3000
echo "== persistence: phase A"
run_event filmcam_test:persist_a '"phase":"A"' 300
echo "== restarting server"
S=$(( $(log_lines) + 1 ))
dc restart >/dev/null
wait_for "$S" "FilmCamera\] v[0-9.]+ loaded" 600
sleep 2
echo "== persistence: phase B"
run_event filmcam_test:persist_b '"phase":"B"' 300
fi

[[ $KEEP == 1 ]] || dc stop >/dev/null

# ── the form pages the scripted players and the bots saw, as readable text (RU + EN) ──
RENDER_OK=1
node render_forms.mjs "$LOG_OUT" "$DATA/resource_packs/vanilla/texts" "$E2E_BUILD" "$MODE" || RENDER_OK=0

# ── report ──
python3 - "$LOG_OUT" "$BDS_VERSION" "$LOAD_ERRORS" "$RENDER_OK" "$ENDURANCE_OK" <<'EOF'
import json, re, sys
path, version, load_errors, render_ok, endurance_ok = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1", sys.argv[5] == "1"
checks, bad, dones = [], [], []
for line in open(path, encoding="utf-8", errors="replace"):
    if "FILMCAM_E2E {" not in line:
        continue
    m = re.search(r"FILMCAM_E2E (\{.*\})\s*$", line)
    try:
        o = json.loads(m.group(1)) if m else None
    except ValueError:
        o = None
    if o is None:
        bad.append(line.strip()[:200])
        continue
    if "check" in o:
        checks.append(o)
    if o.get("done"):
        dones.append(o)
failed = [c for c in checks if not c["pass"]]
if bad:
    print(f"{len(bad)} FILMCAM_E2E line(s) could not be parsed — a check may be missing:")
    for b in bad[:5]:
        print("   ", b)
reported = sum(d.get("failed", 0) for d in dones)
if reported != len(failed):
    print(f"the suite reported {reported} failure(s), the log has {len(failed)}")
for c in checks:
    print(("  PASS " if c["pass"] else "  FAIL ") + f'{c["test"]} :: {c["check"]}' +
          ("" if c["pass"] else f'   detail={json.dumps(c.get("detail"))[:300]}'))
print()
if load_errors.strip():
    print("Content-log errors while loading:\n" + load_errors)
if not render_ok:
    print("Form pages: render_forms failed — missing lang keys, coloured button labels or characters outside the pixel font (see above)")
if not endurance_ok:
    print("Endurance: the report above names what failed")
print(f"BDS {version}: {len(checks) - len(failed)}/{len(checks)} checks passed")
sys.exit(1 if failed or load_errors.strip() or not checks or not render_ok or not endurance_ok or bad or reported != len(failed) else 0)
EOF
