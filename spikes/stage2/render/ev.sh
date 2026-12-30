#!/usr/bin/env bash
# ev.sh [N] — the last N FILMCAM_R2 event lines (show / closed / errors) and content-log errors of the scene.
main="${FILMCAM_MAIN:-$(git -C "$(dirname "$0")" worktree list | head -1 | cut -d" " -f1)}"  # the main checkout (scene.sh, .local-path)
id=$(cat "$(cat "$main/tools/client-emu/.local-path")/scenes/filmcam/active.cid")
log=$(docker logs "$id" 2>&1)
name=$(sed -n 's/.*Player connected: \([^,]*\),.*/\1/p' <<< "$log" | head -1)  # mask the player's name
grep -E "FILMCAM_R2|ERROR|error|\[Scripting\]" <<< "$log" | sed "s/${name:-@@none@@}/<name>/g" | tail -n "${1:-12}" | cut -c1-300
