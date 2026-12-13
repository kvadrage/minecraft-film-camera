// Film Camera — main.js: events, persistence, engine glue. Logic lives in pure modules (no Minecraft imports).
// Script API: @minecraft/server 2.8.0 (stable), server-ui 2.0.0, min_engine_version 1.26.30. 2.x runs this module before the world exists ("early
// execution"): subscribe to events and system.run* here, read the world only after worldLoad (init()).
import { world, system, PlayerPermissionLevel, CommandPermissionLevel } from "@minecraft/server";
import { registerCommands } from "./commands.js";
import { registerBlockComponents } from "./engine/blocks.js";
import { actionForm, show } from "./forms.js";
import { tr, lines, durationRaw, durationText, NS } from "./text.js";

export const VERSION = "0.1.1";
const LOG = "[FilmCamera]";
let ready = false;
let loadedAt = 0;

function init() {
    if (ready) return;
    // Fail closed: world reads throw before the world is loaded — never start half-initialised.
    try {
        world.getDynamicPropertyIds();
    } catch {
        return;
    }
    ready = true;
    loadedAt = system.currentTick;
    // tests/e2e/run.sh and tools/client-emu/scene.sh wait for this line
    console.log(`${LOG} v${VERSION} loaded`);
}

world.afterEvents.worldLoad.subscribe(() => init());
system.runInterval(() => {
    if (!ready) init();
}, 20);

/** Operator: the local world's host / a Realm's owner (Operator) or anyone with GameDirectors command rights. */
function isAdmin(player) {
    try {
        if (player.playerPermissionLevel === PlayerPermissionLevel.Operator) return true;
    } catch { /* not a player */ }
    try {
        return player.commandPermissionLevel >= CommandPermissionLevel.GameDirectors;
    } catch {
        return false;
    }
}

const uptime = () => Math.max(0, system.currentTick - loadedAt);
const statusText = () => `Film Camera v${VERSION}, running ${durationText(uptime())}`;

/** The status page — an example of a form: title + body + buttons only, text from the RP lang files. */
function openStatus(player) {
    if (!isAdmin(player)) return; // rights re-checked right before showing/changing anything
    const body = lines(tr(`${NS}.status.version`, VERSION), tr(`${NS}.status.uptime`, durationRaw(uptime())));
    show(actionForm(tr(`${NS}.status.title`), body, [{ text: tr(`${NS}.status.ok`) }]), player, (m) => console.warn(`${LOG} ${m}`));
}

function errorMessage(player, key) {
    try {
        player.sendMessage(tr(key));
    } catch { /* player left */ }
}

// Startup (before the world loads). The block components come FIRST, in their own try/catch: a block naming an
// unregistered custom component fails to load entirely (F16), so nothing else may stop their registration.
// Custom commands next (read-only callbacks: writes via system.run).
system.beforeEvents.startup.subscribe((ev) => {
    try {
        registerBlockComponents(ev.blockComponentRegistry, { log: (m) => console.warn(`${LOG} ${m}`) });
    } catch (e) {
        console.warn(`${LOG} block components not registered: ${e}`);
    }
    registerCommands(ev.customCommandRegistry, { isAdmin, statusText, openStatus, errorMessage });
});

// Exposed for the E2E test build only (tests/e2e). Not used by the game.
export const __internals = { isReady: () => ready, init, isAdmin, statusText, openStatus, VERSION };
