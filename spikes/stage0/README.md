# Stage-0 spikes (throwaway — never part of the shipped pack)

What they answered and the results: `docs/DESIGN.md` ("Что проверено", F1–F14) and CLAUDE.md "Verified facts —
this add-on", 2026-12-12. Hold `/tmp/bedrock-locks/filmcam-e2e` for the BDS spike and
`/tmp/bedrock-locks/emulator-5570` for the render spike (docs/agents/PROTOCOL.md).

## BDS probes (headless, simulated players)

| File | What |
|---|---|
| `spike.js` | Ops on the E2E server: `api` (runtime method lists), `sim` (a simulated player), `look`, `cmd` (commands run as a player), `mapcolors`, `effects`, `move`, `itemprops` / `chestread` (item dynamic properties, sizes, chest, restart), `scene` (a photo test scene), `rays` (timing, far/unloaded chunks), `photo` (a w×h ray photo with entity boxes → hex pixels), `particle`, `cleanup`. |
| `run.sh` | Builds the E2E test pack + `spike.js` and (re)starts `filmcam-bds` (needs the E2E world: `tests/e2e/run.sh` first). `SPIKE_NOGT=1`: production module versions only (no gametest) + `api_probe.js`, prints the runtime API surface. |
| `op.sh '{"op":…}'` | Sends one op and prints its `FILMCAM_SPIKE` answer (`PARTS=1` also prints big payloads). |
| `photo.sh <name> '{"op":"photo",…}' [scale]` | A ray photo as `tests/e2e/.build/spike-<name>.png` (via `hex2png.py`). |
| `api_probe.js` | Lists `Camera`, `Dimension`, `Player`, `Entity`, `ItemStack`, `Block`, `ScreenDisplay` methods and exports for the module version the pack declares. |

The API check without experiments used a second world: a compose override with `LEVEL_NAME: filmcam-noexp`
(`tests/e2e/.data-1.26.13.1/worlds/filmcam-noexp`, attach the pack via `world_behavior_packs.json`).

## Render spike (the retail game in the emulator)

`render/build.sh` → `render/.build/{bp,rp}` = `src/` + `render_spike.js` + the generated overlay from
`render/make_render_assets.py` (glyph sheets E2–E9, viewfinder overlays, a heat particle, `ui/hud_screen.json`,
`ui/server_form.json`). Then:

```sh
SCENE_BP_DIR=$PWD/spikes/stage0/render/.build/bp SCENE_RP_DIR=$PWD/spikes/stage0/render/.build/rp \
  CLIENT_BDS_VERSION=1.26.70.3 tools/client-emu/scene.sh start <Mac-LAN-IP>
tools/client-emu/scene.sh console 'scriptevent filmcam_r:op {"op":"build"}'
```

Ops (`filmcam_r:op`, act on the first player): `who`, `build` (wool wall, pond, lava, tree, glass, mobs ahead),
`vf {mode: normal|nv|ir|off}` (overlay by title code + night vision + HUD hidden + movement locked), `title`,
`fov {fov, ease, api, clear}`, `heat {on}` (thermal particles), `tele {d}` (telephoto free camera), `glyphs`,
`glyphs2` (geometry of E2/E5–E8), `text`, `photo {w,h,enc: half|e5|e6|e7|e8}`, `photo256 {w,h,where: hudq|hudh|form|plain}`
(1 glyph = 1 pixel from E9, 256 colours; HUD label at font scale 0.25/0.5 or a form with a scaled body label —
NOT YET SEEN: the client could not join on 2026-12-12), `reshow`.

Changed `render_spike.js` can be hot-loaded: copy it into the scene's `development_behavior_packs/filmcam_bp/scripts/`
and run `scene.sh console reload`. RP changes need a new scene (new pack version) and a game restart.

Raw frames show the owner's account and stay in the private `$CLIENT_EMU_LOCAL/captures/filmcam/`; reviewed frames
without names are in `docs/stage0/`.
