#!/usr/bin/env bash
# Wait for a log line matching an extended regex (since now, or since line $FROM) and print it: waitlog.sh '<regex>' [timeout-s]
set -euo pipefail
from="${FROM:-$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))}"
for ((i = 0; i < ${2:-120} * 2; i++)); do
  line=$(docker logs filmcam-bds 2>&1 | tail -n +"$from" | grep -a -m1 -E "$1" || true)
  [[ -n "$line" ]] && { echo "$line"; exit 0; }
  sleep 0.5
done
echo "timeout waiting for $1" >&2; exit 1
