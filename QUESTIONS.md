# QUESTIONS — status for v0.2.0 (the second beta)

## In-game checklist (only what needs a screen)

The beta checklist for v0.2.0 is `docs/BETA-TEST-ru.md` (Russian: the iPad hosts a local world, a PS5 joins). What the
automated layers already prove is listed in `docs/v0.2.0-RN.md` ("Tests run"); only what a person must see or hear is
in the checklist: the update of the 0.1.2 world on the iPad (is Film Camera still active after the import, before the
first Play?), the pictures on both screens, the shutter and winder sounds and their loudness (the emulator's audio is
silent), a real double tap on a touch screen, the host's smoothness while two players shoot and develop (the PS5's
shots are all taken while the iPad develops a full film — no 'Camera busy', each frame ready about a second after the
shot, the iPad's 'Developing… N%' standing still meanwhile), how the camera menu's two new lines wrap on the iPad's
4:3 form (the Russian development line is 81 characters), the photo tones of the Darkroom Table and of Photo Frames,
and how it feels to a child.

## Design questions — answered (the owner's decisions, with dates)

- See CLAUDE.md "Owner decisions" (2026-12-12/13/17, decisions 1–26 and the v0.2 wishes) and docs/DESIGN.md.

## Open questions for the owner (v0.2 defaults are built; each is one constant or a small change)

- **Picture size**: 160×120 (built) — or 120×90 / 80×60. The owner asked to see samples first: the retail walk's
  pictures go with the beta.
- See-through thin plants and box models of 20 common mobs (on); the ender dragon is one box.
- Shutter sound: variant A "classic" with the lever winder (built), or B "crisp" / C "heavy"; winder lever / motor /
  none. Never heard on a device yet.
- Thermal view: other players show through walls unless they sneak (built); water counts as a wall; the handbook
  advertises the sneaking rule.
- The shot gap: 0.6 s (a double tap is one frame) — shorter or longer after the iPad?
- Night negatives look flat (a plain inversion).
- Frames whose scene unloaded before they were finished (an instant teleport, a portal) are stored as plain haze with no
  message; frames reserved when the world closes within seconds stay blank and counted — keep, or give them back with
  'The frame did not come out'?
- An operator command that hands out an Exposed Film for a roll whose item was lost (the raw frames survive in the
  world store)?
- At most 64 mobs per picture (the nearest in view) — enough for a big farm?
- The v0.1 "own-cell" bug: from inside a cobweb or powder snow the rays see through the next solid blocks (F56); the
  fix changes v0.1 pictures.
- R8 (from v0.1): the held camera's first-person model covers the viewfinder window's lower right — mask that corner?
- Captures before developments: while someone shoots without a pause, a 12-frame development takes about 40 s
  instead of about 6 (a model, not measured in the game); a camera whose full film is being developed says 'Camera
  busy' until it ends. Give the development more time?
- The camera menu: both reasons end in the same promise ('… the film can be ejected in a moment') — keep it in the last
  line only? The first-raise chat line now reads 'Camera menu (frames, film, mode): …' — fine for a child?
- Data a newer version wrote is kept (a broken Photo Frame keeps a newer snapshot's record; that spot then takes no
  snapshot until an operator clears it with /filmcam:frames). A Photo Frame refuses a newer version's snapshot ITEM
  with 'This snapshot is damaged' (the viewer adds 'keep it') — say 'needs a newer version' there too?
- The far ender dragon in the thermal view is one small marker on the part of its body in view — visible enough?
- BASE_FOV 60 vs 66 (raising at 1× zooms in ~12 % on the retail Android client) — waiting for the iPad.
- After the beta passes: merge to `main` and switch the GitHub default branch back to `main`.
