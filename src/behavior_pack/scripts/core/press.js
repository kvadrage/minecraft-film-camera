// The press router (spec §2 "Presses", §10 taps, decision 16) — pure (no Minecraft imports), unit-tested in
// tests/unit/press.test.mjs. One router for every filmcam item a player can press with: the camera, the exposed film,
// the four snapshots and the handbook.
//
// Raw events, while holding one of them: world.afterEvents.itemUse ("use": air, the touch interact button, right
// click, LT) and world.beforeEvents.playerInteractWithBlock / playerInteractWithEntity ("block" / "entity").
// route() runs synchronously inside the before-event (it only reads the event and the player's flags); the engine
// sets ev.cancel from `cancel` and defers the `action` with system.run.
//
//  * An event while holding anything else is not a raw event: route() returns the debounce state unchanged.
//  * Debounce (newPress, the V-Cams rule): EVERY raw event updates the player's last-event tick, counted or not, so a
//    held button never re-arms (a raise and a shutter never come from one continuous hold, whatever the repeat rate,
//    R7). A press counts if isFirstEvent is true, or after ≥ DEBOUNCE_TICKS ticks with no raw event; never twice in
//    one tick (one tap can fire a block event and an itemUse in the same tick).
//  * An event another add-on already cancelled (ev.cancel true) is ignored: no cancel, no action (it still updates
//    the debounce timer: it is part of the same hold).
//  * Camera RAISED: block and entity interactions are ALWAYS cancelled. itemUse is the shutter, and so is a block or
//    entity tap, whatever the input (integration 2026-12-13, beta: the PS5's L2 and an iPad tap on something within
//    reach arrive as block / entity events, and dropping them on Touch made close-range shots impossible there —
//    while raised a tap has no other meaning). The debounce still allows one shutter per press.
//  * The shot gap (v0.2, the instant shutter): a shutter press less than SHOT_GAP_TICKS after the same player's last
//    ACCEPTED shot (RawPress.lastShot: the capture area stamps it when a frame is taken) is ignored silently — no
//    action, no hint; a block or entity tap is still cancelled. One rule for every shutter press: the block-tap path
//    counts every first-event tap and the Shoot button needs only 10 quiet ticks, so a child double-tapping an iPad took
//    two or three near-identical frames of a 12-frame roll. The winder of the shot just taken (9 ticks after it) is the
//    feedback. A refused press ('Camera busy', 'No film') starts no gap.
//  * IDLE, entity taps are never presses: no cancel, no action (trading, riding, leashing stay vanilla) — except an
//    armor stand or an allay (HIDDEN_STORE_ENTITIES) with an exposed film or a camera with shot frames: cancel +
//    HINT_STORE_REFUSED.
//  * IDLE, block taps:
//      our Darkroom Table or Photo Frame → cancel + that block's action (every press kind);
//      vanilla item frames (decision 16): exposed film, or a camera whose film holds shot frames (film.n ≥ 1) →
//        cancel + the refusal hint; a snapshot passes (icon only) with a one-time hint; a camera with no shot frame
//        and the handbook pass;
//      decorated pots and shelves (isHiddenStoreBlock): exposed film, or a camera with shot frames → cancel +
//        HINT_STORE_REFUSED; anything else → vanilla acts;
//      a vanilla interactive block (INTERACTIVE_V1, or a block with an inventory component) → no cancel, vanilla acts;
//      any other block → cancel, then act as in the air.
//  * In the air (or after that cancel): camera → the camera menu when sneaking with no live "lowered by Sneak" mark,
//    else raise; exposed film → negatives; snapshot → viewer; handbook → book. The mark (core/viewfinder.js
//    sneakLowerTick) is set by a Sneak lower and kept until the player's NEXT Sneak press: the touch Sneak button is a
//    toggle, so the tap that lowers also turns crouching on, and the client re-asserts isSneaking within 0.5 s (a script
//    can't clear it; retail walk 1.26.70.3). The old 20-tick window then sent every later Aim / Shoot to the menu.
//    Hold-to-sneak inputs (PS5 ○, keyboard Shift) get the menu from a new press, or with the Sneak BUTTON still held at
//    the press (sneakHeld, a controller or keyboard only: touch reports the button as a 1-tick pulse) — the mark is for
//    a crouch whose button is up. Without that, a PS5 guest holding ○ on the raised camera (it lowers) and pressing L2
//    while still holding re-raised it every time: each ○ on the raised camera renews the mark.
//  * A cancel never waits for the debounce (a repeat of a refused or our-block tap is cancelled too); actions and
//    hints happen only on counted presses.

import { isInteractiveV1 } from "../data/interactive_v1.js";

export const DEBOUNCE_TICKS = 10;
/**
 * The shot gap (v0.2): after an accepted shot the shutter takes no other press of that player for this many ticks
 * (0.6 s: past the winder, WINDER_DELAY_TICKS 9; three deliberate shots still fit into two seconds).
 */
export const SHOT_GAP_TICKS = 12;

