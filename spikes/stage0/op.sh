#!/usr/bin/env bash
# Send one spike op and print its answer: spikes/stage0/op.sh '{"op":"api"}' [timeout-seconds]
# The answer line is FILMCAM_SPIKE {"id":N,...}; FILMCAM_SPIKE_PART lines (big payloads) go to stdout too with --parts.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
e2e="$(cd "$here/../../tests/e2e" && pwd)"
json="$1"; t="${2:-60}"
id=$(( $(date +%s) % 100000 * 100 + RANDOM % 100 ))
json="{\"id\":$id,${json#\{}"
start=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
"$e2e/bds-cmd.sh" "scriptevent filmcam_spike:op $json"
for ((i = 0; i < t * 2; i++)); do
  line=$(docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep -m1 "FILMCAM_SPIKE {\"id\":$id," || true)
  if [[ -n "$line" ]]; then
    [[ "${PARTS:-0}" == 1 ]] && docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep "FILMCAM_SPIKE_PART {\"id\":$id," | sed 's/.*FILMCAM_SPIKE_PART //'
    echo "${line#*FILMCAM_SPIKE }"
    exit 0
  fi
  sleep 0.5
done
echo "no answer for op $id within ${t}s" >&2; exit 1
