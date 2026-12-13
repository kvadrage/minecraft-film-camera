#!/usr/bin/env bash
# Send a console command to the test BDS container.
# (The image's own `send-command` looks for the server by its exe symlink, which points
#  at Rosetta/QEMU when the amd64 image is emulated on Apple Silicon — so match the cmdline.)
set -euo pipefail
CONTAINER="${BDS_CONTAINER:-filmcam-bds}"
# Only a process whose command line STARTS with ./bedrock_server- (BDS itself): the old pattern
# */bedrock_server-* also matched this very bash -c (its script text contains the pattern), so a
# command sometimes went into our own stdin and was lost (found by the bot research, 2026-11-30).
docker exec -i "$CONTAINER" bash -c '
  for p in /proc/[0-9]*; do
    [[ "$p" == "/proc/$$" ]] && continue
    c=$(tr "\0" " " < "$p/cmdline" 2>/dev/null || true)
    case "$c" in
      ./bedrock_server-*) echo "$1" > "$p/fd/0"; exit 0;;
    esac
  done
  echo "bedrock_server process not found" >&2; exit 2
' _ "$*"
