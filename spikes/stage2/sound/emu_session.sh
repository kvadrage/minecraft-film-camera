#!/usr/bin/env bash
# The retail-client part of the sound spike (the owner's signed-in AVD, retail Android 1.26.70.3). Needs the emulator
# lock /tmp/bedrock-locks/emulator-5570 (held by the caller). Steps:
#   emu_session.sh start     take a run token, start a 1.26.70.3 scene (tools/client-emu/scene.sh, main checkout) with
#                            the spike packs (.build-scene: BP = src + probe, RP = src + sounds); join by hand
#   emu_session.sh prep      quiet (noon, clear, no music) and the spot (world spawn, facing south); prints the pose
#   emu_session.sh record    start the emulator's screen recording (it carries the guest audio), run the probe's "emu"
#                            sequence, wait for its last step, stop the recording, dump logcat lines about sound
#   emu_session.sh stop      stop the scene (its log is kept in the scene dir) and release the run token
# Recordings stay private in $CLIENT_EMU_LOCAL/captures/filmcam (they can show the account name on menus).
# 2026-12-13: the recording's audio track was silent (−85 dBFS): the emulator's audio HAL fails every write
# ("pcm_writei failed … I/O error") and the guest's music stream sits at −33 dB — logs/emulator-audio-1.26.70.3.txt.
# emu_analyse.py (validated on a synthetic recording) is ready for a setup whose audio path works.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
main=/Users/alex/Dev/minecraft-film-camera
export CLIENT_EMU_LOCAL="$(cat "$main/tools/client-emu/.local-path")"
CAP="$CLIENT_EMU_LOCAL/captures/filmcam"
A=("$main/tools/client-emu/avd.sh" adb)
tokfile="$here/.build-scene/run-token"
case "${1:-}" in
  start)
    grep -q "sound" /tmp/bedrock-locks/emulator-5570/owner 2>/dev/null || { echo "emulator lock not ours" >&2; exit 1; }
    TOK=""
    while [[ -z "$TOK" ]]; do
      for n in 1 2 3; do
        t=/tmp/bedrock-locks/filmcam-run-$n
        if mkdir "$t" 2>/dev/null; then echo "spike/v0.2-sound $(date -u +%FT%TZ) retail scene filmcam-x-render (port 19155)" > "$t/owner"; TOK=$t; break; fi
      done
      [[ -n "$TOK" ]] || { echo "$(date -u +%T) no free run token, waiting"; sleep 30; }
    done
    echo "$TOK" > "$tokfile"
    echo "token $TOK"
    cd "$main"
    SCENE_BP_DIR="$here/.build-scene/filmcam_bp" SCENE_RP_DIR="$here/.build-scene/filmcam_rp" CLIENT_BDS_VERSION=1.26.70.3 \
      tools/client-emu/scene.sh start
    id="$(cat "$CLIENT_EMU_LOCAL/scenes/filmcam/active.cid")"
    echo "== scene content log (errors/warnings):"
    docker logs "$id" 2>&1 | LC_ALL=C tr -d '\000' | grep -aE " (ERROR|WARN)\]|\]\[(error|warning)\]|-error|-warning" | grep -av FILMCAM_ || echo "   (none)"
    docker logs "$id" 2>&1 | grep -a "FILMCAM_S {\"loaded" || true
    ;;
  prep)
    SCENE=1 "$here/op.sh" '{"op":"quiet"}'
    SCENE=1 "$here/op.sh" '{"op":"spot"}'
    sleep 2
    SCENE=1 "$here/op.sh" '{"op":"who"}'
    ;;
  record)
    ts="$(date -u +%Y%m%dT%H%M%SZ)"
    rec="$CAP/sound-seq-$ts.webm"
    id="$(cat "$CLIENT_EMU_LOCAL/scenes/filmcam/active.cid")"
    since="$("${A[@]}" shell "date '+%m-%d %H:%M:%S.000'" | tr -d '\r')"   # device clock; logcat is dumped from here on
    "${A[@]}" emu screenrecord start --time-limit 150 --fps 5 --size 480x216 "$rec" >/dev/null
    t0=$(date +%s)
    sleep 2
    SCENE=1 "$here/op.sh" '{"op":"quiet"}' >/dev/null
    SCENE=1 "$here/op.sh" '{"op":"seq","seq":"emu","gap":30,"lead":40}'
    s0=$(( $(docker logs "$id" 2>&1 | wc -l) ))   # (( )) strips the padding BSD wc adds — "tail -n + 61" fails
    for ((i = 0; i < 200; i++)); do
      docker logs "$id" 2>&1 | tail -n +"$s0" | grep -aq 'vanilla end marker' && break
      sleep 1
    done
    sleep 3
    "${A[@]}" shell dumpsys media.audio_flinger > "$CAP/sound-seq-$ts.audioflinger.txt" 2>&1 || true
    "${A[@]}" emu screenrecord stop >/dev/null || true
    echo "recorded $(( $(date +%s) - t0 )) s → $rec"
    "${A[@]}" logcat -d -T "$since" > "$CAP/sound-seq-$ts.logcat.txt" 2>&1 || true
    grep -iE "fmod|sound|audio|vorbis|ogg|wav" "$CAP/sound-seq-$ts.logcat.txt" | grep -iE "minecraft|fmod|mojang|error|fail" | tail -30 || true
    docker logs "$id" 2>&1 | LC_ALL=C tr -d '\000' > "$CAP/sound-seq-$ts.scene.log"
    echo "$ts" > "$here/.build-scene/last-recording"
    ;;
  stop)
    cd "$main"
    tools/client-emu/scene.sh stop || true
    if [[ -s "$tokfile" ]]; then rm -rf "$(cat "$tokfile")"; echo "released $(cat "$tokfile")"; rm -f "$tokfile"; fi
    ;;
  *) echo "usage: emu_session.sh start|prep|record|stop" >&2; exit 2;;
esac
