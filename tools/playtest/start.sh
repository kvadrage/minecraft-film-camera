#!/usr/bin/env bash
# Start a LAN Bedrock server with the Film Camera addon (live from src/).
#   tools/playtest/start.sh            # BDS 1.26.66.1
#   BDS_VERSION=1.26.70.3 tools/playtest/start.sh   (default 1.26.66.1 = the iPad)
#   tools/playtest/start.sh stop
#   ALLOW_CHEATS=false tools/playtest/start.sh      # check that /filmcam: works without cheats
#   DEFAULT_PLAYER_PERMISSION_LEVEL=member tools/playtest/start.sh   # joiners are Members (the member view)
# Connect: Minecraft → Play → Servers → Add Server → address of this computer, port 19132.
# The client's Minecraft version must be the same as BDS_VERSION.
set -euo pipefail
cd "$(dirname "$0")"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
C=filmcam-play
DATA=".data-$BDS_VERSION"
if [[ "${1:-}" == "stop" ]]; then docker compose down; exit 0; fi
# 19132 is Bedrock's default port; other add-on projects' LAN servers on this Mac use it too — only one can run.
other=$(docker ps --format '{{.Names}} {{.Ports}}' | grep -E ':19132->' | grep -v "^$C " | cut -d' ' -f1 || true)
[[ -z "$other" ]] || { echo "Port 19132 is taken by container '$other' (another project's playtest?): stop it there first (tools/playtest/start.sh stop)." >&2; exit 1; }

# wait_log <regex> <timeout-s> <since>: since = a docker timestamp (the container may be recreated, so line numbers don't work)
wait_log() { for ((i = 0; i < $2; i += 2)); do docker logs --since "$3" "$C" 2>&1 | grep -qE "$1" && return 0; sleep 2; done; return 1; }

if [[ ! -f "$DATA/server.properties" ]]; then
  echo "== first start (downloads BDS $BDS_VERSION)"
  T0=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  docker compose up -d
  wait_log "Server started" 900 "$T0"
  docker compose stop
fi
IP="${HOST_IP:-$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)}"
[[ -n "$IP" ]] || { echo "Could not find this computer's LAN IP; run with HOST_IP=x.x.x.x" >&2; exit 1; }
# BDS 1.26.5x+ only accepts NetherNet: HTTP signaling on TCP 19132, gameplay over UDP.
# Behind Docker's NAT the server must announce the host's address for the UDP part.
set_prop() { if grep -q "^$1=" "$DATA/server.properties"; then sed -i '' "s|^$1=.*|$1=$2|" "$DATA/server.properties"; else echo "$1=$2" >> "$DATA/server.properties"; fi; }
set_prop transport nethernet
set_prop server-udp-ports "$IP:19132:19132"
python3 - "$DATA/worlds/filmcam-play" <<'PY'
import json, sys, pathlib
w = pathlib.Path(sys.argv[1]); w.mkdir(parents=True, exist_ok=True)
root = pathlib.Path("../../src")
for kind, sub in (("behavior", "behavior_pack"), ("resource", "resource_pack")):
    m = json.loads((root / sub / "manifest.json").read_text())
    (w / f"world_{kind}_packs.json").write_text(json.dumps([{"pack_id": m["header"]["uuid"], "version": m["header"]["version"]}]))
PY
T=$(date -u +%Y-%m-%dT%H:%M:%SZ)
docker compose up -d
docker compose restart >/dev/null
wait_log "Server started" 600 "$T"
docker logs --since "$T" "$C" 2>&1 | grep -E "Version:|Pack Stack|FilmCamera|ERROR|rror|NetherNet|IPv4|allow-cheats\":\"[a-z]*" -o || true
echo
echo "Server is up: address $IP  port 19132  (Minecraft $BDS_VERSION)"
