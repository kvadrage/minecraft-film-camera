// Film Camera — engine/viewfinder_engine.js: area A, the viewfinder (spec §2, §3, §4 without telephoto, §5; phase P3).
// Owner: the viewfinder agent (docs/engine-plan.md). A stub until then: install() registers nothing.
//
// A implements, with implement("viewfinder", {...}) inside install():
//   raise(player, press)  shutter(player, press)  menu(player, press)  refreshStatus(player)  isRaised(player)
//   release(player)  fix(player)  status()
// A keeps ctx.session(player).vf = the core/viewfinder.js reducer state, replaced after EVERY step(): the press engine
// reads isRaised / sneakLowerTick from it inside before-events (that is the press ↔ viewfinder interface).
// A calls: ENGINE.capture.shutter (the reducer's shutter effect), ENGINE.film.rewindRetry (every lower), ENGINE.film.eject
// (menu), ENGINE.viewer.tierOf / cycleTier (menu [Picture: …]), ENGINE.book.openChapter(player, "camera") (menu [Help]).
// Events (ctx.on): input.button, after.playerSpawn, before.playerLeave, after.entityDie, after.entityHurt,
// before.entityHurt, before.playerBreakBlock (the raised guard; D shares it), after.playerHotbarSelectedSlotChange,
// after.entityItemDrop, after.playerDimensionChange, after.playerGameModeChange, after.playerInputModeChange,
// after.playerInputPermissionCategoryChange, settings.changed. Periodic: ctx.every (rings every 2 ticks, the raised loop
// every tick, the restoreIfStale watchdog every 20). Joystick / input mode / sneaking ONLY through ctx.input (E2E seams).
// More files of A: engine/viewfinder_*.js, engine/vf_*.js.

/** @param {import("./ctx.js").Ctx} ctx */
export function install(ctx) {
    void ctx;
}
