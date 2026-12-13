#!/usr/bin/env bash
# The sound spike on the headless BDS, E2E slot 7 (docs/agents/PROTOCOL.md; hold /tmp/bedrock-locks/filmcam-e2e-s7 and
# one run token /tmp/bedrock-locks/filmcam-run-N while it runs):
#   bds.sh start            build (TARGET=bds) and boot BDS 1.26.66.1 on the world filmcam-sound (a copy of the slot's
#                           E2E world: Beta APIs for the simulated player) with the spike BP + RP attached
#   BROKEN=1 bds.sh start   the same with the broken RP (malformed sound_definitions.json, a missing file)
#   bds.sh stop
# Boot logs: logs/boot-<version>[-broken].txt; answers of op.sh: logs/ops-<version>.jsonl.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
e2e="$root/tests/e2e"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
export BDS_CONTAINER=filmcam-bds-s7 E2E_BOT_PORT=19177 ALLOW_CHEATS=true DEFAULT_PLAYER_PERMISSION_LEVEL=member
export E2E_DATA=".data-$BDS_VERSION-s7"
export E2E_BUILD="../../spikes/stage2/sound/.build"   # compose resolves it from tests/e2e: <build>/filmcam_bp
export SOUND_LEVEL=filmcam-sound
rp_name=filmcam_rp; [[ "${BROKEN:-0}" == 1 ]] && rp_name=filmcam_rp_broken
export SOUND_RP_DIR="$here/.build/$rp_name"
DC=(docker compose -p filmcam-e2e-s7 -f "$e2e/docker-compose.yml" -f "$here/compose.sound.yml")
data="$e2e/$E2E_DATA"
world="$data/worlds/$SOUND_LEVEL"
logdir="$here/logs"; mkdir -p "$logdir"

if [[ "${1:-}" == stop ]]; then "${DC[@]}" stop >/dev/null; echo stopped; exit 0; fi
[[ "${1:-}" == start ]] || { echo "usage: bds.sh start|stop" >&2; exit 2; }
[[ -f "$data/worlds/filmcam-e2e/level.dat" ]] || { echo "no E2E world in $data" >&2; exit 2; }
TARGET=bds BROKEN="${BROKEN:-0}" "$here/build.sh"
"${DC[@]}" stop >/dev/null 2>&1 || true
if [[ ! -f "$world/level.dat" ]]; then
  cp -R "$data/worlds/filmcam-e2e" "$world"
  echo "$SOUND_LEVEL" > "$world/levelname.txt"
fi
python3 -I - "$world" "$here/.build/filmcam_bp/manifest.json" "$SOUND_RP_DIR/manifest.json" <<'PY'
import json, sys, pathlib
w = pathlib.Path(sys.argv[1])
for f, mf in (("world_behavior_packs.json", sys.argv[2]), ("world_resource_packs.json", sys.argv[3])):
    m = json.loads(pathlib.Path(mf).read_text())
    (w / f).write_text(json.dumps([{"pack_id": m["header"]["uuid"], "version": m["header"]["version"]}]))
PY
"${DC[@]}" up -d >/dev/null
start=$(( $(docker logs "$BDS_CONTAINER" 2>&1 | wc -l) + 1 ))
"${DC[@]}" restart >/dev/null
ok=0
for ((i = 0; i < 300; i += 2)); do
  if docker logs "$BDS_CONTAINER" 2>&1 | tail -n +"$start" | LC_ALL=C tr -d '\000' | grep -aq 'FILMCAM_S {"loaded":true'; then ok=1; break; fi
  sleep 2
done
sleep 3
tag="$BDS_VERSION"; [[ "${BROKEN:-0}" == 1 ]] && tag+=-broken
docker logs "$BDS_CONTAINER" 2>&1 | tail -n +"$start" | LC_ALL=C tr -d '\000' > "$logdir/boot-$tag.txt"
[[ $ok == 1 ]] || { echo "the probe did not report loaded" >&2; tail -30 "$logdir/boot-$tag.txt" >&2; exit 1; }
echo "== content log (errors/warnings) since start:"
grep -naE " (ERROR|WARN)\]|\]\[(error|warning)\]|-error|-warning|Error|Warning" "$logdir/boot-$tag.txt" | grep -av "FILMCAM_" || echo "   (none)"
echo "== pack lines:"
grep -naiE "pack|resource" "$logdir/boot-$tag.txt" | head -20 || true
echo "== BDS $BDS_VERSION up, world $SOUND_LEVEL, RP $rp_name (boot log: spikes/stage2/sound/logs/boot-$tag.txt)"
