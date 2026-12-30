# Phase P2 — implementation notes (2026-12-13)

P2 (spec §15) built the pack content and the resource-pack assets: 12 items, the Darkroom Table and Photo Frame blocks
(20 permutations), 7 recipes, the frame component registered first at startup (a stub until P5), the frame geometry,
the glyph sheets F5/F6, the viewfinder overlays, the heat particle, `ui/hud_screen.json` and `ui/server_form.json`,
the item icons and block textures with their atlases. Everything is generated: `node tools/gen-content.mjs` (BP JSON,
geometry, RP blocks.json) and `python3 tools/make-assets.py` (sheets, overlays, particle, UI, icons, atlases,
`docs/p2/looks.png`); both have `--check` and are byte-stable. 659 unit tests, typecheck clean, the build packs both.

How it was made: a workflow of a content agent, a technical-assets agent, three competing pixel artists
(vanilla-faithful, readability-first, family style with V-Cams) and a judge (winner: readability-first, with its
must-fix list applied), then three adversarial reviews (content, technical assets, art: 8 findings, all confirmed and
fixed) and an integration check (all cross-references resolve, generators idempotent, the .mcaddon holds exactly src/).

## Lead's changes after the workflow (2026-12-13)
- The frame model moved to `models/blocks/filmcam/photo_frame.geo.json` (namespaced like the textures).
- `core/ui_codes.prefixExpr` emits both slices, `'%.6s'` and `'%.9s'`, for a code with multi-byte characters: the
  client may count `'%.Ns'` in characters or UTF-8 bytes (probe R3); one slice matches under either rule, none matches
  a title without the code. The fine-viewer label uses it.
- Version 0.1.1 (the RP changed; clients cache the RP by uuid + version).

## Open (retail walk R1/R3/P9 unless noted)
- The title-box hide in hud_screen.json is an equality test against the three VF codes and TITLE_CLEAR '§r' (no flicker
  during the 1-tick '§r' at a lower), not the spec's '§f§c' prefix; spec §2 is updated to match.
- Whether `minecraft:transformation` rotates the frame's selection box (Bedrock Wiki says it does; the E2E content
  test casts a ray at each face; the retail walk taps hang/take on frames facing west and east).
- The frame sound group `itemframe` on retail (fallback `wood`, one place in tools/gen-content.mjs).
- The red window of the table under light_emission 3, frames from afar with mipmaps, the developers' glass alpha
  (140/200) in hand and in the hotbar, the table's `*`/up/down faces, the heat particle under the overlay.
- The nested vanilla paths the UI modifications address (hud_title_text/title_frame/title_background,
  long_form_scrolling_content/label_offset_panel/main_label) — from bedrock-samples 1.26.70.3 as quoted earlier, not
  seen in game yet.
- P1 code names vanilla icon paths (core/settings.js, core/guide_content.js: textures/items/paper,
  textures/items/redstone_dust, textures/items/book_writable, textures/ui/arrow_left, textures/ui/arrow_right,
  textures/ui/refresh_light) — check them against bedrock-samples or on retail before P5 shows them.
- A frame with block_face up/down exists only through commands or scripts: base components, no rotation, always the
  empty picture.
- Owner: whether the camera should get `can_destroy_in_creative: false` (in creative a long press with the raised
  camera breaks blocks; the raise guards cancel breaks while raised — P3 decides).

## Content (BP items, blocks, recipes, component, geometry)

Summary: P2 content (key content) is ready: unit tests and typecheck are green; E2E tests were added but not run.

The generator tools/gen-content.mjs deterministically writes 23 files (run `node tools/gen-content.mjs`, check with `--check`). All of them are built from tables inside the generator:
- 12 items in format 1.21.120:
  - name keys come from the lang files, icons are `filmcam_<file>` per the contract;
  - stacks 1/16/64, categories equipment/items/none and interact_button as in §1;
  - the table and the frame have a block_placer with replace_block_item;
  - the camera has no use_modifiers and no cooldown.
- 2 blocks in format 1.21.100:
  - table: material_instances `*`/up/down with keys filmcam_dt_*, light_emission 3, map_color #7A2A2A, breaks in 2.5 s;
  - frame: block_face with a filter on the side faces, int state filmcam:pic 0..4, 20 permutations (4 faces × 5 pictures) with rotations 0/90/180/270 and textures filmcam_pf_<pic>;
  - the frame has no collision, its selection_box matches the plate, light_dampening 0, explosion false, immovable, breaks in 0.3 s, component filmcam:photo_frame.
- 7 recipes from §12 in format 1.20.10 with the crafting_table tag, unlock lists from the table, and tag minecraft:planks for the table.
- The frame geometry geometry.filmcam.photo_frame, with UVs exactly per the contract.
- blocks.json: sounds only.

Script part:
- New src/behavior_pack/scripts/engine/blocks.js: `registerBlockComponents(registry, handlers?)` registers filmcam:photo_frame with onBreak only. This is a safe stub: without `handlers.frameBreak` it does nothing, and it logs a handler error. It has no imports. It exports PHOTO_FRAME_COMPONENT and REGISTERED_BLOCK_COMPONENTS.
- main.js calls it first in system.beforeEvents.startup, in a separate try/catch, before registerCommands (F16).
- blocks.js was added to tsconfig.json.

Tests:
- `tests/unit/content.test.mjs` (19 tests) checks the §1 facts and the contract independently of the generator. In addition:
  - the item ids in the core modules (press, codec, frames, darkroom) exist;
  - the pic order matches frames.PIC_OF_PROCESS;
  - the custom component names in the JSON equal what blocks.js registers on a fake registry; the stub touches nothing;
  - in main.js the blocks are registered before the commands;
  - the committed files equal the generator output.
