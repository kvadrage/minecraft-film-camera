#!/usr/bin/env bash
# A disposable BDS with the production packs in a fresh flat world, for the retail client in the emulator to join
# (skill bedrock-addon-pipeline §15; adapted from Prank Chest tools/client-emu/scene.sh, verified 2026-12-12).
#   CLIENT_BDS_VERSION=1.26.70.3 tools/client-emu/scene.sh start [Mac-LAN-IPv4]
#   tools/client-emu/scene.sh console 'scriptevent filmcam:…'   |   tools/client-emu/scene.sh stop
# BDS must be exactly the client's version, cached in tools/playtest/.data-<version> (BDS_VERSION=<v>
# tools/playtest/start.sh downloads it) or CLIENT_BDS_CACHE=<another checkout>/tools/playtest/.data-<version>.
# Port 19155 TCP+UDP like Prank Chest's scene, so the game's saved server entry works for every project.
# SCENE_BP_DIR=<dir> / SCENE_RP_DIR=<dir>: use other packs (a spike build: src/ + extra scripts or assets) instead of
# src/behavior_pack / src/resource_pack.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
here="$root/tools/client-emu"
local_dir="${CLIENT_EMU_LOCAL:-$(cat "$here/.local-path" 2>/dev/null || true)}"
[[ -n "$local_dir" && -d "$local_dir" ]] || { echo "Set CLIENT_EMU_LOCAL (see tools/client-emu/README.md)" >&2; exit 2; }
base="$local_dir/scenes/filmcam"
name=filmcam-x-render
port="${CLIENT_SCENE_PORT:-19155}"
version="${CLIENT_BDS_VERSION:-1.26.70.3}"
image=itzg/minecraft-bedrock-server:latest
mkdir -p "$base"
cd "$base"

owned_id() {
  local id owner
  [[ -s active.cid ]] || { echo "No active rendering scene" >&2; return 1; }
  id="$(cat active.cid)"
  owner="$(docker inspect --format '{{index .Config.Labels "filmcam.scene-owner"}}' "$id")"
  [[ "$owner" == "$base" ]] || { echo "Scene container ownership mismatch" >&2; return 1; }
  echo "$id"
}

stop_scene() {
  local id scene_dir
  id="$(owned_id)"
  scene_dir="$(docker inspect --format '{{index .Config.Labels "filmcam.scene-dir"}}' "$id")"
  if [[ "$(docker inspect --format '{{.State.Running}}' "$id")" == true ]]; then
    BDS_CONTAINER="$id" "$root/tests/e2e/bds-cmd.sh" stop
    for ((i=0; i<30; i++)); do
      [[ "$(docker inspect --format '{{.State.Running}}' "$id")" == false ]] && break
      sleep 1
    done
  fi
  docker logs "$id" > "$scene_dir/server.log" 2>&1
  docker rm "$id" >/dev/null
  rm active.cid
  echo "Stopped scene. World, packs and log: $scene_dir"
}

case "${1:-}" in
  stop) stop_scene; exit ;;
  console)
    shift
    [[ $# -gt 0 ]] || { echo "Supply a BDS console command" >&2; exit 2; }
    id="$(owned_id)"
    BDS_CONTAINER="$id" "$root/tests/e2e/bds-cmd.sh" "$@"
    exit ;;
  start) ;;
  *) echo "Usage: $0 {start [Mac-LAN-IPv4]|console COMMAND|stop}" >&2; exit 2 ;;
esac

[[ ! -e active.cid ]] || { echo "See $base/active.cid. Stop the existing scene before starting a new one." >&2; exit 1; }
if docker ps --format '{{.Names}} {{.Ports}}' | grep -E ":$port->" >/dev/null; then
  echo "Port $port is taken by: $(docker ps --format '{{.Names}} {{.Ports}}' | grep -E ":$port->" | cut -d' ' -f1) — another project's scene? Stop it there first." >&2
  exit 1
fi
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Expected a four-part BDS version" >&2; exit 2; }
cache="${CLIENT_BDS_CACHE:-$root/tools/playtest/.data-$version}"
binary="bedrock_server-$version"
[[ -x "$cache/$binary" ]] || { echo "Missing cached BDS at $cache/$binary (BDS_VERSION=$version tools/playtest/start.sh, or CLIENT_BDS_CACHE=…)" >&2; exit 1; }
lan_ip="${2:-$(ipconfig getifaddr en0 || ipconfig getifaddr en1 || true)}"
python3 -c 'import ipaddress,sys; ipaddress.IPv4Address(sys.argv[1])' "$lan_ip"

