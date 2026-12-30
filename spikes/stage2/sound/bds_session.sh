#!/usr/bin/env bash
# The whole BDS part of the sound spike in one go (run in the background): waits for a free run token
# (/tmp/bedrock-locks/filmcam-run-1..3), then on slot 7 (its lock /tmp/bedrock-locks/filmcam-e2e-s7 must be held):
#   1. the spike RP: boot, the content log, a simulated player, every playSound path (player / dim / cmd) for a sound
#      the RP defines, a mono-WAV one and one nobody defines, bad volume / pitch, console /playsound; stop
#   2. the broken RP (malformed sound_definitions.json + a missing file): boot, the content log, the same calls; stop
# then releases the token. Output: logs/session-<version>.txt (+ boot logs, ops-<version>.jsonl).
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export BDS_VERSION="${BDS_VERSION:-1.26.66.1}"
out="$here/logs/session-$BDS_VERSION.txt"
: > "$out"
TOK=""
while [[ -z "$TOK" ]]; do
  for n in 1 2 3; do
    t=/tmp/bedrock-locks/filmcam-run-$n
    if mkdir "$t" 2>/dev/null; then echo "spike/v0.2-sound $(date -u +%FT%TZ) slot 7 sound spike (bds_session.sh pid $$)" > "$t/owner"; TOK=$t; break; fi
  done
  [[ -n "$TOK" ]] || { echo "$(date -u +%T) no free run token, waiting" >> "$out"; sleep 60; }
done
echo "== token $TOK taken $(date -u +%FT%TZ)" >> "$out"
trap 'rm -rf "$TOK"; echo "== token $TOK released $(date -u +%FT%TZ)" >> "$out"' EXIT

round() { # <tag>
  echo "=================== $1 ===================" >> "$out"
  "$here/op.sh" '{"op":"who"}' >> "$out" 2>&1
  "$here/op.sh" '{"op":"sim"}' >> "$out" 2>&1
  sleep 3
  "$here/op.sh" '{"op":"who"}' >> "$out" 2>&1
  "$here/op.sh" '{"op":"paths","sound":"filmcam.camera.shutter"}' >> "$out" 2>&1
  "$here/op.sh" '{"op":"paths","sound":"filmcam.test.a_wav"}' >> "$out" 2>&1
  for c in "playsound filmcam.camera.shutter @a" "playsound filmcam.camera.shutter @a ~ ~ ~ 0.6 1.05" \
           "playsound filmcam.no_such_sound @a" "playsound filmcam.camera.winder @a ~ ~ ~ 2.0 1 0.5"; do
    echo "-- console: $c" >> "$out"
    "$here/op.sh" --cmd "$c" 2 >> "$out" 2>&1
  done
}

if "$here/bds.sh" start >> "$out" 2>&1; then
  round "spike RP"
  sleep 2
  docker logs filmcam-bds-s7 2>&1 | LC_ALL=C tr -d '\000' > "$here/logs/run-$BDS_VERSION.txt"
fi
"$here/bds.sh" stop >> "$out" 2>&1
if BROKEN=1 "$here/bds.sh" start >> "$out" 2>&1; then
  round "broken RP"
  sleep 2
  docker logs filmcam-bds-s7 2>&1 | LC_ALL=C tr -d '\000' > "$here/logs/run-$BDS_VERSION-broken.txt"
fi
"$here/bds.sh" stop >> "$out" 2>&1
echo "== done $(date -u +%FT%TZ)" >> "$out"
