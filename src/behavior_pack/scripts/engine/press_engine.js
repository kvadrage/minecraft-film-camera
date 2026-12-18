// Film Camera — engine/press_engine.js: every press of ours, routed once (spec §2 Presses, §8 opening, §10 taps,
// decision 16). No @minecraft/server import: the events come through ctx.on, the handlers are ENGINE functions
// (tests/unit/engine_press.test.mjs drives it with a fake ctx).
//
// Raw events (one subscription each, through the ctx dispatcher):
//   after.itemUse                    the air, the touch interact button, right click, LT
//   before.playerInteractWithBlock   a tap on a block (restricted mode: read + cancel only)
//   before.playerInteractWithEntity  a tap on an entity (restricted mode)
// For a held filmcam item (camera, exposed film, snapshots, handbook) core/press.js route() decides, synchronously
// inside the event: the debounce (session.deb), cancel (set here, before-events only), the action and the hint. It
// reads the viewfinder through the session: isRaised(session.vf) and sneakLowerTick(session.vf) — area A keeps
// session.vf (core/viewfinder.js VfState) current after every reducer step; that is the whole interface.
// The shot gap (v0.2, core/press.js SHOT_GAP_TICKS): session.shotAt is the tick of the player's last ACCEPTED shot —
// the capture area (engine/capture_area.js) stamps it when it takes a frame — and a shutter press within the gap is
// dropped here: no rewind retry, no reducer step, nothing shown; a block or entity tap is still cancelled.
// Our Darkroom Table and Photo Frame are also tapped empty-handed or with any other item (F28: real clients fire the
// before-event either way; §8 and §10 act on such taps): those go through ourBlockTap() below, with their own
// debounce (session.blockDeb is NOT core's, so a dye tap never swallows the camera's next press).
// Counted presses are dispatched with ctx.run (end of the same tick, normal mode) to the ENGINE handler of ROUTES,
// with a PressInfo built from what was read in the event. A counted camera press first retries a pending rewind
// (ENGINE.film.rewindRetry, spec §7 "the rewind is retried on every press") in its own try/catch: a failure there is
// logged (ctx.error) and the routed handler still runs — one area's bug never costs another area its press.
// Selection hints (spec §3, §13 item.*): selecting a filmcam item shows its one-line hint, once per kind per
// ITEM_HINT_TICKS per player (after.playerHotbarSelectedSlotChange), as a SOFT actionbar message: the viewfinder's
// status line (a raise right after the selection) or a job's progress line replaces it at once. The hint waits
// ITEM_HINT_DELAY_TICKS after the slot change (the retail walk: the vanilla item-name popup sits at the same height
// and the two overlapped; the re-walk: at 40 ticks the hint still overlapped the popup's fade, gone from ~2.8 s) and
// is shown only if that last selection's kind is still in the main hand, the camera is not raised, the item was not
// used meanwhile (that press had its own feedback — a refusal, a form — which the hint would cut short) and no other
// message holds the actionbar (a job's commit or the darkroom's 'wait' that came meanwhile: a newer message replaces a
// held one at once, core/actionbar.js — an earlier selection hint is no such message); a newer slot change replaces a
// waiting hint; a hint not shown uses no rate limit.

import { route, itemKind, newPress, ourBlockAction, HINT_VFRAME_REFUSED, HINT_VFRAME_SNAPSHOT, HINT_STORE_REFUSED } from "../core/press.js";
import { isRaised, sneakLowerTick } from "../core/viewfinder.js";
import { CAM_DP, FILM_DP, SNAP_DP, camFilmShot } from "../core/item_data.js";
import { ENGINE } from "./registry.js";

/**
 * @typedef {import("../core/press.js").Action} Action
 * @typedef {import("../core/press.js").ItemKind} ItemKind
 * @typedef {import("../core/press.js").RawPress} RawPress
 * @typedef {import("../core/press.js").Debounce} Debounce
 * @typedef {import("./registry.js").PressInfo} PressInfo
 * @typedef {{ id: string, kind: ItemKind, name: string, at: number }} PendingHint a selection hint waiting for its delay (at: the slot change's tick)
 */

