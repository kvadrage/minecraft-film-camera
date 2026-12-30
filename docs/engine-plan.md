# Engine plan — the v0.1 engine glue (P3–P5) in five parallel areas

The contract between the five agents that write the engine glue at the same time, each in its own git worktree and
E2E slot, merged afterwards. Written with the foundation (2026-12-13), which is already in the tree: `main.js` wired
once and for all, the `ENGINE` registry with a stub for every cross-area function, the shared services (`ctx`), the
one work queue, the one press router, the E2E harness split per area with fixtures and input seams.

The spec (`docs/v0.1-SPEC.md`, §0–§19) is the product contract; `docs/p1-notes.md` / `docs/p2-notes.md` say how P1/P2
read it; `CLAUDE.md` has the verified facts (they win over `docs/api-2.8.0-reference.md`). This file says **who
writes what, and how the pieces talk** — where it and the spec seem to disagree on behaviour, the spec wins and you say
so in your final report.

**The goal (the owner, 2026-12-13): a beta tomorrow morning.** The owner's son plays on an iPad (game 1.26.66, touch)
hosting the world; the owner joins from a PS5 (controller) over the network. Everything in v0.1 except telephoto (P10:
`FEATURES.telephoto` stays false) must work: raise/lower with the viewfinder, zoom 1×/1.5×/2×, plain/night/thermal,
the shutter and capture into the world film store, film loading, eject, exposed film and negatives, the darkroom and
developing into snapshots, the snapshot viewer (fine/simple/text), Photo Frames, the vanilla item-frame rule, the
Camera Handbook with settings, the commands. A host on an iPad means: every budget matters (the 5 ms slice, polls
spread out), and nothing may throw into the content log.

## 1. Rules for every area agent

- **Your worktree, your branch, your slot.** Branch from the foundation commit; test in your own E2E slot
  (`E2E_SLOT=<n>`, its lock `/tmp/bedrock-locks/filmcam-e2e-s<n>`, §9). Never touch another slot's container or
  another project's (`prankchest-*`, `vcams-*`, `filmcam-play`, the emulator).
