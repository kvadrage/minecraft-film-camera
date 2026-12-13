#!/usr/bin/env bash
# Usage: ./run-filter.sh ["name1,name2"]
# Rebuilds the test pack, hot-reloads scripts in the running test server and runs the
# E2E tests whose names contain one of the given substrings (all tests if omitted).
set -euo pipefail
cd "$(dirname "$0")"
python3 build_test_pack.py >/dev/null
START=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
./bds-cmd.sh reload
for i in $(seq 1 60); do docker logs filmcam-bds 2>&1 | tail -n +"$START" | grep -q "FILMCAM_E2E_LOADED" && break; sleep 1; done
sleep 2
for attempt in 1 2 3; do
  ./bds-cmd.sh "scriptevent filmcam_test:run ${1:-}"
  for i in $(seq 1 10); do
    docker logs filmcam-bds 2>&1 | tail -n +"$START" | grep -q "Script event filmcam_test:run has been sent" && break 2
    sleep 1
  done
done
for i in $(seq 1 600); do
  docker logs filmcam-bds 2>&1 | tail -n +"$START" | grep -q 'FILMCAM_E2E {"done"' && break
  sleep 2
done
docker logs filmcam-bds 2>&1 | tail -n +"$START" | grep -E "FILMCAM_E2E|FilmCamera|ERROR" \
  | sed -E 's/^\[[0-9-]+ [0-9:]+ //; s/\[Scripting\] //' | cut -c1-420
