#!/usr/bin/env bash
# th_r.sh '<json op>' [timeout-s] → sends `scriptevent filmcam_th:op` to the retail scene (tools/client-emu/scene.sh of the
# main checkout) and prints the FILMCAM_TH answer (appends it to logs/ops-scene.jsonl). Player names are never printed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
main=/Users/alex/Dev/minecraft-film-camera
L="$(cat "$main/tools/client-emu/.local-path")"
id=$(cat "$L/scenes/filmcam/active.cid")
s=$(( $(docker logs "$id" 2>&1 | wc -l) + 1 ))
( cd "$main" && CLIENT_EMU_LOCAL="$L" tools/client-emu/scene.sh console "scriptevent filmcam_th:op $1" >/dev/null )
for i in $(seq 1 $(( ${2:-20} * 2 ))); do
  l=$(docker logs "$id" 2>&1 | tail -n +$s | grep -a -m1 "FILMCAM_TH {" || true)
  if [[ -n "$l" ]]; then echo "${l#*FILMCAM_TH }" | tee -a "$here/logs/ops-scene.jsonl"; exit 0; fi
  sleep 0.5
done
echo "no answer"; docker logs "$id" 2>&1 | tail -n +$s | tail -5
