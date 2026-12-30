# End-to-end tests (headless Bedrock Dedicated Server)

Runs the real addon inside **Bedrock Dedicated Server** in Docker and drives it with
GameTest **simulated players** and a scripted player that answers the add-on's forms (and,
with `--bots`, real-client bots); the server is restarted mid-test to check persistence. Works on macOS (Apple Silicon) and Linux.

```bash
tests/e2e/run.sh                          # BDS 1.26.66.1 (the default build); BDS_VERSION=1.26.30.5 = the minimum game
BDS_VERSION=1.26.66.1 tests/e2e/run.sh    # any other BDS build
tests/e2e/run.sh --keep                   # leave the server running afterwards
tests/e2e/run-filter.sh "core:,book:"    # hot-reload + run only matching tests (server must be running)
E2E_SLOT=2 tests/e2e/run.sh               # a parallel slot (container filmcam-bds-s2, its own data clone and build dir)
E2E_FILTER="capture:" tests/e2e/run.sh    # only the tests whose names contain one of the comma-separated words
E2E_RUN_SH=$PWD/tests/e2e/run-upgrade.sh tests/e2e/run-locked.sh --bot   # a world of 0.2.1 (tag v0.2.1-beta) → this version → 0.2.1 → this version
tests/e2e/run.sh --endurance              # 504 photos, each developed, in one session, memory logged (about 30 min; not in a full run)
```

Exit code `0` means every check passed and the content log had no errors while loading.
The log of the last run of each mode is `tests/e2e/.build[-s<N>]/e2e-<version><mode>.log` — `.build` for the classic
slot, `.build-s<N>` with `E2E_SLOT=N`; mode `""` = the full suite, `-nocheats`, `-bots`, `-smoke`, `-endurance`, plus `-filter` with
`E2E_FILTER` — and the form pages the scripted players and bots saw are `forms-ru_RU<mode>.md` / `forms-en_US<mode>.md`
next to it (viewer pictures appear there as one line `[picture fine 80x60 #hash]`, see `scripts/e2e_picture.js`).
Every `filmcam_test:run` starts from an empty film store and Photo Frame index (records of earlier runs are deleted).

## What it needs

* Docker. On Apple Silicon the `linux/amd64` image is used (Docker runs it with Rosetta;
  the image's arm64/box64 variant crashes).
* First run downloads the `itzg/minecraft-bedrock-server` image (~80 MB) and the BDS
  build (~85–100 MB), and accepts the Minecraft EULA (`EULA=TRUE` in `docker-compose.yml`).

## How it works

| File | Role |
|---|---|
| `docker-compose.yml` | BDS container, flat world `filmcam-e2e`, cheats on, per-version data dir `.data-<version>/` |
| `build_test_pack.py` | Copies `src/behavior_pack` to `.build/filmcam_bp`, adds the tests and a dependency on `@minecraft/server-gametest` |
| `enable_beta_apis.py` | Turns on the *Beta APIs* experiment in the test world's `level.dat` (needed for simulated players) |
| `scripts/e2e_harness.js` | The harness: runner, `scriptevent filmcam_test:run` / `persist_a` / `persist_b` / `smoke` / `bot`, helpers, the scripted player, captures, input seams |
| `scripts/e2e_fixtures.js` | Items and world-store state for simulated players (camera, films, exposed film with stored frames, snapshots) |
| `scripts/e2e_picture.js` | Viewer pictures (glyphs U+E200–U+F8FF, page F5 = v0.1's) as one placeholder line in the log and the form pages (shared with `render_forms.mjs`) |
| `render_forms.mjs` | Turns the recorded forms into `forms-*.md` (RU + EN) and fails on missing keys, coloured buttons, non-pixel glyphs, misplaced pictures |
| `scripts/e2e_core.js` | The foundation's tests (startup, content, registry, store, presses, queue, items, fixtures, seams) |
| `scripts/e2e_<area>.js` | One file per engine area: viewfinder, capture, viewer, darkroom, frames, book (docs/engine-plan.md §9) |
| `scripts/e2e_endurance.js`, `endurance_report.mjs` | `run.sh --endurance` alone: films of twelve in seven scenes and four processes through the shutter and the table, a line every 25 photos, the server's memory from outside every 15 s; the report prints the table, the slopes and what climbs. `E2E_ENDURANCE="504 nodevelop"` or `"504 noview"` leaves the developments or the viewers out |
| `scripts/e2e_entry.js` | The test build's entry: `main.js`, then the harness, then the test files in run order |
| `bds-cmd.sh` | Sends a console command to the server |
| `run.sh` | Builds, boots, runs the suite, restarts the server for the persistence test, prints a report |
| `run-upgrade.sh` | The upgrade and the way back: four sessions of one world under the released pack and this one (`scripts/e2e_upgrade_walk.js`; with `--bot` also `bot/upgrade_bot.mjs`, BDS 1.26.66.1), each kept in `$UPGRADE_OUT`; `upgrade_report.mjs` compares the dumps and every pixel with the released version's own code |

The tests live **inside a test build of the addon's own pack** because simulated players
only appear as real `Player` objects in packs that bind `@minecraft/server-gametest`, and
world dynamic properties are per pack. The test build is never shipped.

Results are printed by the scripts as `FILMCAM_E2E {...}` lines in the server log. Every test name starts with its
area (`core: …`, `viewfinder: …`), which is what filters match.
