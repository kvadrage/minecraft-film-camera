// Film Camera — main.js: the wiring, once and for all (docs/engine-plan.md §3). Nobody edits this file after the
// foundation: areas fill their own engine/*.js files and are installed here in a fixed order.
// Script API: @minecraft/server 2.8.0 (stable), server-ui 2.0.0, min_engine_version 1.26.30. 2.x runs this module before
// the world exists ("early execution"): installs only subscribe (ctx.on), schedule (ctx.every) and replace their ENGINE
// stubs; the world is read only after worldLoad (ctx.init, fail closed, retried by ctx.tick every 20 ticks).
import { world, system } from "@minecraft/server";
import { ctx } from "./engine/ctx.js";
import { ENGINE, planStatus } from "./engine/registry.js";
import { registerBlockComponents } from "./engine/blocks.js";
import { registerCommands } from "./commands.js";
import * as queueEngine from "./engine/queue_engine.js";
import * as pressEngine from "./engine/press_engine.js";
import * as viewfinderEngine from "./engine/viewfinder_engine.js";
import * as filmEngine from "./engine/film_engine.js";
import * as captureEngine from "./engine/capture_engine.js";
import * as viewerEngine from "./engine/viewer_engine.js";
import * as darkroomEngine from "./engine/darkroom_engine.js";
import * as frameEngine from "./engine/frame_engine.js";
import * as settingsEngine from "./engine/settings_engine.js";
import * as bookEngine from "./engine/book.js";

export const VERSION = "0.2.0";
ctx.boot({ version: VERSION });

// The install order is the order of every event's handlers and every periodic task: the foundation's queue and press
// router first, then the areas in the order of a frame's life (view → film → capture → viewing → darkroom → frames →
// settings → handbook). An install that throws is logged; the others still run (that area stays on its stubs).
/** @type {[string, { install: (c: typeof ctx) => void }][]} */
const INSTALLS = [
    ["queue", queueEngine],
    ["press", pressEngine],
    ["viewfinder", viewfinderEngine],
    ["film", filmEngine],
    ["capture", captureEngine],
    ["viewer", viewerEngine],
    ["darkroom", darkroomEngine],
    ["frames", frameEngine],
    ["settings", settingsEngine],
    ["book", bookEngine],
];
for (const [name, mod] of INSTALLS) {
    try {
        mod.install(ctx);
    } catch (e) {
        ctx.error(`install ${name}`, e);
    }
}

world.afterEvents.worldLoad.subscribe(() => ctx.init());
system.runInterval(() => ctx.tick(), 1);

// Startup (before the world loads). The block components come FIRST, in their own try/catch: a block naming an
// unregistered custom component fails to load entirely (F16), so nothing else may stop their registration. The
// frame's onBreak goes to ENGINE.frames.onBreak at call time (area D replaces the stub); a throw there is a recorded
// ctx.error (the E2E fails the test that caused it), never only a log line. Custom commands next (read-only
// callbacks: writes via ctx.run).
system.beforeEvents.startup.subscribe((ev) => {
    try {
        registerBlockComponents(ev.blockComponentRegistry, {
            frameBreak: (e) => ENGINE.frames.onBreak(e),
            log: (m) => ctx.log(m),
            error: (where, err) => ctx.error(where, err),
        });
    } catch (e) {
        ctx.log(`block components not registered: ${e}`);
    }
    try {
        registerCommands(ev.customCommandRegistry, ctx);
    } catch (e) {
        ctx.log(`commands not registered: ${e}`);
    }
});

// Exposed for the E2E test build only (tests/e2e). Not used by the game.
export const __internals = {
    VERSION,
    ctx,
    ENGINE,
    planStatus,
    inject: ctx.inject,
    isReady: () => ctx.ready,
    isAdmin: (/** @type {import("@minecraft/server").Player} */ p) => ctx.isAdmin(p),
};
