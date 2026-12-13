#!/usr/bin/env bash
# The shared Play-enabled test device (retail Minecraft on an Android 15 AVD) — skill bedrock-addon-pipeline §15.
# One AVD for all add-on projects on this Mac: its SDK, AVD and the owner's Google/Microsoft sign-ins live in ONE
# private directory, found as $CLIENT_EMU_LOCAL, else the path in tools/client-emu/.local-path (gitignored;
# new_addon.py writes it when it finds the Prank Chest one). One emulator session at a time on this Mac: hold
# /tmp/bedrock-locks/emulator-5570 for the whole session (docs/agents/PROTOCOL.md).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
local_dir="${CLIENT_EMU_LOCAL:-$(cat "$here/.local-path" 2>/dev/null || true)}"
[[ -n "$local_dir" && -d "$local_dir" ]] || { echo "Set CLIENT_EMU_LOCAL to the private client-emu directory (SDK + AVD), or write it into $here/.local-path" >&2; exit 2; }
export ANDROID_HOME="$local_dir/sdk" ANDROID_USER_HOME="$local_dir/android-user" ANDROID_AVD_HOME="$local_dir/avds"
if [[ -x "$local_dir/jre/Contents/Home/bin/java" ]]; then export JAVA_HOME="$local_dir/jre/Contents/Home"; fi
device="${CLIENT_EMU_DEVICE:-PrankChest_API35}" # the existing, signed-in AVD keeps its name
port=5570
adb="$ANDROID_HOME/platform-tools/adb"

case "${1:-}" in
  create)
    if [[ -e "$ANDROID_AVD_HOME/$device.ini" ]]; then echo "$device already exists"; exit 0; fi
    mkdir -p "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME"
    "$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager" create avd --name "$device" --device pixel_6 \
      --package 'system-images;android-35;google_apis_playstore;arm64-v8a' </dev/null
    ;;
  start)
    # Let the Mac keyboard type into the guest (command-line AVDs are created with hw.keyboard=no).
    sed -i '' 's/^hw.keyboard=no$/hw.keyboard=yes/' "$ANDROID_AVD_HOME/$device.avd/config.ini" 2>/dev/null || true
    "$adb" start-server
    # -gpu software = SwiftShader GLES 3.1 (Bedrock needs 3.1; -gpu host gives 3.0 on Apple Silicon)
    exec "$ANDROID_HOME/emulator/emulator" -avd "$device" -port "$port" \
      -gpu "${CLIENT_EMU_GPU:-software}" -memory 4096 -cores 4 -no-snapshot \
      -no-boot-anim -camera-front none -camera-back none
    ;;
  adb)
    shift
    if ! "$adb" -s "emulator-$port" emu avd name | tr -d '\r' | grep -Fxq "$device"; then
      echo "Expected $device on emulator-$port. Start the AVD first (tools/client-emu/avd.sh start)." >&2
      exit 1
    fi
    exec "$adb" -s "emulator-$port" "$@"
    ;;
  *)
    echo "Usage: $0 {create|start|adb ARGS...}" >&2
    exit 2
    ;;
esac
