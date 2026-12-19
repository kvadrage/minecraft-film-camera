# QUESTIONS — status for v0.2.1 (the second beta)

## In-game checklist (only what needs a screen)

The beta checklist for v0.2.1 is `docs/BETA-TEST-ru.md` (Russian: the iPad hosts a local world, a PS5 joins). What the
automated layers and the beta gate of the 0.2.0 candidate already prove is listed in `docs/v0.2.1-RN.md` ("Tests
run"); only what a person must see or hear is in the checklist: the update of the 0.1.2 world on the iPad (the import
keeps 0.1.2 and the world on it, CLAUDE.md F90 — is the world switched by hand as written, does `/filmcam:status` say
«Версия: 0.2.1» afterwards, is everything still there?), the pictures on both screens and their colours against the
game (grass, leaves on every side — also through a window, under water, at dusk, at night and far away in the rain —,
blocks, flowers, water from above, sky, sun, a low moon, the far land from a height, the Darkroom Table and Photo
Frames; calibrated on the Android emulator only), the 1× zoom-in of ~12 % and the held camera in the window's lower
right (R8), the shutter and winder sounds and their loudness (the emulator's audio is silent), a real double tap on a
touch screen, the host's smoothness while two players shoot and develop (the PS5's shots are all taken while the iPad
develops a full film — no 'Camera busy, try again', each frame ready about a second after the shot — and the iPad's
line may read «Проявка… 40% ∙ пауза, пока кадры готовятся» for a second), the thermal view on a real screen (a cow
behind a 3-block wall square-on and at about 45° shows dimmed; fish near the surface dimmed and deep ones unmarked,
without blinking; fire and a torch glowing on the object; a big herd all marked), how the camera menu's long line
and the darkroom's lines wrap on the iPad's 4:3 forms, [Next]'s two places in [View frames], and how it feels to a
child.

Still manual after the gate and the colour round (only the owner's devices can show them):
- The update steps on the iPad's 26.66: its labels (the steps quote Android 26.70's «Дублировать мир», «Подождите!»;
  the BDS lang of both versions has «Копировать мир», «Стой!», and «Отключить» / «Активировать» for the buttons
  «Удалить» / «Включить» — the checklist gives both), the order of the two «Film Camera» entries and of two «Film
  Camera Resources» (the checklist removes the upper one: the old one was on top on the emulator), and whether it also
  refuses to remove the resource pack before the behavior pack (F91).
- The pack drop-down: does a world's list show each installed version's own description (0.2.1 names its version in
  both; the gate saw only identical ones, and «Технические данные» one stale record per pack)? Until a client shows it,
  the checklist tells the entries apart by «Обновить мир?» and the check inside the world.
- The PS5 joining a world that still holds two Film Camera resource packs: does it download both and draw the stripes
  (F92)? A guess, never observed.
- The colours on the iPad's screen (Metal; every colour of 0.2.1 was measured on the emulator's software renderer at
  brightness 50 %): does it lower the sky near the sun and light dusk and night as the emulator's does (F100, F122),
  and what is its render distance (the fog ranges assume 7, F106)? The checklist asks for a screenshot beside a
  snapshot of the same place where they differ.
- The no-break spaces on the iPad's 4:3 forms (re-wrapped at the emulator's ~198 GUI px body width, 0.2.1's texts
  leave no value alone on a line and no '∙' at a line start; the gate saw 0.2.0's texts on the emulator, not these):
  only a narrower form could wrap the handbook's «Проявка» page 2/3 cost line «∙ Инфракрасный: ИК-проявитель ×1» —
  if it leaves a lone '∙', exempt filmcam.guide.dark.cost from the colon rule.
- The sounds (the emulator is silent, F58).

The 0.2.1 re-walk (2026-12-18, the emulator's client, the merged tree through the real shutter) measured 0.2.1's
colours beside the game's screen (F73 held: 41 / 41 in-game developments equal node's); what it found — the dusk and
night light, the rain grass's olive band, the leaves grey in the far rain, the band of sky colour past the camera's
reach, the dusk moon cut by the haze — the fix round fixed in develop and the capture (F122–F124). Its re-walk on the
client (2026-12-18, 91 frames through the shutter; F73 again: 91 / 91 by the walk's log, 89 re-checked from their own
dumps; F128) and its skeptic saw those fixes hold — the dusk ground 14 → 3 per pixel, the dawn mirroring the dusk,
every leaf word green at every light and far in the rain, the low moon whole — and found the land past the reach
drawn per column (a stepped fog edge, pillars of whatever stood at a column's edge) and a low sun cut at the true
horizon; that round's fix (F125–F127: one ground per frame, the sky past the land's edge, a set sun's glow without its
square) is re-measured in node on that re-walk's raw frames, not yet through the shutter. The next retail walk (EN +
RU) adds that — the land from 30 blocks up, a low sun from the ground at tods 12500 and 23500, a set sun facing west
at 13000 —, a sun or moon setting, a cave at dusk (sky light 0), and what neither the gate nor the beta reaches:
0.2.1's own texts on a client (a value stays with its label: the darkroom's page with the camera in hand in Russian,
the handbook's film 2/2, `/filmcam:inspect`, `/filmcam:status`), both pack descriptions with the version in the
drop-down, magma discs, a school of 40 squids steady, the far ender dragon's single marker, a sneaking and an
invisible player in the thermal view.

