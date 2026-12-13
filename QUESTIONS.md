# QUESTIONS — status for v0.1.0

## In-game checklist (only what needs a screen)

### v0.1.0 (before it is released — the owner on the iPad / Windows, then the beta tester)

Import `FilmCamera-v0.1.0.mcaddon`, open a world where you are the host, cheats **off**.

**Already proven without a screen** (don't re-check by hand): unit tests (lang files, names, text rules, RP assets),
the headless E2E suite (`tests/e2e/run.sh`: the add-on loads, commands, the scripted player's pages, persistence
across a restart), `--nocheats`, the real-client bots (`--bots`: a real Operator types `/filmcam:status` with cheats
off and gets the form; the engine refuses a Member), the rendering client walk (`tools/client-emu`). **Only a person
can judge** — so these are what to look at by hand (the beta tester: `docs/BETA-TEST-ru.md`):

V1. **Status page** — `/filmcam:status` in chat → a page titled «Film Camera» with the version and «Работает: …».
    Text readable, one pixel font everywhere, nothing cut off, no `filmcam.…` keys.
V2. … (each item: what to do, what should happen, how to tell it failed)

## Design questions — answered (the owner's decisions, with dates)

- (YYYY-MM-DD) …

## Open questions

- …