- **The foundation commit comes first** (the integrator, before any worktree is cut): everything of the foundation —
  `engine/*.js`, `core/item_data.js`, the E2E harness files, this plan, `.gitattributes` — committed on `feat/v0.1`
  (`git commit -s`). A worktree cut from an older commit has no `ctx`, registry, press or queue engine, and without
  `.gitattributes` the lang files don't union-merge. First thing in your worktree: `git check-attr merge --
  src/resource_pack/texts/en_US.lang` must print `merge: union`, and `src/behavior_pack/scripts/engine/ctx.js` must
  exist — if not, stop and report.
- **Edit only your files** (§2): your area's engine files, any new `src/behavior_pack/scripts/engine/<your prefix>*.js`,
  the core modules your area owns (§2; additive changes, keep their unit tests green, never change an export another
  area or the foundation uses), your E2E file `tests/e2e/scripts/e2e_<area>.js`, your unit tests
  `tests/unit/engine_<area>*.test.mjs`, and your keys at the end of the three lang files. No sub-folders under
  `engine/` (the lang and key tests scan `engine/*.js` only; `tsconfig.json` includes `engine/*.js`).
- **Never edit**: `main.js`, `engine/registry.js`, `engine/ctx.js`, `engine/dispatch.js`, `engine/kv.js`,
  `engine/queue_engine.js`, `engine/press_engine.js`, `engine/blocks.js`, `forms.js`, `text.js`, the shared core
  modules (§2), `scripts/data/*`, generated content (items/, blocks/, recipes/, RP textures/ui/models/particles — the
  generators own them), `tsconfig.json`, `package.json`, the E2E harness/fixtures/entry, `tests/e2e/run*.sh`,
  `CLAUDE.md`, the spec, the other docs. A bug or a missing piece there → work around it in your own files if you can
  and **report it** (file, line, what, why) in your final report; the integrator fixes it once for everyone.
- **Lang keys.** Append new keys at the **end** of `en_US.lang`, `en_GB.lang` and `ru_RU.lang`, after one comment line
  `## <area>` (`## viewfinder`, `## capture`, `## viewer`, `## frames`, `## book` — two `#`: the lang test rejects any
  other line without `=`), **in the same order in all three files** (en_GB = en_US through the spelling map, same
  order, tested). `*.lang` merge with git's union driver (`.gitattributes`), so the five blocks just add up; a duplicate
  key would fail the lang test, so every new key carries your area's prefix: A `filmcam.vf.*`, B `filmcam.film.*` and
  `filmcam.capture.*`, C `filmcam.viewer.*` and `filmcam.dark.*`, D `filmcam.frames.*`, E `filmcam.status.*`,
  `filmcam.book.*`, `filmcam.cmd.*`, `filmcam.settings.*`. The spec §13 keys already exist — use them. Every key must be
  used in a script (literal or `filmcam.x.${…}` prefix) or the orphan test fails; no string literal that starts with
  `filmcam.` may be anything but a lang key (it would be taken for one). Texts follow the spec §13 rules (pixel glyphs only,
  U+00A0 before units and ×N, 'Label: N', no colour codes on buttons, вы-form in Russian, «Фоторамка» for ours).
- **Your `install(ctx)` must not throw** (main.js logs it and your area stays on its stubs) and must not read the
  world: do that in `ctx.onWorldLoad`.
- **Version stays 0.1.1** (the integrator bumps it for the beta build). No downloads, no system changes.
- **Green before you hand over:** `npm test`, `npm run typecheck`, `python3 tools/make-assets.py --check`,
  `node tools/gen-content.mjs --check`, and E2E in your slot (full suite + `--nocheats`), content log clean.
- **Notes go into your final report** (readings of the spec, deviations, open items for the owner), not into
  `CLAUDE.md` or the spec.

## 2. File map and owners

Areas: **A** viewfinder · **B** capture + film · **C** viewer + darkroom · **D** photo frames · **E** handbook +
settings + commands · **F** the foundation (frozen: integrator only).

| File | Owner | What |
|---|---|---|
| `scripts/main.js` | F | the wiring: installs, startup, worldLoad, the tick (§3) |
| `scripts/engine/registry.js` | F | `ENGINE`, `PLAN`, `implement()` (§4) |
| `scripts/engine/ctx.js` | F | shared services `ctx` (§5–§6) |
| `scripts/engine/dispatch.js` | F | the event dispatcher and the periodic scheduler behind `ctx.on` / `ctx.every` |
| `scripts/engine/kv.js` | F | the KV adapter over world dynamic properties |
| `scripts/engine/queue_engine.js` | F | THE work queue (`ctx.queue`, §8) |
| `scripts/engine/press_engine.js` | F | THE press router + selection hints (§10) |
| `scripts/engine/blocks.js` | F | the `filmcam:photo_frame` component (onBreak → `ENGINE.frames.onBreak`) |
| `scripts/core/item_data.js` | F | item data formats + lore (§7) |
| `scripts/engine/viewfinder_engine.js`, `engine/viewfinder_*.js`, `engine/vf_*.js` | A | spec §2–§5 |
| `scripts/engine/capture_engine.js`, `engine/capture_*.js` | B | spec §6 |
| `scripts/engine/film_engine.js`, `engine/film_*.js` | B | spec §7 |
| `scripts/engine/viewer_engine.js`, `engine/viewer_*.js` | C | spec §7 negatives, §9 |
| `scripts/engine/darkroom_engine.js`, `engine/darkroom_*.js` | C | spec §8 |
| `scripts/engine/frame_engine.js`, `engine/frame_*.js` | D | spec §10 |
| `scripts/engine/book.js`, `engine/book_*.js` | E | spec §11 handbook |
| `scripts/engine/settings_engine.js`, `engine/settings_*.js`, `engine/cmd_*.js`, `scripts/commands.js` | E | spec §11 settings writer, commands |
| core owned by A | A | `viewfinder.js`, `marker.js`, `standing.js`, `inputmap.js`, `zoom.js`, `nv_policy.js`, `thermal.js`, `ui_codes.js` |
| core owned by B | B | `capture_plan.js`, `raymath.js`, `reach.js` |
| core owned by C | C | `develop.js`, `sky.js`, `glyphs.js`, `darkroom.js` (keep `parseFilm`: item_data uses it) |
| core owned by D | D | `frames.js` |
| core owned by E | E | `settings.js`, `guide_content.js` |
| shared core (frozen) | F | `codec.js`, `pixel.js`, `film_store.js`, `queue.js`, `press.js`, `actionbar.js`, `caption.js`, `item_data.js`, `scripts/data/*`, `text.js`, `forms.js` |
| `tests/e2e/scripts/e2e_viewfinder.js` / `e2e_capture.js` / `e2e_viewer.js` + `e2e_darkroom.js` / `e2e_frames.js` / `e2e_book.js` | A / B / C / D / E | each area's E2E tests (§9) |
| `tests/e2e/scripts/e2e_harness.js`, `e2e_fixtures.js`, `e2e_picture.js`, `e2e_core.js`, `e2e_entry.js`, `e2e_tests.js`; `tests/e2e/render_forms.mjs` | F | harness, fixtures, the picture digest (shared with render_forms), the foundation's tests, the entry (`e2e_tests.js` is only a shim for the old spike builds); the form report |
| `tests/unit/engine_<area>*.test.mjs` | the area | unit tests of your engine code (a fake ctx, see `engine_queue.test.mjs`) |

## 3. Boot, installs, the tick

`main.js` (frozen):
1. `ctx.boot({version})`, then `install(ctx)` of every engine module **in this order** — `queue`, `press`,
   `viewfinder`, `film`, `capture`, `viewer`, `darkroom`, `frames`, `settings`, `book`. The order is the order of every
   event's handlers and every periodic task. An install that throws is logged; the others still run.
2. `install(ctx)` runs in **early execution** (the world doesn't exist yet): subscribe (`ctx.on`), schedule
   (`ctx.every`), register init hooks (`ctx.onWorldLoad`), replace your stubs (`implement`). No world reads, no
   `new ItemStack`.
3. `system.beforeEvents.startup`: the frame component FIRST (its onBreak calls `ENGINE.frames.onBreak` at call time),
   then `registerCommands(registry, ctx)` (E's `commands.js`; enum and parameter definitions can't change on `/reload`).
4. `world.afterEvents.worldLoad` → `ctx.init()`: fail closed (world reads throw → not ready, retried every 20 ticks),
   then the foundation's loads (settings, the film store, the frame index), then the area init hooks in install order
   (one that throws is logged in `ctx.health.initFailed`; the rest run), then `ready`, then the line
   `[FilmCamera] v0.1.1 loaded` (run.sh waits for it).
5. `system.runInterval(() => ctx.tick(), 1)`: the init retry, the periodic tasks (`ctx.every`), the actionbar arbiter
   of every session, a session sweep every 100 ticks. The work queue runs its own interval, only while it has jobs.
6. Events before `ready` are dropped (fail closed): an area that must not miss an early event (a spawn) also scans
   the online players in its `onWorldLoad` hook. After `/reload` the module starts over (sessions are memory only).

## 4. The ENGINE registry (`engine/registry.js`)

Every function one area calls in another. Until its owner calls `implement("<area>", {…})` in its `install`, each is
a stub that logs once (`<area>.<name> is not implemented yet`) and returns the safe value below. **Callers go through
`ENGINE` at call time** (`ENGINE.frames.tap(player, press)`), never keep a function reference. `implement` refuses
names the plan doesn't list; the sub-objects are sealed; tsc checks the signatures. A function you need that is not
here: don't add it — report it.

| Function | Returns (stub) | Implements | Called by | When / context |
|---|---|---|---|---|
| `viewfinder.raise(player, press)` | void | A | press | a counted camera press, camera idle (deferred, normal mode): canRaise, raise effects, refusals |
| `viewfinder.shutter(player, press)` | void | A | press | a counted shutter press while raised: the reducer's `shutter` event → `capture.shutter` |
| `viewfinder.menu(player, press)` | void | A | press | Sneak + Aim on the lowered camera: the camera menu form (spec §3) |
| `viewfinder.refreshStatus(player)` | void | A | B | after a film load, frame commit, rewind or eject: re-render the status line now (no-op if lowered) |
| `viewfinder.isRaised(player)` | boolean (false) | A | B, C, D, E | is the camera raised now |
| `viewfinder.release(player)` | boolean (false) | A | E | `/filmcam:release <player>`: lower (restore); true if it was raised |
| `viewfinder.fix(player)` | `"session"` \| `"marker"` \| `"title"` (`"title"`) | A | E | `/filmcam:fix`: exactly restore(marker) for the caller; E rate-limits (20 ticks) and answers |
| `viewfinder.status()` | `{raised, names, particlesPerSecond}` (zeros) | A | E | `/filmcam:status` |
| `capture.shutter(player, shot)` | void | B | A | the reducer's shutter effect: spec §6 steps 0–4 (B does all the feedback) |
| `capture.farStatus(player?)` | `FarStatus` (null) | B | E | `/filmcam:status` (v0.3): the photos with far land and without, the last one's word and numbers; for a player what one in their direction would find |
| `capture.status()` | `{last: {shotMs, shotTicks, filmMs}}` (`{last: null}`) | B | E | `/filmcam:status` (v0.3): what the last shot cost (script ms of the shot and of its film's text, ticks from the shutter to the store) |
| `film.eject(player)` | void | B | A | the camera menu's [Eject film]: B's confirmation (`eject.*` keys) and the eject / rewind |
| `film.rewindRetry(player)` | void | B | A, press | every lower (A), every counted camera press (the press engine, spec §7 "retried on every press") |
| `film.prune(hours)` | `PruneResult` (an empty dry run) | B | E | `/filmcam:prune [hours]` (null = dry run): a fresh scan of online players, then core `prune` |
| `viewer.openNegatives(player, press)` | void | C | press | a press with an exposed film (in the air or on a plain block) |
| `viewer.openSnapshot(player, press)` | void | C | press | a press with a snapshot |
| `viewer.openFrame(player, view)` | void | C | D | a full Photo Frame tapped: the frame viewer, [Take the snapshot] first when `view.canTake` |
| `viewer.tierOf(player)` | `Tier` (`"text"`) | C | A | the camera menu's [Picture: …] label |
| `viewer.cycleTier(player)` | `Tier` (`"text"`) | C | A | the camera menu's [Picture: …] button: store and return the next tier |
| `viewer.openCameraFrames(player)` | `false` | C | A | v0.2: the camera menu's [View frames]: the negatives of the film loaded in the held camera (docs/v0.2-PLAN.md) |
| `darkroom.open(player, press)` | void | C | press | a press on a Darkroom Table (any item or none, §10 of this file) |
| `darkroom.status()` | `{last: {developMs, developTicks}}` (`{last: null}`) | C | E | `/filmcam:status` (v0.3): what the last developed frame cost, from its record to its picture text |
| `frames.tap(player, press)` | void | D | press | a press on a Photo Frame (any item or none): commitFrame tap |
| `frames.onBreak(e)` | void | D | main | the frame component's onBreak (deferred by the engine, every removal path, F29) |
| `frames.take(player, key, ident)` | boolean (false) | D | C | the frame viewer's [Take the snapshot] (the identity the viewer showed) |
| `frames.adminTake(player, key)` | `FrameResult` (`{ok:false, outcome:"gone"}`) | D | E | `/filmcam:frames n` (E maps n → key with core `frameList(ctx.frames)`) |
| `book.open(player, press)` | void | E | press | a press with the Camera Handbook |
| `book.openChapter(player, chapter)` | void | E | A, C | A's menu [Help] → `"camera"`; C's darkroom without a film → `"darkroom"` |

`ENGINE.settings` is empty on purpose: everyone reads `ctx.settings.get()`; E writes with `ctx.settings.save()`.

Shared types (JSDoc in `registry.js`):
- **`PressInfo`** — what the press engine read in the event's tick: `{tick, source: "use"|"block"|"entity", action,
  kind: "camera"|"exposed"|"snapshot"|"handbook"|null, itemType ("" = empty hand), slot (selectedSlotIndex at the
  press), data (the held item's filmcam:cam / filmcam:film / filmcam:snap at the press, else undefined), block?:
  {typeId, location, dimension, face, ref}, entity?: {typeId, id, ref}, sneaking, inputMode}`. `kind` is null for a
  tap on our table or frame with anything that is not a filmcam press item (an empty hand, a dye, a block).
- **`ShotRequest`** (A → B) — `{tick, mode, zoom, vfov (the FOV actually set: zoom.zoomFov(zoom)), tele: false,
  origin?}`: the pose of the shutter tick; origin absent = the eye.
- **`FrameView`** (D → C) — `{key, pos, record (read in the tap's tick), canTake}`.
- **`Tier`** `"fine"|"simple"|"text"`; **`ChapterId`** `"camera"|"film"|"darkroom"|"snapshots"|"settings"`;
  **`FixResult`**; **`PruneResult`** = core `film_store.prune()`'s result.

## 5. Events (`ctx.on`) and shared services (`ctx`)

**One native subscription per world event**, fanned out by `engine/dispatch.js` to every handler in install order,
each in its own try/catch (a throw is logged with the event and your tag, and fails the E2E test that caused it).
Names: `"after.<event>"` / `"before.<event>"` for `world.afterEvents` / `world.beforeEvents` (the raw event object is
the argument), plus two synthetic ones: **`"input.button"`** `(player, "sneak"|"jump", tick)` — a Sneak or Jump
**Pressed** from `playerButtonInput`, or injected by the E2E (simulated players have no input) — and
**`"settings.changed"`** `(values, previous)`. `ctx.on(name, fn, tag)` returns `off()`; an unknown name throws at
install. Never subscribe to `world.*Events` directly (except E's command registration in startup).

**Before-event handlers run in restricted mode**: read, set `ev.cancel`, remember in memory, and defer everything else
with `ctx.run` (no writes, no forms, no actionbar, no sounds, no effects — F28: `isPermissionCategoryEnabled`, `setTitle`,
`addEffect` throw there; one rule for all writes).

| Event | Handlers (purpose) |
|---|---|
| `after.itemUse`, `before.playerInteractWithBlock`, `before.playerInteractWithEntity` | **press** only (§10) |
| `after.playerHotbarSelectedSlotChange` | A (exit), press (selection hint) |
| `input.button` | A (Sneak / Jump lower; the "lowered by Sneak" mark, kept until the next Sneak press — beta fix round) |
| `after.playerSpawn` | A (restoreIfStale +2 keep / +40), B (spawn scan, pending rewinds), E (first operator's book; honour `ctx.seams.autoBook`) |
| `before.playerLeave` | F (session dropped at the end of the tick), queue (the player's job released, deferred), A (drop in-memory state), B (36-slot scan: reads only, store writes deferred) |
| `after.playerLeave` | F (session safety net) |
| `after.entityDie` | A (death path), B (death-location sighting 1 tick later) |
| `after.entityHurt` | A (damage > 0 lowers; health ≤ 0 = death path) |
| `before.entityHurt` | A (cancel a raised photographer's attack; fires for every entity: return fast when nobody is raised) |
| `before.playerBreakBlock` | A (cancel the raised photographer's breaks), D (a full frame + no free slot → cancel + 'Make room…', deferred message) |
| `after.playerBreakBlock`, `after.blockExplode` | D (support check of the side neighbours 1 tick later) |
| `after.playerPlaceBlock` | D (a placed frame adopts the record left at its position at once; added at the merge, 2026-12-13) |
| `after.entityItemDrop`, `after.playerDimensionChange`, `after.playerGameModeChange`, `after.playerInputModeChange`, `after.playerInputPermissionCategoryChange` | A |
| `after.weatherChange` | B (world DP `filmcam:wx`) |
| `after.blockContainerOpened` (or `after.playerInteractWithBlock`) | B (container sighting) |
| `settings.changed` | A (telephoto off → 2×; inert in v0.1), anyone who caches settings |

### Shared services (`engine/ctx.js`)
- **Lifecycle**: `ctx.ready`, `ctx.readyTick`, `ctx.version`, `ctx.onWorldLoad(tag, fn)`, `ctx.health` (`errorCount`
  = every `ctx.error` since the start, `errors` = the last 50 `{seq, where, message, tick}`, `initFailed` — the E2E fails
  a test during which `errorCount` grew).
- **Log**: `ctx.log(m)`, `ctx.dbg(m)` (only while `/filmcam:debug` is on: E sets `ctx.debug = true|false`),
  `ctx.error(where, err)` (rate-limited, recorded). Never print the word "Error" in normal logs (run.sh greps it).
- **Time**: `ctx.now()` (system.currentTick), `ctx.clock()` (ms), `ctx.run(fn, tag)` (end of this tick inside an
  event, else next tick), `ctx.later(ticks, fn, tag)`, `ctx.runInterval(fn, ticks, tag)`, `ctx.clearRun(id)`,
  `ctx.every(ticks, tag, fn, offset)` (periodic task of the main tick, only while ready; spread with `offset`).
- **Players**: `ctx.session(player)` (§6), `ctx.sessionOf(id)`, `ctx.sessions()`, `ctx.players()`, `ctx.playerById(id)`,
  `ctx.playerByName(name)`, `ctx.valid(player)`.
- **Input seams**: `ctx.input.movement(player)` (joystick / WASD `{x, y}`), `ctx.input.mode(player)`
  (lastInputModeUsed or undefined), `ctx.input.sneaking(player)`. **A reads input only through these** — the E2E
  overrides them (`ctx.inject.*`).
- **Rights**: `ctx.isAdmin(p)` (Operator or GameDirectors), `ctx.gameMode(p)`, `ctx.isCreative/isSpectator/isAdventure(p)`,
  `ctx.permissionLevel(p)` (Visitor 0 … Custom 3), `ctx.isVisitor(p)`, `ctx.playerReading(p)` (core frames
  `PlayerReading`).
- **Items** (`ctx.items`): `inventory(p)`, `mainhand(p)` (live ContainerSlot), `selected(p)`, `slot(p, i)`, `typeOf(slot)`,
  `scan(p, keys)` (36 slots with chosen DPs, reads only), `findIndex(p, typeId, match)`, `readDP` / `writeDP` (size
  checks: camera ≤ 300 B, film ≤ 400 B, snapshot pair ≤ 8,000 B, any ≤ 32,767 B), `readCam` / `writeCam` /
  **`updateCam(slot, fn)`** (read-modify-write + lore), `findCamera(p, camId)` (selected slot first, then the 36),
  `readFilm` / `writeFilm` (+ lore), `readSnapshot`, `newCamera(cam?)`, `newExposedFilm(film)`, `newSnapshot(item)`
  (id ↔ process and size checked, lore from the snap, name tag), **`give(p, stack)`** (decision 14: true = in the
  inventory; false = NOT added and nothing dropped — keep the data where it is and say 'Make room in your inventory'),
  `freeSlots(p)`, `hasFreeSlot(p)`, `takeOne(p, i, typeId)`, `clearSlot(p, i, expect)`, `replaceSlot(p, i, expect,
  stack)`. **Nothing that carries photo data is ever spawned as an item entity** — the only exceptions are D's two
  (decisions 19 and 22), which use `dimension.spawnItem` in D's code.
- **World store**: `ctx.kv` (`{get, set(k, undefined) = delete, ids, totalBytes}`), **`ctx.store`** — THE film store
  (core `film_store.js` state) and **`ctx.frames`** — THE Photo Frame index (core `frames.js`), both loaded at world
  load from `getDynamicPropertyIds()`; use them only with the core functions, at call time (the getters throw before
  load). B owns the store's sightings / prune / commit; C reads frames, touches rolls (our own access), deletes developed
  frames and emptied rolls; E reads the status numbers. D owns the frame records.
- **Settings**: `ctx.settings.get()` (frozen current values: `captionCoords`, `telephoto`, `captureLoad`),
  `ctx.settings.features` (`FEATURES`), `ctx.settings.save(values)` — **E only** (and E2E tests): stores, then emits
  `settings.changed`. The queue reads `captureLoad` when a job starts; C reads `captionCoords` at render time.
- **Actionbar** (the spec §2 arbiter per player, rendered every tick): `ctx.actionbar.message(p, raw, hold?, soft?)`,
  `.progress(p, raw | null)`, `.status(p, raw | null)`, `.clear(p)`; `ctx.msg(p, key, args, {sound, pitch, hold, soft})`
  (a spec §13 AB message with its sound), `ctx.chat(p, key, args, {sound, pitch})`. Never call `setActionBar` yourself:
  one writer per player. A owns the status line (`status(p, …)` while raised, `status(p, null)` at a lower); the queue
  owns progress lines (from your job's `progress()`). A message holds status and progress back for ≥ 60 ticks; a
  **soft** message (`soft: true`) is replaced at once by the next status or progress line set after it — the press
  engine's selection hints are soft, so a raise right after selecting the camera shows A's status at once (A needs no
  `clear`). Use soft only for hints, never for news (refusals, 'Click!', 'Film loaded').
- **Forms** (`scripts/forms.js`, frozen): `show(form, player, log)` (the UserBusy retry), `actionForm(title, body,
  buttons)`, `messageForm(title, body, b1, b2)`, **`modalForm(title, fields, submit?)`** with fields `{type: "dropdown",
  label, items, default}` / `{type: "toggle", label, default}` (also `"slider"`, `"text"`) and no label elements, so
  `formValues` holds one value per field in order (C's [Change process or frames]: core `darkroom.changeForm` →
  `modalForm` → `parseChangeAnswer`). Build every form with these: the scripted player swaps their classes; a form built
  from server-ui's classes directly can't be driven by the E2E (and a simulated player never answers it).
- **Sounds**: `ctx.sound(p, id, {pitch, volume})` (only that player hears it, F27), `ctx.soundAt(dimension, location,
  id, opts)` (everyone nearby: the shutter, frame sounds).
- **Preferences**: `ctx.prefs.get/set(p, "tier" | "seen")` → player DP `filmcam:pref.<name>` (C owns `tier`, A owns `seen`).
- **`ctx.visibleEntities(dimension, origin, radius, n, {self, includeInvisible})`** — spec §6, shared by B's capture
  and A's thermal markers: no spectators, items, orbs, projectiles, clouds, lightning, not self, not invisible, nearest n.
- **E2E seams**: `ctx.inject.*` (§9), `ctx.seams.autoBook` (E honours it; the harness sets it false).
- **`ctx.queue`** — the work queue (§8).

## 6. Per-player state (`ctx.session(player)`)

Created on first use, refreshed `player` reference, dropped at the end of the tick the player leaves (and by a sweep).
Memory only: anything that must survive a rejoin or a restart lives in a player or world dynamic property.

| Field | Owner | What |
|---|---|---|
| `id`, `name`, `player`, `since` | F | identity; `player` is the live Player |
| **`vf`** | **A** writes, press reads | the `core/viewfinder.js` reducer state (`VfState`). **A replaces it after EVERY `step()`** (`s.vf = out.state`). The press engine reads `isRaised(s.vf)` and `sneakLowerTick(s.vf)` inside before-events — this is the whole press ↔ viewfinder interface. |
| `deb`, `blockDeb`, `itemHintAt`, `once` | press | press debounces, selection-hint times, one-time hints |
| `ab` | F | the actionbar arbiter (use `ctx.actionbar` / `ctx.msg`) |
| `a` / `b` / `c` / `d` / `e` | A / B / C / D / E | each area's private bag (`ctx.session(p).c.cache = …`); never read another area's bag |

## 7. Item data (`core/item_data.js`): who writes which field

| Item / property | Fields and writers |
|---|---|
| camera `filmcam:cam` (≤ 300 B) | `{v:1, id, mode, zoom, film}` (v0.2: `film.dev` = the frame indexes already developed in the camera, absent when none) — A writes `id` (first raise, `cameraInit`) and `mode`/`zoom` (at lower, `cameraWrite`; the R5 fallback menu); B writes `film` (load, commit `n`/`m`, rewind → null). **Always `ctx.items.updateCam(slot, c => ({...c, <your fields>}))`**: it re-reads, keeps the other area's fields, refuses an unreadable value, rewrites the lore. |
| exposed film `filmcam:film` (≤ 400 B) | `{v:1, roll, cap, shot, by, byId, t0, t1, fr, m}` (v0.2: `dev` carried over from the camera at the rewind) — B creates it (`ctx.items.newExposedFilm`) at a rewind; C updates `fr`/`m` after a partial develop (`ctx.items.writeFilm`, keep `t0`/`t1`) and removes it when emptied. |
| snapshot `filmcam:snap` + `filmcam:pic` (≤ 8,000 B) | C creates them at the darkroom commit, D re-creates them from a frame record (`frames.snapshotItem(rec)`): both through `ctx.items.newSnapshot({typeId, snap, pic, name?})`. Final: never rewritten. |
| lore | derived by item_data, written with the data: camera 'Film: 3/12 ∙ Night view' / 'No film ∙ Plain view'; film 'Frames: 9 ∙ Alex' (`filmcam.lore.film`); snapshot `caption.snapshotLore`. |

## 8. The work queue (`ctx.queue`, `engine/queue_engine.js`)

**v0.2 (2026-12-17/18) — this section is the v0.1 contract; the queue changed since.** ≤ 16 jobs; per player up to 3
captures and 1 development (`perKind`); several capture jobs of different players may wait, ONE job is active at a
time; captures before developments (a free slot goes to the oldest waiting capture; a running development is set aside
at a tick boundary for a waiting capture and resumed when none waits; no development starts or continues while a
capture enqueued before it is unreleased; 240 ticks aside earn a development a 60-tick turn, only before later
captures — 120 and 20 in v0.2); capture and, since v0.3, develop slices 20 ms with the pacer 20 → 10 → 5 (5 at captureLoad
light); the watchdog: 400 ticks without work or 2400 per frame of holding the slot (`units`: the frames of a development).
v0.3: a step may answer `{ rays, work }` (work = what a step without rays weighs), and `ctx.queue.spent(jobId)` is the
job's script time so far. The viewers' pictures do not go through the queue: one lane for all players in `engine/viewer_flow.js`. `jobs()` lists the active job, then parked, then waiting
in enqueue order (a set-aside development among the waiting with `asideTick`); `status().aside` names it. Code and
tests: `core/queue.js`, `engine/queue_engine.js`, `tests/unit/queue.test.mjs`, `engine_queue.test.mjs`; the rules in
CLAUDE.md (Architecture).

B's capture jobs and C's develop jobs share ONE queue: FIFO, ≤ 8 jobs, one per player, **one active job world-wide**,
one `runInterval` slice per tick that exists only while jobs exist, a time budget by the captureLoad setting (v0.1: 5 ms /
2.5 ms, gone since v0.3; today's above), the 400-tick watchdog, the 10-tick shutter relock after a release.

```js
const r = ctx.queue.enqueue({ playerId, kind: "capture" | "develop", reserve: 1 /* capture only */, data: { roll, … },
    handlers: {
        start(job) {},            // once, when active, before the first step: O(1) set-up from job.data (see below)
        wait(job) { return false },// optional: true = skip this tick (pace a retry)
        step(job) { return rays }, // ONE SMALL unit; returns the rays it cast (see below)
        done(job) { return bool }, // no work left
        finish(job) {},           // the commit, same tick as the last step; return false = PARK the job, retry later
        progress(job) { return raw | null }, // the actionbar progress line ('Exposing… 40%')
        released(job, reason, err) {},       // EXACTLY once, deferred: "done" | "error" | "watchdog" | "cancel" | "left"
    } });