export const ITEM_CAMERA = "filmcam:camera";
export const ITEM_EXPOSED = "filmcam:exposed_film";
export const ITEM_HANDBOOK = "filmcam:handbook";
export const SNAPSHOT_IDS = Object.freeze(["filmcam:snapshot_bw", "filmcam:snapshot_color", "filmcam:snapshot_night", "filmcam:snapshot_ir"]);
export const BLOCK_TABLE = "filmcam:darkroom_table";
export const BLOCK_FRAME = "filmcam:photo_frame";
export const VANILLA_FRAMES = Object.freeze(["minecraft:frame", "minecraft:glow_frame"]);
/**
 * Vanilla blocks and entities that take a held item where the sweep can't see it (F41/F42: decorated pots, shelves,
 * armor stands; review R12: an allay takes the held item into its hand): an exposed film or a camera with shot frames
 * there would look unseen and could be pruned at the cap (decision 24) — so they are refused like vanilla item frames
 * (integration 2026-12-13, extends decision 16).
 */
export const HIDDEN_STORE_ENTITIES = Object.freeze(["minecraft:armor_stand", "minecraft:allay"]);
/** @param {string | undefined} typeId */
export const isHiddenStoreBlock = (typeId) => typeId === "minecraft:decorated_pot" || (typeof typeId === "string" && typeId.startsWith("minecraft:") && typeId.endsWith("_shelf"));
export const HINT_STORE_REFUSED = "filmcam.msg.store.refused";
export const HINT_VFRAME_REFUSED = "filmcam.msg.vframe.refused";
export const HINT_VFRAME_SNAPSHOT = "filmcam.msg.vframe.snapshot";

/** @typedef {"camera" | "exposed" | "snapshot" | "handbook"} ItemKind */
/** @typedef {"use" | "block" | "entity"} Source */
/** @typedef {"raise" | "menu" | "shutter" | "negatives" | "viewer" | "book" | "table" | "frame"} Action */
/** @typedef {{last: number | null}} Debounce */
/**
 * @typedef {Object} RawPress
 * @property {Source} source
 * @property {number} tick system.currentTick
 * @property {string | undefined} item the held item's typeId
 * @property {boolean} [isFirstEvent] block / entity events only
 * @property {boolean} [cancelled] ev.cancel was already true (another add-on)
 * @property {boolean} raised the viewfinder is RAISED (core/viewfinder.js)
 * @property {boolean} [sneaking] player.isSneaking
 * @property {boolean} [sneakHeld] the Sneak BUTTON is held down now (inputInfo.getButtonState; read only off touch)
 * @property {number | null} [sneakLowerTick] viewfinder.sneakLowerTick(state): the live "lowered by Sneak" mark, or null
 * @property {string} [inputMode] inputInfo.lastInputModeUsed ("Touch", "KeyboardAndMouse", "Gamepad", "MotionController")
 * @property {{typeId: string, hasInventory?: boolean}} [block] the tapped block (block events)
 * @property {{typeId: string}} [entity] the tapped entity (entity events)
 * @property {number} [filmShot] the held camera's film.n (0 or undefined: no shot frame)
 * @property {number | null} [lastShot] the tick of this player's last accepted shot (the shot gap), else null / undefined
 */
/**
 * @typedef {Object} Route
 * @property {Debounce} state the new debounce state (store it whatever the verdict)
 * @property {boolean} counts the debounce verdict
 * @property {boolean} cancel set ev.cancel = true (before-events only)
 * @property {Action | null} action deferred with system.run
 * @property {string | null} hint an actionbar message key
 * @property {boolean} hintOnce show the hint only once per player (the engine keeps the flag)
 */

/**
 * The press kind of a held item, or null for anything the router doesn't handle.
 * @param {string | undefined} typeId
 * @returns {ItemKind | null}
 */
export function itemKind(typeId) {
    if (typeId === ITEM_CAMERA) return "camera";
    if (typeId === ITEM_EXPOSED) return "exposed";
    if (typeId === ITEM_HANDBOOK) return "handbook";
    if (typeId !== undefined && SNAPSHOT_IDS.includes(typeId)) return "snapshot";
    return null;
}

/** @returns {Debounce} */
export function debounceInit() {
    return { last: null };
}

/**
 * The debounce step (see the header). Never mutates `state`.
 * @param {Debounce} state
 * @param {number} tick
 * @param {boolean} [isFirstEvent]
 * @returns {{state: Debounce, counts: boolean}}
 */
export function newPress(state, tick, isFirstEvent) {
    const last = state.last;
    const quiet = last === null || tick - last >= DEBOUNCE_TICKS;
    const counts = last !== tick && (isFirstEvent === true || quiet);
    return { state: { last: tick }, counts };
}

/**
 * The shot gap: may a shutter press at `tick` take a frame? Not within SHOT_GAP_TICKS of the player's last accepted
 * shot (no shot yet, or a clock that went back: yes).
 * @param {number | null | undefined} lastShot the tick of the last accepted shot
 * @param {number} tick
 * @returns {boolean}
 */