# Only copy server distribution assets. Player worlds and permissions stay in their source.
scene_dir="$(mktemp -d "$base/world-XXXXXXXX")"
for asset in "$binary" behavior_packs resource_packs config/default data definitions packetlimitconfig.json profanity_filter.wlist; do
  destination="$scene_dir/$asset"
  mkdir -p "$(dirname "$destination")"
  cp -Rc "$cache/$asset" "$destination"
done
# The LAN compose bind mount can leave an empty pack directory in the vanilla cache.
rmdir "$scene_dir/resource_packs/filmcam_rp" 2>/dev/null || true
mkdir -p "$scene_dir/development_behavior_packs" "$scene_dir/worlds/render"
cp -R "${SCENE_BP_DIR:-$root/src/behavior_pack}" "$scene_dir/development_behavior_packs/filmcam_bp"
[[ ! -e "$scene_dir/resource_packs/filmcam_rp" ]]
cp -R "${SCENE_RP_DIR:-$root/src/resource_pack}" "$scene_dir/resource_packs/filmcam_rp"
python3 - "$scene_dir" <<'PY'
import hashlib, json, os, pathlib, sys
scene = pathlib.Path(sys.argv[1])
packs = ("development_behavior_packs/filmcam_bp", "resource_packs/filmcam_rp")
# The client caches a server's resource pack by uuid + version: a changed lang file under the same version shows
# the OLD texts (verified, retail 1.26.70.3). So the scene's packs get the patch number SCENE_PACK_PATCH, by default
# one derived from their content (same content -> same version, any change -> a new one). =keep: source versions.
patch = os.environ.get("SCENE_PACK_PATCH", "")
if patch != "keep":
    if not patch:
        digest = hashlib.sha1()
        for pack in packs:
            for f in sorted(p for p in (scene / pack).rglob("*") if p.is_file()):
                digest.update(str(f.relative_to(scene / pack)).encode() + b"\0" + f.read_bytes() + b"\0")
        patch = str(1000 + int(digest.hexdigest()[:8], 16) % 60000)
    rp_uuid = json.loads((scene / packs[1] / "manifest.json").read_text())["header"]["uuid"]
    for pack in packs:
        path = scene / pack / "manifest.json"
        m = json.loads(path.read_text())
        version = m["header"]["version"][:2] + [int(patch)]
        m["header"]["version"] = version
        for module in m.get("modules", []):
            module["version"] = version
        for dep in m.get("dependencies", []):
            if dep.get("uuid") == rp_uuid:
                dep["version"] = version
        path.write_text(json.dumps(m, indent=2))
version = json.loads((scene / packs[0] / "manifest.json").read_text())["header"]["version"]
(scene / "pack-version").write_text(".".join(map(str, version)) + "\n")
for kind, pack in (("behavior", packs[0]), ("resource", packs[1])):
    header = json.loads((scene / pack / "manifest.json").read_text())["header"]
    (scene / "worlds/render" / f"world_{kind}_packs.json").write_text(json.dumps([
        {"pack_id": header["uuid"], "version": header["version"]}
    ]))
PY
echo '[]' > "$scene_dir/allowlist.json"
echo '[]' > "$scene_dir/permissions.json"
cat > "$scene_dir/server.properties" <<SETTINGS
server-name=Film Camera render test
level-name=render
level-type=FLAT
level-seed=4731
gamemode=creative
difficulty=peaceful
allow-cheats=true
online-mode=true
default-player-permission-level=operator
texturepack-required=true
content-log-console-output-enabled=true
enable-lan-visibility=false
server-port=$port
server-udp-ports=$lan_ip:$port:$port
transport=nethernet
SETTINGS

docker run --detach --no-healthcheck --platform linux/amd64 --pull=never \
  --name "$name" --cidfile "$base/active.cid" --workdir /data \
  --label "filmcam.scene-owner=$base" --label "filmcam.scene-dir=$scene_dir" \
  --publish "$port:$port/tcp" --publish "$port:$port/udp" \
  --volume "$scene_dir:/data" --env LD_LIBRARY_PATH=. --entrypoint /bin/bash "$image" \
  -c 'mkfifo /tmp/render-console && exec 3<>/tmp/render-console && exec "./$1" <&3' _ "$binary" >/dev/null
id="$(owned_id)"
for ((n=0; n<90; n++)); do
  docker logs "$id" > "$scene_dir/server.log" 2>&1
  if grep -Fq 'Server started' "$scene_dir/server.log" && grep -Eq '\[FilmCamera\] v[0-9.]+ loaded' "$scene_dir/server.log"; then
    echo "Fresh BDS $version, packs $(cat "$scene_dir/pack-version"), $lan_ip:$port (TCP+UDP), $scene_dir"
    exit 0
  fi
  [[ "$(docker inspect --format '{{.State.Running}}' "$id")" == true ]] || break
  sleep 1
done
tail -n 16 "$scene_dir/server.log" >&2
stop_scene
exit 1
