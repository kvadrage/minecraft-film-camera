// E2E tests of area C — the Darkroom Table (spec §8, P5). Owned by that area's agent (docs/engine-plan.md §9); empty until then.
// Every test name starts with "darkroom: " (filters: run-filter.sh "darkroom:", E2E_FILTER="darkroom:"); build and stand only
// in ZONES.darkroom; leave nothing behind (remove placed blocks; sims, injections, settings and fixture rolls are reset by
// the harness after each test). Engine failures (ctx.error) during a test fail it.
// Helpers: e2e_harness.js (test, check, info, waitFor, sleep, cmd, dim, Y, ZONES, spawnSim, makeOperator, runAs, input,
// the scripted player, the actionbar / title / sound capture, spy, persist); fixtures: e2e_fixtures.js.
import { M, test, check, info, waitFor, sleep, dim, Y, ZONES, spawnSim, scriptedStart, scriptedEnd, drive, press, submit, hasKey, findKey } from "./e2e_harness.js";
import { exposedFilm, give, fillInventory } from "./e2e_fixtures.js";
