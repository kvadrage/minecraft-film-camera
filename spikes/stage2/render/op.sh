#!/usr/bin/env bash
# op.sh '<json op>' [wait_s] — sends `scriptevent filmcam_r2:op <json>` to the running scene and prints the probe's
# answer line for that op (FILMCAM_R2 {"op":…}). The scene: tools/client-emu/scene.sh in the main checkout.
set -euo pipefail
main="${FILMCAM_MAIN:-$(git -C "$(dirname "$0")" worktree list | head -1 | cut -d" " -f1)}"  # the main checkout (scene.sh, .local-path)
export CLIENT_EMU_LOCAL="$(cat "$main/tools/client-emu/.local-path")"
id=$(cat "$CLIENT_EMU_LOCAL/scenes/filmcam/active.cid")
s=$(( $(docker logs "$id" 2>&1 | wc -l) + 1 ))
op=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["op"])' "$1")
"$main/tools/client-emu/scene.sh" console "scriptevent filmcam_r2:op $1" >/dev/null
for i in $(seq 1 $(( ${2:-20} * 4 ))); do
  l=$(docker logs "$id" 2>&1 | tail -n +$s | grep -m1 -F "FILMCAM_R2 {\"op\":\"$op\"" || true)
  [[ -n "$l" ]] && { echo "${l#*FILMCAM_R2 }"; exit 0; }
  sleep 0.25
done
echo "no answer"; docker logs "$id" 2>&1 | tail -n +$s | tail -5
