# End-to-end tests (headless Bedrock Dedicated Server)

Runs the real addon inside **Bedrock Dedicated Server** in Docker and drives it with
GameTest **simulated players** and a scripted player that answers the add-on's forms (and,
with `--bots`, real-client bots); the server is restarted mid-test to check persistence. Works on macOS (Apple Silicon) and Linux.

```bash
tests/e2e/run.sh                          # BDS 1.26.66.1 (the default build); BDS_VERSION=1.26.30.5 = the minimum game
BDS_VERSION=1.26.66.1 tests/e2e/run.sh    # any other BDS build
tests/e2e/run.sh --keep                   # leave the server running afterwards
tests/e2e/run-filter.sh "startup,player" # hot-reload + run only matching tests (server must be running)
```

Exit code `0` means every check passed and the content log had no errors while loading.
The full log of the last run is in `tests/e2e/.build/e2e-<version>.log`.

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
| `scripts/e2e_tests.js` | The test suite (`scriptevent filmcam_test:run`, `persist_a`, `persist_b`) |
| `bds-cmd.sh` | Sends a console command to the server |
| `run.sh` | Builds, boots, runs the suite, restarts the server for the persistence test, prints a report |

The tests live **inside a test build of the addon's own pack** because simulated players
only appear as real `Player` objects in packs that bind `@minecraft/server-gametest`, and
world dynamic properties are per pack. The test build is never shipped.

Results are printed by the scripts as `FILMCAM_E2E {...}` lines in the server log.
