# Film Camera

A Minecraft Bedrock Edition add-on: a hand-held analog photo camera. Stand still (in Creative you may also hover in
flight), raise the camera and look through its viewfinder — zoom in, switch to night vision or a thermal view — then
press the shutter. The pictures go onto a film roll you craft from paper. Develop the film at a Darkroom Table with dyes
(black & white, full colour, night enhancement, infrared) and get snapshots: real pixel pictures of what was in the
frame, 240×180 in more than 5,000 colours, with patterns of their own for blocks, leaves, sugar cane and water and with
land as far as the game's own fog, in colours brought closer to the game's by measuring them beside the game in the
Android emulator (its software renderer; no real device was measured) — the sky at every time of day and in rain and
thunder, its light and fog, blocks, leaves, flowers and water.
(The game gives add-ons no screenshots: the camera works the picture out itself, block by block, from what the lens
saw, so it stays a reconstruction, not a copy of the screen.) Give them away, keep them in chests, or hang them on a
wall in a Photo Frame — anyone can tap it to see the snapshot (in this version the frame shows a picture of the
process, not the photo itself). Without film the camera still works as binoculars, a night-vision device or a thermal
viewer.

> **NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**
> Free add-on. Contact: kvadrage@gmail.com · [Issues](https://github.com/kvadrage/minecraft-film-camera/issues)

## ⚠️ Read this first

- **Achievements are switched off for good in any world that has this add-on** (true for every add-on that isn't
  from the Marketplace). Try it in a new world or a copy.
- Undeveloped film keeps its pictures in the world itself (world data, up to 16 rolls per world and 8 per photographer), so anyone who holds an exposed
  film can view and develop it. Develop your film to free room. Snapshots and Photo Frames carry their own pictures.
- Removing the add-on leaves that world data in the world (harmless); the items disappear with the pack.
- Items with pictures are never dropped on the ground by the add-on: with a full inventory it asks you to make room.
  The one exception: a Photo Frame whose wall a player or a command removes pops like an item frame and drops its
  snapshot; when nobody is near (fire, an explosion, another add-on), the snapshot waits in the world's data for a
  player to come by.

## Features

- **Film Camera** — raise it while standing still (in Creative also while hovering in flight): a 4:3 viewfinder, zoom
  1×, 1.5×, 2×, plain view, night view and a thermal view in which living creatures glow — also through walls up to
  3 blocks thick within 28 blocks (seen roughly head-on: a grazing view hides them sooner), and under shallow water
  (deep water hides them) — and so do fire, lava, magma, torches and lanterns. The shutter is instant, with the sound
  of a shutter and a film winder: the frame is finished in the background while you keep shooting. The camera menu
  (Sneak + Aim) shows the frames shot so far as negatives, ejects the film and switches mode, zoom and the picture
  style.
- **Film Roll** (3 paper + an iron nugget): 12 frames, loaded automatically on the first shot. A finished roll becomes
  **Exposed Film** — look at its negatives any time.
- **Darkroom Table**: develop in **Black & White** (black dye or an ink sac), **Full colour** (red, yellow and blue dye),
  **Night enhancement** (Night Developer) or **Infrared** (Infrared Developer) — one portion per 4 frames, free in
  creative. "As shot" picks the process that matches the mode you shot in. Tap the table with the camera in hand to
  develop the frames shot so far: the film stays in the camera and you go on shooting.
- **Snapshots**: view them in two picture styles (fine, text) with the photographer, the day, the place and what is in
  the picture. Hang them in a **Photo Frame**; anyone can look, anyone can take it down (Adventure players can only
  look).
- **Camera Handbook** (book + glass pane; the first operator gets one): how everything works, and the world settings for
  operators (coordinates on snapshots — off by default, capture load).
- Works in multiplayer: everything is per player except the shutter sound; operators get `/filmcam:status`, `set`,
  `book`, `frames`, `prune`, `inspect`, `release`, `debug`; everyone can use `/filmcam:fix` to reset their own view.

## Install

Download `FilmCamera-v<version>.mcaddon` from the [latest release](https://github.com/kvadrage/minecraft-film-camera/releases/latest)
(0.3.3; betas are pre-releases and are not shown there). Or build it:
`tools/build-mcaddon.sh` → `dist/FilmCamera-v<version>.mcaddon`. Requires Bedrock **1.26.30** or newer. No experiments,
no cheats.

- **Windows, Android, ChromeOS:** open the `.mcaddon` file — Minecraft imports it.
- **iPhone/iPad:** download the file in Safari (or AirDrop it), open it in the **Files** app, tap **Share → Minecraft**
  (if Minecraft isn't listed, tap *More*). Tapping the file alone only shows a preview. Email doesn't work: Gmail
  refuses `.mcaddon` attachments — send the release link instead.
- Then *World settings → Behavior packs → Film Camera → Activate* (its resource pack comes with it). If the import says
  *duplicate pack*, that version is already installed — just activate it. Importing a newer version does not replace
  the old one: both stay installed, and a world keeps the version it was made with until you switch it. With an older
  version still installed, *Available* can list one Film Camera per version under the same name: open each one's
  description (the arrow in its row) and activate the one that reads *Film Camera 0.3.3 — Minecraft Bedrock add-on* (every
  version since 0.2.1 names itself there; a 0.1 pack's description names no version); in the world, `/filmcam:status`
  shows the version.
- **Updating a world that already has photos** (the steps as the Android game 26.70 showed them when a 0.1.2 world was
  taken to 0.2.0 and 0.2.1 — other devices' screens may differ; the update from 0.2.1 to 0.3.3 itself was tested on dedicated
  servers, not walked again on the game's screens): copy the world first and import the new version. Then, before you press Play, in that world's settings:
  *Behavior packs → Active → Film Camera → Remove* (*Just continue*: the copy exists); *Resource packs → Active → Film
  Camera Resources → Remove* (the game refuses this while the old behavior pack is on); *Behavior packs → Available*
  shows Film Camera entries of the same name, one per installed version: open each one's description (the arrow in its
  row) — the new one reads *Film Camera 0.3.3 — Minecraft Bedrock add-on*, an older one names its own version (0.1.2
  names none); activate the new one — it asks *Update world?* → *Add the pack anyway* (one that switches on without
  asking, its description on the *Active* list naming an older version or none, is the old one: remove it and take the
  other). Exactly one *Film Camera Resources* must be active, the one whose description says 0.3.3 (with two active,
  pictures can be drawn wrongly — with 0.1.2's pack, vertical stripes: remove the older one; the game refuses to remove
  the one the active Film Camera needs). Before you press Play, look at *Behavior packs → Active* once
  more: Film Camera must be listed there — a resource pack stays active when its behavior pack is removed, so the
  resource pack alone proves nothing. Don't open the world in between; in the world, `/filmcam:status` shows the
  version. Never open such a world without the add-on: cameras, films and snapshots in inventories and nearby chests
  disappear for good (snapshots hanging in Photo Frames stay). Everything made with an older version keeps working in a
  newer one; going back to an older version is not supported — it cannot read newer photos.
- **Dedicated server (BDS):** unzip the `.mcaddon`, put `FilmCamera_BP` into `development_behavior_packs/` and
  `FilmCamera_RP` into `resource_packs/`, and name both packs with the file's version in the world's pack lists — in
  `world_behavior_packs.json` an entry `{"pack_id": "ebb0b9c0-142f-4a82-b69e-227e701bd01e", "version": [0, 3, 3]}`, in
  `world_resource_packs.json` `{"pack_id": "f4e9991c-0edd-4194-9a69-e5c9ba2044fd", "version": [0, 3, 3]}` — with
  `texturepack-required=true` in `server.properties`. When updating, back up the world and write the new version into
  both lists before the first start: a world whose list names a version that is not installed starts WITHOUT the
  add-on, and cameras, films and snapshots in inventories and nearby chests disappear for good.
- **Xbox, PlayStation, Switch:** join a world hosted on a PC, phone or tablet that has the add-on — the game downloads
  the packs when you join. Both devices need the same game version.

## Development

```
npm install                     # typings (tsc only; the game needs nothing)
npm test                        # unit tests: core modules, content, assets, lang files
npm run typecheck
node tools/gen-content.mjs      # items, blocks, recipes, geometry (--check verifies)
python3 tools/make-assets.py    # glyph sheets, overlays, particle, JSON UI, icons (--check verifies)
tests/e2e/run.sh                # headless BDS 1.26.66.1 in Docker: full suite + restart (E2E_SLOT=N for parallel slots)
BDS_VERSION=1.26.30.5 tests/e2e/run.sh   # the minimum game
tests/e2e/run.sh --nocheats     # cheats off
tests/e2e/run.sh --bots         # real-client bots (bedrock-protocol), cheats off
tools/playtest/start.sh         # LAN server for a phone/tablet
tools/build-mcaddon.sh          # dist/FilmCamera-v<version>.mcaddon (refuses an unbumped version)
```

Built with the `bedrock-addon-pipeline` playbook (unit tests, headless BDS end-to-end tests with simulated players,
a scripted player, real-client bots, a real rendering client, a beta tester). The implementation spec is
`docs/v0.1-SPEC.md`, the engine contract `docs/engine-plan.md`.

## License

Apache-2.0 — see `LICENSE`.
