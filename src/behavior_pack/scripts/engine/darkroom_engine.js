// Film Camera — engine/darkroom_engine.js: area C, the Darkroom Table (spec §8; phase P5).
// Owner: the viewer-and-darkroom agent (docs/engine-plan.md). A stub until then: install() registers nothing.
//
// C implements, with implement("darkroom", {...}): open(player, press) — the film choice, page D1, the change form,
// [View negatives] (C's own viewer), [Discard the film], without a film ENGINE.book.openChapter(player, "darkroom").
// [Develop …] re-validates and enqueues a "develop" job (ctx.queue.enqueue; data.roll set) whose step() develops rows
// in the shared slice; finish() is the commit (core/darkroom.js planCommit → consume → ctx.items.newSnapshot +
// ctx.items.give / replaceSlot → commitTail → ctx.items.writeFilm → film_store deleteFrames / deleteRoll on ctx.store).
// More files of C: engine/viewer_*.js, engine/darkroom_*.js.

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    void ctx;
}
