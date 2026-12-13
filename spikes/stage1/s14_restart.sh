#!/usr/bin/env bash
# S14: restart filmcam-bds with a graceful stop (docker stop -t ${S14_STOP_T:-300}, so a big save is never SIGKILLed) and time the
# shutdown and the boot from the BDS log timestamps. The container keeps its config (env, mounts): nothing is rebuilt.
#   spikes/stage1/s14_restart.sh <label>      → appends a summary to logs/s14-restarts-<BDS_VERSION>.txt
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
label="${1:-restart}"
out="$here/logs/s14-restarts-${BDS_VERSION:-unknown}.txt"
now() { python3 -c 'import time; print(int(time.time() * 1000))'; }
L0=$(docker logs filmcam-bds 2>&1 | wc -l | tr -d ' ')
t0=$(now); docker stop -t "${S14_STOP_T:-300}" filmcam-bds >/dev/null; t1=$(now)
docker start filmcam-bds >/dev/null; t2=$(now)
FROM=$((L0 + 1)) "$here/waitlog.sh" "FILMCAM_S1_LOADED" 900 >/dev/null; t3=$(now)
sleep 2
log=$(docker logs filmcam-bds 2>&1 | tail -n +"$((L0 + 1))")
pick() { grep -a -m1 -E "$1" <<<"$log" | sed -E 's/^\[([0-9-]+ [0-9:]+):([0-9]{3}) .*/\1.\2/' || true; }
pickl() { grep -a -E "$1" <<<"$log" | tail -1 | sed -E 's/^\[([0-9-]+ [0-9:]+):([0-9]{3}) .*/\1.\2/' || true; }
{
  echo "== $label  (BDS ${BDS_VERSION:-?}, $(date -u +%FT%TZ))"
  echo "host wall: docker stop ${t0}→${t1} = $((t1 - t0)) ms; docker start → FILMCAM_S1_LOADED = $((t3 - t2)) ms"
  echo "stop requested:  $(pick 'Server stop requested')"
  echo "stopping:        $(pick 'Stopping server')"
  echo "runner done:     $(grep -a -m1 'mc-server-runner.*Done' <<<"$log" | cut -c1-40)"
  echo "quit correctly:  $(grep -a -c 'Quit correctly' <<<"$log") line(s)"
  echo "starting server: $(pickl 'INFO\] Starting Server')"
  echo "level name:      $(grep -a -m1 'Level Name' <<<"$log" | cut -c1-90)"
  echo "server started:  $(pick 'Server started\.')"
  echo "addon loaded:    $(pick 'FilmCamera\] v')"
  echo "s14 boot:        $(grep -a -m1 'FILMCAM_S14_BOOT' <<<"$log" | sed 's/.*FILMCAM_S14_BOOT //' | cut -c1-400)"
  echo "s1 loaded:       $(pick 'FILMCAM_S1_LOADED')"
  python3 -I - "$log" <<'PY'
import re, sys
from datetime import datetime
log = sys.argv[1].splitlines()
def ts(rx, last=False):
    hits = [l for l in log if re.search(rx, l)]
    if not hits: return None
    m = re.match(r"^\[(\d+-\d+-\d+ \d+:\d+:\d+):(\d{3})", hits[-1] if last else hits[0])
    return datetime.strptime(m.group(1), "%Y-%m-%d %H:%M:%S").timestamp() + int(m.group(2)) / 1000 if m else None
a, b = ts(r"Server stop requested"), ts(r"INFO\] Starting Server", last=True)
s, w, l = ts(r"Server started\."), ts(r"FILMCAM_S14_BOOT"), ts(r"FILMCAM_S1_LOADED")
f = lambda x, y: f"{(y - x) * 1000:.0f} ms" if x and y else "?"
print(f"durations: Starting Server → Server started {f(b, s)}; → worldLoad (S14 boot) {f(b, w)}; → FILMCAM_S1_LOADED {f(b, l)}")
PY
  echo "db: $(du -sk "${S14_WORLD_DIR:-/dev/null}/db" 2>/dev/null | cut -f1) KB"
  echo
} | tee -a "$out"
