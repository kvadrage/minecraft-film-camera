# P2 retail render probes — findings (2026-12-13)

Retail Minecraft **1.26.70.3** (Android 15 emulator, touch, 2400×1080) against a fresh BDS **1.26.70.3** scene
(`tools/client-emu/scene.sh` from the main checkout, unchanged), the P2 packs of branch `render/p2-probe`
(src at v0.1.1: pack content, RP UI modifications, glyph sheets F5/F6, icons and block textures). Spec items: §2
"Overlay", §9 "Tiers", §16 R1 and R3 (plus the S1 retail leftovers: table faces, frame geometry and rotations, icons,
heat particle). Raw frames (they can show the account name on menus) stay in the private
`$CLIENT_EMU_LOCAL/captures/filmcam/p2-*.png`; reviewed, name-free montages are in `shots/`.

## Verdicts

| Check | Verdict | Evidence |
|---|---|---|
| Join (hypothesis: broken RP cache) | **Hypothesis refuted.** Attempt 1 failed ("Door", InitialConnection-83, NetherNet:2259), attempt 2 (same scene, 4 min later, no restart) joined in 3 s, attempt 3 (new scene) joined at once. Cause: «Trust and Join» pressed too late — see "Join" | `net/join-udp-counters.txt`, p2-11, p2-12, p2-15, p2-99, p2-100 |
| R1 overlay (plain / night / thermal) | **Pass.** 4:3 window exactly 1440×1080 px centred, side masks 85 % black, corner brackets, centre mark, green / blue tints; dark title box hidden; nothing left after clear | `shots/r1-overlay.jpg`, p2-21…p2-27 |
| R3 fine viewer | **Pass.** Scaled 80×60 picture in the body, no glyph text under it, caption readable; cosmetic: dark 1-texel glyph gaps, caption drawn gold | `shots/r3-fine.jpg`, `shots/fine-gap-zoom.jpg`, p2-30…p2-33, p2-37 |
| R3 '%.Ns' counting rule | **UTF-8 bytes** ('§' = 2): '%.9s' matches '§f§c§q', '%.6s' matches '§f§c'; character slices never match | `shots/r3-control-slice.jpg`, p2-101 |
| R3 simple viewer (F6) | **Pass with defects:** renders, but strong black stripes (1-texel gap per 4-texel glyph) and a black bottom row | `shots/r3-simple-text.jpg`, p2-34, p2-35 |
| R3 text tier | **Pass** (EN and RU) | `shots/r3-simple-text.jpg`, p2-36, p2-117 |
| R3 buttons without scrolling | fine: **0** (top edge of the 1st button only, with 4 or 2 buttons), simple: **0**, text: **2 of 2** | p2-30, p2-34, p2-36, p2-37 |
| Item icons (hotbar, inventory) | **Pass:** all 12 crisp, no missing textures; names correct in **EN and RU** | `shots/icons-inventory.jpg`, `shots/names.jpg` |
| Darkroom Table faces | **Pass:** "*" on all four sides, "up", "down" as drawn; red window bright | `shots/tables.jpg`, p2-53, p2-54 |
| Photo Frames, 4 faces × 5 states, near and ~10 blocks | **Pass:** all 20 permutations, plate flush on the wall in every rotation, pictures not mirrored, states distinct at ~10 blocks; the selection box rotates too (long-press breaks the frame, not the wall, on W/E/S faces) | `shots/frames-near-we.jpg`, `shots/frames-far.jpg`, `shots/frames-oblique-tap.jpg` |
| Heat particle | **Partial:** free particles glow correctly with and without the thermal overlay (MolangVariableMap colours work); particles inside a mob's box are mostly hidden by the mob's own body | `shots/heat.jpg`, p2-60, p2-61 |
| Russian (inventory) | **Pass** — language switched for the check and switched back to English (United States) | p2-111, p2-113, p2-115, p2-126 |

## What ran

