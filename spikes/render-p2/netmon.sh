#!/usr/bin/env bash
# netmon.sh [seconds] — once a second: the scene container's UDP counters (InDatagrams NoPorts InErrors OutDatagrams,
# /proc/net/snmp) and its UDP/TCP sockets (hex local-remote/state; 4AD3 = 19155, 1D7F = 7551, 01BB = 443).
# Read-only. Used to see what the BDS does while the client joins (FINDINGS.md, "Join").
set -uo pipefail
local_dir="${CLIENT_EMU_LOCAL:-$(cat "$(dirname "$0")/../../tools/client-emu/.local-path" 2>/dev/null)}" # set CLIENT_EMU_LOCAL in a worktree (.local-path is gitignored)
id="$(cat "$local_dir/scenes/filmcam/active.cid")"
for ((i=0; i<${1:-40}; i++)); do
  printf '%s ' "$(date '+%H:%M:%S')"
  docker exec "$id" sh -c 'grep -E "^Udp:" /proc/net/snmp | tail -1 | cut -d" " -f2-5 | tr "\n" " "; echo -n "| udp: "; cat /proc/net/udp /proc/net/udp6 | awk "NR>1 {print \$2}" | grep -v local | tr "\n" " "; echo -n "| tcp: "; cat /proc/net/tcp /proc/net/tcp6 | awk "{print \$2\"-\"\$3\"/\"\$4}" | grep -v local | tr "\n" " "; echo' </dev/null
  sleep 1
done
