// Film Camera — engine/frame_engine.js: area D, Photo Frames (spec §10; phase P5).
// Owner: the photo-frames agent (docs/engine-plan.md). A stub until then: install() registers nothing.
//
// D implements, with implement("frames", {...}): tap(player, press), onBreak(e), take(player, key, ident),
// adminTake(player, key).
// The index is ctx.frames (ONE core/frames.js state, loaded by ctx at world load); every change goes through
// core/frames.js commitFrame with D's FrameEnv (ctx.items.give for deliveries; dimension.spawnItem ONLY for the two
// drop exceptions of decisions 19 and 22). A full frame's tap opens ENGINE.viewer.openFrame(player, view).
// Events (ctx.on): before.playerBreakBlock (the full-frame break guard; A shares it), after.playerBreakBlock and
// after.blockExplode (the support check 1 tick later). Periodic: the poll (8 records per 40 ticks) with ctx.every.
// More files of D: engine/frame_*.js.

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    void ctx;
}
