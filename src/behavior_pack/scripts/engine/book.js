// Film Camera — engine/book.js: area E, the Camera Handbook (spec §11; phase P5).
// Owner: the handbook-settings-commands agent (docs/engine-plan.md). A stub until then: install() registers nothing.
//
// E implements, with implement("book", {...}): open(player, press), openChapter(player, chapter).
// Pages from core/guide_content.js (GuideRules from the code's own tables), forms through scripts/forms.js, the settings
// page writing through ctx.settings.save (isAdmin re-checked before every write), the first operator's automatic book
// (once per world, world flag filmcam:book_given; honour ctx.seams.autoBook — the E2E turns it off) on after.playerSpawn,
// a full inventory → pending, retried every 40 ticks (ctx.every).
// More files of E: engine/book_*.js, engine/settings_*.js, engine/cmd_*.js (+ scripts/commands.js).

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    void ctx;
}
