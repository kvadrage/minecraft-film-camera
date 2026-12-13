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
#
# Requires Docker. First run downloads the itzg/minecraft-bedrock-server image and the
# BDS build (accepts the Minecraft EULA via EULA=TRUE in docker-compose.yml).
# Exit code 0 = every check passed.
set -euo pipefail
cd "$(dirname "$0")"

export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
KEEP=0
SMOKE=0
NOCHEATS=0
BOTS=0
for a in "$@"; do
  [[ "$a" == "--bots" ]] && BOTS=1 && NOCHEATS=1
  [[ "$a" == "--keep" ]] && KEEP=1
  [[ "$a" == "--smoke" ]] && SMOKE=1   # script-only checks, for BDS builds without world-level simulated players (< 1.21.120)
  [[ "$a" == "--nocheats" ]] && NOCHEATS=1
done
if [[ $NOCHEATS == 1 ]]; then export ALLOW_CHEATS=false; else export ALLOW_CHEATS=true; fi
if [[ $BOTS == 1 && -z "${BOT_PROTOCOL:-}" ]]; then
  # protocol of the bots' client (bedrock-protocol 3.61.0 knows up to 1.26.60): BDS 1.26.13.x = 1.26.10 (944), 1.26.66.x = 1.26.60
  case "$BDS_VERSION" in
    1.26.6*) export BOT_PROTOCOL=1.26.60;;
    1.26.1*) export BOT_PROTOCOL=1.26.10;;
    *) echo "run.sh --bots: no bot protocol known for BDS $BDS_VERSION (verified: 1.26.13.x, 1.26.66.x); set BOT_PROTOCOL=<x.y.z> to try one" >&2; exit 2;;
  esac
fi
C=filmcam-bds
DATA=".data-$BDS_VERSION"
WORLD="$DATA/worlds/filmcam-e2e"
LOG_OUT="$(pwd)/.build/e2e-$BDS_VERSION.log"

log_lines() { docker logs "$C" 2>&1 | wc -l | tr -d ' '; }
since() { docker logs "$C" 2>&1 | tail -n +"$1"; }
wait_for() { # <start-line> <regex> <timeout-seconds>
  local start=$1 re=$2 t=$3
  for ((i = 0; i < t; i += 2)); do
    since "$start" | grep -qE "$re" && return 0
    docker ps --format '{{.Names}}' | grep -qx "$C" || { echo "container stopped" >&2; return 1; }
    sleep 2
  done
  echo "timeout waiting for: $re" >&2
  return 1
}

python3 build_test_pack.py

# ── first boot: create the world, enable Beta APIs (simulated players), attach pack ──
if [[ ! -f "$WORLD/level.dat" ]]; then
  echo "== first boot of BDS $BDS_VERSION (downloads the server)"
  docker compose up -d >/dev/null
  wait_for 1 "Server started" 900
  docker compose stop >/dev/null
fi
if ! python3 -I - "$WORLD/level.dat" <<'EOF'
import sys
data = open(sys.argv[1], 'rb').read()
sys.exit(0 if b'gametest' in data else 1)
EOF
then
  docker compose stop >/dev/null 2>&1 || true
  python3 -I enable_beta_apis.py "$WORLD/level.dat"
fi
if [[ $BOTS == 1 && -f "$DATA/server.properties" ]]; then
  # the bots speak RakNet (jsp-raknet); BDS >= 1.26.5x defaults to NetherNet but still offers RakNet
  if grep -q '^transport=' "$DATA/server.properties"; then sed -i '' 's/^transport=.*/transport=raknet/' "$DATA/server.properties"; fi
fi
python3 - "$WORLD" <<'EOF'
import json, sys, pathlib
m = json.loads(pathlib.Path(".build/filmcam_bp/manifest.json").read_text())
pathlib.Path(sys.argv[1], "world_behavior_packs.json").write_text(
    json.dumps([{"pack_id": m["header"]["uuid"], "version": m["header"]["version"]}]))
EOF

echo "== starting BDS $BDS_VERSION"
docker compose up -d >/dev/null
S=$(( $(log_lines) + 1 ))
docker compose restart >/dev/null   # always pick up the freshly built pack
wait_for "$S" "FilmCamera\] v[0-9.]+ loaded" 600
LOAD_ERRORS=$(since "$S" | grep -E "\[(ERROR)\]|\]\[error\]|-error|Error" | grep -v "FILMCAM_E2E" || true)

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

: > "$LOG_OUT"
if [[ $SMOKE == 1 ]]; then
  echo "== smoke test"
  run_event filmcam_test:smoke '"phase":"smoke"' 300
elif [[ $BOTS == 1 ]]; then
  echo "== real-client bots (cheats off)"
  bot/setup.sh >/dev/null
  # BOT_PROTOCOL: chosen (or refused) at the top of this script
  node bot/run_bots.mjs >> "$LOG_OUT" 2>&1 || true
  grep -E 'FILMCAM_E2E \{"done"' "$LOG_OUT" | tail -1 || true
elif [[ $NOCHEATS == 1 ]]; then
  echo "== cheats off: the players' commands"
  run_event "filmcam_test:run #nocheats" 'FILMCAM_E2E \{"done"' 600
else
echo "== running suite"
run_event filmcam_test:run 'FILMCAM_E2E \{"done"' 1500
echo "== persistence: phase A"
run_event filmcam_test:persist_a '"phase":"A"' 300
echo "== restarting server"
S=$(( $(log_lines) + 1 ))
docker compose restart >/dev/null
wait_for "$S" "FilmCamera\] v[0-9.]+ loaded" 600
sleep 2
echo "== persistence: phase B"
run_event filmcam_test:persist_b '"phase":"B"' 300
fi

[[ $KEEP == 1 ]] || docker compose stop >/dev/null

# ── the form pages the scripted players and the bots saw, as readable text (RU + EN) ──
RENDER_OK=1
node render_forms.mjs "$LOG_OUT" "$DATA/resource_packs/vanilla/texts" .build || RENDER_OK=0

# ── report ──
python3 - "$LOG_OUT" "$BDS_VERSION" "$LOAD_ERRORS" "$RENDER_OK" <<'EOF'
import json, re, sys
path, version, load_errors, render_ok = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1"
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
print(f"BDS {version}: {len(checks) - len(failed)}/{len(checks)} checks passed")
sys.exit(1 if failed or load_errors.strip() or not checks or not render_ok or bad or reported != len(failed) else 0)
EOF