/** Action → the ENGINE function it calls (area, name). Every press action of core/press.js has one. */
export const ROUTES = Object.freeze(/** @type {Readonly<Record<Action, readonly [string, string]>>} */ ({
    raise: Object.freeze(["viewfinder", "raise"]),
    menu: Object.freeze(["viewfinder", "menu"]),
    shutter: Object.freeze(["viewfinder", "shutter"]),
    negatives: Object.freeze(["viewer", "openNegatives"]),
    viewer: Object.freeze(["viewer", "openSnapshot"]),
    book: Object.freeze(["book", "open"]),
    table: Object.freeze(["darkroom", "open"]),
    frame: Object.freeze(["frames", "tap"]),
}));
/** A selection hint per item kind at most this often (spec §3: once per 60 s). */
export const ITEM_HINT_TICKS = 1200;
/**
 * The selection hint comes this long after the slot change: the vanilla item-name popup sits at the same height and is
 * gone from ~2.8 s (the re-walk 2026-12-13: at 40 ticks the hint overlapped its fade for ~0.5–0.8 s).
 */
export const ITEM_HINT_DELAY_TICKS = 60;
/** The selection hints' lang keys: filmcam.msg.item.<kind> (spec §13). */
const ITEM_HINT_KEY = "filmcam.msg.item.";
/** Sounds of the router's hints (spec §13: vframe.refused random.click 0.6; vframe.snapshot none). */
export const HINT_OPTS = Object.freeze({
    [HINT_VFRAME_REFUSED]: Object.freeze({ sound: "random.click", pitch: 0.6 }), [HINT_VFRAME_SNAPSHOT]: Object.freeze({}),
    [HINT_STORE_REFUSED]: Object.freeze({ sound: "random.click", pitch: 0.6 }),
});
/** The main property of each kind (PressInfo.data). */
const DATA_KEY = Object.freeze({ camera: CAM_DP, exposed: FILM_DP, snapshot: SNAP_DP, handbook: undefined });

/**
 * The slice of ctx this module uses.
 * @typedef {Object} PressCtx
 * @property {(name: string, fn: (...args: any[]) => void, tag?: string) => () => void} on
 * @property {(fn: () => void, tag?: string) => unknown} run
 * @property {(ticks: number, fn: () => void, tag?: string) => unknown} later
 * @property {() => number} now
 * @property {(player: any) => any} session
 * @property {(player: any) => boolean} valid
 * @property {{ mode(player: any): string | undefined, sneaking(player: any): boolean, sneakHeld?(player: any): boolean }} input
 * @property {{ selected(player: any): number, mainhand(player: any): any, typeOf(slot: any): string | undefined }} items
 * @property {(player: any, key: string, args?: any[], opts?: any) => void} msg
 * @property {(where: string, err: unknown) => void} error
 */

/** @param {any} src @param {string | undefined} key */
function readDP(src, key) {
    if (!key || !src) return undefined;
    try {
        const v = src.getDynamicProperty(key);
        return typeof v === "string" ? v : undefined;
    } catch {
        return undefined;
    }
}

/** @param {any} block */
function hasInventory(block) {
    try {
        return block.getComponent("minecraft:inventory") !== undefined;
    } catch {
        return false;
    }
}

/** @param {any} block */
function blockInfo(block) {
    let dimension = "";
    try {
        dimension = block.dimension.id;
    } catch { /* unreadable */ }
    return { typeId: block.typeId, location: { x: block.location.x, y: block.location.y, z: block.location.z }, dimension, ref: block };
}

/**
 * Install the press router (main.js, second after the queue).
 * @param {PressCtx} ctx
 */
