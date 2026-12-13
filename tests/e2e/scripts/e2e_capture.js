// E2E tests of area B — capture and film (spec §6, §7, P4). Owned by that area's agent (docs/engine-plan.md §9); empty until then.
// Every test name starts with "capture: " (filters: run-filter.sh "capture:", E2E_FILTER="capture:"); build and stand only
// in ZONES.capture; leave nothing behind (remove placed blocks; sims, injections, settings and fixture rolls are reset by
// the harness after each test). Engine failures (ctx.error) during a test fail it.
// Helpers: e2e_harness.js (test, check, info, waitFor, sleep, cmd, dim, Y, ZONES, spawnSim, makeOperator, runAs, input,
// the scripted player, the actionbar / title / sound capture, spy, persist); fixtures: e2e_fixtures.js.
import { M, test, check, info, waitFor, sleep, dim, Y, ZONES, spawnSim, input, spy, captureStart, proveCapture, captured, actionbarWith } from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls, fillInventory } from "./e2e_fixtures.js";
