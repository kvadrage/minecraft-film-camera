// Film Camera — engine/capture_engine.js: area B, capture (spec §6; phase P4).
// Owner: the capture-and-film agent (docs/engine-plan.md). A stub until then: install() registers nothing.
//
// B implements, with implement("capture", {...}): shutter(player, shot) — the §6 shutter after A's reducer said so:
// steps 0 (a full roll waiting → rewind retry), 0b (store room + the automatic prune), 1 (film loading), 2 (the snapshot
// reads of the shutter tick), 3 (sound at the head, fade, 'Click!'), 4 (ctx.queue.enqueue a "capture" job: reserve 1,
// data.roll set so the prune skips it). The job's handlers run core/capture_plan.js over B's Dimension adapter in the
// shared slice; finish() is the compare-and-set commit (store frame → roll record → camera data through
// ctx.items.updateCam → lore → 'Click! Frames left: k'), returning false while it retries a camera on the cursor.
// B calls ENGINE.viewfinder.refreshStatus after a commit or a film change. Events: after.weatherChange (world DP
// filmcam:wx). Uses ctx.visibleEntities (shared with A's thermal markers).
// More files of B: engine/capture_*.js, engine/film_*.js.

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    void ctx;
}
