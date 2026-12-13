// Film Camera — engine/film_engine.js: area B, the film lifecycle and the world film store (spec §7; phase P4).
// Owner: the capture-and-film agent (docs/engine-plan.md §2, §11 B). The logic is engine/film_area.js (no game import,
// unit-tested); this file wires it into the engine:
//
//   implement("film", { eject, rewindRetry, prune })   — A's camera menu, A's lower + the press engine, E's /filmcam:prune
//   after.playerSpawn          a full inventory scan (sightings, the pending set), then a pending rewind
//   before.playerLeave         the 36-slot scan (reads only; the store write deferred)
//   after.entityDie            a dead player's drops are sighted where they fell, 1 tick later
//   after.blockContainerOpened the rolls in an opened container are seen (hold = "")
//   ctx.every 40   one online player's inventory (round-robin);   ctx.every 40   the pending rewinds
//   ctx.every 200  item entities near every online player
//   onWorldLoad    a scan of every online player (events before ready are dropped; /reload starts over)
// The store itself is ctx.store (ONE core/film_store.js state, loaded by ctx at world load). The capture area
// (engine/capture_engine.js) uses the same film area through filmArea(ctx) for the load, the rewind and the prune.

import { implement } from "./registry.js";
import { MC_ENV } from "./capture_env.js";
import { createFilmArea, SWEEP_TICKS, PENDING_TICKS, ITEM_SWEEP_TICKS } from "./film_area.js";

/** @type {import("./film_area.js").FilmArea | null} */
let area = null;

/**
 * The one film area (created on first use: the capture install may come first if this install failed).
 * @param {import("./ctx.js").Ctx} ctx
 */
export function filmArea(ctx) {
    if (!area) area = createFilmArea(ctx, MC_ENV);
    return area;
}

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    const f = filmArea(ctx);
    implement("film", {
        eject: (player) => f.eject(player),
        rewindRetry: (player) => f.rewindRetry(player),
        prune: (hours) => f.prune(hours),
    });
    ctx.on("after.playerSpawn", (/** @type {any} */ ev) => f.onSpawn(ev), "B");
    ctx.on("before.playerLeave", (/** @type {any} */ ev) => f.onLeave(ev), "B");
    ctx.on("after.entityDie", (/** @type {any} */ ev) => f.onDie(ev), "B");
    ctx.on("after.blockContainerOpened", (/** @type {any} */ ev) => f.onContainerOpened(ev), "B");
    ctx.every(SWEEP_TICKS, "B roll sweep", () => f.sweepTick(), 7);
    ctx.every(PENDING_TICKS, "B pending rewinds", () => f.pendingTick(), 27);
    ctx.every(ITEM_SWEEP_TICKS, "B item sweep", () => f.itemSweepTick(), 113);
    ctx.onWorldLoad("B film scan", () => f.rescanAll());
}

/** E2E only (tests/e2e/scripts/e2e_capture.js): the film area of this script instance. */
export const __filmTest = { area: () => area };