// r = { ok: true, job } | { ok: false, reason: "player" | "relock" | "full" }  → 'Camera busy, try again'
ctx.queue.isBusy(playerId); ctx.queue.jobOf(playerId); ctx.queue.cancel(jobId); ctx.queue.releasePlayer(playerId);
ctx.queue.reserved(job => job.data.byId === id);  // stored + reserved + 1 ≤ cap at the shutter
ctx.queue.queuedRolls();                           // the prune never touches a roll with a queued job (data.roll)
ctx.queue.status();                                // /filmcam:status: size, waiting, parked, active job + age, per-kind ms / rays
```
A throw in start/step/done/finish releases the job with "error" (logged). release is the only way out. The leaving
player's job is released by the queue itself (`before.playerLeave`, deferred). Results live in `job.data`.

**The budget is only as good as the handlers** (spec §6 Slice, §8 "inside the same per-tick RAY_MS slice"):
- `start(job)` runs outside the slice: keep it O(1) — set-up from `job.data` only. B: **every snapshot read happens in
  the shutter tick** (spec §6 step 2, §4: the pose of the shutter tick) — `capture.shutter` reads the pose, vfov,
  entities, time, weather, biome and `uw` into `job.data` before it enqueues; `start()` only calls core `createCapture`
  on those stored values (a capture queued behind a develop job may start seconds later). C: build the plan in
  `start()`, but read and decode the frame records lazily, one frame at a time, inside `step()` (reading + decoding one
  record is one step of its own). A `start()` that
  alone uses the tick's budget gets no slice in that tick; its time is in the job's stats either way.
- `step(job)` is one small unit: B a pixel with its hops (returns its rays; the clock is read every 16 rays, at least 32
  per tick); **C one development row of one frame** (`core/develop.js developRows`, about 0.2–0.4 ms) **or the P1 encode
  of a frame just finished, returning 0** — never a whole frame (10–20 ms). Develop jobs are sliced by time alone (the
  queue reads the clock after every develop step, with a floor of one step: `SLICE_BY_KIND`), so 0 is right; a ray
  count there would only lengthen the steps between clock reads.
- `finish(job)` is the commit, run in the tick of the last step: bounded writes only, everything computed before (C's
  P1 pictures are encoded in `step`). **Return `false` only when the commit must wait** (B: the camera is on the
  inventory cursor, spec §6, retried every 10 ticks for 200): the job is **parked** — it keeps its reservation, its
  player's lock (`isBusy`, `jobOf`) and its roll in `queuedRolls()`, but frees the active slot, so the other players'
  captures and developments go on meanwhile (no 10-s stall of the PS5 player's shot while the iPad player's camera sits on
  the cursor). The queue calls `wait()` then `finish()` again on the following ticks; the watchdog (400 ticks from the
  job's activation) covers parked jobs too.

## 9. Tests: E2E per area, seams, fixtures, slots

- **Your file** `tests/e2e/scripts/e2e_<area>.js` (A `viewfinder`, B `capture`, C `viewer` + `darkroom`, D `frames`,
  E `book`): `import { test, check, … } from "./e2e_harness.js"` and fixtures from `./e2e_fixtures.js`. Every test name
  starts with `<area>: ` (the filter key). Tag tests that need no cheats `{ nocheats: true }` (they also run in
  `--nocheats`). **Build and stand only in your zone** `ZONES.<area>` (32×32, inside the two ticking areas x 0..95,
  z 0..63) and remove what you place. After every test the harness removes the sims, clears injections, resets the
  settings, deletes fixture rolls, waits for an empty queue, deletes every film-store / Photo Frame record the test
  created and left behind (an `info` line names them: clean up yourself, this is the safety net), and **fails the test
  if `ctx.health.errorCount` grew** (any `ctx.error`, D's `onBreak` included). Every run (`filmcam_test:run`) starts from
  an empty world store: rolls, frames and frame records of earlier runs are deleted and the settings reset, so a crashed
  run can't fill FILM_STORE_MAX / FRAME_MAX for the next one (the persistence phases keep theirs).
- **Harness helpers**: `test`, `check(name, cond, detail)`, `info`, `waitFor(fn, ticks)`, `sleep`, `cmd`, `dim`, `Y`,
  `spawnSim(name, x, z, yaw, mode)`, `makeOperator`, `runAs`, the scripted player (`scriptedStart/End`, `drive(start,
  answers)`, `press(key)`, `pressAt(i)`, `submit(values)`, `confirmYes/No`, `close`, `busy`, `hasKey`, `findKey`,
  `proveChat`, `chatWith`), **observation** of a sim's actionbar / titles / sounds (`captureStart`, `proveCapture(sim)`,
  `captured(from, name, kind)`, `actionbarWith(from, name, key)`, `captureEnd` — check `CAPTURE.ok` like `CHAT.ok`),
  `spy(area, name, {through, returns})` for ENGINE functions (restore in `finally`), `persist(name, {a, b})` for the
  restart phases, `readOnlyProbe`, `engineErrorCount()` / `engineErrorsSince(count)` (errors during an action of
  yours), `worldStoreKeys()`, `M` (= `main.js __internals`: `ctx`, `ENGINE`, `inject`, `planStatus`, `isAdmin`).
- **Viewer pictures in the log**: every `FILMCAM_E2E` line goes through `e2e_picture.js digestPictures` — a run of
  picture rows (U+F500–U+F6FF) becomes one line `[picture fine 80x60 #hash]` / `[picture simple 36x14 #hash]`, so a fine
  form logs ~200 bytes instead of ~15 KB; the in-memory `forms` records keep the real body for your checks
  (`core/glyphs.js parsePicture`). render_forms renders the placeholders and fails a run on: picture glyphs outside a
  body or on a text line, a fine picture whose title doesn't start with `§f§c§p`, text next to a fine picture (the
  marker draws the whole body at scale 0.24), the marker on a page without a fine picture, rows wider than the body.