export function install(ctx) {
    /**
     * Build the PressInfo (reads only: this runs inside the event).
     * @param {any} player @param {"use" | "block" | "entity"} source @param {any} ev @param {any} stack
     * @param {Action} action @param {ItemKind | null} kind @param {number} tick
     * @returns {PressInfo}
     */
    function pressInfo(player, source, ev, stack, action, kind, tick) {
        /** @type {PressInfo} */
        const p = {
            tick, source, action, kind, itemType: stack?.typeId ?? "",
            slot: ctx.items.selected(player), data: kind ? readDP(stack, DATA_KEY[kind]) : undefined,
            block: undefined, entity: undefined, sneaking: ctx.input.sneaking(player), inputMode: ctx.input.mode(player),
        };
        if (source === "block" && ev.block) p.block = { ...blockInfo(ev.block), face: ev.blockFace === undefined ? undefined : String(ev.blockFace) };
        if (source === "entity" && ev.target) {
            try {
                p.entity = { typeId: ev.target.typeId, id: ev.target.id, ref: ev.target };
            } catch { /* gone */ }
        }
        return p;
    }

    /**
     * The deferred half: hint, rewind retry, the ENGINE handler. Runs with ctx.run (normal mode).
     * @param {any} player @param {any} s the session @param {Action | null} action @param {string | null} hint
     * @param {boolean} hintOnce @param {PressInfo} press
     */
    function dispatch(player, s, action, hint, hintOnce, press) {
        if (!ctx.valid(player)) return;
        if (hint && !(hintOnce && s.once.has(hint))) {
            if (hintOnce) s.once.add(hint);
            try {
                ctx.msg(player, hint, [], /** @type {Record<string, any>} */ (HINT_OPTS)[hint] ?? {});
            } catch (e) {
                ctx.error("press hint", e);
            }
        }
        if (!action) return;
        if (press.kind === "camera") {
            // B's rewind retry is isolated: whatever it throws, the raise / shutter / menu / table / frame still runs
            try {
                ENGINE.film.rewindRetry(player);
            } catch (e) {
                ctx.error("press rewindRetry", e);
            }
        }
        const [area, name] = ROUTES[action];
        /** @type {any} */ (ENGINE)[area][name](player, press);
    }

    /**
     * A tap on our table or frame with something that is not a filmcam press item (an empty hand, a dye, a block):
     * cancel and act, with its own debounce. Sneaking with an item in hand passes to vanilla (place against it, as on
     * a chest). Returns true when handled.
     * @param {any} player @param {any} ev @param {any} stack @param {number} tick
     */
    function ourBlockTap(player, ev, stack, tick) {
        const action = ourBlockAction(ev.block?.typeId);
        if (!action) return false;
        const s = ctx.session(player);
        if (isRaised(s.vf)) return true; // the viewfinder's own guards decide (a raised player holds the camera)
        if (stack && ctx.input.sneaking(player)) return true;
        /** @type {Debounce} */
        const deb = s.blockDeb ?? { last: null };
        const d = newPress(deb, tick, ev.isFirstEvent === true);
        s.blockDeb = d.state;
        if (ev.cancel === true) return true; // another add-on cancelled it: ignored
        ev.cancel = true;
        if (!d.counts) return true;
        const press = pressInfo(player, "block", ev, stack, action, null, tick);
        ctx.run(() => dispatch(player, s, action, null, false, press), "press");
        return true;
    }

    /**
     * One raw event.
     * @param {any} player @param {"use" | "block" | "entity"} source @param {any} ev @param {any} stack
     */
    function handle(player, source, ev, stack) {
        const typeId = stack?.typeId;
        const kind = itemKind(typeId);
        const tick = ctx.now();
        if (!kind) {
            if (source === "block") ourBlockTap(player, ev, stack, tick);
            return;
        }
        const s = ctx.session(player);
        /** @type {RawPress} */
        const raw = {
            source, tick, item: typeId, raised: isRaised(s.vf), sneaking: ctx.input.sneaking(player),
            sneakHeld: ctx.input.sneakHeld?.(player) === true, sneakLowerTick: sneakLowerTick(s.vf), inputMode: ctx.input.mode(player),
        };
        if (source !== "use") raw.cancelled = ev.cancel === true;
        if (source === "block") {
            raw.isFirstEvent = ev.isFirstEvent === true;
            if (ev.block) raw.block = { typeId: ev.block.typeId, hasInventory: hasInventory(ev.block) };
        }
        if (source === "entity") {
            try {
                if (ev.target) raw.entity = { typeId: ev.target.typeId };
            } catch { /* gone */ }
        }
        if (kind === "camera") {
            raw.filmShot = camFilmShot(readDP(stack, CAM_DP));
            raw.lastShot = typeof s.shotAt === "number" ? s.shotAt : null; // the shot gap (the capture area's stamp)
        }
        const r = route(s.deb, raw);
        s.deb = r.state;
        if (r.cancel && source !== "use") ev.cancel = true;
        if (!r.counts || (!r.action && !r.hint)) return;
        const press = r.action ? pressInfo(player, source, ev, stack, r.action, kind, tick) : /** @type {PressInfo} */ (/** @type {unknown} */ ({ kind }));
        ctx.run(() => dispatch(player, s, r.action, r.hint, r.hintOnce, press), "press");
    }

    ctx.on("after.itemUse", (/** @type {any} */ ev) => handle(ev.source, "use", ev, ev.itemStack), "press");
    ctx.on("before.playerInteractWithBlock", (/** @type {any} */ ev) => handle(ev.player, "block", ev, ev.itemStack), "press");
    ctx.on("before.playerInteractWithEntity", (/** @type {any} */ ev) => handle(ev.player, "entity", ev, ev.itemStack), "press");
    /**
     * The selection hint waiting for its delay, per player id (one at most: the latest slot change). Every entry is
     * removed by its own timer unless a newer slot change replaced or cancelled it first.
     * @type {Map<string, PendingHint>}
     */
    const pendingHint = new Map();
    /** @param {any} s the session @param {ItemKind} kind @param {number} t */
    const hintedLately = (s, kind, t) => {
        const last = s.itemHintAt[kind];
        return last !== undefined && t >= last && t - last < ITEM_HINT_TICKS;
    };
    /**
     * Another message holds the player's actionbar (session.ab, core/actionbar.js: a message is held ≥ 60 ticks and a
     * newer one replaces it at once): B's 'Click! Frames left' or 'make room' at a commit, the darkroom's soft 'wait',
     * a refusal … — the hint must not cut it short. An earlier selection hint is no such message: the newer
     * selection's hint replaces it.
     * @param {any} s the session @param {number} t
     */
    const otherMessageHeld = (s, t) => {
        const m = s.ab?.msg;
        if (!m || !(t < m.until)) return false;
        const key = m.content?.translate;
        return !(typeof key === "string" && key.startsWith(ITEM_HINT_KEY));
    };
    /**
     * ITEM_HINT_DELAY_TICKS after the slot change (normal mode): the hint, if this is still the latest selection, the
     * player is here, the camera is not raised (its status line is the hint), no press of a filmcam item came since the
     * selection (session.deb.last: every raw press event), the main hand holds that kind and no other message holds the
     * actionbar.
     * @param {any} player @param {PendingHint} hint
     */
    function showItemHint(player, hint) {
        if (pendingHint.get(hint.id) !== hint) return; // a newer slot change replaced or cancelled it
        pendingHint.delete(hint.id);
        if (!ctx.valid(player)) return;
        const s = ctx.session(player);
        if (isRaised(s.vf)) return;
        if (typeof s.deb?.last === "number" && s.deb.last >= hint.at) return; // used since the selection
        if (itemKind(ctx.items.typeOf(ctx.items.mainhand(player))) !== hint.kind) return; // put away, dropped or moved
        const t = ctx.now();
        if (hintedLately(s, hint.kind, t)) return;
        if (otherMessageHeld(s, t)) return; // a job's commit, the darkroom's 'wait' … keeps the line
        s.itemHintAt[hint.kind] = t;
        ctx.msg(player, `${ITEM_HINT_KEY}${hint.kind}`, [{ translate: hint.name }], { soft: true });
    }
    ctx.on("after.playerHotbarSelectedSlotChange", (/** @type {any} */ ev) => {
        const player = ev.player;
        const id = String(player.id);
        pendingHint.delete(id); // every slot change ends the previous selection's wait
        const stack = ev.itemStack;
        const kind = itemKind(stack?.typeId);
        if (!kind || hintedLately(ctx.session(player), kind, ctx.now())) return;
        /** @type {PendingHint} */
        const hint = { id, kind, name: String(stack.localizationKey), at: ctx.now() };
        pendingHint.set(id, hint);
        ctx.later(ITEM_HINT_DELAY_TICKS, () => showItemHint(player, hint), "press hint");
    }, "press");
}
