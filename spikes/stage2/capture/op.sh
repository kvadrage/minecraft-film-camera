#!/usr/bin/env bash
# One capture-spike op: spikes/stage2/capture/op.sh '{"op":"…",…}' [timeout-s]   (slot 4 by default)
# Prints the FILMCAM_CAP answer, appends it to logs/ops-<BDS_VERSION>.jsonl; the op's FILMCAM_CAP_PART lines (frame
# dumps) and progress lines (battery rows) go to logs/parts-<BDS_VERSION>-<id>.jsonl / logs/rows-<BDS_VERSION>.jsonl.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
e2e="$(cd "$here/../../../tests/e2e" && pwd)"
SLOT="${CAP_SLOT:-4}"; export BDS_CONTAINER="${CAP_CONTAINER:-filmcam-bds-s$SLOT}"; V="${BDS_VERSION:-1.26.66.1}"
# CAP_CONTAINER=<id> BDS_VERSION=1.26.70.3-scene: the retail-client scene (tools/client-emu/scene.sh, its active.cid)
json="$1"; t="${2:-120}"
id=$(( $(date +%s) % 100000 * 100 + RANDOM % 100 ))
json="{\"id\":$id,${json#\{}"
start=$(( $(docker logs "$BDS_CONTAINER" 2>&1 | wc -l) + 1 ))
"$e2e/bds-cmd.sh" "scriptevent filmcam_cap:op $json"
for ((i = 0; i < t * 2; i++)); do
  line=$(docker logs "$BDS_CONTAINER" 2>&1 | tail -n +"$start" | LC_ALL=C tr -d '\000' | grep -a "FILMCAM_CAP {\"id\":$id,\"op\"" | grep -av '"op":"battery-row"' | head -1 || true)
  if [[ -n "$line" ]]; then
    docker logs "$BDS_CONTAINER" 2>&1 | tail -n +"$start" | LC_ALL=C tr -d '\000' > "$here/.build/op-$id.txt"
    grep -a "FILMCAM_CAP_PART {\"id\":$id," "$here/.build/op-$id.txt" | sed 's/.*FILMCAM_CAP_PART //' > "$here/logs/parts-$V-$id.jsonl" || true
    [[ -s "$here/logs/parts-$V-$id.jsonl" ]] || rm -f "$here/logs/parts-$V-$id.jsonl"
    rows=$(grep -a "\"op\":\"battery-row\"" "$here/.build/op-$id.txt" | sed 's/.*FILMCAM_CAP //' || true)
    [[ -n "$rows" ]] && echo "$rows" >> "$here/logs/rows-$V.jsonl"
    rm -f "$here/.build/op-$id.txt"
    echo "${line#*FILMCAM_CAP }"
    echo "${line#*FILMCAM_CAP }" >> "$here/logs/ops-$V.jsonl"
    exit 0
  fi
  sleep 0.5
done
echo "no answer for op $id within ${t}s" >&2; exit 1
