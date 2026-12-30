#!/usr/bin/env bash
# Send a console command to filmcam-bds and print the log lines it produced: spikes/stage1/cmd.sh '<command>' [wait-seconds]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
e2e="$(cd "$here/../../tests/e2e" && pwd)"
start=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
"$e2e/bds-cmd.sh" "$1"
sleep "${2:-1.5}"
docker logs filmcam-bds 2>&1 | tail -n +"$start"
