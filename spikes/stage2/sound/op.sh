#!/usr/bin/env bash
# Send one probe op to the slot-7 BDS (or the retail scene with SCENE=1) and print its FILMCAM_S answer:
#   op.sh '{"op":"paths"}' [timeout-s]          console: scriptevent filmcam_s:op <json with an id>
#   op.sh --cmd 'playsound x @a' [wait-s]       a raw console command; prints the log lines it produced
# Answers are appended to logs/ops-<BDS_VERSION or scene>.jsonl.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
if [[ "${SCENE:-0}" == 1 ]]; then
  L="$(cat "$root/../../tools/client-emu/.local-path" 2>/dev/null || cat /Users/alex/Dev/minecraft-film-camera/tools/client-emu/.local-path)"
  C="$(cat "$L/scenes/filmcam/active.cid")"; tag=scene
else
  C=filmcam-bds-s7; tag="${BDS_VERSION:-1.26.66.1}"
fi
send() { BDS_CONTAINER="$C" "$root/tests/e2e/bds-cmd.sh" "$1"; }
lines() { docker logs "$C" 2>&1 | wc -l | tr -d ' '; }
if [[ "$1" == --cmd ]]; then
  s=$(( $(lines) + 1 )); send "$2"; sleep "${3:-1.5}"
  docker logs "$C" 2>&1 | tail -n +"$s" | LC_ALL=C tr -d '\000' | tee -a "$here/logs/console-$tag.txt"
  exit 0
fi
json="$1"; t="${2:-30}"
id=$(( $(date +%s) % 100000 * 100 + RANDOM % 100 ))
json="{\"id\":$id,${json#\{}"
s=$(( $(lines) + 1 ))
send "scriptevent filmcam_s:op $json"
for ((i = 0; i < t * 2; i++)); do
  line=$(docker logs "$C" 2>&1 | tail -n +"$s" | LC_ALL=C tr -d '\000' | grep -a -m1 "FILMCAM_S {\"id\":$id," || true)
  if [[ -n "$line" ]]; then
    echo "${line#*FILMCAM_S }"; echo "${line#*FILMCAM_S }" >> "$here/logs/ops-$tag.jsonl"; exit 0
  fi
  sleep 0.5
done
echo "no answer for op $id within ${t}s" >&2; exit 1
