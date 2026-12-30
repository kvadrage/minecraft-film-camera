# Film Camera — Claude Context

## What this project is
Film Camera — a Minecraft Bedrock Edition add-on with a hand-held analog photo camera. Standing still, the player
looks through a viewfinder (zoom, live modes: normal / night vision / thermal), shoots onto a limited film roll crafted
from paper, views the exposed film as negatives, develops it at a darkroom table for dyes (B/W, colour, night
enhancement, IR) and gets snapshot items — pixel pictures of what was in the frame, computed by the script from
raycasts and block map colours (Bedrock gives add-ons no screenshots). Snapshots can be viewed, given away and hung on
walls in frames. Without film the camera works as binoculars / night-vision device / thermal viewer.
Problem statement, stage-0 questions and the owner's decisions: `docs/DESIGN.md` (Russian).

Owner decisions:
- 2026-12-12: name **Film Camera**, namespace `filmcam`, items «Фотоаппарат» (Film Camera), «Фотоплёнка» (Film Roll),
  «Снимок» (Snapshot), «Проявочный стол» (Darkroom Table); repo `kvadrage/minecraft-film-camera` (created PUBLIC on
  2026-12-13 with the owner's yes; during a beta its default branch is the beta's — `feat/v0.1` for 0.1.2, `feat/v0.2`
  since 2026-12-18 for 0.2.1 — and `main` holds only the scaffold until a beta passes, then merge `--no-ff --signoff`
  and switch the default back to `main`). «Камера», «Фото», «Портфолио» are vanilla (Education Edition) — never use.
- 2026-12-12: the film remembers everything the camera saw; the process is chosen at the darkroom table (B/W — black
  dye, colour — coloured dyes, night enhancement, IR — special developers), defaulting to the mode used when shooting.
- 2026-12-12: binoculars, night vision and thermal view are functions of the camera itself (work without film;
  standing only).
- 2026-12-12: exposed undeveloped film shows its frames as negatives; developing turns them into snapshot items.
- 2026-12-12: developed snapshots can be put into frames and hung on walls like pictures ("like maps") — technique
  decided after stage 0 (no API draws into a map).
- 2026-12-12 (after stage 0, DESIGN.md decisions 1–6, all recommendations accepted): **minimum game 1.26.30** (the
  owner updates the Windows game from 1.26.13) → manifest `@minecraft/server` 2.8.0 (TextPrimitive; setFov, light
  levels, getAABB included), `min_engine_version` 1.26.30 — not applied yet: the 2.8.0 typings (npm) and a BDS
  1.26.30.x for the minimum-version smoke are downloads that need the owner's yes; E2E moves to BDS 1.26.66.1 /
  1.26.70.3, bots stay on 1.26.66.1. Zoom: 1×/1.5×/2× by FOV + 4×/8× telephoto (only if it feels smooth, else ≤ 2×).
  Wall frames in v0.1: our own photo-frame block with a process-styled generic picture, tap opens the snapshot; real
  wall pixels = a TextPrimitive probe. Film roll = 12 frames.
- 2026-12-12 (v0.1-SPEC §17, all recommendations accepted): crafted Night Developer «Ночной проявитель» (glass bottle +
  glow ink sac + golden carrot → 3) and Infrared Developer «ИК-проявитель» (glass bottle + blaze powder + redstone → 3);
  B/W = black dye or ink sac, colour = red + yellow + blue dye (lapis counts), one portion per 4 frames, free in
  creative; anyone may take a snapshot from a Photo Frame «Фоторамка» (Adventure: view only); developed frames move
  into snapshots, an empty Exposed Film «Отснятая плёнка» disappears; four snapshot ids (one per process, all named
  Snapshot «Снимок»); recipes: camera IRI/IGI, film 3 paper + iron nugget, darkroom table RB/##/## (red stained glass
  pane, glass bottle, planks), photo frame 8 sticks around paper.
- 2026-12-12 (after the spec critique): Jump while raised only lowers the camera (menu = Sneak + Aim); items carrying
  photo data are never dropped on the ground — with a full inventory the data stays where it is (camera keeps the full
  roll, film keeps frames, frame keeps the snapshot) and the player is asked to make room; exact coordinates in
  snapshot captions = a world setting in an add-on **settings book** (Prank Chest pattern, operators change world
  settings), **off by default** (dimension + biome only); exposed film and cameras holding frames are refused by
  vanilla item frames (hint), snapshots are allowed.
- 2026-12-12 (spec §17 proposals, all approved): settings book = Camera Handbook «Справочник фотографа»
  (`filmcam:handbook`, shapeless book + glass pane, the first operator gets one); if R1 shows the touch Aim button hides
  while raised, Sneak takes the picture and lowers, Jump lowers; a Photo Frame removed with no player involved drops its
  snapshot (the only exception to "never on the ground"); caps: 32 photo frames per player, 128 per world.
- 2026-12-12 (after stage-1 spikes; replaces "data on items"): the camera and the exposed film keep their raw frames in
  WORLD dynamic properties keyed by the roll id (items carry only ids, counters and small headers); a developed snapshot
  carries only its developed picture (80×60 palette indices, compressed, ~2–6 KB) on the item; a photo frame keeps its
  snapshot in its world record (visible to everyone); anyone holding an exposed film can view and develop it. A photo
  frame whose support is gone pops like a vanilla item frame (frame + snapshot drop).
- 2026-12-12 (world store, decisions 23–25): FILM_STORE_MAX 192 undeveloped frames per world, FILM_SHARE_MAX 96 per
  photographer (at the cap the shutter refuses with a hint); orphaned rolls are pruned automatically only at the cap
  (unseen ≥ 4 h of world time, not in any online inventory, never an offline player's), `/filmcam:prune` for operators;
  copies share a roll's frames — developing one blanks the others, the darkroom offers [Discard the film] for an
  all-blank film.
- 2026-12-13 (beta): the owner approved publishing — the repo went public and the pre-release **v0.1.2-beta**
  (https://github.com/kvadrage/minecraft-film-camera/releases/tag/v0.1.2-beta) carries the very file every gate tested
  (dist/FilmCamera-v0.1.2.mcaddon, sha1 e698e95cdd153339a9d5796441149f8a436eccc3; tag v0.1.2-beta = 7a74391); the
  release link went by email to the beta tester's address (kept in project memory, never in the repo).
- 2026-12-13 (v0.2 wishes from the beta, the owner): (1) snapshots and the frames viewed from a film far better —
  "like a screenshot" (impossible literally: no API reads the screen; the picture stays a raycast reconstruction) →
  true colour without grain and more pixels; the RESOLUTION is chosen after sample images (pending); (2) raise while
  flying in creative; (3) an instant shutter — no "Exposing…" wait, the frame is finished in the background; (4) a
  realistic shutter sound; (5) view the frames of a film still in the camera, and develop a not fully shot film at the
  darkroom table — the film STAYS in the camera and shooting goes on (owner's choice); (6) a useful thermal view:
  living mobs and players visible at a distance and through obstacles within a reasonable range. Undeveloped frames
  stay NEGATIVES (inverted colours) in the new quality (owner's choice); the darkroom still makes the positives.
- 2026-12-17: the owner asked for a research brief for an outside agent (ChatGPT, agent mode): find a way for the
  camera to take photos identical to real screenshots, or prove there is none. The prompt (Russian, self-contained, no
  personal data) is `docs/research/chatgpt-screenshot-research-prompt-ru.md`; its leads in priority order: the hidden
  Education photo pipeline, the game's own screenshot button / gallery, screenshots re-imported as a resource pack,
  client-side JSON UI renderers, a live replay of the shot's viewpoint (level B), a frozen structure copy, new APIs.
  When the owner brings the report back, run its proof-of-concept cards on the stand before changing the v0.2 plan.
  The owner runs it in Codex (2026-12-17): `docs/research/codex-screenshot-research-prompt-ru.md` is the same brief
  with a §0 for Codex (research only — no branches, commits or PRs, nothing run against the stand; internet needed;
  the public repo is v0.1.2) and the v0.2 numbers and look as of the fix round. Codex's answer (2026-12-17) is a plan
  of experiments, "Stage R" (R1 the Education camera items and photo pipeline, R2 the game's screenshot button from our
  UI, R3 screenshots re-imported as a resource pack, R4 JSON UI renderers and vanilla textures by reference, R5 a live
  replay of the shot's viewpoint, R6 structure dioramas, R7 new APIs — Codex ran nothing); it is run on the stand in the
  research worktrees (branches `spikes/research-bds`, `spikes/research-client`; files under
  `spikes/screenshot-research/`), never in production code.
- 2026-12-17 (after the colour calibration's side-by-sides): the owner: the pictures are closer to the game ("Да, стало
  похоже"); **the trees must read green on every face** (built in fix/v0.2-leaves: the tint's own entry and LEAF_FACES;
  LEAF_TEXTURE is gone); and **the photos must be
  identical to the screen ("один в один")** — a reconstruction can't be: only a frame the game itself renders reaches
  that, so Stage R decides whether the game lets an add-on keep a real client frame (level A), and what comes closest
  if not (a live replay of the viewpoint, the game's own screenshot brought back, textures by reference).
- 2026-12-18 (after 0.2.1's colour round): (1) **one beta, 0.2.1, with all the colours**, published when the round
  passes — the GitHub pre-release `v0.2.1-beta` with the very file the gates tested; `feat/v0.2` is pushed and made the
  repository's default branch during the beta (`main` again after it); the release link goes by email to the beta
  tester (the address lives in project memory, never in the repo). (2) **The live replay «Посмотреть с этой точки»**
  (Stage R R5, F89: the game renders the world from the shot's stored pose) **waits for 0.3**.
- 2026-12-18 (the beta is out; 2026-12-19T07:09Z): with those approvals `feat/v0.2` was pushed and made the default
  branch, and the pre-release **v0.2.1-beta**
  (https://github.com/kvadrage/minecraft-film-camera/releases/tag/v0.2.1-beta) carries the very file every gate tested
  (FilmCamera-v0.2.1.mcaddon, 630,300 B, sha1 e52554013146ad00988c0cf9ccf8df4d991e0c64 — GitHub's sha256 of the asset
  equals the file's; tag v0.2.1-beta = 18b0ce3); the release link went by email to the beta tester's address.
- 2026-12-19: the owner brought Codex's second brief, **Stage R2** — thirteen experiments R01–R13 (the Education photo
  pipeline through the item registry, recipes and loot, a legacy camera component of our own, the world's Education
  option, the native photo storage, the tripod camera; the game's own screenshot and a button of ours for it; JSON UI
  renderers and image sources; a real picture brought back through a resource pack; the live replay; a frozen copy;
  improving the add-on's own picture) with Mojang's network protocol documentation as its new source. The brief is a
  local file of the owner's checkout, `docs/research/claude-code-real-photo-stage-r2-ru.md` (Russian; not committed —
  the owner's document). Its terms: experiments on the stand only, production code untouched, nothing published or
  pushed; the goal — a real client picture obtained, kept and handed between the iPad and the PS5 inside the ordinary
  game. Run on 2026-12-19 … 21 in the research worktrees (branches `spikes/real-photo-r2`, `spikes/research-client`,
  `spikes/research-bds`, `spikes/research-far` — local only, never pushed).
- 2026-12-21 (Stage R2's report): on the stand the answer is **no** — no path an add-on can follow was found to keep a
  real client photograph (F140: 'not found', not 'impossible'; nothing ran on the iPad or the PS5); the owner: **the
  stage's verified facts go into this file** ("Да, записывай": F140–F157 below). The research branches stay local;
  `feat/v0.2` with these facts was pushed the same day on the owner's word ("Да, отправляй") — the brief's 'nothing
  published or pushed' was the owner's to lift, and is lifted for this file only. What the stage recommends waits for
  the owner's decision: to keep the add-on's own picture as THE photograph and, for 0.3, far chunks for that picture
  behind a world setting that starts OFF (F153, F154); the live replay was decided for 0.3 on 2026-12-18 — the stage
  measured its eye height (F152). Four tests only the owner's iPad and PS5 can run also wait (the devices' own
  screenshots, the Education camera with the iPad as the host, a picture pack from the iPad to the PS5; their Russian
  steps and two probe files went to the owner with the report), and the stage's report for Codex, with the request for
  the next step, went to the owner the same day (`CODEX-REPORT-ru.md` beside the stage's records on
  `spikes/real-photo-r2`).
- 2026-12-21 (night; the stand experiment "far chunks with a game client" — the item the Stage R2 report listed as
  not run): the owner allowed ONE change of the shared emulator's game for it — the render distance raised from 7 to
  12 chunks for one pass and put back to 7 when the pass ends; nothing else of its settings is touched — and gave the
  emulator to the Realm checks of Prank Chest and V-Cams first.
- 2026-12-22: Codex answered the Stage R2 report (`docs/research/codex-stage-r2-answer-ru.md`, and our brief of it
  after a claim-by-claim check against the sources, `docs/research/codex-stage-r2-answer-brief-ru.md` — local files
  of the owner's checkout, not committed). It agrees with 'no way found', proposes a short Stage R3 and an order of
  work for 0.3 that puts the live replay first. The owner: **0.3 starts with far chunks** ("Б": our own order — far
  chunks, then the live replay, pictures on the wall, colours). The owner also allowed ("Да"), for Stage R3's side
  experiments on the shared emulator: ONE session with the game's file storage location on External (the documented
  way to a copy of a world the game hosts), put back to Application at its end; up to four new pictures in the
  game's screenshot gallery; one more version of the probe add-on; a gallery picture as the image of one new test
  world. Still open with the owner: who may replay a given-away snapshot (every snapshot since 0.1.2 holds its exact
  pose whatever the caption setting says), and the other questions of the brief. The account's weekly usage limit
  stood at 87 % that night, so Stage R3's side experiments wait; the far-chunks measurements go first.
- 2026-12-22 (after the day's stand measurements: far chunks with a game client at render distance 7 and 12, F158–F162;
  step 0 of the far-land design — waking far land removes the animals no player has handled, F171 —; land in memory can
  be read without waking it, F179, F180): the owner allowed ("Разрешаю") (a) the new facts into this file (F158–F183
  below; F163–F170 of them are read from sources, not run) as a LOCAL commit, not pushed, and (b) one more version of
  the research probe add-on imported into the shared emulator's game — ONE common version, for the read-asleep check in
  a world the game itself hosts and for Stage R3's side experiments (the same 'one more version' as in the entry above,
  not a second one); nothing is deleted there. No way to get far land is chosen yet. Still open with the owner: the six
  questions of the 0.3 far-land draft (`docs/v0.3-DESIGN-owner-ru.md`, beside `docs/v0.3-DESIGN.md`, on the local branch
  `docs/v0.3-design`; the draft recommends reading far land asleep instead of ticking areas), the render distance of his
  iPad and PS5 and the simulation distance of his world, and the earlier open questions. That one version, FilmProbe R2
  0.1.2, was imported into the emulator's game once on 2026-12-22 for the hosted-world check (F194), so the allowance is
  used up and any further probe import needs a new yes of the owner. The facts measured later that day, F184–F197,
  were recorded on the same word (the lead's reading of the permission: the same kind of fact, the same file, a local
  commit, not pushed).
- 2026-12-24: **0.3 is started, with the new drawing of the photo and far land** (the owner: "Да", to "Делаем 0.3 с новой
  отрисовкой и дальним планом?", after ten comparison pictures of the prototype: game / photo now / new). The day before he had
  found the textures bad — sugar cane awful, water so-so, the trees' textures bad —, so these four (cane, water, trees, block
  patterns) are the acceptance points, judged by eye beside the game. The yes covers: the new drawing as shown (the prototype
  `spikes/photo-quality/` on the local branch `spikes/research-far`, its middle setting: 120×90 rays drawn as 240×180) and land to
  108 blocks, built on a branch of its own (`feat/v0.3`, from `feat/v0.2`). The beta 0.2.1 does not change; nothing is pushed
  or published without a new yes. The details of far land follow the draft's recommendations as the lead's choices, reversible
  (`docs/v0.3-DESIGN.md`: decision 7 D — land in memory is read asleep, no ticking areas; far tints as the near ones; no
  world setting; no marks; the haze's start unchanged; both cures, of the black cells and of the false ground). Still the
  owner's: how negatives look in the new drawing, stars and rain streaks, leaves fading deep in the haze, savanna oaks' green
  (all four decided on 2026-12-25, next entry), the other questions of the drafts.
- 2026-12-25: **the look of 0.3's photo, four questions** (asked with example pictures; the owner: "Делай как советуешь", every
  recommendation accepted): (1) undeveloped negatives a little coarser than the snapshot (160×120) and quicker; (2) far leaves fade
  into the haze as in the game — the exception to "green on every face" of 2026-12-17; (3) in a savanna the acacias are olive as
  in the game, the oaks green; (4) no stars and no rain streaks in the first 0.3 beta: sugar cane, water, trees and block
  patterns first. All four were built so already: no code changed. The answer covers these four only: no push, no publishing,
  no import into the emulator's game, no build for the iPad.
- 2026-12-25 (later, after the news of the lost-snapshot fault and "before the new build goes into the emulator's game I will ask
  you separately"): **"Делай все без подтверждения"**. The lead's reading: the work on the stand goes on without asking, the import
  of 0.3 builds into the shared emulator's game (under its lock) and the build of the file included. Still asked first, each
  time: a push, anything public, a message to another person, a deletion, a change of the emulator game's settings or account.
- 2026-12-28: **"Продолжай"**, to the lead's plan for 0.3.3 (the mountain in rain first, then far trees, birch and the bed of near water; then a new
  walk in the real game and, if the look holds, the file for the iPad with a short instruction). Done on 2026-12-29: 0.3.3 through its gates and the real
  game (F207–F210), and the file, `docs/v0.3-IPAD-TEST-ru.md` and eight large pairs handed to the owner in the chat that day, with the weak points named
  (near water still flat, far trees borderline, a brick roof at an angle) and one question, not blocking: the savanna's oaks, green by his word of
  2026-12-25, look wrong beside the game's olive ones in a pair: keep or turn olive. Nothing pushed, nothing public. His iPad look (gate 7) freezes the
  snapshot formats and the table of colours.
- 2026-12-29 (evening): **"do full release on gh"** — the owner, after the hand-over above. 0.3.3 is published as the first full release: `feat/v0.3`
  merged into `main` (`--no-ff --signoff`) and pushed, the tag `v0.3.3` on that merge, `main` the default branch, the GitHub release (Latest) with the very
  file the gates tested, and its notes (`docs/v0.3.3-RN.md`). The lead's reading of the word: it covers the push of `feat/v0.3` with this file's stand
  facts F158–F210 (until then local commits) and the public text of the release; it does not cover a message to the beta tester, a store upload or the
  research branches, which stay local. No device had seen 0.3 that day and the release says so; the savanna oaks' question stayed open.
- 2026-12-13 (decision 26): the item icons and block textures of P2 are approved as drawn (`docs/p2/looks.png`, the
  judge's "readability-first" set); the in-game look is still checked in the retail walk (R1, P9).

## Owner and conventions (from Prank Chest — keep them)
- **Messages to the owner are in Russian** — every message, including short progress notes during long runs.
  Files in the repo are in English (Russian only where the file is Russian, e.g. `docs/BETA-TEST-ru.md`).
- **The owner decides product rules.** Record each decision with its date here or in the design doc
  (`docs/vX.Y-DESIGN.md`: options, a recommendation, the arguments against, the owner's decisions).
- **Keep this file in sync with every code change** (architecture, file map, verified facts, test commands) and commit
  it with the change — it is the cross-machine and cross-agent context.
- Git: a feature branch off `main` (`feat/…`, `fix/…`, `docs/…`); never commit to `main`; merge only after the
  in-game check passes (`git merge --no-ff --signoff`); **sign off every commit** (`git commit -s`); atomic commits.
- Releases: GitHub releases with `dist/FilmCamera-vX.Y.Z.mcaddon` attached; betas as pre-releases `vX.Y.Z-beta`
  (the owner's OK before publishing; editing public release text needs it too).
- README keeps the disclaimer "NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR
  MICROSOFT." and the public contact kvadrage@gmail.com. License: Apache-2.0.
- Accounts, sign-ins, purchases, 2FA, store logins: the owner's — prepare everything up to that step, then ask.
  Downloads from official sources only; ask before new large downloads (> ~1 GB) or system-level installs.
- Translations: check every name against the vanilla lang for collisions (Prank Chest: «сундук-ловушка» is the vanilla
  Trapped Chest — it caused a false "doesn't work" playtest). Russian UI names for instructions: «Наборы параметров»
  (behavior packs), «Наборы ресурсов», «Настройки мира», «Активировать» — but quote the client's own screen where it
  differs from the BDS lang (F94: «Дублировать мир», «Подождите!», the pack button «Включить»; the main menu's
  «Начать» is the lang's own menu.play — «Играть» is no main-menu button); a duplicate import says «Обнаружен дубликат
  набора» (= already installed, not a failure).
- Sharing a build: Gmail refuses `.mcaddon` attachments — send the GitHub release link. iOS import: Safari download →
  Files → Share → Minecraft (tapping the file only previews it).
- Other agents (Codex …): `AGENTS.md` + `docs/agents/PROTOCOL.md`.

## Current version
**v0.3.3 — the first full release** (GitHub release `v0.3.3`, marked Latest, 2026-12-29, on the owner's word "do full release on gh"; the tag stands on
the merge commit of `feat/v0.3` into `main`, and `main` is the repository's default branch again). **The build** is `FilmCamera-v0.3.3.mcaddon`, 911,632 B,
sha1 4452eeba1024e2e60bfd425d2044058d42acef66, `src/` of 8736fe3: THE file of the release, never rebuilt, and `src/` stays as it is under 0.3.3 (any fix is
0.3.4). Its gates: the battery of that tree (Testing, "The look of 0.3.3"), the real game on the emulator (F207–F210) and a read of everything the push
carried for paths, names and secrets (none); its notes are `docs/v0.3.3-RN.md`. **With it 0.3's formats are FROZEN**: the film text F1, the snapshot text
P3 and the table of added colours are read and drawn the same by every later version. **Not seen on any device**: no iPad, console or Windows game has run
0.3; the release says so. What 0.3 is: the v0.3 item below. The public build before it, and still on the owner's devices, is the beta 0.2.1:

**v0.2.1 — the public beta** (pre-release `v0.2.1-beta`, 2026-12-18; `feat/v0.2`, pushed and the repository's default
branch during the beta; `integrate/v0.2.1` is the same commits, the local branch the round was merged on). **The build**
is `FilmCamera-v0.2.1.mcaddon`, 630,300 B, sha1 e52554013146ad00988c0cf9ccf8df4d991e0c64, built from a9d82a8 (the bump,
`node tools/bump-version.mjs 0.2.1`; its 159 files byte-identical to `src/` there): THE file of the pre-release — never
rebuilt, and `src/` stays as it is under 0.2.1 (the file is imported on the test emulator, and a device keeps a pack by
uuid + version: any src change is a new version; the commits after a9d82a8 are docs and one test's title). Its gate
(`docs/v0.2.1-RN.md` "The 0.2.1 build"): the battery of that tree (Testing, below), the beta-flow rehearsal of the very
file on the retail emulator with a skeptic (F129–F139: the update passes as the checklist says, the pack descriptions
tell the versions apart, no src problem that needs a new version) and the pre-release review (19 confirmed — 1 high, 2
medium, 16 low —, 2 uncertain, 11 refuted; all docs but one, fixed in those commits; the one src finding, informational
log lines written with console.warn, waits for 0.3 in QUESTIONS.md). **Published on 2026-12-18** with the owner's
approvals (above): `feat/v0.2` fast-forwarded to the gate's head, pushed and made the default branch, the GitHub
pre-release `v0.2.1-beta` with that file (tag = 18b0ce3: the gate's head and two comment / spelling commits, `src/`
as built), the release link by email to the beta tester. **Now: the beta itself** on the owner's iPad + PS5
(`docs/BETA-TEST-ru.md`; its answers and the open questions of QUESTIONS.md decide 0.2.2 or 0.3 — any fixed build is
a NEW version). **Beside the beta, research only** (no `src/` change, nothing in any build): Stage R2, 2026-12-19 … 21
— whether an add-on can obtain, keep and hand over a real client photograph. No way was found on the stand (F140–F157:
'not found', not 'impossible' — the iPad and the PS5 were not seen); the stage recommends keeping the add-on's own
picture as THE photograph and, for 0.3, far chunks for that picture (F153, F154) — both wait for the owner's decision;
the live replay is already decided for 0.3 (2026-12-18), the stage measured its eye height (F152); four tests wait for
the owner's iPad and PS5 (the owner decisions of 2026-12-19 and 2026-12-21). On 2026-12-21/22 the far-land measurements
for 0.3 ran on the stand (F158–F162, F171–F197), and reading far land asleep was confirmed with the real game on the
stand's emulator as a guest and as a host (F189–F197; the owner's own tablet and console not seen); the draft design
waits for the owner's decisions on the local branch
`docs/v0.3-design`, and no `src/` file changed. **0.2.0 is the internal candidate**
(`dist/FilmCamera-v0.2.0.mcaddon`, sha1 cda6fad8…, src = 4d4a2b0's; the manifests said 0.2.0 from the bump d3663aa
until the 0.2.1 bump of 2026-12-18): the beta gate (2026-12-18, F90–F99) imported it on the test emulator, so it is
never handed out. 0.2.1 = the candidate + the gate's fixes + a colour round,
merged from five parallel branches on `integrate/v0.2.1`: the world switched by hand in the checklist, the release
notes and the README (F90–F92; `docs/v0.2-gate`); U+00A0 between every label's ':' and its value in all three langs,
the version in both pack descriptions ('Film Camera 0.2.1 — …': it tells a world's two «Film Camera» entries of one
name apart — each entry's drop-down shows its own description, seen in the build's rehearsal, F129 — so the checklist,
the README, the release notes and the store changelog use it as the first cue, «Обновить мир?» and the in-world check
as the second) and `tools/bump-version.mjs` (`fix/v0.2-polish`; beside it
`tests/e2e/run-locked.sh`, `fix/v0.2-e2e-locks`); a colour round — the retail game measured on the emulator beside the
add-on's pictures, then the sky re-fitted to its 310 poses (`fix/v0.2-sky`: Minecraft's own sky by time of day, the
view offset facing the sun, the sky plane, the sun's square and halo, the moon added to the sky, the haze from the
game's fog — clear 76 → 112 blocks, rain and thunder 26 → 80; F100–F109) and the materials (`fix/v0.2-materials`: at
develop time the blocks' east/west faces at 0.6 and 20 map colours in their textures, MAP_TEXTURE, for every frame
developed from now on; the capture rule `materials` for new frames — the blocks a shared map colour misses, grass-block
sides, flowers, sugar cane, leaves in the game's yellow-green and green at every light, water; F110–F119), the
azaleas' picks (F120); then the merged tree's review, a re-walk on the emulator's client and its skeptic, and their
fix round on `integrate/v0.2.1` (F122–F124: the game's light by the time of day and the weather, TINT_TEXTURE per
channel, the leaf picks green in the frame's light and under the haze of their depth, a low sun or moon over the haze
band, the land past the camera's reach continued into the fog); then that fix round's review, its re-walk on the
emulator's client (91 frames through the shutter) with a skeptic, and their fixes (F125–F128: one ground per frame for
the land past the reach, the sky past the land's far edge, a set sun's glow without its square, words the sky does not
light kept at their own light, a haze word with no reach kept the plain fog, the leaf picks' caches tested in one
picture); then every doc at the round's final state (the release notes with the round's tests, the checklist, the
README, the store changelog, QUESTIONS.md, the plan's deviations); then the bump (a9d82a8), the build and its gate
(above), and the docs at the release state — the review's findings and the rehearsal's fixes, its skeptic's
corrections winning: the checklist (§1 by the descriptions, the menu check and §3 without the Sneak trap of F133), the
README, the release notes ("The 0.2.1 build"), the store changelog and QUESTIONS.md; a verifier then read them
against the rehearsal's screenshots, ru_RU.lang, the game's lang files, the battery's logs and the review's findings
(its fixes in the checklist, mirrored in the other docs: before «НАЧАТЬ» a look at «Наборы параметров» → «Активные»
— a removed behavior pack leaves its resource pack active, so step 3.4's one 0.2.1 resource pack does not prove that
a Film Camera is on, F131 —; an entry that switched on without «Обновить мир?» is judged by its description, not
removed outright; in Creative flight the camera menu needs the flight switched off, not a landing, F139; the
refusal's title also as the lang file has it, F131). The public
build before it is the beta **v0.1.2** (pre-release `v0.1.2-beta`, 2026-12-13, on the owner's iPad + PS5 until they
update; `docs/v0.1.2-RN.md`; its checklist is `feat/v0.1:docs/BETA-TEST-ru.md` — the tag's copy predates the
rehearsal's fixes, and this branch's is 0.2.1's; the v0.2.1-beta tag's copy of the checklist is the final one).
- v0.1 (2026-12-12 … 13): scaffold on API 2.8.0 / game 1.26.30+; stage 0 (research + spikes); spec
  `docs/v0.1-SPEC.md`; stage-1 spikes S1–S16; P1 pure modules + generated data + lang (`docs/p1-notes.md`); P2 content
  and art (`docs/p2-notes.md`, `docs/p2/looks.png`); the engine foundation (`docs/engine-plan.md`); P3–P5 as five
  parallel areas in worktrees (A viewfinder, B capture + film, C viewers + darkroom, D Photo Frames, E handbook +
  settings + commands), each built, reviewed adversarially and fixed, then merged; integration check, the beta fix
  round, a final battery, a retail re-walk and the pre-release review → 0.1.2.
- v0.2 (2026-12-13 … 18; the owner's six wishes above): four stage-2 spikes, each re-checked by a skeptic
  (`spikes/stage2/FINDINGS.md`: capture, render, thermal, sound) → the plan `docs/v0.2-PLAN.md` → four areas in
  worktrees — **Q** capture core + raw store, **S** instant shutter + sounds, **P** true-colour picture + partial
  films, **T** thermal v2 + Creative flight + [View frames] — each built, reviewed adversarially and merged → the
  integration round (four seams: handbook and commands, entity queries, the whole path through the real shutter, the
  v0.1.2 world upgrade), each reviewed with mutation checks and merged → the fix round (captures before developments,
  the camera menu's lines, data this version cannot read kept, the add-on's own blocks in photos, the thermal dragon)
  and beside it the first retail walk of v0.2 (retail Android 26.70 at f714cb2, re-checked by a skeptic) → the second
  fix round from the walk (the thermal view: 3-thick walls, water, herds, fire and small pools; the picture's colours
  calibrated to the retail game; the texts), each built, reviewed adversarially and merged, then the version bump
  (d3663aa) → the green-leaves round (bcf5990, the owner's decision; src changed after the bump) → the battery of that
  final tree (src 8e855d5 = 4d4a2b0's) and the pre-release review (17 findings, all docs-level) → the beta gate of
  that build, the 0.2.0 candidate (2026-12-18: the beta-flow rehearsal with the real file in a 0.1.2 LOCAL world, a
  re-walk of colours, thermal and texts on a scene, a skeptic whose corrections win; F90–F99) → 0.2.1 (above). The
  owner approved the pre-release `v0.2.1-beta` and the push of `feat/v0.2` for when the round passes (2026-12-18);
  the round and the build's gate passed that day (the battery, the rehearsal of the real file with its skeptic —
  F129–F139 —, the pre-release review), and the beta was published (the pre-release `v0.2.1-beta`, above).
- v0.3 (in the making since 2026-12-24, `feat/v0.3`, local, nothing pushed; 0.3.0 was built and imported into the test
  emulator's game on 2026-12-25, so the look's fix round is 0.3.1, in the manifests since that day): far land
  read asleep (`docs/v0.3-DESIGN.md`), then the new drawing (`docs/v0.3-PLAN.md`): its modules and formats, five areas in
  worktrees — **A** shot and film text, **B** patterns and shapes, **C** air and processes, **D** colours, picture text and
  screen, **E** engine —, merged and joined the same day. The plan's gates on 0.3.0 (2026-12-25): unit, E2E, endurance and
  upgrade pass; the real game (F199, F200) passes technically and FAILS by eye on the owner's four points, so a fix round of the
  drawing makes 0.3.1. That build passed every server gate and was imported into the emulator's game the same day (F202); by eye the cane,
  the near trees and the block patterns hold, far trees and the water's floor do not yet, and it set pale hills into clear skies (F201,
  F203): 0.3.2, in the manifests since then; its second look round (trees, water, blocks, in three worktrees) was joined the same day. It passed every
  server gate and was seen in the real game that day (F204–F206): better than 0.3.1, but a far mountain is cut into three peaks (seen in rain, and the same
  in any weather: F207): 0.3.3 (src is fixed under 0.3.2: it is imported), in the manifests since 2026-12-28. Its look round of 2026-12-29 (near leaves, far
  crowns' outlines, far land by 16-block cubes, a river's bed, each built in a worktree of its own, reviewed adversarially and fixed; a new placing of the
  water's colours was built and taken back) was joined on `fix/v0.3.3-look` and merged the same day. The build, `FilmCamera-v0.3.3.mcaddon`, 911,632 B, sha1
  4452eeba1024e2e60bfd425d2044058d42acef66 (`src/` of 8736fe3; imported into the emulator's game that day, so any src change is 0.3.4), passed every server
  gate and was seen in the real game (F208–F210): the far mountain is whole and near leaves are better; water and far trees stay borderline by eye. Next:
  the owner's first look on the iPad (`docs/v0.3-IPAD-TEST-ru.md`, gate 7, which freezes the formats). Not yet: any device.
v0.2 choices of the lead (2026-12-17 — reversible; each is listed for the owner in `docs/v0.2.1-RN.md`):
- **Picture size 160×120** (`engine/capture_world.js` CAPTURE_SIZE, one line; the owner asked for samples first — the
  retail walk's pictures go to him with the question); `core/codec.js` FRAME_SIZES also has 120×90, 96×43 and v0.1's
  80×60 — every reader takes the size from the frame's own header.
- **See-through thin plants and box models of 20 common mobs are on, adaptive sampling is on** (`core/capture_plan.js`
  rules plantPass, mobModels, adaptive — each off = v0.1 exactly).
- **Shutter sound A "classic" + the lever winder** (`spikes/stage2/sound`: three variants; mono WAV, never heard on a
  device yet).
- **Players show in the thermal view through walls unless they sneak** (`core/thermal.js` XRAY_PLAYERS notSneaking;
  the handbook's line follows the constant).
- **Negatives are the plain inversion of each channel** (night negatives look flat); 0.3's new films' too, at 160×120.
- **The shot gap: 12 ticks** (`core/press.js` SHOT_GAP_TICKS — a routed shutter press within 0.6 s of the player's last
  accepted shot takes no frame and shows nothing: a double tap is one frame).
- **Captures before developments** (`core/queue.js`): a development stands aside for every waiting capture, so a frame
  is ready about a second after the shot even while a full film develops; its N% stands still meanwhile
  ('Developing… N% ∙ paused while frames finish' since the second fix round), and under nonstop shooting a 12-frame
  development gets a 20-tick turn after every 120 ticks aside (about 40 s instead of about 6 — a node model, not
  measured in the game). Since 0.3 a 60-tick turn after 240 ticks aside (Architecture, "The new drawing").
- **At the table nothing is 'busy'** for the player's own frames: frames still being exposed are planned and charged,
  one lost on the way is dropped with its cost.
- **Data this version cannot read is kept** (a newer version's Photo Frame record, film frame or camera): a break
  keeps the frame's record, the spot then refuses a new snapshot until an operator clears it with `/filmcam:frames`;
  an all-damaged film has no [Discard the film].
- **Texts**: a frame still being finished reads 'This frame is still being exposed…' / «Кадр ещё готовится…» (v0.1's
  «Экспозиция…» is gone with the wait); the Simple picture tier is retired (fine and text; a stored 'simple' reads fine).
Added by the second fix round (2026-12-17/18; the same terms):
- **Thermal walls by thickness, the 60° rule** (`core/thermal.js` XRAY_COS_MIN 0.5): a line within 60° of square-on
  measures a wall's own thickness (≤ XRAY_SPAN 3 shows the mob dimmed), a more grazing one counts half the stone along
  it — a 3-thick wall hides from about 60° on, a 4-thick one always.
- **Thermal: up to 40 candidates** (CANDIDATE_MAX 40 = RAY_BUDGET, was 24), each one aim first: in view of more than
  40, the farthest get no marker.
- **Thermal water reads** WATER_READ_BUDGET 240 per viewer per emission: in a 40-squid sea each squid is walked every
  other emission (its 0.3-s marker should stay on between — not seen on a device).
- **Thermal hot blocks**: HOT_KEEP_CYCLES 4 (a small far pool may glow 1–4 s late; one covered stays up to 4 s while
  its block is there and in the picture — the depth test should hide it, not checked on a client); HOT_LIFT 0.45 (a
  full block's disc whole over its struck face); small hot blocks (torches, lanterns, fire …) on the line of sight.
- **Biome tints darkened at develop time** (`core/develop.js` TINT_TEXTURE: 0.55; since 0.2.1's fix round (0.519, 0.567,
  0.5) per channel, the game's own daylight grass over its tint-ramp entry, F121, F122): every frame developed from now on
  gets the game's greens — the beta's undeveloped 0.1.2 frames too (their grass came from the same map_color); developed
  snapshots never change (decision 21); a 0.1.2 frame's grass under water develops as 0.1.2 developed it. Since 0.2.1
  the grass and the grass sprites keep this, while the materials rule stores the tinted leaves and sugar cane of NEW
  frames as the entries whose developed colour (TINT_TEXTURE included where they land in the tint ramp) is the game's
  leaf and cane colour of that tint (F113, F114): their 0.55 × the tint was the grass's texture, not theirs — the leaves'
  map_color already holds the leaf texture, sugar cane is greener than the grass.
- **Leaves green on every face** (the owner's decision 2026-12-17; `core/capture_plan.js`): a tinted leaf takes the
  tint-ramp entry nearest its OWN tintedColor (plains oak and spruce 104, birch 100) and its east/west faces carry the
  north/south face code (LEAF_FACES [0,1,1,3], under biomeTints only; the game's crown sides are at 0.84 of the top
  where FACE_SHADE gives 0.65). Green on the levels = G at least one level above R and B, by day (L 15), in rain (12),
  at dusk (9) and at night: every tinted kind on every face, also behind glass, under water and from under water. Of
  the green choices tried it is the least error by RMS (11.6) and CIELAB ΔE76 (9.4); sides shaded (1, 1, 0.8) are 0.04
  nearer in OKLab (3.21) but 11.8 RMS; ×1.4 (RMS 8.7, the old choice) made E/W grey-olive (35,35,12), ×1.6 turned
  spruce grey. The price: a cleaner, slightly bluer green than the game's yellow-green (one level less red; on the
  client about two levels less red and one less green, F98). A per-face
  rule could reach RMS 9.0 / ΔE 2.9 but mixes two hues in one crown (not built). Azalea keeps the plant green, cherry
  stays pink (the capture does not tint them). Since 0.2.1 (the materials rule, F113) this is only the path without
  it: every tinted kind takes, per face struck, the choice nearest the game's own leaf of that tint, texture and face
  (tint × LEAF_TEXTURE × LEAF_SHADE) among those GREEN at the light its word stores (greenAt: develop's brightness and
  warm tint on the levels) — the game's yellow-green in daylight, ΔE76 2–5 per face where it was 7–17 (the crown's faces
  each in their own entry: the hues stay close, since each is the game's), and green at every light, 0–15 and a torch
  beside it (one pick green at 15, 12 and 9 only, the rule's first build, left the night's faces (23,23,12) and the
  shade's (49,49,23): F119); cherry leaves in the game's pink (LEAF_COLORS, pink on the levels from light 3 up), pale oak
  in its grey-green; the azaleas (untinted: the path without the rule keeps their plant green) like a tinted leaf from
  their own faces (GREEN_LEAVES, F120): per face the choice green at the word's light nearest the game's face — in
  daylight ΔE76 28–34 → 1.5–2.1 off the game's azalea (80,102,39), the flowering one 35–43 → 4.0–4.6.
- **Texts**: a development set aside says 'Developing… 40% ∙ paused while frames finish' / «Проявка… 40% ∙ пауза, пока
  кадры готовятся» (the owner: «пауза» or «ждёт»?).
- **Roll records this version cannot read are kept** (`core/film_store.js` opaque rolls): never written, deleted or
  pruned; their frames count in the world caps and take room until the world is opened with the newer version again.
- **Kept as they are, each an owner question**: a frame whose scene unloaded before its rays were cast is stored as a
  plain haze frame without a message (it develops as the plain fog: its haze has no reach, HAZE_SKY_MAX_DY); frames
  reserved when the world closes within seconds stay blank and counted; the v0.1 own-cell bug (F56); the ender dragon is
  drawn as one box; at most 64 mobs per picture (the nearest in view). From the second fix round: water in front of a
  mob on land (a waterfall, an aquarium wall) is not seen, and a block before the water (a window, leaves) counts the
  air between as wall — each fix costs rays; the water reads are not in the 3 → 6 → 9 backoff; colours still off the
  game (F80: water bluer, flowers dark green, wool and concrete 1.2–1.3× bright, grass-block sides tinted, the haze from
  48 blocks — the haze brought to the game's fog by 0.2.1's sky calibration (core/sky.js, F106), the rest by its
  materials calibration, F110–F117 and F120; still off: the blue, purple and pastel flower heads (cornflower, allium,
  lilac, peony, the pink tulip: no entry near them, ΔE76 15–23 on the head), the redstone block (ΔE76 11), orange
  concrete (11), clear glass's slight tint, a low sun's yellow rim (F126), purple wool at night bluer under the night
  light (F128); at develop time the east/west faces of map colour 14 — quartz, diorite, birch bark, pale oak planks — a
  level yellow, (160,160,139) where 0.2.0 drew grey, and of three measured blocks 2–5 worse on frames shot before 0.2.1:
  diorite, light blue concrete, brown wool, each given an entry of its own in new frames, develop.test); 16 levels and
  no dither keep the sky's contour bands and 2–3 rings in the sun's halo (the owner disliked grain) — since v0.2.1 the
  sky's model follows the game where it was measured (F100–F108: the sky in clear weather, rain and thunder at 1× and 2×
  zoom, the sun and its halo, the full moon from dusk to dawn, the haze ranges; not the telephoto, other biomes or moon
  phases) and there those 16 levels are its remaining error, CIELAB ΔE76 4–7 by clear day (F107; finer sky codes would
  be a new picture format).
Added by 0.2.1's colour round — the sky and the materials calibrations (2026-12-18; the same terms):
- **The sky re-fitted to the retail game** (`core/sky.js`, calib-sky's 310 poses, F100–F108): every frame developed
  from now on gets it — the beta's undeveloped 0.1.2 and 0.2.0 frames too; developed snapshots never change (decision
  21). The model is the emulator's software renderer's (Android 26.70); the iPad's Metal is not measured.
- **A level view's sky is flat** (`FLAT_SKY_AT_LEVEL_VIEW`, F102): at a header pitch of exactly 0 the picture draws the
  game's flat sky (seen on the emulator at pitch 0.000; false = the gradient at every pitch).
- **The Overworld's haze is the game's fog** (`FOG_RANGES`, render distance 7, radial, F106; 0.2.0: 48 … 104 blocks in
  every weather): in clear weather from 76 to 112 blocks (`overworld`) — the terrain a host at simulation distance 4
  lets the capture resolve (about 53–74 blocks measured on the scene host, F124, F128) stays clear, past 76 blocks (only
  a host with more ticking chunks resolves it) it hazes as at render distance 7; in rain and thunder from 26 to 80
  blocks toward the grey rain horizon (`weather`, a dry eye; under water the clear range in any weather). The price in
  the rain: by day the grass at 26–40 blocks can show one level more red than the game's (the picture's rain grass is
  already 5 units redder, 73 against 68, on the 65/81 midpoint — the first few % of fog push it over; F109). Fixed in
  0.2.1's fix round: TINT_TEXTURE per channel with the frame's light (below; F121, F122) puts the rain grass on the
  game's levels at every depth, and the dusk's grass with it (the dusk's price F121 saw came from develop's light, which
  no longer lights the dusk as the day).
- **The underwater haze dims with the weather's light** (`WATER_DAY_LIGHT`: its day level = the sky brightness × 15, 12
  or 10 of 15 for clear, rain and thunder, F61): not measured on a client (by the zenith's grey, thunder's 51, it came
  out a third darker than 0.2.0's; noon in thunder now (29,59,119), 0.2.0 (28,57,114)).
- **Blocks in the game's texture colours at develop time** (0.2.1, the materials calibration of 2026-12-18 — F110,
  F111; `core/develop.js` FACE_SHADE, MAP_TEXTURE): a block's east/west faces at 0.6 of its top (was 0.65) and the 20
  map-colour entries whose measured blocks agree (stone, oak, sand and sandstone, spruce, deepslate, the dyes of wool and
  concrete but white, orange, pink and red, lapis, emerald, diamond, packed ice) in those blocks' texture colours — every
  frame developed from now on, the beta's 0.1.2 frames and 0.2.0's too: over the 41 faces' worth of blocks measured in
  those entries CIELAB ΔE76 12.1 → 5.2 (stone 4.5 → 1.6, yellow concrete 28.9 → 7.9, lapis 33.7 → 4.8; oak planks, the
  oak log's and the bookshelf's tops and brown wool lose up to 2 on the 16 levels). Entities keep the 0.2.0 shade; the
  entries left out share their map colour with unlike blocks (snow with white wool, dirt with dirt paths, red sand and
  copper with orange wool, bricks with red wool, quartz with diorite …): the capture's materials rule takes those blocks
  apart for new frames.
- **Blocks, flowers, leaves and water in the game's colours in new frames** (0.2.1; `core/capture_plan.js` materials,
  engine/capture_world.js CAPTURE_MATERIALS — F112–F117, F119): only frames shot from now on (a frame stores its
  entries; the beta's 0.1.2 frames and 0.2.0's get develop's part alone). In the calibration's own scenes: blocks ΔE76
  12.1 → 5.1, flowers and plants 40.6 → 8.4 (petals over stems: red poppies and tulips, yellow dandelions, blue orchids
  …), tinted leaves 7–17 → 2–6 per face, the azaleas 28–43 → 2–5 (F120), water from above 24.6 → 5.4 (the floor shows
  through a block or two, then the game's cyan-grey). Not measured, so as 0.2.0: other biomes' leaves and water (the
  same rules on their tints), mobs, light below 15, Simple graphics (opaque leaves), the iPad's Metal renderer; the rule
  is off for an eye under water (the probe path only — no shutter is raised in water, F116 — whose frames stay 0.2.0's).
- **The leaves in rain at a distance — the merge's seam, fixed in the fix round** (integrate/v0.2.1's seam check, the
  review and the re-walk, 2026-12-18): the materials' leaf picks were green at the light their word stores, mostly by
  one level (greenAt counted no haze), and the sky's rain and thunder fog starts at 26 blocks — at 28–54 blocks 5–16 of
  the 28 tinted kind-faces developed grey-olive ((49,49,23), (35,35,12) …) by day in rain and thunder, 11–23 at night in
  rain, and 1–6 of the 8 azalea kind-faces (the azaleas' picks, F120), where 0.2.0 kept them green to 54 blocks (its
  haze from 48); on the device's Z row 3/9, 8/11, 6/13 tinted kind-faces at 34 / 42 / 50 blocks (re-walk; 0.2.0's
  develop 1/9, 2/11, 0/13). Clear days and clear nights kept them green to 74 blocks. The fix (the owner's decision,
  2026-12-17: the trees green on every face): the shutter passes the header's sky (params.sky) and each pick is the
  choice green in the frame's light AND under the haze develop gives its depth code in that frame (greenAt with the fog,
  per job and depth: core/capture_plan.js hazeKey) — every tinted kind and both azaleas green on every face at 24–74
  blocks in rain, thunder, rain at night and clear weather (capture_rules.test.mjs — and, since the fix round's review,
  in ONE picture at seven depth codes and two lights each, every leaf word its own depth's and light's pick: the job's
  caches by light and hazed depth, whose keys no single-face test could fail); on the re-walk's Z row (its raw frames
  re-picked and re-developed in node) 0/9, 0/11, 0/13 kind-faces grey at 34 / 42 / 50 blocks, and nearer the game's:
  ΔE76 (each face's mode against the game's median) 4.95 / 8.53 / 7.21 → 4.08 / 7.17 / 6.07; through the shutter (the
  fix round's re-walk, F128) 0 / 0 / 0 leaf words not green there (the merged tree 4 / 8 / 6), and none at 28, 58 and 66
  blocks, in rain at night, in thunder, at dusk and at night (its skeptic's word medians against the game's 4.74 → 3.83,
  7.67 → 6.47, 6.47 → 5.72). Where no candidate stays green (the fog's share near 1, past ~75 blocks in rain; in rain at
  night at light 0–2 from depth code 28, 74 blocks: 36 of the 324 such picks the fix round's review tried, all at that
  code) the pick is the one green at its light alone and greys like the game's. The capture's worst per-pixel step (node
  --jitless, a 160×120 rain forest) 3.59 → 2.82 ms (the review). The price: under the rain's fog the leaves are a
  cleaner green than the game's greying leaves (the game's own leaves, fogged, are not green on the levels at 42–50
  blocks, re-walk skeptic; at 28–66 blocks 0–6 of 8–13 kind-faces, F128); a frame shot before 0.2.1 has no pick to move.
Added by 0.2.1's fix round (2026-12-18, after the merged tree's review and its re-walk on the emulator; the same terms):
- **The game's light by the time of day and the weather** (`core/develop.js` dayLight, DAY_LIGHT, WEATHER_LIGHT,
  openSkyLevel; F122): a lit word develops at develop's brightness of its light × the frame's light factors per channel
  — the game's ground under the open sky at that time and weather over the brightness of the light that sky reads — so
  the dusk is darker and greyer (green dims the most), sunrise and sunset dimmer at light 15, the night, rain and
  thunder bluer, as on the game's screen; full clear daylight (tods 750–11250) is unchanged. A word the sky does not
  reach (S = 0: a cave, a closed room — or a sky light the night or a storm took to 0) keeps develop's light by its
  block light alone at every time and weather (since the fix round's review: an unlit cave's stone went (12,12,12) →
  (4,4,12) at sunset, white wool (23,23,23) → (23,23,35) at night; the game at sky level 0 was not measured — its
  minimum light by Minecraft's lightmap; none of the re-walk's 89 frames changed a pixel by it). Every frame developed
  from now on, 0.1.2's and 0.2.0's too (developed snapshots never change); `{ dayLight: false }` = develop's light alone
  (DEVELOP_V020). The materials rule's leaf picks stay green in it: the shutter passes the header's sky fields
  (params.sky) and greenAt takes the same factors. The price: frames shot WITHOUT the rule (0.2.0's words, a v0.1.2
  frame's leaves) have no pick to move — in the game's dusk light the birch's top and bottom of the 0.2.0 path go grey
  ((23,23,12), (12,12,4)), in its night light the birch's sides ((12,12,12): its north/south code, which LEAF_FACES
  gives its east/west faces too), and older frames' leaves of other biomes' tints may read grey-olive at dusk AND at
  night, as the game's own dusk leaves do — over the tint ramp's 48 green entries × 4 face codes (192 pairs, lit at the
  open sky's level) the green pairs (the merged tree's development → today's) are 165 → 186 by day, 149 → 178 in rain,
  141 → 78 at tod 13000, 137 → 71 at 13500 and 126 → 85 at night in every weather (the snowy tint's entry 120 and the
  mangrove's 92 lose sides and tops; the plains oak's 104 keeps them; the genuine v0.1.2 frames' plains leaves stay
  green, 314–315 of 315 in the review's conditions) (the review of the fix round, which the docs had as "at dusk" only;
  capture_rules.test.mjs LEAF_GREEN_LIGHTS pins the plains kinds) — an owner question: those frames' green could only
  come from a develop rule that would also green the grass.
- **A low sun or moon over the haze band** (`core/develop.js` HAZE_SKY_MAX_DY = the capture's SKY_MIN_DY; F123): a
  haze word whose ray points 0–2.87° above the horizon — where the capture stores a clean miss as haze — develops as the
  sky along its ray (dry eye, Overworld; not IR): the sky there is the fog's colour, so only the sun, the moon and their
  halos show. A dusk moon 3.5° up was cut by a flat band (the re-walk's owner picture 05); a hill beyond the capture's
  reach in that band would now show a body in front of it (the old rule drew neither). In every development —
  DEVELOP_V020's too (its sky is today's) — but not for a haze word of depth code 0 (no reach: the capture read nothing
  along its ray, F63): that stays the plain fog, above and below the horizon (the review of the fix round: a frame whose
  scene unloaded before its rays were cast showed a strip of the sun's halo across its middle at sunset).
- **Light blue concrete's top — re-checked, kept** (the re-walk's low): MATERIAL_BLOCKS gives a block of one texture ONE
  entry for all its faces (the least mean ΔE76 over them, capture_rules.test.mjs); light blue concrete's 150 develops its
  top (49,119,206) against the game's (34.6,135,195.9), ΔE76 19.4 (north/south 10.0, east/west 2.5). An entry of its
  own for the top would reach 14.1 (17), brown wool's top 9.8 → 4.5 (34): per-face entries for one-texture blocks are a
  recalibration of the rule, not built (QUESTIONS.md).
- **The ground beyond the capture's reach** (`core/develop.js` groundOf, frameGround, GROUND_REF_SHARE 0.5,
  GROUND_MIN_REFS 16; F124, F125): a haze word BELOW the horizon — a ray that ran out of the host's ticking range
  (simulation distance 4, as on the iPad: about 53–74 blocks measured on the scene host, F124, F128) — develops as the
  FRAME's ground: one flat ground for the whole frame, at the height under the eye the most far top faces agree on
  (block words struck on their top at least half as far as the median haze reach; each votes for the heights its depth
  code's distances allow, at most 1,024 of them, 0.4 % bins: within 0.1–0.4 % of the true eye height on the re-walk's
  frames) and of the most common of those faces (lit and shaded as that word), hazed at the distance that flat ground
  lies along the haze's own ray (never nearer than its depth code allows) — the game's grass to 76 blocks and its fog to
  112 where a flat band of the horizon's colour stood (a hard green / sky-blue edge from height), all round a resolved
  patch in a steep or straight-down view too; where that flat ground lies past the terrain's edge (TERRAIN_EDGE, 112
  blocks across the ground: the render distance) the sky along the ray — the fog's colour, and a low sun's lower edge or
  the moon's halo under the true horizon as the game draws them (F126). Every frame developed from now on;
  `{ hazeGround: false }` = the fog below the horizon (DEVELOP_V020; the band above it is the sky's in every
  development); IR and a haze word with no reach (depth code 0, F63) keep haze; fewer than 16 far top faces agreeing:
  the fog. A guess: the ground beyond is taken flat and of the frame's far ground (a hill, a lake, a forest or a
  building past the reach shows as that ground; trees and buildings past it are missing — above the horizon they are
  sky, F125). The fix round's first version took each COLUMN's last top face (its own depth code's height, an 8 % step:
  a stepped fog edge; its own kind: a roof, a crown, a pond, a torch-lit patch or a floor's patch at the reach's edge
  rose to the fog line as a pillar of its colour) — the review and the re-walk of the fix round (F125).
Added by 0.3's new drawing (2026-12-24, the lead's, each one constant in `core/photo/`; the first four accepted by the owner on
2026-12-25, infrared's bound still the lead's, reversible):
- **Acacias olive, as in the game** (`looks.js` OWN_TINT: leaves that keep the engine's own tint, near and far); every other
  tree keeps the owner's green on every face (`air.js` LEAF_GREEN 1.15).
- **Oaks under a savanna's tint green** (`air.js` SAVANNA_OAK { below 1.3, green 1.6 }): the engine reports that tint, or one
  mixed with it, at a forest's edge too, where the game draws a bright green. The price: an oak inside the savanna is green
  where the game's is olive.
- **Far leaves fade into the haze** (`air.js` GREEN_HAZE 0): no green rescue once the haze starts, in rain from 26 blocks on.
- **Negatives 160×120 with the cheaper light** (`processes.js` NEGATIVE), whatever setting the film was shot with.
- **Infrared sees a mob through at most 8 blocks of water** (`processes.js` IR_WATER; 0.2.1 looked as deep, WATER_DEPTH 8): heat does
  not fade into the water's colour, so without a bound a fish 20 blocks down glows as one at the surface. The live thermal view
  hides behind more than 3; the other processes show things down to the bed, fainter with depth.
Integration choices for the v0.1.2 beta (2026-12-13, the lead's — reversible, listed for the owner then):
- `core/zoom.js` BASE_FOV **60** (the retail default FOV slider, R1 probe; spec §2 step 6 allows the measured value):
  1× 60°, 1.5× 42.10°, 2× 32.20°.
- Area A ships the **R5 fallback on** (`vf_engine.js` MENU_ZOOM: the camera menu has [Zoom: …], a raise keeps the
  stored mode and zoom — PS5/keyboard players get every zoom without the stick) and the **R1 fallback off**
  (SNEAK_SHOOTS: Sneak = lower). The handbook reads both constants (`book_flow.js` VF_FALLBACKS).
- **Raised taps shoot on every input** (`core/press.js`): with the camera raised a block or entity tap (the PS5's L2,
  an iPad tap on something within reach) is the shutter, always cancelled — was "crosshair inputs only", which made
  close-range shots impossible on touch.
- **Sky for every clean miss above the horizon** (`core/capture_plan.js`): dir.y > SKY_MIN_DY with no hit is sky
  whatever the reach (spec §6 said haze unless the reach was the full 96: on a host at simulation distance 4 — the
  iPad — every level shot's sky became haze). Distant terrain beyond the ticking chunks shows as sky above the
  horizon, haze below (since 0.2.1's fix round develop draws that haze as the sky along its ray in the band up to
  SKY_MIN_DY, F123, and below the horizon as the frame's ground at its flat distance, F124, F125).
- **Hidden stores refused** (`core/press.js`, extends decision 16): decorated pots, shelves (`*_shelf`) and armor
  stands refuse an exposed film or a camera with shot frames (hint `filmcam.msg.store.refused`) — the sweep can't
  see inside them (F41/F42), so such a film would look orphaned and could be pruned at the cap.
- (v0.1 only) Shutter sound `random.click`; the default picture tier is **fine** (R3 passed); FINE_SCALE 0.24 — v0.2
  has its own sounds and one scale per picture width (PICTURE_SCALES).

## Tech stack
- `@minecraft/server` **2.8.0** + `@minecraft/server-ui` **2.0.0** (stable), `min_engine_version` **1.26.30**
  (owner's decision 2026-12-12; applied the same day: typings from npm, BDS 1.26.30.5 downloaded with the owner's yes).
  2.8.0 brings what v0.1 needs: `Camera.setFov` (2.2.0), light levels + `getBiome` (2.3.0), `Entity.getAABB` (2.4.0),
  `TextPrimitive` / `world.primitiveShapesManager` (2.8.0). The owner's devices (2026-12): iPad 1.26.66 (server
  2.11.0, server-ui 2.3.0), Windows being updated from 1.26.13 to ≥ 1.26.30, retail Android 1.26.70.3 in the emulator.
  server-ui stays 2.0.0 (DDUI `CustomForm` is 2.1.0+, images 2.2.0 / game 1.26.50 — not needed yet). 2.x vs 1.x: no `beforeEvents.itemUseOn`, `worldInitialize` → `afterEvents.worldLoad`,
  `isValid` is a property, `GameMode.Creative`, the module runs in *early execution* (world reads throw until loaded).
- Behavior pack + resource pack. BP uuid ebb0b9c0-142f-4a82-b69e-227e701bd01e — never change it (world data is tied to it).
  RP uuid f4e9991c-0edd-4194-9a69-e5c9ba2044fd. Pack icon: the same `pack_icon.png` in BP and RP, no watermark.
  Both header descriptions name the version (0.2.1 polish): 'Film Camera <x.y.z> — Minecraft Bedrock add-on', 'Film
  Camera Resources <x.y.z> — texts and textures for Film Camera' — after importing a newer version a world's pack list
  shows the world's old pack and the new one as two «Film Camera» entries of the same name and icon (the 0.2.0 gate's
  beta-flow rehearsal, retail Android 26.70), and the description in each entry's drop-down tells them apart: each
  entry shows its own pack's description (seen in the 0.2.1 build's rehearsal, F129 — until then only EXPECTED: 0.1.2
  and 0.2.0 had the same description; «Технические данные» stays one stale record for every Film Camera entry). The
  docs use the description as the first cue and keep the «Обновить мир?» question (a newly added entry asks it, the
  world's old copy does not: F130) and the in-world check (`/filmcam:status` 'Version: …', [View frames] first in the
  menu of a camera with shot frames) as the second. The build refuses a description that does not name the header
  version.
- Pipeline and the reasons behind it: skill `bedrock-addon-pipeline` (`references/pipeline.md`, §-numbers below).

## File structure
```
src/behavior_pack/
  manifest.json            ← v0.3.3 (its description names it too); metadata (authors, license, url) — store pages
                             read it
  scripts/main.js          ← events, persistence, isAdmin, wiring; fail-closed init on worldLoad
  scripts/commands.js      ← /filmcam:… custom commands (GameDirectors, cheatsRequired:false, own isAdmin guard)
  scripts/forms.js         ← server-ui layer: title+body+buttons, UserBusy retry, swappable classes for tests
  scripts/engine/          ← the engine glue (docs/engine-plan.md; most modules have no @minecraft/server import and are
                             unit-tested with fakes, tests/unit/engine_*.test.mjs):
    foundation: registry.js (ENGINE: the 28 cross-area functions, stubs until implement()), ctx.js (shared services:
      ctx.on dispatcher, sessions, items, KV, store, frames, settings, actionbar, prefs, rights, visibleEntities),
      dispatch.js, kv.js, press_engine.js (every press over core/press.js, the shot gap), queue_engine.js (THE work
      queue), entities.js (THE camera's entity query: the nearest in view, F59; no game import), blocks.js
      (registerBlockComponents, called FIRST in startup in its own try/catch, F16)
    A viewfinder: viewfinder_engine.js (install) → vf_engine.js (reducer effects, exits, safety nets, menu; MENU_ZOOM,
      SNEAK_SHOOTS), vf_thermal.js (thermal markers, own entity query + the large types of entities.js, hot-block grid,
      the water probe over getBlock)
    B capture + film: capture_engine.js / film_engine.js (installs), capture_env.js (the only B module with the game
      API), capture_area.js (the instant shutter, sounds, job, commit, the weather handler), capture_world.js (the
      CaptureWorld adapter, PHOTO_CORE: which core shoots, scheduleWarmup; the old core's CAPTURE_SIZE, CAPTURE_OWN_BLOCKS,
      CAPTURE_BIOME_TINTS + tintAt, CAPTURE_MATERIALS;
      readSnapshot: pose + entities + the weather from the sky, F61; farOutlook), far_reader.js (0.3, no game import: the
      adapter that also reads land in memory without ticking; Architecture, "Far land"),
      film_area.js (load, rewind — waits for pending captures and a development —, eject, sweep incl. cursor / ender
      chest / bundles, prune)
    C viewers + darkroom: viewer_engine.js, viewer_flow.js, viewer_pages.js (negatives — also of the film in the
      camera —, snapshot and frame viewers, tiers, render cache, damage log), darkroom_engine.js, darkroom_flow.js
      (also with the camera in hand), darkroom_job.js, darkroom_pages.js
    D Photo Frames: frame_engine.js (install), frame_logic.js (hang, take, break, pop, poll, support checks),
      frame_wall.js (the WallRenderer hook for the R6 TextPrimitive renderer)
    E handbook + settings + commands: book.js (install), book_flow.js (forms), book_give.js (auto-give to the first
      operator), settings_engine.js, cmd_run.js, cmd_text.js, cmd_origin.js (sources, Success/Failure)
  items/, blocks/, recipes/ ← GENERATED by tools/gen-content.mjs (never edit by hand): 12 items (1.21.120), the
                             Darkroom Table and the Photo Frame (1.21.100, 20 permutations), 7 recipes (1.20.10)
  scripts/text.js          ← pure: RawMessage helpers, lines() "§r\n", pixel-font glyphs, durations with U+00A0
  scripts/core/            ← the pure modules (no Minecraft imports; engine state comes in through adapters), one
                             tests/unit/<name>.test.mjs each — see Architecture (v0.2 added mobmodels.js and
                             entity_view.js)
  scripts/core/photo/      ← 0.3's new drawing of the photo (docs/v0.3-PLAN.md: module map, formats, contract; Architecture,
                             "The new drawing"). settings (three sizes; middle, 120×90 rays → 240×180, is PHOTO_SETTING),
                             looks / families (shared names and tables), surface, hit, thin, corner_light, capture (the
                             shot) → film (its text, `F1:`) → draw (developSteps: picture, tiles, grounds, patterns, raster,
                             plants, blocks, mobs, compose, air (light, haze, water and its bed), enlarge (edges, holes in near
                             leaves, far hills, far crowns); processes: the five processes) → palette,
                             picture_text (`P3:`).
                             Import direction: photo_imports.test (outside: engine/ and main.js the facade, core/glyphs the
                             palette, nobody else). Append-only lists: photo_frozen.test. A film's check covers every header
                             field the picture is computed from (film.js posed; a new one joins it: photo_damage.test)
  scripts/data/            ← GENERATED, FROZEN tables (`node tools/gen-data.mjs`, byte-identical on rerun; never edit):
                             block_colors_v1 (1466 ids → albedo/kind/hot/biome), interactive_v1 (223 ids), albedo_v1
                             (ALBEDO_V1 ×256), palettes_v1 (DISPLAY256, PAL16), entity_colors_v1 (+ engine-only ids);
                             0.3: photo_palette_v1 (1,280 added colours: font pages F3, F4, F6–F8, no page left free) and
                             photo_skies_v1, both by `node tools/build-photo-palette.mjs`
src/resource_pack/
  manifest.json, texts/{languages.json, en_US, en_GB (= en_US through the spelling map color→colour, gray→grey,
  armor→armour),
  ru_RU}.lang (same keys in the same order; areas append '## <area>' blocks — `*.lang merge=union` in .gitattributes;
  Russian frame texts say «Фоторамка» — vanilla «Рамка» = Item Frame)
  textures/{items,blocks,particle,ui}/filmcam/*, textures/item_texture.json + terrain_texture.json (keys filmcam_*),
  font/glyph_E2…F1.png (true colour: 16 pages × 256 codes), glyph_F2.png (256 greys), glyph_F5.png (v0.1 P1
  pictures), glyph_F3, F4, F6, F7, F8.png (0.3: 1,280 added colours), ui/hud_screen.json + server_form.json (modifications
  only; five two-label picture controls), particles/filmcam_heat.json (the disc) ← 58 files GENERATED by
  tools/make-assets.py; the add-on's own textures only under namespaced folders; the RP's files total 337,387 B (0.2.0's
  317,941 B, ~150 KB zipped — what a joining console downloads; `du -sk` said 480: disk blocks), 0.1.2's 101,835 B (~38 KB
  zipped)
  sounds/sound_definitions.json + sounds/filmcam/{shutter,winder}_1..3.wav ← mono 16-bit 48 kHz PCM takes synthesized
  by the sound spike (spikes/stage2/sound; tests/unit/rp_sounds.test.mjs checks format, length, peak)
  models/blocks/filmcam/photo_frame.geo.json, blocks.json (sounds) ← GENERATED by tools/gen-content.mjs
tests/unit/                ← node:test (npm test): one file per core module, fakeworld.mjs (voxel world + Dimension
                             adapter for capture_plan), data.test (tables vs blocks.json, frozen hashes), lang.test +
                             keys.test (every key used in code exists in all three langs, %s counts, vanilla-name
                             collisions, pixel glyphs, no colour codes on buttons, no dead contract keys), text
                             helpers, RP assets; fixtures/ — captures_v02.jsonl (recorded captures), world_v012.json
                             and world_v012_developed.json (GENUINE v0.1.2 strings and v0.1.2's own development of
                             them: never regenerated with newer code; upgrade.test.mjs); retail_calib.mjs — the
                             retail colours of the materials calibration (blocks, leaves, plants, water, the basin)
                             and calib-sky's ground by light and in rain by depth (RETAIL_GROUND, RETAIL_RAIN_GROUND);
                             0.3: far_read / far_reader.test (far land through the real shutter over fakeworld's sleeping
                             chunks and fakeStructures, which has the engine's traps), dark_cells / false_ground.test
                             (the two cures; developed_v021.json and the V021 hashes in the tests = 0.2.1's own output,
                             never re-recorded with newer code); upgrade_v021.test (world_v021.json: GENUINE 0.2.1 strings and
                             0.2.1's own development of its frames, never regenerated); photo_golden.test + photo_golden.mjs (what
                             fixtures/photo_v03.json holds: 25 films — 22 recorded views and three made-up shots, which guard
                             the capture —, their parts and pictures, eight P3 texts; photo_v03_stored.json: whole store
                             records, a snapshot a process, a hung one; both re-recorded only by the lead, for a
                             written format decision, and never after 0.3's freeze (the release of v0.3.3, 2026-12-29: from now on never); until then also for a change of the look, if
                             somebody has seen the pictures and no film text moves), photo_frozen / photo_looks /
                             photo_imports / photo_damage.test (append-only lists, copied tables, who may import what,
                             damaged texts: none is read as another picture, none that opens throws when drawn);
                             photo_capture / photo_thin / photo_film.test (the shot over fakeworld's photoWorld, its ceilings,
                             the film's room), photo_patterns.test (every block's painter at every face, tag, tint and width;
                             86 tiles by hash; no picture data in the sources; trees green, acacias olive over the 25 films),
                             photo_shapes.test (kinds, quads, plant and mob drawings, the owner's heat, which the goldens do not
                             see; all 1,466 blocks photographed), photo_processes / photo_draw / photo_air.test, photo_crowns.test
                             (0.3.3: far crowns in made-up woods, against what every ray of the finer picture meets there),
                             photo_picture_text.test (`P3:`, the ladder, the palette); rings.mjs (wayBack, wayTo: does an
                             object lead back to itself)
tests/e2e/                 ← headless BDS 1.26.66.1 by default (Docker): run.sh [--smoke|--nocheats|--bots|--keep], run-filter.sh,
                             render_forms.mjs (forms-*.md; fails on missing keys, coloured buttons, non-pixel glyphs),
                             run-locked.sh (run.sh under the slot lock and a run token, both released at the end),
                             run-upgrade.sh + upgrade_report.mjs (0.3: one world under genuine 0.2.1 → this version → 0.2.1 →
                             this version, dumps and pixels compared; scripts/e2e_upgrade_walk.js, bot/upgrade_bot.mjs),
                             endurance_report.mjs + scripts/e2e_endurance.js (0.3: `run.sh --endurance`, 504 photos in one session)
tests/e2e/scripts/         ← the in-server suite: e2e_entry.js (the test pack's entry: one import per file;
                             e2e_tests.js is only a shim for old spike builds), e2e_harness.js, one e2e_<area>.js per
                             area (viewfinder, capture, viewer, darkroom, frames, book), e2e_far.js (0.3: far land; its
                             tests are named "capture: far land …"), e2e_photo.js (0.3: "photo: …", the new drawing's shot,
                             five processes, costs), e2e_photo_texts.js (three P3 texts and two films copied from
                             photo_v03.json, made again with it: never edit its long lines, a unit test compares them),
                             e2e_flow.js (whole paths through the real shutter), e2e_upgrade.js (genuine v0.1.2 data, generated from the
                             fixture — never edit its V012 line), e2e_core / e2e_picture / e2e_fixtures,
                             e2e_capture_plan_v01.js (the v0.1 capture core, FROZEN: the bit-exactness reference)
tests/e2e/bot/             ← real-client bots (bedrock-protocol): setup.sh, lib.mjs, items.mjs, run_bots.mjs, bots_book.mjs,
                             bots_photo.mjs (0.3: a snapshot's bytes on the wire)
tools/gen-data.mjs         ← generates scripts/data/* and tools/data/palettes_v1.json from tools/blockcolors/blocks.json,
                             @minecraft/vanilla-data (transitive dependency of @minecraft/server) and
                             tools/data/vanilla_entity_families.json (`--extract-entities <BDS behavior_packs dir>`
                             refreshes it via tools/brarchive.mjs, the BDS vanilla .brarchive reader)
tools/build-photo-palette.mjs ← 0.3's added colours and skies (scripts/data/photo_*_v1.js); `--check` (about 11 s, not in
                             npm test) fails if a committed file differs, `--stats` prints the colour errors
tools/blockcolors/         ← the block colour source table (all 1466 ids; README; `node tools/blockcolors/build.cjs`)
tools/gen-content.mjs      ← generates the BP items/blocks/recipes, the frame geometry and RP blocks.json from its tables
                             (`--check`: fails if a committed file differs)
tools/make-assets.py       ← the single art generator (pure Python, no Pillow, byte-stable, `--check`): pack icons, and via
                             tools/assets/ — png.py (PNG writer/reader), sheets.py (the glyph pages: E2–F1 on the
                             perceptual levels, F2 greys, F5 from tools/data/palettes_v1.json, F3, F4, F6–F8 from
                             scripts/data/photo_palette_v1.js),
                             overlay.py (4:3 viewfinder windows per mode + mask), particle.py, ui.py (the JSON UI files,
                             codes mirrored from core/ui_codes.js), icons.py (item icons, block textures, atlases, the
                             contact sheet docs/p2/looks.png)
tools/build-mcaddon.sh     ← dist/FilmCamera-v<version>.mcaddon; refuses on version mismatch (the manifests' headers,
                             modules and BP→RP dependency, main.js VERSION, package.json and package-lock.json, and a
                             BP or RP description that does not name the version — also with --force), on a changed
                             src/ under a released version (tag vX.Y.Z or vX.Y.Z-*), without pack icons
                             (tests/unit/version.test.mjs runs its guard on a temp copy)
tools/bump-version.mjs     ← `node tools/bump-version.mjs <x.y.z> [--root <dir>]`: the version into every place the
                             build checks at once (Release step 1); node only, no dependencies
tools/playtest/            ← LAN BDS for phones/tablets (NetherNet, port 19132)
tools/client-emu/          ← the retail game in the Android emulator (shared AVD via CLIENT_EMU_LOCAL), scene.sh
tools/client-emu/scene.sh  ← SCENE_BP_DIR / SCENE_RP_DIR=<dir> run other packs (a spike build) instead of src/
spikes/stage0/             ← throwaway stage-0 spikes (README): spike.js + run.sh/op.sh/photo.sh (BDS probes, ray photos
                             → PNG), api_probe.js (SPIKE_NOGT=1: runtime API surface), render/ (the retail-client spike:
                             glyph sheets, viewfinder overlay, FOV, night/thermal, telephoto, scaled photo viewers)
store/curseforge/          ← store page kit (description EN then RU, summary, changelog, upload checklist)
docs/                      ← v0.1-SPEC.md (the implementation spec, English: draft from the design workflow; §16 stage-1
                             spikes and §17 owner questions come first), api-2.8.0-reference.md (exact 2.8.0 signatures for v0.1, workflow-generated; verified
                             facts win), p1-notes.md / p2-notes.md (each phase's readings of the spec, open items, review fixes), p2/looks.png
                             (icons and textures for the owner), DESIGN.md (problem statement, stage 0, owner decisions — Russian), stage0/ (reviewed
                             frames from the retail client, no player names), release notes
                             vX.Y.Z-RN.md, the beta tester checklist (Russian)
                             v0.3-IPAD-TEST-ru.md (gate 7: the owner's 20 minutes with 0.3 in a NEW world on the iPad; handed to him with FilmCamera-v0.3.3.mcaddon on 2026-12-29)
QUESTIONS.md               ← the in-game checklist (only what needs a screen) + open questions
```

## Architecture
Pure core (P1, 2026-12-12) — the engine glue (P3–P5, below) owns every Minecraft call and passes state in:
- Formats (FROZEN; a change = a new prefix or version, the old readers stay forever): `pixel` (32-bit raw pixel word
  v1), `codec` — raw frames W1 (v0.1) and **R1** (v0.2: the P1 token streams of the four byte planes, 7–15 % of W1),
  FRAME_SIZES 80×60, 96×43, 120×90, 160×120; store records `{"v":1,["n":N,]"h":header,"px":…}` in 1–4 world
  properties of ≤ 27,000 B (`filmcam:fr|<roll>|<i>` + `|1`…`|3`, written and deleted together — read a frame ONLY with
  film_store `readFrame` + `decodeStoreFrame`), and **F1** (0.3: `core/photo/film.js`'s film text in the same record;
  `encodeFilmRecord` writes it, `decodeStoreFrame` gives it back unopened as { ok, header, film }: only a drawing opens it, in
  steps); developed pictures P1 (v0.1: DISPLAY256 indices, P1_SIZES 80×60 / 96×43
  only, still read and drawn on glyph page F5) and **P2** (v0.2: a per-picture palette of ≤ 256 true-colour codes + P1
  tokens; PICTURE_SIZES up to 160×120; `fitP2` reduces the rare picture over its cap) and **P3** (0.3:
  `core/photo/picture_text.js`, 240×180 with the added colours; packed and opened in steps — packSteps with a ladder that
  makes a picture simpler until it fits, openPictureSteps —, never decoded by the codec; its size is its own first sign, never
  the header's); headers ≤ 1,024 B (`decodeHeader` for raw frames, `decodePictureHeader` for snapshots); snapshot ≤ 8,000 B
  with P1, ≤ 12,000 B with P2, ≤ 18,000 B with P3 (P3_ROOM: snap JSON and picture together); Photo Frame record ≤ 8,000 / 12,288 / 18,432 B — all
  UTF-8 bytes; the `data/*_v1` tables.
- Capture: `raymath` (vectors, rayBox, cell exits), `reach` (ray length before an unloaded chunk), `capture_plan` (0.2.1's
  core; since 0.3 it shoots only with PHOTO_CORE "plan"; createCapture/stepCapture over a Dimension-shaped adapter: F23
  hop rules, glass/water layers, entity boxes, light,
  header counters; v0.2: the optimizations O1–O6, bit-exact with the v0.1 core kept frozen in
  tests/e2e/scripts/e2e_capture_plan_v01.js, and three rules that are each off = v0.1 exactly — `plantPass` (thin
  plants see-through by a hash per texel column against cover 0.3 / 0.4 / 0.55; NOT_THIN keeps bushy and flat plants
  opaque; PLANT_NEAR 1 block is always passed), `mobModels` (`mobmodels`: box models of 20 common mobs + aliases,
  turned by body yaw, scaled to the AABB; only for a mob ≥ MODEL_MIN_ROWS 4 picture rows tall, smaller ones stay one
  box), `adaptive` (grid first, equal neighbours copied; entity rectangles always traced; from ADAPTIVE_MIN_W 120);
  a fourth, `ownBlocks`, is switched on by engine/capture_world.js CAPTURE_OWN_BLOCKS (off = v0.1): the Darkroom Table
  and the Photo Frame in ALBEDO entries nearest their textures (OWN_BLOCK_COLORS: table sides 26, top 65; the frame by
  its `filmcam:pic` state 21 / 64 / 80 / 84 / 46, else 64 — recomputed from the PNGs by capture_rules.test); a fifth,
  `biomeTints`, by CAPTURE_BIOME_TINTS (off = v0.1; no owner question, so neither is a CAPTURE_RULES entry), with the
  CaptureWorld adapter's optional `tintAt(location)` → {typeId, tinted}: GROUND_TINTED plants (tall grass, large fern,
  bush, sugar cane) take the grass tint of the ground under them, read once per plant cell — never their own map_color
  (none on 1.26.66.1, the untinted plant colour on 1.26.70.3, F79), else PLAINS_GRASS_TINT; birch and spruce leaves
  read their map_color tint (TINTED_LEAVES); every tinted leaf takes the tint-ramp entry nearest its
  tintedColor and carries LEAF_FACES (east/west struck faces stored with the north/south code); the grass sprites (short grass, fern and those four) are shaded like the ground (face Up); a biome tint
  seen through water is darkened by develop's TINT_TEXTURE BEFORE the water is mixed in (F80)); a sixth, `materials`, by
  CAPTURE_MATERIALS (0.2.1, the materials calibration F110–F117; off = 0.2.0 bit-exact; builds on biomeTints): each thing
  stored as the [ALBEDO_V1 entry, face code] whose colour as develop draws it (`textureColor`: MAP_TEXTURE, TINT_TEXTURE;
  FACE_SHADE) comes nearest the game's — `nearestMaterial`: the least CIELAB ΔE76 on the 16 levels + a quarter of it
  before them, any entry 1–223 but 62–63 (dye and mob colours too); the face code only shades. MATERIAL_BLOCKS: the 22
  measured blocks a shared map colour still misses (terracotta 10, bricks 10, hay 77, diorite 3, iron 178, the redstone
  block 174, white / orange / blue / brown / red wool and white, orange and light blue concrete, dirt and coarse dirt
  200, mud, netherrack, smooth stone, the bookshelf's sides, the crafting table, the grass block's dirt-like sides 34 and
  dirt bottom; with their slabs, stairs, walls and carpets), [top, side, bottom] by the face struck; SAND_FACES (sand's
  sides shaded flatter, F110); PLANT_COLORS: a flower's hit `from` blocks or more above its foot (a double plant's upper
  half counts from 1 — the block under it is the same plant, read once per cell through tintAt) takes the head, a lower
  one the stem; one colour for the rest; sugar cane its ground's tint × REEDS_TEXTURE; a tinted leaf the pick nearest
  tint × LEAF_TEXTURE (its kind) × LEAF_SHADE (up 1, N/S 0.8, E/W 0.68, down 0.7) among those green at the light its
  word stores (`greenAt`: develop's brightness and warm tint on the levels, in the frame's light and under the haze of the
  word's depth code — params.sky, the header's fields, through develop.js dayLight/lightFactors and core/sky.js
  skyEnv/fogFraction; its green flags kept per job then, PickLight, by light and hazed depth code; none green under the
  haze (its share near 1): green at the light alone — the word's own light read first and reused; kept per job by tint,
  kind, face, light and hazed depth code (hazeKey), per cell by the face code; under a water
  surface or behind a tinting glass its daylight pick, DAYLIGHT_PICK (green at FULL_LIGHT in full daylight), goes into the
  mix); cherry (kept pink) and pale oak LEAF_COLORS; the
  azaleas the same way from their own faces (GREEN_LEAVES: the game's top, N/S and E/W, the bottom 0.70 of the top —
  `greenLeafPick`, kept per job by kind, face and light, per type by the face code); under a water surface (a dry eye;
  throughLayersMat) the colour develop would give in the open, shaded as struck, mixed with the game's water colour
  (waterColor: WATER_HSV on the map_color tint) by surfaceMix (WATER_SURFACE_MIX 0.8 → 1 at WATER_DEPTH), stored as the
  nearest mixable entry with the water flag and the SURFACE's face code and light; the water itself the nearest mixable
  entry to waterColor; behind a tinting glass alone the [entry, code] develop draws nearest texture × glass for that
  kind of word (cached per job by kind, word and face code: an ENTITY's own colour × FACE_SHADE_V020 among entity-drawn
  candidates — never a block's MAP_TEXTURE or shades); the rule is off for an eye under water (createCapture: the probe
  path's frames are 0.2.0's, no shutter is raised in water, F116). No extra ray, and per traced pixel the same light
  lookups as without it — but with adaptive sampling (on in production) the rule's other words can change which pixels
  are copied (a rich 160×120 scene: 8,875 against 8,873 casts), and a word under a water surface takes the surface's light
  cell, not its own (the same number of light calls, a few other cells read). engine/capture_engine.js's install builds the
  rule's candidate tables (warmMaterials) 20 ticks later (engine/capture_world.js scheduleWarmup, WARM_DELAY_TICKS), so
  no capture builds one inside a pixel's step (engine_capture.test.mjs: the call, its delay and every table it builds —
  core/capture_plan.js __materials, tests only).
  `queue` (job queue ≤ 16, up to 3 captures AND 1 development per player (perKind), runSlice with the ms budget, the
  pacer 20 → 10 → 5 ms; **captures before developments**: a free slot goes to the oldest waiting capture, a running
  development is set aside at a tick boundary for a waiting capture and resumed when none waits (its start() runs
  once, job.data keeps its work); the invariant: no development starts or continues while a capture enqueued BEFORE it
  is unreleased (waiting, active or parked); the starving bound: DEVELOP_PATIENCE_TICKS 240 aside since its last stretch
  of DEVELOP_TURN_TICKS 60 earn a development a 60-tick turn, only before LATER captures (0.2.1: 120 and 20); the watchdog:
  400 ticks WITHOUT work or 2400 PER FRAME of holding the slot (`units`: a development's frames, 1 for a capture) — a
  set-aside development is not aged and its stretches aside are left out of its age; a step may answer { rays, work }: one
  that casts nothing but weighs says how much).
- Develop: `develop` (the W1 and R1 frames of every version, 0.3's too; a film F1 is `core/photo`'s, below. B/W, colour,
  night, IR, negative → **true-colour codes**: 0–4095 = rgb444 on 16 perceptual
  levels round(255·(k/15)^1.5), 4096–4351 = 256 greys for B/W; no dither, no grain; a negative inverts each channel
  before quantizing; the word memo develops each distinct pixel word once; a block word with the foliage flag, an
  albedo in ALBEDO_V1's tint ramp (64–127) and NO water flag is developed at TINT_TEXTURE × its albedo per channel
  ((0.519, 0.567, 0.5) since 0.2.1's fix round — the game's daylight grass over the entry; 0.2.0's one factor 0.55 is
  TINT_TEXTURE_V020, DEVELOP_V020's and the capture's biomeTints path's under water) — the game draws texture × tint,
  the capture stores the tint: retail grass (82,105,51) where the ramp entry gives (158,186,102), F80 — so every frame
  developed now, the beta's v0.1 frames too, gets the game's greens; a word seen through water
  holds the capture's mix and develops as captured; `{tintTexture: 1}` = before the calibration; since 0.2.1 (the
  materials calibration, F110–F111) a BLOCK word's faces are shaded FACE_SHADE up 1 / N/S 0.8 / E/W 0.6 / down 0.5 — the
  game's — while entity words keep 0.2.0's FACE_SHADE_V020 (E/W 0.65; no mob measured), and a block word of one of the 20
  map-colour entries of MAP_TEXTURE (stone 11, oak 13, sand 2, the wool/concrete dyes 16–19, 21–27, …), not emissive and
  not seen through water, develops at MAP_TEXTURE[entry] × its albedo per channel: the measured texture colour of that
  entry's blocks ÷ its map colour (tests/unit/develop.test.mjs recomputes each from tests/unit/retail_calib.mjs);
  a haze word just above the horizon (0 < dy ≤ HAZE_SKY_MAX_DY, the capture's SKY_MIN_DY band) develops as the sky
  along its ray (its sun, moon and halos over the fog's colour; developRows develops haze per pixel then, ctx.hazeSky);
  a haze word below the horizon develops as the frame's ground (groundOf: frameGround's one height — the far top faces'
  vote, ≥ GROUND_REF_SHARE of the median haze reach away — and its most common far top face, lit once, hazed at the flat
  distance along the haze's own ray, never nearer than its depth code allows; past TERRAIN_EDGE across the ground the sky
  along its ray, F126; bindFrame finds it once per frame —
  developRows binds, in the first row's step: node --jitless 1.0–1.7 ms —; `{ hazeGround: false }` and DEVELOP_V020 keep
  the fog below the horizon);
  `textureColor(albedo, flags)` is that colour before light and shade, the capture's materials rule chooses entries by
  it; `DEVELOP_V020` = { faceShade: FACE_SHADE_V020, mapTexture: null } develops the blocks as 0.2.0 did (with
  tintTexture 1 as v0.1.2 did) under today's sky — core/sky.js keeps no 0.2.0 sky —: the goldens under it are
  GOLDEN_V020); since the 0.2.1 fix round the frame's light (dayLight, F122): a lit word's brightness b(L) per channel ×
  the frame's factors (DAY_LIGHT by the sun's height — the game's plains grass at 15 evening tods, the morning their
  mirror — and WEATHER_LIGHT for rain and thunder, over b(openSkyLevel): Minecraft's 15 − floor((1 − b·w)·11)), FULL_DAY
  (unchanged arithmetic) in full clear daylight, the Nether and the End; a word with block light over the sky's takes per
  channel the brighter of its warm-tinted block light and b(S) × the factors, one with S = 0 its block light alone
  (lightFactors); the night and IR processes
  keep develop's light alone; DEVELOP_V020 adds `dayLight: false`), `sky` (sky/haze
  colours by time, weather, dimension, and since v0.2.1 by the VIEW — re-fitted to 310 retail poses, F100–F108, the
  model within ~0.3 ΔE76 of the game's sky; skyEnv(header) computes everything once per frame, the view from the
  header's yaw and pitch exactly as develop.js casts the rays, so develop.js knows nothing of it: Minecraft's sky
  brightness b = clamp(2·sunY + 0.5, 0, 1) scales SKY_COLOURS (clear: zenith (120.8,167.3,255), horizon (170,209,254);
  rain greys 127.2 over 102, thunder 51 over 102), the horizon keeping HORIZON_FLOOR (0.06, 0.06, 0.09) at night; the
  gradient is a sky plane: the horizon colour to SKY_PLANE_DEG 7.65°, then the zenith's share 1 − tan 7.65°/tan e
  (FLAT_SKY_AT_LEVEL_VIEW: none at a header pitch of exactly 0, as the game); clear weather only: the horizon takes
  Minecraft's sunrise colour by its alpha × cos⁴(θ/2) and the whole sky AND the haze lose the view offset
  VIEW_OFFSET_SCALE 255 × max(0, cos θ − VIEW_OFFSET_COS 0.8) (51 facing the sun, none from 36.9°, faded with the sun
  between VIEW_OFFSET_SUN_DEG −0.9° and +0.3°), θ = the angle between the picture's centre ray and the sun (the zoom —
  1× and 2× measured, the telephoto not — and where the sun lies in the frame do not matter); the sun a white SQUARE on
  the celestial curve (drawn while its centre is above the true horizon, its halo always — the moon's alike, F127),
  SUN_HALF_DEG 4.83 (9.66° across) facing the view and × cos^BODY_SHRINK_POW 1.28 of θ off it (bodyHalf: 8.6° at θ 24),
  with the halo table SUN_HALO (per 1° of ψ from its centre: red and green add cRG + mRG·offset, blue cB + mB·offset,
  out to SUN_HALO_END_DEG 21.5°: the offset taken back near the sun and a glow added, at every time of day); the full
  moon a 4.9° square (MOON_HALF_DEG 2.45, shrinking alike) of the game's 8×8 texels ADDED to the sky as the game blends
  it (MOON_FACE, MOON_TEXELS: at dusk and dawn the light texels clip to white, F108; other phases added × moonIllumination,
  not measured) with MOON_HALO_ADD (16,23,40) fading to MOON_HALO_END_DEG 9°; no stars; the haze (env.fog) = the frame's
  horizon colour less the offset (in rain and thunder the grey rain horizon; under water the blue water fog, its day
  level the sky brightness × WATER_DAY_LIGHT of the weather), from FOG_RANGES — the game's own fog, radial: the Overworld
  in clear weather 76 → 112 blocks, in rain and thunder 26 → 80 with a dry eye (under water the clear range), F106; the
  16 levels leave a few contour bands, on purpose — and are the sky's remaining error where it was measured, F107),
  `glyphs` (a picture = glyphs U+E200 + code on pages E2–F1, greys on F2; since 0.3 CODE_COUNT 5,888 with the added colours
  on F3, F4, F6, F7 and F8 — codes 4864–5119, page F5, are v0.1's and no code; PICTURE_SCALES by width — every picture is
  192 GUI px wide; tiers **fine and text**, a stored 'simple' reads as fine), `caption` (caption lines, lore, biome
  keys).
- Viewfinder: `viewfinder` (reducer: raise/lower/zoom/mode, dueChecks), `marker` (write-ahead player marker,
  restoreIfStale plan), `press` (press router for every item kind, debounce), `standing` (canRaise refusals, drift;
  v0.2: a Creative flyer may raise — never gliding or falling),
  `inputmap` (joystick edges), `zoom` (ladder, FOV, telephoto k/N), `nv_policy` (613-tick signature, theirs/ours),
  `thermal` (v0.2: every marker on the eye→target line with its size by angle; clear sight → at min(distance, 16);
  hidden → on the occluder's near face, only ≤ XRAY_RANGE 28 blocks away through an occluder at most XRAY_SPAN 3 THICK,
  at 75 % brightness — occluderThickness = the occluded span on the line (the far surface from a reverse ray, cached
  per candidate as a plane: farOn) × max(the cosine to the near face's normal, XRAY_COS_MIN 0.5): within 60° of
  square-on a wall's own thickness, more grazing half the stone along the line (the span along the line made every
  3-thick wall hide, F74); WATER counts as a wall by the same rule: for a candidate the engine reads `isInWater`, each
  aim walks the water cells back toward the eye (waterWalk over getBlock: liquid or waterlogged, ≤ WATER_WALK_MAX 6
  blocks; the line-of-sight ray passes water, F75), the water's entry is the near face — a mob under a little water
  shows dimmed, under deep water hidden, water alone thicker than XRAY_SPAN costs no ray; the walks have their own
  budget, WATER_READ_BUDGET 240 reads per viewer per emission (a walk that does not fit waits, first in line; not in
  the backoff demand); not seen: water elsewhere on a line (a waterfall before a mob on land), and a block before the
  water (a window, leaves) counts the air between; far mobs one blob; players like mobs but not through walls or water
  while sneaking, invisible never; candidates = the nearest IN VIEW (`nearestInCone` over PREFILTER_MAX 80),
  ≤ CANDIDATE_MAX 40 (= RAY_BUDGET); an emission first gives EVERY candidate one aim (its middle point, the least
  recently served first: `served` per viewer), then the near candidates' other points, nearest first, with what is
  left (24 cows ahead used to starve 4 behind them); ≤ 40 rays and 48 spawns per viewer per emission, 160 per tick, a
  10-tick occluder cache; the large types of engine/entities.js LARGE_TYPES — the ender dragon — are asked for by type
  and keep their reach as the cone margin; a wide box (half-side over WIDE_EXTENT 2.5) puts its near points around the
  box point nearest the view axis (focusOf), a far one whose centre is outside the picture's own cone
  (pictureHalfAngle) gets one marker there, and a wide box with no point in the cone costs no ray; hot blocks: the
  16×12 ray grid once a second, shifted each second by a quarter cell (HOT_JITTER, 4 offsets), a hot block kept
  HOT_KEEP_CYCLES 4 cycles while getBlock still reads it there and it is in the picture (a 2×2 pool 8–10 blocks out is
  found within 4 s); fire, which no ray strikes (F76), is read in the cell in front of each struck face; a full hot
  block's marker sits HOT_LIFT 0.45 over its struck face's centre (the whole disc shows), a small one's
  (SMALL_HOT_TYPES: fire, torches, lanterns, campfires, end rod …) on the grid ray's line of sight HOT_LIFT in front
  of its cell),
  `actionbar` (arbiter), `ui_codes` (title codes, picture markers per width).
- World: `film_store` (world film store over a KV adapter {get, set(k, undefined)=delete, ids}: index, caps 192/96
  frames and — v0.2 — a byte budget of 5,116,800 B world-wide / half per photographer, records in parts,
  reservations, sightings, prune; a roll record this version cannot read — a newer version's, a damaged one — is never
  written or deleted: the roll is indexed OPAQUE, its frames count in the world caps (frames and bytes) but in no
  photographer's share, it is never pruned, listed by /filmcam:prune or counted unseen, its frames read, view and
  develop like any, a camera on that roll stores new frames under it, deleteRoll keeps the record; the load log names
  such records 'kept as they are'), `item_data` (camera / film / snapshot item data; v0.2 `CamFilm.dev` / `FilmData.dev`
  = the frames already developed, absent when none; every camera write spreads the parsed data), `darkroom` (plans,
  costs, develop-then-commit), `frames` (Photo Frame records,
  commitFrame incl. pop, caps 128/32, vanilla-frame rule), `settings` (registry `filmcam:settings` v1),
  `guide_content` (Camera Handbook pages from the code tables).
Engine (P3–P5, 2026-12-13; contract `docs/engine-plan.md`): main.js installs the foundation, then the areas in a
fixed order; each area fills its ENGINE functions with implement() and talks to the others only through ENGINE and
ctx. One press router (press_engine) turns itemUse / before.playerInteractWithBlock / Entity into raise, shutter,
menu, negatives, viewer, book, table and frame actions; one work queue (≤ 16 jobs, ≤ 3 captures + 1 development per
player, captures first: a running development is set aside for them) runs every job,
captures and since 0.3 developments too, at 20 ms per tick — backing off to 10 / 5 after a tick over 60 ms and back up after 20 fast ticks, 5 at captureLoad light —; its watchdog releases a job after 400 ticks WITHOUT work or 2400
ticks per frame after activation; world data goes through the KV adapters into the film store (`filmcam:fr|<roll>|<i>[|<k>]`)
and the frame records. Measured on emulated BDS 1.26.66.1 in v0.2 (160×120): a photo of the stage scene 0.40–0.46 s
of script time over 19–22 ticks at 20 TPS (v0.1, 80×60 at 5 ms: 0.35–0.66 s over 62–94 ticks); developing one
160×120 picture 28–56 ms by process (IR 2), P2 encode 8–11 ms, decode 2–3, glyph body 4–6. **The viewers' lane** (0.3;
viewer_flow.js, outside the queue): negatives and P3 pictures are made in ONE list for all players, first come first served,
one job at a time, LANE_MS 20 ms a tick while the work queue is idle, 10 while it works, 5 at captureLoad light; after 10
ticks the waiting player reads a percentage (NEGATIVE_STEPS 1747, OPENING_STEPS 105: just over the most steps any of the
fixture's 25 films takes, engine_viewer.test); one negative a player is made ahead, only while the queue is idle and after
every picture somebody waits for; the cache holds glyph texts only, 32 entries and at most 8 × 43,200 pixels.
**The new drawing (0.3; `docs/v0.3-PLAN.md`):** `engine/capture_world.js` PHOTO_CORE "photo" shoots films with `core/photo`;
"plan" is the way back: 0.2.1's core and R1 frames. It switches the shutter only: a stored frame develops by its own prefix, so
films shot before a switch stay readable. The shot (`capture.js`, one path without rule switches): mobs are counted in the
pixel's own step and their rectangles always traced; at most 12 casts a pixel, and over the whole picture 0.5
passes a pixel through thin things (past them a ray leaves those out) and 1.25 casts (past them only the grid and the mobs'
rectangles are traced, the rest copied); the film's text is written in steps in the same job (`filmRecordSteps`), and a
film over its room loses its farthest thin things and mobs. The header names its setting (`set`, append-only ids: a film is developed
as it was shot, an unknown id is unreadable), and the rays take the header's own rounded pose (4 decimals): the hit points
are computed again from it. `draw.js` developSteps yields small steps; compose gives every drawn thing the capture's heat
(LIGHT for hot blocks, ORGANIC for what grows, else AMBIENT, mobs BODY; thinHeat in blocks.js). `processes.js`: colour; B/W in 65 of
the 256 greys (GREY_STEP 4); night, in 14 greens (GREENS, see The look), whose land fades into the sky behind it; infrared, whose far land takes the mean heat
around it (LAND_FROM 0.15, LAND_WHOLE 0.4 block a pixel, HEAT_CELLS 18, HEAT_BAND 2); the negative. Behind the water
stands what the capture struck there, a mob or a thin thing in it too: `raster.js` lets them show down to the bed (24 blocks,
PHOTO_WATER, where none was found), and `compose.js` paints them through the water's surface; infrared shows them through at
most 8 blocks of water along the ray (`processes.js` IR_WATER, handed on as `deep`). `enlarge.js` knows the sky by its
kind, never by its number: a film read from its text has it anywhere in its list. The ladder of `picture_text.js` gives the
last steps more of the room (SHARE 0.8, then 0.9 and 1) before it cuts a picture into cells: no film of the fixture is cut, in
no process. **Nothing finished points at itself** (an engine that counts references keeps a ring until its collector for them runs):
`endCapture` when a shot is done, begun again without far land or let go; `draw.js` ends compose in a `finally`, so whoever drops a
development half way must `return()` its generator (the table's released(), the lane's putAway). A ring may close in a function:
the painters hold compose's drawing, so endCompose also drops the two states it made for itself (`under`, `lamp`). The warm-up (tables, then
pattern tiles) starts 20 ticks after the install, 5 ms a tick, never in a tick with a job queued. A development's
percentage is 90 % drawing and 10 % text; the snapshot items are made before the dyes are taken; a damaged film is logged and
kept. `/filmcam:status` 'Last photo' reads `ENGINE.capture.status()` { shotMs, shotTicks, filmMs } and
`ENGINE.darkroom.status()` { developMs, developTicks }; `/filmcam:inspect` names the formats (F1, P3). Measured in the areas'
trial merge (emulated BDS 1.26.66.1, the E2E stage): a shot 265–308 ms over 14–16 ticks and its film text 9–14 ms; a colour
development 543–576 ms and its text 51–53, about 30 ticks (B/W 434–479, night 579–632, IR 175–218), a negative 252–274 ms;
twelve frames 354–362 ticks, their snapshots 244,670 B in 15 packets at the commit (0.2.1: 49,691 B). Under nonstop shooting
(a node model) one frame is ready after about 15 s and twelve after about 153 s (0.2.1: 23.5 and 240), and a capture may
wait up to 3 s for a development's turn.
**Far land (0.3; `docs/v0.3-DESIGN.md`, decision 7 D; facts F158–F197):** in a clear Overworld with a dry eye and 'Capture
load' not Light (`core/far_read.js` farRefusal) a picture's rays go to FAR_REACH 108 (`core/reach.js`; every other picture
and every other caller keeps REACH_MAX 96), and `engine/far_reader.js` createFarLand stands around the shipped CaptureWorld
adapter: a chunk column that does not tick is in memory if one ray down it hits (F190), a hit there names its cell and
nothing else, and type, states (`hit.block.permutation`), name and waterlogging come from an in-memory copy of its chunk
section with ONE SPARE CELL on every side (F180: half a bed at the edge of a box copies as air, and so does land that is
not loaded), at most FAR_SECTIONS_MAX 96 a picture. The new drawing also asks what stands beside a struck block (`blockAt`,
in both adapters: air is an answer, `undefined` means not known): for a neighbour no copy is started past FAR_NEIGHBOUR_MAX 80,
and a refused one marks its own section only. No ticking area, nothing woken, nothing written into the world, no
setting, no mark in the frame. The core (`capture_plan`) knows none of it. The rules that keep it safe: "air" where a ray
hit is never believed (one more copy, then a throw = haze; `undefined` is no doubt but a structure void, the one block a copy
leaves out: a stand-in the core looks through, neither read nor lost); the first refused copy for a struck block ends the
copying; nothing read at all
(farVerdict "error") = the picture starts again as before 0.3 (nearCapture); no far call in the shutter's tick; the copies
are deleted before the frame is encoded and in `released` (done, error, cancel, watchdog), a 6000-tick timer and the first
far picture of a script instance take what is left (only names under FAR_COPY_PREFIX). A copy has no map_color: the biome
tint is borrowed (createTintMemory: the nearest reading in ticking land, taken before the first ray; else the last a ray
brought; else the plains'; its constants are the game's bytes / 255, compared on the server by e2e_far.js), and so is the
map_color of a block outside the colour table (another add-on's: the last reading of its type, kept in the capture area from
picture to picture, one answer a picture; a type never read awake is the core's mid-grey). Two cures
came with it: a clean miss read past HAZE_FAR_PAST 96 is stored as FAR_HAZE_WORD (depth code 31) and develops as the sky
along its ray or the fog, never as the frame's guessed ground (develop.js), and `rayLight` (CAPTURE_RAY_LIGHT): a face
whose own light cell reads 0 / 0 takes the light of the cell the ray came through. Words of a picture without far land are
0.2.1's but for the second cure; frames of 0.2.1 and before hold no code 31 and develop as they did. The status page and
the console line (`capture.farStatus`) say with / without / the last one's word (farVerdict; where no ray met sleeping land
and none ended early the picture's words decide: far with a block at depth code 28 or deeper, 68 blocks, else "nothing far in
view"), and for the reader how far land is in memory in the direction they face.
**The look (0.3.1 and 0.3.2, both 2026-12-25; judged by eye in 22 pairs of game and photo).** Patterns are our own procedural painters with the character of the game's (size,
direction, contrast, rhythm of the marks): never a texel grid copied from a game file or a screenshot (photo_patterns.test guards it). 86 tiles.
**Marks are never larger than on the real block**, and a tile is read in one of three ways (`tiles.js`, `patterns.js`). Walls and boards, bark, lawn and broad leaves
(AVERAGED: one cell a pixel lost their upright joints, halved their dashes, drew streaks or salt and pepper) are averaged over exactly what the pixel covers (`over`; a crown's leaves `crown`, see Leaves), near by one
crisp texel; GRAINS gives lawn, bark and planks some contrast back and puts their tones in steps, for the snapshot's length (a crown's: Leaves).
What is given back goes by the texels really read, and a box as long as the block gets none, or stripes run over a lawn to the horizon (lawn 1.5 / 1.7:
at 1.9 it is too strong at night and in forests). From MARKS_FROM 2.5 texels a pixel on (the mean of the pixel's two sides: about 24 blocks, nearer on a face seen from its edge) a crown has a grain instead (`grain`): cells about a pixel wide on the
block's own rows, 5/16 light, 5/16 dark, strewn by a hash of their place, weaker with distance (MARK), gone at MARK_END 11. In the game's picture made as small, a far leaf is no more like its neighbour than any
other: marks two pixels wide were camouflage, an average over so many texels is one flat tone (on a side seen almost from its edge a flat patch beside the textured front: the oak in farm-rain). A picture of one block (FIXED: a table, a chest, our own two blocks) is averaged too, but gives way to its mean from 14 blocks
on, a birch's dashes from about 45 (FADE_BIRCH). Any other material (earth, stone, wool, needles) is kept in 25 sizes (1 to 16 texels a cell each way; five tones as drawn, three in the coarser ones) and a pixel takes ONE cell of
the size nearest to what it covers (`seek`): marks about a pixel wide on the block's own rows, which also packs well. A brick wall is ruled from one texel a pixel on (`wall`): a pixel is
joint or brick, and a joint is one unbroken level row of pixels, up to 8/3 texels a pixel; averaged, the courses came apart into salt and pepper. Past SHADED a joint also has less red (RULED_RED 0.4): with as much as the brick's, bricks fell on a dark brown code and joints on an orange one. It takes the texels a pixel goes on from the
rays beside it (`pitch`): by its width alone lines doubled or were lost. Upright joints stand while a course is two pixels high and a brick three long; farther off every second joint alone is left, a
level line (FAINT 0.15, with FAINT_RED 0.2 less red), from 7 on none. At 0.05 line and brick fell on one brown code in rain and at dusk, and a roof lost its courses and its red; up to 0.12 only a part of the roof had lines; from 0.16 on they are two greens apart in
night vision; whole bricks in two tones were blotches. Check farm-rain and farm-sunset, and both films developed in night vision. While a brick is two pixels high its lower half is darker (SHADE), or a roof close by is a flat red with cracks in it. A lawn's cells are mirrored and turned by a hash mixed twice
(`lies`): mixed once, streaks ran to the horizon. Cloth and stone lie, some posts stand (SHAPES: name a new tile there if its marks have a direction). The contrast falls with the
texels a pixel covers, by tables measured on the game's screens: FALL, FALL_GROUND (sand), FALL_LUMPS (cobble), FALL_HILL (earth and stone: gone at four texels a pixel, there a hill's
steps are what the eye reads), FALL_LEAF (spruce close by no stronger than 0.75). The palette is coarse: a mark weaker than its step vanishes, a stronger one falls on another hue (yellow, red and blue wool and birch planks have
their own tiles or strengths for that; yellow's stitches differ almost only in green and blue, as the game's do; blue's go down to the next blue one after the other, or a shaded wall has
a hard edge across the block; a board is two tones that share a colour and a few streaks, with every texel of its joint darker than those, or the line breaks), and a dark blue takes no added code of another hue (`palette.js`: blue wool in shade turned to the water's teal).
**Leaves** (the near ones anew in 0.3.3, measured on the game's own views at 2x zoom, where a texel is two pixels): a birch, `sprigs`, is a fine even lattice of single leaves and gaps (`tiles.js` strewn: a texel is no more like the one
beside it than like any other, 0.0, unlike the one two further on, -0.2, a little like those aslant; 6 texels of 16 are gaps, nearly black); an oak and the like, `foliage`, clumps lit on top over dark gaps (CLUMPS, every texel a little off its clump's tone;
4 of 16 gaps). 0.3.2 drew both as flat clumps of three and four texels: camouflage patches on a birch at 2x zoom (the judge of its walk), blotches on an oak. Drawn like the birch, an oak lost its slanting weave and was plain noise (scored against the game in six places:
clumps win). What 0.3.2 found still holds where nothing breaks the lattice: an even weave of single leaves reads as cloth. A flat wall of birch leaves 6 to 10 blocks off, or a birch hedge seen along, is an even slanting weave again (seen on made-up walls; the game's own wall of leaves repeats one texture block by block); a crown, with its light and shade and its blocks' edges, is not. Vines, azaleas, glow lichen, hanging roots and moss wear `foliage` as a plain coat (`families.js`; read by `over` with GRAINS, not by `crown`): they changed with the tile, 0.24 of their mean near by as before and 0.19 where it was 0.22 fifteen blocks off; no scene of the 22 has one, they were looked at on made-up walls only. Both tiles are in WHOLE STEPS (LEAVES: lists of tones that add up to nothing, handed out by rank, `dealt`, in every square of four texels, a birch, or over the tile, an oak: no hole in a crown, no blotch), and `patterns.js` crown reads them:
the mean over exactly the box a pixel covers, LEAF_WIDE 1.25 times as wide each way, HOWEVER SMALL the box (a leaf seen large has soft edges, as in the game's picture made small: one crisp texel was hard squares), put in the tile's own steps, so a pixel
between a leaf and a gap costs the snapshot no new colour: every step up to a box of LEAF_FINE a quarter texel (half a texel each way: where a texel is two pixels wide and more, 2x zoom or five blocks off), every other one beyond it (with all, a forest took 1,000 signs more; kept up to a box of 0.8 texels, seven blocks off, 0.3.3's first try, a crown that FILLS the picture took three times 0.3.2's signs, 15,500 to 17,100 where a texel is a pixel and a half to two, and the ladder made it simpler, in black and white six frames of a set: the 22 scenes have no such frame, so judge the tone steps by one too, photo_draw.test 'a crown that fills the picture'. Now such a frame takes up to 14,400 signs in colour, 14,600 in black and white, where 0.3.2's own worst took 14,600 and 14,750, a birch nine blocks off; at 2x zoom the eye sees no difference), three tones from LEAF_THREE 2.7 on (a dozen blocks:
a fourth is a dot, and with five the woods of water-low took a tenth of the picture). Near by a birch is as strong as the game's and an oak a fifth stronger, on purpose: CROWNS names it as 1.4 times the family's contrast for a birch, 1.33 for an oak (0.45 and 0.40 of the mean, 0.32 and 0.33 at a texel a pixel; the game's birch
0.43 at 2x zoom and 0.30 at a texel a pixel, its oak 0.33 at two thirds of a texel a pixel and 0.27 at one: an oak's clumps go from pixel to pixel by the game's step only where they stray more than the game's leaves; at 1.45 farm-sunset was worse); the family's own (.32, .3 in `families.js`) stays what the far grain is built on, MARK. LEAF_FALL, 0.85 and 0.8, is how strong the three tones are in their two stretches, from a dozen blocks to LEAF_LAST (17 blocks) and from there to the grain: the light tone 0.29 and 0.27 over the crown's mean, the dark one as much under it (the stretch before them, every other step, is not weakened: at 0.92 an oak a dozen blocks off went from pixel to pixel by two thirds of the game's step). The two numbers stay close together: with 0.95 and 0.65 (0.3.3's first try: no ring where the grain begins) a crown 17 to 24 blocks off was nearly plain, 0.6 of the game's contrast and 0.4 of its step from pixel to pixel, beside a speckled one 13 blocks off (water-low; the game's two stray alike, by 0.24 and 0.22 of their mean). And the first stays under 0.9: over a daylight leaf's green the palette's codes lie far apart, so a light tone a third over the mean fell on a code half as light again on many a crown, pale specks where the game's lightest leaves are a quarter lighter than the rest (water-low 13 blocks off: L* 36 against the game's 31; now 31). THE PALETTE DECIDES HOW STRONG SO FEW TONES COME OUT: a few percent of strength are a whole code on one crown and nothing on the next, so judge such a number on several crowns in different light (water-low's two, cane-pond, trees-near, cane-2x), never on one, and on the picture, not on the painter's numbers. Now the two crowns of water-low side by side, 13 and 18 to 24 blocks off, both stray by 0.85 of the game's (0.3.2: 0.75 and 0.91) and go from pixel to pixel by 0.76 and 0.63 of its step (0.3.2: 0.52 and 0.61); cane-pond's by 0.82 and 0.69 (0.3.2: 0.85 and 0.70): about 0.3.2's strength in a finer grain, for 36 signs more than 0.3.2 in water-low (16,118: LEAF_FALL's second number at 0.65 gives 70 back, and the plain crowns with them). The strength falls by a sixth where the grain begins, about as in 0.3.2 (photo_patterns.test: no more than a fifth). Tried: one even fall from 0.85, two texels a pixel wide, to 0.65 at the grain, which leaves no ring: 20 to 30 signs more in water-low, and its far crown weaker again. CROWNS also gives back
what a tile loses when many texels run into one pixel, a birch's lattice more than an oak's clumps, and from 1.25 to 2 texels a pixel the box widens to 1.8 (LEAF_WIDER): with 1.25 throughout the woods of water-low took 220 signs more. Never turned
upside down: moved and mirrored by the block's hash. Spruce a weave, `needles`, one cell a pixel as before;
a middling green, not dark with light leaves on it; the seeds are picked: no level or upright run of light longer than five texels, of dark than four, a birch's three to nine gaps in any square of four texels, neighbours as alike as the game's (search with the painters themselves, screen with
photo_patterns.test: with another generator the seed is of a tile nobody draws). When touching it, look at trees-2x and trees-near beside the game, at forest and cane-2x for the oak, at water-low for its bytes and for its two crowns side by side, and at a picture FULL of leaves, which the 22 lack, for its bytes and its time (the snapshot's bytes, below). LEAVES_LIT and NEEDLES_LIT (`air.js`) correct a leaf's light by direction, measured beside the game; they sit in `factors`, not in the
base colour, which tests pin to the calibration. **Far crowns**: beyond `A.far` (about 35 blocks) the shot reads no corners, so `air.js` crownSteps gathers the leaf cells the picture saw and they shade each other
(cornersOf, shared with the bed); that shade is a crown's layers. Of a wide tier only the rim is seen, so a cell over or under a side face counts as leaf too if a seen leaf stands before it, up to CROWN_DEEP 3 cells toward the eye, along x and along z
(`within`; for a crown nearly straight ahead, CROWN_AHEAD, the front alone is enough; both numbers are `enlarge.js`'s since 0.3.3, whose walk takes a layer to go on by the same rule): without it a spruce has no dark gaps under its tiers. Not asked for tops: it darkened what lies open (lake-air). Up to pixels of CROWN_MEAN 0.6 blocks the shade runs over the face, dark at the foot,
beyond that the face has its mean. A darker rim where a far crown meets a nearer one was tried and is not visible. FAR_LEAVES is the fallback for the cheaper light and for negatives: these have no step to spare (NEGATIVE_STEPS in the tests). Plants are read once a pixel at every distance; sugar cane is two crossed sheets of four
flat stalks (`plants.js`), the one seen more from its edge darker from 0.7 to 1.1 texels a pixel on (`compose.js` GAPS: a clump's dark gaps), in the distance whole pixels (`threads`); a lily pad's notch turns by its place (checked on two pads only). Our own table and frame have pictures
of their own (the films of 0.3.0 do not know which picture hangs: 0). **Holes in near leaves** (`enlarge.js` holeSteps): up to about 27 blocks a leaf near the
crown's rim shows what the nearest pixel beside the crown saw farther away, none farther in than LONELY; what a ray saw through a crown and no pixel beside it did becomes
leaf again (one orange speck in a dark crown). Such a pixel carries `rec.edge` HOLE: its surface is a neighbour's, so bedSteps and lampSteps take no cell from it, and the
sun behind it is its glow, never the white disc. A trunk close behind shows more, up to BARK. Seen large (0.3.3: a texel more than a pixel and a third on its SHORTER side: 2x zoom or a few blocks off, on a face seen squarely) a hole is a slit, half its texel
(SLIT; upright in a spruce): whole texels were squares of two and three pixels where the game's holes are slivers. As much sky shows, in twice as many texels; of a trunk or wall close behind half as much (the game's: a tenth of a spruce block before a trunk). The shot's own
rays go through clumps of holes up to GAPS 3 texels wide: the leaf round such a gap is looked for that many texels OF THAT LEAF away on either side (`reachOf`: by the leaf's own distance, two of the capture's pixels at least, REACH 6 at most; where the nearest leaf of a picture makes it more than two, in fewer rows a step), and a finer ray takes ANY square of leaves that a pixel so near saw (leafRound): looked for two
pixels away and asked for its own block alone, half of a clump stayed open, white blotches of five pixels where a trunk stands behind a crown. Never by the nearest leaf of the whole picture (0.3.3's first try): with one leaf two blocks from the eye an opening up to eleven
pixels wide between far crowns of one row was a hole in THEM (the moon in it gone, the sun's disc cut in two, one far pixel alone in it a leaf), and a picture full of such openings took up to twice as long, with steps of 1.6 ms. And a finer ray of such a pixel that meets none of the
leaves seen round it passes the crown: it shows what the pixel saw and is NOT marked HOLE (0.3.2 marked it: in an opening one block wide 27 blocks off the sun's disc was a strip of glow). photo_draw.test 'an opening between two crowns' holds the three. **Far crowns' outlines (0.3.3)** (`enlarge.js` leafSteps, leafOf; from a finer pixel of CROWN_FROM 0.21 block on: about 33
blocks away, 22 in a negative; never a leaf with holes): out there a block is a pixel or two wide and the squares the rays met leave gaps, the side of a block whose front was met, a block the next ray but one met. A finer ray
in a gap took the sky or the nearest pixel: two notches in a far birch's top, hooks at the ends of a spruce's tiers, slanting outlines. So the leaf blocks that were met are kept by cell, and where the four squares tell nothing the
finer ray is walked through the cells, as hillOf walks through earth: round every distance at which one of the four met leaves, from NEARER 1 block before it to WALK 2 behind it (between two crowns one behind the other
nothing is walked), never past another thing's square. A block that was met is drawn whole,
with every side that shows (a side no ray met is a surface made for the picture, with the light of the pixel it is taken from), and from below or above a layer goes on behind its rim (CROWN_DEEP, CROWN_AHEAD): a tier's
underside. Not into a cell through which one of the four rays round the finer pixel went on (`thru`: a ray that was asked, PROOF): there the ground or the sky behind the crown's far rim was seen. Made-up woods in a valley,
seen from above (pitch 12 to 35, eight views, 35,034 pixels of far leaves): a leaf where none stands in 2,169 pixels by the squares, 2,505 with the rim alone, 2,142 with the proof (missing: 1,418 → 721); trees on pillars seen
from below (four views, 12,490): 158, 285, 232. Behind the far edge of a crown's underside a row a pixel or two thick stays: no ray goes through those cells (the rays of the eight pixels round the nearest one prove 7 pixels
more of the 2,142: not asked). **Beside a far crown the haze counts as the sky does, for the crown alone.** Where no leaf is on the finer ray the haze wins over a crown's own nearest pixel, as the true sky wins over
everything by the squares. Another thing that the nearest pixel met (a roof, a wall, a trunk: a whole or half block whose square the ray misses by no more than EDGE_ON) keeps the pixel, as it does without the tree. With
the haze winning over everything, as 0.3.3's first cut had it, a roof's corner beside a crown had a notch and a trunk was cut from its crown (village: three roof corners; made-up villages: a dozen pixels a view, now none).
Earth does not keep it: beside a crown a hill's top line is nearer the game cut by the squares (trees-far: by the nearest pixel it stands a pixel too high), and a hill has no straight edge for a notch to show in. Tried and
dropped: a block one of the four met drawn whole (the finer ray through its cube; a stair or a slab but for the half cubes another ray went through). Pixel by pixel that is right more often (made-up woods: trunk shown as sky
588 → 458, and no more trunk where none stands), but the pixel beside it lies in a square of four without a leaf and keeps to the nearest pixel: a brick stood alone over farm-rain's bush. What a
rule beside a crown gives another thing has to be what the squares give that thing one pixel further. **What the shot guessed** shows out there too: capture.js does not ask a pixel off its half grid whose grid neighbours met one surface, it copies. Where a pixel is a block wide,
such a leaf is a block of its own that no ray met, and between two tiers of a spruce it is wrong: a wide tier, a narrow one and a wide one were one lump (trees-far's left spruce, 72 blocks away: a spike). A guess stays (a far
hedge keeps whole) unless a ray that was asked, of one of the eight pixels round it, went on through its cell for PROOF 0.05 block or more. (Asked is told from the record, `copied`: a pixel off the half grid that holds the
surface of its grid neighbours counts as copied. One the shot copied by force, past its ceiling of casts, looks asked: with the ceiling lowered on purpose crowns grow fatter, without holes; none of the 22 films comes near
it.) A spruce's tiers stand about its trunk, so where one guess of a layer is found out,
that layer's other guesses within STEM 3 blocks of the nearest trunk in sight (and no more than CROWN_HIGH 12 over the highest bark of it that was met) go too, and the tier one block narrower stands in their place, less the
blocks a ray that was asked went through. Such a pixel shows what the walk finds, else the bare trunk where its own ray goes through it, else what a pixel of its row met behind it (LOOK 4 to each side). With no trunk in sight only
the proof counts. The rest is the shot's and stays: a tier with no ray through it, a trunk or a branch one pixel wide between two sky pixels of the half grid (its cure would be in capture.js: not to copy a far leaf or far bark
into a block of its own). Tried and dropped: counting a block as missed when a finer ray only clips it (slits of sky through a crown wherever a trunk or an unmet leaf stood behind); dropping the ends of a guessed layer by their
place on the screen (a wrong block stayed in slanting views), or whole layers without a trunk (a tree in slices); the record of the ray that proved a guess wrong as the pixel's own (the notches filled with leaf again); a side seen
from its edge going on a pixel past the block that was met (more than twice as many leaves where none stand). In the three made-up woods of photo_crowns.test, against what every finer ray meets (7,910 pixels of far leaves): missing
5.6 % → 3.3 %, a leaf where none stands 1.4 % → 0.4 %, the very side that stands there 88.4 % → 93.4 % (the finest setting 2.8 → 2.1, 2.3 → 0.3, 92.6 → 96.0; the cheaper 5.0 → 3.0, 1.8 → 0.6, 89.7 → 93.3); what is left are blocks no ray met.
Cost (node --jitless, the 22 poses, the least time of every step over seven runs, 0.3.2 and 0.3.3 in turn; one run on a loaded machine tells nothing): developments 1.4 % longer in all (3,698 → 3,749 ms; savanna-forest, the most
far leaves, 6 %), negatives 2.1 % (1,875 → 1,914). **No step is longer than it was**; two were in the first cut. The look through the shot's pixels ran on into the first row's step (0.72 ms for 0.48 in a picture without
one far leaf): it is a step of its own now, with or without a far leaf, and its tables are made with the first far leaf (LOOKED 14,000 pixels a step, a leaf that is looked at counting as LEAF_LOOK 9 of them and a far one as
LEAF_FAR 8 more). That is one step more in every picture with leaves: NEGATIVE_STEPS 1745 → 1747 (the fixture's film of the most steps takes 1,746 with its body; it stood at 1,745 of 1,745). And a row beside far leaves was
up to a half longer than any row before (0.72 ms for 0.51 in water-low's woods: a pixel beside a far leaf asks leafOf, often hillOf first, and a walk costs as much as two squares), so such a row is two steps (`rowSteps`,
`rowParts`: a row's work is reckoned as its pixels and CROWN_WORK 1/20 times the root of the far leaves in the two rows of the shot round it more, a step holds ROW_MOST 242: at 240 wide every row beside a far leaf, a
negative's row of 160 from 106 far leaves on, so that one may take what a row of 240 took). The 22 developments take 53,520 → 54,303 steps, the negatives 32,679 → 32,810; the longest step of every pose is within 0.01 ms of
what it was (0.36 to 0.67), of every negative within 0.03. leafSteps takes up to 10 steps of at most 0.37 ms in the 22 (besides the look a step for every 512 leaves put in their cells, every GUESSES 32 guesses asked, every
guess of a spruce found out, every SOUGHT 128 found out for which what stands behind is sought); a view filled by a far wall or lattice of leaves takes 70 to 120 short ones, a lattice of spruce with trunks behind 870, none
over 0.4 ms (the first cut: 0.9 and 2.4 in its last step). A negative with far crowns takes that many more steps and stands at 99 % so much longer. 25 signs more over
the 22 snapshots (259,306), none simpler, far-hills 16,774, water-low 16,104. Check trees-far (the left spruce's tiers, the tier ends of the big one, the right birch's top), village (the roof corners beside the bush and
beside the big crown: no notch; the far tree's trunk under its crown), farm-rain (the roof's edge over the bush), lake-air (crowns from above: their far rims over lawn and water), savanna-forest and water-low
(the most far leaves), and infrared's specks (photo_processes: a wooded mountain from below went from .24 to .252 of the test's measure, bound .26: the leaves that are added warm their squares of the heat's grid). After a
change to a step's size, time every step of all 22 and of their negatives: the longest one hid in the pictures without a far leaf.
**Stairs and slabs** are enlarged by the half square seen (squaresOf), or a roof's risers are two and
four pixels high in turn. Not in `wholes`: `air.js` asks that which cells are closed to light, and roofs went purple at sunset. **Far hills** (from a pixel of
0.25 block on, about 39 blocks away): a ray met one face of several, and a mountain was specks. `enlarge.js` hillSteps keeps the earth that was met by columns (EARTH; not BUILT) and
hillOf walks each finer ray through them, so upright steps have their lit and their dark side; pixels beside a far top keep to the squares met. What is built of the same
blocks has what a hill has not, so a column gives way to what was seen: a hole that one of the four rays went through stays open (`holed`), a block one of them met stays (`struck`), an
underside that was met is the end of its column (`under`: bridges, ledges, floating islands), and a window set flush in a wall is told by the squares. A step of a hill that no ray
met has grass on it if its column's top has, not a strip of dirt. Then the land is softened with its
neighbours at its own distance (`air.js` soft, `picture.js` softPixels, from 47 blocks on; the sky beside it gives half a share, so an outline has no teeth), and `palette.js` calmCode
keeps the code of the pixel before or over it while that is near enough: a hazy slope of nearest codes is mottled grey, pink and green. By night that way shrinks with the light (DIM),
or a mountain is one flat patch. The clear fog is the game's: none to 76 blocks, all at 112 (`fogShare`, one rule for day, night and negative); where the photo's own reach ends sooner
it closes over the last blocks (CLOSING). Infrared takes the new outlines too. **Near water** (`air.js`, BED_NEAR 8–24 blocks): the bed's steps are what shows,
by the tones of its faces. The tone goes by the MIDDLE of the block's face (`middle`: its depth, the way to the surface and through the water), not by the pixel, or the palette's steps cut slanting across it. The bed darkens with its DEPTH under the surface (BED_DARK 0.15 a block; hardly in
the first block, SHALLOW; no more from DARKEST 5 blocks on, or a deep bed is darker than the water without one). A mob or thing in the water, and any bed seen through the water's SIDE (its depth is not known), darkens with the ray's way (THING_DARK).
Three kinds of bed (`kindUnder`): EARTHEN and SANDY by the game's faces, BUILT (not measured beside the game) with its tile, its own hues, faces further apart and corners twice as dark: with earth's numbers the steps in a white pool could not be told from its floor. In a river's or a lake's deep blue, earth's north and south sides stand between its tops and its east and west sides (`river` 0.95 for the tops' 1.03 and the others' 0.86, by the water's own colour as `lean` has it; 0.3.3, by face in the game's own view of a lake's bed 5 to 15 blocks away: tops L* 31.7, north and south 30.1, east and west 28.8): at 1, as light as the tops, a terraced bed stood in wide upright bars, light and dark in turn (water-low). In a pond's pale water they stay at 1: there the game's stand as far over the east and west sides as ours (the middle tone of a pond's wall of earth L* 36.1 and 33.5 in the game, 35.7 and 32.9 as drawn), and such a wall lies 0.3 from the border of two codes that are 3 L* apart, so with 0.95 one block of six took the darker code: a hard upright seam in mid-wall (cane-pond, 0.3.3's first try; so near a border any other shade may do the same: look at that wall). Not through the water's side either: nothing was measured there, and the side of falling water is too dark as it is. Sand's sides stay as they were: 1 to 3 L* too light as drawn, up to 5.5 by their codes (the table of colours, below). Light and dark faces of an earthen bed
differ in lightness alone, as in the game: `oneHue` gives them one hue and more or less grey light (mixing hues by a share still drifted between navy, teal and grey). A river's bed leans to blue by the water's own colour (blue less red, `lean`), a pond's does not; sand always by a hair (tint 0.025: with
less the streaks turn teal, with more they turn violet). Natural ground (NATURAL) has no tile under water but a GRAIN of its own (0.3.3; `grainOf`; `picture.js` then skips the painter: drawsBed). The game's water made as small as the photo is nowhere plain: from pixel to pixel it goes by 0.9 to 1.3 L* across and 1.1 to 1.8 down, in specks a pixel or two long
(3 to 15 blocks away, and as much 40 to 50 blocks away); 0.3.2's bed was flat faces with hard edges and went by a fifth (a pond's sand floor) to two thirds of that. The table of colours has no tone so near a bed's own, so the grain is drawn in the table's own steps: of the bed's cells an eighth (GRAIN 0.125) is the table's next tone darker and an
eighth its next tone lighter (`palette.js` toneBeside: the nearest code at least 0.8 L* lighter or darker, 2 to 4 away with the hue's distance counted a quarter, TONE_STEP and TONE_HUE; and of the code's own colour: no more than 1.5 beside its line of hue, TONE_ACROSS, and along it no more than 2 greyer nor 3 richer, TONE_ALONG, counted with their sign from the code's own place, so that a tone on the far side of grey is as much greyer as it lies away). In the game's own water a speck 2 L* lighter or darker than its bed is about 1 richer or greyer (the beds of cane-pond and water-low); the table has few tones so near, and what it has beyond those bounds is a speck of another colour: the greyer tone under a pond's sand (5.8 greyer for 1.6 L*: brownish dirt on a floor where the game has soft bands a little lighter and bluer), petrol on a pond's earth (3.1 to 3.5 richer), teal on clay and gravel (3.8 to 6.9 richer, some hardly lighter or darker at all), a reddish grey on a swamp's grey-green gravel; a river's gravel and a pond's stone have their darker tone 2.6 and 2.9 richer, and that reads as a grain. Where the
table has none, no mark, and the face is plain: a pond's sand has none either way, nor a swamp's gravel or clay under a pond; the north and south sides of a pond's earth have a darker one alone; a river's or a lake's earth has one either way nearly everywhere. Of the table's 5,632 codes 875 have a darker tone and 940 a lighter one. A cell is the block's own texels in its own rows, 1, 2, 4 or 8 each way, as many as a pixel covers: a mark is a pixel or two and stays on its block
while the cells are of one size. Fewer marks where a pixel covers more than 4 texels one way, none from 8 (GRAIN_MOST); fewer from 4 blocks of depth, none from 7 (GRAIN_DEEP: on a floor 7 deep 0.3.2's crumbs drew a dark figure with a hard edge); none on a streak (it would cut the line), under the strip of bank,
on a mob or on what was built. The grain is drawn where it was judged beside the game and where a mark can be told from every other tone: BY DAY, THROUGH THE WATER'S TOP, in the colour picture and in black and white. Everywhere else earth keeps the crumbs it had before 0.3.3, pixel for pixel (`markUnder`: a quarter of the cells, about two pixels long on the block's rows, lighter by 0.3 of the bed's light, `mark`; none on sand, where they are confetti; none from CRUMB_DEEP 7 blocks on). By night: a bed under torches has a tone for every step of their light, each with tones of its own beside it (a pond beside a torch-lit farm: 8 colours more for 44 marks in a picture that has 504 of the 512 a snapshot holds); and with no mark at all an earthen bed was plainer than 0.3.2's, which nothing among the 22 scenes shows to be right (their one pond by night has a floor of sand). In night
vision: its tones are its greens. In a negative: turned over, the table's next tone is another colour, salmon specks on the brown that a pond's earth is there (`processes.js` tells the air: `inverse`). Through the water's SIDE, a fall before a wall of rock: the tone goes by the pixel there, not by the face, and with no mark at all a fall near by was one flat slab. A mark's colour is the tone's own, so black and white takes it as any colour; its code goes with it to `code`
(A.toned) and the two tones of a code are kept for every picture (TONES): with every mark looked up as any colour the water's steps were a twentieth longer (7 of 10 colours of near water lie between two codes, the table's slow way). Tried and dropped: every texel lighter or darker by a hash and left to
the table (a pond's sand floor stands on the border between two codes, L* 56 and 48: a hundredth less of its bed's light and it has the darker one, so that was a camouflage of the two; it is what 0.3.2's rounds met as dark dashes and a dot lattice); the nearest code whatever its hue (pink and violet specks on a pond's sand); any code in the plane of the water's and the bed's
colours (white dots on sand; a greyer speck in a river's deep blue reads purple); more marks where the tone's step is small, and steps under 2 (weak marks cost the snapshot what strong ones do: 150 signs more in water-low for less unrest); every streak drawn whole at every size (dashes the game has not); a dark mark up to 6 greyer on sand and tones of any richness (0.3.3's first try: the specks of another colour named above); a lighter tone alone up to 3.6 richer (a faint teal mottling in warm water); the crumbs on the grain's own cells (through a fall single dots, salt, where the crumbs are short dashes). Not tried: a crumb where the table has no tone (the two looks would stand side by side on one bed).
When touching it, look at cane-pond (a sand floor, earth walls; its long wall for a seam), cane-2x, water-low (earth; and its bytes: the snapshot's bytes, below) and farm-day's pond beside the game, at a pond by night (farm-night's colours), at black and white, night vision and the negative of cane-pond and water-low, and at made-up beds, which the 22 lack: a fall before rock, a river over gravel, clay and gravel under a pond, a swamp (no speck of another colour: every mark the grain draws should be 1.5 L* or more lighter or darker than its face and no more than 3 richer); and
time water-low's steps one by one (photo_air.test: the grain, the deep floor, the faces; photo_picture_text.test: the tone beside a code, against the whole table). Corner shade is on floors of earth and built blocks only: on walls it was a slanting edge, on sand violet. The strip of bank over the water is the wall of the bed that the same pixel sees behind it (wallUnder), not a
block looked for up the column. Where all four pixels round a new one look through one water, `enlarge.js` lets the beds alone decide. The ripple is thin light streaks that lie east to west, none weaker than 0.6 of the strongest; where a pixel is wider than a streak it has the streak wholly or not at all
(`streakAt`): a one-pixel line without gaps. Over sand near by it is 1.4 times as strong (`streak`): weaker, most streaks stayed on the sand's own tone; so strong everywhere, a river's bed is confetti. Sand has no second faint layer of streaks (the veil of 0.3.2's first round): on its own hue the palette has only L* 48, 56
and 63 there, so anything faint is dark dashes or a dot lattice. A fall's steps show their tops (onLedge): a side of water whose upper neighbour lies further back; from 70 to 90 blocks on as light as open
water (LEDGE_FAR), or the line falls on the side's own code. A lone sky or haze pixel with water on all four sides slipped between the steps and is not enlarged (`slipped`). **Night** (`processes.js`): 14 GREENS, one for each step of
lightness the eye sees. A face's mean goes SNAP of the way to the middle of its green and its marks swing from there (onGreens), or a mark hardly there turns whole bricks green in
patches; SNAP under 0.4 breaks that. A brick wall's marks (a coat with `mortar`) are BRICKS 2.9 times as strong here: mortar and brick differ in hue more than in light, and a roof's
courses were gone; it belongs to `patterns.js` RULED and RULED_RED, change them together: a tenth more or less and they are clear in one light and faint in another, and a roof under a torch has dark patches. A face that ends in the sky is moved by whole greens until its outline is told from it, ONE shift for the whole face (edgeSteps, run by draw.js
through `how.ahead` before the first pixel: the least shift that serves most of the outline, none for a face that touches the sky with a few pixels, LONG): a shift by the pixel drew bands on
a flat wall. No face is moved where the haze has more than HAZED 0.35 of it (one plane there holds the steps of a whole hill): by the haze's share, not by its
start, or in rain and thunder no house past 26 blocks has an outline. Where a tall face crosses the sky's greens and no one shift serves, only the pixels of the outline step off the
sky's green (offSky, after the haze: before it they fell back into that green), and marks up to RIM pixels inside it never take it, or a chimney looks pierced. **A world without a
sky** (the Nether, the End) is lit as at clear noon, whatever the hour and the weather up in the Overworld; the End's fog ends at 112 blocks here, not at the game's 160 (FOG_END: no
land is read there past 96).
**The snapshot's bytes decide the look**: judge the PACKED picture; more tones or marks off the block's rows make it longer. The cap is 18,000 bytes since 2026-12-25
(lead's choice, reversible: `P3_ROOM`; the engine's limit is 32,767 a property): in 12,000 a tenth of all pixels gave way (0.3.0: 22 %), first the steps of hills and the courses
of walls. The 22 scenes take 2 to 17 thousand signs, 11.8 on average, and since 0.3.2 none is made simpler (the longest is far-hills, 16,779; water-low, 5.4 % simpler in 0.3.1, has 16,075: woods and bed both want room
there, so try a stronger leaf or bark on it first). 0.3.3's leaves cost what a fine grain costs, 0.8 % over the 22 (259,281 to 261,253 signs: trees-2x 848 more, farm-sunset 390, trees-near 323, forest 287, water-low 36; the longest still far-hills, 16,777). The 22 develop in the same time with no longer step (node --jitless, every step's least of six runs, summed: 3.94 s against 3.95; trees-2x 2 % more, its longest step 0.42 ms against 0.41; the longest of all, 0.7 ms, is farm-rain's as before). The grain of near water (0.3.3, GRAIN) costs another 0.3 % (261,302 to 262,093 signs: water-low 701 more, cane-pond 80, cane-2x 6, trees-near 4; none made simpler, none with more than 504 of a snapshot's 512 colours), and WATER-LOW IS THE LONGEST NOW: 16,848 of the 17,100 the ladder leaves, 252 to spare. GRAIN is set by that room. A quarter of the cells each way would bring water-low's step from pixel to pixel to 0.8 to 0.96 of the game's (an eighth: 0.7 to 0.8; 0.3.2: 0.5 to 0.7) and takes 17,406 signs there (three sixteenths: 17,169). The 22 develop 0.5 % slower for it (node --jitless, every step's least of 18 runs in three turns, base and new at once: 3,733 to 3,751 ms; cane-pond and cane-2x 2.5 to 3 %, whose sand is asked for a grain it seldom has, water-low 1 %, the films without near water 0 to 0.6 % either way; as negatives, which keep their crumbs, the same as before: 1,909 to 1,910). No film's longest step is longer than this Mac tells one run from the next (0.02 ms), but the rows of water-low's near water are 2 to 4 % longer each: the first of them, the film's longest step, 0.50 to 0.52 ms over 60 runs (the longest of all the 22, farm-rain's 0.66 to 0.68, is no water's). A picture FULL of near leaves is another matter, and none of the 22 is one: a wall or a canopy of broad leaves 2 to 5 blocks off, or up to 10 at 2x zoom, takes 11 to 17 % longer than in 0.3.2 (three blocks off at 2x zoom: 139 ms against 121; a spruce 4 to 12 % longer; from 8 blocks on at 1x 2 %). The longest step of any such picture is 0.96 ms against 0.94, one picture's own 0.85 against 0.75 (a canopy overhead at 2x zoom): `crown` reads a box for every leaf pixel where one texel was taken, a slit has its arithmetic, and the gaps the shot saw through are leaves to paint. Measure such a frame too when touching `crown`, `through` or holeSteps. Corner shade on leaves goes in whole steps: not visible, and 150 to 220 signs less. A development of 0.3.2 takes 2 % longer than 0.3.1's (node --jitless, the 22 poses, three runs in turn: 4.33 s against 4.24; the second round of the look added nothing, water-low alone 4 %), its steps stay about 1 ms but for one of 2 to 4 ms the first time; the tiles' warm-up
after a start takes about 60 ms in steps under 2 ms; on emulated BDS 1.26.66.1, the E2E stage, a colour development of 0.3.1 is 449 ms and its text 38.
Still short of the game: hills are a little darker and browner, with less light on their lit sides, and terraces under a far top stay rough;
a far bridge one block thick loses about half its underside to the sky, and dirt walls two blocks high in a terrace get some grass; in rain a few outlines still melt into the night's
sky; a hole in a crown is whole pixels in the sky's colour where the game's are slivers that mix with the leaves (a crown's rim strays twice as much as the game's: a pixel mixed of leaf and what is behind it, in `picture.js`, would cure it; not tried), through one block of leaves before a trunk fewer and narrower pieces show than the game's whole texels (in a spruce at 2x zoom the slits of neighbouring texels join into thin stair lines where the game has single squares), an oak's weave is less regular than the game's and its light leaves 5 to 12 blocks off stand in clumps of two to four pixels where the game's are one or two, crowns 13 to 24 blocks off are a sixth calmer than the game's and go from pixel to pixel by two thirds of its step, a crown's few tones fall on the palette's codes together, so where every other step gives way to three tones (a dozen blocks off, twice as far at 2x zoom) one wood can have a bold part and a calm one: behind the cane of cane-2x its far third strays by 0.68 of the game's and the rest by 1.19, where 0.3.2 had 0.73 and 0.79 (so it was with 0.95 too; LEAF_FALL's first number at 1 makes that wood even, 0.99 and 1.19, and brings back the pale specks of water-low, for 38 signs there; a light tone of two sizes, strewn by texel, might cure both: not tried), and a spruce near by is upright strokes where the game has a lattice of dark squares; far crowns of one kind that overlap are still one patch (their tones are the same), a far spruce keeps only the tiers a ray went between (the rest is the shot's guess), from below a far crown's underside runs a pixel past its far edge, far birches have less grain than the game's, and a big far spruce is a tenth too light in rain; dark greens jump
in hue here and there (olive patches); birch marks are the same in every block; brick courses are more regular than the game's, in rain a far roof is more plainly striped, and the dark line under an eave has a few short gaps; stitches
in wool are single dashes; a pond has fewer streaks than the game's, and its floor of sand is as plain as 0.3.2's (the game's light patches are bands a little lighter and bluer than the floor; the table has no tone for a grain there: cane-pond's floor, cane-2x, farm-day's pond), its lit sand walls are 3 to 5 L* too light by their codes (a pond's walls stand in bars, north and south sides 8 L* over the east and west ones where the game's are 5), near water's grain is an eighth of the cells each way where the game's lies over everything (water-low goes from pixel to pixel by 0.7 to 0.8 of the game's step; more needs room: the snapshot's bytes), and only where the table has a tone beside the face's own: a face without one is plain beside a grained one, and plainer than 0.3.2's crumbs left it (a swamp's gravel, clay and much of the earth and stone under a pond's pale water; the north and south sides of a pond's earth have darker marks alone: cane-pond's walls go from pixel to pixel by 0.8 to 0.9 of the game's step), a bed's faces still end in hard edges under it, a pond's wall of earth lies a tenth of a step from the border of two codes (one more shade on it and single blocks take the darker one: a seam), water farther than 24 blocks has no grain at all (the game's has as much 40 to 50 blocks away as near by: lake-air), by night, in night vision, in a negative and through a fall a bed of earth has 0.3.2's light crumbs, which were never judged beside the game there, and at dusk a flat sand floor can change its tone at the edges of blocks; the night lawn close by is a little too rough. Not to be cured in the drawing: the palette's steps (the teal
in dark beds, the bands in the open sea and in the sunset's glow), and what no ray met (the block on the village's signpost).
**The table of colours stays 0.3.0's (0.3.3 tried to move it and took that back).** Tried: the 196 added colours that the first placing's water held (more than half of the weight nearest to them was its own, and no colour of the sky above the horizon took them) placed anew on
water as the photo draws it (open seas of all 36 waters, shores with beds by face and depth, every hour), every other code standing still. On the 22 poses dark beds came from 1.51 to 1.15 from their codes (CIELAB) and sand beds from 2.62 to 2.33; a pond's dark walls got a second tone.
Taken back for what no recorded film shows and made-up scenes did: the set sun's glow where it is drawn under the horizon line (tod 13200 to 13450 and 22550 to 22800, seen from ten blocks above the land) got a teal ring, and a calm sea of the beach's water at 12800 fell from one
code into two, 8.9 apart. The first has a cure: the sky's codes are those that a ray in ANY direction takes, under the horizon too, through the lookup with its slack (the sky needs 52 of the 224 codes the water holds, not 28). The second has none while the gain is kept. Walked from one
block away into the fog at 130 hours and weathers, the open seas of 64 waters (the tool's 8 common ones and 28 others, and 28 half-way between two common ones; a sea's colour as `air.js` draws it where it meets no bed, in the hour's light and fog) take 703 of the 1,280 added colours, all 196 among them; the common waters' seas take 85 by day and
542 under a low sun. So a code can go only if a colour of some sea (or of the first placing's land, torch light or plants) may be left farther from its code: allowed 1 more than it was, none goes; allowed anything up to 2 in all, none; up to 3, ten. And the day's beds want many:
20 colours ADDED on the common waters' shores by day (none taken away: a bound; by the lookup alone the bench's sand beds are 2.66 and its dark beds 1.54 as the table is) bring the sand beds to 2.3 and leave the dark ones; 80 bring them to 2.2 and 1.3 or 1.4. A second placing that
keeps the seas' mean at every hour (seas 0.8 of it, the land's colours guarded: 107 codes) gains the bench's dark beds a sixth and its sand beds 3 %, loses on the tests' films (sand beds 1.79 to 2.12, open sea 1.73 to 2.09), and 8 of 224 made-up seas still have 2,000 pixels and
more that stand 2 or more farther. The first try's draw was picked from sixty by guards, and had its losses where no guard looked. So near water's steps are the drawing's to live with. Where that stops the drawing (0.3.3's second half, by day): a pond's sand floor two blocks down is (97,135,149), L* 54.2, in the game and is drawn as (91,130,149), L* 52.4; on that hue the table has (99,139,160), L* 55.7, and (81,119,139), L* 48.0, with the floor between them, and (108,133,147), L* 54.1, greyer: a tone near (95,133,149) is missing, and for a grain the tones of the game's own specks there, (92,127,138) and (103,149,167) (what the table has is the greyer one below, which is dirt on that floor, and nothing above: toneBeside takes neither). A sand wall's north side in shallow water, L* 55.5 in the game, is drawn on (119,146,158), L* 58.9, or (99,139,160); deeper, L* 50.7 in the game, on (99,139,160): the tones between 48 and 56 are missing on the whole of a pond's sand. A river's or a lake's earth has codes 1.7 to 2.6 apart on its own hue: enough for its faces and for a grain. What the table offers there by day (a bed's colour by face and depth under the water's share,
6 blocks away, through the photo's lookup): under the plains' water a sand floor has the codes L* 58.9 and 55.7 and, from 2.3 blocks of depth on, 48.0; its sides 55.7, 48.0, 43.0, 40.2 and 38.5; an earth bed 40.2, 38.5 and 36.3 on top, 36.3, 33.3 and 30.6 on its dark side. Over
the eight common waters a bed's codes lie so far apart as it deepens: sand 6.2 (its colours 2.75 from their codes), gravel 4.4 (2.1), stone 4.3 (2.0), earth 3.8 (1.65); the open surface's by distance 3.5 (1.6); and a streak's code stands 6 to 12 from the water's own at its
strongest, 2.6 to 9 at its weakest.
**Land past the reach (0.3.1; which of it the game draws: 0.3.3).** The game draws land past 108 blocks wholly in the fog's colour; at sunset the photo showed
purple sky in its place. A ray that finds nothing within its reach goes on to LAND_REACH 144 (`core/reach.js`) in the SAME cast, only to learn THAT land is
there: the capture hands the adapter `near` (the cell steps of the reach), a hit past it is asked for its place alone (`cellSteps`; no type, no copy, nothing
woken), and, where the game draws it (`landDrawn`, below), the pixel becomes a haze surface with `tag` LAND (`core/photo/surface.js` landId; no new format:
older films have tag 0 there, and a film of 0.3.1 or 0.3.2 develops as it did: only WHICH pixels get the tag changed). `air.js` landAt draws it as LAND_TONE
under its own fog, night vision under the night's. Asked in the Overworld with a dry eye and a full 'Capture load' (`asksForLand`; rain and thunder too: no
copy is needed), above the horizon, or below it where the reach was past 96; not where the copies failed in clear weather (nearCapture: land that near would
be a ghost). **Which far land the game draws** (`landDrawn(eye, cell)`, 0.3.3; measured on purpose, F207; render distance 7, LAND_CHUNKS, the only one seen):
it goes by where the player stands alone, and by CUBES of 16 blocks (a chunk column cut into layers 16 high: y 64-79, 80-95 ...). (1) The cube's centre lies
within LAND_CUBES = 112 + 8 * sqrt(3) = 125.86 blocks of the eye, in 3D: every cube read up to 125.52 was drawn, none from 125.90 on; the number between is a
fit (the render distance and half a cube's diagonal). So a far mountain is cut flat where its next layer is too far: from an eye at y 65.5 the layer y 96-111
reaches 119.8 blocks across the ground, y 80-95 123.8, y 112-127 113.5. (2) Its chunk's centre lies within LAND_SQUARE 112 blocks of the eye in x and in z, a
square about the player himself: PROVISIONAL, and thinly held. There is an outer edge (chunks 7 away were not drawn inside the cube limit), but where it was
seen those chunks' centres stood 112.5 and 113.5 blocks from the eye: half a block decides, and a square of any size from 106 to 112.4 blocks scores as well.
No square or circle about the player gives all that was seen; what gives more of it (six chunks about the player's CHUNK, a chunk staying drawn when he walks
on into the next) needs a memory, and a photo does not know where its player came from. Of the edges a photo can ask this one is wrong in the fewest cells of
the settled views (F207). LAND_CUBES is counted from the render distance, not from the square: a change of the one must not move the other.
The first cell a ray meets decides for the whole ray, and rightly:
from cube to cube along a ray every step moves the centre away from the eye, so nothing drawn lies behind a cube that is not (reach.test). No corner of a
drawn cube is farther than 139.7 blocks: LAND_REACH is enough. 0.3.2 took a circle of chunks about the player's own (dx2 + dz2 < 49, F201): it left out the
back columns of a mountain the game shows (three peaks for one broad block, F204) and drew a far column however high. Land a ray MEETS within its reach is
drawn whatever this rule says: of the 22 walk films 4 pixels lie outside the square, and at farm-day's place 75 pixels a film lie in a chunk the game was
seen not to draw there; by the two walks' own views some 650 such pixels in 3 of 11 daytime poses are not on the game's screen, 242 of them 7 chunks out and
inside the square (F207): left so, no edge known would take the right ones away. Still open: the true outer edge (by the player or by his chunk, and what a
walk leaves drawn behind him), other render distances (no script reads the setting; at a larger one the game draws more than the photo marks), land below the
eye and more than 55 blocks above it (the views read 6 to 55 blocks above a level eye: there the cubes' limit is the same sum, not a sight), a real device,
a walking player. **Torch light under a dim sky** (`air.js` lampSteps): the engine
tells max(block, sky), the game adds the two, so at dusk and in rain a house with torches stood too dark. The light is spread again from the cells that show more
than the sky, one level a step, never above a level that was read; not by full daylight, not where no sky reaches, not at night (corner_light.js looks for it at the shot).
Crops are drawn no farther than flowers (`thin.js` CROPS, 55 blocks: the game shows none of a village's 63–93 blocks away). Measured on
1.26.70.3 beside 0.3.0: a shot 5–8 % longer; a development by day the same, with torches at dusk or in rain about 10 % longer (node --jitless).
**A Photo Frame's snapshot waits for a player (0.3, 2026-12-25; found by run-upgrade.sh, widened after its review).** Under
0.2.1 a broken frame keeps a 0.3 snapshot's record (it can't read it); back under 0.3 the poll found no frame there and dropped
the snapshot on the ground with nobody near, where an item is gone after five minutes. The same loss waited wherever no player's
hand is in it: a command or another add-on takes the frame, fire or an explosion takes its wall. The rule now: with no breaker a
snapshot leaves its record only while a player who can take it is within TAKER_NEAR 8 blocks (`core/frames.js`; `env.taker` in
`engine/frame_logic.js`: the nearest one alive, with a free slot, not view-only, no spectator); else the outcome is "waiting".
A full frame whose wall is gone stays up until then (`popsNow`: tap, hang, take, support check and poll alike) and is looked at,
taken from and broken like any other: so a player with a full inventory, or in Adventure, does not bring it down. The poll puts
the snapshot into that player's inventory and tells them ('You got the snapshot from a broken Photo Frame'); what a player or a
command does beside it (the wall broken, a tap, /setblock) drops frame and snapshot at the frame as before (decisions 19 and
22; the waiting is the lead's refinement of them, reversible). A waiting record counts in the caps, is looked at in every round
of the poll while somebody is near (`waiting` in frame_logic.js; after a world load it is found by the ordinary round, at worst
about 32 s with 128 records), and a new frame placed there still adopts it. A breaker with a full inventory: as before.
**v0.2 rules (2026-12-17; the plan `docs/v0.2-PLAN.md`, measurements `spikes/stage2/FINDINGS.md`):** the shutter is
instant — the frame is RESERVED on the film in the shutter tick (the camera counts it, 'Click!' and
`filmcam.camera.shutter` at once: the photographer by player.playSound, others within 16 blocks at the
photographer's head at volume 0.6, never dimension.playSound; the lever winder 9 ticks later for the photographer,
not after the roll's last frame), pose / FOV / entities (type, box, body yaw) are snapshotted in that tick and the
blocks are read by the queued job; up to 3 captures per player wait, 'Camera busy' only past that or with a full
queue; no 'Exposing…' line. A frame reserved but never stored (world closed within seconds, an error) is a blank,
counted frame. The rewind (Exposed Film) waits for its roll's pending captures and carries the developed marks.
The camera menu starts with [View frames] (`ENGINE.viewer.openCameraFrames`): the loaded roll's negatives so far,
'Developed' for frames in `dev`, 'Being exposed…' for the frame a queued capture job names, else blank. The Darkroom
Table with the CAMERA in hand develops its shot frames: snapshots are added, the frames are marked in `dev`, their
store records deleted, the roll and the film stay in the camera and shooting goes on; with nothing to develop an
Exposed Film in the inventory is used, else 'Nothing to develop yet'. Pictures: every viewer draws the picture with
TWO labels bound to the form text — the second in a zero-height holder shifted by half a glyph advance, which closes
the 1-texel gaps — one hidden control per picture width (`filmcam_pic_80/96/120/160` at scale 0.24 / 0.2 / 0.16 /
0.12, markers FINE_MARKER + §0…§3; since 0.3 `filmcam_pic_240` at 0.08, §4). Thermal markers use the disc texture.
**v0.2 integration rules (2026-12-17):** a picture's entities are the nearest 64 IN VIEW (the picture's cone at the
zoom used, 4:3; `engine/entities.js`, F59) — the thermal view keeps its own engine loop over the same pure helper
(`core/entity_view.js`). The header's weather: by day what the open sky's light shows, else the word the weather
handler stored in `filmcam:wx` (F60, F61). **The shot gap**: `core/press.js` SHOT_GAP_TICKS 12 — a ROUTED shutter press
within 12 ticks of the player's last ACCEPTED shot (`session.shotAt`, stamped by capture_area only after the enqueue;
'No film' and 'Camera busy' start no gap) is dropped silently, still cancelled; direct ENGINE.capture.shutter calls
are not gated. **The table never says 'Camera busy' for the player's own frames**: the develop job is enqueued with
perKind PLAYER_DEVELOPS_MAX (1) beside the player's captures (captures enqueued before it are stored first, any later
one sets it aside; a developer may shoot 3 frames during their development; a development that has not started posts
no progress line, one set aside posts its N% standing still — with '∙ paused while frames finish' since the second fix
round — and the table's D1 says 'Developing… wait for the snapshots'), `planDarkroom` plans and charges frames still
being exposed (`isPending`), the commit drops one lost on the way with its cost; a camera's film lists
'Blank frames: N' for frames with neither a record nor a capture; the rewind also waits for a development of the roll
in the camera (`film_area.js` cameraDevelops; the pending set retries every 40 ticks). A 'still being exposed' page
has [Look again].
The Camera Handbook (camera 4 pages, film 2, darkroom 3, snapshots 3) tells v0.2 and types NO number: every figure
comes from a code constant through GuideRules (captures, thermal span / range / players, creativeFlight — the flight
line shows only while `core/standing.js` supported() allows a Creative flyer); a lang test refuses a typed digit.
`/filmcam:inspect` names a roll's frames in four lines (stored, developed, being exposed, lost — by frame number since
the second fix round); `/filmcam:status` shows the byte budget as counted (frames from earlier sessions count 26,650 B
each until measured: 'frames sized by estimate: N') and 'Frames being exposed: N', with the capture time per tick only
while N > 0; ctx logs the orphan frame parts deleted at load.
**v0.2 fix round rules (2026-12-17/18):** the camera menu's body is 'Film: n/cap ∙ mode' whenever a film is loaded;
under it 'The last frames are still being exposed: …' while captures of the roll (anyone's) or of the player are
queued, and 'Snapshots are still being developed at the Darkroom Table: …' while the player has a develop job or this
roll is being developed in a camera (`vf_engine.js` menuJobs reads every job of ctx.queue.jobs(), which lists a
set-aside development); [Eject film] is hidden exactly then (except the eject's own 10-tick relock after a job's
release: the button may show and the eject answer 'Camera busy, try again' within 0.5 s); a job arriving while the menu
is open shows the menu again. `/filmcam:status` names a development set aside ('Paused while frames are being exposed:
development ∙ Ann ∙ 2 s'); status().captureRayMs is the budget of a capture that starts now (idle: 20, or 5 at
captureLoad light). **Never destroy what this version cannot read**: a Photo Frame record that exists but does not
decode is not indexed, in no cap, not polled, remembered in Frames.unreadable; a tap says 'This frame needs a newer
Film Camera version'; a break, pop or /setblock keeps the record ('The snapshot stays here for a newer version'); only
an operator's `/filmcam:frames <n>` (commitFrame 'clear', listed after the readable records) deletes one. A film frame
with a store record is never blank; [Discard the film] only for a film with no record at all — an all-damaged film says
'They stay on the film: a newer Film Camera version may develop them' with [View negatives]; damaged viewer pages add
'A newer Film Camera version may show it: keep it'. A camera whose `filmcam:cam` does not parse counts as holding
frames (press.js keeps it out of vanilla frames and hidden stores) and the sweep sights its roll through the store's
loose `sightedRoll`, so the auto-prune never takes its frames.
**v0.2 second fix round rules (2026-12-17/18; the texts the first retail walk saw):** every inline ' ∙ ' in a lang
value has U+00A0 before it, so a wrapped line never starts with '∙' (it read like a new bullet); the exceptions are the
lines that never wrap — the actionbar lines and the camera menu's first line, tests/unit/lang.test.mjs ONE_LINE (the
lang test refuses a plain space before '∙' anywhere else) — and the code's own separators follow the rule
(engine/cmd_text.js SEP, core/guide_content.js SEP, core/caption.js CARD_SEP for the caption card; the item lore
keeps ' ∙ ': a tooltip never wraps, and today's writer still derives v0.1.2's lore). A roll's first shot took frame 1
and says so: 'Click! Film loaded ∙ frames left: 11' (was 'Film loaded ∙ frames: 12'). A development set aside for
captures posts 'Developing… N% ∙ paused while frames finish' (darkroom_job.js developProgress over core/queue.js
isAside), the plain 'Developing… N%' again once it resumes. The darkroom's D1 names the choice on a line of its own,
then one line per process: 'Process: As shot', then '∙ Full color — frames: 3' (engine/darkroom_pages.js
processLines; 'frames:' and the count joined by U+00A0 — the one-line list left '3)' alone on a line).
`/filmcam:inspect` names its four frame lists as numbers ('Stored frame numbers: 4', 'Developed frame numbers: …',
'Numbers of frames being exposed: …', 'Lost frame numbers (blank): …' — 'Stored frames: 4' read like a count) and puts
each item property on a labelled line, 'Data: filmcam:cam v1 — 155 B'. The handbook's thermal line reads 'Thermal
view: mobs and players glow, far ones as one spot'.
**0.2.1 polish rules (2026-12-18; the texts the 0.2.0 gate saw on the retail client):** beside the separator rule, a
label's ':' and its value are joined by U+00A0 — ':' + U+00A0 + %s (also before a quoted «%s») in EVERY key of every
language, the one-line texts and button labels too (they never wrap; U+00A0 does them no harm): the gate's Russian forms
left the value alone on the next line («Плёнка в фотоаппарате ∙ кадров:» / «7 ∙ <name>», «…места для плёнок:» / «8»,
«Номера потерянных (пустых) кадров:» / «—», «кадров по оценке:» / «17»), and the iPad's 4:3 form may be narrower (not
measured). A word that leads into a number is joined to it the same way: 'up to %s' / «до %s» (the handbook's thermal
and frames-at-a-time lines), 'unseen for %s' / «дольше %s» (the status page's store line, the prune list), and on
`/filmcam:inspect` of a snapshot 'roll %s' / «код плёнки %s» and 'frame %s' / «кадр %s». tests/unit/lang.test.mjs
refuses a plain space between ':' and %s anywhere and after the words of NUMBER_WORDS ('about', 'to', 'for' / «около»,
«до», «дольше»). The gate's «данные хранилища: около» / «442.4/4996.9 КБ» was 0.1.2's store line ('about %s', gone in
0.2.0): that status page was read while the world still had the old resource pack on top (keys only 0.2.0 has, such as
«кадров по оценке», came from the new pack below it).
Beta fix round rules (2026-12-13): the "lowered by Sneak" mark (core/viewfinder.js sneakAt) lasts until the player's
next Sneak press (the touch Sneak button is a toggle a script can't clear), and the camera menu opens on Sneak + Aim
only without a live mark or with the Sneak button physically held (controller ○, keyboard Shift: inputInfo); while
raised the actionbar shows ONE line (the control hint for 200 ticks after a raise or an input-mode change, else the
status; "Film: ready" when no film is loaded and a Film Roll is in the inventory); the first-raise chat line names the
menu keys of the player's input; core/actionbar.js has endAlert (a held alert such as 'Camera busy' ends early when a
press passes, so its 'Click!' shows at once); (v0.1 only: 'Click!' held ~20 ticks, then 'Exposing… N%' — v0.2 has no
wait); background deliveries
(rewinds, the handbook) count a cursor item as taking a slot; selection hints come 60 ticks after a slot change (the
vanilla item-name popup fades by ~2.8 s) and only if nothing else holds the actionbar; hit points come from the ray's entry into the hit cell (F49), never from
faceLocation; the darkroom offers [Develop in Full color] / [Develop in Black & White] with their costs when As shot
is unaffordable; snapshot and Photo Frame viewers are titled "Snapshot" (or the name tag); viewer buttons play the
page-turn sound; allays are hidden stores too. Polish (2026-12-13): every actionbar line ≤ 48 characters in RU and EN
(the iPad's 4:3 width; tests/unit/actionbar_width.mjs measures the control hints and the router's hints), the camera
menu says "Film: ready" like the status line, the darkroom's process line counts frames as "Name — frames: N" (v0.2:
one line per process, the second fix round rules) and leaves out As shot's costs when a fallback is offered, durations
show whole seconds below a minute, the handbook gives the per-photographer room for rolls (FILM_SHARE_MAX: 8 rolls).
Patterns that worked (§4): logic in pure modules
with no Minecraft imports + unit tests; before-events and command callbacks are read-only → writes, `form.show`,
`addItem` via `system.run`; markers + safety nets for engine-driven actions (test each path separately); spread
per-object polling (hash of coordinates mod N), every tick only while a player watches; one versioned JSON world
dynamic property per object (`{"v":1,…}`, readers for old versions, migrate once); `export const __internals` for
the E2E build only.

## Verified facts (inherited from Prank Chest — BDS 1.26.13.1 / 1.26.66.1 / 1.26.70.3, retail Android 1.26.70.3)
- **Script-run commands bypass rights and cheats:** `player.runCommand()` / `dimension.runCommand()` from a script is
  held neither to the player's permission level nor to the cheats setting → every command checks `isAdmin` itself;
  "a real player can type it with cheats off" is proven only by a real client (`run.sh --bots`, or the retail game).
- `isAdmin(p)` = `playerPermissionLevel === Operator` or `commandPermissionLevel >= GameDirectors`; the local world's
  host is an Operator; joiners default to Member.
- Simulated players: Member (1) / command level Any (0), `commandPermissionLevel` writable; a script's `op` does NOT
  make them Operators; `isFirstEvent` was always false in Prank Chest's tests (but true with `useItemInSlotOnBlock`, F28); no `playerInteractWithBlock` when they open a chest; world-level
  spawning needs BDS ≥ 1.21.120 (older: `run.sh --smoke`).
- Custom command parser: a `String` parameter can't take `30` (a number) or `1:30` (split at `:`) → Float + unit enum;
  parameters can't change on `/reload` → restart. `/reload` can't load a newly added script file → restart.
- `form.show()` resolves `canceled` / `UserBusy` while the chat is open (always right after a slash command on touch).
- **An import never replaced an installed pack on retail Android 26.70** (CORRECTED 2026-12-18 by F90 — inherited as
  'Minecraft replaces an imported pack only if its version is HIGHER'): a higher version is added beside the old one
  and a world keeps the version it names until it is switched by hand (F91); the same version is refused («Обнаружен
  дубликат набора»); a BDS host rewrites world_behavior_packs.json (F66). And **a client keeps a server's (or an
  imported) resource pack by uuid + version** — a changed lang under the same version shows the OLD texts. Bump the
  version for every build that leaves this Mac.
- **Item/block names:** BDS prints the `display_name` value as is in vanilla command feedback (`/give` receipt) →
  the lang key IS the English name (`Security Camera=Security Camera`; ru_RU translates it). No spaces or `=` in a key.
- **Pixel font (retail 1.26.70.3):** ASCII, Latin-1 (incl. U+00A0, «», ·), Cyrillic, "—", "…", "×", "≤", "∙", "■",
  "»" stay pixel; "•", "→", "✔", "✓", "▪", "►" switch the whole element to a thin fallback font.
- A colour code carries across "\n" in a form body (join lines with "§r\n"); no colour codes in button labels
  (#C6C6C6 buttons, green while pressed: §7 grey 1.36:1). Material colours render differently from their documented
  hex — judge contrast only on real screenshots.
- `system.currentTick` persists across restarts; a chunk that is unloaded is not processed.
- Experimental items (e.g. copper gear on 1.21.100 without the experiment): `new ItemStack(id)` works but
  `ItemTypes.get(id)` is undefined and the item vanishes in a container → check `ItemTypes.get` first.
- `menu_category: none` breaks `/give` on item `format_version` < 1.21.120 → give such items from the script.
- An RP file at a vanilla texture path repaints that vanilla texture everywhere (Prank Chest v0.2) → namespaced folders.
- Icon paths are not an API: `textures/ui/mute` and `textures/items/barrier` don't exist (`ui/mute_on` is a crossed-out
  chat bubble, `blocks/barrier`); check every path in Mojang/bedrock-samples.
- BDS ≥ 1.26.5x accepts only NetherNet from real clients (`transport=nethernet`, `server-udp-ports=<LAN IP>:<port>:<port>`
  behind Docker NAT); the bots speak RakNet (`run.sh --bots` sets `transport=raknet`; jsp-raknet patched to RakNet 11;
  bedrock-protocol 3.61.0 knows protocols up to 1.26.60 — bots verified on BDS 1.26.13.1 and 1.26.66.1 only).
- Docker on Apple Silicon: the amd64 image only (arm64/box64 crashes); console input via `tests/e2e/bds-cmd.sh`.
  Changing env (cheats, permission) recreates the container — its log starts over.

## Verified facts — this add-on (do not re-litigate)
Stage 0, 2026-12-12 (`spikes/stage0/`, details and frames in `docs/DESIGN.md` F1–F14). "Retail" = the real game
1.26.70.3 on Android (emulator, touch) against BDS 1.26.70.3; "BDS" = 1.26.13.1 in Docker.
- **Runtime API surface ≠ typings:** a pack declaring `@minecraft/server` 2.1.0 on BDS 1.26.13.1 (fresh world, no
  experiments) gets `Camera.setFov`, `Dimension/Block.getLightLevel/getSkyLightLevel`, `Entity.getAABB`,
  `Player.setPropertyOverrideForEntity`, `CameraFovOptions`; on BDS 1.21.100.7 none of them, and `/camera … fov_set`
  is a syntax error there. The engine binds the newest compatible 2.x → feature-detect or raise the manifest version.
  First stable (research): setFov 2.2.0 / game 1.21.111; light levels + getBiome 2.3.0 / 1.21.120; getAABB 2.4.0 /
  1.21.130. The E2E test build's beta gametest dependency is NOT what exposes them (checked without it). (COMPLETED by
  F155: on BDS each build binds its newest stable 2.x surface for any declared 2.x up to that one; a higher one is refused
  as an invalid version.)
- **FOV floor 30°:** `camera.setFov({fov})` throws below 30 ("Custom FOV must be within [30.0, 110.0]");
  `/camera @s fov_set 10` silently renders as 30. Zoom by FOV is ~2–2.3× at most (retail). No clearFov in the API —
  restore with `/camera @s fov_clear`.
- **Telephoto works:** a `minecraft:free` camera set every tick N blocks ahead along `getViewDirection()` with the
  head rotation follows the player's look — swipes still rotate the player while the free camera is active (retail;
  smoothness not judged yet). Clamp N by a ray so the camera stays out of blocks.
- **Viewfinder overlay:** `ui/hud_screen.json` with only `modifications` (insert into `root_panel` controls) + an
  image bound to `#hud_title_text_string` = a code shows/hides a full-screen overlay per player (retail, RP served by
  the server). `title @s clear` does NOT hide it (the binding keeps the last text) — set the title to "§r". Use
  `keep_ratio: false` or the 20:9 screen edges stay uncovered.
- **Night vision:** `addEffect("night_vision", d, {showParticles:false})` / `getEffect` / `removeEffect` work; the
  night scene renders bright (retail).
- **Thermal markers:** a custom additive particle (`particles_add`, no lighting component, tint from
  `variable.color` set by `MolangVariableMap.setColorRGB`) spawned with `player.spawnParticle` inside each mob's
  `getAABB()` every 3 ticks makes mobs glow for that player only (retail). Filter non-living entities (armor stands).
- **Raycast photo:** `getBlockFromRay` ≈ 12 µs per ray (2000 rays × 64 blocks = 24 ms, BDS under emulation); a 48×27
  photo with entity boxes took 69 ms on BDS / 31–39 ms in the retail scene → spread over ticks. Rays into an unloaded
  chunk THROW ("not in a chunk currently loaded and ticking") (CORRECTED by F46 and F153: no cast threw — the hit's
  getters throw; through unloaded space a ray returns undefined); glass stops a ray (re-cast behind see-through blocks).
- **map_color:** `block.getComponent("minecraft:map_color")` exists only on tinted blocks (grass_block, short_grass,
  oak_leaves, water → `tintedColor` with the biome tint, tint Grass/DefaultFoliage/Water); stone, sand, wool, glass,
  lava, logs, dirt, snow, torch, campfire, magma have none → ship our own block colour table. (CORRECTED for BDS
  1.26.70.3 by F79: there every probed block has one, the untinted ones with tint method None.)
- **Item dynamic properties:** ≤ 32767 chars per string property (32768 throws); 40 × 30000-char properties on one
  item worked; stackable items throw ("Cannot set dynamic properties on stackable items"); the data survives a chest
  round-trip and a server restart (BDS).
- **Glyph pictures:** font sheets `font/glyph_E2…E9.png` from the add-on RP render in ActionForm bodies (retail).
  Geometry: 1 sheet texel ≈ 1 GUI px (5 screen px on 2400×1080); bigger sheets do NOT shrink glyphs (a 512 sheet
  draws them 2× larger); line pitch 10 texels; a 1-texel gap after every glyph; advance = trimmed opaque width + 1;
  content taller than 10 texels is covered by the next line; a too-long line wraps with a hyphen. The ActionForm body
  is ~200 GUI px wide → a standard form fits only ~36×20 px pictures; finer pictures need scaled text (JSON UI
  `font_scale_factor`) — untested (the client could not connect, NetherNet, 2026-12-12).
- `/fog push|remove`, `/effect`, `/camera fov_set|fov_clear` succeed from a script (BDS 1.26.13.1); movement getters
  (`isSprinting`, `isOnGround`, `isFlying`, `isGliding`, `isSwimming`, `isInWater`, `getVelocity`, riding) read sanely.
- Rendering scene joins — SOLVED 2026-12-13 (see "Retail render probes P2" below: «Trust and Join» within ~6–10 s).
  History (2026-12-12): after the game client was force-stopped and restarted — and after many quick
  retries — joins failed for ~1 h with "Multiplayer Connection Failed … NetherNet" / "Locating server" while another
  session's identical scene joined fine without restarting the game: don't restart the game between scenes, don't
  hammer PLAY (one try, wait ~40 s). Swipes over a list's end become taps on a card (opened a third-party server page,
  nothing pressed). V-Cams' recipe (works): Play (1198,463) → Servers (1998,200) → 12–15 slow swipes (1200,980 →
  1200,180, 350 ms) → verify on a screenshot → «My servers» (1936,974) → PLAY (2124,242) → «Trust and Join»
  (1200,698) for every new scene. From ~17:00 on 2026-12-12 every Film Camera scene (spike packs, without
  server_form.json, and plain src packs) failed with "Multiplayer Connection Failed", codeword "Door",
  "InitialConnection-83", Transport NetherNet:2259, although the server logged "Signed in to signaling service
  successfully" — while V-Cams' scenes joined from the same client at 18:22–19:37 (the client works). The BDS
  binary, config/default, definitions and vanilla packs of both caches are byte-identical. Unresolved; the render probes
  R1–R3/R6 (spikes/stage0/render, iteration 4) wait for it.
Stage 1, 2026-12-12 (`spikes/stage1/FINDINGS.md`; BDS 1.26.30.5 / 1.26.66.1 / 1.26.70.3; bots on 1.26.66.1):
- F15 Content formats load without content-log errors on all three builds, with and without experiments: items
  1.21.120 (`menu_category none` items still /give-able), blocks 1.21.100 (20 permutations, int state, block_face
  placement + placement_filter, custom component with onBreak), recipes 1.20.10 incl. `tag minecraft:planks`, a camera
  preset in BP `cameras/presets` (1.19.50; `setCamera('filmcam:telephoto')` works, bots get player_effects/listener).
  BDS validates nothing in the RP. F16 A block naming an unregistered custom component fails to load entirely.
- F17 Item data: `ContainerSlot.setDynamicProperties` (25 props, 320,379 chars) in 14 ms, byte-exact; the limit is
  32,767 UTF-8 BYTES per property (10,922 PUA chars ok, 10,923 throw); stackable items throw even with nameTag/lore;
  byte-exact through chest moves, drop/pickup, restart and vanilla frame/glow_frame (also across a restart).
  F18 `addItem` → undefined when all fits, else a NEW stack with the leftover (data kept); never throws when full.
- F19 **Item dynamic properties travel in full in every item packet**: holding a 12-frame camera (320 KB) sends a
  320,804 B mob_equipment to neighbours; one property change ≈ 1.28 MB to the holder; any inventory change resends the
  whole inventory; drops (add_item_entity) and joins (add_player) carry it too; idle = nothing. (REFINED 2026-12-24 by
  the bots on 1.26.66.1, bots_photo.mjs: ONE script change of an inventory reaches its player as one inventory_transaction
  with the changed item only, 89–90 B whether 0 or 12 snapshots lie beside it.)
- F20 Night vision: `Effect.duration` = remaining ticks; refresh/longer add is silent (no events); a shorter add of the
  same amplifier is ignored; a higher amplifier replaces the remaining time; removeEffect removes everything incl. a
  potion; `/effect infinite` = −1; milk removes it with no event; effectAdd before-event runs inside our addEffect.
- F21 Light: total = max(block light, sky light) and sky light already includes time of day and weather (open sky noon
  15/15, 13000 9/9, rain 14/14, thunder 11/11); Nether S = 0; reads in unloaded chunks return 15/current sky WITHOUT
  throwing. F22 `weatherChange` dimension "overworld"; no event at load.
- F23 Rays: passable shapes hit by their real shape; light_block never hit; structure_void only with passable; barrier
  always; glass full-cell, panes/bars by shape; excludeTypes SKIPS and continues (×1.5–2 cost), excludeTags ['glass']
  does nothing; water hit only air→water; maxDistance floored and inclusive (refined by F46: it counts cell steps); a ray that would hit in a non-ticking
  chunk throws (CORRECTED by F46 and F153: the cast returns a hit whose getters throw), one crossing only unloaded space
  returns undefined. F24 (refines F7) a ray 18–19.5 µs (1.26.30.5 /
  1.26.66.1), 7–8 µs (1.26.70.3); light pair 1.5–2.5 µs; an 80×60 photo ≈ 5,400 rays + ~300 light reads.
  F25 Scheduling: a `system.runInterval` slice of 5 ms/tick keeps 20 TPS, 1.15–1.66 s per 80×60 photo; a runJob that
  busy-yields drops the server to ~1.7 TPS; BDS default watchdog prints nothing even for 400 ms spikes.
- F26 `setFov` sends exact values (29.9/110.1 throw); **`setFov()` / `setFov({})` = FOV clear** (like `/camera
  fov_clear`); `camera.clear()` does not clear FOV; fade times sent as given (> 10 s throws). F27 Lock packets
  accumulate bits and restore in reverse; script lock changes fire no event (CORRECTED by F44: they do, the next tick); HUD Reset of our list keeps others' hides;
  setTitle durations int32 ≥ 0 (fractions truncated), `setTitle('')` = clear; cancelling beforeEvents.entityHurt stops a
  raised attacker's hit; player.spawnParticle / player.playSound reach only the target, dimension.playSound everyone.
- F28 Real clients fire world.beforeEvents.playerInteractWithBlock on our table and frame empty-handed or with an item
  (simulated players only via useItemInSlotOnBlock, and their isFirstEvent CAN be true); inside world before-events
  dynamic-property writes are allowed, addEffect/setTitle/isPermissionCategoryEnabled throw. F29 Frame removal:
  onBreak fires (deferred) for /setblock replace+destroy, /fill, /clone, script setBlockType, creative and survival
  breaks — not for setPermutation; pistons can't move it, explosions don't destroy it; when the support goes the frame
  stays floating (no event).
- F30 Rights (cheats off, real clients): Members are refused GameDirectors commands by the engine; `/filmcam:fix`-style
  Any commands work; `@a`/`@p` are refused even for Operators (permission.selector), `@s` and names work; enum values
  are NOT enforced (validate in the callback). F31 ActionForm bodies up to 1 MiB reach a client intact.
- The E2E harness's read-only check (`recordForm`: "world.setDynamicProperty throws") never fires — that write is
  allowed in before-events; use `player.inputPermissions.isPermissionCategoryEnabled(...)` (throws there). The 2.8.0
  reference is wrong that getLightLevel throws in unloaded chunks and that onBreak fires only in destroy mode.

Stage 1b, 2026-12-13 (`spikes/stage1/FINDINGS.md` "Stage 1b — S11–S16"; BDS 1.26.30.5 / 1.26.66.1 / 1.26.70.3, bots on 1.26.66.1; verified by an independent re-run on fresh world copies unless marked "own evidence"):
- F32 (S11) Our own item writes fire `playerInventoryItemChange`: every write that changes the item — ContainerSlot `setDynamicProperty`/`setLore` through `getSlot(n)` or the Mainhand slot, a `getItem` copy + `setItem`, a delete — fires exactly one event per subscription, in the same tick after the call returns, selected slot or not (`beforeItemStack` = the old value); `setItem(getItem())` and writing the value already stored fire nothing; `ignoreQuantityChange` drops only amount changes. So the event is no viewfinder exit, and as a check it needs typeId + camId. (3 builds; re-run on 1.26.66.1 and 1.26.30.5)
- F33 (S12) `ContainerSlot.typeId` throws on an empty slot ("The container slot is either empty or is no longer loaded.") while `hasItem()` is false → call `hasItem()` first (3 builds). Own evidence (1.26.66.1; 1.26.30.5 within 16 %): slot typeId ≈ 2.8 µs, slot getDynamicProperty ≈ 5 µs for ≈ 240 B (≈ 4 ns per char), item copies (`getItem`/`getEquipment`) 7–10 µs at any size, a cached slot 0.4 µs; the 5-tick check ≈ 11 µs. Script changes of `selectedSlotIndex` fire `playerHotbarSelectedSlotChange` once each (same tick, after the setting callback; none when unchanged); inside the handler `selectedSlotIndex` reads the current slot, not `newSlotSelected`.
- F34 (S13) `system.runInterval` failure: a throwing callback is never unsubscribed (200/200 runs; one content-log error per throw); `clearRun(self)` inside stops later runs (the rest of the callback still runs); within a tick intervals run in creation order and a clearRun of an interval still due this tick does NOT cancel that run; a new interval first runs +1 tick from any context (op, after-event, inside a callback); `system.run` is +0 inside an after-event, +1 from a system.run callback; `runTimeout(0)` +0. Own evidence: a callback longer than a tick stretches the tick (no skip, no queued runs). **The default watchdog interrupts a script hung 10 s and then shuts the whole BDS down** (exit code 6; 1.26.66.1) — no safety net for the slice.
- F35 (S15, own evidence: sims on 3 builds + a bot on 1.26.66.1) Setting `selectedSlotIndex` back inside `playerHotbarSelectedSlotChange` applies at once and re-fires the event exactly once (new = the pinned slot — ignore it to avoid a loop), also when deferred with system.run; `previousSlotSelected` is the raw old index (a wrap = |new − prev| = 8); a real client's change fires the event and the set-back reaches it as one `mob_equipment` (selected_slot = pinned, no player_hotbar). Whether the retail hotbar follows is R5.
- F36 (S14) World string dynamic properties: ≤ 32,767 UTF-8 BYTES per value, as for items (3 builds; 32,768 throws "Argument max: 32767", the old value stays); keys of up to 32,767 chars are accepted in-session (only ≤ 32-char keys tested across restarts); `getDynamicPropertyTotalByteCount()` = Σ (key UTF-8 B + value UTF-8 B + 2) per string (number: key + 9, boolean: key + 2), < 50 µs a call.
- F37 (S14) The world store at scale (1.26.30.5, 1.26.66.1; 192 × 26,647-B frames + 128 × 8,000-B records = 6.17 MB verified, doubled to 12.34 MB own evidence): average writes 0.05–0.4 ms (max 4), write/read costs flat in the store size, `getDynamicPropertyIds()` ≈ 0.2 µs per key, 20 TPS, byte-exact through restarts, nothing sent to clients (bot); **every 30-s autosave writes the whole world-property blob into LevelDB even when nothing changed** (disk traffic ≈ the store size per 30 s, ≈ 0.74 GB/h per 6.2 MB; the save tick +7–19 ms). Load time showed no measurable dependence on the store size (±0.6 s noise).
- F38 (S14) Durability: a world-property write survives a crash (SIGKILL) only if an autosave (every 30 s) or a clean stop followed it — later writes are lost whole — and `system.currentTick` rewinds to that save too (1.26.30.5, 1.26.66.1; refines "currentTick persists across restarts", which holds for clean restarts). Two graceful stops with ≥ 6 MB stored hung until SIGKILL in S14; not reproduced in 5 later stops, cause unknown.
- F39 (S14) Record sizes on real 80×60 captures (S6 stage): the largest legal W1 store record is 26,647 B (header ≤ 1,024 B); R1 (4 byte-planes of the P1 token set; spike code `spikes/stage1/scripts/s14_codec.js`) = 7.3–7.5 % of W1 (median ≈ 1,880–1,930 chars of 25,603), worst case 25,806 chars (a record ≤ 26,850 B), round trip exact in the engine (192/192, 24/24, noise 4/4). The real `core/capture_plan.js` costs 155–660 ms of script time per photo on emulated BDS (2–4× the S6 prototype behind F25) ≈ 1.6–6.6 s at RAY_MS 5.
- F40 (S16) Item data stays byte-exact (values, raw lore, typeId, amount) through: a shulker box broken (pickaxe or /setblock destroy), carried as an item and placed again; hopper → chest; a dropper; a death drop picked up by another player; the ender chest (real client); a bundle; decorated pots, shelves and armor stands (given back when broken or killed); /clone (copy and move) and /structure (memory, disk, StructureManager) — the copies name the same roll. (1.26.66.1; the dropper, the bundle path, shelves and armor stands: own evidence)
- F41 (S16) What a script can read: block containers with `minecraft:inventory` (chest, trapped chest, barrel, shulker boxes, copper chest, hopper, dropper, dispenser, furnace, brewing stand, lectern, jukebox), chest/hopper minecarts and chest boats, item entities (`EntityItemComponent`), bundles (ItemInventoryComponent, weightLimit 64 = one of our items), every online player's ender chest (`minecraft:ender_inventory`, 27 slots — use getItem/setItem: ContainerSlot throws there on 1.26.30.5 and 1.26.66.1, works on 1.26.70.3) and the cursor (`minecraft:cursor_inventory`, own evidence). Not readable: the ender_chest / decorated_pot / shelf / crafter / chiseled_bookshelf / flower_pot / frame blocks (no component), armor-stand equipment, offline players; a shulker box ITEM's contents only on 1.26.70.3 (27-slot ItemInventoryComponent, read while holding the ItemStack — an unreferenced getItem() copy throws), not on 1.26.30.5 / 1.26.66.1.
- F42 (S16) `world.afterEvents.blockContainerOpened/Closed` fire for a real client in the same tick as after.playerInteractWithBlock (chest, trapped chest, barrel, shulker box, copper chest, hopper, ender chest; openSource.entity = the player; the contents are readable in that tick); simulated players fire blockContainerOpened for chests, shulker boxes and ender chests but never playerInteractWithBlock, and never open a barrel (refines the inherited sim fact); decorated pots and shelves open nothing; entityContainerOpened subscribes on all builds (firing untested). Decorated pots and shelves (INTERACTIVE_V1) and armor stands take a held camera, film or snapshot. A death's drops already exist inside entityDie (≤ 1.6 blocks away; ≤ 1.8 at +1 tick); `keepOnDeath = true` keeps an item through death and respawn (1.26.30.5, 1.26.66.1).
- F43 (S16) Sweep costs (1.26.66.1, emulated): a 36-slot scan with cached ContainerSlots 10–23 µs vs getSlot(i) each time 77–117 µs vs getItem copies 270–307 µs (full inventory); the ender inventory via getItem 10–13 µs empty / 160–200 µs full; ≈ 9 µs per item entity for itemStack.typeId (own evidence).
- Kit fact (unnumbered, S16, BDS 1.26.66.1): chunks a simulated player has just entered may stay non-ticking for seconds to minutes outside a ticking area (no redstone, frozen item entities, setBlockType throws 'not loaded and ticking' while isChunkLoaded() is true) → E2E scenes with redstone or item physics stay inside the E2E ticking area.
Retail render probes P2, 2026-12-13 (`spikes/render-p2/FINDINGS.md`; retail Android 1.26.70.3 vs BDS 1.26.70.3):
- **R1 passes:** the `hud_screen.json` overlay (4:3 window 1440×1080 px on 2400×1080, 85 % side masks, brackets, centre
  mark, night/thermal tints) shows per VF code; the title box is hidden by the nested-path modifications
  (`hud_title_text/title_frame/title_background`, `…/title`) with `insert_back` bindings; TITLE_CLEAR leaves nothing.
  The held camera's first-person model covers the window's lower right (R8 input). The client's FOV slider is 60°.
- **R3 passes for fine:** the scaled `filmcam_pic` label (font_scale_factor 0.24 → 192×144 GUI px) shows the F5
  picture, the inverse binding on `long_form_scrolling_content/label_offset_panel/main_label` hides the body text; on a
  phone no button is visible under a fine picture without scrolling (0.20 would show one). **JSON UI `'%.Ns'` slices
  UTF-8 BYTES** ('§' = 2): only the `'%.9s'` half of the fine marker test matches. The simple tier (F6) renders but
  with 20 % black column gaps (1-texel advance gap) — fine is the better default. The caption takes the marker's last
  colour code ('§p' = gold) unless reset.
- `minecraft:transformation` rotates a custom block's selection box with its geometry (a long press on a rotated
  frame breaks the frame, not the wall). All 12 icons, the table's `*`/up/down faces and the 20 frame permutations
  render as drawn; names correct in EN and RU. Heat particles: colours via MolangVariableMap work; points inside a
  mob's AABB are hidden by the mob's own body (put them on the viewer's side, larger).
- **Scene joins ("Door"):** a NetherNet scene's first join fails with "Door" / InitialConnection-83 when «Trust and
  Join» comes more than ~14 s after PLAY (BDS sends for ~14 s, then closes its UDP session; the client's late packets
  hit a closed port). Tap «Trust and Join» within ~6–10 s; after a failure PLAY again on the SAME scene (no prompt the
  second time); never restart the scene or the game after a "Door". This explains the 2026-12-12 failures (the scratch
  join script never tapped Trust).

Engine areas, 2026-12-13 (P3–P5 E2E on BDS 1.26.66.1 and 1.26.70.3 with simulated players unless marked; each in a
committed E2E or unit test of its area):
- F44 (A) Script `setPermissionCategory` DOES fire `world.afterEvents.playerInputPermissionCategoryChange`, the next
  tick, batched in the order 2, 5, 6 (corrects F27); BDS sends no event when `/inputpermission` sets a lock to the value
  it already has. So the viewfinder classifies each event (core `lockChangeAction`: never drops one of our categories;
  a category we never lock lowers; a re-lock of ours is ignored; an enable of ours lowers only if it reads enabled now).
  A teleported simulated player keeps `isOnGround` = true for ~3 ticks.
- F45 (A, B) `dimension.getEntities({ excludeGameModes: [GameMode.Spectator] })` returns PLAYERS ONLY — every
  non-player entity is dropped. Filter spectators in JavaScript (ctx.visibleEntities, B's cameraEntities and A's
  thermal query do).
- F46 (B) `getBlockFromRay` maxDistance counts CELL STEPS (≈ |Δx|+|Δy|+|Δz| of the cells), inclusive: a block 67.7
  blocks out on a diagonal is missed with 70 and hit with 100 → cast with core `castSteps(from, dir, dist)`.
  `isChunkLoaded()` is true exactly for TICKING chunks (ticking areas, and per player chunk distance² ≤ 17 at tick
  distance 4 — REFINED by F153: a clipped diamond |dx| + |dz| ≤ d + 1, |dx|, |dz| ≤ d, seen at tick distances 4, 6 and 8; a
  simulated player ticks it only where something else holds the chunks in memory); outside them chunks can still be in memory: `getBlock` → undefined, and a ray can RETURN a hit whose
  `block.typeId` / `location` getters throw LocationInUnloadedChunkError (CORRECTED by F179: `location` does not throw,
  only the block data do) (read them inside the try). Chaining a
  `getItem()` copy's ItemInventoryComponent container CRASHES BDS 1.26.66.1 — hold the stack in a local first.
  after.playerSpawn of a new simulated player fires later in its spawn tick (items given in that tick are seen).
- F47 (D) A player's survival break of our frame fires before.playerBreakBlock, onBreak and after.playerBreakBlock in
  the same tick; onBreak runs outside restricted mode (setBlockType, addItem, spawnItem work inside it);
  `/setblock <frame> destroy` over a frame fires onBreak once with e.block = the new frame; `/setblock <frame>
  replace` over a frame fires NO onBreak (refines F29 for a block replaced by itself); a script `setBlockType(frame)`
  over a frame fires nothing and resets its states (pic 0, block_face 'down').
- F48 (E, bots on 1.26.66.1) A custom command returning Success without a message sends no command_output packet; a
  Failure without a message sends message_id "" (an empty red line on the client is likely) — player refusals that
  already chatted return Success.
- Beta-flow rehearsal, 2026-12-13 (retail Android 1.26.70.3, a LOCAL world hosted by the client, the real
  dist/FilmCamera-v0.1.2.mcaddon): the import works from the Files app's internal storage › Download (the Downloads
  shortcut may stop offering Minecraft — its URI loses the .mcaddon name); activating the BP brings its RP along; the
  game's 26.70 world creation says «Создать мир» → a «Создать из...» store page → the green «Создать мир», the pack
  button «Включить», «Игра по сети» with «Видят игроки в локальной сети» on by default, the achievements warning at
  «Создать». R2 measured: raising at BASE_FOV 60 magnifies the normal view by 1.125 (setFov 66 ≈ the normal view with
  the slider at 60, creative, standing) — open until the iPad confirms (BASE_FOV 66 would keep 1×).
- F49 (integration walk, BDS 1.26.70.3 probe, 7 hits) `BlockRaycastHit.faceLocation` is NOT the typings' offset from
  the block's corner: for solid blocks it is the FRACTIONAL part of the hit point, so on East, Up and South faces the
  coordinate along the normal reads 0 instead of 1 (West correct), and for liquids (water, lava) it is (0,0,0). Never
  compute the hit point as block.location + faceLocation — use the ray's entry into the hit cell (core/raymath.js).
  COMPLETED 2026-12-24 (the photo bench, BDS 1.26.71.1 only, 508,316 recorded casts, 4 with the point at another place on the
  face): it is the distance to the cell's corner modulo 1 and UNSIGNED: a pushed plant's box that begins 0.15 below its cell
  reads 0.15 (core/photo/thin.js finds a plant's place with it).
- F50 (B, BDS 1.26.66.1 E2E probes) F49 holds on 1.26.66.1 too (lava Up (0,0,0); magma Up (0.5,0,0.5); magma East
  (0,0.5,0.5)). A ray that STARTS inside a full-cell block (persistent leaves, a cobweb) returns that block at the face
  the ray leaves through, on all six sides (the face rayExitCell names; faceLocation 0 on its normal). Plants (tall
  grass, flowers, saplings, ferns, short grass) are hit as per-position offset boxes that can reach past their cell;
  from outside the engine names the face the ray enters. A standing photographer INSIDE tall grass gets the blades in
  64–80 of 192 pixels of a level 16×12 capture (known for the beta).
- Retail walk, 2026-12-13 (retail Android 1.26.70.3 vs BDS 1.26.70.3, touch): **R1 passes** — the Aim / Shoot
  (interact_button) button stays on screen in every raised state and fires itemUse; a tap on a block within reach fires
  before.playerInteractWithBlock (isFirstEvent true, after a playerSwingStart) and now shoots; a tap on the sky or far
  terrain fires nothing; a tap on a mob within reach is an attack (no playerInteractWithEntity). **R5 passes on touch**:
  getMovementVector reads the joystick under the Movement lock. The touch Sneak button is a TOGGLE and a script's
  `player.isSneaking = false` is re-asserted by the client within 0.5 s (so a Sneak-lower leaves the player crouched —
  touch players are taught Jump to lower; COMPLETED by F133: on a RAISED camera the first Sneak tap often does nothing
  visible and the lower then comes at the next tap with the player STANDING — so not every Sneak-lower leaves the
  player crouched —, and the menu needs the camera lowered, the player standing, then Sneak + Aim).
  `player.setRotation` does not move a real client's view (a teleport with a
  rotation does). The in-world pause Settings on Android 1.26.70.3 has no Language entry (main menu → Settings →
  Language, then rejoin the same scene: no trust prompt). `scene.sh console reload` picks up an edited probe file in the
  scene's BP copy. A photo on the retail scene cost 310–338 ms of script on average (max 667 ms), ~3.4 s at 20 TPS.
- Simulated-player kit (D, B): `breakBlock` does nothing until the sim has been teleported after spawning;
  Direction.North on a feet-level custom block does nothing (use the default face); `isFirstEvent` from
  useItemInSlotOnBlock is not always true (keep one sim's taps ≥ 10 ticks apart: the press debounce); Adventure sims
  fire the block before-event; which chunks are dead depends on the world's history (a removed sim or ticking area
  unloads its chunks at once).
Stage 2 and the v0.2 areas, 2026-12-13 … 17 (`spikes/stage2/FINDINGS.md` — four spikes, each re-checked by a skeptic
whose corrections win; the area E2E tests on BDS 1.26.66.1 unless marked; "retail" = Android 1.26.70.3, emulator):
- F51 (render, retail) **True-colour glyph pictures are pixel-exact:** 16 font pages E2–F1 (U+E200 + a 12-bit code,
  solid 9×10 ink) drew every pixel of 80×60, 120×90 and 160×120 pictures with zero colour error in an ActionForm body
  (19,200 / 19,200; 240×180 works too, 320×240 wraps); no gamma, no tint, no first-join glyph bug in 4 fresh joins.
  The 1-texel gap after every glyph (F10's dark columns: 43 % of a row at scale 0.24) closes with a SECOND label bound
  to the same text, shifted right by half an advance (5 × scale GUI px) inside a zero-height holder ([100%, 0],
  top-left) — a second label in the backing itself doubles the height. No alpha trick closes the gap. The client ships
  font pages 00–D7, E0, E1, F9–FF: E2–F8 are free (0.3 uses them all). A 160×120 picture adds ≤ ~0.3 s to a form's opening (98–533 ms on
  the software GPU); building its body costs ~3–5 ms on the server. The spike drew LINEAR levels (17·v); the shipped
  perceptual levels and the grey page F2 are generated the same way and were first seen in the v0.2 retail walk.
- F52 (capture) The v0.1 grain and lavender sky came from the 128-colour palette + Bayer dither, not from the capture.
  Linear 12-bit levels shift hues in dark scenes (46 % of a night capture's dark pixels; 3.7 % with the perceptual
  levels). A capture in ONE tick freezes the server 0.13–0.73 s — always slice. The same frame costs 1.5–2.1× more
  script time in 5-ms slices than in 20-ms slices (S: 264–266 ms over 12 ticks against 396–570 ms over 72–94).
- F53 (thermal) `player.spawnParticle` THROWS beyond the ticking range; hostile mobs despawn beyond ~44–48 blocks from
  every player (E2E scenes) (F172: untouched ANIMALS too, at 44.2–45.0 blocks from the only player, tick distance 4);
  uncapped occlusion rays cost 1.4× v0.1 in dense scenes (hence the ray cap and the
  10-tick occluder cache); under the viewfinder's locks a Creative flyer hovers with drift 0 (retail).
- F54 (T review) **`getEntities({ closest: n })` counts EVERY direction:** 60 chickens beside the viewer filled a
  `closest: 48` query and a cow 24 blocks ahead was never returned. Ask wide, read one location each, keep the nearest
  inside the view cone (core `nearestInCone`), then do the full reads.
- F55 (T review; cow.json identical in the 1.26.30.5 / 1.26.66.1 / 1.26.70.3 data) `spawnEntity('minecraft:cow')` gives
  a calf 5 % of the time (scale 0.5): `triggerEvent('minecraft:ageable_grow_up')` makes an adult,
  `'minecraft:entity_born'` a calf. E2E checks that depend on a mob's size must grow it up.
- F56 (Q, probe) A ray that starts 0.01 inside ANY full block (stone, a log, grass, glass, our table) returns that
  block at the face it leaves through (extends F50) — a re-cast must never start inside the next cell. KNOWN v0.1
  BUG kept for bit-exactness: from inside a full-cell block that rays hit (cobweb, powder snow) the own-cell rule also
  skips the next solid blocks (up to 3, then haze); the fix (own-cell rule for a pixel's first cast only) changes v0.1
  results and waits for a decision.
- F57 (Q) E2E kit: a plant placed by /setblock on water or beside lava does not stay put — photographed scenes must be
  static or compared in lockstep; slowed mobs packed 0.5 block apart still push each other (keep crowds out of the
  line a check depends on).
- F58 (sound) This Mac's ffmpeg has only the experimental native Vorbis encoder, which writes two channels only; the
  shipped sounds are the synthesized mono WAV takes (the game documents .wav, .ogg and .fsb; a two-channel file is not
  placed in the world). The emulator's audio path is silent (−85 dBFS in recordings): sounds are heard first on a
  real device.
Integration round, 2026-12-17 (four seams between the merged v0.2 areas — handbook and commands, entity queries, the
whole path through the real shutter, the v0.1.2 world upgrade — each built, then reviewed adversarially with mutation
checks; BDS 1.26.66.1 in Docker under emulation on this Mac unless marked, never the iPad; each in a committed test):
- F59 (entities) F54 hit the camera too: the v0.1 picture query asked `closest: 2 × 64`, so with 128 or more entities
  nearer in ANY direction (a pen behind the photographer) the cow in front of the lens was never read (64 chickens and
  no cow at 200 and at 500 chickens). `engine/entities.js` is now THE camera's query: a wide `closest` 1024, one
  location read each, the nearest inside the picture's cone (core/entity_view.js `nearestInCone`, BOX_REACH 5 around
  the feet), then getAABB against the same cone, then game mode and invisibility (F45 kept: never excludeGameModes).
  A capture with the query's entities equals a capture with EVERY entity around (0 differing pixels in 96 + 5 × 24
  poses). The ender dragon is the only vanilla entity whose box reaches more than 5 blocks from its feet (getAABB
  extent 6.5, 2, 6.5, centre 2 above the feet; next: ghast 4.91) → LARGE_TYPES asks for it by type.
  `spawnEntity('minecraft:ender_dragon')` works in a peaceful world (a spider is refused). Cost of all entity reads of
  one shutter tick: 0.7 ms with 150 mobs behind the photographer, 2.1–2.3 ms with 500, 3.7–4.0 ms with 626 of which
  165 stand within 5 blocks (the v0.1 query 1.0–1.2 ms in all three); per entity a location read ≈ 1.4 µs, getAABB
  2.7 µs, getEffect 0.7 µs; getEntities returning 500 entities ≈ 0.3 ms.
- F60 (weather events; corrects F22) `weatherChange` names the dimension "overworld" for a /weather command and for
  Dimension.setWeather but **"Overworld" (capital O) for a change the weather cycle makes itself** — compare without
  case (v0.1.2 dropped every natural change: in a survival world a frame's weather never followed the sky). The
  events fire in the command's own tick. Two changes within about 100 ticks: the second fires NO event (the engine
  compares with the weather its fading rain / lightning levels still imply). When the clear time of `weather clear
  [ticks]` is up the cycle starts a thunderstorm by itself (a plain `weather clear` sets 6,000–18,000 ticks); the
  /weather duration is in ticks. `dimension.getWeather` is undefined at runtime with the 2.8.0 manifest.
  **A night's sleep that ends rain or thunder fires NO weatherChange** (8 of 8 sleeps).
- F61 (the sky's light tells the weather by day; corrects F21's noon values, which were mid-fade) `getSkyLightLevel`
  at the world's top (y 319; it does not throw above the build height either) for time of day 0…12000 reads 15 clear,
  12 rain, 10 thunder when settled (the level moves by 1 about every 30 ticks after a change); night 14000…22000: 4
  in every weather; dusk and dawn fade between. So a picture's weather is: by day what the open sky's light shows
  (engine/capture_world.js `shutterWeather`, SKY_WX), else the word `after.weatherChange` stored in `filmcam:wx`; a
  settled clear sky by day writes 'clear' back. Left over, at night only: after a slept-through rain with no daytime
  picture the next night still says rain. The four settled values are asserted by the E2E on every run.
- F62 (reads outside the build height; a Creative flyer) at y 330 / 322 and y −70 / −200 `getBlock` and `getBiome`
  throw LocationOutOfWorldBoundariesError and `isChunkLoaded` is false, but light reads and `getBlockFromRay` work (gold
  at y 319 hit from y 322, the bedrock underside from y −70): a level picture there is sky above the horizon and haze
  below, the caption has no biome, nothing throws.
- F63 (pending captures) `tickingarea remove` leaves `isChunkLoaded` true in the same tick and false one tick later
  (F174: after the API's `removeTickingArea` still true one tick later, false from tick 2 on; the command was not
  re-read). A
  capture whose chunks unload before its rays are cast is stored as a haze frame (reach 0) with no message (pinned by
  an E2E; an owner question). A photographer who teleports 500 blocks away, changes dimension or leaves the game with
  three frames pending gets all three: pose, FOV, dimension and mobs are the shutter tick's, blocks are read when
  their rays are cast (a wall built one tick after the shutter is in the frame, a mob removed after it too). A world
  closed while frames expose leaves them blank and counted (persist E2E 'flow: the world closes…').
- F64 (worst case) a 160×120 frame of noise is a 103,682-B store record in FOUR world properties; its R1 decode takes
  34–41 ms and its P2 encode with the size ladder 221–234 ms, each in ONE develop step (snapshot 11.5 KB, Photo Frame
  record 11,587 B of 12,288). A bound, not a typical cost: 36 recorded real 160×120 captures give P2 pictures of
  2.2–6.7 KB with 53–93 colours (computed in node), R1 records 2.6–12.5 KB.
- F65 (upgrade from 0.1.2, proven on a genuine v0.1.2 world: real shutter, table and taps, a real-client bot; then
  v0.2 on a copy) the world loads with no content-log error and NO world property rewritten (47 of 47 byte-identical,
  items, chest, frames and preferences too); a half-shot roll goes on (frames 0–4 W1 80×60, the next R1 160×120);
  old frames develop into P2 pictures at their own 80×60 — the picture v0.1.2 made of them, in true colour (block
  means within 5.9 of 255; fixture `tests/unit/fixtures/world_v012_developed.json` = v0.1.2's own development, NEVER
  regenerated; since the second fix round that is the development with `{tintTexture: 1}`, still within 5.9 with
  0.2's sky — today's darkens the biome-tinted grass and leaves by TINT_TEXTURE, 4,420 of the fixture's 14,400 pixels
  (block means 15–24 off in colour, B/W and night with 0.2.0's development), and since 0.2.1 it also draws the blocks of
  the MAP_TEXTURE entries in their textures and every block's east/west faces at 0.6: 7,464 of the 8,992 block pixels
  those reach move, and TINT_TEXTURE per channel drops 191 of the tinted pixels a blue level — no other pixel (block
  means 17–26.5 off: upgrade.test.mjs; the frames were shot at noon, so the frame's light moves none); old P1 snapshots
  open on page F5; a
  full v0.1 roll the camera could not rewind is rewound at the next press with room; a stored tier 'simple' reads fine.
  The 'upgrade:' E2E passes on 1.26.66.1, 1.26.70.3 and 1.26.30.5. Downgrade (0.2 → 0.1.2, measured): BDS loads the
  lower pack without a warning; 0.1 data keeps working, 0.2 frames and snapshots read 'damaged', a Photo Frame with a
  P2 snapshot reads empty and a tap hangs another snapshot OVER it; a shot under 0.1.2 drops the film's `dev` list.
  Untouched 0.2 data reads again under 0.2.
- F66 (a session WITHOUT the add-on destroys its items; one run, a bot as the real client) a world still naming pack
  0.1.2 with only 0.2.0 installed starts WITHOUT the add-on on BDS ('Configured pack … was not found and was ignored',
  'Pack Stack - None'; the other way round the lower pack loads silently — a BDS host must rewrite
  world_behavior_packs.json). In that session the joining player's inventory lost all 10 add-on items and a chest in a
  loaded chunk all 8 snapshots (vanilla items stayed); the 5 Photo Frame BLOCKS kept type, states and records; all 47
  world properties and the player's properties survived — the 37 raw frames stayed in the store with no item naming
  them. A local world does not follow an imported higher pack version by itself (retail Android 26.70, F90; the iPad
  unverified).
- F67 BDS does not keep a player's input-permission locks or hidden HUD elements across a server restart (a bot left
  with Movement / Jump / Sneak locked and 12 HUD elements hidden and spawned with all enabled), while its night-vision
  effect and dynamic properties stay — after a restart the marker's unlock and HUD reset are no-ops.
- F68 (simulated-player and E2E kit) a sim's block taps reach the server at most once per 10 ticks, and a block tap 4
  ticks after the same sim's itemUse fires nothing — a double tap under 10 ticks cannot be tested in E2E; a scripted
  answer may be an async function (the form stays open until it resolves); after `sim.remove()` a sim of the same name
  can be spawned again (new id); a sim places a bed with `useItemInSlotOnBlock(slot, floor, Direction.Up)` and sleeps
  with `interactWithBlock(bed)` (isSleeping for 100 ticks); the harness runs with doDayLightCycle off; `console.warn`
  can be wrapped when a test module loads, which lets a persistence test read load-time log lines; the baby rule (F55)
  holds for sheep, cow, pig, chicken and villager_v2 on all three builds (24 spawned villagers: a child in 71 % of
  runs); a hot reload from a checkout under /private/tmp once read a rewritten file at its old size (compare
  checksums before /reload); the book persist test saves captureLoad light, so later persist phases run at light.
- F69 (bot kit) BDS keys an offline-mode client's player data by the SelfSignedId in its client data and
  bedrock-protocol draws a new one per connection — with `skinData: { SelfSignedId, DeviceId }` fixed per bot name the
  inventory and properties persist across joins and restarts (not yet in tests/e2e/bot/lib.mjs); the console's `op` of
  such a client is not persisted; with three BDS running the pure-JS RakNet bot stalls after 2–5 minutes.
Fix round and the first retail walk of v0.2, 2026-12-17/18 (BDS 1.26.66.1 E2E unless marked; the walk = retail
Android 26.70 in the emulator, touch, against BDS 1.26.70.3; each walk claim re-checked by a skeptic):
- F70 (E2E probe 'capture: the add-on's own blocks in a photo'; corrects the 'mid-grey' log of v0.2's first builds)
  The engine DOES report a custom block's `minecraft:map_color`: color = tintedColor = the JSON value, tintMethod None
  (table #7A2A2A, frame #8B6A3E; localizationKey 'DarkroomTable' / 'PhotoFrame') — before the ownBlocks rule both were
  drawn in those map colours, though logged as 'block ids without a colour'. getBlockFromRay hits the Photo Frame by its
  real 14×14×1 plate (front at z + 15/16; a ray through the cell's corner reaches the wall behind; with
  includePassableBlocks false it passes through — no collision box); the Darkroom Table is a full block.
- F71 (sim kit; refines F28 and F68) BDS 1.26.30.5 reports a simulated player's useItemInSlotOnBlock taps with
  isFirstEvent FALSE, 1.26.66.1 and 1.26.70.3 with true; a tap after 10 quiet ticks passes the press debounce on every
  build, so the shot gap is what drops a second tap at +10 ('flow: the shot gap' checks its premise with
  core/press.js newPress over the raw events it records).
- F72 (retail, touch; the skeptic's runs) A double tap is one frame: 11 of 11 (6 on the Aim / Shoot button, 5 on a block
  within reach). On the button a second press 0.20 s after the first or back to back never reaches the server (one
  itemUse); at 0.25–0.45 s it arrives 5–10 ticks later and the shot gap drops it; a block's second tap arrives 4–8
  ticks later and is dropped. Tapping steadily every 12–13 ticks: 5 shots, then 'Camera busy' alternating with shots
  (3 pending captures). The shutter's actionbar line and fade show 0.2–0.3 s after touch-down.
- F73 (retail, end to end) A raw 160×120 store frame dumped before developing, developed in node with the shipped
  core/develop.js, equals the in-game snapshot made from it at the Darkroom Table 19,200 / 19,200; every viewer draws
  every width pixel-exact (also P1 v0.1 snapshots on page F5). The COLOURS are exact to the design but not to the game:
  at the same pose the picture's grass ground was ~1.8–2× brighter (game (81,100,56) vs (160,182,99)), the sky lighter
  and lavender near the horizon, the sun ~14° low at time 1300 (a linear angle instead of the celestial curve) and round
  16° instead of the game's ~10° square; tall grass, large fern, bush and sugar cane untinted (0,81,0).
- F74 (retail, the thermal view at f714cb2) a 3-block wall hid the mob (the span is measured along the slanted line);
  getBlockFromRay({includeLiquidBlocks: true, includePassableBlocks: false}) passes through 6 blocks of water to the
  ground (BDS 1.26.70.3; with includePassableBlocks true it stops at the surface), so deep water hid nothing; with 24
  cows 6–14 blocks ahead 4 cows ~25 blocks away in clear sight got no marker in 3.5 s (the 40-ray budget, nearest
  first); fire never got a hot marker, 2×2 lava pools 8–9 blocks away under a shallow look none either; lava markers
  sat half under the surface. Custom command descriptions (plain strings in commands.js) show in English in a Russian
  client's chat autocomplete; the eject confirmation (MessageFormData) body draws in the smooth font (v0.1 too).
Second fix round, 2026-12-17/18 (E2E on BDS 1.26.66.1 and 1.26.70.3 in Docker under emulation on this Mac unless
marked, never the iPad; each in a committed test, re-checked by its round's reviewer):
- F75 (E2E 'viewfinder: thermal v0.2 water counts as a wall', both builds; refines F23 and F74) getBlockFromRay with
  includeLiquidBlocks true and includePassableBlocks false passes 1, 3 and 6 blocks of water and returns the block
  under it; with includePassableBlocks true it returns the water at the surface. `getBlock` of water: isLiquid true,
  isWaterlogged false; a cow standing on the floor of water 1–6 deep reads `isInWater` true.
- F76 (E2E 'viewfinder: thermal v0.2 hot blocks the walk missed', both builds) No getBlockFromRay returns fire: aimed
  at a fire cell's middle, passable blocks on or off, the ray lands on the block behind; `getBlock` reads
  'minecraft:fire' (block_colors_v1 flags both fires hot; soul fire was not probed — FIRE_TYPES reads it the same way).
  Read in the cell in front of a struck face, fire was marked 5–8 ticks after the raise; the jittered grid marked the
  test's 2×2 lava and magma pools at 65–68 ticks (its 4th cycle).
- F77 (E2E 'viewfinder: thermal v0.2 the water walks' cost', Date.now in 1-ms steps over 15 emissions, a loaded Mac)
  A `getBlock` read with isLiquid costs 10.7 µs on 1.26.66.1 — the iPad's build — and 2.7 µs on 1.26.70.3 (4×); an
  occlusion getBlockFromRay to a mob 10–25 blocks away 20 / 10 µs. 40 squids 1–6.5 blocks under an 8-deep sea need
  526–530 water reads an emission (8 ms / 3 ms) without WATER_READ_BUDGET; with it the emission tick averaged 7.4 ms on
  1.26.66.1 and 5.0–5.8 ms on 1.26.70.3, against 3.7 / 5.1 ms for the 28-cow herd in the same runs. Squids under
  slowness 255, teleported back every tick, stay put and read `isInWater` true.
- F78 (the same E2E as F76, both builds) The hot grid's rays (includePassableBlocks true) strike a standing torch and a
  lantern by their shapes: both marked 6–8 ticks after the raise.
- F79 (E2E 'capture: map_color probe', plains; corrects F8 for 1.26.70.3) BDS 1.26.30.5 and 1.26.66.1 alike: grass
  block, short grass and fern color 1, tintedColor (0.573, 0.737, 0.345), method Grass; leaves color 0.541 × the
  foliage tint — oak, jungle, acacia, dark oak, mangrove (0.25, 0.361, 0.098) DefaultFoliage, birch (0.272, 0.354,
  0.18) BirchFoliage, spruce (0.206, 0.325, 0.206) EvergreenFoliage (the frozen table holds birch and spruce leaves for
  untinted); vine color 0.667, tinted (0.308, 0.444, 0.12); water tinted (0.118, 0.355, 0.961); tall_dry_grass (1, 1,
  0), method None; NO map_color: tall grass (both halves), large fern, bush, reeds, azalea and cherry leaves,
  waterlily, poppy, oak sapling, melon stem, firefly bush. BDS 1.26.70.3: the tinted ones the same, but EVERY probed
  block has a map_color — the untinted ones their map colour with method None (tall grass and its kin, poppy, sapling,
  azalea leaves, waterlily (0, 0.486, 0); cherry leaves (0.949, 0.498, 0.647)). Today's code reads map_color only for
  biome-tinted table entries (with biomeTints birch and spruce leaves too), the grass-tinted ground under a
  GROUND_TINTED plant and unknown ids — never the plant's own.
- F80 (the retail calibration: Android 26.70 in the emulator — software GLES, NOT the iPad — against BDS 1.26.70.3,
  plains, time 1300; the same pose on screen and in a picture; tests/unit/sky.test.mjs RETAIL, develop.test.mjs,
  capture_rules.test.mjs RETAIL_LEAVES) The 160×120 picture at vfov 60 maps onto the raised 4:3 window as x = 1203 +
  (i − 80)·9.1, y = 549 + (j − 60)·8.93 screen px (fitted on the wool wall's block edges; the walk skeptic's f = 857 px
  does not fit it). Grass top (82,105,51) over 5,763 cells on two poses (a reviewer's own sample (81.9,105.6,51.0))
  where the tint-ramp entry gives (158,186,102); tall grass (77,99,50); oak leaves: tops (38–48,54–68,15–19),
  north/south faces (33–45,47–65,13–18), east/west (32–40,47–55,13–16). Clear sky by elevation: 2–8° (142,181,226),
  10° (133,173,226), 14.3° (120,162,226), 20° (111,155,226), 31° (103,148,226); rain: horizon (123,138,154), 31°
  (124,127,131); midnight (10,13,23) throughout (a walker's shot assumed at time 18000) — one framing (facing the sun
  24° off: the view offset −29, F100) and a rain still fading (F105). The sun: a white square
  centred 32.3° up (the celestial curve gives 32.0°, the old linear angle 19.5°), 8.5° across; its halo adds
  +64/+64/+26 at its edge and is gone by 15.5°. In rain blocks show 0.85 of their clear colour (the L 12 brightness,
  0.837, already gives it). Off and not calibrated: a pond's dirt bottom under water, game (59,100,124) vs picture
  (81,99,160); wool and concrete 1.2–1.3× brighter in the picture (lime (81,139,12) vs (65,109,14): map colours
  brighter than the textures, FACE_SHADE E/W 0.65 vs ~0.6); no haze on the game's screen where the picture's starts at
  48 blocks; grass-block sides are dirt in the game; flowers have the PLANT colour (0,124,0) in the frozen table, the
  game shows poppies, dandelions and cornflowers red, yellow and blue. No samples of sunrise, sunset, dusk, dawn,
  thunder, the moon, or grass under water.
- F81 (sim kit, both builds) A simulated player's getHeadLocation() is 1.52 above its feet (y −58.48 at feet −60), not
  a real player's 1.62: the thermal E2E's torch and lantern spots were computed for eyes 1.42–1.62.
- F82 (kit) (a) `*.lang merge=union` duplicates a key not only when two branches change the same line but also
  ADJACENT lines — git's conflict region spans both and union keeps both sides: the base's
  `filmcam.guide.camera.pending` came back beside the texts round's (bf980bb). Before a parallel round edits lang
  lines, compare their neighbours with the other branches; after the merge drop the copy equal to the merge base's value
  and let the lang tests (duplicate keys, the separator rule) confirm. (b) The `/filmcam:inspect` E2E test (e2e_book.js)
  is tagged `{ nocheats: true }`, like the whole flows: a round that edits a tagged test runs `--nocheats` (with a
  filter 836 checks, ~10 minutes). (c) A thermal E2E scene pins its mobs (slowness 255, grown up — F55) and keeps its
  own hot or occluding blocks off every line of sight to them: 'viewfinder: the joystick' failed about once a run with
  a walking cow whose lines crossed the test's magma block — not a lag (every emission reads a fresh box). (d) A test
  that compares captures cast in different ticks starts with `settledClearSky` (e2e_capture.js: `weather clear`, then
  until the open sky's light at the world's top holds 80 ticks — 120–200 ticks seen) and checks the light again at the
  end; doWeatherCycle stays on (F60). (e) A module-level console.warn collector also collects the harness's
  FILMCAM_E2E lines (a check's detail can quote the log): filter them out before counting.
Stage R part 1, 2026-12-17/18 (Codex's plan for real client photos; `spikes/screenshot-research/` on the local branches
`spikes/research-bds` and `spikes/research-client`, each lane re-checked by a skeptic who re-measured the frames and
re-scanned the worlds; BDS 1.26.30.5 / 1.26.66.1 / 1.26.70.3, cheats off unless said; the client = retail Android 26.70
in the emulator against BDS 1.26.70.3):
- F83 **No add-on path keeps a real client frame.** The pixels never leave the photographer's device; in an ordinary
  world an image reaches another player only through the world's resource packs or the add-on's own drawn data.
  (COMPLETED by F140: also when the game itself hosts the world; 'not found on the stand', not 'impossible'.)
- F84 (the Education items) In an ordinary world `minecraft:camera`, `minecraft:item.camera`, `minecraft:portfolio` and
  `minecraft:photo_item` are no registered item types (ItemTypes.get undefined, getAll has none, `/give` 'Syntax error:
  Unexpected'), but `new ItemStack('minecraft:camera')` works on all three builds (portfolio and photo_item from
  1.26.66.1; 1.26.30.5: 'Invalid item identifier'); `BlockPermutation.resolve('minecraft:camera').getItemStack(1)` gives
  minecraft:item.camera (back as minecraft:camera after a reload). The script-made camera behaves as vanilla: a charged
  use of 100000 ticks, used on a block it spawns minecraft:tripod_camera. On the retail client it plays the Education
  shot — letterbox bars (43 of 540 rows), a black frame, then for ~1 s a polaroid holding a real 1:1 crop of the screen
  (CORRECTED by F141: 919×796 px of the view — centred in width, 60 px above the middle — drawn at 0.80, not a 1:1 crop)
  — and keeps NOTHING: no Photo item, the Portfolio says 'You currently have no photos…', [Add Photo] does not count a
  script-made photo_item, no gallery item, no file on shared storage, no record in the world's LevelDB. The tripod's
  'Take Picture' draws nothing. The world's Education flag (level.dat `educationFeaturesEnabled`, throwaway copies; on
  the device the cheat option 'Minecraft Education features', greyed until cheats are on) adds chemistry only (+172
  item types, +2 entities on every build) — no camera, no portfolio, `/takepicture` 'Unknown command'. (COMPLETED by
  F140, F143, F144 and F147.)
- F85 (item JSON) A format-1.10 item with `minecraft:use_duration` + the `minecraft:camera` component gets the charged
  use on BDS (itemStartUse 90000); in format 1.21.120 the component is ignored. BDS writes NO content-log line even for
  an unknown item component — an empty content log proves nothing about item components. (COMPLETED by F145.)
- F86 (the game's screenshot, retail) The pause menu's screenshot keeps a clean central 16:9 crop at screen scale (no
  HUD, held item or RP controls) in Profile → Screenshot gallery (1/100) of that device only. Two buttons inserted at the
  end of hud_screen's root_panel get no touch; `button.screenshot` as a server form's button does nothing. (COMPLETED by
  F148: a pause-screen button of ours does take it.)
- F87 (JSON UI, retail) Form image controls draw the game's own textures by path (`textures/blocks/diamond_block`,
  grass, leaves, glass; uv / uv_size crop; a missing path draws the checker) with no texel in our pack; 1,000 static
  tiles add ~0.1–0.17 s to a form's content. A form draws axis-aligned images only — no perspective, so not a photo.
  Choosing the texture from the form's text: binding_name_override and a literal '#form_text' fail; a view binding and
  button icons are untried. (COMPLETED by F149: both work, pixel-exact.)
- F88 (StructureManager) createFromWorld of 64³: 8–17 ms; place of 64³: 158–299 ms in one tick; 65×1×1 throws; a placed
  copy is alive — copied mobs are new entities that walk and the originals stay (every placement duplicates them); 16³
  ≈ 20 KB raw (~1 KB deflated), 64³ ≈ 1.05 MB raw (~56 KB deflated) in LevelDB.
- F89 (R5, the live replay of a viewpoint — level B; retail Android 26.70 vs BDS 1.26.70.3, re-measured by a verifier;
  `spikes/screenshot-research/replay/`) `setCamera('minecraft:free', {location: getHeadLocation(), rotation})` +
  `setFov(60)` + `hideAllExcept([])` makes the GAME render the current world from a stored pose (~104 B) in the same
  projection (horizontal positions within ~0.05 %; setFov(60) = the slider-60 view × 1.125, R2 again); restored with
  `camera.clear()`, `setFov()` and `resetHudElementsVisibility()` (yaw drifts −0.005° per replay). Against the
  first-person view at the shot it is ~20 dB, not a copy: getHeadLocation() of a real player is feet + 1.52 while the
  first-person eye is at + 1.62 — that 0.10 block of parallax is 80–86 % of the error (a +0.10 correction is coded, not
  yet run); no hand; the viewer's own body shows (a veil from inside the head at the pose, the body in front) — an
  invisibility effect removes both; mobs move or are gone (most likely the vanilla distance despawn of 1.26.70's
  cow / pig files, not proven); a free camera loads no chunks — far from the spawn a viewer 600 blocks away saw only sky
  ('Placing the camera outside a loaded and ticking chunk is not supported'), a ticking area of radius 2 at the pose
  fixed it (scene ≤ 1.5 s, the horizon by 4–8 s). Noise floor between two frames of the same view: 32.8 dB (mobs' idle
  motion, water animation). (COMPLETED by F152: the +0.10 correction was run — no parallax left for a standing
  player.)
Beta gate of 0.2.0, 2026-12-18 (the 0.2.0 candidate, `dist/FilmCamera-v0.2.0.mcaddon` sha1 cda6fad8…, src = 4d4a2b0's;
retail Android 26.70 in the emulator; three lanes — the beta-flow rehearsal with the real file in a LOCAL world the
client hosts itself (cheats off; a world made and played with the real 0.1.2 file; the Russian checklist as written),
a re-walk against a BDS 1.26.70.3 scene (EN + RU), and a skeptic who re-read every screenshot, re-measured the numbers
and settled the switch order on the device: its corrections win; the screenshots stay outside the repo — several show
a gamertag):
- F90 (the import; CORRECTS the inherited 'replaces an imported pack only if its version is HIGHER' for retail Android
  26.70) Importing FilmCamera-v0.2.0.mcaddon over an installed 0.1.2 (Files → 'Open with Minecraft' → 'Just once';
  toasts «Импорт запущен...», «Успешный импорт: «Film Camera»», «Успешный импорт: «Film Camera Resources»») keeps BOTH
  installed: Settings → «Глобальные ресурсы» → «Мои наборы» (the global store only — one entry per add-on before,
  although several worlds embed the packs) lists two «Film Camera Resources», 0,30 МБ and 0,10 МБ (the RPs' 317,941 B
  and 101,835 B). A LOCAL world made with 0.1.2 keeps the version it names: «Наборы параметров» → «Активные» shows
  «Film Camera» (the old one), «Доступные» a second «Film Camera»; the original and a duplicate, opened as they are,
  run 0.1.2 (`/filmcam:status` «Версия: 0.1.2») with no dialog, the add-on active and every item and record intact —
  F66's loss does not happen in that flow, and the world never moves to the new version by itself. No pack screen
  shows a version (name, icon, description only); 26.70's Settings → Storage opens no pack list (no way to delete a
  version was found there; going back is unverified on a client). COMPLETED by F129 (the 0.2.1 build's rehearsal):
  0.2.1's descriptions name the version and every pack entry shows its own pack's description — the description is the
  one pack screen that tells versions apart.
- F91 (the switch; the skeptic's run on a duplicate of the genuine 0.1.2 world, the game in English) The resource pack
  an active behavior pack depends on cannot be removed: 'Required dependency — This pack is required by another pack
  that is applied, so it can't be removed.' [Go back] (the Russian text not seen). The order that works: the BP →
  Remove → 'Hold on!' («Подождите!»; 'Copy and continue' / 'Just continue' = «Копировать и продолжить» / «Продолжить
  без копирования») → 'Just continue'; then the RP → Remove with no dialog ('Film Camera Resources deactivated'); then
  Available lists two identical «Film Camera» entries — the global 0.2.0 (there the last entry) asks 'Update world?' →
  'Add the pack anyway', the first (the old version — most likely the world's own copy, F93; seen in the rehearsal)
  switches on silently; then exactly ONE «Film Camera Resources» is active. Result: 'Version: 0.2.0', 17/192 frames ∙
  2 rolls, Photo Frames 1/128 ∙ 7 KB, [View frames] first in the camera menu, a clean 80×60 old negative. The
  rehearsal's switched copy kept every 0.1 thing: the camera's half roll (frames 1–5 as 80×60 negatives, frame 6 then
  160×120), the 12-frame Exposed Film, snapshots in the inventory and a chest, the Photo Frame's record (its snapshot
  dot for dot as in 0.1.2, without the gap columns), the handbook, «Сбоев с запуска: 0». The steps for people:
  `docs/BETA-TEST-ru.md` §1, README, `docs/v0.2.1-RN.md`. COMPLETED by F129–F131 (the 0.2.1 build's rehearsal, in
  Russian): the refusal's Russian text; the two entries are 'identical' only in name and icon — their drop-downs show
  different descriptions once the versions' descriptions differ; the same order and the same questions with three
  versions installed; the recovery when the old entry is switched on first.
- F92 (two resource packs) Activating the new BP while the old RP is still active (the rehearsal's order) leaves two
  «Film Camera Resources» in «Наборы ресурсов» → «Активные», the old one #1 above the new #2 (the higher-ranked pack's
  changes apply): the OLD pack's UI files win, so every picture — old P1 snapshots and v0.2 negatives alike — draws
  with 0.1.2's 1-texel gap columns plus a repeated strip of the picture's top rows under it; removing #1 fixes it.
  Which of the two another device lists first was not seen (F91's order never makes two); whether a joining PS5 then
  downloads both is a guess. COMPLETED by F131: two more ways two packs arise (the old one on top each time on the
  emulator), and the game refuses to remove the one the active behavior pack needs — the old one goes without a dialog.
- F93 (what the pack screens tell) «Технические данные» opens «Информация о наборе» (manifestvalidation.title) with
  one stale record per pack — version 0.1.2 and a path inside one world's folder (…/behavior_packs/FilmCamera; for the
  RPs …/resource_packs/FilmCamera) — for every Film Camera entry of two different worlds, before and after the switch,
  the RPs too: it tells neither the version nor the world (that a world keeps its own pack copy is inferred from the
  extra «Доступные» entry that switches on without a question — likely, unproven). «Обновить мир?» / 'Update world?'
  (green «Не добавлять набор» / grey «Все равно добавить») is resourcePack.warning.add.*, the game's generic warning
  for any pack newly added to a world that was played — not a version check; a world's own old copy re-activates
  without it (REFINED by F150: a resource pack added alone to a played world switched on without the question). COMPLETED by F129, F130: the same stale 0.1.2 record for the ACTIVE 0.2.1 pack; with three versions
  installed 0.2.0 and 0.2.1 both ask «Обновить мир?» — it tells a newly added version from the world's own copy, never
  one new version from another.
- F94 (the client's own labels ≠ BDS's vanilla lang: quote the SCREEN) Russian 26.70 on screen: main menu «Начать»
  (menu.play=Начать in the 1.26.66.1 and 1.26.70.3 langs; «Играть» is menu.playNow — no main-menu button), the worlds
  screen «ИГРА»; the world editor «ИЗМЕНИТЬ МИР» with «НАЧАТЬ» and «Общие / Дополнительно / Игра по сети / Читы /
  Наборы ресурсов / Наборы параметров / Эксперименты»; the copy is «Общие» → scroll down → «Управление файлами» →
  «Дублировать мир» (the lang's gui.copyWorld: «Копировать мир») beside a red «Удалить мир», toast «Скопировано:
  "<name>"», the copy «<name> (1)» listed FIRST (later the order follows the last save or edit-screen visit); the
  removal warning «Подождите!» / 'Hold on!' (the lang: «Стой!» / 'Wait!'); 'Required dependency' and «Технические
  данные» in neither lang; pack lists «Активные» / «Доступные», buttons «Удалить» / «Включить» (the lang:
  resourcePack.selected.remove «Отключить», resourcePack.available.add «Активировать»); in-world «Сохранить и выйти».
  On the emulator's forms no '∙' started a line (EN + RU). The iPad's 26.66 screens were not seen: a checklist gives
  both words where the langs differ. COMPLETED by F129, F131, F132: the arrow that opens a pack's description,
  'Required dependency' in Russian, the full texts of «Подождите!» and «Обновить мир?», a second copy named
  «<name> (2)»; and CORRECTED by F131 for 'Required dependency … in neither lang': the langs have that dialog, under
  other words.
- F95 (the local host's timings: the game hosting its own world on the emulator's software GPU, 0.2.0) tap → «Щёлк!»
  on screen 0.24–0.65 s — read from an `adb screenrecord` that delivered frames in pairs about every 0.2 s (5 Hz), so
  ±0.2 s: 'slower than BDS's 0.2–0.3 s' is NOT shown; 160×120 captures 331 ms of script on average (26, max 456); the
  camera menu reopened ~1.5 s after a shot already without the pending line; developing 7 frames ≈ 1.5 s, 12 ≈ 1.4–1.7 s
  (4 developments, 129 ms of script on average, max 223), also at captureLoad light; the world loads in ~7 s; 0.1.2 on
  the same host: 'Click! Frames left: 11' ~2.6 s after the tap (80×60, 224 ms on average). So 'Camera busy', 'This frame
  is still being exposed…' and the paused development line never showed there (8 taps ~0.75 s apart = 8 frames; the
  viewer opens at frame 1 and the newest frame was ready before it got there). On the BDS scene the paused line held
  ~0.75 s (EN) and ~1.3 s (RU) around 3 shots; a 12-frame development took 1,388 ms of script, ~10 s of wall time with
  ~3.5 s aside (Mac load ~15). COMPLETED by F139 (the 0.2.1 file on the local host: no pending line 2 s after a shot,
  10 frames developed in about 2.5 s).
- F96 (the projection; the re-walk, verified on the A5 wool wall's edges; refines F80's screen mapping) The raised 4:3
  window is a pinhole camera: vfov 60°, f = 935.3 px (= 540 / tan 30°), centred at (1200,540) on 2400×1080 — predicted
  edges 440.6 / 575.2 / 892.7 / 1029.3 / 1165.9 px, measured 441 / 575 / 892 / 1029 / 1166. A 160×120 picture maps onto
  the 1440×1080 window at 9.0 px per pixel, plus 93.5/d px downward for a point d blocks away: the capture's eye is 0.10
  below the game's (feet + 1.52 against 1.62, F81, F89). F80's fit (x = 1203 + (i − 80)·9.1, y = 549 + (j − 60)·8.93)
  folds a 14-block wall's parallax into its scale. Five real 160×120 snapshots drew 19,200 / 19,200 cells exact and
  equal their raw frames developed outside the game (F73 again).
- F97 (the game's sky; the re-walk, corrected by the skeptic; clear, time 1300, plains, the sun due east, one azimuth)
  The game subtracts ONE equal amount from R, G and B over the whole sky dome, growing as the sun nears the view centre:
  about −45 with the sun 12° from the centre (pitch −20), −28 at 24° (pitch −8 — F80's calibration pose), −12 at 32°
  (pitch 0; the halo lifts the upper bands into a flat (159,198,243)), 0 from about 42° (the sun out of the frame: N, S
  and W at pitch −20, E at pitch +10, all identical). Not an in-frame switch: at pitch −8 and −20 the whole sun is in
  the frame. Terrain is unchanged (grass (80–81,104–105,50–51) in all seven views). The sun-free gradient by elevation:
  (170,209,254) 0–8°, (156,197,255) 8–12°, (147,190,255) 12–16°, (137,181,255) 20–24°, (132,177,255) 28–32°,
  (127,173,255) 44–48°; F80's clear key = this gradient − 28. 0.2.0's sky is the same in every direction ((139,182,230)
  at 0–8°, (119,160,230) 12–20°, (99,139,230) 28–32°): CIELAB ΔE76 2.8–8.7 with the sun in view (f714cb2: 11–13),
  10.2–16.6 facing NW with the sun behind, where f714cb2's sky re-developed from the same raw frame ((182,206,255) at
  the horizon, (139,182,255) 20–28°, (119,182,255) 28–32°) was 0.7–5.8 — a regression in the common framing. The sun at
  time 1300: a white square 8.55° wide, centre 31.98°, due east (the picture's 18 × 19 px = 9.04° × 8.72°, centre
  31.96°). Not sampled: the sun off-centre horizontally, other times of day, rain, thunder, the iPad's Metal renderer.
- F98 (other colours on the client against 0.2.0's picture, ΔE76) grass (80,102,50) vs (81,99,49) 2.7 (f714cb2: 32.9);
  tall grass and its kin (80,103,55) vs the ground's (81,99,49) 2.8 (the 318 pixels f714cb2 drew (0,81,0)); the oak
  crown — top (54.6,77.9,21.9) (the skeptic's own box (50.5,71.1,21.9)), W+N sides (45.8,65.6,18.4), E+S sides
  (44.0,63.1,17.4), W side from below (48.1,69.1,19.1) — vs the picture's top (23,65,23), every side (23,49,23), bottom
  (12,35,12), in rain (23,35,12): 11.8 / 14.1 / 13.0 (f714cb2: 17–23), green on every face but about two levels less
  red and one less green on the 16 levels (a darker, bluer green); settled rain (sky light 12, ~10 s after 'weather
  rain', facing east at pitch −8): the game's sky 0–8° (105–108,110–112,116–117), 20–36° (120–122,121–123,124–127),
  grass (67.4,86.6,45.8) = 0.84 × clear, oak leaves (41.1,59.1,25.3) vs the picture's horizon (119,139,160) 14.3,
  zenith (119,119,139) lavender 8.8–9.8, grass (65,81,49) 5.6 — F80's rain horizon (123,138,154) was not settled rain;
  from the air the game keeps grass (80–82,103–105,50–51) to 64+ blocks where the picture hazes it from 48
  ((99,119,81) and (99,119,99), then (119,139,139)); smooth lighting darkens grass at a wall's foot to ~(57,61,34)
  (pictures have no ambient occlusion); flowers red, yellow and blue in the game, dark green in the picture; a pond from
  above (52.5,92.9,118.8) vs (81,99,160); wool and concrete 1.2–1.35× bright in the picture; a black sheep drawn black.
- F99 (the thermal view on a rendering client, 0.2.0; seen in the frames unless marked 'log') A 3-thick stone wall
  shows the pinned cow behind it dimmed on its near face square-on and at 40.9° (4 of 4 frames each), a 4-thick one
  hides it (4 of 4); cows 1, 3 and 6 blocks under water: marked bright, dimmed, and seen through the water but never
  marked (7 frames); a herd of 24 at 5.5–14.6 blocks with 4 cows ~25 blocks out on a platform: the 4 far ones marked in
  10 of 10 frames (28 of 29 candidates marked in one probe read, 20.01 TPS, max tick 58 ms, 265 particles/s — log);
  fire on netherrack, a torch and a lantern: discs centred on the objects; a 2×2 lava pool 9–10.5 blocks out found at
  +2.0–2.2 s, two whole discs above the surface. The gaps: in one of two runs (pitch 25) every hot disc was missing in
  two frames of the first ~3.5 s while a mob's marker stayed (a gap in the hot emissions longer than the 0.3-s particle
  life — likely, unproven), and the fire was first marked at +5.15 s there (+0.68 s at pitch 8); these times rest on
  the re-walk's burst log (a frame every ~0.45 s).
Sky calibration (v0.2.1), 2026-12-18 (the retail game: Android 26.70 in the emulator — software GLES, NOT the iPad's
Metal — against BDS 1.26.70.3; open plains, the raised view; video settings read, none changed: FOV 60, Fancy,
Brightness 50 %, Beautiful Skies on, render distance 7 chunks; 310 poses, each a screenshot measured on the picture's
pinhole (f = 540/tan(vfov/2) px, centre (1200,540)), and 8 real snapshots whose raw frames were developed in node;
tests/unit/sky.test.mjs RETAIL holds the game's colours with their poses):
- F100 **The view offset.** In clear weather the game takes one amount from R, G and B of the WHOLE sky —
  255·max(0, cos θ − 0.8), θ = the angle between the view direction and the sun: −51 at 0°, −45 at 12°, −29 at 24°,
  −12 at 32°, −2 at 36°, 0 from 37° on (rms 0.26 levels over 55 poses, uniform within ±1 over every band 0–88° and every
  column). It follows θ only: the same with the sun inside or outside the 4:3 window, behind the side masks or off the
  screen, at 1× and 2×, above, below, left or right of the centre, at sun heights 0.6–90° (tods 1300 … 11000 and
  12000–12750). About half with the sun 0.24° under the horizon, none from 1° under; none in rain or thunder, none
  toward the moon. The haze carries it: the far terrain fades into the offset colour ((125,164,209) at θ 12 where the
  sun-free sky gives (170,209,254)). Terrain never changes (grass (82,105,51) in every view).
- F101 **The sky by time of day is Minecraft's.** b = clamp(2·sunY + 0.5, 0, 1) (sunY on the celestial curve); zenith =
  (120.8,167.3,255)·b; horizon = (170·(0.94b + 0.06), 209·(0.94b + 0.06), 254·(0.91b + 0.09)) — within ±1 level at all
  24 measured tods (22000 … 14000) facing away from the sun; the clear day one sky from tod 250 to 11750; the night
  (10,12,22) at 0–8°, (4,4,8) at 20°, (1,1,2) from 60° (F80's '(10,13,23) throughout' holds for the horizon only);
  morning tod t and evening (36000 − t) mod 24000 identical.
- F102 **The gradient is a sky plane:** the horizon colour up to 7.65° of elevation, then the zenith's share
  s = 1 − tan 7.65°/tan e (rms 0.29 levels; the 8° band + exponential fitted only to 1.75). At a pitch of exactly 0.000
  the game draws no gradient (the whole sky its horizon colour, (170,209,254) facing north, (159,198,243) facing the sun
  32° off); at ±0.5° the gradient is normal.
- F103 **Sunrise and sunset:** the horizon colour is mixed toward Minecraft's sunrise colour 255·(0.3g + 0.7,
  0.7g² + 0.2, 0.2), g = sunY/0.4·0.5 + 0.5, with its alpha (1 − (1 − sin πg)·0.99)² × cos⁴(θ/2) — once per frame (every
  column of a frame alike), fading out with the sun 0 … 3.7° under the horizon (alpha × clamp(1 + sunY/0.065, 0, 1)).
  12000 facing the sun shows (143,127,104) at 0–8° = mix(the horizon, (237,157,51), 0.445) − 51. Along the horizon
  45–60° off the sun the game's tint is up to 0.055·alpha above cos⁴(θ/2) (5 levels of blue at sunset); facing up or
  down from the sun it fits within 0.01.
- F104 **The sun** is a white (255,255,255) square with hard edges, centred on the celestial curve at every tod,
  sunset included: 9.66° across facing the view (158 px at 1×, 316 at 2×), smaller the farther it is from the view's
  centre — half its side in its own plane 4.83 × cos^1.28 θ (4.70 at θ 12, 4.54 at 18, 4.32 at 24, 3.80 at 33.7, 3.68 at
  35.8; the same at 1× and 2×, above, below, beside or diagonal to the centre) — so the 0.2.0 gate's 8.55° at θ 24 and
  0.2.0's 8.6° were right for that framing only. **Its halo is additive over the offset sky**, by ψ = the angle from its
  centre: add = c(ψ) + m(ψ)·offset per channel (red = green; blue about 0.4 of it), e.g. at θ 0 +79/+79/+31 at ψ 5, +50
  at 9, +12 at 15, faint to 20°; near the sun red and green read about (160,205) whatever θ (the offset is taken back
  there); the same add at noon, at sunset (on the orange horizon) and with the sun 3.5° under it (the glow above the
  horizon) — least squares over 45,000 grid samples, rms 2.2–3.4 levels on red and green (the game's halo is a blocky
  texture), 0.7–1.8 on blue.
- F105 **Rain and thunder** are neutral greys by the same brightness: horizon 102 in both, zenith 127.2 (rain) and 51
  (thunder), night (6,6,9) → 0 — no offset, tint, halo, sun or moon. After `/weather` the sky light settles in about
  5 s and the sky colour about 30 s later: the 0.2.0 re-walk's rain horizon (105–108,110–112,116–117) and F80's
  (123,138,154) were mid-fade. With a dry eye they bring the terrain's fog much nearer (F106).
- F106 **The fog of distant terrain is radial** (the same distance gives the same colour at the picture's centre and its
  sides): in clear weather unchanged up to about 72–76 blocks, then linear to the horizon colour (less the offset) at
  about 112 blocks = the client's render distance of 7 chunks (8-block bins 80–88: 0.22 of the way, 88–96: 0.44, 96–104:
  0.67, 104–112: 0.93; north, east and west alike; seen from 31.6 blocks up); the game's grass stays
  (80–82,103–105,50–51) out to 64+ blocks. In settled rain and thunder it starts at 26 blocks and is whole at 80, toward
  the grey rain horizon (102 by day, 95 at sunset, (6,6,9) at night): 8-block bins 32–40: 0.17, 40–48: 0.32, 48–56:
  0.47, 56–64: 0.63, 64–72: 0.78, 72–80: 0.92 (least squares over 2-block bins: start 25.5–26.75, end 79.25–80.75, rms
  0.005–0.013 of the way, 6 poses — rain and thunder alike, tods 1300, 6000, 12000, 18000); the near ground there (68,88,46)
  in rain, (57,73,41) in thunder (the light, F61). 0.2.0's haze started at 48 blocks in every weather.
- F107 **The 16 levels are the floor:** the game's own sky colours, quantized to develop.js's levels, are CIELAB ΔE76
  4.3–6.9 (max 8.9) from themselves by clear day, 4.4–5.4 facing the sun, 5.8–6.7 (max 14) at sunset, 1.4–2.2 in rain
  and thunder, 1.0–1.4 at night. v0.2.1's picture sky sits on that floor (excess median 0.00 over 308 poses, ≤ 1.4 but
  one pose whose blue lies 1 level under a midpoint, 5.1; the unquantized model ΔE76 median 0.29, max 2.15); where the
  game's own value is near the midpoint of two levels a band of the picture can fall on either side (the 0.2.0 gate's A5
  frame, 8–12°: G 171 between 160 and 182).
- F108 **The moon** (full, tod 18000): a square 4.9° across (80 px at 1×; 4.8° 10° off the view's centre) of 8×8
  texels (217,228,255), (175,184,204), (144,151,165), (116,125,147), (95,103,122), (80,86,102) — light toward the
  north-west at the zenith, dark at the lower right; its halo adds (16,23,40) at its edge, (10,15,27) at 4.5°, nothing
  by 9°. **The game adds the moon to the sky** (like the sun's halo; at midnight the sky under it is black, so those are
  the texels themselves): at tods 13000 and 23000 (the moon 3.5° up) a dark texel over the horizon (71,87,110) shows
  (151,173,212), the light ones (255,255,255); at 13500 (99,110,137) = the sky (19,24,35) + (80,86,102); at 14000 the
  sky's (3,4,7) on top — every inner texel cell within 1 level of sky + texel (replacing the sky by the texel was 39–86
  levels off by dusk and dawn; in a developed picture's moon 29.0 → 3.9 ΔE76 per pixel at 13000, floor 3.4). Stars are
  sparse points from dusk to dawn (not drawn). No cloud in any frame although Render Clouds was on. Other phases were
  not measured.
- F109 **Real snapshots** (8 raw 160×120 frames, developed in node with 0.2.0's and v0.2.1's develop.js, each mapped
  onto its screenshot by the pinhole; sky ΔE76 per pixel, 0.2.0 → v0.2.1, the floor of F107 in brackets): facing the sun
  θ 0 9.05 → 4.14 (4.14), θ 12 8.06 → 5.39 (5.41), θ 24 3.96 → 4.10 (4.05), θ 42 10.56 → 4.12 (4.10), north 13.09 → 4.07
  (4.08), noon north 13.09 → 4.07, rain 12.68 → 1.33 by band medians (rain streaks spoil the per-pixel number), sunset
  13.29 → 6.59 (6.76); the halo (5–21° from the sun) 5.1–15.6 → 4.6–6.2; the haze words 1.9–19.4 → 1.2–3.6. The 0.2.0
  gate's own frames (the re-walk's dumps against its screenshots): A5 facing the sun 24° off, sky 4.59 → 4.67 (floor
  4.25: the 8–12° band of F107) and halo 5.12 → 4.55, both together 4.86 → 4.61; A5 in rain 12.18 → 4.54 (band medians
  10.47 → 2.34); oak SE 10.69 → 2.90 (2.89); far grass at 40–76 blocks (99,119,81) → (81,99,49) against the game's
  (82,105,51), ΔE76 11.4 → 3.6; the haze words 1.9–14.4 → 1.9–6.1. The sun's square in the pictures against the game's
  (intersection over union of their pixels): 1.0 facing it, at θ 12 and at sunset where 0.2.0's was 0.62–0.79; A5 0.986
  → 0.977 (two edge pixels). The 0.2.1 re-walk's skeptic, with its own masks on the same frames (2026-12-18), corrects
  two of these: 0.2.0's square was 0.78–0.86 (at θ 0 a centred 16 × 16 inside the game's 18 × 18, 256/324 = 0.79; θ 12 and
  noon 0.80, sunset 0.78, 2× 0.86), and θ 24 comes out even, not worse — sky 4.35 → 4.19 against a floor of 4.12, halo
  5.05 → 4.47, IoU 0.97 in both (the result depends on the pixel set). The terrain in the rain (calib-sky's settled rain frame, per pixel): at 40–76 blocks 0.2.0
  10.2, v0.2.1 with the clear range 14.6, with the rain range 8.4 (floor 5.9); at 26–40 blocks 6.2, 6.2, 11.3 (floor
  5.1) — the picture's rain grass is (73,86,47) where the game's is (68,88,46), so the fog's first few % take its red
  over the 65/81 midpoint; by depth code against calib-sky's rain and thunder poses the grass at 26–80 blocks 9.1–17.2
  → 3.6–8.4 (floor 4.1–5.6). Kit facts: `adb shell input mouse scroll X Y --axis VSCROLL,-10` scrolls the game's menus
  with no touch; a teleport to the same place with a new rotation keeps the camera raised; after a join a copied scene
  world can still be fading its weather for about 30 s.
The materials calibration, 2026-12-18 (calib-mat: retail Android 26.70 in the emulator — software GLES, NOT the iPad —
against a BDS 1.26.70.3 scene serving 0.2.0, plains, tod 6000, clear, sky light 15, Fancy graphics, smooth lighting,
render distance 7; 83 real 160×120 frames paired with screenshots of the same pose, each face's inner quad at 15–25
blocks; the samples are tests/unit/retail_calib.mjs; the mapping: the 4:3 window a pinhole of f 935.3 px at (1200,540),
the game eye feet + 1.62 against the capture's 1.52; no skeptic has re-measured them):
- F110 Face shading: on 60 uniform opaque blocks the north and south faces are 0.801 ± 0.003 of the top and the east and
  west faces 0.601 ± 0.002 (luma; N = S and E = W within ΔE76 0.7); sand and red sand 0.88 / 0.75. 0.2.0's E/W 0.65 was
  8 % bright (core/develop.js FACE_SHADE).
- F111 The map colours (ALBEDO_V1 0–61) differ from the game's textures in hue, not only brightness: over 73 block tops
  ΔE76 13.4 on average (max 40.6: hay, lapis, redstone, terracotta, yellow concrete, bricks, diorite, birch planks, the
  crafting table, iron, smooth stone); one factor on all (0.894) reaches 12.5, a factor per family 12.4, one colour per
  map-colour entry 7.8 (34.8 where unlike blocks share an entry), per block 4.4 (the 16 levels' floor). Wool is 0.91 ×
  the picture's luma, concrete 0.79 × (medians). Hence develop's MAP_TEXTURE for the entries whose measured blocks agree
  and the capture's MATERIAL_BLOCKS for the blocks a shared entry misses.
- F112 Grass-block sides are the dirt-like side texture, (120,95,62) × the face shade: (96,76,50) north/south, (72,57,37)
  east/west — 0.2.0 drew them in the green tint (ΔE76 17–18); the top (83,107,52) matches (4.5). The bottom is dirt
  (not measured; the game's texture). The grass top at tod 6000 is 1–3 % brighter than the gate's at tod 1300 (both
  L 15).
- F113 Leaves (Fancy: see-through, the holes show inner leaves and at a crown's edge the sky). The plains tinted tops =
  the map_color tintedColor (F79) × per kind (R, G, B): oak (0.88, 0.87, 0.91), jungle (0.98, 0.95, 0.90), acacia (0.90,
  0.89, 0.96), dark oak (0.93, 0.93, 0.96), mangrove (0.86, 0.85, 0.85), spruce (0.78, 0.77, 0.74), birch (0.77, 0.77,
  0.77); north/south faces 0.81, east/west 0.69 of the top (0.77–0.85 / 0.65–0.75 by kind and channel), the floating
  oak's bottom 0.71; against the sky the same faces read about 6 levels brighter and bluer. Untinted: cherry
  (209,157,177) top, azalea (80,102,39), flowering azalea (89,100,54), pale oak (104,109,102) — ΔE76 16–43 off their map
  colours. 0.2.0 gave oak, spruce and the other oak-family leaves (23,65,23) on top and (23,49,23) on every side (ΔE76
  6–17).
- F114 Plants: every flower's own pixels in the game average its petals and stem (poppy (125,64,37) = (202,41,38) × 0.51
  + (45,87,35) × 0.49; the two means and shares of 15 flowers in tests/unit/retail_calib.mjs); 0.2.0 drew them all
  (0,~95,0): ΔE76 19–92. Short grass, fern, tall grass, large fern and bush are within ΔE76 2–7 of the ground tint 0.2.0
  gives them (the difference mask drops plant pixels within 6 levels of the ground: a small bias away from it). Sugar
  cane (83,138,35) beside the plains grass (82,106,51): ΔE76 31 off the ground tint; the dead bush (101,79,38).
- F115 Plains water seen from above at 45–70° is (47–94, 89–136, 115–152): the floor shows only through the first 1–2
  blocks (sand at a depth of 1 the lightest), deeper floors of sand, dirt or stone converge to about (50–62, 91–106,
  117–137); seen level from 10–40 blocks (50–73, 98–117, 127–146) — a cyaner, greyer, darker blue than the map_color tint
  (30,91,245) 0.2.0 mixed toward (ΔE76 6–39 from above, 16–88 level). Under water (eye 1.3 below the surface) a sand
  floor stays bright — (174,187,169) at 3–5 blocks, (118,165,182) at 9–10 — and fogs toward (63,161,225) from ~20 blocks;
  walls (64–71, 97–116, 118–146), the surface from below (56,145,204). A water compartment's mean moves ≤ ΔE76 0.45
  over four screenshots (the water's animation); a wall shot twice is pixel-identical.
- F116 The viewfinder refuses to raise in water (canRaise 'water'), so no real shutter takes a frame from under water;
  ENGINE.capture.shutter, called by a probe while a creative flyer hovers under water (its feet still over 2 s), does
  (header uw 1). setFov({fov: 60}) there gives the same vfov-60 pinhole as the raised view (no underwater FOV change).
- F117 The before/after method of 0.2.1's colours: a node capture of the calibration's site rebuilt in the fake world
  (tests/unit/fakeworld.mjs with the layout's cells, the plains tints, water light 15 − its depth ≤ 2) reproduces the
  real frames' words — 99.7 % on the block walls — so a capture rule's effect is measured on the same rays: blocks ΔE76
  12.1 (0.2.0) → 8.0 (develop's MAP_TEXTURE and FACE_SHADE, the same on the real raw frames re-developed) → 5.1 (with
  MATERIAL_BLOCKS, 379 face regions); tinted leaves 7–17 → 2–6 per face (all leaves 16.4 → 9.6 with azalea kept at
  28–43); plants 40.6 → 8.4 (28 kinds; 40.7 → 8.6 with adaptive sampling off); water from above 24.6 → 5.4 (13
  compartments), seen level 60 → 8.3 over the distance bands of two poses (50.5 → 7.3 in the fitting model). The
  fake world's plant shapes are not the game's: a poppy there shows too little head (ΔE76 23–28 left, against 4.5 on
  BDS, F118). The unit tests recompute every constant from tests/unit/retail_calib.mjs.
- F118 (E2E 'capture: materials on this engine', BDS 1.26.66.1 and 1.26.70.3) The rule's picks hold on the engine:
  every MATERIAL_BLOCKS block by the face struck, the grass block's sides 34, a poppy's pixels 48 head (174) over 39
  stem (105) — the game's petals are 51 % of a poppy's pixels; its mean ΔE76 4.5 where 0.2.0's PLANT colour was 76 —,
  an allium 58 / 18 (ΔE76 16), a lilac 58 / 42 (ΔE76 22: its pink-purple heads have no near entry), sugar cane the pick
  of its ground's tint, oak and birch leaves per face the pick green at the word's light of the engine's own tint (by
  day: oak east 94/3, north 89/1; birch east 101/2, north 89/2 — the same on both builds), cherry and pale oak
  LEAF_COLORS, azalea untouched (until F120: now its GREEN_LEAVES pick at the word's light), a pond's floor with the
  water flag, the surface's code and light. A real shutter's
  frame equals the capture of its params with the rule. The colour rules cast no extra ray and cost no measurable
  script time: a 160×120 capture of the Q scene 829 ms with materials, 826 with biomeTints alone, 837 with neither
  (medians of three, 20-ms slices, 1.26.66.1); after the review's fixes 838 / 837 / 833 ms on 1.26.66.1 and 530 / 533 /
  529 on 1.26.70.3, and a 160×120 photo alone at captureLoad light had its longest slice at 9 ms on both builds (the
  review saw 17 on 1.26.70.3 before the candidate tables were built at the load).
- F119 (the rule's review, 2026-12-18; node, develop's own colours) One leaf pick for every light — the choice nearest
  the game's leaf among those green at sky light 15, 12 and 9 (the rule's first build) — is not green at the other
  lights a word stores: at night (sky light 4 in every weather, F61) 8 of the 28 tinted kind-faces developed (23,23,12)
  or (23,23,4), at L 10–14 (the shade inside a crown, a thunderstorm, the dusk fade) 10 of 112 (49,49,23), (35,35,12)
  or (35,35,35); a node capture of seven 3×3×3 crowns at 160×120 had 35 % of its leaf pixels grey-olive at night and
  34 % at L 11, the 0.2.0 path none. The game's own leaf colour is not green on the levels at night (the oak's top × the
  night's brightness lands on (23,23,…)): a face green at low light needs another entry than in daylight, so the pick is
  made per light (greenAt, the word's own light), every one green; at full light the picks develop to the same levels
  as the first build's (ΔE76 3.61 mean, 5.22 max against the retail faces). Requiring one pick green at every light
  2–15 instead would cost the daylight ΔE76 6.90 mean, 10.37 max. On the engine (E2E 'capture: every leaf kind …',
  BDS 1.26.66.1 and 1.26.70.3: the capture's light reads set to 15, 12, 9, 10, 11 and 4) every tinted kind's top, north
  and west faces are green at their own light — at night (12,23,4) to (23,35,12), in the shade (23,35,4) to (49,65,23).
- F120 (the azaleas, 2026-12-18; node, develop's own colours, calib-mat's faces in tests/unit/retail_calib.mjs) The game
  does not tint azalea and flowering azalea leaves, and draws them olive: tops (80,102,39) and (89,100,54), the sides at
  0.80 (north/south) and 0.66 (east/west) of the top — a crown's shades, as LEAF_SHADE's 0.8 / 0.68. The materials rule
  now treats them as it treats a tinted leaf (GREEN_LEAVES = those faces, the bottom 0.70 of the top): per face struck the
  choice green at the word's own light nearest the game's face. In daylight azalea (0,119,0) / (0,99,0) / (0,81,0) →
  (81,99,35) / (65,81,35) / (49,65,23), ΔE76 33.6 / 31.6 / 27.5 → 2.1 / 1.8 / 1.5; flowering azalea → (81,99,49) /
  (65,81,49) / (49,65,35), 43.2 / 38.9 / 35.1 → 4.0 / 4.6 / 4.5 (its pink flowers are in the mean). The top, north/south
  and east/west faces of all 11 leaf kinds, captured lit 15 and developed: ΔE76 10.0 → 4.2 on average. Green on every
  face at every light a word can store (sky 0–15 and torch light over it): at dusk (L 9) azalea (49,65,23) / (35,65,23) /
  (35,49,12), at night (L 4) (23,35,12) / (23,35,12) / (12,23,4) where 0.2.0's plant green was (0,81,0) … (0,23,0).
  ("Green at every light" was at the word's light and in full daylight's light: under the rain and thunder fog from 26
  blocks 1–6 of the 8 azalea kind-faces went grey-olive at 28–54 blocks, and the game's dusk and night light differ — both
  fixed in the 0.2.1 fix round: the picks are green in the frame's light and haze, F122, the seam above.)
  Only frames shot from now on (capture-time); the path without the rule and an eye under water keep the plant green.
  The same rays and light reads (a 160×120 azalea wall at 16 lights in node: 86 → 88 ms). On the engine (E2E 'capture:
  materials on this engine' and 'capture: every leaf kind …', BDS 1.26.66.1): per face struck the pick at its word's
  light, green by day, in rain, at dusk, in thunder, in the shade and at night.
- F121 (the grass by light, 2026-12-18; calib-sky's 196 poses with the ground in view — under 26 blocks, channel medians
  —, node, develop's own colours) The game's plains ground: (82,105–106,51) in full daylight (tods 750–11250), dimmer at
  the sunrise's and sunset's sky light 15 ((65,82,42) at tods 0 and 12000); at dusk (60,73,38) at sky light 13,
  (55,63,35) at 12, (45–48,48–52,30–31) at 10, (40–43,41–45,27–29) at 9, (31,34,25) at 6; at night (26–27,34,25) (sky
  light 4); in rain (68,88,45) by day, (56,71,38) at sunset, (26,33,25) at night; in thunder (57,73,41), (49,60,35),
  (26,33,25). So the game's dusk is darker than develop's integer light (at L 9 about 0.39–0.53 of the day per channel
  against develop's 0.66) and dims green most, and its rain, thunder and night are bluer than develop's brightness (blue
  45, 41, 25 where the grass's 51 × the brightness gives 43, 37, 18). With TINT_TEXTURE 0.55 the grass is the game's on
  the 16 levels in daylight (81,99,49) and in rain near the photographer (65,81,49), but its red sits on the 65/81
  midpoint (72.7), so the rain fog flips it a level early: by day at 26–80 blocks ΔE76 6.63 by depth code against the
  game's (the floor 4.23; 12 red flips at 28–34 blocks); the night's grass is olive (35,35,23) where the game's is
  (23,35,23). Red and green from the daylight grass, blue kept (TINT_TEXTURE (82/158, 105.5/186, 0.55) = (0.519, 0.567,
  0.55); a blue of 0.5, the grass's own, loses in thunder and at night): rain by day 6.63 → 4.23 (every depth code on
  the game's levels, no red flip), at sunset 8.41 → 8.21; the night's grass on the game's levels (ΔE76 4.3–4.8 →
  2.9–3.8); thunder at sunset 7.0 → 4.1; daylight, the grass sprites (on the ground's levels) and sugar cane unchanged;
  old frames' leaves as green or greener (the same levels by day); new frames' leaf picks in daylight ΔE76 3.61 → 3.50
  mean (5.22 → 4.87 max), the seam of the leaves in rain at 28–54 blocks 54 → 30 grey-olive kind-faces of 140; the
  genuine v0.1.2 frames (shot by day) not a code changed. But at clear dusk a level less red where the game shows a dark
  grey-olive: sky light 9 (65,65,35) → (49,65,35) against the game's (40–43,41–45,27–29), ΔE76 12.2–14.3 → 13.0–15.1;
  sky light 13 (81,99,49) → (65,99,49), 13.0 → 14.9 (the red on the midpoint); and the haze at 86–100 blocks at sunrise,
  sunset and by night a level off on a few depth codes. Every red factor that fixes the rain (from about 0.535 down)
  puts the dusk's red under 57 at L 9 (from 0.543 down): the dusk is develop's light's error (no dusk light), not the
  texture's. Three plant picks would move with it (rose bush and peony stems, the wither rose; ΔE76 within 0.7). Not
  applied then (the lead's call); applied in 0.2.1's fix round as (0.519, 0.567, 0.5) — the grass's own blue, which
  with the frame's light (F122) is right in thunder and at night too — after the dusk's light was fixed: the near ground
  is on the game's levels in all 15 measured conditions, in rain by depth on or under the game's red level at every
  code (develop.test.mjs); five tint-ramp plant stems moved (poppy, dandelion, lilac, rose bush, peony: ΔE76 within 0.2
  but the peony's 9.7 → 4.6); on frames shot before 0.2.1 the grass block's north/south side (stored in the tint, the
  game's is dirt) is a level greener, ΔE76 17.9 → 20.6 (new frames store its dirt-like side).
The 0.2.1 fix round, 2026-12-18 (the merged tree's review, the re-walk on the emulator and its skeptic; node on their
data unless marked — calib-sky's poses, the re-walk's raw frames; no new device run):
- F122 (the game's light by time and weather; calib-sky's grass of F121, 45 conditions) The light an open sky reads is
  Minecraft's skylight subtraction: 15 − floor((1 − b·w)·11), b = core/sky.js skyBrightness (clamp(2·sunY + 0.5, 0, 1)),
  w = 1 clear, 11/16 rain, (11/16)² thunder — exactly the API's value at all 45 conditions (clear at 36 tods, rain and
  thunder by day, at sunset and at night). The game's ground at that light is NOT develop's brightness of it: the
  game's light follows the sun's height continuously — its grass (82,105.5,51) in full daylight falls from tod 11250 (the
  sun 23.9° up) to (65,82,42) at 12000 still at light 15, (40,41,27) at 13000 (light 9: 0.49 / 0.39 / 0.53 of the day per
  channel where develop's b(9) gave 0.66 on all three), the night (26,34,25) (0.32 / 0.32 / 0.49 against b(4) 0.35) —
  while rain and thunder by day are b(12), b(10) within 0.03 on red and green, bluer by 0.05–0.08. Morning and evening
  alike. A Java-1.12-style lightmap with the 50 % brightness's gamma tracks the day, sunrise, rain and thunder within
  0.01–0.03 but not the dusk (its red 0.35 where the game's is 0.49: the game's dusk keeps red, dims green), so develop
  takes the measured grass as a table by the sun's height (DAY_LIGHT) and the weathers as the night + (clear − night) ×
  a per-channel w fitted on their day (WEATHER_LIGHT): that reproduces the rain and thunder sunsets within 1.5 levels
  ((55.3,70.3,38.1) and (47.6,60.2,35.5) for the game's (56,70.5,38) and (49,60,35)) and their nights. Measured on the
  plains grass top only (a light, not a texture: every surface lit by the open sky takes the same factors); the
  emulator's software GLES at brightness 50 %, not the iPad. On the re-walk's raw frames re-developed against its
  screenshots (ΔE76 per pixel, merged → the fix round, with TINT_TEXTURE per channel): the dusk ground (tod 13000,
  under 48 blocks) (65,65,35) 14.1–14.2 → (35,35,23) 3.1–3.3, the sunset ground (12000) 8.0–8.5 → 3.3–5.4, the near
  grass in thunder 9.1–10.5 → 4.6–5.9, the night ground (14500) (35,35,23) 6.7–9.0 → (23,35,23) 6.2–8.0, the rain grass
  at 24–40 blocks 10.0–13.9 → 7.1–10.7 (its olive band (81,81,49) gone); the leaf faces near the camera (the picks made
  again as the fixed capture makes them, in node) at dusk 15.7 → 5.6 over 34 tinted and azalea faces, at night 6.5 →
  3.6, in rain 5.9 → 4.2, by day 3.9 → 3.4, every one green; cherry at dusk 22.5 → 10.7, pale oak 15.2 → 4.8. The
  fix round's review (node): openSkyLevel equals the API's light at all 45 conditions, and the near plains grass is on
  the game's levels at all 45 (mean ΔE76 8.90 → 4.41, the floor of the 16 levels), mornings included; in the Nether and
  the End not a word changed (0 of 576 in colour, B/W, negative and night). Through the shutter: F128.
- F123 (a low moon over the haze; the re-walk's skeptic on R-D13000-E-p10 and O-dusk-moon-13000b) At tod 13000 the moon
  is 3.5° up (1.05–5.95° of elevation). The capture stores a clean miss at or below SKY_MIN_DY (2.87°) as haze, and
  develop drew haze as the flat fog colour: rows 73–77 (0.4–2.4° up) cut the moon's lower third off — over the game's
  whole moon square IoU 0.61–0.67 and ΔE76 19–21 per pixel (0.2.0: 0.46–0.51, 31–32), where counting sky words only gave
  0.92–0.95 and 2.8–3.4 (the re-walk's claim). The game draws the whole square over the horizon's sky; there the sky is
  the fog's colour, so develop now draws the band's haze as the sky along its ray (HAZE_SKY_MAX_DY). On the client
  (F128): every band pixel drawn as moon (24, 22 and 22 on three poses, the dawn's included), at dusk inside the square
  20.1 → 3.4, IoU 0.89–1.00 by the skeptic's masks (edge-sensitive: half a pixel moves it 0.1); a sun 6.15° up whole,
  IoU 0.82 → 1.00. Since the fix round's review a haze word with no reach (depth code 0, F63's unloaded scene) keeps the
  plain fog: the band's sky drew a strip of the sun's halo across such a frame at sunset (1 colour → 6).
- F124 (the ground past the capture's reach; the re-walk's raw frames re-developed in node against its screenshots,
  8-block bins of the flat-ground distance, ΔE76 per pixel, merged → fixed) A host at simulation distance 4 resolves
  54–74 blocks; past that every ray below the horizon is a haze word, which develop drew as the horizon's colour where
  the game shows its grass to 76 blocks, then its fog to 112. Drawn as the column's ground at its flat distance
  (groundOf): from 30 up (R-G1300-air30-N-p+20, reach 56) 64–72 blocks 13.8 → 4.2, 72–80 47.3 → 5.8, 80–88 54.7 → 8.6,
  88–96 38.8 → 10.3, 96–104 22.0 → 11.5, but 104–112 7.6 → 9.9 and 112–120 3.1 → 4.8 (the fog's last few % on the 16
  levels, and the reference's depth code, a step of 8 % there); from 10 up (m5-S, reach 56) 56–64 18.3 → 3.8, 64–72
  42.7 → 3.8, 72–80 68.6 → 7.2, 80–88 55.4 → 10.8, 88–96 39.3 → 13.0, 96–104 23.4 → 12.1, 104–112 5.9 → 12.6, 112–120
  3.1 → 6.1; from the ground (R-Zfar34-clear) 72–80 46.7 → 7.6, 80–88 39.7 → 13.7, 88–96 28.5 → 8.8. On the client
  (F128; its skeptic's bins by ray length, from 30 up) 72–104 blocks 47.7 / 54.2 / 37.9 / 21.4 → 5.8 / 8.4 / 10.4 /
  11.5 and 104–112 7.3 → 10.1 — but each column's ground made pillars and a stepped edge: replaced by one ground per
  frame (F125).
The fix round's review and re-walk, 2026-12-18 (the review in node; the re-walk through the real shutter on the
emulator's client — Android 26.70, software GLES — against BDS 1.26.70.3 scenes, 91 frames, and its skeptic, whose
corrections win; their fixes measured in node on the re-walk's raw frames against its screenshots, ΔE76 per pixel):
- F125 (the ground past the reach, per column → per frame) The fix round's per-column ground made artifacts: each column
  took its last resolved top face's height from that word's own depth code (an 8 % step at 55 blocks) — the fog edge in
  steps where the game draws a smooth arc, 424 and 104 colour steps the true flat ground lacks on two frames from height
  (ΔE76 to it 3.1, max 28) — and its kind and light: a roof, a tree crown, a pond, lava or a torch-lit patch at the
  reach's edge rose to the fog line as a pillar of its colour (the review's village from 15 up: planks (160,119,81) 26
  rows tall), on the client the materials site's floor patches as stripes (~1,100 px) and a pool's water (342 px). One
  ground per frame instead (core/develop.js frameGround): the far top faces' height vote finds the eye's height within
  −0.12 … +0.4 % (31.48 for 31.52, 11.54 for 11.52, 1.52 at the eye's 1.52, the village's 16.53 for 16.52) and the most
  common far top face is the plains grass in every re-walk frame (the floor patches, water, roofs and crowns stay where
  they are). On the re-walk's frames, haze below the horizon, the fix round → now: from 30 up 4.85 → 3.97, from 11.5 up
  4.96 → 4.27 and 5.70 → 4.22, the wall-A scenes 8.48 → 6.74 and 17.98 → 15.14, the basin 4.43 → 4.07, the oak at 80
  4.97 → 4.32 (the plain fog before the fix round: 13–26); by flat distance from 30 up (A-G1300-air30-N-p+20) 72–80 5.74
  → 5.01, 80–88 8.38 → 5.58, 88–96 10.30 → 6.19, 96–104 11.49 → 7.38, 104–112 9.70 → 7.28 (the plain fog 7.79), 112–120
  4.74 → 3.11 (= the plain fog); the steps the true flat ground lacks 424 → 121 of its own 380 (ΔE76 to it 3.11 → 0.22:
  the rest are its own steps a column off); over the 73 frames with haze below the horizon 7.11 → 6.73 on average (6.46
  with F126 and F127 too; the plain fog 13.8) — a handful of eye-level frames a little worse (≤ 0.9), where the game
  shows a wall past the reach or its terrain already ended (−0.8° at the eye's height: the plain fog there, the
  picture's ground 94 % fogged). **The client's terrain ends at 100–116 blocks across the ground** (render distance 7:
  the game's colour turns the plain fog colour at once — north from z −299.5 at 102, the chunk edge z −400; south from z
  −99.5 at about 106; north from z −95 at 110 or more): the chunks within about 100 blocks of the eye are drawn whole,
  nothing past them (F106's 0.93 at 104–112 blocks is partly that edge). So from 11.5 up the last fog step (104–112
  blocks along the ray) stays 3–4 off the plain fog's (9.36 and 8.65 against 5.37 and 5.86); a per-ray chunk edge was
  not modelled (it depends on the chunk grid, the eye's place in it and the device's render distance). What stands past
  the reach stays a guess: on the client wall A at 90 blocks, the oak, pond and builds at 80 and tree crowns at 58–74
  blocks are missing (below the horizon the grass, above it the sky). In rain from 30 up the frame's ground is back at
  the merged tree's fog (64–72 blocks 6.41 → 6.16 per pixel, the merged 6.13; 72–80 3.50 → 3.35, the merged's; the
  per-column ground had drawn (99,99,81) at the reach's edge where the game is grey (97,100,94), F128). Develop cost,
  node --jitless (95 frames × 5 processes, a loaded Mac): 9.63 → 9.03 ms per development, the first row's step (the bind
  and a row) 1.02 → 1.11 ms on average, its worst 3.22 → 2.89; the fix round's own (the review, 93 frames × 5
  processes): 6.34 → 8.37 ms per development, the worst single step 2.53 → 2.54 ms, the worst 4-row viewer slice 2.48 →
  3.41 ms. P2 snapshots: no picture changes its reduction step (the review's 93 frames × 4 processes, worst 8,598 B, far
  scenes +0.9–1.9 KB; now 89 × 4, worst 6,868 B, the largest growth 1,948 B on frames from height), all under the
  12,000-B cap. COMPLETED by F135, F136 (through the 0.2.1 build's shutter: one smooth ground on three frames from
  height — and on one of them that ground is water).
- F126 (a low sun and moon under the true horizon; the re-walk and its skeptic) With the sun 4.56° up (tods 12500 and
  23500) the game draws its square's bottom row below the true horizon, down to the far terrain's edge (about 0.8° under
  it at the eye's height: no terrain past the render distance), and at dusk and dawn the moon's halo there too (at −0.2°
  and −0.8°: (78–84, 97–106, 127–142) where the fog is (65, 81, 119)); the picture drew those rays as the fogged ground.
  Past TERRAIN_EDGE (112 blocks across the ground) a haze word below the horizon now develops as the sky along its ray:
  the low sun's 18 pixels under the horizon drawn as the sun (its square's IoU 0.936 → 1.000 on A-S12500-W-p3 and
  B-S23500-E-p3), the dusk moon's region 0.893 → 1.000 (O-dusk-moon-13000b, A-W23000-W-p5; the re-walk's own body test —
  by its skeptic's masks those poses were 1.00 already, F123: the IoU is edge-sensitive), their haze below the horizon
  7.8–8.8 → 4.5–4.6 and 8.2–8.4 → 8.0–8.1 ΔE76. The game's low sun also has a yellow rim (255, 255, 170–204) two picture
  pixels wide around its white core — not drawn (the skeptic, counting the rim in full: ΔE76 inside the square 22.9 →
  18.2 and 38.5 → 23.5 by the fix round).
- F127 (a set sun; the re-walk's dusk frames facing west, B-Zfar34-t13000 and B-Zfar50-t13000) At tod 13000 the sun is
  3.47° under the horizon and its square (half 4.8°) would reach 1.3° above it: the client shows there — and in the 0.6°
  under the horizon past the land's edge — only its glow ((108–115, 115–122, 118–121), the halo table's within 6 levels),
  no white; the fix round's band rule (F123) drew the white square there (40 px on the two frames) and the sky past the
  land's edge (F126) under the horizon too. core/sky.js skyColorAt now draws the sun's and the moon's squares only while
  their centre is above the true horizon, their halos always: on those frames the changed pixels 14.2 / 12.7 → 7.6 / 5.8
  ΔE76 (sky.test.mjs RETAIL keeps the client's glow). Not seen: the sun between 0 and 1.96° under the horizon (where a
  square above 2.87° of the old model would have shown on a sky word) and the moon setting (assumed alike). COMPLETED
  by F137: the rule was measured from the ground — from height the game shows a rising moon over the land's far edge
  while its centre is still under the true horizon, and the picture draws only its halo.
- F128 (the fix round on the client: 91 real 160×120 frames through the touch shutter at d556c6c, retail Android 26.70
  against BDS 1.26.70.3 scenes on copies of the calibration worlds; its skeptic re-checked them with its own masks and
  its corrections are in) F73 holds at d556c6c: the in-game Darkroom developments equal node's, 19,200 / 19,200 each (91
  by the re-walk's log, 89 re-checked from the frames' own dumps paired by header — the other two's dumps were
  overwritten by their re-shots); 80 of the 89 develop otherwise under the merged tree (c273324) and all under 0.2.0's,
  so the check tells the trees apart. The fix round holds through the shutter (merged → d556c6c; ΔE76 per pixel by
  8-block distance bins for the ground, averaged over leaf words against the game's median for the leaves): the dusk
  ground 14.0–14.4 → 3.0–3.3 and the dawn's the same — the morning mirrors the evening on the client (tod 23000's grass
  = 13000's, 23600's = 12400's: the first device measure of the morning) —, night 4.8–5.2 → 3.2–3.9, sunset 8.0–8.7 →
  3.4–5.4, thunder near the camera 8.7–11.8 → 3.4–7.4, the rain grass at 24–40 blocks (81,81,49) and (81,81,65) →
  (65,81,49) and (81,99,65), 10.1–14.3 → 3.8–10.7 (no olive left); the near leaves at dusk 15.9 → 5.5, at night 6.5 →
  3.6, in rain 6.2 → 5.0, by day 4.5 → 4.1, at dawn 4.5 and in thunder 4.5, none not green; the far rain leaves at 34 /
  42 / 50 blocks 4 / 8 / 6 → 0 / 0 / 0 words not green (4.74 → 3.83, 7.67 → 6.47, 6.47 → 5.72), none at 28, 58 and 66,
  in rain at night, in thunder, at dusk and at night either; the low moon's band pixels drawn as moon (24, 22 and 22 on
  three poses; at dusk inside its square 20.1 → 3.4; IoU 0.89–1.00, F123); a sun 6.15° up whole (IoU 0.82 → 1.00), 4.56°
  up 0.69 → 0.94 (its 18 pixels under the true horizon still drawn as ground, F126) and its yellow rim drawn white (ΔE76
  per pixel inside the square 22.9 → 18.2 and 38.5 → 23.5 — the re-walk's 9.0 → 7.2 and 29.7 → 9.1 do not reproduce);
  past the reach from 30 up 72–104 blocks 47.7 / 54.2 / 37.9 / 21.4 → 5.8 / 8.4 / 10.4 / 11.5 but 104–112 7.3 → 10.1 and
  112–120 3.1 → 4.9 (the skeptic's bins by ray length), with the per-column ground's stripes and steps (F125), in rain
  from 30 up nearly unchanged but for (99,99,81) at the reach's edge where the game is grey (97,100,94) (62 px 6.4 →
  8.9), at sunset the 96–104 bin already worse (O-sunset-12000b 5.5 → 10.4); clear-day words unchanged (the six walls'
  raw frames word-identical to the previous re-walk's; blocks 5.58 → 5.55 over 179 faces is screenshot drift). Under the
  night light purple wool (O-night-moon-14500, 64 px) went 5.0 → 14.3, where other night wall faces came closer (e.g.
  8.8 → 3.9, 13.5 → 4.4, 8.9 → 3.8) — the skeptic's; not fixed. **The game's own leaves are not always green on the 16
  levels**: near the camera not green at dusk 15 / 18 faces, at night 12 / 18, in rain 3 / 18; far in rain 3 / 9, 0 / 9,
  3 / 11, 6 / 13, 6 / 9, 5 / 8 kind-faces at 28–66 blocks (by the skeptic's word medians 0 / 7, 1 / 7, 6 / 9 at 34 / 42
  / 50); the oak's crown in rain green to 56 blocks (69, 76, 62), grey at 74 (93, 94, 91), where the picture's is
  (81,99,81), ΔE76 11.5 — the picture keeps them green (the owner's rule). The capture's reach on that host (simulation
  distance 4): 52.7–63.4 blocks at the ground, 53.1–56.4 from 10–30 up, by place and direction; a tree row at 58–66
  blocks is partly resolved, at 74 not at all (past it a forest is missing). Kit facts: the viewfinder's dark lower edge
  (screen y over about 1030 of 1080 — picture rows 115–119 at 1× — dimmed to 10–70 %) made a night pond there look
  darker in the game (the re-walk's "bluer pond" was that edge; in the clear window the ponds are ΔE76 5.5–7.7, the
  picture still lighter): sample at y ≤ 1026; clear poses reproduce pixel-identically across sessions, rain and thunder
  differ by their streaks (13–16 % of points over 8 levels); keep a re-shot frame's dump under a new name (two were
  overwritten). Script time: a 160×120 capture 225 ms on average in the sky scene (max 265), 284 at the materials site
  (max 618); a 12-frame development 1,188 ms; no add-on or content-log error. COMPLETED by F135–F137 (five frames
  through the released build's shutter: F125's one ground per frame seen, on one frame as water; F127's rule seen from
  height; F126's low sun under the true horizon and a set sun facing west were not shot).
The 0.2.1 build's beta-flow rehearsal, 2026-12-18 (the real `FilmCamera-v0.2.1.mcaddon`, sha1 e5255401…, src =
a9d82a8's, its sha1 checked on the device; retail Android 26.70 in the emulator — touch, Russian, software GLES, NOT the
iPad —, THREE versions installed: 0.1.2, the internal 0.2.0 and 0.2.1; a LOCAL Creative world the client hosts itself,
made and played with the real 0.1.2 file; two runs that walked the Russian checklist as written, and a skeptic who
re-read all 289 screenshots, rebuilt the picture pairs and read the first run's command log: its corrections win. The
finishing run's taps are on no screenshot and it left no command log — its file names are the only record of what was
pressed. The screenshots stay outside the repo: several show a gamertag or a world id):
- F129 (a pack entry shows its OWN description; COMPLETES F90 and F93) Every pack entry shows that pack's own manifest
  description: in a world's «Активные» and «Доступные» lists — behavior and resource packs alike — behind the arrow «∨»
  in the entry's row, between the name and the «Удалить» / «Включить» button (the row then shows «∧» and the text under
  it); in Settings → «Глобальные ресурсы» under each name, no arrow. 0.2.1: «Film Camera 0.2.1 — Minecraft Bedrock
  add-on», «Film Camera Resources 0.2.1 — texts and textures for Film Camera»; 0.1.2 and 0.2.0: «Film Camera — Minecraft
  Bedrock add-on», «Texts and textures for Film Camera. Comes with the Film Camera behavior pack.» «Глобальные ресурсы»
  lists three «Film Camera Resources» after the import: 0,30 МБ with 0.2.1's text, 0,30 МБ and 0,10 МБ with the old
  text. An active entry adds a «Технические данные» link, an available one has none; «Информация о наборе» shows the
  same stale record (the uuid, version 0.1.2, a path in one world's folder, «Ошибки не найдены») for the ACTIVE 0.2.1
  behavior pack as for the old one. So the description is the first cue of the update steps in every doc; a version
  whose description names no version (0.1.2, 0.2.0) cannot be told from another such.
- F130 (the «Film Camera» entries with three versions; COMPLETES F91) «Наборы параметров» → «Доступные» lists two
  «Film Camera» before the old pack is removed (0.2.0, then 0.2.1 LAST, after the other add-ons) and three after: the
  world's own 0.1.2 copy FIRST, then the other add-ons, then 0.2.0 and 0.2.1. The installed 0.1.2 and the world's copy
  show as one entry (the first frame after the tap on that top entry listed the other add-ons and three «Film Camera»,
  the next frame two: it fits F93's guess of two things shown as one — unproven). The top entry switches on silently
  (toast «Film Camera: активировано») and brings its old resource pack back; 0.2.0 and 0.2.1 BOTH ask «Обновить мир?»
  (0.2.0's was declined: nothing added) — the question tells the world's own copy from any newly added version, and only
  the description tells 0.2.0 from 0.2.1. A device with 0.1.2 and 0.2.1 only lists the old copy and the new version
  (F91). The checklist's order ends as F91's did with 0.2.0: «Активные» reads «Film Camera 0.2.1 — Minecraft Bedrock
  add-on», «Версия: 0.2.1», 17/192 undeveloped frames on 2 rolls, Photo Frames 1/128 ∙ 7 KB, «Сбоев с запуска: 0»,
  «Смотреть кадры» first in the menu of the camera with its 0.1.2 half roll, a clean 80×60 old negative.
- F131 (two resource packs, and 'Required dependency' in Russian; COMPLETES F91 and F92) Two «Film Camera Resources»
  arose in three ways — the 0.2.0 gate's order (F92); the checklist's own recovery (the old behavior pack switched on
  silently, then removed, «Подождите!» → «Продолжить без копирования» again: its resource pack STAYS active, and adding
  0.2.1 appends 0.2.1's below it); an old resource pack enabled by hand («Доступные» → «Приобретено (N)» → «Включить»:
  no dialog, toast «Film Camera Resources: активировано», it goes to #1) — and each time the old one was #1 above the
  new #2 under «Местн.», with the game's note «Если несколько наборов модифицируют один и тот же ресурс, будут применены
  изменения из набора с самым высоким рейтингом.» The refusal in Russian: title «Необходимая зависимость», body «Этот
  набор необходим для работы другого используемого набора, поэтому его нельзя удалить.», one button «Назад» (and ✕) —
  the client's own words: the vanilla lang of 1.26.30.5, 1.26.66.1 and 1.26.70.3 has this dialog too, as
  resourcePack.requiredDependency — 'Required Dependency' / «Обязательная взаимосвязь», 'This pack is a required
  dependency of another pack that is currently applied.' / «Этот набор требует взаимосвязи с другим набором, который
  сейчас используется.» (CORRECTS F94's 'in neither lang': only the screen's wording is in neither), so the checklist
  gives both titles, as for the other labels. It protects the resource pack whose version the ACTIVE behavior pack
  names: with 0.2.1 active «Удалить» on the 0.2.1 one is refused and nothing changes, the old one goes with no dialog
  (toast «Film Camera Resources: деактивировано») — the wrong one cannot be removed by mistake. One resource pack alone
  with the OLD description = the old behavior pack is on (or was just removed). By the same rule — a removed behavior
  pack leaves its resource pack active; not walked with 0.2.1's pair — one alone with 0.2.1's description does not prove
  that the 0.2.1 behavior pack is on: the docs look at «Наборы параметров» → «Активные» once more before the world is
  opened (both runs read «Film Camera 0.2.1 — Minecraft Bedrock add-on» there; an empty list reads «Нет активных наборов
  параметров», F132), and judge an entry that switched on without «Обновить мир?» by its description there instead of
  removing it outright (a device that does not ask was not seen). The world was never opened with two packs: F92's
  columns and repeated strip were not re-seen with 0.2.1. Beside «Приобретено (N)» the resource packs' «Доступные» tab
  holds «Marketplace Pass (100+)» and «Получить другие наборы» — only the first is the installed packs.
- F132 (more of the client's own texts; COMPLETES F94) A duplicate of a world that already has a «(1)» copy is named
  «<name> (2)» and listed first; after «Сохранить и выйти» the played world is first, and a visit to its edit screen
  kept the order. «Управление файлами» shows a grey «Дублировать мир» beside the red «Удалить мир» with the world's size
  and last save under them. «Подождите!» in full: «Удаление наборов из ранее воспроизведенных миров может привести к
  безвозвратной потере данных. Мы настоятельно рекомендуем прежде всего сделать копию вашего мира!» (green
  «Копировать и продолжить», grey «Продолжить без копирования»); «Обновить мир?»: «Этот мир может выглядеть и работать
  не так, как классические миры. Советуем вам сохранить копию этого мира, прежде чем продолжить.»; toasts
  «<pack>: активировано» / «<pack>: деактивировано»; with no active pack «Нет активных наборов параметров»; the pause
  menu «Игра на паузе», «Продолжить игру», «Настройки», «Просмотр дополнений!», «Сохранить и выйти». The import from
  Files as F90 (the sheet 'Open with Minecraft' with [Just once] [Always]; «Импорт запущен...» and the two
  «Успешный импорт: …» toasts; the game back on the worlds list). Not captured: the «Скопировано: …» toast.
- F133 (touch: the Sneak toggle and a RAISED camera — the checklist's trap; COMPLETES the retail walk's toggle fact and
  the beta fix round's mark) Raise, shoot (the camera stays raised), «Красться» (lowered, the player crouched),
  «Навести / Снять» → the camera RAISES again, no menu: the live 'lowered by Sneak' mark, exactly the steps the
  checklist's menu check gave for a camera without a started film (the pre-release review's high finding). Sneak taps on
  a raised camera (adb taps of 145 ms): the first tap after raise + shot lowered it and left the player crouched 1 time
  of 4; 3 times it did nothing visible (the view unchanged within a grey level) and the next tap lowered the camera with
  the player standing; a Jump-lower after such an invisible tap left the player crouched, so the client had registered
  the tap (in that run an Aim in between took an unwanted second frame). Every Sneak tap with the camera LOWERED toggled
  the crouch (9 of 9) and cleared a live mark (3 of 3); Jump lowered every time. The menu opened in 6 of 6 tries
  whenever the last Sneak press came with the camera lowered and left the player crouched — the rule for the docs:
  camera lowered, stand, Sneak, Aim — and at the first try with a camera that had not been raised. While raised the view
  is at standing height even when raised from a crouch. Why the first tap's event is missing is not established (the
  code lowers on a Sneak 'Pressed' event and locks Sneak while raised); the iPad was not seen.
- F134 (lowered: Aim on a block that takes the press) With the crosshair on a bed within reach three presses of
  «Навести / Снять» did not raise the camera and showed nothing; looking away, it raised — core/press.js lets a vanilla
  interactive block act (by design, no hint). A mob within reach was not under the crosshair in those frames: for an
  entity only the router's rule is known (lowered, entity taps are never presses).
- F135 (the final tree's snapshots through the shutter and a client's viewer; COMPLETES F125 and F128) The viewer drew
  0.2.1's snapshots 160×120 at 6.025 × 6 screen px per cell on 2400×1080, 13–88 colours, no dither, no gap columns or
  rows — the same picture in a Photo Frame's viewer; an old 0.1.2 snapshot opens as before (80×60, its dither, no gap
  columns), an old 0.1.2 frame developed now is 80×60 in true colour. Five frames of the last roll beside the game's
  raised view just before each shot: a setting sun from height — the square whole, 18×18 picture pixels at the game's
  place (columns 60–77, rows 46–63; the game's white core 60.4–78.1 × 45.6–61.2, its yellow rim outside), an orange
  horizon under a banded sky, the land past the reach ONE smooth green ground into the haze: no stripes, no stepped edge
  (F125's frame ground, first seen through the shutter); a high sun — the square at columns 73–90, rows 59–76 against
  the game's 73.0–91.2 × 58.8–77.0, the sky (81,119,206) against (75,119,205), 13 colours, the halo in visible rings; a
  dusk forest from height with the moon higher — the spotted square whole with its rings, the far land one smooth dark
  ground with 2–3 contour steps; and F136's and F137's frames. The game's far hill, trees in the fog and clouds are
  missing, as documented.
- F136 (the frame's ground can be WATER; COMPLETES F125) Midday from height, away from the sun: trees, clearings, birch
  trunks and the pond sit where the game shows them (six trunks register within a pixel), and past the reach the land is
  one surface with a smooth arc-shaped edge and about a dozen contour steps into the sky colour — but water: its first
  band (65,99,119), the frame's own pond colour, fading to (160,206,230), where the game shows forest at a mean of
  (61,85,57). Wrong on about 2.5–3.5 % of the frame (rows 46–57 on the right and three small patches on the left; lower
  on the right the game has a real second pond). The frame's ground is the most common far top face (frameGround), and
  there that was the pond; the setting-sun and dusk frames drew green ground.
- F137 (a rising moon from height; COMPLETES F127) From about 16–28 blocks above the ground the game shows a rising moon
  whole and bright over the land's far edge while its centre is still about 2° under the true horizon (the skeptic's
  geometry from two shots 21 s apart at one pitch; the rehearsal's own estimate 2–5°); the picture has, at that place,
  only the halo's pale disc and ring — no pixel brighter than (119,139,182): core/sky.js draws a square only while its
  centre is above the true horizon (F127, measured from the ground). 20 s later the square is drawn. The game's moon was
  gibbous, the picture's the full spotted square, only dimmer (a phase changes the brightness alone: moonIllumination).
  A low sun from height was not seen and is expected alike.
- F138 (an old negative scrolled down) An 80×60 negative of a 0.1.2 frame shows near-black 1-px lines between all its
  picture rows (a 12-px pitch on screen) when its «Смотреть кадры» page is scrolled to the very bottom — in two separate
  scrolls; not at the top or mid-scroll, not on a 160×120 negative at the bottom, not on an 80×60 snapshot at its bottom
  scroll. One resource pack (0.2.1) was active: these are not F92's columns. Cause not established; only the emulator's
  software renderer was seen.
- F139 (0.2.1's texts and flows on the local host; COMPLETES F95) A new roll's first shot «Щёлк! Плёнка заправлена ∙
  осталось кадров: 11», then «Щёлк! Осталось кадров: N»; the raised hint «Джойстик: зум, режим ∙ Прыжок: опустить», then
  the status «Обычный вид ∙ 1× ∙ Плёнка: n/12», after a roll's 12th frame «Плёнка: готова» (the roll rewound into an
  Exposed Film, a Film Roll in the inventory); the camera raises while hovering in Creative flight. The menu about 2 s
  after a shot had no pending line (F95: a fast host); «Смотреть кадры» opens frame 1 and «Предыдущий» there the last
  frame. The Darkroom Table with the camera in hand: «Плёнка в фотоаппарате ∙» | «кадров: 10 ∙ <name>» — the count stays
  with its label, 0.2.1's no-break spaces on a client's form —, «Процесс: Как снято», «∙ Цветной — кадров: 10»,
  «Творческий режим: проявка бесплатна», «Проявить снимки: 10» → «Проявка… 10%» … «82%» → «Проявлено снимков: 10» in
  about 2.5 s; a second tap offers the Exposed Film in the inventory, a third says «Пока нечего проявлять». An Exposed
  Film whose other frames were developed from the camera counts and offers only the undeveloped ones («кадров: 2»); the
  film item then disappears. A Photo Frame: the empty face, the generic picture, «Снимок» with «Забрать снимок».
  `/filmcam:status` on the phone-size form: no value alone on a line but the word «данные» (the no-break run after it is
  too long for the line), six lines end with '∙', no wrapped continuation starts with it (two setting lines begin with
  '∙' by design). Not seen in the rehearsal: «Кадр уже проявлен», «Остановитесь, чтобы навести», the handbook, B/W,
  night and IR developments, the thermal wall, herd, fire and water checks (F99 saw those with 0.2.0), sounds (F58).
  Kit: landing does not end Creative flight on touch (descended onto the ground, the player stands there with the fly
  buttons still shown) — a double tap of Jump does, and under load it needs overlapped taps (`input swipe … 60 & sleep
  0.22; input swipe … 60`); in flight the Sneak button descends, so Sneak + Aim raises the camera and no menu opens
  (the 0.2.0 gate's rehearsal, its kit note) — the checklist's §3 therefore sends a flyer out of flight before the
  camera menu: camera lowered, a double Jump (the docs' verify pass; it had said 'land first'); after closing a form
  with ✕ wait 2–2.5 s (a tap 1.5 s later was swallowed twice); the local world's day cycle runs on while the game idles
  in the world.
Stage R part 2 and Stage R2, 2026-12-19 … 21 (the owner's second brief from Codex, experiments R01–R13 — a local file of
the owner's checkout, `docs/research/claude-code-real-photo-stage-r2-ru.md`, not committed; records on local branches,
never pushed: `spikes/real-photo-r2` — `spikes/real-photo-research/` with FINDINGS.md, RESULTS.md, EXPERIMENTS.md,
OWNER-TESTS.md and one folder per lane —, `spikes/research-client` (`spikes/screenshot-research/client2/`, `replay/`),
`spikes/research-bds` (`api/`), `spikes/research-far` (`spikes/far-chunks/`). BDS 1.26.30.5 / 1.26.66.1 / 1.26.70.3 in
Docker, protocol bots on 1.26.66.1; "the client" = retail Android 1.26.70.3 in the emulator, software GPU, as a GUEST of
a BDS 1.26.70.3 scene (a flat Creative world, cheats on, the joiner an operator) or as the HOST of its own local worlds
(Survival, Peaceful) — never the iPad or the PS5, never two rendering clients. Every world with a simulated player or a
bot had the Beta APIs experiment on. Re-checked by independent skeptics, their corrections in: the host and guest lanes
and the two packet claims (no device session: recordings re-cut, numbers recomputed, raw server files read), then the
runtime-API, far-chunk, renderer and R01–R03 lanes (from their files; one server re-run each for far chunks and R02).
Not re-checked: the reading of the protocol documentation, F146 beyond its packet claim, the measuring tools. A usage
limit cut the work twice: R07 beyond its baseline, R09's other renderers, R12 and most of R13 were not run):
- F140 **No real photograph is kept anywhere that was looked at, also when the game itself hosts the world (COMPLETES
  F83, F84).** Four client-hosted worlds (cheats off / on × the Education option off / on), the script-given
  `minecraft:camera`, a 2.5-s touch hold: the same bars, black frame and polaroid as for a guest, then nothing in the
  inventory (the probe's own listing after each shot, with offhand, armour and cursor), the Portfolio ('You currently
  have no photos in your portfolio…' in all four; [Add Photo] → 'You do not have any photos in your inventory' in two),
  the Book and Quill (no photo control, two worlds), the chat, the item frames (`item_frame_photo_bit` false) or the
  Screenshot gallery's counter (1/100 after the lane); 'no new file on shared storage' is the run's own account, its
  output not saved. The tripod's 'Take Picture' fires the interaction and draws nothing in 13 s (two worlds). Not looked
  at: a client-hosted world's LevelDB — retail Android 26.70's 'EDIT WORLD' file management has Duplicate and Delete
  only, no export (COMPLETED by F164: Minecraft Help documents a copy of worlds made under File Storage Location =
  External; not tried here) — and the game's private folder (a secondary source names `com.mojang/screenshots` there).
  The stage's
  answer is 'not found on this stand', not 'impossible'.
- F141 (CORRECTS F84: the polaroid is not a 1:1 crop) The Education shot's picture is the 919×796 screen px of the view
  (of 2400×1080) centred on (1200, 480) — the middle of the width, 60 px above the middle of the height — drawn at 0.80
  in a 735×637 px window inside a white 842×842 frame (the fit: scale 0.800, 1.07 per channel against 16.9–21.4 for any
  1:1 crop); neither the HUD tag nor the held item is in it; on screen for about one second (0.95–0.97 s by frame scan,
  as host and as guest). Only the shipped `hud.camera_renderer` control draws the shot (hidden: no bars and no polaroid,
  5 of 5, while the server still logs the use); a size and an anchor set by a pack did not change its picture (one shot;
  that the override applied is inferred); `camera_renderer` controls of ours draw nothing in the HUD or in a server form
  (0 of 6). The game crashed twice (signal 11 in the device log) at the start of the first camera hold after a server
  form holding a `camera_renderer` control of ours had been opened (2 of 2; the first on a recording, neither use
  reached the server; 12 of 12 uses without such a form were fine) — never ship one.
- F142 (the wire) BDS writes `packet-statistics.txt` into its data folder at shutdown — per packet type id, name, bytes
  and count, sent and received, the totals equal to the sums: an independent check with no code (not known: whether a
  packet dropped before parsing is counted). Three retail-client sessions on BDS 1.26.70.3 (a world with the Education
  flag, an ordinary world, this stage's guest scene) hold no CameraPacket 73, PhotoTransferPacket 99, CreatePhotoPacket
  171, BookEditPacket 97 (CORRECTED: no book was edited in those sessions, so the absence of 97 says nothing) or
  EducationSettingsPacket 137 in either direction: by them the client uploads no photo and the
  server asks for none. Bot (1.26.66.1, twelve sessions in five world configurations, the bot a Member standing still in
  front of the tripod): after a delivered tap on a tripod 0 packets of 73 / 99 / 171; for the hand-held camera the
  server's whole part is one `camera.take_picture` level sound 50–111 ms after the release. Mojang's protocol
  documentation describes the whole pipeline (a photo is `[uuid].jpeg`, at most 20 MiB (CORRECTED by F166: the NAME is
  `[uuid].jpeg`, the DATA is capped at 20,971,520; no page says the data are a JPEG)) and words 73, 99 and 171 as
  Education's; no command, Script API call or documented item component leads to it (a reading of the documentation, not
  independently re-checked (COMPLETED by F166: the packet pages were read again independently; PhotoInfoRequest is
  removed)). server-net's packet events expose ids and sizes, no payload; their probe was run with a
  simulated player only.
- F143 (the four ids; COMPLETES F84; BDS 1.26.66.1 / 1.26.70.3) All four are in the item table BDS 1.26.66.1 sent a
  protocol bot (on that build camera 609, legacy, with its component; item.camera 242; portfolio 608; photo_item 607 —
  the ids belong to a build: the protocol library's list for 1.26.60 agrees, its list for 1.26.40 differs; the world had
  the Beta APIs experiment on, cheats off; the table of 1.26.70.3 and of a world without the experiment was not read),
  though none is an ItemType. `minecraft:item.camera` is the camera BLOCK's item: it places an inert `minecraft:camera`
  block (no states, broken in 2 ticks, drops nothing, a tap does nothing), and a save and load turns an item.camera
  stack into `minecraft:camera` — the working camera — in a chest (after a restart) and in a structure copy (at once);
  on BDS a player's inventory was not measured — in a client-hosted world the host's own item.camera stack read
  `minecraft:camera` after Save & Quit and re-entry (one stack; the host lane's line, not re-checked). Stacks: camera
  and item.camera max 64, dynamic properties refused; portfolio and photo_item max 1, name, lore and dynamic properties
  accepted (also in a world without an experiment on 1.26.66.1). `/give` and `/setblock` refuse the ids also with cheats
  and with the Education option, `/replaceitem` with cheats (the camera, one world); `takepicture` is an unknown command
  everywhere (console, script, an operator bot; a client-hosted Education world). Kit: on 1.26.66.1 every item stack
  lists one script component (`get`, `set`, `totalByteCount`) with or without the Beta APIs experiment, on 1.26.70.3
  only with it.
- F144 (data-driven names) Recipes (shapeless, furnace) and loot tables give the four ids in a survival world with
  cheats off and NO experiment — into containers and as dropped items: on BDS 1.26.70.3 through a crafter, a furnace,
  `/loot` and a block's loot (`setblock … destroy`), and the camera through a mob's loot and equipment (`kill()`); on
  1.26.66.1 the re-run's three only — the camera from a crafter recipe, a furnace recipe and `loot insert`. Seen only in
  worlds with the Beta APIs experiment on: every other 1.26.66.1 line, a food's `using_converts_to` and a survival
  player's own break, kill and pick-up (a simulated player needs it; a real client's craft was not run). A recipe's
  `minecraft:camera` comes out as `minecraft:item.camera` (the block item: a working camera after a save and load); a
  loot table and a food give `minecraft:camera` (a loot-made one was used in the same session: held use 100000). No
  route needs a script, but `/loot` itself is a command a player cannot type with cheats off. An unknown result id:
  content-log errors for a recipe; for loot no load error, an empty roll and '[Item] … is not a valid item name.'.
  Product caution: such an entry hands out Education's own Camera (never use, decision 2026-12-12).
- F145 (COMPLETES F85) The legacy `minecraft:camera` item component gives a format-1.10 (also '1.16.0') item of ours the
  camera's behaviour on the server — the held use (as long as its `minecraft:use_duration` says: 100000 in our variant,
  0 ticks without one), a tripod on a block's top, the `camera.take_picture` sound on release — and is in the item table
  (`item_registry`) BDS 1.26.66.1 sent a protocol bot, with our numbers (the server adds `shutter_screen_ratio` 0.5 when
  the JSON has none). Seven items of one namespace with two controls, all in worlds with the Beta APIs experiment on;
  the sound and the item table on 1.26.66.1 only. `minecraft:use_duration` alone does nothing; format 1.21.120 drops the
  component; the world's Education option changes none of it. A script can cancel the use (before.itemUse), the tripod
  (before.playerInteractWithBlock; sneak + use on a block reaches the held use WITHOUT itemUse, so it needs the block
  cancel) and a tap on a tripod (before.playerInteractWithEntity; a cancelled tap does not use up the tripod's one
  accepted tap). The retail client as a guest of BDS 1.26.70.3 draws NOTHING for such an item (three variants, 0 of
  255–260 frames each; the vanilla camera's shot in the same scene as the control) — why is not known, and what that
  client was sent was not captured; the same items in a world the client hosts were not run.
- F146 (the tripod; BDS; not re-checked beyond the packet claim of F142) `minecraft:tripod_camera` is a registered
  entity type that is not summonable: `/summon` is a syntax error (also with cheats and the Education option),
  `spawnEntity` throws 'not summonable'; a data-driven override with `is_summonable` true makes `spawnEntity` work
  (1.26.66.1, 1.26.70.3) and keeps the built-in interaction. On hover the server sets the interact text
  `action.interact.takepicture`; it accepts the FIRST tap only and then does nothing — no rotation toward the player, no
  timer, no removal in 60 s; a hit removes it with no drop. A simulated player's tap fires no entity-interact event.
- F147 (the Education option; COMPLETES F84) Retail Android 26.70's world editor: Cheats tab → 'Minecraft Education
  features — Enables educational items like the chemistry kit'; greyed and dead while Cheats is off; no dialog; it STAYS
  ON (greyed, handle on the on side) when Cheats is switched off again, so a world with cheats off and the option on can
  be created (its content read in the world: 1833 item types and 133 entity types against 1661 and 131 in the probe's
  worlds without the option — the probe add-on's own item types included, plain BDS 1.26.70.3 has 1651; its cheat state
  is the editor's word); no '[EDU]' copy; nothing on the Multiplayer tab changes. It adds chemistry and, on BDS's
  command lists, `ability`, `immutableworld`, `worldbuilder` — nothing photographic; on the wire only StartGame's
  'Education features enabled' changes, no EducationSettings packet (bot, 1.26.66.1). The same editor's Resource packs
  tab: 'Shared packs — Players are asked to download all local packs in order to join the game' is OFF by default (what
  it changes for a guest was not seen); an external behavior pack alone disables achievements.
- F148 (the game's screenshot from our own UI; COMPLETES F86; seen as a guest of BDS 1.26.70.3 in a Creative scene with
  cheats on) A button that a resource pack inserts into `pause_screen.json` and maps to `button.screenshot` TAKES the
  game's screenshot (flash, the toast 'Screenshot captured. You can view it in your screenshot gallery.', gallery +1);
  so does a controller's Y in the pause menu (the vanilla mapping). The HUD screen has no handler for it: a HUD button
  with the same mapping was pressed three times, nothing — while a cell of the same template mapped to
  `button.hotbar_inventory_button` opened the inventory. On touch our HUD buttons got presses only inside the vanilla
  hotbar's own strip at the bottom centre (cells and the vanilla '…' pushed 20 GUI px outside it, and a `root_panel`
  button, were dead — a hypothesis for the rule and for F86's dead buttons). Two mappings on one press (screenshot, then
  resume) took the screenshot and left the pause menu open (the reversed order was not tried). No route was found by
  which a script learns of the screenshot — two were refuted with a control each (the HUD cell, the two-mapping press),
  and no script event sees the pause screen —: tying it to an item or a film frame is EXPECTED impossible, not
  disproved. Kit: injected keyboard keys (`input keyevent`, also digits) do not reach this client — F2 is untestable;
  injected gamepad events do, and leave controller hints in the menus that move the Play screen's buttons (seen to the
  session's end: look before tapping).
- F149 (pictures as pack textures; COMPLETES F87) A screen capture shipped as a resource-pack texture is drawn exactly:
  960×720 at 192×144 GUI px and native 1440×1080 at 288×216 GUI px (GUI scale 5) — 0 differing pixels, the native one
  also against the original screen's central window; stretched it is nearest-neighbour; a JPEG texture works. The
  pictures were adb screen captures, not files of the game's gallery (the guest lane's 960×720 ones are the 1336×1002
  window under the three touch buttons, reduced; the native 1440×1080 window and the host lane's pack picture hold the
  buttons, the host's also the hand): the chain 'game screenshot → export → pack' was not run. The server chooses the
  picture: an image whose texture comes through a view binding from the form's body text (the path) and a button icon by
  collection index are both exact; a screen-level control bound to the form's text draws nothing
  (`binding_name_override` fails, F87). A world's own `world_icon` — a real frame the game takes itself at every save,
  one per world, host only (COMPLETED by F165: since 1.21.50 a player can also set it from a gallery picture) — was not
  drawn through any of 12 `texture_file_system` values × 2 names (only one of the
  values has a positive control (CORRECTED: only `InWorldDir`, perhaps none, could resolve a bare `world_icon`, and it
  had no positive control — read 'not drawn', open and low, not closed)). Cost: a 960×720 PNG screen capture 105–750 KB
  by scene, not compressed further in the
  pack; the native 1440×1080 window was a smaller file than its 960×720 reduction (340 against 382 KB); packs of 0.46 MB
  (the test charts only), 2.47 MB (one screenshot) and 10.06 MB (twelve) put a guest in the world 5.8 / 6.1 / about 7.6
  s after PLAY (one LAN).
- F150 (pack versions; COMPLETES F90, F91) A guest of a DEDICATED server fetches a higher version of the same pack uuid
  at the next join and sees the new texture under the old name (twice). A world the client HOSTS keeps the resource-pack
  version it names: after importing 1.0.1 it still shows 1.0.0's picture until Remove → Available → 'Owned (n)' → the
  new one of two same-named entries (told apart by the description) → Activate — with taking the pictures out, building
  the pack outside the game, the import and leaving the world, seven manual steps per batch; the newly imported photo
  pack switched on in the played world with a toast and no 'Update world?' (said for 1.0.0, none noted for 1.0.1; one
  pack, one world) — REFINES F93's 'any pack newly added': that question was seen for behavior packs (F91, F130). Every
  batch leaves one more installed version.
- F151 (the structure renderer, new; the client as a guest of BDS 1.26.70.3 — a Creative scene, cheats on, the joiner an
  operator; not run in a world the client hosts or for a Member; re-checked from the files, the form's cost excepted) A
  custom control with the renderer `3d_structure_renderer` and a static property bag draws the WORLD's blocks in a
  server form and in the HUD (inside `root_panel`), outside the structure-block screen: real textures, block models and
  biome tint; the volume is [`#bottom_left_block`, `#top_right_block`) in absolute world coordinates (far corner
  exclusive; `#block_position` is not used for the blocks); `#include_entities` / `#include_players` add mobs and the
  viewer's avatar; 7³ … 127×15×127 all draw, scaled so the space diagonal is 0.95 of the control's height; a fixed
  parallel projection from the west, 9.9° above and 4.9° toward north (a drag turns it, in a form only); the game's face
  shades (top 1, north 0.80, west 0.60) but not the world's light (day = night), no sky; it shows the world as it is now
  (a block set by a command is in the next screenshot, within 1.8 s); drawn 99–106 and 115–122 blocks from the player
  and empty at 131–138 (the limit is the client's, between 122 and 131); a form opens in 204–248 ms against 200 ms plain
  (one run each). The coordinates did not come from the form's text: of four bindings two fed `#block_position`, which
  the renderer ignores; of the two into the corner the global one changed nothing and the view one replaced the corner
  by the origin — a view binding reaches the property bag, only a text source is ruled out. The client's UI archive
  names 44 custom renderers; this one and `camera_renderer` are the two tried. A miniature seen from outside, not the
  player's frame.
- F152 (the replay at eye height; COMPLETES F89; a guest of BDS 1.26.70.3, a standing player, a scene with time, weather
  and mobs frozen) The +0.10 correction was run: a free camera at getHeadLocation() + 0.10 has no parallax against the
  photographer's first-person frame — the 4:3 window with the mobs and the hand masked goes from 21.25 to 50.65 dB at
  the pose (viewer invisible) and from 21.24 to 42.66 dB ten blocks behind; every patch's best shift is (0, 0); two
  frames of one view differ by 63.51 dB masked (33.07 unmasked). What stays of a live view: no hand, the mobs' poses,
  the animated water (two replays differ only on the pond, 42.45 dB) and frame-to-frame noise — at the pose 12.6 % of
  the pixels outside the mask still differ from the photographer's frame (39 of them by more than 24 levels): about
  87,000 in the pond's rows, about 74,600 in the sky's (two frames of one view: about 49,800 there), about 1,900
  elsewhere — no shift left, but not pixel for pixel; unmasked 24.8–26.1 dB. An `invisibility` effect removes the
  viewer's veil at the pose. Far viewers, a restart, zoom FOVs and another time of day or weather were not run. (LIMIT:
  the replay used the probe's own pose record, not a snapshot header rounded to 0.01; no replay from a real 0.2.1
  snapshot was run)
- F153 (ticking chunks; BDS only; COMPLETES F124, F128; REFINES F46's 'chunk distance² ≤ 17'; CORRECTS F23's 'rays
  throw') `world.tickingAreaManager` exists with no experiment on BDS 1.26.30.5 / 1.26.66.1 / 1.26.70.3 (its limits and
  errors run without one on 1.26.30.5 and 1.26.66.1; on 1.26.70.3 only in a world with the Beta APIs experiment — its
  presence there without one is from the runtime-API lane's dumps): `maxChunkCount` 300, per pack by the property file's
  comment (two packs not run; BDS's default; a local world's was not seen (COMPLETED by F160: 300 in worlds the retail
  game hosts, no experiment)), overlapping chunks count ONCE (the documentation says they 'do count', F167: budget as
  documented),
  `createTickingArea` throws `TickingAreaError` synchronously (reason IdentifierAlreadyExists / OverChunkLimit;
  SideLengthExceeded for a 256-chunk-long area on 1.26.30.5 only), its promise resolves one tick after the last chunk
  ticks (2 ticks when the chunks are in memory; 3–4 for flat chunks that are not — never generated, or read back from
  disk; on real terrain 6–21 when a wedge's far rows were missing, 28–32 for a whole 72-chunk wedge and 42–52 for a
  225-chunk square nobody had loaded), the areas are transient (gone after a restart on all three, after a SIGKILL and
  `/reload` on 1.26.66.1) and separate from `/tickingarea`. On BDS 1.26.66.1 a protocol bot at tick distance d = 4, 6
  and 8 ticked the clipped diamond |dx| + |dz| ≤ d + 1, |dx|, |dz| ≤ d (57 chunks at 4 — the same set as distance² ≤ 17
  —, 109 at 6, 177 at 8; 10 and 12 not run; no game client's or local world's ticking shape was read (COMPLETED by F158:
  the retail Android game, as host and as guest at tick distance 4, ticks the same 57 chunks)). A simulated
  player LOADS no chunk (it ticks only chunks something else holds in memory); the protocol bot, which builds no chunks
  itself, had its whole chunk radius in the server's memory — for a game client this is unproven (SETTLED by F158 for
  render distances 7 and 12 on one emulated Android device: the server holds the whole disc and a rim; a client that
  really builds chunks itself was not seen): `server.properties`
  has `client-side-chunk-generation-enabled=true` and `server-build-radius-ratio=Disabled` (the server then generates
  only a share of the player's view and leaves the rest to the client) (Learn's scale for the ratio: 0.0 none … 1.0 all;
  that gloss is not in the property file BDS ships). A script tells three states apart: ticking
  (`isChunkLoaded` true); in memory (false, `getBlock` undefined, a ray returns a hit whose `typeId` / `location`
  getters throw — no cast itself threw —, light reads real (CORRECTED by F179: `location` reads, only the block data
  throw; F180: a structure copy reads the type), `getEntities` returns its entities); not loaded (a ray
  returns undefined, sky light reads 15). Every ticking area also loads a non-ticking border of 2–4 chunks and generates
  it if need be. (CORRECTED by F175: 2 or 3 chunks, never 4 — 3 in x if the chunk's x is even, 3 in z if its z is odd,
  else 2) `tickingarea add circle … 4` ticks a 9 × 9 square.
- F154 (far chunks for the picture; BDS 1.26.66.1, with three picture pairs, the timings and the cost also on 1.26.70.3
  — no frame on 1.26.30.5, the minimum game, where only F153's API ran; the shipped capture core — its 71 script files
  byte-identical with 0.2.1's — driven by a probe with no queue engine and no commit, the record encoded in one call
  after the last ray (its times hold no queue wait, encoding or commit): not the real shutter path; re-checked from the
  files and by a re-run on 1.26.66.1) An area over the view wedge out to 112 blocks — 64–90 chunks in a level view at 1×
  (72 along an axis, 64 on the diagonal from a chunk's centre), up to 100 looking 45° up or down, 48–72 at 1.5×, 40–64
  at 2×, 225 for an all-yaw square — lets the UNCHANGED capture core resolve everything to its 96-block reach;
  `maxReach` 112 adds the stretch from 96 to 108.7 blocks at two thirds fog (108.7–112 is depth code 31, drawn as fog;
  the header's reach still says 96). Landmarks at 80 and 100 blocks appear, a wrongly guessed far ground (a sea where
  the world has a lake and a forest) disappears. By clear day 1–13 % of the pixels change over eleven pairs (median 7
  %): 4–13 % in the eight views from a height, 1–4 % in the three from the ground; at dusk 7 % (one pair); at night 9 %,
  0.4 % visibly; in rain 3 % and 1 %, nearly all by one level step — faint outlines (the rain fog is complete at 80
  blocks: skip the area there). Wait: 2 ticks when the chunks are in memory — seen with a protocol bot, the borders of
  command areas and second shots, never with a game client as the host (F153) (COMPLETED by F159, F160: 2 ticks with a
  game client as host and as guest at render distance 12; 7–11 ticks as host and 3–5 as guest at 7, where the wedge was
  short) —, 6–21 ticks when the wedge's far rows
  came from disk or generation (a whole unloaded wedge: 28–32, F153); the frame is ready later than today's by 0–13
  ticks with the chunks in memory and by 14–26 after such a wait (the probe's times); script time ×1.23 in the median
  (×0.89 … ×1.65 over 25 pairs); about +1.1 ms of server CPU per tick while held (1.26.66.1, re-measured); no tick over
  60 ms while the rays of 88 shots were cast (the waiting ticks were not timed singly; 57 ms at most in the re-run on
  flat land; outside shots an 80-ms tick reading 72 chunks from disk and 64–123-ms ticks generating a wedge). The far
  chunks simulate while the area is held (a hopper moved items, wheat grew, redstone ran) — 1–3 s for a single frame in
  the probe; asked for in the shutter tick, through the job's whole wait in the queue (reasoned from the queue's rules,
  not run); never-generated chunks stay generated (about 5 KB each), the area's border too (30–34 chunks in each of
  three runs whose own chunks were all in memory). 300 chunks hold four separate 72-chunk wedges (a fifth is refused)
  but not two photographers with frames pending in three directions each (174 chunks each). For a build: an area made
  before the enqueue can outlive its job (four early returns in the shutter); the woken far rows are 54+ blocks from
  every player, so a shot may remove animals that stand frozen today (F157; not followed by type) (MEASURED by F171: it
  does, in the first tick, every untouched animal of a despawning kind; none of 148 handled ones); the setting stays OFF
  until a game client has been seen to hold the wedge in the server's memory (COMPLETED by F159: seen at render distance
  12, as host and as guest, on one emulated Android device; at 7 nearly always 2 or more chunks short; 8–11, an iPad and
  a PS5 not measured) — which this stand can read before any
  tablet (the probe's `grid` and `memcheck` with the retail Android client as a guest of BDS and as the host of a local
  world, render distances 8–16; not run (COMPLETED by F158–F160: run at 7 and 12; the device's ceiling is 12)). The
  steps: first `maxReach` 112 with the header's clamp raised and no area
  (none of these risks; next to nothing at simulation distance 4, longer rays along the axes at 6, a whole frame to
  102–104 blocks at 8), then the area only when the wedge and four chunks round it are already in memory (CORRECTED by
  F159: with four chunks the test failed in every pose read even at render distance 12; margin 0 fires there and bounds
  the wait only — the border may still be generated. The margin matters only if areas are ever built: F175)
  (one ray down
  per chunk column: about 2 ms, 6–7 ms with the margin), skipped in rain and thunder (SUPERSEDED for the four chunks,
  not for the rain: F175's rule per chunk created nothing in level views with the player at rest; waking costs untouched
  animals, F171, and F180 reads the land without waking it, on servers only so far. Which way 0.3 takes is the owner's
  open decision, decision 7 of `docs/v0.3-DESIGN.md` on the local branch `docs/v0.3-design`). Not seen: an iPad
  host, the real
  shutter path (still open after F158–F160).
- F155 (the runtime API; COMPLETES the stage-0 fact 'Runtime API surface ≠ typings'; BDS only) Each build binds ONE
  STABLE surface per major: any declared 2.x up to the build's newest stable gets that newest surface (BDS only: the
  rule was read on no game client) (1.26.30.5 →
  server 2.8.0 / server-ui 2.1.0; 1.26.66.1 → 2.11.0 / 2.3.0; 1.26.70.3 → 2.12.0 / 2.4.0); a 2.x above the newest stable
  is refused as an invalid version, and the beta of the same major is another surface where the build has more behind
  the toggle (server-ui's beta on 1.26.30.5 and 1.26.70.3 is its stable surface). So under the add-on's manifest (2.8.0
  / 2.0.0) BDS 1.26.66.1 — the iPad's game version — already has `Camera.addShake`, `Dimension.cloneBlocks`,
  `TextPrimitive.lineGapHeight`, `CustomForm.image(src, pack)`, `Player.fogSettings`, the sneak events (none of them on
  1.26.30.5): adopt by feature test, not by a manifest change (`addShake`, `fogSettings`, `CustomForm.image` and
  `lineGapHeight` were called — the player ones in a world with the Beta APIs experiment; `cloneBlocks` and the sneak
  events were only seen to exist). A `3.0.0-alpha` track of server and server-ui loads WITHOUT the Beta APIs experiment
  on all three BDS builds (no client was asked; not for production). No surface — 46 by module and hash, 41 by content,
  of 12 modules, stable, beta, alpha and editor — has a screenshot, pixel, buffer, picture or bitmap symbol (the
  nearest: `CustomForm.image`, a texture path; the vanilla item frame's component; two packet names in server-net); the
  only FOV symbol is the setter. `Block.getMapColor` and `Dimension.getWeather` are beta / alpha everywhere;
  `BlockItemFrameComponent` exists on 1.26.70.3 only — its class is exported by beta and alpha, but a frame block hands
  the component out under the beta pins only (`setFramedItem` takes a script-made photo_item and sets
  `item_frame_photo_bit`; what a client draws then was not seen).
- F156 (TextPrimitive limits; BDS; how it draws on a client was not seen (COMPLETED by F161: it draws on retail Android,
  colours exact, 8 primitives with the second layer)) `setText` takes at most 128 lines of at most
  128 UTF-8 BYTES (42 three-byte glyphs); the CONSTRUCTOR throws at nothing and silently keeps an EMPTY text beyond
  those bounds — read the text back; a 160×120 glyph picture = 4 primitives (strips of 40 glyphs × 120 lines);
  `maxShapes` 1000 is one pool shared by ALL packs and one pack's `removeAll()` removes other packs' shapes (the
  documentation agrees, 'Removes all text primitives from the world', and says a removed shape 'can be re-added'; the
  re-adding was not run) (two packs,
  on 1.26.66.1 and 1.26.70.3; on 1.26.30.5 only one pack's limits were measured); in 5 of 5 two-pack sessions the second
  pack's first batch of shapes kept only ONE shape a few ticks later with no removal call (cause not found: two packs
  that draw shapes disturb each other beyond the shared count); room freed by a removal counts from the next tick;
  shapes are gone after `/reload` and a restart (1.26.66.1, 1.26.70.3; 1.26.30.5 has no `getShapes` (it is 2.10.0 / game
  1.26.50, F167: no watchdog built on it on the minimum game)). A sign takes 512
  UTF-8 bytes a side; an entity's nameTag stored a whole picture text.
- F157 (kit) `docker compose` pulls an image whose plain tag is not local even when a digest-pinned copy is: name the
  local copy exactly and set `pull_policy: never` in every compose file that must stay offline (a lane pulled
  `node:22-slim` by mistake); the itzg image with `VERSION: <number>` asks Mojang's download service for a link at every
  start and exits if the lookup fails (read in its entry script, not run offline — the E2E compose uses the number);
  `VERSION: EXISTING` does neither (every session log: 'Using existing bedrock server executable'). bedrock-protocol's
  RakNet needs the server's IPv4 address, not a host name. Script-spawned cows, sheep and chickens despawn within two
  seconds when the nearest player is 56+ blocks away, name tag or not; villagers and iron golems stay (CORRECTED by
  F171, F172: true for untouched animals and a script-set `nameTag`; a name tag ITEM keeps them; the distance is about
  44 blocks at tick distance 4, not 56). In the client's
  chat Enter sends and closes the chat (a Back after it opens the pause menu). The measuring tools of
  `spikes/real-photo-research/tools/` (PSNR cross-checked against ffmpeg, SSIM against libvmaf; a LevelDB photo-storage
  scanner; a photo-pack builder with a one-file offline page; not independently re-checked): Pillow's `reduce(3)` and
  BOX resize are no reference for area averaging; two JPEG decoders differ by up to 67 levels on one file; a 960×720
  reduction of a screenshot can be a larger PNG than the native window; 2732×2048 is not exactly 4:3 (2728×2046 is).
Still manual after this stage (`spikes/real-photo-research/OWNER-TESTS.md`, its Russian steps `OWNER-TESTS-ru.md`;
handed to the owner on 2026-12-21 with the probe add-on FilmProbe R2 0.1.0 — its debug build checked on BDS 1.26.66.1
with a simulated player, no client on 1.26.66 — and a one-picture resource pack): the iPad's own screenshot, its gallery
and export; the PS5's; the Education camera with the iPad as the host, and whether the iPad exports a world; a picture
pack from an iPad host to the PS5 guest with 'Shared packs' off and on; later, with a 0.3 beta, far chunks and the
eye-height replay on both devices.
The stand experiment "far chunks with a game client", 2026-12-21/22 (what the server side holds in memory for a real
game client at render distance 7 and 12, and what an area over the view wedge costs there; the client = retail Android
1.26.71.1 in the emulator, software GPU, as a GUEST of BDS 1.26.71.1 and as the HOST of its own local worlds — never the
iPad or the PS5; the render distance was raised to 12 for one pass with the owner's yes and put back to 7; re-checked
from the records, not by a second device run: the guest half's numbers recounted from the saved grids in three
independent checks, the host half's pages read again by eye from their captures; records on local branches, never
pushed: `spikes/research-far` — `spikes/far-chunks/client/FINDINGS-c1-guest.md` — and `spikes/real-photo-r2` —
`spikes/real-photo-research/host-world/FINDINGS-c1-host.md`):
- F158 (the server's memory against a GAME client's render distance; COMPLETES F153; retail Android 1.26.71.1 in the
  emulator — memory tier Mid, simulation distance 4, one player at rest, seed 20261219 — as the host of its own world
  and as a guest of BDS 1.26.71.1, view-distance 32; re-checked from the saved grids and the page captures) The server
  side holds the whole disc of the render distance set in the game and a rim of up to about 2 chunks, not only the
  ticking range and its border. Ticking / in memory beside it: 57 / 150 at render distance 7, 57 / 534 at 12 — 207 and
  591 chunks, whole to Chebyshev radius 5 / 9 and Euclidean radius 7 / 12, the farthest chunk at 8.54 / 14.32 (disc and
  farthest chunk read as guest); along x 7 / 13 chunks, along z 8 / 14, a stepped outline. The ticking set is F153's
  clipped diamond of 57 at both. Host and guest agree ring by ring out to ring 12, the edge of the host's grid; the 591
  are chunk for chunk the protocol bot's set at radius 12. On BDS the set is the same with
  `client-side-chunk-generation-enabled` true or false — but both scenes were sent the same number of LevelChunk packets
  (397 / 397 at 7, 1,090 / 1,090 at 12), so nothing shows that client-side generation ever took effect with this client:
  what the server holds for a client that does build chunks itself was not seen. The rim shifts with the player's chunk:
  at the one odd chunk row read (host, z −35, at 12) north reached 13, not 14. After an 800-block teleport the place was
  complete within 30 ticks (10 on flat land) at 7 and 50 at 12. No script reads the setting:
  `clientSystemInfo.maxRenderDistance` said 12 at both, the device's ceiling. Not seen: render distances 8–11 and above
  12, other simulation distances, an iPad or PS5, a guest of a world another device hosts, a second player, a moving
  player, an odd chunk x, a server view-distance below the client's (COMPLETED by F191: odd chunks at 7, and a player
  moved by teleports).
- F159 (the view wedge and the far area's cost at render distance 7 and 12; COMPLETES F154; F158's stand; level views
  along the axes, a standing player, the far lane's probe — not the real shutter path) At 12 the 112-block wedge (72 or
  80 chunks) was whole in the server's memory at all four axis yaws, for host and guest; an area over it was ready in 2
  ticks (34 and 56 ms as host, 95 and 100 ms as guest) and added no chunk. At 7 it lacked 2 chunks at every axis yaw at
  the wild spawn and 2–12 on a flat world with the player on a chunk's edge; the cheap form was skipped at each first
  try (guest; not tried as host), the full area was ready in 5 / 5 / 3 ticks as guest and 7 / 10 / 11 as host and left
  46 (guest) and 54 (host) chunks more in memory, most of them outside its own box and still there a minute later — a
  second shot then passes the gate the first one failed. How many are missing depends on the place in the chunk and the
  yaw: one wedge at 7 was whole (the host's second place, east, 72 chunks; the resting set alone covers it), and a desk
  model over the saved sets finds 0–17 missing and a whole wedge in 4 of 240 level views at 7, in 240 of 240 at 12. The
  gate's margin: with F154's four chunks it failed at 12 in every pose read (2 of 272 or 288 columns), and the model
  passes it in 4 of 240 level views; margin 3 passes in 88, margin 2 in 232, margins 0 and 1 in all. Margin 0 fired at
  12, but it bounds the WAIT only: the 2 ticks come from the area's own chunks being in memory, 'nothing added' from its
  border being there too — where the border is not, the area still loads it, or generates it for good, behind the frame
  (F154's three runs: 30–34 chunks). F154's condition for the setting ('until a game client has been seen to hold the
  wedge') is therefore met at 12 on this one device; at 7 the wedge is nearly always short; it removes the doubt about
  the mechanism and does not by itself ask for 'on by default'. Test the chunks for every shot, never a render-distance
  number; right after a teleport the test refuses until the view has arrived. Only from the bot's sets, no game client:
  at 8 the level wedge is whole in 86 of 240 views, at 10 in 232. The far shots here show reach (112 blocks against 58),
  not a better picture: in the wild scenes leaves filled the view.
- F160 (far chunks in a world the game HOSTS; COMPLETES F153, F154; retail Android 1.26.71.1, three local worlds — two
  Survival, one Creative —, cheats off, the captured experiment switches off, Beta APIs among them; the pack asks for
  the stable server 2.8.0) `world.tickingAreaManager` is there, `maxChunkCount` 300; areas over a 72-chunk wedge were
  created, ready and removed in all three worlds, five times, with 0 areas left. F153's three states read as on BDS on
  every one of the 625 columns, ray and sky light agreeing. At all five area tests 70 or all 72 of the box's chunks were
  already ticking or in memory: the wait for a box wholly not loaded was not measured on a hosting client. The border
  can come after the promise (373 chunks not loaded when the area was ready, 364 after its removal). A flight leaves a
  trail behind the player — a strip 15 chunks wide at 7, still there eight minutes after the arrival —, Save & Quit and
  a re-entry clear it and an area's leftover: the grid is a fresh spawn's again, the player's position, height and
  flight survive. A turn of the look loads nothing. A script's console lines do not reach the device log: read the
  probe's pages. Not seen: a frame shot through an area by a hosting client, its frame rate or tick length meanwhile,
  how packs share the 300 there, an iPad, a PS5, Realms, older game versions.
- F161 (a TextPrimitive picture on a real client; COMPLETES F156; retail Android 1.26.71.1 as a guest of BDS 1.26.71.1,
  a flat world at noon, one picture on a wall) The 160×120 glyph picture (four strips of 40 × 120, scale 0.05) draws
  whole. Rotation Y 0 faces a viewer who looks +z; turned away and with `backfaceVisible` / `textBackfaceVisible` false
  it is not drawn. A cell is 0.267 of the scale's unit (0.0133 blocks; the picture 2.13 × 1.60); the text is centred on
  x and its centre sits about (lines − 1) × 0.118 blocks ABOVE its location at scale 0.05 (measured with 16 and 120
  lines at this one scale) — place it by that offset; a location below the world's floor works. Rows touch, strips meet.
  One layer shows thin see-through vertical lines between glyphs; a second layer half a cell to the side and 0.002
  blocks behind (8 primitives a picture) closes them, seen from 4 blocks straight on only. The colours of 72 sampled
  patches (8 bars, 16 greys, 3 × 16 ramp steps) equal the chart. At 16 blocks fine detail aliases (0.7 px a cell); from
  45 degrees one layer shows more gaps and single-pixel holes. `depthTest` was on, but no block stood in front:
  occlusion is not shown apart from back-face hiding. Not seen: night, rain, fog, Vibrant Visuals, other GUI scales, the
  double layer from the side or afar, several pictures at once, an iPad or PS5. F156's limits stand: 8 of a pool of 1000
  shared by all packs, gone after a restart or `/reload`, never `removeAll()`.
- F162 (kit) The Render Distance slider of the emulator's game (Settings → Video, 2400×1080): eight stops one chunk
  apart, 5 to 12, the knob's centre at x = 900 + 200 per stop (READ: 7 at 1300, 8 at 1500, 12 at 2300, the last; the
  others follow from the spacing); a plain tap on the track puts the knob on that stop, no dialog, from 8 up the
  description turns into a warning; the track's y depends on the scroll — read it off a fresh capture. It is a setting
  of the shared emulator: raised only with the owner's yes for that session. The far lane's `client/c.sh` keeps the
  record: `rd found` → `rd raise` (refused without `FAR_RD_RAISE=yes`; writes 'RENDER DISTANCE CHANGED … as found: 7
  chunks' into the emulator lock's owner file) → `rd raised` → `rd end`, each with its captures, and `emu unlock`
  refuses while the found value is not back and captured. Capture EVERY row of the pane before a change, Frame pacing at
  its end too. A settings switch under a touch highlight has a grey knob, (177,178,181) for (208,209,212): it was NOT
  toggled. Swipe the pane from its empty margin (x 830). In a world: whole-screen OCR loses a form's lines — crop the
  form, halve it, OCR, check the sums; two 90-ms touches 0.25 s apart on the jump button start Creative flight, one
  joystick swipe flies 110–150 blocks in 29 s; use Creative for a second place (a Survival player drowned twice on the
  walk).
Checked while answering the outside review of Stage R2's report, 2026-12-22 (a claim-by-claim check against primary
sources — Minecraft Help, Mojang's protocol pages and schemas, bedrock-samples, Learn, the makers' own pages —, the
shipped code and the stand's earlier records: read, NOT run, unless an entry says otherwise; the check itself was not
repeated by a skeptic):
- F163 (the pose is in every snapshot; the shipped code and a genuine 0.1.2 fixture) `filmcam:snap.h` and a Photo Frame
  record's `snap.h` hold eye, yaw, pitch, vfov, dim, by and byId whatever `captionCoords` says — that setting is read at
  viewing time only. So a given-away photograph names its place as soon as a replay from the header exists. `eye` is the
  head in every 0.2.1 shot (no origin is passed); the header holds no stance; `pictureHeaderError` does not validate the
  pose: a replay checks it itself.
- F164 (External storage; Minecraft Help, read 2026-12-22; nothing tried) Worlds made while File Storage Location is
  External can be copied from `Android/data/com.mojang.minecraftpe/files/games/com.mojang/minecraftWorlds`. The switch
  is the game's, not a world's, and changes which worlds the Play screen lists. The row is on the stand's Storage page
  (capture of 2026-12-18, game 1.26.70.3): External | Application, Application selected, the Clear / Delete screenshot
  buttons under it.
- F165 (the game's screenshot gallery; Minecraft Help and the pre-look of 2026-12-21) Screenshots are local, 100 at
  most, one store per device, deletion is final. A picture's Manage list: Go to storage settings / Delete screenshot /
  Set World thumbnail. A world's image can be a gallery picture since 1.21.50, through an Ore UI editor (1.21.40); the
  26.50 changelog line is a fix. The profile showcase (1.21.50, up to 4 pictures) is a second official way for others to
  see a real screenshot, not an add-on path. The controller hotkey is L1+R1 since 1.21.30 (our injected L1+R1 took
  none).
- F166 (the protocol, read again independently: the portal's pages and the JSON schemas, protocols 2225 and 2259;
  COMPLETES F142) The pages of 73, 97, 99, 137, 171, 300, 324, 68 and 121 are as F142 has them. `Photo Data` has
  `maxLength` 20,971,520; the `[uuid].jpeg` pattern is on `Photo Name` only. PhotoInfoRequest: added at 173 (protocol
  464), moved to 0 (471), back to 173 (475), touched in 503, deprecated and removed (582). 324 is marked Internal and is
  absent from server-net's 243 names. 68's client pixels are at most 16,384. 121 has a 'Server Built Chunks List'
  (empty, 9–10 B a packet, in every session recorded up to then) and StartGame a 'Server Enabled ClientSide Generation'.
  The packet statistic lists 300 whenever a script moved a camera.
- F167 (the Script API from Mojang's files: bedrock-samples v1.26.70.3 and v1.27.0.22-preview, and Learn; read, not run)
  `TickingAreaManager` is stable since 2.6.0 / game 1.26.10; its documented contract: per pack, cannot touch other
  packs' areas, overlapping chunks 'do count' (F153 measured once), not in restricted execution, 255 chunks a side.
  `getShapes` is 2.10.0 (game 1.26.50), `lineGapHeight` 2.11.0 (game 1.26.60), `hiddenFrom` / `defaultVisibleToAll`
  2.12.0. `chunkLoad` / `chunkUnload` are 2.14.0-beta only and follow `isChunkLoaded` ('finished loading and has begun
  ticking'): no reading of the memory. No capture symbol through Preview 27.0.22; 83 commands. `minecraft:camera` is
  published vanilla data: camera.json has five timing and ratio fields; the two we had measured agree (bars 0.08 of the
  height, F84; the picture 1.0 s, F141 read 0.95–0.97). The per-version metadata is edited after the fact: only a
  runtime test counts.
- F168 (JSON UI from the vanilla files, v1.26.70.3; five files byte-identical from v1.26.60.5 to the preview) `photos`
  and `book_pages` are the Portfolio's and the Book's collections; `local_worlds` belongs to the legacy Play screen; the
  gallery has no JSON UI screen among the 201 UI files; the Book's export, reader and photo-page buttons sit under `(not
  $education_edition)`.
- F169 (other add-ons, by their makers' pages; not run) Camera Add-On (Gamemode One, 2026-12-01) casts rays and draws
  stored approximations of textures ('not a screenshot') and hangs photographs on walls; its bug list names text not
  shown below 8 chunks of render distance (F161's picture drew at 7). Vibrant Memories sells saved camera angles.
- F170 (kit) The stand's game is 1.26.71.1 (versionCode 972607101) since 2026-12-21, with BDS 1.26.71.1 beside
  1.26.70.3. The API surface and server-net of 1.26.71.1 were not dumped.
Step 0 of the 0.3 far-land design and reading land asleep, 2026-12-22 (BDS 1.26.66.1 in Docker on a busy Mac, a protocol
bot as the one player, no game client, tick distance 4, default terrain, peaceful, noon, clear, unless an entry says
otherwise; other builds — 1.26.30.5, 1.26.70.3, 1.26.71.1 — only where named; "asleep" = in the server's memory and not
ticking, F153's second state; each lane re-checked by a skeptic — step 0 from the raw evidence, the read-asleep probe
also re-run with readers of its own in fresh worlds —, whose narrower wording stands here; records on the local branch
`spikes/research-far`, never pushed: `spikes/far-chunks/` FINDINGS-step0-m1.md, FINDINGS-step0-m2.md and
FINDINGS-read-asleep.md):
- F171 (animals in woken far land; COMPLETES F154, CORRECTS F157; bot at radius 12, animals 73–118 blocks away in asleep
  chunks, 58 covers of four areas / 27 chunks, a twin site without covers, every animal counted by entity id) The FIRST
  tick of a wake removes every animal of a despawning kind that no player has handled; later covers take nothing more,
  so a shorter hold cannot help. Script-spawned cow, sheep, pig and chicken: 12 of 12 gone on the covered side, 12 of 12
  kept on the twin, then 12 of 12 gone there too once it was woken. The game's own later spawns: 11 of 13 gone (the 2
  that stayed: the village's horses), the twin 0 of 12, then 10 of 12. 57–64 blocks out: 4 of 4. Handled animals: 0 of
  148 lost (116 under covers, 32 under command areas) — fed, bred, only lured with food, leashed, name tag ITEM, tamed
  wolves, spawn eggs, bucket fish, thrown eggs, sheared, milked (4 each for leash, tag, tamed, egg, bucket; 2 each for
  shears, milking); `/summon`ed animals and villagers stay; the mark survives a server restart (34 of 34). A script-set
  `nameTag` does not protect (4 of 4 gone on each side). `getEntities` lists the animals of asleep chunks (127 of 127,
  105 of 105); no script-readable mark of a handled one was found (not searched in depth). No animal was seen in land
  that had never ticked. Not run: difficulties above peaceful, untouched animals at night, wild fish and fenced-in wild
  animals (their loss is an inference), tamed cats, horses and parrots, tick distances above 4, other versions, a game
  client, how often frozen untouched animals occur in ordinary play.
- F172 (the game's own removal at tick distance 4; F171's stand) An untouched animal in ticking land goes when the only
  player is 44.2–45.0 blocks away (32 of 32 in 4 runs, walking and flying); frozen ones go as their chunks begin to tick
  when the player comes back overland (16 of 16 at 55–79 blocks, 2 runs); after a teleport away and back beside them 8
  of 8 were alive (1 run). So a cover's EXTRA loss is animals frozen because the last player near them teleported or
  left the game (died or took a portal: reasoned). The bot moved by a teleport every tick.
- F173 (kinds, one script-spawned untouched specimen each — wolf two —, 3 covers, by census, no twin: a first list, no
  table to code against) Removed (25): horse, donkey, mule, llama, rabbit, goat, mooshroom, camel, cat, ocelot, parrot,
  armadillo, wolf, panda, polar bear, turtle, frog, strider, axolotl, cod, salmon, squid, dolphin, tropical fish,
  pufferfish. Stayed (13): villager, wandering trader, iron, snow and copper golem, bee, allay, sniffer, armor stand,
  minecart, chest minecart, boat, chest boat. Fox: no reading.
- F174 (several ticking areas in one tick; COMPLETES F153, F63) 2–9 areas over chunks in memory: every covered chunk
  reads `isChunkLoaded` true at the first look, 1 tick after the call (182 of 182 covers at rest, 239 of 239 made while
  the bot moved 0.8–1.6 blocks a tick), the last promise after at most 2 ticks (3 once), no error; 15 covers of 3–8
  areas on 1.26.30.5 alike (emulated host). The areas of one cover do not resolve together: wait for the chunks. No ray
  was cast at tick 1. After `removeTickingArea` `isChunkLoaded` and rays hold in the same tick and 1 tick later; both
  are gone from tick 2 on (188 of 188, at rest).
- F175 (the border of a ticking area; CORRECTS F153's '2–4') A ticking chunk loads 3 chunks either side in x if its x is
  even, else 2; in z 3 if its z is odd, else 2; an area's border is the union, whatever its size and whether the land is
  on disk. 16 of 16 border runs and all 56 covers that loaded land: 0 chunks wrong; the retail Android client's three
  first tries at render distance 7 (F159, as guest) fit too; four borders on 1.26.30.5 are reported to fit. With the
  area's own chunks in memory the border comes at tick 6–7, after the promise; at the edge of a player's set the new
  chunks stay (≥ 60 s in the two runs watched), far from everybody they are gone by tick 20. A cover of chunks whose
  whole border is in memory creates nothing: 0 new in 16 poses (radius 7 and 8), mean reach 93 blocks at 7 and 102.5 at
  8 — by arithmetic 91–96 and 101–106, 107.8–108 at 9, 108 from 10 (today 71 at 7); at 7 the edge is uneven and no level
  view is whole to 108. Without the test: 30 new chunks a photo at 7 (16–44), 15 at 8 (4–34); by arithmetic at most 48
  and 42. Margin 3 is safe too but gives 73.5 at 7; margin 2 picks the rule's chunks in every set seen and is not proven
  for land held in other ways. Level views, player at rest. The disk size of created chunks could not be read. Why the
  engine does it is unknown; a hosted world was not checked.
- F176 (loaded sets at rest by the parity of the player's chunk; COMPLETES F158; the bot) In memory only: 150–170 chunks
  at radius 7, 204–246 at 8, 284–298 at 9, 330–360 at 10, 422–440 at 11, 490–534 at 12, 682–712 at 14, 906–934 at 16; 57
  tick in all. The even/even set equals the retail Android client's (guest) chunk for chunk at 7 (207) and 12 (591). No
  client was read at an odd chunk or at 8–11 (COMPLETED by F191: at 7 a game client was read at all four parities, 150 /
  168 / 164 / 170; 8–11 still not). The set at 7, even x / odd z, has 12 chunks F175's rule does not explain.
  After a far teleport every chunk a level view crosses is there in 29–37 ticks at 7, 60–75 at 12 (four yaws; at 7 one
  yaw never: 1 of its 45 chunks is outside the set at rest).
- F177 (script times of far tests, this Mac, 1-ms clock) 12 × 9 rays to 108 blocks: 2.2 ms in the median, 16 at worst
  (only 2 of 24 views met asleep land). Chunk states (`isChunkLoaded`, a ray down where it is false): 1 ms for 72
  columns, 6–8 for 272. A plan of areas: 5–6 ms with margin 0, 9–10 with the exact rule, 10–11 with margin 3, 20 at
  worst, at one place — the walk costs more than the reads. A tablet: unknown.
- F178 (a far frame on the minimum game; COMPLETES F154; BDS 1.26.30.5, flat scene, emulated host, simulated player)
  With one area of 72 chunks and `maxReach` 112 the unchanged capture core draws an 80-block tower (161 of 161 pixels)
  and most of a 100-block one (98 of 126), 0 throws; without it neither. One pose, shot twice, pixels counted and never
  looked at.
- F179 (the PLACE of a ray's hit in an asleep chunk; CORRECTS F46, F153; the same on 1.26.30.5, 1.26.66.1, 1.26.70.3 and
  1.26.71.1) `hit.block.location`, `x / y / z`, `isValid` (false: a test without an exception) and `hit.face` read right
  and do not throw (2,390 of 2,390 picture rays on 1.26.66.1 in the re-run); `faceLocation` too (837 of 837, first run
  only, not on 1.26.71.1). `typeId`, `permutation` and the other block data throw LocationInUnloadedChunkError; a handle
  kept from ticking days gives only the place. `getTopmostBlock` gives the height (1,024 of 1,024 on 1.26.66.1, one
  column on the other two of the first run; it skips water, plants, torches and leaves and says y 319 where nothing is
  loaded). `getLightLevel` / `getSkyLightLevel` read right (10,752 of 10,752 cells on the first three versions, one
  built scene at noon that had ticked; never-ticked land not compared (COMPLETED by F184: no light difference in
  never-ticked land by day, at 13000 and at 18000)).
- F180 (the TYPE of an asleep block, without waking it; COMPLETES F88) `world.structureManager.createFromWorld(…, {
  saveMode: Memory, includeEntities: false })` copies asleep land; `getBlockPermutation` and `getIsWaterlogged` give
  exact type, states and waterlogging: 17,600 of 17,600 cells of 1,202–1,349 block types on each of 1.26.30.5,
  1.26.66.1, 1.26.70.3 and 1.26.71.1; 200 of 200 blocks set in the last tick before the freeze; never-ticked natural
  land predicted and then woken 72,704 of 72,704 on 1.26.66.1, other boxes differing only by what waking changes (bubble
  columns grow in ticks 1–5, seen tick by tick on 1.26.30.5; water flows; one grass cell became dirt). Nether and End on
  1.26.66.1 (11 nylium cells of 65,536 differ, most likely changed after waking). **The box needs one spare cell on
  EVERY side** (3 × 3 × 3; 18 × 18 × 18 for a 16-cube): 1 × 3 × 1 returns air for beds and double chests, 1 × 1 × 1 also
  for doors and two-block plants. **Land that is not loaded copies as air without an error**: copy only where a ray has
  just hit, in the same tick (12,933 such copies in flight on 1.26.66.1, none air). Nothing woke, loaded or was
  generated: on 1.26.66.1 by canary animals (8 of 8 over some 13,000 ticks, then all 8 removed by a real wake), a
  per-tick watch and the chunk grid; on the others, with no player there, by the last two only. Not run: a hosted world,
  a game client, a device (COMPLETED by F189 and F194: a game client reads right as a guest and in a world it hosts, on
  one emulator; a device still not run); custom blocks, block-entity contents (F184: the add-on's own two blocks read
  right), copies with entities, tick distances above 4.
- F181 (what does not read asleep land; three versions unless said) `getBlock` undefined; `getBlocks` / `containsBlock`
  with `allowUnloadedChunks` true empty / false without an error, else they throw; `getBiome` throws, `containsBiomes`
  throws UnloadedChunksError (one version) (F185: what a borrowed tint does to a picture) — so neither the biome nor a
  `map_color` tint is known there; `testforblock`,
  `execute if block`, `/structure save … memory` answer 0 for right and wrong alike (`testforblocks` on 1.26.66.1).
  `includeTypes` is a rough test only: seagrass, kelp, bubble_column and a waterlogged block entered through its water
  do not answer to their own type.
- F182 (the cost of F180, this Mac) 0.01–0.04 ms more per asleep ray; an 18-cube 0.25 ms on plain land, 0.7–0.8 on a box
  of many types; 160 × 120 with 1,335 asleep rays: 328 ms casts alone, 342 with 18-cubes, 354 with a 1 × 3 × 1 copy a
  ray (too thin, F180); 64 × 384 × 64, the largest box, 67 ms (once). 20,000 copies made and deleted: times and
  `getWorldStructureIds` flat, process memory not read (F187: +14 MB over 300 frames, nearly all in the first hundred).
  3 × 3 × 3 not timed; a tablet unknown (F187: 3 × 3 × 3 per ray timed, slower than sections).
- F183 (kit) Food in a simulated player's hand protects cows, sheep and chickens near it from despawning: keep it away
  from any 'untouched' group. `m1.*` ops share one registry: one at a time. An answer line of about 70 KB froze the
  server's console: long answers go out in parts. After a server restart canaries are not listed until their land ticks;
  `/reload` keeps bot, frozen land and canaries, and is enough after a change of an existing probe file. After a restart
  the bot comes back at the world's spawn. The bot variant's port is 19355 on both ends.
Reading land asleep through the shipped capture core, 2026-12-22 (the headless stand: BDS 1.26.66.1 in Docker on a busy
Mac, a protocol bot as the one player, at rest, view radius 12 unless said, tick distance 4, peaceful, `randomTickSpeed`
0, mob spawning off, pictures of 160 × 120; no game client; "asleep" as above; A = today's frame (to 96 blocks), B = the
same shutter snapshot read asleep to 108, C = the same land in its first ticking tick, to 108; an independent skeptic
re-ran the frames in a new world with a runner and a comparison of its own and summed the first run's evidence again —
where the re-run is narrower, its wording stands here; records on the local branch `spikes/research-far`, never pushed:
`spikes/far-chunks/FINDINGS-read-asleep-capture.md`):
- F184 (the shipped capture core over asleep land; COMPLETES F179, F180) An adapter round the shipped `dimensionAdapter`
  is enough, no core or engine file changed: `isChunkLoaded` (ticks or is in memory: a ray down; it opens the core's
  light reads too), `getBlockFromRay` (a stand-in block over the section copy), `mapColor`, `tintAt`. 82 pairs, B
  against C, raw words: 1,536,862 equal, 36,097 differ by the borrowed tint, 1,439 by its knock-on in the adaptive
  copying, 2 by light beside a tint, 0 otherwise; every pixel traced: tint only. The re-run (19 poses of its own, a new
  world; three met only a strip of stone): the chain of hits equal in every pixel, 1,508 of 364,800 traced words differ,
  0 once the true tints are fed in; a scene without tinted blocks equal exactly. Controls: 16-cubes without spare cells
  21–25 wrong pixels in a built scene, single cells 168–241. Night (13000, 18000; clear): no light difference. The
  Darkroom Table and the Photo Frame (five pictures) read right. Nothing woke: 0 far chunks ticked in 11,292 watched
  ticks, no chunk added, no copy left; the re-run's untouched animals (4 at each of three sites) lived through every B
  frame and went at the first real wake. Limits: 14 pairs shot with a wet eye by mistake, 6 poses met no asleep land and
  3 only 5–11 pixels; the built scene had ticked before; two rain views; 'air' at a hit and a refused copy never
  happened (untested); land that changes after waking, a moving player, the real queue and shutter, other versions,
  Nether, End, a game client, a hosted world, a device: not run (COMPLETED by F190, F195).
- F185 (the tint of asleep land, borrowed; COMPLETES F181; F184's frames) `tintedColor` = the block's base colour × the
  place's tint (leaves 0.541, vines 0.667, water (0.443, 0.518, 1), grass white): remember the ratio. 'The last tint
  read, else plains' fails without a border too, since the core draws top down and asks for far land first: 25 % of the
  borrowed tints were the plains default in 50 natural noon frames, a grey band on a sea (1,887 wrong words). Five rays
  down per ticking chunk BEFORE the first ray and the nearest reading per cell (10–28 ms): 16,009 wrong words against
  25,568 over those 50 frames (four of them wet-eyed), fewer in 36, more in 2; worse in the built scene (953 against 557
  at 2×); recomputed, not run again. Neither cures a border: savanna to forest 1,612 / 1,724 wrong words (last /
  nearest), forest to savanna 1,225 / 875, swamp to forest 1,182 / 1,257 and 735 / 356, forest to swamp 694 / 464; mean
  RGB distance 13–21 of 441 — shapes stay, hues shift. **A wrong tint also moves the development's guessed ground**
  (F125: the far top faces choose it): 1,117 pixels whose words are equal differ in 18 of the 82 developed pairs, up to
  530 in one and up to 100 of 441, seen as a strip of ground where the woken picture has sky; no cure yet. Birch and
  spruce tints were the same everywhere read; keep full precision (three digits changed 4 pixels).
- F186 (reach without any ticking area; COMPLETES F176) Level views, the bot at rest in the middle of its chunk, 24
  pictures each at view radius 7, 8 and 10: every ray to 108 blocks (today's mean 71). In a chunk's corner at 7 (48
  pictures): mean 107.9–108, shortest 101.7, 97.4–100 % whole. No chunk added. 22 of the 120 met no asleep hit. Not run:
  corners at 8 and 10, radius 9 and 11, a moving player, a game client (COMPLETED by F191, F196).
- F187 (the cost of F184, this Mac, medians of 7 rounds, 20 ms a tick, no queue; COMPLETES F182; not repeated by the
  re-run) Built scene at 2× / down onto land / level over a sea: A 121 / 951 / 235 ms in 6 / 48 / 12 ticks, B 727 /
  1,277 / 754 in 36 / 64 / 37, C 689 / 1,210 / 650 (B's and C's ranges overlap). Inside B: copies 5–9 ms, block reads
  14–32, the chunk test 6 (196–225 columns). A 3 × 3 × 3 copy per ray is slower: 913 / 1,357 / 841. Sections a picture:
  median 23 in natural noon frames, at most 56. Longest tick 60 ms in the paired frames, 86 once in the timing rounds
  (C: 80). 300 frames in a row: each equal to the first, time flat, no copy left (at most 34 alive); process memory
  1,110 → 1,124 MB, nearly all in the first hundred (not in the evidence files). Boxes clamped at y 319, −63 and −64
  read right. A tablet: unknown.
- F188 (kit) `getWorldStructureIds()` also lists the game's own village and trial-chamber pieces and grows as land
  generates (194 → 555): count one's own prefix. Refuse a wet eye before a comparison (14 frames were shot under water).
  The bot falls or lands in water after a teleport: a pad first. The ops' `/locate biome` needs the `minecraft:` prefix.
  A `/reload` forgets kept poses; 9–10 poses kept with their pixel recorders brought four high-memory warnings of the
  script watchdog. `FAR_BLOCKS=1` builds the add-on's own blocks into the far probe's pack.
Reading land asleep with the real game, 2026-12-22 (retail Android 1.26.71.1 in the emulator, touch, software rendering,
render distance 7, one session each; never the iPad or the PS5; A, B, C as in the group above, S = B with the near tints
read before the first ray; the sessions were not repeated, a verifier read each one's records again. F189–F193, the game
as a GUEST: the one player, Creative, on BDS 1.26.71.1, server view-distance 32, tick distance 4, default terrain, seed
20261219, peaceful, noon, clear, `randomTickSpeed` 0 unless said, the player moved and turned by teleports only; every
count recomputed from the evidence files, the 12 frame pairs once more from their raw words. F194–F197, the game as the
HOST of its own new world with the research probe FilmProbe R2 0.1.2: Creative, Peaceful, seed 20261219, cheats off, the
five experiment switches seen off, simulation distance 4, one player hovering at y 115 by day, two places 19 chunks
apart: chunk (−2, 2), then after a joystick flight (−2, −17); its render distance 7 is INFERRED from the grid, the
setting was not opened; all 56 result pages read again from their captures, no number differs — the pages hold counts,
no raw words. Records on local branches, never pushed: `spikes/research-far` —
`spikes/far-chunks/client/FINDINGS-read-asleep-client.md` — and `spikes/real-photo-r2` —
`spikes/real-photo-research/host-world/FINDINGS-read-asleep-host.md`):
- F189 (asleep land read with a game client as the player; COMPLETES F179, F180) Twelve boxes of 32 × 64 × 32 cells (y
  40–103), six directions at two places (sea, beach, plains; ice, sea, snow at an odd chunk x with `randomTickSpeed` 1),
  predicted asleep, then woken: 786,432 of 786,432 cells (type, states, waterlogging) in each of the first 12 ticking
  ticks, 12,288 of 12,288 rays down (cell, face, type). Asleep: `getBlock` undefined at both checked corners of all 192
  tiles; `isValid` false and `typeId` throwing for every ray. Nothing woke: 0 ticks in the boxes until their wake, 0
  changes in the 37 × 37 chunk grid, 0 far chunks ticking in 869 watched ticks of the frames; a cow, a sheep, a pig and
  a chicken (script-spawned, untouched, 92 blocks off, their pen in one view's hits) alive after four sleeping frames,
  all gone in the first tick of the wake. Control: 4 of 5 blocks set after a copy were reported (the fifth, a torch set
  in the air, most likely fell off). Limits: the first six boxes were watched from before the join, the other six for
  only 290–550 ticks; how much of a box is air was not recorded; one session, one emulated device, no second player, no
  hosted world (COMPLETED by F194), no iPad or PS5.
- F190 (the shipped capture core with a game client's own eye and rotation; COMPLETES F184, F185) 12 pairs of 160 × 120,
  B against C: 225,723 words equal, 4,448 differ by the borrowed tint, 229 by its knock-on in the adaptive copying (5 of
  these in light or depth too), 0 by light alone, 0 otherwise; every pixel traced: 5,680 tint, 0 light, 0 other; no
  throw, no 'air', no refused copy. Eight views from a pad carry it: the four from a tree crown met 201 asleep pixels
  together. S: 1,643 differing words against 4,677, fewer in all nine views that differ. **The guessed ground (F125)
  moved most here:** 2,162 pixels whose words are equal develop differently in 6 of the 12 pictures, 1,878 of them in
  one savanna view (a tenth of the picture, up to 80 of 441); with S 222 in 3 pictures, none in that one: S helps, it is
  no cure. To the eye the shapes match; the far sea is patchy grey-green, the far savanna too green. Limits: the four
  savanna views look at or near land that had ticked less than a minute before; at each place only the first C is the
  land's first ticking tick, later ones overlap land woken a few ticks earlier; no night, rain, zoom, wet eye, Nether or
  End, own blocks, real shutter, queue or viewfinder; not held beside the client's screen.
- F191 (a game client's chunks and reach at render distance 7; COMPLETES F158, F176, F186) In memory only, by the parity
  of the player's chunk (x, z): even/even 150 (four places), odd/even 168 (three), even/odd 164 (one), odd/odd 170 (two)
  — inside the bot's 150–170; 57 tick; even/even equals F158's set chunk for chunk. Reach with no ticking area: 108
  blocks for every ray in the 12 frames and in 8 level views 10 s after a 200-block teleport (today's mean 67–76); in
  chunk corners (6 places × 6 yaws) mean 107.9–108, shortest 102.0, 95.9–100 % whole; moving 0.8 blocks a tick 39 of 40
  samples all at 108, one at mean 107.9, shortest 102.8. For the reach outside the 12 frames the script raised the eye
  by 15 or 30 blocks. The ring was whole 20 ticks after a 200-block teleport (sampled every 5) and 50 after 800 blocks
  (every 10); a trail of chunks stays behind (234–283 in memory). Not read: 8–11, this reader at 12, a real flight.
- F192 (the cost of F190, this Mac, one savanna view, medians of 7 rounds, 20 ms a tick, no queue; COMPLETES F187) A 344
  ms in 18 ticks, B 422 (403–482) in 21, B with a 3 × 3 × 3 copy per ray 446 in 23, C 444 in 23; longest tick 64 ms (A
  60, C 57). Inside B: 34 section copies 11 ms, block reads 10, the chunk test 3. Ten B frames shot in flight (20
  degrees down): 604–1,027 ms in 30–52 ticks, 0 throws, not compared with woken land; the longest server tick of that
  run 162 ms, the probe's own reach walks included. A tablet: unknown.
- F193 (kit) The far probe's ops `rg.*` (`probe/far_client_ra.js`) and `"own": true` in a pose take a game client's own
  rotation; with no bot there `rc.*` and `rs.guard` take the only player. The check for a world the game hosts:
  FilmProbe R2 0.1.2 (`host-world/PLAN-ra-host.md`; RA grid, read, frames, canary), dry-run on the headless stand
  (1.26.66.1 with the bot: 126,973 of 126,976 and 95,232 of 95,232 cells, the 3 differences water; three spoiled
  readings reported as bad). It is the one import the owner allowed on 2026-12-22; used that day for F194-F197.
- F194 (asleep land read in a world the game HOSTS; COMPLETES F160, F179, F180, F189) At rest at the spawn 57 ticking /
  150 in memory / 882 not loaded within 16 chunks: F158's and F160's host grid at 7 in the sums, the axis walks and
  every ring to 12, rings 13–16 empty. In every asleep column of five grids (150, 150, 305, 301, 365) the hit gave its
  place, `isValid` false, `typeId` refused, `getBlock` nothing. Twelve boxes of 16 × 62 × 16 not seen ticking since the
  probe first ran, predicted asleep, then woken: 190,461 of 190,464 cells (type, states, waterlogging; 175,145 not air)
  right in the first ticking tick, 3,072 of 3,072 rays down; the 3 others read water and were bubble columns once awake.
  Nothing woke: 0 in 86 watched ticks, grid equal before and after. Canaries: 8 script-spawned untouched animals at each
  place, frozen by a 90-block teleport, 8 of 8 alive after 2,560 / 1,280 asleep rays with copies over 20 ticks, 0 of 8
  after the wake. Limits: one emulated device, one world, one player; no iPad or PS5; other render or simulation
  distances, Nether, End not run; spoiled readings (reported bad) ran on the headless stand only.
- F195 (the shipped capture core in a hosted world; COMPLETES F184, F185, F190) 8 pairs of 160 × 120, four axis views at
  each place, 10 degrees down, eye y 117, clear day, B against C: 147,371 words equal, 5,685 differ by the borrowed
  tint, 544 by its knock-on in the adaptive copying, 0 by light, 0 otherwise; every pixel traced: 7,202 tint, 0 other;
  no throw. Only 19,480 of the 153,600 pixels end on asleep land. 0 far chunks ticking in 514 watched ticks. S: 2,614
  differing words by tint against 5,685 (54 % fewer), fewer in six views, 538 against 532 in one, none either way in
  one. **Not measured: the guessed ground (F125, F190)** — the pages compare words, not developed pictures. Limits: one
  view looks only at land that had ticked during the flight, the other seven have 1–6 such columns of their 27–32 far
  ones; later C frames overlap land woken a few ticks earlier; no view from the ground, no night, rain, zoom, wet eye,
  motion, own blocks, real shutter, queue or viewfinder; no picture kept, none looked at.
- F196 (reach in a hosted world at render distance 7; COMPLETES F191) 108 blocks for every ray in the 8 views, no
  ticking area; today's mean 69–76. Not run: chunk corners, motion.
- F197 (the cost of F195, script time in the emulated game, one run a view, today's frame always first, 20 ms a tick;
  COMPLETES F192) A 118–187 ms (middle 160), B 262–324 (290), C 215–331 (276, in one tick); B is 95–166 ms over A in the
  same view. B's longest tick 20–23 ms, 20–29 section copies. Six boxes of F194 asleep: 439 and 408 ms. The number of
  ticks was not printed. A tablet: unknown.
The test kit, 2026-12-25 (BDS 1.26.66.1 and 1.26.70.3 logs of run-upgrade.sh):
- F198 BDS writes an error line as '[<date> <time> ERROR] [<area>] …': the bracket does not open right before ERROR, so
  run.sh's old search for '[ERROR]' never met one (its LOAD_ERRORS now does; tests/unit/e2e_scripts.test.mjs holds real
  lines). With `transport=raknet` (the bots) every start writes a six-line ERROR banner of its own, 'TRANSPORT TYPE ERROR',
  which is not the add-on's and is left out.

The real game, 2026-12-25 (0.3.0 on the emulator's client, Android 1.26.71.1, English, software GPU: as a guest of a BDS scene at 22
poses, and the very file imported into a new local world; re-checked by a skeptic. No device seen):
- F199 (what holds) The five added font pages and the 240-pixel control draw every pixel (0 wrong); 27 snapshots, 24 negatives and
  4 Photo Frame views equal node's development of the server's film text. A film of 12 developed in 605 ticks at 20 TPS, longest
  gap 55 ms. A colour snapshot opens in 1.7–1.96 s, a negative in 2.35–2.39 s, a B/W one in 1.05 s. In the imported world one
  development took 1.83–3.21 s, and a hung snapshot, leaving and reopening kept every picture. Not seen: Russian texts, sounds, 1.5× zoom.
- F200 (what does not) By average colour near the game (mean ΔE76 1.4–4.7), by eye not: sugar cane jumps sideways at its joints and
  ends uneven (compose.js seeds each block of a column by itself); close or low water loses its bed's steps and texture; near tree
  crowns are solid where the game's are full of holes; at sunset a far mountain is cut off by the 108-block reach (ΔE76 61). Also
  spruce logs too light and red, birch marks, stone, sandstone, wool and mossy cobblestone patterns, roofs and walls plain from 15–25
  blocks on, our own two blocks flat. Good: water from above, leaf colours, bricks, stone bricks, planks, cobblestone.

The real game again, 2026-12-25 (0.3.1, the same client and the same 22 poses; the very file imported into a new local world; re-checked by a
skeptic. No device seen):
- F201 (which far land the client draws, render distance 7) By chunks, not by blocks: over 3,328 cells of seven clear views whose distance the
  server told, land in a chunk with dx² + dz² < 49 from the eye's own is on the game's screen in 954 cells of 1,002, farther land in 356 of 2,326. No
  rule tried (circles of chunks, of blocks, of chunk centres) parts them wholly: land 117–118 blocks away was drawn in two views and not in others,
  and one pose shot four times showed it once. 144 blocks along the ray (0.3.1) set 2,018 cells of false hill into the sky.
  (The rule came later, F207: by 16-block cubes and the player's place; those views were taken while the land was still coming.)
- F202 (what holds) 24 snapshots developed at the table equal node's development, no pixel of 691,200 each wrong; one of 17,794 signs opens and
  went twice through a Photo Frame unchanged; first opening 1.2–1.8 s; a development 1.34–1.81 s; the world left and opened again kept every
  picture; 20 TPS, no script error; 22 shots 8.2 s of script time in all (0.3.0: 8.0).
- F203 (what does not, by eye) Far trees are dark lumps that run together, spruce is too dark; a pond's floor and its light walls are plain; a far
  brick roof and the lawn are blurred; at sunset the glow has bands. Nearer the game than 0.3.0: cane, the crowns' holes, logs, wool, the lake's bed.
- F204 (0.3.2 in the real game, 2026-12-25: Android 26.71.1, the same 22 poses, re-checked by a skeptic; loaded Mac) False hills in clear skies are gone:
  2,223 cells -> 98. NEW FAULT, seen in rain: the far mountain is three peaks, the game's is one flat top. 275-294 of its cells are missing in three game
  views; 283 of 294 lie in chunks with dx2 + dz2 = 50 or 52, just past LAND_CHUNKS' 49. Its cause is NOT the rain (F207, 2026-12-29): from that place the game
  draws those chunks in any weather and however the player came, by 16-block cubes up to y 111, and 0.3.2's circle of chunks leaves them out; against a clear
  view of the same pose the photo lacks about 300 cells as well. So the idea of a wider circle in rain only is withdrawn (0.3.3: `landDrawn` by cubes). Beside
  trees and a wall a thin strip of real pale mountain is missing (trees-2x, walls-side, trees-near): the same cause, the columns there lie 6 and 7 chunks
  away.
- F205 (what holds) Five snapshots on the screen equal node's, 0 of 691,200 pixels wrong; one went through a Photo Frame unchanged; in a world the game hosts
  everything was the same after leaving and reopening; a development 1.60, 2.01, 2.73 s; two first openings took 3.3 and 5.0 s (the emulator stalled; time again). Beside
  Secret Doors' pack a colour snapshot is whole in both pack orders (their report).
- F206 (by eye) Hold: cane, water from above, block patterns, hills by day, night. Borderline: low and near water (flat bed), near trees (birch at 2x softer than
  0.3.1's), sunset. Not yet: far trees (crowns run together, a spruce is a thin spike), rain. In four game views the GAME's own mountain had see-through holes (cause
  unknown): compare with the 0.3.1 walk's views there.
- F207 (which far land the client draws. Seen on purpose in the real game on 2026-12-29: Android 26.71.1 on the emulator as a guest of BDS 1.26.71.1, render
  distance 7, 98 views at the rain pose, around it and at farm-day's place, counted by two separate scripts and scored again by three more with the same
  numbers; loaded Mac. The path theory fitted on 2026-12-28 is WITHDRAWN) What far land the client draws depends on where the player stands, not on how he
  came or on the weather: a fresh arrival from 670 blocks away and an arrival from the pose beside it end in the same picture, in rain and in clear weather,
  and stepping away and back restores it within 6 s. After a far teleport the land comes late (nothing far for 5 to 20 s, the low and near parts first,
  everything after 10 to 40 s; in between the game itself shows the photo's three peaks for one view), so walk views taken 10 to 20 s after arriving disagreed
  and F201 found no rule: a walk must wait about 60 s at every far view. THE CUBES: the client draws far land by 16-block cubes (a chunk column cut into
  layers 16 high). In every settled view a cube was drawn when its centre lay within 125.52 blocks of the eye in 3D and never from 125.90 on. By one count
  none of 1,345 cube readings is on the wrong side (52 settled views at the rain pose and 2 to 14 blocks back from it; with the three views of the steps
  toward the mountain its file has 1,418 in 55 and one cube wrong, the one at the outer edge told below); by the other none of 885 (56 settled views away from
  farm-day's place, cubes of 8 or more read points in columns up to 6 chunks out), and across the ground 268 of those lie between the nearest cube gone and
  the farthest drawn. 112 + 8 * sqrt(3) = 125.86 would fit and is LAND_CUBES. For an eye at y 65.5 that is 119.8 blocks across the ground for y 96-111, 123.8
  for y 80-95 and 113.5 for y 112-127, so the game's mountain behind the rain pose is one broad block cut flat at y 112 whose real top appears from 2 to 4
  blocks nearer. The free camera stood at the eye; counted from the feet the same views give 125.99 to 126.37. In the 0.3.1 walk's eight far views 32 of 4,619
  cells show land beyond that limit. THE OUTER EDGE is a second limit and NOT understood. At farm-day's place chunk columns 7 away in x or z were not drawn
  inside the cube limit, and neither were two chunks 6 west, (-49,32) and (-49,31), 96.5 blocks away in x (165 of 165 readings sky in the first, where that
  place's own film holds 75 pixels of land met within the reach); the chunk beside them in that column, (-49,33), is drawn (42 pixels of the film, all on the
  game's screen in both earlier walks' views). Yet the column 6 chunks west of the rain pose was drawn, and it stayed drawn 7 chunks and 104 to 106 blocks
  away after steps back across a chunk border; and in both earlier walks a column 7 chunks and 111.5 blocks north of the trees poses was on the screen some 20
  s after a move of 18 to 20 blocks from a place 6 chunks from it. The one cube read 7 chunks north of the rain pose's chunk (125.2 blocks away, 106 in z, 15
  s after the last of three short steps toward it) was not drawn: 0 of 19 cells land on one count, 5 of 22 on the other. No square or circle about the player
  gives all of it, and neither do the server's own sets by the parity of the player's chunk (F176; the saved sets at view 7): of 28 readings of a column drawn
  or not drawn inside the cube limit (the settled views, the steps, the two earlier walks) the 112-block square has 3 wrong, squares of 104, 108, 116 and 120
  blocks 4, 4, 7 and 8, the 6-chunk square 4, the 4 x 4 grid 4, 0.3.2's circle 13, the server's set as it is 9 and worn down by one chunk 11. Every view
  looked west or north. HOW THIN THE SQUARE'S HOLD IS: of the readings the square sets right where the cube limit alone is wrong (290 on the first count's
  reading, 437 on the second's; it sets 9 and 6 wrong) 252 and 398 lie in three chunks 7 away at farm-day's place, whose centres stand 112.5 blocks west and
  113.5 north of the eye: half a block and one and a half outside the square. The rest is one cube 7 chunks west of the rain pose (114.5 blocks away in x,
  125.6 in 3D: a quarter of a block inside the cube limit). A square of any size from 106 to 112.4 blocks scores within 20 cells of this one (375 to 395 / 158
  to 171); from 112.5 on the gain is gone (626 / 548), and under 105.8 the column that stayed after the border is lost (104 blocks: 522 / 342). 112 is the
  render distance, and it lies in the one block of sizes (111.5 to 112.4) that both keep the earlier walks' column at 111.5 and leave out farm-day's at 112.5.
  BY THE PLAYER OR BY HIS CHUNK: every chunk read 7 chunks from the player's own with its centre inside the square was NOT drawn, unless he had just walked
  away from it across a chunk border. Not drawn, the player's chunk unchanged: the cube north of the rain pose's chunk above (106.4 blocks away in z), and 6
  points of a column 110.2 away in x (1 land, 5 sky). Drawn, after a border: the column 104.3 and 105.7 blocks away in x after the steps back, the earlier
  walks' column 111.5 away in z after a move. And the two earlier walks' own views say the same of land their films met WITHIN the reach, whose cells are
  known exactly (11 daytime poses with sky to compare, 147 chunk readings a walk, of chunks 4 and more out with 8 or more cells, the two walks alike in every
  one; views 10 to 20 s after arriving, so land that shows was drawn and land that does not may be late): land shows 6 chunks out in 24 readings at 10 poses
  (at lake-air 6 south and 6 east, 831 of 831 cells, after an arrival from 848 blocks away) and 7 chunks out in none of 6, though all lie inside the square
  (lake-air, 7 south, centres 111.5 blocks away: 52 of 251 cells show, where land 104 to 108 blocks away in chunks 6 out shows in every cell; savanna-forest,
  7 north, 108.5 away: 26 of 95; two more chunks 7 out, at village, hold 4 and 2 cells, 4 of the 6 showing: too few to read). So 'six chunks about the
  player's CHUNK, and a chunk stays drawn when he walks on into the next' gives more of what was seen than the square about the player himself. It needs a
  memory, and a photo does not know where its player came from: without the memory six chunks about the chunk leaves out the land behind a player who stepped
  back (522 / 342, below), and the square, which keeps that for 8 blocks past the border, adds a far column before a player who stands in the near half of his
  chunk. Neither gives the chunks 5 and 6 out that are not drawn: farm-day's two western ones, and four to the north-east of savanna-forest in the walks'
  views (64 of 296 cells show). THE GRID of 4 x 4 chunks (the player's cell, floor(chunk / 4) in x and in z, and one cell on every side) fits this
  experiment's two places if chunks are kept along the path (0 wrong of 1,126 cube readings inside the cube limit on the second count, 1 of 689 on the first;
  no other grid of 1 to 8 chunks comes nearer than 10 / 1), and is not the rule: in the earlier walks' views land 5 and 6 chunks out shows outside its window
  in 26 chunk readings (2,123 cells) at 6 poses, at lake-air, village and water-above after arrivals from more than 600 blocks away. WHAT WOULD PART THEM,
  none of it run: a fresh arrival 2 blocks west of farm-day's pose, in the west half of its chunk (the column 7 chunks west then stands 110.5 blocks away:
  drawn if the edge goes by the player himself); a fresh arrival 8 to 10 blocks back from the rain pose (the column 7 chunks west, 104 to 106 blocks away:
  drawn there after a walk, and after a far teleport only if the edge goes by the player himself); a minute's wait at lake-air (are the chunks 7 south only
  late); a look east and a look south. THE SCORES, cell by cell over 19 settled views, on the first count's reading (18,914 readings) and on the second's
  (19,730): 0.3.2's circle (dx2 + dz2 < 49) is wrong in 4,703 / 4,858; the cube limit alone in 676 / 602; with a square of 6 chunks about the player's chunk
  522 / 342; with a square of 112 blocks about the player himself (chunk centre to eye, in x and in z) 395 / 171: LAND_SQUARE, provisional; with a grid of 4 x
  4 chunks (the player's cell and one on every side) 608 / 472: that one is right at farm-day's place (7 / 10 wrong against the square's 21 / 24) and leaves
  out 246 / 330 readings of land 14 blocks back from the rain pose, in rows drawn there two minutes after the player arrived (the square 7 / 8). Against the
  0.3.1 walk's own cells (F201's, 4,619 with a verdict): the circle 957, cubes and the 112-block square 533; in its seven clear views 437 and 114. THE RAIN
  POSE: 0.3.1's film (land out to 144 blocks; the probe's distances give each cell its place, and 0.3.2's own film is met in all but 8 cells that way)
  developed with its far land masked by each rule, against the game's settled views there. With 0.3.2's own film 299 to 308 of some 1,200 read cells differ in
  rain (three peaks for the game's block), with the new rule 6 to 11; against a clear view 304 and 8 on the second count's reading (the first count's takes
  some 60 low cells of nearer land for sky there: 362 and 73). WHAT ALL 98 VIEWS SHARE: the eye at y 65.5 looking level (pitch 1), far land read in four
  layers only (y 64 to 127: 6 to 55 blocks above the eye), every view to the west or north, one neighbourhood of one world, a guest of a server with
  view-distance 32 and tick-distance 4; the render distance was not read in this run (7 is F201's). So land below the eye and higher above it follows
  LAND_CUBES by the sum's symmetry, not by sight. Not seen: other render distances (the rule is render distance 7's), a real device, a walking player, the
  east and south edges past the reach (within it: the walks' views above), places of other chunk parity, waits longer than 15 s after a short step.
- F208 (0.3.3 in the real game, 2026-12-29: Android 26.71.1 on the emulator as a guest of BDS 1.26.71.1, render distance 7; the 22 poses and a new one in
  rain, trees-rain; ONE shot a pose, each game view 60.5 to 61.5 s after arriving (F207: the game's far land comes late), so these views are settled where
  the earlier walks' were not; a judge who saw only the files counted again. The films were shot by the tree before the near-water change, which moves no
  film; the pictures are the final drawing's.) FAR LAND HOLDS: at farm-rain the mountain behind the farm is one broad block as the game's (cells of 120x90
  that are land in the game's view and sky in the photo: 278 with 0.3.2's film, 5 with 0.3.3's; the judge's looser count 385 and 12), the strip beside trees
  and a wall is there (trees-2x 150 -> 0, trees-near 34 -> 0, walls-side 29 -> 0; the judge 119 -> 4 and 36 -> 2), farm-sunset's false land is gone (19 -> 0),
  trees-rain has its mountain (352 land cells, none missing, none extra). No pale hill stands in a clear sky where the game shows plain sky, but for one
  place: at lake-air a pale slope stands right of the mountain (about 125 cells by the judge's count, 110 of them in 0.3.2 too: 112 are surfaces met WITHIN
  the reach in chunks the game does not draw, 13 are far land; the shoot's strict count named 6). THE OUTER EDGE AGAIN, three fresh arrivals by clear noon,
  61 s each, one quick script, not re-checked: 9 blocks back from the rain pose the column 7 chunks west is NOT drawn (92 of 92 clear readings sky in y
  80-111, though inside the cube limit and 105 blocks out in x: inside the square); 2 blocks west of farm-day's pose the upper layer of the chunks 7 west is
  sky in 70 of 77 readings, 110.5 blocks out. So after a fresh arrival the game draws six chunks about the player's CHUNK, as F207's second reading has it,
  and the square about the player sets a thin column too many. The square stays in 0.3.3 (the lead's choice, reversible): a player who walked keeps the
  chunks behind him, the settled views of F207's walks score better with it (395 / 171 cells wrong against 522 / 342), and photographs are taken by players
  who walked there, not by arrivals. Next, not built: the edge by the chunk with a memory of the walk, and the same drawn-or-not test for surfaces met within
  the reach (lake-air's slope; savanna-forest's pale crowns in the sky, 117 cells, as in 0.3.2).
- F209 (what holds) Four snapshots developed at the real table (water-low, far-hills, trees-far, farm-rain) equal node's pictures, 0 of 691,200 screen
  pixels wrong each (the judge matched the saved screens again); one hung in a Photo Frame, opened there and taken down unchanged. First openings 1.2 to
  1.75 s (seven later ones 3.2 to 4.3 s with the Mac at a load of 40: read as the emulator, not proven); twelve developments 25.6 and 22.9 s; 20 TPS in
  every span read, longest tick 61 ms; no script error in the server's log. The 22 shots took 9.50 s of script time (0.3.2: 9.43), the longest 677 ms.
  Android had ended the game in the background before the walk; it was opened from the launcher, nothing was force-stopped. THE FINAL NEAR WATER (the
  walk's snapshots were drawn by the tree before it) was seen in a second session that day: water-low and cane-pond shot again with the final scripts and
  developed at the real table equal node's pictures, 0 of 691,200 screen pixels wrong each; the bed's grain is on the screen. THE FILE ITSELF (sha1
  4452eeba…, checked on the device) was imported once, and in a new world the game hosts ("FC 0.3.3 check", creative): 'Version: 0.3.3'; a far photo by
  clear day counts as far (108 blocks this way, shot 273 ms), its hill's outline as in the viewfinder, no pale hill in the sky; a colour development 1.41
  and 2.04 s from the form to the snapshot (514 and 651 ms of script time, the game at 16 to 19 frames a second meanwhile); the snapshot the same in the
  hand, in a Photo Frame and taken down (screen against screen: no probe there); the world left and opened again with everything there; failures 0.
- F210 (by eye; the judge's words in short; the pairs are in the ignored dist/examples-20261229-033/) Better than 0.3.2, no pose worse: the mountain in
  rain and at sunset; near leaves (birch and oak have a crisp light and dark pattern again). As 0.3.2: cane (yes), block patterns (yes), hills by day,
  night, far trees (borderline: shapes and colours right, the far spruce has its tiers, but crowns are solid and far birch trunks plain grey). Water:
  borderline, the point most likely to be raised again: from above yes; low along a river the upright bars are softer and there is some grain, still much
  flatter than the game; a pond's sand floor is one flat blue. No: a brick roof seen at an angle is a maze of dashes, or slanted stripes farther off (as
  0.3.2). Decided, not a fault: a savanna's planted oaks are green where the game's are olive (the owner, 2026-12-25).

## Testing
- The new drawing (0.3, 2026-12-24): `node --test tests/unit/photo_*.test.mjs` and, after a change of the palette or the
  skies, `node tools/build-photo-palette.mjs --check`; on a server
  `E2E_SLOT=<n> E2E_FILTER="photo:" tests/e2e/run-locked.sh`. A change that moves the fixture's pictures: `recordFixture`
  (tests/unit/photo_golden.mjs) from its own films, after a count of what moved and why, then e2e_photo_texts.js again. The
  copied modules drew the prototype's 22 views without one differing pixel (step 0). The five areas joined: `npm test`
  1652: 1645 pass, 7 skip; `E2E_FILTER="capture:,darkroom:,flow:,upgrade:,photo:,viewer:,book:"` with the persistence phases
  1074/1074 (22 minutes) and `--bots` 55/55 on 1.26.66.1. After the review of the joined tree, its fixes and its re-check:
  `npm test` 1664 (1662 pass, 2 skip); the full suite 1682/1682 on each of 1.26.66.1, 1.26.70.3 and 1.26.30.5 (24–33 minutes,
  all three at once), `--nocheats` 1508/1508 and `--bots` 55/55 on 1.26.66.1. Not run: the emulator's game, any device.
  Three tests failed by their own timing on a loaded Mac and were rewritten; what they teach: wait for a share of a job's
  pixels, not for ticks; the forms helper (e2e_harness.js drive) does not count the time a picture for a page is being made
  (a negative at captureLoad light took longer than the 2 s the test gave it on 1.26.30.5); a bot must have seen a block's update_block before it taps the
  block (bots_photo.mjs): a tap that names a guessed network id is dropped by the server without a word.
  The look of 0.3.1 (2026-12-25, its fourth round joined): `npm test` 1792 (1790 pass, 2 skip), `E2E_FILTER="photo:"` 96/96 and
  `"flow:"` 264/264 on 1.26.66.1; the goldens recorded again (no film text moved). The merged tree (1984f56): the full suite 1688/1688 on each of 1.26.66.1,
  1.26.70.3 and 1.26.30.5, `--nocheats` 1514/1514 and `--bots` 55/55 on 1.26.66.1; the upgrade from 0.2.1 and back 155/155 with the
  bot on 1.26.66.1, 121/121 on 1.26.70.3; endurance (504 photos on 1.26.66.1) 101/101; the real game: F201–F203.
  The look of 0.3.2 (2026-12-25, three parts joined, then a second round for water, far trees and the roof in rain): `npm test` 1812 (1810 pass, 2 skip); the goldens recorded again (no film text moved). The merged tree
  (173d660, `src/` as in FilmCamera-v0.3.2.mcaddon, 893,084 B, sha1 d591defce4bda79112d9537c075371ace07350d4): the full suite 1690/1690 on each of 1.26.66.1, 1.26.70.3 and
  1.26.30.5, `--nocheats` 1516/1516 and `--bots` 55/55 on 1.26.66.1; the upgrade from 0.2.1 and back 155/155 with the bot on 1.26.66.1, 121/121 on 1.26.70.3; endurance
  101/101 on 1.26.66.1 and on 1.26.70.3 (504 photos each, the script's memory level); not seen in the real game yet.
  0.3.2's far land (F201's rule): `"capture: far land"` 92/92 on 1.26.66.1; the test now waits for a clear sky itself (a slot's world
  may still have rain from its last run, and in rain no far land is read).
  0.3.3's far land (F207's rule, 2026-12-29, on its own branch before the join): `npm test` 1815 (1809 pass, 6 skip in a worktree without the classic
  `.data-*` folders), no recorded picture moved; `"capture: far land"` 95/95 on 1.26.66.1. The rule is pinned by tests/unit/reach.test.mjs; photo_capture.test
  and far_reader.test hold "land exactly where the cell met is drawn" for every pixel of a wall scene, and photo_capture.test that the rule is asked from the
  eye itself (not from where a cast begins behind a leaf, not from the eye's cell: half a block decides there). 23 changes of the rule and of its one call
  were tried on the final tree, each found. The E2E has three towers past the reach for it: seven chunks ahead and land now, in the eighth chunk and sky, tall
  and cut off at a height; all are read standing while their land ticks, and where a pixel over one is sky the game's own ray along that pixel meets the tower.
  The 22 films of the 0.3.2 walk develop to the same pictures as before (the film's format did not change).
  The look of 0.3.3 (2026-12-29: near leaves, far crowns, far land and near water, each built in its own worktree, reviewed adversarially and fixed, then
  joined; of the 22 walk films' pixels every one that a single part moved is that part's, 6 that two parts moved are one part's, none else moved): `npm test`
  1831 (1825 pass, 6 skip in a worktree without the classic `.data-*` folders); the goldens recorded again twice (no film text moved). The joined tree (8736fe3,
  `src/` as in FilmCamera-v0.3.3.mcaddon, 911,632 B, sha1 4452eeba1024e2e60bfd425d2044058d42acef66): the full suite 1693/1693 on each of 1.26.66.1, 1.26.70.3
  and 1.26.30.5, `--nocheats` 1519/1519 and `--bots` 55/55 on 1.26.66.1; the upgrade from 0.2.1 and back 155/155 with the bot on 1.26.66.1, 121/121 on
  1.26.70.3; endurance 101/101 on 1.26.66.1 and on 1.26.70.3 (504 photos each); the real game: F208–F210. As snapshots the 22 films take 262,093 signs
  (0.3.2: 259,281), none made simpler, the longest water-low's 16,848. By the parts' own measurements (node --jitless, the least time of every step; not
  measured again on the joined tree) a development takes about 1.6 % longer than 0.3.2's (far crowns +1.4 %, near water +0.5 %, near leaves -0.3 %), a
  negative about 2.1 %, and no step is longer than it was but the rows of near water in a river (0.50 -> 0.52 ms).
- A world of 0.2.1 taken to 0.3, back and forward again (0.3, 2026-12-25): `E2E_SLOT=<n> UPGRADE_OUT=<dir>
  E2E_RUN_SH=tests/e2e/run-upgrade.sh tests/e2e/run-locked.sh [--bot]` (about 20 minutes; the bot on 1.26.66.1 only; it takes the
  genuine 0.2.1 from its tag). It found the lost snapshot (Architecture, "A Photo Frame's snapshot waits for a player"): 148
  passed, 2 failed before the fix, 155/155 with it on 1.26.66.1 with the bot; `E2E_FILTER="frames"` 622/622 on 1.26.70.3;
  `npm test` 1676 (1674 pass, 2 skip). 0.3 rewrites nothing in such a world, and every old picture equals 0.2.1's own.
- The tree with that fix (3118060, 958d608; 2026-12-25), before the emulator's game: the full suite 1686/1686 on each of
  1.26.66.1, 1.26.70.3 and 1.26.30.5, `--nocheats` 1512/1512 and `--bots` 55/55 on 1.26.66.1.
- Endurance (0.3, 2026-12-25): `E2E_SLOT=<n> tests/e2e/run-locked.sh --endurance` (504 photos, each developed, about 30 minutes;
  `E2E_ENDURANCE=1008` about an hour, `"504 nodevelop"`, `"504 noview"`; not loaded without the flag). On 0.3.0's src before the Photo
  Frame fix: 504/504 developed and 101/101 checks on 1.26.66.1 and 1.26.70.3 (two sessions each) and 1.26.71.1, 1008/1008 on
  1.26.66.1; no error, 20 TPS, the script keeps 0.03–0.06 MB more per 100 photos. BDS's own memory takes steps of 12 to 24 MB, in an
  idle server too: the report judges the smaller slope of the last 250 photos' two halves. The report's last rules (halves, TPS, queue,
  ticks) were tried on those runs' logs and made-up ones; on the merged tree only 84 photos ran (20/20, 1.26.66.1). `npm test` 1678 (1676
  pass, 2 skip).
- Far land (0.3, 2026-12-24): `node --test tests/unit/far_read.test.mjs tests/unit/far_reader.test.mjs
  tests/unit/dark_cells.test.mjs tests/unit/false_ground.test.mjs`; on a server
  `E2E_SLOT=<n> E2E_FILTER="capture: far land" tests/e2e/run-locked.sh` (two minutes; land asleep is made with the borders
  of ticking areas, F175: a simulated player loads no chunk). The branch after the review's fixes: `npm test` 1449 (2 skip
  without the classic `.data-*` folders); "capture:" with the persistence phases 379/379 on 1.26.66.1 and 1.26.70.3,
  "capture: far land" 88/88 on 1.26.30.5; before those fixes `"capture:,flow:,upgrade:"` 628/628 on 1.26.66.1. Not run
  yet: the emulator, any device. Read on these servers: a copy has no permutation (`undefined`) for a structure void and
  gives minecraft:air for air and for land that is not loaded; scripts never read flowing_water, water on its way is
  minecraft:water with a liquid_depth (1.26.66.1). A slot's first boot of a new world needs its old container removed
  (`docker rm filmcam-bds-s<N>`): run.sh finds "Server started" in the old log and stops the server before the world exists.
- `npm test` (unit: 1377 tests on the 0.2.1 build's tree, a9d82a8, 2026-12-18 — 1375 pass + 2 skip without the classic
  tests/e2e/.data-1.26.70.3, 1377/1377 with it; the same 1377 since the fix round's review and re-walk (F125–F128: the
  frame's ground, the sky past the land's edge, a set sun's glow, the leaf caches' test); 1368 with the ground beyond
  the capture's reach (F124), 2026-12-18; 1367 with
  the haze band's sky bodies (F123); 1366 with the
  leaves green under the haze of their depth; 1365 with
  TINT_TEXTURE per channel; 1364 with the frame's
  light (F122); 1361 with the review's warm-up test; 1360 with the azaleas' picks (F120); 1359
  at the merge: the polish's text rules, pack
  descriptions and bump tool, run-locked.sh's 7 (tests/unit/run_locked.test.mjs: a temp lock dir and a stub run.sh), the
  sky re-fit and the materials calibration with their review fixes; on their branches the polish 1330 (1337 with
  run-locked.sh), fix/v0.2-sky 1323 (1322 before its review fixes), fix/v0.2-materials 1345 (1336 before them); 1323 on
  the 0.2.0 tree with the green leaves; 1320 after the second fix round; 1271 after the first; 1209 at the integration;
  979 at the 0.1.2 beta; incl. content/recipes/rp_ui/icons: the generated files equal their
  generators, recipe collisions with vanilla 1.26.70.3 and the sister add-ons, pixel goldens of every texture —
  `GOLDEN=1 node --test tests/unit/icons.test.mjs` re-records them on purpose; `tests/unit/lang_args.mjs` checks the
  %s count of every {translate} the engine tests build against the lang files), `npm run typecheck` (tsc against the
  pinned typings; tsconfig.json includes `src/behavior_pack/scripts/**/*.js`), `tools/build-mcaddon.sh`. Golden
  development checksums:
  `GOLDEN=1 node --test tests/unit/develop.test.mjs` prints them (re-record only on purpose) — GOLDEN and GOLDEN_V020
  (DEVELOP_V020: 0.2.0's block colours under today's sky; re-record both when core/sky.js changes the skies — the merge
  of the sky re-fit and the materials calibration did, integrate/v0.2.1). `tests/unit/retail_calib.mjs`
  holds the retail colours of the materials calibration (blocks, leaves, plants, water) that develop.test.mjs and
  capture_rules.test.mjs recompute the constants from.
- `tests/e2e/run.sh` — full suite on BDS 1.26.66.1 (the iPad's build; + restart persistence);
  `BDS_VERSION=1.26.30.5 tests/e2e/run.sh` (the minimum game — full suite, it has world-level simulated players);
  `BDS_VERSION=1.26.70.3 tests/e2e/run.sh` (the newest, = the retail client); `--nocheats` (the tests tagged
  `{ nocheats: true }` on a cheats-off server); `--bots` (real clients, cheats off; bedrock-protocol 3.61.0 → BDS
  1.26.66.1 only). Checks per full run on 1.26.66.1 (about 18–20 minutes): 1316 at the integration (2026-12-17), 1460
  after the first fix round (the merged e941a91: 1460/1460 on 1.26.66.1 and 1.26.70.3, `--nocheats` 1296/1296), on the
  second round's branches 1500 (thermal), 1481 (picture) and 1467 (texts); the 0.2.0 build (2026-12-18, src 8e855d5):
  1546/1546 on 1.26.66.1, 1.26.70.3 and 1.26.30.5, `--nocheats` 1375/1375, `--bots` 45/45 (docs/v0.2.1-RN.md
  "Tests run"); the 0.2.1 polish branch (texts, pack descriptions; src a1ad604): 1546/1546 on 1.26.66.1 (slot 5, its
  forms-*.md carry the joined labels); fix/v0.2-sky (the sky re-fit, 2026-12-18): 1546/1546 on 1.26.66.1, and again
  after its review fixes (src b020153); the 0.2.1 materials branch (fix/v0.2-materials, 2026-12-18): 1577/1577 on
  1.26.66.1 and on 1.26.70.3 (one check fixed between: the stage scene's wool pixel now carries the materials rule's
  entry), again 1577/1577 on both after the review's fixes (src 5a703ac); the merged 0.2.1 tree (integrate/v0.2.1,
  2026-12-18): `E2E_FILTER="capture:,viewer:,darkroom:,upgrade:,flow:"` 792/792 on 1.26.66.1 (slot 3 through
  run-locked.sh, the persistence phases included; render_forms 127 pages per language, 0 missing keys; src = 19eef9b's);
  with the azaleas' picks (F120; src = 7ecc5d9's): the full suite 1577/1577 on 1.26.66.1 (slot 3 through run-locked.sh,
  20 minutes; render_forms 181 pages per language, 0 missing keys); after the fix round (F122–F124; src = ff7cf2d's, the
  same as 785460d's but for a table of the same distances): the full suite 1577/1577 on 1.26.66.1 (slot 3 through
  run-locked.sh, 20 minutes; render_forms 181 pages per language, 0 missing keys) and
  `E2E_FILTER="capture:,flow:,upgrade:"` 607/607 on 1.26.70.3 (src = 785460d's; the persistence phases included,
  render_forms 80 pages per language, 0 missing keys); the fix round's review (src = d556c6c's, its scratch clone): the
  full suite 1577/1577 on 1.26.70.3 (slot 7 through run-locked.sh; render_forms 181 pages per language, 0 missing
  keys); after the fix round's review and re-walk (F125–F128; src = 41a5498's — 1ff9378 changed only a comment of
  core/develop.js after it): the full suite 1577/1577 on 1.26.66.1 (slot 3 through run-locked.sh, about 20 minutes;
  render_forms 181 pages per language, 0 missing keys), and 1577/1577 with the frame's ground before the set-sun rule
  (src = ce7dd17's); **the 0.2.1 build's battery** (2026-12-18, src = a9d82a8's = the released file's, slots 1–5, each
  through run-locked.sh): the full suite 1577/1577 on 1.26.66.1, 1577/1577 on 1.26.70.3 and 1577/1577 on 1.26.30.5 (the
  minimum game), `--nocheats` 1406/1406 (1.26.66.1), `--bots` 45/45 (1.26.66.1, real clients, cheats off); render_forms
  180–181 pages per language in the full runs, 0 missing keys; typecheck and both generator checks clean
  (docs/v0.2.1-RN.md "The 0.2.1 build");
  v0.1 had ~800 (docs/v0.1.2-RN.md). Test names start with
  their area: `viewfinder:`, `capture:`, `viewer:`, `darkroom:`, `frames:`, `book:`, `core:`, `flow:` (whole paths
  through the real shutter), `upgrade:` (genuine v0.1.2 data). `E2E_SLOT=N` runs a parallel slot (container filmcam-bds-sN, data
  `.data-<v>-sN`, build `.build-sN`, bot port 19170+N, lock `/tmp/bedrock-locks/filmcam-e2e-sN`; at most three BDS at
  once, one per run token `/tmp/bedrock-locks/filmcam-run-1..3` — run.sh takes NEITHER the lock nor a token:
  **`tests/e2e/run-locked.sh`** does (same environment and flags as run.sh, `E2E_OWNER=<who>` names the holder): the
  slot's lock at once — held: it names the owner and exits 3, take another slot —, then the first free token, waiting
  up to 3 h (exit 4 if none came), runs run.sh and returns its exit code; both are removed when it ends, also on Ctrl-C
  or a kill, after run.sh has ended (a SIGKILL leaves them: each owner file has the holder's pid). By hand: both by
  mkdir before run.sh, removed after it, docs/agents/PROTOCOL.md);
  `E2E_FILTER="area:"` runs only those tests. The
  weather tests wait 120 ticks after every weather change (F60: a second change within ~100 ticks fires no event —
  that, not the load, made the old check flaky), and one of them sleeps a night: the world's day counter moves on.
  `.data-1.26.13.1` / `.data-1.21.100.7` are no longer used. `tests/e2e/run-filter.sh
  "name,…"` hot-reloads a running server (not for new files or changed command parameters).
- Shared resources on this Mac (also used by Prank Chest): take the E2E lock `/tmp/bedrock-locks/filmcam-e2e` before
  `run.sh` (see `docs/agents/PROTOCOL.md`; `tests/e2e/run-locked.sh` takes it and a run token); this project's containers are `filmcam-bds` (bots on UDP
  19143 — Prank Chest owns 19140) and `filmcam-play` (TCP+UDP 19132, the same as Prank Chest's LAN server: stop
  one before starting the other); the client-emu AVD (emulator-5570) and scene port 19155 are one session at a time
  (lock `/tmp/bedrock-locks/emulator-5570`).
- Never edit `tests/e2e/run.sh` / `tools/playtest/start.sh` while they run (bash reads them as it goes).
- Run order before telling the owner something works: unit + typecheck → full E2E on 1.26.66.1 and 1.26.70.3 →
  the minimum 1.26.30.5 → `--nocheats` → `--bots` → the rendering client walk (both languages) → the beta tester.
- Review method that paid off in v0.2: after a builder, a fresh reviewer runs a MUTATION list against the new tests
  in a scratch copy (never the worktree) — every round found tests that could not fail — and probes what the builder
  did not; each agent has its own worktree, branch, E2E slot and scratch folder, and stops only its own processes.
  A check on random positions (jittered thermal markers) needs its false-failure rate COMPUTED before its threshold is
  chosen (one was a 1-in-385 flake). The slot worlds persist between runs: a test that relies on a block sets it.
  Pixel-comparing capture tests pin the weather themselves (a natural thunderstorm in the E2E world once moved a whole
  picture's light), never by switching the weather cycle off (the weather tests need it, F60): `settledClearSky`
  (F82). Before the lead merges parallel branches, a reviewer's trial integration in a scratch clone (both merge orders,
  the contract patches, npm test) finds the merge hazards (F82: the lang union).
- Still manual (`QUESTIONS.md`): sounds and their loudness (the emulator's audio is silent, F58), fun/feel, the iPad/PS5
  layouts, a real double tap on the iPad (on the retail emulator's touch screen it is one frame, F72; sims cannot tap
  twice within 10 ticks, F68). Since the second fix round also: the colours on the iPad's screen (calibrated on the
  emulator's software renderer at brightness 50 %, F80, F100–F128; does its renderer lower the sky near the sun too and
  light dusk and night like the emulator's, F97, F100, F122? its render distance — the fog ranges assume 7, F106, and
  the terrain's edge with it, F125; its host's ticking range — the camera's reach, F128), the thermal changes on the
  iPad's screen (the emulator's client saw them all in the beta gate, F99; not yet on any client: a school of fish,
  magma, a sneaking or invisible player), and the no-break spaces in the iPad's form bodies (on the emulator's forms no
  '∙' started a line in the gate, EN + RU; only a narrower form could wrap the handbook's «Проявка» 2/3 cost line).
  Since the gate and the 0.2.1 build's rehearsal (F129–F139; the emulator's client showed each entry's own description,
  the Russian refusal and the whole switch with the 0.2.1 file): the update steps on the iPad — its game version, its
  labels (the screen's or the lang's: «Дублировать мир» / «Копировать мир», «Подождите!» / «Стой!», «Необходимая
  зависимость» / «Обязательная взаимосвязь» …), whether its pack lists open a description the same way, the order of the
  two «Film Camera» entries and of two RPs, the dependency refusal (F91, F94, F129–F132; the checklist's item 1 asks for
  the version, the description and place of the entry switched on, «Обновить мир?» and the order of two RPs — the other
  labels and the refusal come back only if a step fails) —, whether the touch Sneak button lowers a raised camera at the
  first tap there (F133; item 5 asks) and whether a landing ends Creative flight there (not on the emulator, F139), the
  iPad's video settings (render distance, brightness, FOV, graphics mode, Beautiful Skies: the checklist asks for them),
  a low sun or moon from height, water as the far ground and the lines on a scrolled old negative on its screen
  (F136–F138), snapshots in B/W, night and IR from this build on any client, two active Film Camera RPs with 0.2.1 in
  the world (never opened so), a new world on a device that holds two versions, and the PS5 joining a world that still
  holds two Film Camera RPs (F92).

## Release (skill §18, §21)
1. Bump the version everywhere at once: `node tools/bump-version.mjs <x.y.z>` sets the BP header + modules, the RP
   header + module, the BP→RP dependency, both pack descriptions, main.js `VERSION`, and package.json and
   package-lock.json's own version fields (the build refuses a mismatch). It refuses a malformed version (three whole
   numbers, no leading zeros) and one lower than the BP header's, and a tree it cannot read as expected (a description
   without a whole x.y.z right after the pack's name — the one number it sets there, whatever it says —, no VERSION
   line, no BP→RP dependency) — writing nothing then; the same version again only sets the places left behind (an
   empty value, the descriptions a bump by hand missed); `--root <dir>` works on another tree, and the tool runs through
   a symlinked path too (tests/unit/version.test.mjs bumps temp copies, never the repository). Then
   `docs/vX.Y.Z-RN.md` (what changed, tests run, what is unverified) — and the README's Install by hand: it names the
   version in the description cue (twice), in 'says x.y.z', in the dedicated server's two `[x, y, z]` and, during a
   beta, in the pre-release tag's link. No tool or test reads the README, and a server list that names a version
   which is not installed starts the world without the add-on (F66).
2. All test layers above; `tests/e2e/.build/forms-*.md` reviewed; the rendering client walk with screenshots looked at.
3. Build; the beta-flow rehearsal of the built file, including the update of a world made with the previous public
   build (F90–F92, F129–F133); GitHub pre-release `vX.Y.Z-beta` (owner's OK; ask too which branch the beta goes on —
   GitHub's front page shows the default branch's README; for 0.2.1 decided on 2026-12-18: `feat/v0.2` as the default
   branch during the beta, the link by email; the README's Install names the pre-release tag beside `/releases/latest`
   during a beta — that link goes out again at the release) → `docs/BETA-TEST-ru.md` → fixes (a NEW version for every
   fixed build — devices keep the old
   pack otherwise) → release (Latest) → merge to `main` (`--no-ff --signoff`) and `main` the default branch again.
4. Store kit + changelog (`store/curseforge/`); tell users how to switch a world to the new version: the import adds
   it beside the old one (F90–F92), the pack descriptions tell the versions apart (F129), and a dedicated server's
   world must name the new version in its pack lists before the first start (F66).

## Playtest from another device
`tools/playtest/start.sh` (BDS with BP+RP mounted live from `src/`, creative flat world, cheats, everyone operator;
`ALLOW_CHEATS=false`, `DEFAULT_PLAYER_PERMISSION_LEVEL=member` for the member view). The client's game version must
equal `BDS_VERSION`. Device: Play → Servers → Add Server → this Mac's LAN IP, port 19132.

## Deleted (do not re-add)
- v0.2 retired the 128-colour pictures: the **Simple tier** (glyph page F6, `simpleTier`, the 16-colour palettes
  `pal16Pairs` / `nearestPal16` / `PAL16_SUBSETS`, the lang key `filmcam.tier.simple`) and the **dither and grain** of
  `core/develop.js` (`BAYER4`, `DITHER_AMP`, `NIGHT_GRAIN`, `hash32`) — the grain the owner disliked came from them
  (F52). The P1 format and page F5 stay for v0.1 snapshots.
- The wait at the shutter: the lines 'Exposing… N%' (`filmcam.msg.shot.exposing`), 'Click!' as a held line
  (`filmcam.msg.shot.click`) and 'the camera left your inventory' (`filmcam.msg.shot.lost_camera`); `random.click` as
  the shutter sound; the one-job-per-player rule for captures and developments (`SHUTTER_RELOCK_TICKS` is read only by
  the menu's eject now).
- Thermal v1: the soft heat dot texture, markers inside the mob's box (`entitySpawns` / `viewerSpawns`), the
  `closest: n` entity queries without a view test (F54, F59).
- The dual-mono OGG sounds of the sound spike (F58).
- The status page's 'about … KB' store estimate (the byte budget is shown as counted).
- The FIFO order of the work queue (a frame waited for a whole development) and `DEVELOP_PER_PLAYER` =
  PLAYER_CAPTURES_MAX + 1 (now perKind: 3 captures + 1 development).
- `filmcam.msg.refuse.perspective` ('Switch to first person to aim'): no code showed it (R8 passed; the raise sets first
  person itself). 'Stand still to aim' became 'Hold still to aim' (a hovering flyer cannot stand).
- [Discard the film] for a film whose frames this version cannot read (they stay for a newer version), and the
  deletion of an unreadable Photo Frame record on a break, a pop or a new hang.
- The second fix round: `HOT_PULL` (a hot marker pulled 0.1 toward the eye sat half under lava and magma — HOT_LIFT);
  the thermal wall test on the span ALONG the line (occluderThickness); the sky's round sun on a linear angle and its
  constants `discWeight`, `SUN_RADIUS_DEG`, `MOON_RADIUS_DEG`, `HALO_SCALE`, `SUN_HALO_A`, `GRADIENT_TOP` (the
  celestial curve, square sun and moon, SUN_HALO_ADD / SUN_HALO_END_DEG, HORIZON_BAND_DEG / GRADIENT_DEG); a roll
  record this version cannot read recreated (by '', seen = now) or deleted at load (it is kept: opaque rolls);
  'Film loaded ∙ frames: 12' at a roll's first shot (now 'Click! Film loaded ∙ frames left: 11'); 'Stored frames' as
  a /filmcam:inspect label ('Stored frame numbers'); the one-line process list
  'Process: As shot (Full color — frames: 3)' (one line per process now).
- The sky calibration (v0.2.1): the keyframe sky `OVERWORLD_KEYS` / `skyKeyframe` (Minecraft's brightness formula over
  SKY_COLOURS), the weather factors `WEATHER` / `applyWeather` (rain and thunder greys), the sunset `glow` / `glowA` /
  `GLOW` drawn on the side of the sun (the sunrise tint by the view), the horizon band and exponential gradient
  `HORIZON_BAND_DEG` / `GRADIENT_DEG` / `zenithShare` (the sky plane: SKY_PLANE_DEG, planeShare), the linear additive
  halo `SUN_HALO_ADD` / `haloWeight` (the SUN_HALO table), the flat moon `MOON_RGB` and v0.1's moon halo `MOON_HALO_A`
  (MOON_TEXELS / MOON_FACE, MOON_HALO_ADD); the Overworld haze from 48 blocks (FOG_RANGES 76 … 112); after the review:
  the moon's texels REPLACING the sky (a lerp by the phase — 78–86 levels off at dusk: they are added, F108), one haze
  range for every weather (rain and thunder: FOG_RANGES.weather 26 … 80, F106) and the underwater haze's day level from
  the zenith's grey (WATER_DAY_LIGHT).
- 0.2.1 (the materials calibration) as the defaults: blocks' east/west faces at 0.65 (FACE_SHADE_V020 is the entities'
  and DEVELOP_V020's only), the map colour itself for the MAP_TEXTURE entries, the grass block's sides in its tint,
  every flower in the PLANT colour, the tinted leaves' tint-ramp entry with LEAF_FACES as THE leaf colour, and water
  mixed from 0.3 toward the map_color tint with the floor's face code and light — each stays only as its rule's or
  develop's 'off' (0.2.0's — develop's under today's sky), never again the default. From the rule's review
  (2026-12-18): one leaf pick for every light, green at 15, 12 and 9 only (`GREEN_LIGHTS`, `greenOnLevels`: the night
  and the shade grey-olive, F119 — greenAt at the word's own light now); entities behind a tinting glass picked among
  block-drawn candidates (the yellow sheep turned lemon); the materials picks for an eye under water (the rule is off
  there). From the touch-ups (2026-12-18): the azaleas left in the plant green with the materials rule on (GREEN_LEAVES,
  F120).
- The 0.2.1 fix round: haze words just above the horizon drawn as the flat fog colour (a low sun or moon cut off: they
  are the sky along their ray, HAZE_SKY_MAX_DY), and below it as the horizon's colour (a hard edge past the capture's
  reach: the column's ground at its flat distance, groundOf); develop's "no daylight factor" (spec §9, F21: the light level alone holds time and weather — the
  game's dusk, sunrise, sunset, night and storms are lit otherwise, F122; `{ dayLight: false }` keeps it for
  DEVELOP_V020); the leaf picks green in full daylight's light only (greenAt without the frame's light: picks made for it
  were grey at dusk and blue-shifted at night); TINT_TEXTURE as one factor 0.55 (its red on the 65/81 midpoint in rain:
  TINT_TEXTURE_V020 keeps it for DEVELOP_V020 and the capture's biomeTints path under water).
- The fix round's review and re-walk (2026-12-18): the far haze's ground per COLUMN (`groundRefs`: each column's last
  top face, its height from its own depth code and its own kind — a stepped fog edge and pillars of whatever stood at a
  column's edge, F125; now one ground per frame, frameGround); the frame's light factors on a word the sky does not
  light (S = 0 keeps its block light at every time and weather); the band's sky for a haze word with no reach (depth
  code 0 keeps the plain fog, F63); a sun's or moon's square drawn while its centre is under the true horizon (only its
  halo, F127).
