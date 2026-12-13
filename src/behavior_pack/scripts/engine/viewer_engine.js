// Film Camera — engine/viewer_engine.js: area C, negatives and the snapshot viewer (spec §7 Negatives, §9; phase P5).
// Owner: the viewer-and-darkroom agent (docs/engine-plan.md). A stub until then: install() registers nothing.
//
// C implements, with implement("viewer", {...}): openNegatives(player, press), openSnapshot(player, press),
// openFrame(player, view), tierOf(player), cycleTier(player).
// The tiers fine / simple / text with the render cache (≥ 12 + 2 per open viewer, one new render per 10 ticks per
// player), [Picture: …] (stored in ctx.prefs "tier"), Details (core/caption.js with ctx.settings.get().captionCoords),
// negatives read from ctx.store (core/film_store.js readFrame / blankIndices; touchRoll = our own access).
// A frame's viewer ([Take the snapshot] first when view.canTake) calls ENGINE.frames.take(player, view.key, ident).
// Forms: scripts/forms.js (title + body + buttons only; the scripted player swaps the classes).
// More files of C: engine/viewer_*.js, engine/darkroom_*.js.

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    void ctx;
}