- **Input seams** (simulated players have no real input): `input.sneak(sim)` / `input.jump(sim)` (dispatch
  `input.button` exactly like a real Pressed), `input.stick(sim, {x, y})` (what `ctx.input.movement` returns; x+ =
  left, y+ = forward, the touch signs; `undefined` releases), `input.mode(sim, "Touch" | "KeyboardAndMouse" |
  "Gamepad")`, `input.sneaking(sim, true)`. Real item presses come from the sims themselves: `sim.useItemInSlot(slot)`
  (itemUse) and `sim.useItemInSlotOnBlock(slot, pos, face, faceLocation)` (the block before-event, isFirstEvent true);
  empty-hand taps fire nothing for sims (S8).
- **Fixtures** (no dependency on B): `camera(sim, {slot, id, mode, zoom, film, fresh})`, `loadedCamera(sim, {shot})`,
  `filmRolls(sim, n, slot)`, `exposedFilm(sim, {frames, modes, zooms, slot})` (frames written to `ctx.store` through
  core `commitStoreFrame`), `snapshot(sim, {process, slot, name})` (the real development of a synthetic scene),
  `give(sim, typeId, n, slot)`, `fillInventory(sim)`, `sceneWords(variant)`, `header(o)`, `cleanupFixtures()`.
- **Slots** (fixed, one per agent): **A = 3, B = 4, C = 5, D = 6, E = 7**; 2 = the integrator / foundation fixes;
  1 = the main session; no slot = the classic `filmcam-bds` (the spikes workflow). Never use another agent's slot.