## Design questions — answered (the owner's decisions, with dates)

- See CLAUDE.md "Owner decisions" (2026-12-12/13/17/18, decisions 1–26 and the v0.2 wishes) and docs/DESIGN.md.
- 2026-12-17: the pictures are closer to the game («Да, стало похоже»); the trees read green on every face (since 0.2.1
  per face the green nearest the game's yellow-green, green at every light and in the rain's haze — its open
  consequences below).
- 2026-12-18: one beta, 0.2.1, with all the colours, published when the round passes: the GitHub pre-release
  `v0.2.1-beta` with the very file the gates tested; `feat/v0.2` is pushed and made the default branch during the beta
  (GitHub's front page then shows 0.2.1's README), `main` again after it (merge `--no-ff --signoff`); the release link
  by email to the beta tester. The live replay «Посмотреть с этой точки» (Stage R R5, F89) waits for 0.3.

## Open questions for the owner (oldest first; the built default in each; each is one constant or a small change)

- R8 (from v0.1): the held camera's first-person model covers the viewfinder window's lower right — mask that corner?
  (Built: not masked.) The checklist asks (item 2).
- BASE_FOV 60 vs 66: raising at 1× zooms in ~12 % on the retail Android client (built: 60) — the checklist asks the
  iPad (item 2).
- **Picture size**: 160×120 (built) — or 120×90 / 80×60. The owner asked to see samples first.
- See-through thin plants and box models of 20 common mobs (built: on); the ender dragon is one box in pictures.
- Shutter sound: variant A "classic" with the lever winder (built), or B "crisp" / C "heavy"; winder lever / motor /
  none. Never heard on a device yet.
- Thermal view: other players show through walls unless they sneak (built; the handbook advertises the rule).
- Night negatives look flat (built: a plain inversion).
- The shot gap: 0.6 s (built; a double tap is one frame) — shorter or longer after the iPad?
- Frames whose scene unloaded before they were finished (an instant teleport, a portal) are plain haze with no message;
  frames reserved when the world closes within seconds stay blank and counted (built) — or give them back with 'The
  frame did not come out'?
- An operator command that hands out an Exposed Film for a roll whose item was lost (the raw frames survive in the
  world store)? (Built: none.)
- At most 64 mobs per picture, the nearest in view (built) — enough for a big farm?
- The v0.1 "own-cell" bug: from inside a cobweb or powder snow the rays see through the next solid blocks (F56; built:
  kept) — the fix changes v0.1 pictures.
- Captures before developments: under nonstop shooting a 12-frame development takes about 40 s instead of about 6 (a
  model, not measured in the game); a camera whose full film is being developed says 'Camera busy, try again' until it
  ends (built) — give the development more time?
- The camera menu: both reasons end in the same promise ('… the film can be ejected in a moment'; built: both) — keep
  it in the last line only? The first-raise chat line 'Camera menu (frames, film, mode): …' — fine for a child?
- Data a newer version wrote is kept (built): a broken Photo Frame keeps a newer snapshot's record and that spot takes
  no snapshot until an operator clears it with /filmcam:frames; a film of such frames has no [Discard the film]. A
  Photo Frame refuses a newer version's snapshot ITEM with 'This snapshot is damaged' (the viewer adds 'keep it') —
  say 'needs a newer version' there too?
- The far ender dragon in the thermal view is one small marker on the part of its body in view (built) — visible
  enough?
- Frames shot with 0.1.2 and not developed yet develop with 0.2.1's sky, light and fog, the darker grass and most
  leaves and the blocks' texture colours (built; what is picked when a frame is shot — tall grass and its kin, birch and
  spruce leaves, flowers, water — keeps 0.1.2's colour; developed snapshots never change) — or the old way?
- Leaves under the green rule (the owner's decision of 2026-12-17, since 0.2.1 per face: F119, F120, F122, the seam;
  the checklist asks how they look on the iPad, also through a window, under water, at dusk, at night and far away in
  the rain, item 3). Three consequences: (1) at dusk, at night and far away in the rain the picture's leaves are a
  cleaner green than the game's, whose own leaves there are mostly not green on the 16 levels (on the client near the
  camera 15 of 18 faces at dusk and 12 of 18 at night, far in the rain up to 6 of 9, F128; the rule wins over the
  look; keep?); (2) frames shot before 0.2.1 have no per-face pick — in the game's dusk light (F122) their leaves may
  read grey-olive, as the game's own dusk leaves do, and some (birch, other biomes' tints) at night too (a develop rule
  that kept them green would green the grass too; keep?); (3) leaves that vary with light: each face takes, at the
  light its word stores, the green nearest the game's leaf there, so one crown's faces at different lights (sun, shade,
  dusk) can take different entries — one green per face at every light 2–15 would cost the daylight ΔE76 6.90 against
  3.61 (built: per light; fine?).
