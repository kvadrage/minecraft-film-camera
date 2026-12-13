#!/usr/bin/env bash
# Send one stage-1 spike op and print its answer: spikes/stage1/op.sh '{"op":"types"}' [timeout-seconds]
# Answer line: FILMCAM_S1 {"id":N,...}; with PARTS=1 also the FILMCAM_S1_PART lines (big payloads).
# Every answer is appended to spikes/stage1/logs/ops-<BDS_VERSION>.jsonl (ops-<BDS_VERSION>-<OPS_TAG>.jsonl with OPS_TAG set).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
e2e="$(cd "$here/../../tests/e2e" && pwd)"
json="$1"; t="${2:-60}"
id=$(( $(date +%s) % 100000 * 100 + RANDOM % 100 ))
json="{\"id\":$id,${json#\{}"
start=$(( $(docker logs filmcam-bds 2>&1 | wc -l) + 1 ))
"$e2e/bds-cmd.sh" "scriptevent filmcam_s1:op $json"
for ((i = 0; i < t * 2; i++)); do
  line=$(docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep -a -m1 "FILMCAM_S1 {\"id\":$id," || true)
  if [[ -n "$line" ]]; then
    [[ "${PARTS:-0}" == 1 ]] && docker logs filmcam-bds 2>&1 | tail -n +"$start" | grep -a "FILMCAM_S1_PART {\"id\":$id," | sed 's/.*FILMCAM_S1_PART //'
    echo "${line#*FILMCAM_S1 }"
    echo "${line#*FILMCAM_S1 }" >> "$here/logs/ops-${BDS_VERSION:-unknown}${OPS_TAG:+-$OPS_TAG}.jsonl"
    exit 0
  fi
  sleep 0.5
done
echo "no answer for op $id within ${t}s" >&2; exit 1