- `tests/unit/recipes.test.mjs` (7 tests) is a port of collide.mjs:
  - it compares against the §12 table and checks that all ingredient, unlock and result ids exist;
  - it looks for collisions inside our own recipes, with V-Cams and Prank Chest (live files + a frozen copy), and with all vanilla crafting-table recipes from the vanilla_* packs of BDS 1.26.70.3, including mirrored ones;
  - it normalizes deprecated data values and tags;
  - self-check: the test finds collisions on recipes that deliberately overlap (name tag, purple dye, sticks, mirrored stairs); a manual mutation of the recipes (writable_book, sticks) is also caught.
- 3 `{nocheats:true}` tests were added to e2e_tests.js:
  - ItemType and ItemStack (maxAmount, isStackable, localizationKey) for the 12 items;
  - BlockTypes, BlockStates and all 20 permutations via resolve;
  - placing the table and the frame on every face on a stone support via setBlockType / setPermutation in the zone x40–56, z26, checking map_color, the component and that changing pic keeps the face, then cleanup.

Result: content + recipes + lang + keys = 49 tests, 47 passed, 0 failed, 2 skipped until tools/make-assets.py creates the item_texture.json and terrain_texture.json atlases.

Readings and additions:
- The frame sound in blocks.json is `itemframe` (the vanilla frame's sound group) instead of `wood`. Not verified on retail; if there is a problem, switch back to `wood` in one place, tools/gen-content.mjs.
- The frame keeps map_color #8B6A3E from the stage-1 spike; §1 does not mention it.
- The generator emits all the content (items, blocks, recipes, geometry, blocks.json), not only the frame; this is allowed by the "if you like" option. JSON is indented with 4 spaces, like manifest.json; short arrays are on one line. A test forbids files in items/, blocks/ and recipes/ that are not in the generator.
- registerBlockComponents takes an optional argument handlers {frameBreak, log}, the hook-up point for P5. Without it onBreak does nothing.
- The collision check runs over ALL vanilla_* packs of 1.26.70.3, not over the merged set: 2546 crafting-table recipes, duplicates dropped. This is stricter than the "1,935 merged" in §12; no collisions.
- The alternative IR developer recipe with coal (glass_bottle + redstone + coal) was not added: §12 lists it only as an alternative, and there are exactly 7 recipes.
- The lang files were not changed: all the needed keys already exist.
- CLAUDE.md was not updated, since it is not assigned to this agent. The file map needs items/, blocks/, recipes/, scripts/engine/blocks.js, tools/gen-content.mjs, models/blocks/photo_frame.geo.json, blocks.json and the new test files.
- The version bump and the build (the §15 P2 item) were not done: the manifest and the build are not assigned to this agent.
- The E2E tests were not run, per the task conditions.

Open at build end:
- Does minecraft:transformation rotate the selection_box (and the plate) for the west/south/east faces so that a tap hits the frame? There is reason to believe it does; check in the retail walk, which looks at 4 rotations × 5 states (§14).
- Does the retail client accept the sound group `itemframe` for a custom block? If not, switch back to `wood`.
- Does the camera need `minecraft:can_destroy_in_creative: false`? In creative a long press on a block with the camera raised breaks blocks. The spec does not cover it; the decision is the owner's or the lead's.
- A frame with block_face up/down exists only after commands or scripts. It gets the base components: no rotation and always the empty picture. Is this acceptable, or should permutations be added?

Review findings:
- (medium) tests/unit/content.test.mjs: No unit test fails when the item and terrain atlases are missing. If item_texture.json / terrain_texture.json are never generated, every item has no icon and both blocks render with missing textures, and `npm test` stays green. content.test.mjs skips both atlas tests when the file is absent. The P1 assets.test.mjs check 'item icons and block textures resolve to an atlas key (RP or vanilla)' only prints a diagnostic: it falls back to a vanilla item_texture.json / terrain_texture.json under tests/e2e/.data-*/resource_packs/vanilla/textures, and BDS never ships that folder, so vItems/vTerrain are always undefined. Right now the working tree is in exactly this state: all 12 icon keys and all 9 terrain keys are unresolved, and the suite passes.
- (low) tests/unit/content.test.mjs: Nothing in the repo verifies that the frame's asymmetric selection box (origin [-7,1,7] size [14,14,1], the south edge of the cell) rotates with the permutation's minecraft:transformation. The content test states it as a fact. If the box does not rotate, a frame on a west, south or east face would draw its plate on one edge while its tap box stays on the south edge. On a real client most taps on the visible picture would then miss (hang, take and view are tap-driven, §10). Every stage-1 check used a north frame (rotation 0) only, and the §14 retail walk checks the looks of the 4 rotations, not taps on them.

Fixes:
- Finding 1 (medium, atlases): confirmed and fixed in tests/unit/content.test.mjs. The two atlas tests are no longer skipped (t.skip removed). They now require that textures/item_texture.json (texture_name atlas.items) and terrain_texture.json (atlas.terrain) exist, that all keys in them have the prefix filmcam_ (a bare key such as apple would repaint a vanilla icon), and that every contract key (12 icons, 9 block textures) points exactly to textures/items|blocks/filmcam/<name>. The file itself must be a 16x16 PNG, 8 bit, RGBA, no interlace; the test includes its own small zlib-based decoder. Textures with render_method alpha_test must have alpha strictly 0 or 255. A frame contract test was added: for photo_frame_<pic>, the outer ring in pixels 1..14 (the visible 14x14 area of the north face) is opaque and identical in all five pictures. Check: with the atlases missing, 3 tests fail with the message 'run python3 tools/make-assets.py'. On a copy of the repository in scratch, a corrupted alpha and a changed ring both make the tests fail, and the real output of the new tools/assets/icons.py passes. The icons agent has already generated the atlases in the repository: content + recipes + assets = 33/33, 0 skipped.
- Finding 2 (low, selection box rotation): confirmed as an unverified assumption. The Bedrock Wiki (block components) says that transformation 'determines the transformation of the block's geometry, collision box and selection box'; MS Learn says nothing about boxes. The comment in the geometry test in content.test.mjs was rewritten as an explicit ASSUMPTION: it names the source, where it is checked (E2E and the retail walk R1/P9), and what to change if the box does not rotate (a selection_box for each face in the 20 permutations via gen-content.mjs, for example west -> origin [7,1,-7] size [1,14,14], pinned in the test). A headless check was added to tests/e2e/scripts/e2e_tests.js: the function plateHit and one check per face in the test 'content: the table and a frame on each wall face ...'. A getBlockFromRay ray with includePassableBlocks goes from a point 1.25 blocks in front of the frame toward the wall and must hit the frame: face North/South/West/East, faceLocation 1/16 from the wall (15/16 or 1/16). If the box is not rotated, west/east rays miss into the wall, and south hits the back side of the box at 1.0. The north frame serves as a control: if it misses too, the ray does not see the selection box. I did NOT run E2E (BDS is forbidden by the rules); node --check and typecheck were run.
- Not applied: the part of finding 1 about tests/unit/assets.test.mjs (remove the fallback to the vanilla atlas and the hint 'vanilla atlas not downloaded yet') was not applied: that file is not assigned to this agent. The guarantee is now in content.test.mjs: all filmcam_* keys must be in the RP atlas, or the test fails. The hint in assets.test should be removed by the owner of that file.
- Not applied: the part of finding 2 about a step in the retail walk R1/P9 (tap 'hang' and 'take' on a frame facing west and east) was not applied: QUESTIONS.md and spec §14 are not assigned to this agent. The step has to be added by the orchestrator or the owner of those files. A separate selection_box per face in gen-content.mjs was deliberately not introduced: if the engine rotates the box (as the documentation says), a box already rotated by hand would be rotated a second time. The E2E run or the retail walk decides this.

## Technical assets (sheets, overlays, particle, UI)

Summary: The technical resource-pack assets for P2 are ready. The generator was reworked and now has one entry point: tools/make-assets.py.

Generator:
- `python3 tools/make-assets.py` overwrites a file only if its bytes changed. `--check` writes nothing and exits with code 1 if any generated file is stale.
- The pack icon is drawn as before and stayed byte-for-byte the same (bb5d271e…).
- The script calls the modules in tools/assets: sheets, overlay, particle, ui.
- It keeps a marked place "HOOK "icons"": if tools/assets/icons.py exists, it calls `icons.build(RP)`. I checked this spot with a temporary stub from a scratch directory; the stub did not reach the repository.
- Python bytecode is not written (`sys.dont_write_bytecode`), so no `__pycache__` appears in the working tree.

Modules in tools/assets:
- png.py: the class Img (put/get/blend/rect/disc/line/blit/scale/flip_x/png), a simple PNG reader and the writer functions emit()/write_json(). A PNG is always encoded the same way: filter 0, zlib 9, no extra chunks.
- sheets.py: the glyph_F5 and glyph_F6 sheets, 256×256 each, from tools/data/palettes_v1.json. In F5 each glyph is a 9×10 square of colour DISPLAY256[i]; in F6 each glyph has two 4×5 pixels from PAL16: top = PAL16[pair>>4], bottom = PAL16[pair&15].
- overlay.py: a 4:3 window for each mode: vf_plain, vf_night with a green tint, vf_thermal with a blue one (the tints are the same as seen in game at stage 0). The window has corner brackets, a centre cross, a focus frame and a rounded vignette that at the edge turns exactly into the colour of the side masks. The masks are a separate texture, vf_mask, black at 85% (alpha 217). The spike's green glowing rim is fixed (stage-0 frame 02).
- particle.py: the filmcam:heat particle: the spike's JSON that rendered on retail, carried over unchanged, plus the texture heat.png.
- ui.py: hud_screen.json and server_form.json, through modifications only; all our elements are named filmcam_*.
  - HUD: filmcam_vf is inserted into root_panel, inside it a stack per mode: [mask fill | window 133.33%y × 100% | mask fill]; it is visible while `#hud_title_text_string` equals the mode code. Plus a binding that hides hud_title_text/title_frame/title_background and title.
  - Form: the label filmcam_pic is inserted at the start of long_form_scrolling_content (font_scale_factor 0.24, no shadow, white); it is visible when `(('%.6s' * #title_text) = '§f§c§p')`. main_label gets the inverse binding.

Test tests/unit/rp_ui.test.mjs, 20 tests:
- It decodes PNG in node (zlib, all filters, CRC check) and compares every pixel of the F5/F6 sheets with DISPLAY256 and PAL16 from palettes_v1.js. It checks the geometry against FINE_ADVANCE, SIMPLE_ADVANCE and LINE_PITCH.
- font/ holds only two sheets, ui/ only two files.
- Vanilla elements are touched only through modifications and only by insertions; all our controls are filmcam_*, and all references lead to our elements.
- The codes and bindings match core/ui_codes.js exactly (VF_CODE, ALL_CODES, CODE_PREFIX, FINE_MARKER, HUD_TITLE_BINDING, FORM_TITLE_BINDING, equalsExpr/prefixExpr, uiCodeLiterals). The layout is 4:3, keep_ratio false.
- Overlay textures: the mask is 85%, the window corners match the mask (no seam), the mode tints.
- Particle: the id matches thermal.PARTICLE_ID, format 1.10.0, particles_add, no lighting, reads variable.color.r/g/b and variable.size.
- All textures referenced by the UI and the particle exist.
- `make-assets.py --check` passes; if python3 is missing, the test is skipped.

I checked that the test really catches errors: I temporarily broke the generator in three places (swapped top/bottom in F6, the night code and the particle id), and 5 tests failed. After reverting, all 20 are green.

Determinism: two runs in a row and a run from scratch (generated files moved to scratch) gave identical shasums. `node --test tests/unit/rp_ui.test.mjs tests/unit/assets.test.mjs`: 25 of 25. I did not touch the .js files in src, so I did not run typecheck. A preview of the overlay on a synthetic scene is in (a scratch preview).

Readings and additions:
- The binding that hides the dark title plate (title_background and title) is an exact equality: `(not ((#hud_title_text_string = '§f§c§1') or (… '§f§c§2') or (… '§f§c§3')))` instead of the spec's condition "the title starts with '§f§c'" via '%.4s'. For any HUD title the add-on sends the result is the same, but it does not matter how the client counts '§' in '%.Ns' (unknown until R3). The test pins exactly this form.
- In main_label, title_background and title the bindings are added through modifications insert_back, not by replacing the bindings array as in the spike. Otherwise the rule "modifications only" would be broken; adding is also safer than replacing. The main_label key was left at the top level, as in the spike.
- The window texture is 289×217, not exactly 4:3: the odd size is needed so that the centre cross falls on a single texel. The deviation from 4:3 is below 0.2%, and keep_ratio false stretches it to 133.33%y × 100%. One texel is about one GUI pixel on a 1080p phone.
- Added to the generator beyond the task: the --check flag, writing a file only when its bytes change, sys.dont_write_bytecode, and a summary tolerant of paths outside the repository (needed for the icons hook).

Open at build end:
- R3: in vanilla server_form.json main_label may be nested directly in the layout (from memory: long_form_scrolling_content/label_offset_panel/main_label) rather than defined at the top level. There are no vanilla UI files on this Mac: BDS does not ship them. If at R3 the ordinary form body text is visible under the picture, the main_label key in tools/assets/ui.py must be changed to that path.
- R1: whether addressing nested elements by path works (hud_title_text/title_frame/title_background and …/title), how good the 4:3 stack with fill masks looks (this variant of the spike, §4–6, has not been seen in game), and whether a mask for the bottom-right corner is needed for the held camera (R8).
- R3: '%.6s' in filmcam_pic. If the client counts UTF-8 bytes ('§' = 2 bytes), '%.9s' is needed. Proposal: the condition `((('%.6s' * #title_text) = '§f§c§p') or (('%.9s' * #title_text) = '§f§c§p'))` works under both counting rules. It must first go into core/ui_codes.js (not this agent's file), then into ui.py and the test.
- For the lead: the tools/make-assets.py line in the CLAUDE.md file map ("pack icons now; item icons … later") needs updating: it is now a single entry point with the tools/assets modules, the --check flag and the icons hook. Also add the unit test count to the Testing section of CLAUDE.md: +20 from rp_ui.test.mjs. I did not edit CLAUDE.md or .gitignore: .gitignore has no __pycache__, and the generator simply does not create it.

Review findings:
- (high) src/resource_pack/ui/server_form.json: The fine-tier inverse binding is attached to a top-level element "main_label". Vanilla server_form.json has no top-level main_label. The real body label is nested at long_form_scrolling_content/label_offset_panel/main_label, so the modification attaches to nothing and the vanilla body label is never hidden. On a fine-viewer form (title starting with §f§c§p), both labels would render: the scaled filmcam_pic picture, and under it the same 60 rows × 80 U+F5xx glyphs at full scale. At a 10 GUI px advance each row is 800 GUI px wide against a ~200 px body, so every row wraps about 4 times with hyphens. That is roughly 240 lines (~2,400 GUI px) of garbage, and it pushes the viewer buttons ([Next] [Previous] [Details] [Picture]) far below the fold. This breaks §9 ('main_label gets the inverse view binding') and the default tier if R3 passes. The unit test pins the wrong key, so it cannot catch this: tests/unit/rp_ui.test.mjs:157 lists vanilla: ["long_form_scrolling_content", "main_label"] and line 248 asserts FORM.main_label. The generator emits it from tools/assets/ui.py:120. The stage-0 spike used the same top-level main_label (make_render_assets.py SERVER_FORM2), but that file never rendered because R3 was blocked, so it is no prior art.
- (low) src/resource_pack/ui/hud_screen.json: The title-box hide expression lists only the three VF codes (§f§c§1/2/3), not TITLE_CLEAR '§r'. Restore step 4 sends setTitle('§r', {0,1,0}) at every lower, death and restoreIfStale pass. '§r' is also a codes-only title, so vanilla title_background draws its dark 30 GUI px box for the title's stay. That is the box §2 sets out to hide (frame docs/stage0/01). The result is a brief dark rectangle flicker at screen top-centre each time the camera is lowered or a marker is restored. The spec's own rule ('visible = title does not start with §f§c') would not cover '§r' either.
- (low) tools/assets/png.py: Determinism and --check compare compressed PNG bytes, not decoded pixels. Each PNG's IDAT is zlib.compress(raw, 9), and emit() marks a file 'changed' when the bytes differ. The committed bytes therefore depend on the zlib build: 1.2.12 on this Mac, and it reproduces exactly. A Python linked to another deflate implementation emits different but equally valid bytes for identical pixels. CPython 3.14 Windows builds ship zlib-ng, and some Linux distros do too. On such a machine `make-assets.py --check`, and with it the rp_ui test 'the committed assets are what tools/make-assets.py generates', would fail, and a normal run would rewrite every PNG with no pixel change.

Fixes:
- HIGH server_form.json main_label: confirmed. The quoted vanilla bedrock-samples v1.26.70.3 server_form.json (taken from the earlier session's transcript) has no top-level main_label. It sits only at long_form_scrolling_content.controls[label_offset_panel].controls[main_label], with no bindings array. Fix: tools/assets/ui.py now emits the modification under BODY_LABEL = "long_form_scrolling_content/label_offset_panel/main_label", using the same path style as the hud title elements. server_form.json is regenerated. In rp_ui.test.mjs, UI.form.vanilla and the lookup now use FORM_BODY_LABEL. A new test asserts that FORM.main_label is undefined and that the nested key holds only modifications. The ui.py docstring now lists two open questions for R1/R3: (a) neither vanilla main_label nor hud title_background/title has a bindings array, so the probe must show that an insert_back modification creates one; if it does not, set bindings directly on the path keys. (b) The hidden main_label must leave no blank space in its 100%c label_offset_panel.
- LOW hud_screen.json TITLE_CLEAR: confirmed. ui_codes.js has TITLE_CLEAR = '§r' with a 1-tick stay, sent at every lower, and the hide expression covered only the three VF codes. Fix: ui.py any_title_of_ours_expr() now ORs equalsExpr(#hud_title_text_string, TITLE_CLEAR) into the title_background/title hide expression, and ui.py mirrors TITLE_CLEAR. hud_screen.json is regenerated. In rp_ui.test.mjs, TITLE_CLEAR is imported; the anyOurs expression includes it; the code-literal test now expects the 3 VF codes plus '§r' and asserts that TITLE_CLEAR does not start with CODE_PREFIX. Two out-of-scope files carry stale text: spec §2 line 208 and the header comment of core/ui_codes.js still say the hide check is 'starts with §f§c'.
- LOW png.py determinism across zlib builds: confirmed (png.py used zlib.compress(raw, 9), and emit compared raw bytes). Fix: png.py adds _decode(), which returns the IHDR tuple and the unfiltered rows, and validates the IDAT size and the filter type; the filter-0 fast path skips the per-byte loop. read_png now uses _decode. A new same_png(a, b) checks for equal IHDR (size, depth, colour type) and equal pixel bytes. emit() marks a .png 'same' when its bytes differ but same_png is true, so it is neither rewritten nor reported by --check. Non-PNG files still compare byte by byte. The docstrings of png.py and make-assets.py explain this. New rp_ui test (a python3 probe in a mkdtemp dir): re-deflated, split-IDAT bytes of the same picture count as same; a one-pixel change counts as changed; RGB vs RGBA with the same opaque pixels counts as changed; non-PNG input counts as not the same; emit returns same/changed under --check; a normal run keeps the committed bytes; JSON stays byte-exact. End-to-end check (a scratch zlib-ng simulation script) forced level 1 for every zlib.compress call: 31 PNGs came out with different bytes, and make-assets.py --check still reported 0 out of date (exit 0).

## Icons and block textures

Summary: The readable set was ported into the repository generator, and all the judge's fixes were applied. Tests: 39 of 39 (icons 14, assets 5, rp_ui 20).

**tools/assets/icons.py**
- 21 assets; each is an ASCII grid with a legend on top of png.Img. I did not touch png.py.
- The process colours (GREY32, NIGHT32, IRONBOW32 and COLOR128 at indices 102, 115, 123, 125, 103, 73, 54, 29, 46, 33, 40) are read from tools/data/palettes_v1.json by `sections`; there are no hardcoded lists. Index 126 is not used in any picture, so I did not take it.
- `render()` checks the contract on every build and fails if it is violated: size 16×16, block textures opaque, item alpha 0 or 255 (glass ≥128), the ring identical in all five frame fronts.
- `build(rp)` writes 12 item icons, 9 block textures, item_texture.json (filmcam / atlas.items) and terrain_texture.json (atlas.terrain, padding 8, num_mip_levels 4). Keys and paths exactly per the contract.
- `contact_sheet(path)` draws docs/p2/looks.png with its own 3×5 font (1024×1268, 0.2 s). What is on the sheet:
  - each item at 8× on a grey slot #8B8B8B, plus at 1× and 2× on the grey slot and on the hotbar #313131;
  - the 9 block textures at 8× with the file name and the atlas key;
  - the frame front in 5 states (texels 1..14 on a wall) at 8×, 2× and 1×;
  - the three table faces at 8×, the side and top as a 2×2 tiling at 2×, the table icon.

**Judge's fixes**
- Mandatory:
  - handbook: the gold ring is replaced with a 6×5 camera pictogram, exactly per the judge's grid and colours;
  - SCENE['bw']: s = GREY32[21], S = GREY32[18]; the fix went into snapshot_bw and photo_frame_bw;
  - the developer on the table top and in the table icon is recoloured to amber (176,112,40).
- From the camera graft: pixel (8,11) g → G, the lens highlight is now an arc.
- Optional:
  - the night developer label is a thin crescent with a star, as in the judge's sample;
  - the tongs on the table top are replaced with a drying print (sky C128[102], sun [123], grass [73]).

**tools/make-assets.py**: only the "icons" hook changed: it calls `icons.build(RP)` and `icons.contact_sheet(docs/p2/looks.png)`. The docstring line about icons.py was also corrected.

**Checks**
- I ran the generator twice: the second run printed "36 generated files, 0 written", and `--check` reported 0 out of date.
- A build from scratch (generated files moved to scratch, everything regenerated) gave byte-identical 24 files (shasum matched).
- I looked at docs/p2/looks.png: everything reads as intended.
- tests/unit/icons.test.mjs, 14 tests:
  - the atlases are exactly per the contract, the files exist, there are no extra files in the folders;
  - every PNG parses with its own decoder (CRC, all filters) and is 16×16 RGBA;
  - no empty or single-colour textures;
  - block alpha is only 0 or 255, and the table faces are fully opaque;
  - all texels the frame model takes (UVs from photo_frame.geo.json) are opaque;
  - item alpha is 0 or 255, with partial transparency (≥128) only in the developers' glass;
  - the ring of the five fronts matches byte for byte, while the interiors differ;
  - the snapshot and frame pictures consist only of colours of their palette (PROCESS_SECTION);
  - the BP icons and material_instances reference these atlases, and every atlas key is used somewhere; the BP files already exist, so this test is not skipped;
  - the table takes dt_side, dt_top, dt_bottom for "*", up and down; a frame with pic = n takes pf_<state n>;
  - the textures/items/filmcam/… paths from the scripts (guide_content) exist;
  - looks.png exists.
- I checked that the test catches errors: I corrupted 4 generated PNGs (the ring, a palette colour, the camera alpha, a hole in the table side), and exactly the 4 matching tests failed. Then I regenerated, and `--check` is clean.
- I did not run typecheck: I did not touch .js under src.

Readings and additions:
- The contact sheet code (contact_sheet, the own 3×5 font, _stamp, _wall) lives in tools/assets/icons.py, as the task requires, although the judge wrote that the sheet code, FONT and iso_preview do not go into the commit. I wrote it anew without copying the designer's FONT, and I did not carry over iso_preview.
- The drying print on the table top (the optional graft) is 4×5 with a 2×3 picture in columns 11–14, not 5×5 starting at column 10 as in the judge's sample. This leaves a wooden column 10 between the fixer tray and the print, so the tray does not merge with the paper. The amber in the tray has no dithering (x+y)%5, as in the sample: the top row and the left column of the liquid are the shadow from the tray edge (140,86,30), the rest is (176,112,40).
- The hook in make-assets.py no longer checks that icons.py exists: the module is required, and the atlases cannot be built without it. I corrected the docstring line about icons.py: it used to say that it writes models, whereas the frame model is written by another agent.
- I did not apply the optional detail from photo_frame_border (row 0 in tone frame_hi, row 15 in tone frame_lo): the judge himself put it down to a retail check.

Open at build end:
- CLAUDE.md needs updating, but it is not this agent's file. Add to the file map tools/assets/icons.py (icons, block textures, atlases, contact sheet), docs/p2/looks.png, tests/unit/icons.test.mjs. There is also a stale line: "tools/make-assets.py … item icons, block textures … later".
- Not verified on retail: the table's red window under light_emission 3, frames from afar with mipmaps (num_mip_levels 4), the developers' glass with alpha 140/200 in hand and in the hotbar on a phone. Also the tone of the frame's side edges and how the table's `*`/up/down faces look (R1).

Review findings:
- (medium) tests/unit/icons.test.mjs: The icon test only checks texture properties: size, alpha, ring identity, palette membership and atlas keys. It never checks what a texture shows. A transparent hole in an icon passes, and so does a texture drawn into the wrong file. The test at :277, titled "the blocks pick the faces the textures were drawn for", only compares JSON key names. If icons.py draws the table top into the side file, it still passes. rp_ui.test.mjs:329 (--check) cannot catch these either, because it compares the PNGs with a generator that is wrong in the same way.
- (low) tools/assets/icons.py: The empty photo frame has one stray shadow texel. Row 1 of the felt (icons.py:514, "VkkvvvvkkV") ends with the dark shadow tone V. In photo_frame_empty.png that puts a dark notch at the felt's top-right corner, at texel (12,4). The docstring at :510 says the shadow is on the top and left only, and every other row's right column uses the normal tone v.
- (low) tools/assets/icons.py: Some labels in docs/p2/looks.png are misleading for the owner. In the 3x5 font (icons.py:686), '*' is "05250". That is the same x shape as the times sign 'x' ("00525"), just one row higher. So "SIDE *" and "SIDE (*)" (icons.py:801, :803) read as "SIDE ×". The owner cannot see that these labels mean the "*" material instance. Also, '#' ("57575") draws as an H-like block, and '8' ("75757") and 'B' ("65656") differ by only three texels. So "#8B8B8B" (icons.py:755) reads as "H8B8B8B".

Fixes:
- Finding 1 (tests/unit/icons.test.mjs, medium) confirmed: the earlier tests checked only texture properties, not what is drawn on them. Five tests were added. (a) Golden SHA-256 hashes of the decoded RGBA pixels of all 21 textures. The hash is computed over pixels, not PNG bytes, so another zlib version does not shift it. Recomputed only on purpose: GOLDEN=1 node --test tests/unit/icons.test.mjs, like the develop goldens. (b) The item icons have no closed transparent holes: a walk from the edge over 4 neighbours. The only exception is the photo_frame's rope loop, (7..8,1) and (6..9,2). (c) The liquid in the developers: night_developer has at least 16 texels from NIGHT32 and none from IRONBOW32, and ir_developer the other way round. (d) The darkroom table faces: side has the red lantern core red_core in the centre (7..8,7..8), at least 24 red texels, and no enamel or amber; top has the tray enamel (at least 20) and the amber developer (at least 4) and no red; bottom has no red, enamel or amber, and all its colours are wood tones from the side face. (e) A regression test for finding 2: the empty frame's felt shadow is only in the top row and the left column. I checked with mutations on a copy in a scratch directory: M1 (a hole in the camera lens), M3 (developers swapped), M4 (table side and top swapped), M5 (the stray texel restored), M6 (bottom drawn as side). Each mutation is caught both by the golden and, separately, by a content test (a run with --test-skip-pattern=golden). Without mutations all 19 tests pass. In icons.py the tray colour became P["enamel"]; the pixels did not change.
- Finding 2 (tools/assets/icons.py, low) confirmed: in photo_frame_empty texel (12,4) had the shadow colour (44,48,62), while the one below had the normal tone (62,68,86). In icons.py the felt row "VkkvvvvkkV" was corrected to "Vkkvvvvkkv", and the assets were regenerated: only photo_frame_empty.png and docs/p2/looks.png changed. The frame ring is identical in all five front textures (checked by render() and the test). The photo_frame_empty golden was recorded after the fix.
- Finding 3 (tools/assets/icons.py, low, labels in looks.png) confirmed: '*' ("05250") was drawn as a multiplication sign 'x' one row higher, and '#' ("57575") as an H. Font fixes: '#' and '*' became glyphs 5 columns wide (a real hash sign and a six-ray asterisk), '8' is round, "25252", so "#8B8B8B" reads correctly. A glyph '"' was added. The table face labels: 'SIDES "*"', 'TOP "UP"', 'BOTTOM "DOWN"'. The title: 'DARKROOM TABLE FACES 8x (MATERIAL INSTANCES: "*" = ALL FOUR SIDES, "UP", "DOWN"); …'. Generator self-checks were added: _check_font() rejects two glyphs of the same shape shifted by fewer than two rows (it catches the old '*': "'*' and 'x' look alike"), and _text() rejects a label that runs off the sheet. These checks also run under make-assets.py --check (rp_ui.test.mjs). I looked at crops of the sheet up close: the labels read correctly.

## Icon judge

Winner: readable.

I take the readable set as the base; I do not carry over a single asset from the other sets wholesale. Only one idea is taken: the camera pictogram for the handbook (from family). I compared them like this: I built my own sheets with all three sets side by side. Each asset is shown large, at 2x and 1x on the grey slot #8B8B8B and on the dark hotbar #313131. Separately I checked the table in isometric view at several scales and the five frames on a stone wall at 4x, 2x and downscaled (mip). The sheets are in a scratch directory, judge/: cmp_*.png, zoom_*.png, cmp_hotbar.png, iso_tables*.png, frames_wall.png, variants*.png.

All three sets are technically correct, as checked by the script judge/analyze.py:
- all files are 16x16 RGBA, all 9 block textures are fully opaque;
- partial alpha in items exists only in the developers' glass;
- the ring is identical in all five frame fronts: only pixels 3..12 differ;
- all process pixels are exact elements of GREY32/COLOR128/NIGHT32/IRONBOW32.

So the choice was decided by recognizability. In readable it is the best in the places the task requires:
- fresh and exposed film differ both in silhouette (P vs T) and in colour;
- the developers differ in shape (a square bottle and a conical flask) and in process colour, and neither looks like a vanilla potion; in vanilla both bottles look like potions;
- the four snapshots are distinguishable at 1x: grey, light blue with green, black with green, purple with orange;
- the IR figure reads as a person, not a candle;
- the table icon at 1x reads as a cabinet with a red lantern;
- the white mat in the frames makes the picture a photograph.

The style in the set is uniform: light from the top left, a 1 px outline in a dark shade of the item itself, 3–4 fill tones, shared palettes P, WOOD and FRAME. Next to the V-Cams icons it also looks fine. The strong side of vanilla is its vanilla look (bottles like potions, an isometric table, a brown book), but it costs recognizability. In family the icons match V-Cams, but several are weak: film, exposed film, IR snapshot; the table icon looks like a furnace and the frame icon like a Painting.

I tried the mustFix changes on a copy of the readable code: judge/var/variants.py, samples ref_*.png. The COLOR128 indices in readable's comments were checked against palettes_v1.json and are all correct.

Not verified on the retail client:
- how the table's red window looks under its own light_emission 3;
- how the frames read from afar with mipmaps;
- how the developers' glass with alpha 140/200 looks in hand and in the hotbar on a phone.

Per asset:
- camera: readable — Keep. A small fix: pixel (8,11) 'g' -> 'G'. The highlight then stays an arc in the top left corner ((7,8) W, (8,8) g, (6,9) g), the glass reads as a dark disc, and at 8x the "blue cross" disappears. Sample: judge/var/ref_camera_lensfix.png. The vanilla camera is almost as good, but readable has stronger contrast on #8B8B8B and #313131.
- film: readable — No changes. The yellow vertical cassette and the brown tongue with perforation give a "P" silhouette that reads at 1x. Vanilla's film is equivalent; I keep readable so the set stays uniform.
- exposed_film: readable — No changes. The lying red cassette and the hanging strip of negatives give a "T" silhouette and differ from fresh film in both shape and colour. In vanilla the cassette looks like a soda can, in family like a thermos with a handle.
- snapshot_bw: readable — Mandatory: in SCENE['bw'] set s = GREY32[21] (173) and S = GREY32[18] (148); currently they are [25] and [21]. The sky almost merges with the white frame (250), and at 1x the snapshot looks like blank paper. Leave the sun u/U = [31]/[29] alone. SCENE is shared, so the fix goes into photo_frame_bw at once. Sample: judge/var/ref_snapshot_bw_darksky.png.
- snapshot_color: readable — No changes: blue sky, sun, tree, green hill and red poppies. All colours are exact from COLOR128, indices 102/115/123/125/103/73/54/29/46/33/40 checked.
- snapshot_night: readable — No changes: a dark top with stars and a moon, bright green ground. The colours are exact from NIGHT32.
- snapshot_ir: readable — No changes. This is the only IR snapshot where the hot human-like figure with a crimson halo reads as a person. In vanilla and family the figure is 1–2 px wide and looks like a candle.
- night_developer: readable — Keep the square bottle: it differs in shape from the conical IR flask, and the NIGHT32 colour ties it to the night snapshot. Optional: the 4x4 label (columns 6–9, rows 9–12) looks like an eye at 8x; a thin crescent and a star can be drawn (sample judge/var/ref_night_developer_thin_moon.png) and checked at 1x. Keep the glass alpha 140/200; it must stay ≥128.
- ir_developer: readable — No changes. A conical flask with a stopper and orange-yellow IRONBOW liquid differs from the night developer in shape and colour, and does not look like a vanilla potion (in vanilla both bottles look like Fire Resistance and Turtle Master).
- handbook: readable — Mandatory: replace the gold ring. At 1x and 2x it reads as an "O" or an eye, not as a camera. The camera-pictogram idea is taken from family, the colours from readable's camera. First fill columns 5–10, rows 4–9 with the cover colour B (40,74,140), then from (5,5) paste the 6x5 grid ['.SS...','SSSSrS','SsgGSs','SsggSs','ssssss'], where S=(214,218,226), s=(150,156,168), g=(22,26,40), G=(60,104,178), r=(226,44,36). Checked: judge/var/ref_handbook_cam.png; it reads as a book about a camera even at 1x.
- darkroom_table: readable — Keep the oblique projection: a cabinet with trays on top, the lantern's red window in front and a red stripe on the side. The vanilla isometry turns into a brown cube at 1x; the family icon looks like a furnace. To agree with the top fix, recolour the liquid in tray 'D' (124,76,34) to amber (176,112,40).
- photo_frame: readable — No changes. A walnut frame on a string and a nail, a white mat and a colour picture are not confused with the vanilla Painting (which is what the family icon looks like) or the Item Frame. The FRAME palette is the same as the block's.
- darkroom_table_side: readable — No changes. A thick table-top edge, a large red window with a bright centre and a drawer; in 3D (judge/iso_tables.png) the windows on all side faces read as a glowing lantern. The shelf with bottles in family is interesting, but its wood tone does not match, so I do not carry it over.
- darkroom_table_top: readable — Mandatory: the developer 'D' (92,58,30) is wood-coloured, and the tray looks like a wooden frame or a hole. Replace it with amber (176,112,40), with (140,86,30) acceptable at the edge. Optionally replace the tongs (cols 10–15, rows 9–14, which look like a "Y" at 8x) with a 5x5 drying print: white paper, sky C128 102, sun 123, grass 73, on wood WOOD '2'. Sample: judge/var/ref_darkroom_table_top_amber_print.png.
- darkroom_table_bottom: readable — No changes: WOOD '3' planks with '5' seams matching the cabinet.
- photo_frame_border: readable — No changes. For the side edges the model takes column 0 and rows 0/15 (tone F); the back is vertical planks. A small point: row 0 could be frame_hi and row 15 frame_lo, but the engine darkens side faces anyway. This is checked on retail.
- photo_frame_empty: readable — No changes. Dark felt with cream corners differs most strongly from the filled frames with a white mat, including from afar (mip preview in judge/frames_wall.png).
- photo_frame_bw: readable — The ring and the mat are unchanged. The sky is darker thanks to the same SCENE['bw'] fix (s = GREY32[21], S = GREY32[18]); sample judge/var/ref_photo_frame_bw_darksky.png.
- photo_frame_color: readable — No changes. An 8x8 scene in a 1 px white mat reads best as a small photograph on a wall.
- photo_frame_night: readable — No changes.
- photo_frame_ir: readable — No changes: the hot figure in IRONBOW32 is visible even when downscaled.

Must-fix (applied):
- Move: the asset functions from design-readable/art.py move into tools/assets/icons.py and are called from tools/make-assets.py. PNGs are written by tools/assets/png.py. Items are saved to src/resource_pack/textures/items/filmcam/<name>.png, blocks to textures/blocks/filmcam/<file>.png, with names strictly per the contract. The contact sheet code, FONT and iso_preview do not go into the commit. The generator must stay deterministic.
- One source of process colours: read GREY32, NIGHT32, IRONBOW32 and the chosen COLOR128 colours from tools/data/palettes_v1.json by sections and index (102, 115, 123, 125, 103, 73, 54, 29, 46, 33, 40, 126), not from hardcoded lists. The values match now; this was checked.
- Move the checks from art.py into the assets unit test (§14): all PNGs are 16x16 RGBA; the 9 block textures have alpha only 255; items have alpha only 0/255, except the glass of night_developer and ir_developer (140/200, kept ≥128 so that alpha-test rendering does not punch holes in a bottle in hand); the ring, that is everything outside 3..12, is byte-identical in photo_frame_empty, _bw, _color, _night and _ir.
- Handbook: the gold ring reads as an "O" or an eye at 1x and 2x. Replace it with a 6x5 camera pictogram on a blue cover (grid and colours in choices.handbook, sample judge/var/ref_handbook_cam.png).
- B/W process: the sky GREY32[25] merges with the white print frame, and at 1x snapshot_bw looks like blank paper. In SCENE['bw'] set s = GREY32[21] and S = GREY32[18]; the fix affects both snapshot_bw and photo_frame_bw.
- Table top: the developer 'D' (92,58,30) matches the wood colour, and the tray reads as a wooden frame. Recolour it to amber (176,112,40), also in the darkroom_table icon: 'D' (124,76,34) -> (176,112,40).
