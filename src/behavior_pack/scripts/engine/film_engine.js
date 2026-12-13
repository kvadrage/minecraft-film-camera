// Film Camera — engine/film_engine.js: area B, the film lifecycle and the world film store (spec §7; phase P4).
// Owner: the capture-and-film agent (docs/engine-plan.md). A stub until then: install() registers nothing.
//
// B implements, with implement("film", {...}): eject(player), rewindRetry(player), prune(hours).
// The store itself is ctx.store (ONE core/film_store.js state, loaded by ctx at world load); B owns the sightings
// (the 36-slot round-robin every 40 ticks, spawn / leave scans, item entities near players every 200 ticks and at a
// death location, opened containers), the pending-rewind set, the automatic prune at the cap, the store-full operator
// hint, the camera and film lore (ctx.items.writeCam / writeFilm render it from the data). Exposed films are created
// with ctx.items.newExposedFilm and delivered with ctx.items.give (never dropped: decision 14).
// Events (ctx.on): after.playerSpawn, before.playerLeave (reads only; defer the store writes), after.entityDie,
// after.blockContainerOpened. Periodic: ctx.every.
// More files of B: engine/capture_*.js, engine/film_*.js.

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    void ctx;
}
