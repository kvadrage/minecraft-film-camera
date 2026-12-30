#!/usr/bin/env bash
# Usage: ./run-filter.sh ["name1,name2"]
# Rebuilds the test pack, hot-reloads scripts in the running test server and runs the
# E2E tests whose names contain one of the given substrings (all tests if omitted). E2E_SLOT=N: that slot's server.
set -euo pipefail
cd "$(dirname "$0")"
SUF="${E2E_SLOT:+-s$E2E_SLOT}"
C="filmcam-bds$SUF"
export BDS_CONTAINER="$C" E2E_BUILD=".build$SUF"
python3 build_test_pack.py >/dev/null
START=$(( $(docker logs "$C" 2>&1 | wc -l) + 1 ))
# the log since START without NUL bytes, grepped as text (-a): a NUL makes grep print "Binary file … matches" (run.sh)
logs() { docker logs "$C" 2>&1 | tail -n +"$START" | LC_ALL=C tr -d '\000'; }
./bds-cmd.sh reload
for i in $(seq 1 60); do logs | grep -a "FILMCAM_E2E_LOADED" >/dev/null && break; sleep 1; done
sleep 2
for attempt in 1 2 3; do
  ./bds-cmd.sh "scriptevent filmcam_test:run ${1:-}"
  for i in $(seq 1 10); do
    logs | grep -a "Script event filmcam_test:run has been sent" >/dev/null && break 2
    sleep 1
  done
done
for i in $(seq 1 600); do
  logs | grep -a 'FILMCAM_E2E {"done"' >/dev/null && break
  sleep 2
done
logs | grep -aE "FILMCAM_E2E|FilmCamera|ERROR" \
  | sed -E 's/^\[[0-9-]+ [0-9:]+ //; s/\[Scripting\] //' | cut -c1-420