- The 0.2.1 colour round (built; CLAUDE.md F100–F128; docs/v0.2.1-RN.md): the sky re-fitted to 310 retail views (sky ΔE
  4–7 per pixel by clear day, on the 16 levels' floor), the haze from the game's fog ranges, blocks, flowers, leaves
  and water closer to the game's colours (on the emulator's client, face means and the plants' and water's own pixels:
  blocks ΔE 13.7 → 5.9, plants 40.6 → 8.3, water from above 23.8 → 6.7), and in its fix rounds the game's light by
  time and weather (on the client the dusk ground ΔE 14 → 3 per pixel, the dawn's the same), the grass per channel
  (the rain grass on the game's levels), the land past the camera's reach continued into the fog as one flat ground, a
  low sun or moon whole at the horizon. Open after it:
  - a finer picture format: the 16 levels per channel are the sky's remaining error (contour steps, 2–3 halo rings, and
    bands that land on either side of a midpoint — about 15–20° from the sun a lilac horizon and a turquoise band
    above it); finer sky codes would be a new picture format and new glyph pages — worth planning, for later?
  - FLAT_SKY_AT_LEVEL_VIEW (built: on) copies the emulator: a view at a pitch of exactly 0 draws a flat sky — keep?
  - the pale purple and pink flower heads (allium, lilac, peony, pink tulip; the cornflower lavender up close) have no
    near colour in the frozen table (ΔE 15–22): plan a v2 colour table?
  - map colour 14 (quartz, birch bark, pale oak planks, diorite in older frames …): its east/west faces a shade yellow
    since 0.2.1 ((160,160,139) where 0.2.0 drew grey) — measure birch bark and quartz on the emulator for a factor of
    their own, or leave it?
  - light blue concrete's top (ΔE 19 with one entry for all its faces; its own top entry would reach 14, brown wool's
    top 9.8 → 4.5) — fit MATERIAL_BLOCKS per face?
  - the mob face shading: mobs were never measured (entities keep 0.2.0's east/west 0.65 and their table colours) — a
    mob calibration later?
  - not measured, so built on the plains / full-moon model: other biomes (their leaves, grass, water and sky), moon
    phases other than full, the telephoto, the iPad's Metal renderer, its brightness setting and render distance (the
    fog ranges assume 7);
  - `materials` is a constant like ownBlocks and biomeTints, not an owner switch (built) — keep?
  - the land past the camera's reach is a guess (flat, at the height and of the kind of the ground seen farthest; built:
    a lake, a hill, a forest or a building there shows as that ground, trees past the reach are missing, F125) — fine,
    or the plain fog?
  - a low sun's yellow rim: the game draws a sun up to about 6° high with a yellow rim two picture pixels wide around
    its white core, the picture's square is all white (on the client ΔE 18–24 per pixel over the square, F126) — draw a
    rim? It needs the rim measured against the sun's height first.
  - purple wool at night is bluer under 0.2.1's night light (one face on the client ΔE 5 → 14 per pixel, where other
    wall faces at night came closer, F128) — a night factor per material, or leave it?
- Thermal walls: a 3-block wall shows the mob for lines within 60° of square-on, a more grazing line hides it (built;
  the client showed it at 41°, F99) — fine?
- Thermal: at most 40 mobs marked at once (built; was 24) — enough?
- Thermal water: water in front of a mob on land (a waterfall, an aquarium wall) is not seen, and a window or leaves
  before water count the air between as wall (built) — fix either, at the cost of more rays per check?
- Thermal water reads: 240 per viewer per check (built) — in a school of 40 squids each is checked every other time;
  raise it if the spots blink on the iPad (more load)?
- Thermal hot blocks: a small far pool may glow 1–4 s late and a covered one up to 4 s longer (built; the client found
  a 2×2 pool 9–10.5 blocks out within ~2 s, but in one of two runs every hot disc blinked out for a moment in the first
  seconds and fire took ~5 s, F99) — fine?
- «Проявка… 40% ∙ пауза, пока кадры готовятся» (built) — «пауза» or «ждёт»?
- Roll records a newer version wrote are kept and never pruned (built): their frames take room in the film store until
  the world is opened with that version again — keep?
- The viewer's [Next] (the gate, 2026-12-18): in [View frames] it is under the picture at the bottom of a negative's
  page but near the top of a «Кадр уже проявлен» page (one line of text, the buttons right under it), so tapping the
  same place pages on one and presses another button on the other — keep [Next] in one place on every page (pad the
  short pages to the picture's height, or put [Next] after the other buttons), or leave it? (Built: as is.)
- The version in the pack NAME too (the gate): after the import a world lists two identical «Film Camera» entries;
  0.2.1 names its version in both pack descriptions, which should show in the drop-down (not yet seen on a client).
  'Film Camera 0.2.1' as the pack name would tell them apart at a glance, but the name shows everywhere the pack is
  listed and changes with every build. (Built: the descriptions only.)