export function shotGapOpen(lastShot, tick) {
    return typeof lastShot !== "number" || !Number.isFinite(lastShot) || tick < lastShot || tick - lastShot >= SHOT_GAP_TICKS;
}

/**
 * Our block's action, or null.
 * @param {string | undefined} typeId
 * @returns {"table" | "frame" | null}
 */
export function ourBlockAction(typeId) {
    return typeId === BLOCK_TABLE ? "table" : typeId === BLOCK_FRAME ? "frame" : null;
}

/** @param {string | undefined} typeId */
export const isVanillaFrame = (typeId) => typeId !== undefined && VANILLA_FRAMES.includes(typeId);

/**
 * Does vanilla act on a use of this block (the tap must not be cancelled)?
 * @param {{typeId: string, hasInventory?: boolean}} block
 * @returns {boolean}
 */
export function vanillaActs(block) {
    return block.hasInventory === true || isInteractiveV1(block.typeId);
}

/**
 * Sneak + Aim opens the camera menu — unless the crouch is the one a Sneak lower left on (a live mark, see the header)
 * and the Sneak button is not held down at the press.
 * @param {boolean | undefined} sneaking
 * @param {number | null | undefined} sneakLowerTick the live "lowered by Sneak" mark (null: none)
 * @param {boolean} [held] the Sneak button is held down now on a controller or keyboard (never trusted on touch)
 * @returns {boolean}
 */
export function menuPress(sneaking, sneakLowerTick, held = false) {
    return sneaking === true && (typeof sneakLowerTick !== "number" || held === true);
}

/**
 * A crosshair input (known and not Touch): where a held Sneak button can be read (menuPress; touch reports a 1-tick
 * pulse), and diagnostics — raised taps shoot on every input since 2026-12-13.
 * @param {string | undefined} mode
 */
export const isCrosshairInput = (mode) => typeof mode === "string" && mode.length > 0 && mode !== "Touch";

/**
 * The action of a press in the air (or on a plain block after its cancel), camera IDLE.
 * @param {ItemKind} kind
 * @param {RawPress} ev
 * @returns {Action}
 */
export function airAction(kind, ev) {
    switch (kind) {
        case "camera": return menuPress(ev.sneaking, ev.sneakLowerTick, ev.sneakHeld === true && isCrosshairInput(ev.inputMode)) ? "menu" : "raise";
        case "exposed": return "negatives";
        case "snapshot": return "viewer";
        default: return "book";
    }
}

/**
 * Route one raw event (see the header).
 * @param {Debounce} deb this player's debounce state
 * @param {RawPress} ev
 * @returns {Route}
 */
export function route(deb, ev) {
    const kind = itemKind(ev.item);
    // Not a filmcam press item: not a raw event at all (spec §2 counts only events made while holding one), so the
    // debounce state stays as it was — a block placed or another item used just before selecting the camera never
    // swallows the camera's first press.
    if (kind === null) return { state: deb, counts: false, cancel: false, action: null, hint: null, hintOnce: false };
    const d = newPress(deb, ev.tick, ev.isFirstEvent);
    /** @param {boolean} cancel @param {Action | null} action @param {string | null} [hint] @param {boolean} [hintOnce] @returns {Route} */
    const out = (cancel, action, hint = null, hintOnce = false) => ({
        state: d.state, counts: d.counts, cancel,
        action: d.counts ? action : null, hint: d.counts ? hint : null, hintOnce: d.counts && hint !== null && hintOnce,
    });
    if (ev.cancelled === true) return out(false, null);

    if (ev.raised) {
        // the shot gap: a press right after an accepted shot takes no second frame (still cancelled, still debounced)
        const shutter = kind === "camera" && shotGapOpen(ev.lastShot, ev.tick) ? "shutter" : null;
        if (ev.source === "use") return out(false, shutter);
        return out(true, shutter);
    }

    const holdsFrames = kind === "exposed" || (kind === "camera" && (ev.filmShot ?? 0) >= 1);
    if (ev.source === "entity") {
        if (holdsFrames && ev.entity !== undefined && HIDDEN_STORE_ENTITIES.includes(ev.entity.typeId)) return out(true, null, HINT_STORE_REFUSED);
        return out(false, null);
    }
    if (ev.source === "use") return out(false, airAction(kind, ev));

    const block = ev.block;
    if (block) {
        const ours = ourBlockAction(block.typeId);
        if (ours) return out(true, ours);
        if (isVanillaFrame(block.typeId)) {
            if (holdsFrames) return out(true, null, HINT_VFRAME_REFUSED);
            if (kind === "snapshot") return out(false, null, HINT_VFRAME_SNAPSHOT, true);
            return out(false, null);
        }
        if (holdsFrames && isHiddenStoreBlock(block.typeId)) return out(true, null, HINT_STORE_REFUSED);
        if (vanillaActs(block)) return out(false, null);
    }
    return out(true, airAction(kind, ev));
}