- Lock `/tmp/bedrock-locks/emulator-5570` (owner file "filmcam render probes") 00:34–01:10 PST; port 19155 was free.
- `spikes/render-p2/build.sh` → `.build/bp` = `src/behavior_pack` + `render_probe.js` + `probe_pic.js` + an entry
  importing `main.js` then the probe (the build also develops and renders the probe picture in node as a self-check).
  The probe answers `scriptevent filmcam_r:op <json>` with a `FILMCAM_R {…}` line. Ops: `who`, `give` (12 items into
  slots 0–11), `slot`, `vf {mode, hud?, nv?}` (setTitle(VF_CODE[mode], VF_TITLE_OPTIONS); hud = raise step 4, nv =
  night vision), `clear` (TITLE_CLEAR), `title`, `fine {caption?, exact?, process?, kind?}` (title
  `ui_codes.fineTitle("Test caption")`, body = fine rows of develop.test.mjs's golden scene developed in colour),
  `simple`, `text` (caption card), `form` (any title over the fine body), `place` (a courtyard: four stone walls at
  r = 5, frames on their inner sides in pic 0–4 = all 20 permutations, a table on the ground and one floating),
  `at`/`look` (teleport/rotate relative to the courtyard), `heat` (four heat-class swatches 5 blocks ahead + 1–4
  points in every mob's AABB via core/thermal.js, every 3 ticks), `cmd`.
- Scene 1: `SCENE_BP_DIR=<worktree>/spikes/render-p2/.build/bp SCENE_RP_DIR=<worktree>/src/resource_pack
  CLIENT_BDS_VERSION=1.26.70.3 tools/client-emu/scene.sh start` (main checkout) → packs **0.1.11713**, world
  `scenes/filmcam/world-RgZWOvrO`. No content-log errors. `op <name>` answered "Could not op": the player was already
  an Operator (`default-player-permission-level=operator`; the probe read playerPermissionLevel 2).
- Scene 2 (the counting probe, see R3): the same BP, RP = `.build/rp_slice` (`slice_rp.py`: src/resource_pack plus
  five probe labels in server_form.json, nothing else changed) → packs **0.1.27860**, world `world-ymQMucYz`. The game
  was switched to Russian for this scene and back to English afterwards.
- The game was found inside a local survival world ("Vcams checklist", left by a V-Cams session) on its death screen.
  It was left through Game menu → Save & Quit **without respawning** (the player is still dead there) and is now on the
  main menu, English (United States). No other setting was changed. The game was never restarted.

## Join

Hypothesis tested: every Film Camera scene of 2026-12-12 failed because the client cached a broken copy of RP
f4e9991c by uuid + version. Not so:

- The failing scenes of 2026-12-12 did not serve 0.1.0. scene.sh rewrites the patch number from the pack content
  (`pack-version` files): 0.1.56450, 0.1.5276 (four scenes), 0.1.15189, 0.1.26199 — fresh versions — while
  0.1.58046 and 0.1.58896 had joined at 16:22 and 16:31. Today's 0.1.11713 failed once and then joined.
- Attempt 1 failed **before any pack exchange**: BDS logged no "Player connected", and the client's text blames
  "establishing a connection to multiplayer services". Details: codeword **Door**, `InitialConnection-83`,
  Transport `NetherNet:2259`, NetworkType 2, Wifi.
- What the server did (`netmon.sh`: /proc/net/snmp and sockets inside the scene container; `net/join-udp-counters.txt`):
  after PLAY, BDS binds UDP 19155 for the NetherNet (WebRTC) session and sends ~22 datagrams/s to the client, which
  does not answer while its «Trust this server?» prompt is up (attempt 3: Out 6 → 251 in 13 s, In unchanged). In
  attempt 1 the prompt was answered **18 s** after PLAY: by then BDS had sent ~300 datagrams (~14 s), given up and
  closed UDP 19155; the client's ~154 datagrams then hit a closed port (UDP NoPorts = 154) → "Door". Attempt 2 (same
  instance, no prompt: the trust was kept) joined 3 s after PLAY. Attempt 3 (new instance, prompt answered **15 s**
  after PLAY, ~1 s before the server's cut-off) joined at once.
- So the first join to every NEW scene instance (each one asks for trust again) fails if «Trust and Join» comes later
  than ~14 s after PLAY — e.g. when the agent screenshots and reads the prompt first. The scratch `join.sh` used on
  2026-12-12 never taps «Trust and Join» at all, and restarting the scene after a failure brings the prompt back:
  that fits the long run of failures while V-Cams' recipe (PLAY → «Trust and Join» right away) worked. Not proven
  for 2026-12-12 (no counters then), proven for today's three attempts.
- Also seen: «My servers» shows "Locating server" for the NetherNet scene the whole time, also before the successful
  joins — not a failure sign. No resource-pack prompt appears (`texturepack-required=true`).

Recipe (works): Play → Servers → 16 swipes in the LEFT margin (120,950 → 120,300, 500 ms; never over cards) → verify
→ «My servers» (1936,974) → PLAY (2124,242) → **«Trust and Join» (1200,698) within ~6–10 s, without stopping to read
the screen** → wait. If it still fails: "Back to menu", wait a minute, PLAY again on the SAME scene (no prompt the
second time). Never restart the scene or the game after a "Door".

## R1 — overlay (`ui/hud_screen.json`, codes from core/ui_codes)

- Plain, night and thermal (`vf`, with and without the raise HUD hide, night vision for night/thermal): a full-height
  window 1440×1080 px (133.33 % of the height, 4:3) centred on the 2400×1080 screen, side masks 0–480 and 1920–2400
  px at 85 % black (a mask pixel is exactly 0.15 × the scene pixel), corner brackets, focus brackets + a centre cross,
  a soft vignette into the masks; night = green tint, thermal = blue tint. `keep_ratio: false` and `133.33%y` work.
- Title box: a codes-only VF title shows **no** dark box (p2-27), while a plain control title "Control title" shows it
  at the same spot (p2-26) → the `hud_title_text/title_frame/title_background` and `…/title` modifications attach and
  the bindings created by `insert_back` work.
- `clear` (TITLE_CLEAR '§r', 1 tick): nothing left — no window, no mask, no box (a frame 0.4 s after, p2-25-clear-early,
  and 3 s after).
- With the HUD hidden the touch controls stay (joystick, jump/sneak, sprint, pause/chat/emote) and draw over the masks
  and the window, as the spec wants. The player's hand shows in the window's lower-right corner; with the camera held
  (p2-40) the big first-person camera model covers the lower right of the screen → R8 input (corner mask or an empty
  first-person attachable).
- The client's FOV slider is **60°** (Video settings) — input for R2 / BASE_FOV (spec §2 assumes 70).

## R3 — viewers (`ui/server_form.json`, core/glyphs, core/develop)

- **Fine** (`fine`, title `fineTitle("Test caption")`, 60 rows × 80 glyphs U+F5xx + the trailing line): the picture
  shows at font_scale_factor 0.24 = 960×720 screen px = 192×144 GUI px, exactly the expected picture (compare the
  node render), no glyph text anywhere under it (scrolled to the end: picture → a ~6 GUI px strip → buttons), the
  caption readable. The F5 page rendered on the very first join of a fresh RP (no MCPE-124149 garbling). The same
  with the real RawMessage viewer title (`caption:"raw"`, "Frame 3/12 ∙ Full color ∙ Plain view") and with the exact
  marker title (FINE_TITLE_EXACT fallback: empty title, picture shown). Control (`form`, title without the marker,
  p2-33): the vanilla body label shows the glyphs at full size, 10 GUI px each, wrapping with hyphens, and the scaled
  label is hidden — so the inverse binding on `long_form_scrolling_content/label_offset_panel/main_label` is what
  hides it, and it works.
- Cosmetics: (1) every glyph column is followed by a 2-px dark line (10 px ink + 2 px gap per 12 px column, the
  1-texel advance gap of F10 at 0.24); the gaps show the form's translucent body background, so the world behind
  the form tints them (`shots/fine-gap-zoom.jpg`); there is no vertical gap. (2) The caption takes the colour of the
  marker's last code: '§p' = material gold (the slice test with '§q' drew it green). (3) A long title reaches the
  close X (EN and RU, p2-32, p2-116).
- **'%.Ns' counting rule — UTF-8 bytes.** The shipped OR expression `((('%.6s' * t) = '§f§c§p') or (('%.9s' * t) =
  '§f§c§p'))` matches any title that starts with the marker under either rule, so no title sent through the shipped
  RP can tell which half matched (both rules reduce to "starts with the marker"). Scene 2 therefore served an RP copy
  with five extra probe labels (`slice_rp.py`); the title "§f§c§qSlice test" (bytes a7 66 a7 63 a7 71 …) showed
  **PROBE S9** ('%.9s' = '§f§c§q') and **PROBE P6** ('%.6s' = '§f§c') — and not S6 ('%.6s' = '§f§c§q'), P4 ('%.4s' =
  '§f§c') or S3 ('%.3s' = '§f§c§q'). The fine viewer under that RP also showed P6 (its title begins '§f§c'). So
  `'%.Ns'` keeps the first N **bytes** of the UTF-8 text, '§' counts 2, and in the shipped expression only the
  '%.9s' half ever matches on this client (1.26.70.3 Android).
- **Simple** (`simple`, 14 lines × 36 glyphs U+F6xx): renders at scale 1 (180×140 GUI px) with the right colours, but
  (1) a black stripe after every column (4-texel ink + 1-texel gap = 20 % of the width: a "barcode" look, worse than
  fine) and (2) a solid black bottom row: 27 rows → 14 lines, `pal16Pairs` gives the odd last row a black (PAL16 0)
  bottom half.
- **Text** (`text`, caption card): "Photographer: Probe / Day: 12 ∙ day / Where: Overworld ∙ Plains / Full color ∙
  Plain view ∙ 1× / In the picture: Cow, Grass Block, Stone, Lava"; RU «Снимал: Probe / День: 12 ∙ день / Где:
  Верхний мир ∙ Равнины / Цветной ∙ Обычный вид ∙ 1× / В кадре: Корова, Блок травы, Камень, Лава». All lang keys
  resolve, pixel font throughout.
- **Buttons visible without scrolling** (phone, 2400×1080; the body is ~167 GUI px, a button ~30 GUI px): fine — none
  (only the top edge of the first button), with 4 buttons (negatives) and with 2 (snapshot); simple — none; text —
  both. A button fits under a fine picture only at font_scale_factor ≤ ~0.21 (0.20 → 160×120 GUI px shows one).
  Labels: Next / Previous / Details / Picture: Fine|Simple|Text, RU Подробно / Картинка: Чёткая|Текст.
  The first button of every form is drawn green (focused) by the game itself.

## Items, table, frames

- Hotbar and inventory (`give`): camera, film ×8, exposed film, colour snapshot, night developer ×3, IR developer ×3,
  table ×4, frame ×8, handbook; B/W, night and IR snapshots in the inventory. All 12 icons crisp at 5 screen px per
  texel, no missing-texture checker, the developers' glass reads as glass. Names (inventory tooltip or the hotbar
  name popup): Film Camera / Фотоаппарат, Film Roll / Фотоплёнка, Exposed Film / Отснятая плёнка, Snapshot / Снимок,
  Night Developer / Ночной проявитель, Infrared Developer / ИК-проявитель, Darkroom Table / Проявочный стол, Photo
  Frame / Фоторамка, Camera Handbook / Справочник фотографа. Interact buttons: "Aim / Shoot", "Look" / «Смотреть»,
  handbook "Read" / «Читать». On touch the interact button covers the middle of the item-name popup for every item
  that has one (vanilla layout).
- Darkroom Table: "*" on all four sides (red lantern window), "up" (trays, amber developer, drying print), "down"
  (planks); the window glows under light_emission 3.
- Photo Frames (`place`): all 20 permutations render; near (4 blocks, head-on, each wall) and oblique the plate sits
  flush on the wall in all four rotations, its border edges show, the pictures are not mirrored; at ~10 blocks the
  five states (empty, B/W, colour, night, IR) stay distinct (mipmaps fine). Selection box: a long press at the plate's
  centre broke the **frame** (not the stone behind it) on west-, east- and south-facing frames — `minecraft:transformation`
  rotates the selection box with the geometry (the P2 open item; with an unrotated box the ray would have missed the
  frame and broken the wall). The frame's sound was not judged (no audio capture).

## Heat particle (`particles/filmcam_heat.json`, F6)

- `heat` swatches (cold, warm, player, hot) render as soft additive discs in their colours — MolangVariableMap
  `setColorRGB('variable.color')` + `setFloat('variable.size')` work — with and without the thermal overlay; under the
  blue overlay "player" and "hot" look almost the same.
- Mob markers as core/thermal.js computes them (1–4 points in the inner half of the AABB, size 0.25 × width = 0.225 for
  a cow): mostly hidden **inside** the mob's body (depth-tested), only a small glow under the cow's belly and at the
  pig's legs. Stage-0's spike (F6) used size 0.45 and points out to ±0.6 of the extent, which is why it glowed.

## Problems and recommended fixes

1. **Join helper / recipe** (cause of the "Door" failures): scratch `join.sh` → tap «Trust and Join» (1200,698)
   about 6 s after PLAY, then wait; on a failure retry PLAY on the same scene; never restart scene or game after a
   "Door". Update the CLAUDE.md "Rendering scene joins" note and `tools/client-emu/README.md` ("a session") with the
   ~14 s server-side cut-off.
2. **thermal markers hidden inside mobs** — `core/thermal.js`: put the points on the side of the box that faces the
   viewer (e.g. `entitySpawns(heat, box, rng, eye)`: move each point from the centre toward the eye to the box surface
   + 0.05) and/or raise the size (`markerSize = clamp(0.6·width, 0.3, 0.8)`), re-check on retail. (Spec §5 "Thermal
   markers".)
3. **simple tier black bottom row** — `core/develop.js` `pal16Pairs`: give an odd last row's bottom half the top's
   colour (repeat the row) instead of black (or make simpleSize 36×28); update tests/unit/develop.test.mjs.
4. **'%.Ns' counts bytes** — `core/ui_codes.js` prefixExpr comment ("'%.6s' or '%.9s' until probe R3 settles") and
   spec §9 ("visible when ('%.6s' * #title_text) = '§f§c§p'", "the '%.6s' vs '%.4s' prefix" in §16 R3): state the
   byte rule; keep the OR (harmless, one half matches under either rule) or reduce prefixExpr to the byte slice and
   update tests/unit/rp_ui.test.mjs + ui_codes.test.mjs. The equality fallback (FINE_TITLE_EXACT) is not needed.
5. **fine picture gaps** (cosmetic) — `tools/assets/ui.py` → server_form.json: an opaque dark image behind
   `filmcam_pic` (same size) so the 1-texel gaps are a uniform dark grid instead of the world seen through the
   translucent body. The gap itself can't go (F10: advance = ink + 1).
6. **simple tier stripes** (cosmetic, 20 % black columns) — no fix without JSON UI; an argument for fine as the
   default tier where the RP is present (R3 passed here; the owner still checks iPad and Windows).
7. **caption colour** (owner's taste) — `core/ui_codes.js` fineTitle: `FINE_MARKER + "§r"` before the caption gives
   the default title colour instead of gold; the prefix test is unaffected (the marker stays the first 9 bytes).
8. **title vs close X** — viewer titles like "Frame 3/12 ∙ Full color ∙ Plain view" (RU «Кадр 3/12 ∙ Цветной ∙ Обычный
   вид») reach the X; shorten `filmcam.msg.viewer.title` (e.g. drop the mode, it is in Details) in the three langs.
9. **buttons below the fine picture** (owner decision) — at 0.24 no button is visible without scrolling on a phone;
   0.20 (`FINE_SCALE`, glyphs.js + ui.py + tests) would show the first one at a smaller picture. Recheck on the iPad.
10. **R8** — the held camera covers the window's lower right: decide the corner mask / empty first-person attachable.

Proposed CLAUDE.md facts (retail Android 1.26.70.3, 2026-12-13): JSON UI `'%.Ns'` slices UTF-8 bytes ('§' = 2); the
hud/server_form modifications by nested path with insert_back bindings work (title box hidden, body label hidden);
`minecraft:transformation` rotates a custom block's selection box; the default FOV slider is 60°; a NetherNet scene's
first join fails with "Door" / InitialConnection-83 when «Trust and Join» comes > ~14 s after PLAY (BDS closes its
UDP session), a retry on the same instance joins without the prompt.

## Files

- `build.sh`, `render_probe.js`, `probe_pic.js` — the probe BP (`.build/` is gitignored).
- `slice_rp.py` — the '%.Ns' counting RP (scene 2 only).
- `netmon.sh`, `net/join-udp-counters.txt` — the join diagnosis.
- `shots/*.jpg` — reviewed montages (no names): r1-overlay, r3-fine, fine-gap-zoom, r3-simple-text,
  r3-control-slice, icons-inventory, names (EN top, RU below), tables, frames-near-we, frames-far,
  frames-oblique-tap (oblique view, then the west-facing frame broken by a long press), heat (plain, thermal).
- Raw frames: `$CLIENT_EMU_LOCAL/captures/filmcam/p2-00…p2-126*.png` (private); scene logs:
  `$CLIENT_EMU_LOCAL/scenes/filmcam/world-RgZWOvrO/server.log`, `world-ymQMucYz/server.log`.