- **Running in your slot** (one run at a time per slot; never another slot's container):
  ```bash
  L=/tmp/bedrock-locks/filmcam-e2e-s<n>; mkdir -p /tmp/bedrock-locks && mkdir "$L" && echo "<agent> $(date -u +%FT%TZ) <task>" > "$L/owner"
  E2E_SLOT=<n> tests/e2e/run.sh                  # full suite + restart persistence (BDS 1.26.66.1, the iPad's build)
  E2E_SLOT=<n> tests/e2e/run.sh --nocheats       # the { nocheats: true } tests on a cheats-off server
  E2E_SLOT=<n> E2E_FILTER="capture:,core:" tests/e2e/run.sh   # only matching tests (+ the persistence phases)
  E2E_SLOT=<n> tests/e2e/run.sh --keep && E2E_SLOT=<n> tests/e2e/run-filter.sh "capture:"   # hot reload (no new files, no command changes)
  rm -rf "$L"
  ```
  - **The lock is held** (`mkdir` fails): read its `owner`. Never delete a lock you did not create; wait (retry every
    2 min). A lock older than 2 h whose holder runs nothing (no `filmcam-bds-s<n>` in `docker ps`, no `run.sh` in
    `ps`) is stale (docs/agents/PROTOCOL.md): note it in your report, then remove it. Still blocked after 30 min:
    report it and hand over without that run.
  - **At most 3 full runs at once on this Mac** (Docker has ~7.7 GiB; one BDS takes ~0.9 GiB, plus the spikes,
    `prankchest-play` and `vcams-bds`; a crowded VM also makes B's "TPS ≥ 19 during a capture" check flaky): before
    you start, `docker ps --format '{{.Names}}' | grep -c '^filmcam-bds-s'` must be below 3 — else wait (retry every
    2 min). Stop your container as soon as you stop testing (run.sh does unless `--keep`).
  - `--nocheats` runs only the `{ nocheats: true }` tests, a filter narrows them further (an untagged test never runs on
    a cheats-off server).

  Slot n → container `filmcam-bds-s<n>`, data `tests/e2e/.data-1.26.66.1-s<n>` (an APFS clone), build `.build-s<n>`, bot
  port 19170+n. Logs per mode, so one run never overwrites another's evidence: `.build-s<n>/e2e-<version>.log` (full),
  `…-nocheats.log`, `…-bots.log`, `…-smoke.log`, with `-filter` appended for an `E2E_FILTER` run; the form pages go to
  `.build-s<n>/forms-<lang><same suffix>.md`. The run fails on any failed check, a content-log error while loading, an
  unparsable line, or a form with a missing key / coloured button / non-pixel glyph / misplaced picture (render_forms).
- **What the foundation's E2E showed on BDS 1.26.66.1** (2026-12-13, simulated players): `inputInfo.lastInputModeUsed`
  reads **"KeyboardAndMouse"** (raised block taps are shutter presses on every input since the integration — inject
  `"Touch"` to test a touch tap) and `getMovementVector()` reads {0, 0}; a script's `sim.selectedSlotIndex = n` **fires**
  `playerHotbarSelectedSlotChange` (the slot exit and the selection hint are testable); `isPermissionCategoryEnabled`
  throws inside a before-event (the scripted player's restricted-mode probe works); the actionbar / title / sound
  capture works; `useItemInSlotOnBlock` delivers the block before-event (our table with the camera and with a dye).
- **Unit tests** of your engine code in `tests/unit/engine_<area>*.test.mjs` (node:test; your engine module can be
  loaded by node only if it imports no `@minecraft/server` at runtime — keep the logic in functions that take ctx and
  fakes, like `queue_engine.js` / `press_engine.js` and their tests).

## 10. Presses (`engine/press_engine.js`)

The press engine subscribes `after.itemUse`, `before.playerInteractWithBlock`, `before.playerInteractWithEntity`
(spec §2 names `afterEvents.itemUse`; it can't be cancelled and needn't be) and routes every press:
- A held filmcam item → `core/press.js route()` in the event: the debounce, the cancel (set in the before-event), the
  action, the hint — reading the viewfinder from `session.vf` (§6) and the input mode from `ctx.input.mode`.
- Our **Darkroom Table / Photo Frame tapped with anything else or an empty hand** (F28: real clients fire the
  before-event either way; spec §8 opens the table, spec §10 answers frame taps with any item) → cancel + `table` / `frame` with
  `kind: null`, its own debounce. Sneaking with an item in hand passes to vanilla (place against it, as on a chest).
- A counted press is dispatched with `ctx.run` (end of the same tick, normal mode): first, for a camera press,
  `ENGINE.film.rewindRetry(player)` **in its own try/catch** (a throw is a `ctx.error` "press rewindRetry" and the press
  goes on: B's bug never costs A its raise or shutter, C its table, D its frame); then the routed ENGINE function with
  the `PressInfo`.
- Hints: the vanilla-frame refusal (`vframe.refused`, random.click 0.6) and the one-time snapshot hint
  (`vframe.snapshot`). Selection hints (spec §3, `item.*`): once per kind per 1,200 ticks per player, posted **soft**
  (§5): A's status line at a raise, or a job's progress line, replaces them at once.

| Action | ENGINE call | When |
|---|---|---|
| `raise` | `viewfinder.raise` | camera idle: in the air, or on a plain block (cancelled first) |
| `menu` | `viewfinder.menu` | camera idle + sneaking (not within 20 ticks of a Sneak lower) |
| `shutter` | `viewfinder.shutter` | camera raised: itemUse, and a block / entity tap on every input (always cancelled; integration 2026-12-13 — on Touch it was dropped, which made close-range shots impossible on the iPad) |
| `negatives` | `viewer.openNegatives` | exposed film in the air or on a plain block |
| `viewer` | `viewer.openSnapshot` | snapshot in the air or on a plain block |
| `book` | `book.open` | handbook in the air or on a plain block |
| `table` | `darkroom.open` | any press on our Darkroom Table (camera not raised) |
| `frame` | `frames.tap` | any press on our Photo Frame (camera not raised) |

Vanilla-interactive blocks (INTERACTIVE_V1, containers) are never cancelled; entity taps while idle are never presses.

## 11. The areas: scope, interfaces, beta notes

**A — viewfinder** (`viewfinder_engine.js`; spec §2, §3, §4 up to 2×, §5; P3). Raise/lower through the write-ahead
marker (`core/marker.js`), every exit and `restoreIfStale` (spawn +2/+40, worldLoad scan, the 20-tick watchdog), locks /
HUD / first person / FOV / title codes (`core/ui_codes.js`), the standing sampler (rings of every online player every 2
ticks), joystick zoom and mode through `ctx.input.movement` + `core/inputmap.js`, the NV policy (`core/nv_policy.js`),
thermal particles (`core/thermal.js`, `ctx.visibleEntities`), the status line and hints (`ctx.actionbar.status`), the
camera menu form (spec §3: [Eject film] → `ENGINE.film.eject`, [Mode: …], [Zoom: …], [Picture: …] → `ENGINE.viewer.*Tier`,
[Help] → `ENGINE.book.openChapter(p, "camera")`), the first-raise chat line (`ctx.prefs` "seen"), sounds,
`/filmcam:fix` and `/filmcam:release` (via E). The shutter effect → `ENGINE.capture.shutter(player, shot)`; at every
lower → `ENGINE.film.rewindRetry`; the reducer's `cameraInit` / `cameraWrite` → `ctx.items.updateCam`. The selection
hint of a just-selected camera is a soft message: your first `ctx.actionbar.status` at the raise replaces it (the
`camera()` fixture selects its slot and so fires that hint before your raise tests). Beta notes: the
PS5 controller's stick under the Movement lock is unverified (R5) — keep the menu's [Mode: …] and consider enabling
[Zoom: …] (the R5 fallback for the next raise) for the beta; the iPad's Aim / Shoot button while raised is unverified
(R1) — the owner approved "Sneak = picture and lower" only if R1 fails (build constant, default off; report it).

**B — capture and film** (`capture_engine.js`, `film_engine.js`; spec §6, §7; P4). The shutter (`capture.shutter`), the
Dimension adapter for `core/capture_plan.js` (rays, light where `isChunkLoaded`, `reach`, entities from
`ctx.visibleEntities(dim, origin, 96, 64, {self})` — all read in the shutter tick into `job.data`; the job's `start()`
only runs `createCapture` on them, §8), the capture job on
`ctx.queue` (reserve 1, `data.roll`, `finish` = the compare-and-set commit into `ctx.store` with the cursor retry via
`finish → false` + `wait`: the queue parks the job meanwhile, §8), film loading, rewind, eject (`film.eject`,
`film.rewindRetry` — keep it cheap and non-throwing: it runs before every counted camera press), lore via `ctx.items`,
the roll sweep / sightings, the automatic prune, the store-full hints, `film.prune` for E, `filmcam:wx`. After a commit
or a film change: `ENGINE.viewfinder.refreshStatus(player)`.

**C — viewer and darkroom** (`viewer_engine.js`, `darkroom_engine.js`; spec §7 negatives, §8, §9; P5). Negatives from
`ctx.store` (blank frames), the snapshot viewer tiers with the render cache, [Picture: …] (`ctx.prefs` "tier";
`viewer.tierOf/cycleTier`), Details with `ctx.settings.get().captionCoords`, the frame viewer (`viewer.openFrame`;
[Take the snapshot] → `ENGINE.frames.take`), the darkroom forms ([Change process or frames] with `forms.modalForm`, §5),
the develop job on `ctx.queue` (one row or one P1 encode per `step`, returning 0; records decoded lazily in `step`;
`finish` only commits, §8), the commit into snapshot items (`ctx.items.newSnapshot`, `give`, `replaceSlot`,
`writeFilm`, store deletes). Your viewers' picture bodies reach the log as placeholders and render_forms checks the
fine-marker rules (§9): a fine page is the `§f§c§p` title + the picture and nothing else in its body. Beta note: the
fine tier depends on unverified JSON UI (R3); the safe default for the beta is `simple` with [Picture: Fine] one tap
away.

**D — photo frames** (`frame_engine.js`; spec §10; P5). `frames.tap` / `onBreak` / `take` / `adminTake` over core
`commitFrame` with a FrameEnv on `ctx` (`ctx.items.give`, `clearSlot`, `newSnapshot`; `spawnItem` only for decisions
19/22), the break guard (`before.playerBreakBlock`), the support check (`after.playerBreakBlock`,
`after.blockExplode`), the poll (8 records / 40 ticks, `ctx.every`), caps, `ctx.frames`. A throw in your `onBreak`
reaches `ctx.error` through engine/blocks.js (recorded: it fails the E2E test that caused it).

**E — handbook, settings, commands** (`book.js`, `settings_engine.js`, `commands.js`; spec §11; P5). `book.open` /
`openChapter` with `core/guide_content.js` (GuideRules from the code's own tables), the settings page and `/filmcam:set`
writing through `ctx.settings.save` (isAdmin re-checked), the first operator's automatic book (`after.playerSpawn`,
world flag `filmcam:book_given`, `ctx.seams.autoBook`), and every command: status (`ctx.queue.status()`,
`ENGINE.viewfinder.status()`, core `storeStatus(ctx.store)`, `frameStatus(ctx.frames)`, `ctx.kv.totalBytes()`,
`settingsText`), release / fix (→ A; fix is an **Any** command, 20-tick rate limit), inspect, set, book, frames
(→ `ENGINE.frames.adminTake`), prune (→ `ENGINE.film.prune`), debug (`ctx.debug`). Keep the signature
`registerCommands(registry, ctx)` (main.js calls it). The existing command tests moved to `e2e_book.js` (E updates them
for `/filmcam:fix` = Any and the full status page).

## 12. Merging (the integrator)

Merge order A → B → C → D → E onto the foundation commit, `--no-ff`. Expected: no conflicts in engine files (disjoint),
the three lang files union-merged (check: lang + keys tests, the same key order in en_US and en_GB), E2E files
disjoint. After each merge: unit tests, typecheck, both `--check` generators, the E2E suite in one slot. Then: the
cross-area paths (shutter → capture → commit → status; menu → eject; darkroom → negatives / handbook; frame → viewer →
take), the version bump for the beta, the build, and the retail / device checks (R1, R3, R5, R8).
