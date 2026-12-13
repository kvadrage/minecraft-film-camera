// E2E tests of area A — viewfinder (spec §2–§5, P3). Owned by that area's agent (docs/engine-plan.md §9); empty until then.
// Every test name starts with "viewfinder: " (filters: run-filter.sh "viewfinder:", E2E_FILTER="viewfinder:"); build and stand only
// in ZONES.viewfinder; leave nothing behind (remove placed blocks; sims, injections, settings and fixture rolls are reset by
// the harness after each test). Engine failures (ctx.error) during a test fail it.
// Helpers: e2e_harness.js (test, check, info, waitFor, sleep, cmd, dim, Y, ZONES, spawnSim, makeOperator, runAs, input,
// the scripted player, the actionbar / title / sound capture, spy, persist); fixtures: e2e_fixtures.js.
import { M, test, check, info, waitFor, sleep, dim, Y, ZONES, spawnSim, input, spy, captureStart, proveCapture, captured, actionbarWith } from "./e2e_harness.js";
import { camera, loadedCamera, filmRolls } from "./e2e_fixtures.js";
