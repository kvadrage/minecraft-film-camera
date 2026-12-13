# Real rendering client (retail Minecraft in the Android emulator)

The only layer that sees what a player sees: pages as drawn, fonts, colours, icons, item and block looks,
camera views. Background, calibration facts and limits: skill `bedrock-addon-pipeline`, `references/pipeline.md` §15.

## Reuse the owner's signed-in AVD (no new SDK, no new sign-ins)

The SDK, the AVD `PrankChest_API35` (Android 15, Play image, Minecraft from Google Play, auto-update off) and the
owner's Google/Microsoft sign-ins already exist in the Prank Chest checkout's private folder. Point this project
at it — either per shell:

```sh
export CLIENT_EMU_LOCAL="$HOME/Dev/minecraft-prank-chest/docs/agents/tasks/2026-11-30-client-emulation/artifacts/local"
```

or once, in the gitignored `tools/client-emu/.local-path` (one line, that path; `new_addon.py` writes it when the
folder exists). Never commit the path or anything from that folder (sign-ins, screenshots with names).

## A session (one at a time on this Mac: one emulator, serial emulator-5570, scene port 19155)

```sh
export PATH="$CLIENT_EMU_LOCAL/sdk/platform-tools:$PATH"
L=/tmp/bedrock-locks/emulator-5570; mkdir -p "${L%/*}" && mkdir "$L" && echo "filmcam $(date -u +%FT%TZ)" > "$L/owner"
tools/client-emu/avd.sh start                      # unless the emulator already runs (adb devices)
tools/client-emu/avd.sh adb shell dumpsys package com.mojang.minecraftpe | grep -E 'versionName=|versionCode='
CLIENT_BDS_VERSION=<that versionName> tools/client-emu/scene.sh start [Mac-LAN-IP]
# in the game: Play → Servers → My servers → the saved entry (Mac LAN IP, port 19155) → join
tools/client-emu/avd.sh adb exec-out screencap -p > "$CLIENT_EMU_LOCAL/captures/filmcam/<page>.png"
tools/client-emu/scene.sh stop
rm -rf "$L"                                        # leave the game as found (language, settings)
```

- The scene versions its packs by content (`packs 0.1.<n>`): the client keeps a server's resource pack by
  uuid + version, so a text fix under the same version would show the OLD texts.
- Taps: a 145 ms stationary swipe (`input swipe x y x y 145`) — plain `input tap` gets lost.
- A scene restarted under a connected client → re-joins fail until the game is restarted
  (`am force-stop com.mojang.minecraftpe`; `am start -n com.mojang.minecraftpe/.MainActivity`).
- Member view: `tools/client-emu/scene.sh console 'deop @p'` (restore with `op @p`).

## Automating a walk

Prank Chest's walk (`capture.py`: adb taps + macOS Vision OCR, calibrated profiles), `vision.swift` (OCR and
page checks), `audit.py`/`verify.py`/`selftest.sh` are in the skill's `assets/examples/tools/client-emu/`. Copy
`vision.swift` and `verify.py` as they are (replace `prankchest` with `filmcam` in vision.swift's raw-key check), write
this add-on's own walk, and calibrate a profile for its pages. Keep frames and OCR output under
`$CLIENT_EMU_LOCAL/captures/filmcam/` until reviewed (they can show player names and chat).
