// Film Camera — engine/blocks.js: the custom block components (spec §1, §10).
// main.js calls registerBlockComponents FIRST in system.beforeEvents.startup, in its own try/catch, before the
// commands: a block naming an unregistered custom component fails to load entirely (F16).
//
// filmcam:photo_frame registers onBreak only. Real taps reach world.beforeEvents.playerInteractWithBlock on the frame
// with or without an item (S8, F28), so onPlayerInteract is not needed. onBreak fires, deferred, for every removal
// except a script setPermutation (F29): e.block is already the new block, brokenBlockPermutation holds the old states,
// entitySource names the player of a player's break. Until the frame engine exists (P5) it is a harmless stub: no
// world writes, nothing logged; P5 passes its handler as handlers.frameBreak.
//
// No @minecraft/server import: the registry comes in as a parameter (tests/unit/content.test.mjs registers into a fake
// one and compares the names with blocks/*.json).

/** The custom component of blocks/photo_frame.json (tools/gen-content.mjs FRAME_COMPONENT). */
export const PHOTO_FRAME_COMPONENT = "filmcam:photo_frame";

/** Every component name registered so far (the E2E tests read it). @type {string[]} */
export const REGISTERED_BLOCK_COMPONENTS = [];

/**
 * @typedef {{
 *   frameBreak?: (e: import("@minecraft/server").BlockComponentBlockBreakEvent) => void,
 *   log?: (message: string) => void,
 *   error?: (where: string, err: unknown) => void,
 * }} BlockHandlers
 *   error: where a throwing frameBreak goes (main.js: ctx.error — recorded, so the E2E fails the test); without it
 *   the failure is only logged.
 */

/**
 * Registers our custom block components. Throws what the registry throws (the caller logs it).
 * @param {import("@minecraft/server").BlockComponentRegistry} registry StartupEvent.blockComponentRegistry
 * @param {BlockHandlers} [handlers]
 * @returns {string[]} the names registered by this call
 */
export function registerBlockComponents(registry, handlers = {}) {
    const names = [];
    registry.registerCustomComponent(PHOTO_FRAME_COMPONENT, {
        onBreak(e) {
            const h = handlers.frameBreak;
            if (!h) return; // P2 stub: the frame engine (P5) owns removal
            try {
                h(e);
            } catch (err) {
                if (handlers.error) handlers.error("frames.onBreak", err);
                else handlers.log?.(`photo frame onBreak failed: ${err}`);
            }
        },
    });
    names.push(PHOTO_FRAME_COMPONENT);
    for (const n of names) if (!REGISTERED_BLOCK_COMPONENTS.includes(n)) REGISTERED_BLOCK_COMPONENTS.push(n);
    return names;
}
