#!/usr/bin/env bash
# ss.sh '<op json>' NAME [delay_s] [keep] — runs a probe op, waits, takes a full-res screenshot
# $CLIENT_EMU_LOCAL/captures/filmcam/v02r-NAME.png (private: raw frames), a 1200-px view copy in the scratchpad
# (VIEW_PNG), then closes the form with Back unless 'keep'.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
main="${FILMCAM_MAIN:-$(git -C "$(dirname "$0")" worktree list | head -1 | cut -d" " -f1)}"  # the main checkout (scene.sh, .local-path)
L="$(cat "$main/tools/client-emu/.local-path")"
"$here/op.sh" "$1"
sleep "${3:-3}"
f="$L/captures/filmcam/v02r-$2.png"
"$main/tools/client-emu/avd.sh" adb exec-out screencap -p > "$f"
sips -Z 1200 "$f" --out "${VIEW_PNG:-${TMPDIR:-/tmp}/v02r-view.png}" >/dev/null
[[ "${4:-}" == keep ]] || "$main/tools/client-emu/avd.sh" adb shell input keyevent 4
echo "$f"
