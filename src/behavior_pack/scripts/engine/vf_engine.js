// Film Camera — engine/vf_engine.js: area A, the viewfinder (spec §2, §3, §4 without telephoto, §5; phase P3).
// The engine half of core/viewfinder.js: it reads the player, feeds the reducer events and executes the ordered effect
// lists it returns, each effect in its own try/catch. No @minecraft/server import: the forms and the MolangVariableMap
// come in through `platform` (engine/viewfinder_engine.js wires the real ones; tests/unit/engine_viewfinder.test.mjs
// passes fakes), every other call goes through ctx or the Player object itself.
//
//  * raise(player, press) — the deferred press handler: the held item is still a camera, canRaise (core/standing.js
//    over the location ring every online player gets every 2 ticks, the flags — v0.2: the game mode too, a creative
//    player may raise while flying — and the three locks read now), then the
//    reducer's raise: the write-ahead marker FIRST (core/marker.js), the camera id (first raise), locks, clearVelocity,
//    HUD hide (never TouchControls), first person, FOV of the zoom, the overlay title code, night vision (nv_policy),
//    thermal on, sounds, the control hint (then the status line: one actionbar line at a time), the first-raise chat
//    line (by the input mode). Refusals: one actionbar line with random.click 0.6 (a Spectator gets nothing).
//  * while raised (ctx.every 1): the joystick through ctx.input.movement (core/inputmap.js edges → zoom / mode), the
//    riding check every tick, the held-camera check every 5 ticks, the drift check every tick (a dimension change
//    first: its own exit, no 'you moved'), the NV reading every tick in a night mode
//    (any exit restores by it; the reducer polls on its 20-tick schedule), the title re-send every 100, the hint
//    expiry; thermal markers (engine/vf_thermal.js). A throw in one player's tick lowers that camera (reason "error")
//    and is logged; the other players go on.
//  * every exit is the reducer's lower = the marker's restore plan, then mode/zoom onto the camera found by its id,
//    the message, ENGINE.film.rewindRetry: Sneak, Jump, slot change, the camera dropped, damage, death (the death path
//    keeps the marker), moving, dimension, Spectator, riding, a foreign lock change, /filmcam:release, /filmcam:fix,
//    errors. Lock changes: our own setPermissionCategory calls fire playerInputPermissionCategoryChange too (BDS, the
//    next tick; F27 said none), so core lockChangeAction() decides from the marker and the current state, and never
//    drops one of our categories (a dropped one would stay locked after the restore).
//  * safety nets (core/marker.js restoreIfStale): playerSpawn at +2 (keep) and +40, the world-load scan (also after
//    /reload), a 20-tick watchdog over online players (it skips players whose spawn passes are still pending).
//  * the camera menu (Sneak + Aim on the lowered camera, spec §3): v0.2 [View frames] (the loaded film has shot
//    frames) → ENGINE.viewer.openCameraFrames (the menu again when it shows nothing), [Eject film] → ENGINE.film.eject,
//    [Mode: …], [Zoom: …] (the R5 fallback, on for the beta), [Picture: …] → ENGINE.viewer.cycleTier, [Help] →
//    ENGINE.book.openChapter(player, "camera"). Mode and zoom go onto the camera (the next raise uses them); every
//    camera write spreads the parsed data, so fields of other areas (v0.2 CamFilm.dev) are carried over. The body
//    is the film line ('Film: 3/12 ∙ <mode>') — always, when a film is loaded — plus one line while frames are still
//    being exposed and one while snapshots are being developed (menuJobs reads EVERY job of the work queue, in any
//    order): exactly then ENGINE.film.eject would answer 'Camera busy', so [Eject film] is left out and the line
//    says that the film can be ejected in a moment.
//  * guards while raised: the photographer's block breaks and attacks are cancelled (before-events: cancel only).
// Before-event handlers here only read, set ev.cancel and change memory (F28); everything else runs in normal mode.

import { ENGINE, implement } from "./registry.js";
import {
    CAMERA_ID, CAMERA_DP, step, initialState, isRaised as vfRaised, isNightMode, dueChecks, newCamId, modeStep, sneakLowerTick,
} from "../core/viewfinder.js";
import { MARKER_KEY, serializeMarker, restoreIfStale, fixPlan, spawnPasses, SPAWN_PASS_FINAL } from "../core/marker.js";
import { canRaise, refusalKey, ringsUpdate, ringsDrop, RING_EVERY } from "../core/standing.js";
import { joyInit, joyStep, zoomDelta, modeDelta } from "../core/inputmap.js";
import { zoomFov, zoomLadder, normalizeZoom } from "../core/zoom.js";
import { NV_EFFECT } from "../core/nv_policy.js";
import { VF_TITLE_OPTIONS, TITLE_CLEAR, TITLE_CLEAR_OPTIONS } from "../core/ui_codes.js";
import { modeName, zoomText } from "../core/caption.js";
import { parseCam, ITEM_FILM } from "../core/item_data.js";
import { shotGapOpen } from "../core/press.js";
import { tr, lines } from "../text.js";
import { createThermal } from "./vf_thermal.js";

/** R5 fallback (spec §3), ON for the beta (the PS5 stick and the keyboard under the Movement lock are unverified): the
 * camera menu offers [Zoom: …] next to [Mode: …], both stored on the camera, and a raise keeps the stored zoom. */
export const MENU_ZOOM = true;
/** R1 fallback (owner, 2026-12-12: only if the touch Aim button hides while raised): Sneak takes the picture at the pose
 * of that tick and then lowers; Jump lowers. A build constant, default off. */
export const SNEAK_SHOOTS = false;
/** The control hint shows this long (instead of the status line) after a raise or an input-mode change. */
export const HINT_TICKS = 200;
export const WATCHDOG_TICKS = 20;
export const SOUND_REFUSE = "random.click";
export const REFUSE_PITCH = 0.6;
export const SOUND_MENU = "item.book.page_turn";
/** Vanilla control names (each language uses the game's own words, spec §3). */
export const SNEAK_KEY = "hudScreen.tooltip.basic.sneak";
export const JUMP_KEY = "hudScreen.tooltip.basic.jump";
export const MENU_ROUNDS_MAX = 20;
const FIRST_PERSON = "minecraft:first_person";
const HUD_HIDE = 0; // HudVisibility.Hide
const HUD_RESET = 1; // HudVisibility.Reset
const EASE_LINEAR = "Linear"; // EasingType.Linear
/**
 * The picture tiers the camera menu's [Picture: …] label knows (v0.2: fine and text — the simple tier is retired; the
 * button's cycle is the viewers' own, ENGINE.viewer.cycleTier: fine → text → fine, engine/viewer_pages.js TIERS).
 */
const TIERS = Object.freeze(["fine", "text"]);
/** v0.1's retired tier (a value an older build stored) reads as this one, as in the viewers (effectiveTier). */
const RETIRED_TIER = "fine";

/**
 * @typedef {import("../core/viewfinder.js").VfState} VfState
 * @typedef {import("../core/viewfinder.js").VfEvent} VfEvent
 * @typedef {import("../core/viewfinder.js").Effect} Effect
 * @typedef {import("../core/marker.js").RestoreStep} RestoreStep
 * @typedef {import("../core/standing.js").Sample} Sample
 * @typedef {import("../core/nv_policy.js").NvReading} NvReading
 * @typedef {Object} VfPlatform
 * @property {(form: any, player: any, log?: (m: string) => void) => Promise<any>} show forms.js show
 * @property {(title: any, body: any, buttons: { text: any, icon?: string }[]) => any} actionForm forms.js actionForm
 * @property {(rgb: readonly number[], size: number) => any} molang a MolangVariableMap for the heat particle
 * @property {() => number} [rng] values in [0, 1) (camera ids, marker jitter); Math.random by default
 * @property {readonly string[]} [notVisibleTypes] entity types a camera never sees (ctx.js NOT_VISIBLE_TYPES)
 */

/**
 * For the E2E build only (tests/e2e/scripts/e2e_viewfinder.js): a trace of the effects executed, while traceOn.
 * Each entry: { player, op, tick, ok, arg } (arg: the FOV, the title code, the category, …).
 */
export const __vf = {
    traceOn: false,
    /** @type {{ player: string, op: string, tick: number, ok: boolean, arg?: any }[]} */
    trace: [],
    /** @type {any} the running engine (set by createViewfinder) */
    engine: null,
};

/**
 * v0.2: the camera's loaded film has shot frames — the camera menu offers [View frames] (ENGINE.viewer.openCameraFrames).
 * @param {any} cam core/item_data.js CamData (null: unreadable)
 * @returns {boolean}
 */
export function hasShotFrames(cam) {
    const n = cam?.film?.n;
    return typeof n === "number" && n > 0;
}

/**
 * v0.2 (the instant shutter; the Darkroom Table with the camera in hand): what the work queue holds that keeps a
 * loaded film in its camera. While any of it is there ENGINE.film.eject answers 'Camera busy' (engine/film_area.js:
 * the player has a job, or the roll's rewind waits for its captures and for its development in the camera) — so the
 * camera menu leaves [Eject film] out and says why, one line per kind:
 *  - exposing: the capture jobs of the loaded roll, whoever pressed the shutter (a camera handed over still has its
 *    frames in the queue), and the player's own captures of another roll (their other camera);
 *  - developing: the player's own develop job (the table runs one per player: this film's frames with the camera in
 *    hand, or an Exposed Film of theirs) and anyone's development of this roll IN a camera (job.data.camId).
 * EVERY job is read and none is looked for at a place: which job is active, which waits and which was set aside for
 * another says nothing here (the menu used to read the player's first job alone — with a development ahead of a
 * capture, or behind one, it told half of it or nothing).
 * @param {readonly any[] | null | undefined} jobs ctx.queue.jobs(): core/queue.js Jobs in any order
 * @param {string} playerId the player the menu is for
 * @param {string | undefined} roll the loaded film's roll (undefined: no film)
 * @returns {{ exposing: number, developing: number, held: boolean }} held: [Eject film] would be refused now
 */
export function menuJobs(jobs, playerId, roll) {
    let exposing = 0, developing = 0, other = 0;
    for (const j of jobs ?? []) {
        if (!j) continue;
        const mine = String(j.playerId) === String(playerId);
        const ofRoll = roll !== undefined && j.data?.roll === roll;
        if (j.kind === "capture") {
            if (mine || ofRoll) exposing++;
        } else if (j.kind === "develop") {
            if (mine || (ofRoll && !!j.data?.camId)) developing++;
        } else if (mine) other++;
    }
    return { exposing, developing, held: exposing + developing + other > 0 };
}

/** @param {Effect | RestoreStep} e */
function traceArg(e) {
    const o = /** @type {any} */ (e);
    return o.fov ?? o.code ?? o.category ?? o.elements ?? o.id ?? o.key ?? o.duration ?? o.on ?? o.mode ?? o.camId ?? o.marker?.t;
}

/**
 * The viewfinder engine of area A.
 * @param {any} ctx engine/ctx.js (or a fake with the same members)
 * @param {VfPlatform} platform
 */
export function createViewfinder(ctx, platform) {
    const rng = platform.rng ?? Math.random;
    /** The location ring of every online player (core/standing.js), sampled every RING_EVERY ticks. @type {Map<string, Sample[]>} */
    const rings = new Map();
    /** Ids of the players whose camera is raised (fast paths for the busy before-events). @type {Set<string>} */
    const raisedIds = new Set();
    const thermal = createThermal(ctx, { molang: platform.molang, rng, notVisibleTypes: platform.notVisibleTypes }, (s) => (vfRaised(s.vf) && s.vf.mode === "thermal" ? { vfov: zoomFov(s.vf.zoom) } : null));

    // ── readings ────────────────────────────────────────────────────────────────
    /** @param {any} p */
    const dimId = (p) => {
        try {
            return String(p.dimension.id);
        } catch {
            return "";
        }
    };
    /** @param {any} p */
    const placeOf = (p) => {
        const l = p.location;
        return { x: l.x, y: l.y, z: l.z, dim: dimId(p) };
    };
    /** getEffect('night_vision') as a core reading (null: none). @param {any} p @returns {NvReading | null} */
    function nvReading(p) {
        try {
            const e = p.getEffect(NV_EFFECT);
            return e ? { duration: e.duration, amplifier: e.amplifier } : null;
        } catch {
            return null;
        }
    }
    /** @param {any} p */
    function healthOf(p) {
        try {
            const h = p.getComponent("minecraft:health");
            return h ? h.currentValue : 1;
        } catch {
            return 1;
        }
    }
    /** @param {any} p */
    function isRiding(p) {
        try {
            return p.getComponent("minecraft:riding") !== undefined;
        } catch {
            return false;
        }
    }
    /** The category's state now, or undefined when it can't be read. @param {any} p @param {number} category @returns {boolean | undefined} */
    function lockState(p, category) {
        try {
            return p.inputPermissions.isPermissionCategoryEnabled(category) === true;
        } catch {
            return undefined;
        }
    }
    /** @param {any} p @param {number} category */
    const lockEnabled = (p, category) => lockState(p, category) === true;
    /** @param {any} p @returns {number[]} */
    function hiddenHud(p) {
        try {
            return [...p.onScreenDisplay.getHiddenHudElements()];
        } catch {
            return [];
        }
    }
    /** @param {any} p */
    const readMarker = (p) => {
        try {
            return p.getDynamicProperty(MARKER_KEY);
        } catch {
            return undefined;
        }
    };
    /** Everything canRaise reads, in this tick (core/standing.js RaiseInput). @param {any} p @param {number} now */
    function raiseInput(p, now) {
        const flag = (/** @type {() => unknown} */ f) => {
            try {
                return f() === true;
            } catch {
                return false;
            }
        };
        /** @type {string | undefined} */
        let eyeBlockId;
        let eyeWaterlogged = false;
        try {
            const b = p.dimension.getBlock(p.getHeadLocation());
            if (b) {
                eyeBlockId = b.typeId;
                eyeWaterlogged = b.isWaterlogged === true;
            }
        } catch { /* unknown */ }
        return {
            now, ring: rings.get(p.id), location: placeOf(p),
            isOnGround: flag(() => p.isOnGround), isSprinting: flag(() => p.isSprinting), isFlying: flag(() => p.isFlying),
            isGliding: flag(() => p.isGliding), isSwimming: flag(() => p.isSwimming), isInWater: flag(() => p.isInWater),
            isClimbing: flag(() => p.isClimbing), isSleeping: flag(() => p.isSleeping),
            // v0.2 (owner wish 2): a flying player may raise in Creative (core supported(); an unreadable game mode refuses)
            riding: isRiding(p), spectator: ctx.isSpectator(p), creative: flag(() => ctx.isCreative(p)), eyeBlockId, eyeWaterlogged,
            enabled: { movement: lockEnabled(p, 2), jump: lockEnabled(p, 6), sneak: lockEnabled(p, 5) },
        };
    }
    /** Telephoto ladder allowed: shipped (FEATURES, P10) and the world setting on. @param {any} [values] */
    function teleAllowed(values) {
        const v = values ?? ctx.settings.get();
        return ctx.settings.features?.telephoto === true && v?.telephoto === true;
    }

    // ── the status line ─────────────────────────────────────────────────────────
    /**
     * The control hint for the player's input (spec §3: actions, not face buttons; vanilla Sneak / Jump words). Touch is
     * taught Jump to lower: the touch Sneak button is a toggle, so a Sneak-lower leaves the player crouched (retail
     * walk; Sneak still lowers).
     * @param {any} p
     */
    function hintFor(p) {
        if (SNEAK_SHOOTS) return tr("filmcam.vf.hint.sneak_shoots", tr(SNEAK_KEY), tr(JUMP_KEY));
        const m = ctx.input.mode(p);
        if (m === "KeyboardAndMouse") return tr("filmcam.msg.hint.keyboard");
        if (m === "Gamepad" || m === "MotionController") return tr("filmcam.msg.hint.controller", tr(SNEAK_KEY));
        return tr("filmcam.msg.hint.touch", tr(JUMP_KEY));
    }
    /**
     * The first-raise chat line for the player's input, picked like hintFor: the camera menu is Sneak + Use on a
     * controller, Shift + right click on a keyboard, Sneak + Aim / Shoot on touch (a controller has no Aim / Shoot).
     * @param {any} p @returns {{ key: string, args: any[] }}
     */
    function firstHintFor(p) {
        const m = ctx.input.mode(p);
        if (m === "Gamepad" || m === "MotionController") return { key: "filmcam.vf.hint.first_controller", args: [tr(SNEAK_KEY)] };
        if (m === "KeyboardAndMouse") return { key: "filmcam.vf.hint.first_keyboard", args: [] };
        return { key: "filmcam.msg.hint.first", args: [tr(SNEAK_KEY)] };
    }
    /** A Film Roll anywhere in the inventory (the first shot loads it; spec §6). @param {any} p */
    function hasRoll(p) {
        try {
            return ctx.items.findIndex(p, ITEM_FILM) >= 0;
        } catch {
            return false;
        }
    }
    /**
     * The status line 'Night view ∙ 1.5× ∙ Film: 3/12'; with no film loaded 'Film: ready' when a Film Roll is in the
     * inventory (the walk: 'No film' before the first shot read as if the roll were missing), else 'No film'.
     * @param {any} p @param {any} s
     */
    function statusContent(p, s) {
        const vf = s.vf;
        const cam = ctx.items.readCam(ctx.items.mainhand(p));
        const f = cam?.film;
        if (f) return tr("filmcam.msg.vf.status", modeName(vf.mode), zoomText(vf.zoom), String(f.n), String(f.cap));
        return tr(hasRoll(p) ? "filmcam.vf.status_ready" : "filmcam.msg.vf.status_nofilm", modeName(vf.mode), zoomText(vf.zoom));
    }
    /**
     * Render A's actionbar line while raised — ONE line at a time (retail touch: a second line sat half under the
     * Aim / Shoot button): hint true (a raise, an input-mode change) shows the control hint alone for HINT_TICKS; any
     * other render (a zoom, mode or film change, the hint's expiry) ends the hint at once and shows the status alone.
     * @param {any} p @param {any} s @param {boolean} hint
     */
    function renderStatus(p, s, hint) {
        if (!vfRaised(s.vf)) return;
        s.a.hintUntil = hint ? ctx.now() + HINT_TICKS : 0;
        ctx.actionbar.status(p, hint ? hintFor(p) : statusContent(p, s));
    }

    // ── the effect executor ─────────────────────────────────────────────────────
    /**
     * One effect (core/viewfinder.js header, core/marker.js restore steps).
     * @param {any} p @param {any} s @param {Effect | RestoreStep} e @param {any} ev the event (cancel)
     */
    function run1(p, s, e, ev) {
        switch (e.op) {
            case "markerWrite": p.setDynamicProperty(MARKER_KEY, serializeMarker(e.marker)); break;
            case "markerDelete": p.setDynamicProperty(MARKER_KEY, undefined); break;
            case "cameraInit": {
                const slot = ctx.items.mainhand(p);
                if (slot) ctx.items.updateCam(slot, (/** @type {any} */ c) => (c.id ? null : { ...c, id: e.camId }));
                break;
            }
            case "lock": p.inputPermissions.setPermissionCategory(e.category, false); break;
            case "unlock": p.inputPermissions.setPermissionCategory(e.category, true); break;
            case "clearVelocity": p.clearVelocity(); break;
            case "hudHide": p.onScreenDisplay.setHudVisibility(HUD_HIDE, e.elements); break;
            case "hudReset": p.onScreenDisplay.setHudVisibility(HUD_RESET, e.elements); break;
            case "firstPerson": p.camera.setCamera(FIRST_PERSON); break;
            case "camClear": p.camera.clear(); break;
            case "setFov": p.camera.setFov({ fov: e.fov, easeOptions: { easeTime: e.ease, easeType: EASE_LINEAR } }); break;
            case "fovClear":
                try {
                    p.camera.setFov(); // F26: no argument = the FOV clear /camera fov_clear sends
                } catch {
                    p.runCommand(e.fallback);
                }
                break;
            case "title": p.onScreenDisplay.setTitle(e.code, VF_TITLE_OPTIONS); break;
            case "titleClear": p.onScreenDisplay.setTitle(TITLE_CLEAR, TITLE_CLEAR_OPTIONS); break;
            case "nvAdd": p.addEffect(NV_EFFECT, e.duration, { amplifier: e.amplifier, showParticles: e.showParticles }); break;
            case "nvRemove": p.removeEffect(NV_EFFECT); break;
            case "thermal":
                if (e.on) thermal.start(p);
                else thermal.stop(p.id);
                break;
            case "tele":
            case "teleEnd":
                break; // telephoto (P10) is not shipped: FEATURES.telephoto is false, the ladder never reaches 4× / 8×
            case "sound": {
                const pitch = /** @type {{ pitch?: number }} */ (e).pitch;
                ctx.sound(p, e.id, pitch === undefined ? {} : { pitch });
                break;
            }
            case "status": renderStatus(p, s, e.hint === true); break;
            case "message": ctx.msg(p, e.key); break;
            case "firstHint": {
                const h = firstHintFor(p);
                ctx.chat(p, h.key, h.args);
                ctx.prefs.set(p, "seen", true);
                break;
            }
            case "shutter":
                ENGINE.capture.shutter(p, { tick: ctx.now(), mode: e.mode, zoom: e.zoom, vfov: zoomFov(e.zoom), tele: false });
                break;
            case "cameraWrite": {
                const found = ctx.items.findCamera(p, e.camId);
                if (found) ctx.items.updateCam(found.slot, (/** @type {any} */ c) => (c.mode === e.mode && c.zoom === e.zoom ? null : { ...c, mode: e.mode, zoom: e.zoom }));
                break;
            }
            case "rewindRetry": ENGINE.film.rewindRetry(p); break;
            case "cancel":
                if (ev) ev.cancel = true;
                break;
            default:
                break;
        }
    }
    /**
     * Execute effects in order, each in its own try/catch (a failure is a ctx.error; the rest still run). Nothing runs
     * for a player who is no longer valid (left) except the synchronous `cancel`.
     * @param {any} p @param {any} s @param {(Effect | RestoreStep)[]} effects @param {any} [ev]
     */
    function exec(p, s, effects, ev) {
        const valid = ctx.valid(p);
        for (const e of effects) {
            if (!valid && e.op !== "cancel") continue;
            let ok = true;
            try {
                run1(p, s, e, ev);
            } catch (err) {
                ok = false;
                ctx.error(`viewfinder ${e.op}`, err);
            }
            if (__vf.traceOn) {
                __vf.trace.push({ player: s?.name ?? p?.name, op: e.op, tick: ctx.now(), ok, arg: traceArg(e) });
                if (__vf.trace.length > 2000) __vf.trace.splice(0, 500);
            }
        }
    }
    /**
     * Step the reducer, replace session.vf (the press engine reads it inside before-events), then run the effects.
     * @param {any} p @param {any} s @param {VfEvent} ev @param {any} [native] the native event (guards: cancel)
     */
    function stepVf(p, s, ev, native) {
        const was = vfRaised(s.vf);
        const out = step(s.vf, ev);
        s.vf = out.state;
        const now = vfRaised(s.vf);
        if (now) raisedIds.add(s.id);
        else raisedIds.delete(s.id);
        if (!was && now) s.a.joy = joyInit(); // a fresh detector starts disarmed: a stick pushed at the raise does nothing
        if (was && !now && __vf.traceOn) {
            // which path lowered it, "<event type>:<reason>" (the E2E tells a slot-change event from the 5-tick held check)
            const why = /** @type {any} */ (s.vf).why ?? "";
            __vf.trace.push({ player: s?.name ?? p?.name, op: "lowered", tick: ctx.now(), ok: true, arg: `${ev.type}:${why}` });
        }
        exec(p, s, out.effects, native);
        if (was && !now) afterLower(p, s);
        return out;
    }
    /** The in-memory leftovers of a lower (the status line is A's: cleared; the client fades the last line). @param {any} p @param {any} s */
    function afterLower(p, s) {
        s.a.hintUntil = 0;
        s.a.joy = joyInit();
        thermal.stop(s.id);
        try {
            ctx.actionbar.status(p, null);
        } catch (e) {
            ctx.error("viewfinder status clear", e);
        }
    }
    /** Lower with a reason, never throwing (the exception net). @param {any} p @param {any} s @param {any} reason */
    function safeExit(p, s, reason) {
        try {
            stepVf(p, s, { type: "exit", tick: ctx.now(), reason, nv: ctx.valid(p) ? nvReading(p) : null });
        } catch (e) {
            ctx.error("viewfinder exit", e);
            s.vf = initialState();
            raisedIds.delete(s.id);
            thermal.stop(s.id);
        }
    }
    /** The raised session of a player id, or null. @param {string} id */
    function raisedSession(id) {
        if (!raisedIds.has(id)) return null;
        const s = ctx.sessionOf(id);
        if (!s || !vfRaised(s.vf)) {
            raisedIds.delete(id);
            return null;
        }
        return s;
    }
    /** @param {any} e @returns {string | undefined} */
    const idOf = (e) => {
        try {
            return e?.id;
        } catch {
            return undefined;
        }
    };

    // ── the ENGINE functions ────────────────────────────────────────────────────
    /** @param {any} p @param {import("../core/standing.js").Refusal | null} reason */
    function refuse(p, reason) {
        const key = refusalKey(reason);
        if (key) ctx.msg(p, key, [], { sound: SOUND_REFUSE, pitch: REFUSE_PITCH });
    }
    /** A counted camera press while lowered (deferred, normal mode). @param {any} p @param {any} [press] */
    function raise(p, press) {
        void press;
        if (!ctx.valid(p)) return;
        const s = ctx.session(p);
        if (vfRaised(s.vf)) return;
        const slot = ctx.items.mainhand(p);
        if (ctx.items.typeOf(slot) !== CAMERA_ID) return; // the slot changed before this end-of-tick handler
        const now = ctx.now();
        const input = raiseInput(p, now);
        const r = canRaise(input);
        if (!r.ok) return refuse(p, r.reason);
        const cam = ctx.items.readCam(slot);
        if (!cam) return refuse(p, "locked"); // unreadable camera data (another version): never overwritten
        const camIdNew = !cam.id;
        stepVf(p, s, {
            type: "raise", tick: now, camId: cam.id || newCamId(rng), camIdNew, mode: cam.mode, zoom: cam.zoom, keepZoom: MENU_ZOOM,
            tele: teleAllowed(), anchor: input.location, locksEnabled: input.enabled, hiddenHud: hiddenHud(p), nv: nvReading(p),
            firstEver: ctx.prefs.get(p, "seen") !== true,
        });
    }
    /** A counted press while raised: the reducer's shutter (guarded 10 ticks after the raise). @param {any} p @param {any} [press] */
    function shutter(p, press) {
        void press;
        const s = raisedSession(idOf(p) ?? "");
        if (!s || !ctx.valid(p)) return;
        stepVf(p, s, { type: "shutter", tick: ctx.now() });
    }
    /** B after a film load, commit, rewind or eject: re-render the status line now (no-op when lowered). @param {any} p */
    function refreshStatus(p) {
        const s = raisedSession(idOf(p) ?? "");
        if (!s || !ctx.valid(p)) return;
        stepVf(p, s, { type: "film", tick: ctx.now() });
    }
    /** @param {any} p */
    const isRaisedP = (p) => raisedSession(idOf(p) ?? "") !== null;
    /** /filmcam:release: lower (restore); true if it was raised. @param {any} p */
    function release(p) {
        const s = raisedSession(idOf(p) ?? "");
        if (!s) return false;
        safeExit(p, s, "release");
        return true;
    }
    /**
     * /filmcam:fix for the caller (normal mode): exactly restore(marker) — a live session lowers, else the stored
     * marker is restored, else only our title code is cleared. Never resets anything else.
     * @param {any} p
     * @returns {"session" | "marker" | "title"}
     */
    function fix(p) {
        const s = ctx.session(p);
        if (vfRaised(s.vf)) {
            safeExit(p, s, "fix");
            return "session";
        }
        const raw = readMarker(p);
        exec(p, s, fixPlan(raw, nvReading(p), ctx.now()));
        return raw === undefined || raw === null ? "title" : "marker";
    }
    /** /filmcam:status. */
    function status() {
        /** @type {string[]} */
        const names = [];
        for (const id of [...raisedIds]) {
            const s = raisedSession(id);
            if (s) names.push(s.name);
        }
        return { raised: names.length, names, particlesPerSecond: thermal.particlesPerSecond() };
    }

    // ── the camera menu (spec §3) ────────────────────────────────────────────────
    /** @param {number} z the camera's stored zoom → the next one, wrapping at the top (1 → 1.5 → 2 → 1) */
    function nextZoom(z) {
        const ladder = zoomLadder(teleAllowed());
        const i = ladder.indexOf(normalizeZoom(z, teleAllowed()));
        return ladder[(i + 1) % ladder.length];
    }
    /**
     * The work queue's hold on the film of a camera (menuJobs), read now: every job, the player's and the roll's. A
     * queue that can't be read holds nothing (ENGINE.film.eject asks it again itself).
     * @param {any} p @param {any} cam
     */
    function queueHold(p, cam) {
        let jobs;
        try {
            jobs = ctx.queue.jobs();
        } catch {
            jobs = [];
        }
        return menuJobs(jobs, p.id, cam.film?.roll);
    }
    /** What the menu shows, read now (null: no camera in the hand). @param {any} p */
    function menuState(p) {
        const slotIndex = ctx.items.selected(p);
        const slot = ctx.items.mainhand(p);
        if (ctx.items.typeOf(slot) !== CAMERA_ID) return null;
        const cam = ctx.items.readCam(slot);
        if (!cam) return null;
        return { slotIndex, cam, hold: queueHold(p, cam) };
    }
    /**
     * The menu page. With a film loaded the body starts with 'Film: 3/12 ∙ <mode>' — always: the 'still being exposed'
     * line used to take its place — then one line while frames are still being exposed and one while snapshots are being
     * developed (menuJobs), each saying that the film can be ejected in a moment: [Eject film] is left out exactly then.
     * With no film loaded the body reads 'Film: ready ∙ <mode>' when a Film Roll is in the inventory, like the status
     * line (hasRoll; the re-walk: 'No film' while a roll was there read as if it were missing), else 'No film' — and
     * nothing about the queue: there is no film to eject.
     * @param {any} p @param {{ cam: any, hold: { exposing: number, developing: number, held: boolean } }} v
     */
    function menuForm(p, v) {
        const { cam, hold } = v;
        /** @type {any} */
        let body;
        if (cam.film) {
            const film = tr("filmcam.msg.menu.film", String(cam.film.n), String(cam.film.cap), modeName(cam.mode));
            const notes = [];
            if (hold.exposing > 0) notes.push(tr("filmcam.msg.menu.exposing"));
            if (hold.developing > 0) notes.push(tr("filmcam.vf.menu_developing"));
            body = notes.length ? lines(film, ...notes) : film;
        } else body = tr(hasRoll(p) ? "filmcam.vf.menu_ready" : "filmcam.msg.menu.nofilm", modeName(cam.mode));
        /** @type {string[]} */
        const ids = [];
        /** @type {{ text: any }[]} */
        const buttons = [];
        const add = (/** @type {string} */ id, /** @type {any} */ text) => {
            ids.push(id);
            buttons.push({ text });
        };
        // v0.2 (owner wish 5): the negatives of the loaded film so far, also while its last frames are being captured
        if (hasShotFrames(cam)) add("frames", tr("filmcam.vf.menu_frames"));
        if (cam.film && !hold.held) add("eject", tr("filmcam.msg.menu.btn.eject"));
        add("mode", tr("filmcam.msg.menu.btn.mode", modeName(cam.mode)));
        if (MENU_ZOOM) add("zoom", tr("filmcam.msg.menu.btn.zoom", zoomText(normalizeZoom(cam.zoom, teleAllowed()))));
        let tier = "text";
        try {
            const t = ENGINE.viewer.tierOf(p);
            if (TIERS.includes(t)) tier = t;
            else if (/** @type {string} */ (t) === "simple") tier = RETIRED_TIER; // never offered: 'Picture: Simple' named a tier no viewer draws
        } catch (e) {
            ctx.error("viewfinder menu tierOf", e);
        }
        add("picture", tr("filmcam.msg.menu.btn.picture", tr(`filmcam.tier.${tier}`)));
        add("help", tr("filmcam.msg.menu.btn.help"));
        return { form: platform.actionForm(tr("filmcam.msg.menu.title"), body, buttons), ids };
    }
    /**
     * The answer, re-validated against what the menu showed (spec §11: slot index and identity): the player still holds
     * the same camera in the same slot and is not raised. Returns true to show the menu again (a changed value).
     * @param {any} p @param {any} s @param {{ slotIndex: number, cam: any }} v @param {string} id
     */
    function menuAnswer(p, s, v, id) {
        if (!ctx.valid(p) || vfRaised(s.vf)) return false;
        if (ctx.items.selected(p) !== v.slotIndex) return false;
        const slot = ctx.items.mainhand(p);
        if (ctx.items.typeOf(slot) !== CAMERA_ID) return false;
        const cam = ctx.items.readCam(slot);
        if (!cam || cam.id !== v.cam.id) return false;
        ctx.sound(p, SOUND_MENU);
        switch (id) {
            case "frames": {
                // the film the menu showed, still loaded with shot frames; the viewer (area P) reads the held camera itself
                if (!hasShotFrames(cam) || cam.film?.roll !== v.cam.film?.roll) return false;
                let shown = false;
                try {
                    shown = ENGINE.viewer.openCameraFrames(p) === true;
                } catch (e) {
                    ctx.error("viewfinder menu openCameraFrames", e);
                }
                return !shown; // the viewer took over, or nothing to show: the menu again
            }
            case "eject": {
                if (!cam.film || cam.film.roll !== v.cam.film?.roll) return false;
                // a job that came into the queue while the menu was open: the menu again — its body says why
                if (queueHold(p, cam).held) return true;
                ENGINE.film.eject(p);
                return false;
            }
            case "mode":
                ctx.items.updateCam(slot, (/** @type {any} */ c) => ({ ...c, mode: modeStep(c.mode, 1) }));
                return true;
            case "zoom":
                if (!MENU_ZOOM) return false;
                ctx.items.updateCam(slot, (/** @type {any} */ c) => ({ ...c, zoom: nextZoom(c.zoom) }));
                return true;
            case "picture":
                ENGINE.viewer.cycleTier(p);
                return true;
            case "help":
                ENGINE.book.openChapter(p, "camera");
                return false;
            default:
                return false;
        }
    }
    /** Sneak + Aim on the lowered camera (deferred, normal mode): the camera menu, shown again after each change. @param {any} p @param {any} [press] */
    async function menu(p, press) {
        void press;
        if (!ctx.valid(p)) return;
        const s = ctx.session(p);
        if (vfRaised(s.vf) || s.a.menuOpen) return;
        s.a.menuOpen = true;
        try {
            for (let round = 0; round < MENU_ROUNDS_MAX; round++) {
                const v = menuState(p);
                if (!v) return;
                const { form, ids } = menuForm(p, v);
                const r = await platform.show(form, p, (m) => ctx.log(m));
                if (!r || r.canceled || !Number.isInteger(r.selection)) return;
                const id = ids[r.selection];
                if (id === undefined) return; // a forged index
                if (!menuAnswer(p, s, v, id)) return;
            }
        } catch (e) {
            ctx.error("viewfinder menu", e);
        } finally {
            s.a.menuOpen = false;
        }
    }

    // ── the safety nets ─────────────────────────────────────────────────────────
    /**
     * restoreIfStale for one player (core/marker.js): spawn passes, the world-load scan, the watchdog.
     * @param {any} p @param {{ keep?: boolean }} opts @returns {string}
     */
    function stale(p, opts) {
        if (!ctx.valid(p)) return "invalid";
        const s = ctx.session(p);
        const live = vfRaised(s.vf) ? { t: s.vf.t, marker: s.vf.marker } : null;
        const r = restoreIfStale({ raw: readMarker(p), health: healthOf(p), session: live, nv: nvReading(p), now: ctx.now() }, opts);
        if (r.endSession) {
            // a lower like any other: the "lowered by Sneak" mark stays until the player's next Sneak press
            s.vf = { ...initialState(), sneakAt: sneakLowerTick(s.vf) };
            raisedIds.delete(s.id);
            afterLower(p, s);
        }
        if (r.steps.length) exec(p, s, r.steps);
        return r.action;
    }
    /** The 20-tick watchdog over online players (skips players whose spawn passes are pending). @param {number} now */
    function watchdog(now) {
        for (const p of ctx.players()) {
            try {
                const s = ctx.session(p);
                if (s.a.spawnAt !== undefined && now >= s.a.spawnAt && now - s.a.spawnAt <= SPAWN_PASS_FINAL + 1) continue;
                stale(p, { keep: false });
            } catch (e) {
                ctx.error("viewfinder watchdog", e);
            }
        }
        for (const id of [...raisedIds]) {
            const s = ctx.sessionOf(id);
            if (!s || !ctx.valid(s.player)) {
                raisedIds.delete(id);
                thermal.stop(id);
                if (s) s.vf = initialState();
            }
        }
    }

    // ── the per-tick loop ───────────────────────────────────────────────────────
    /** @param {any} p */
    function heldReading(p) {
        const slot = ctx.items.mainhand(p);
        return { typeId: ctx.items.typeOf(slot), cam: ctx.items.readDP(slot, CAMERA_DP), dim: dimId(p) };
    }
    /** One raised player's tick. @param {any} p @param {any} s @param {number} now */
    function tickPlayer(p, s, now) {
        const a = s.a;
        const j = joyStep(a.joy ?? joyInit(), ctx.input.movement(p));
        a.joy = j.state;
        if (j.action) {
            const dz = zoomDelta(j.action), dm = modeDelta(j.action);
            if (dz) stepVf(p, s, { type: "zoom", tick: now, delta: dz });
            else if (dm) stepVf(p, s, { type: "mode", tick: now, delta: dm, nv: nvReading(p) });
            if (!vfRaised(s.vf)) return;
        }
        // riding every tick (one component read), before the drift check: a seat moves the player, and the drift
        // check would otherwise lower first with 'Camera lowered: you moved' (E2E, BDS 1.26.66.1)
        if (isRiding(p)) {
            stepVf(p, s, { type: "exit", tick: now, reason: "riding", nv: nvReading(p) });
            return;
        }
        const due = dueChecks(s.vf, now);
        /** @type {any} */
        const ev = { type: "tick", tick: now, location: placeOf(p) };
        if (due.held) ev.held = heldReading(p);
        // every tick in a night mode, not only on the 20-tick poll: a held-check or drift lower in this tick restores
        // by this reading, and without it our night vision stayed on the player (the reducer polls only when due)
        if (isNightMode(s.vf.mode)) ev.nv = nvReading(p);
        stepVf(p, s, ev);
        if (vfRaised(s.vf) && a.hintUntil && now >= a.hintUntil) {
            a.hintUntil = 0;
            renderStatus(p, s, false);
        }
    }
    /** Every tick: the raised players (each in its own try/catch), then the thermal markers. @param {number} now */
    function tickRaised(now) {
        for (const id of [...raisedIds]) {
            const s = raisedSession(id);
            if (!s) continue;
            const p = s.player;
            if (!ctx.valid(p)) {
                s.vf = initialState();
                raisedIds.delete(id);
                thermal.stop(id);
                continue;
            }
            try {
                tickPlayer(p, s, now);
            } catch (e) {
                ctx.error("viewfinder tick", e);
                safeExit(p, s, "error");
            }
        }
        try {
            thermal.tick(now);
        } catch (e) {
            ctx.error("viewfinder thermal", e);
        }
    }

    // ── install ─────────────────────────────────────────────────────────────────
    function install() {
        implement("viewfinder", { raise, shutter, menu, refreshStatus, isRaised: isRaisedP, release, fix, status });

        ctx.every(RING_EVERY, "A rings", (/** @type {number} */ now) => {
            /** @type {{ id: string, location: any, dim: string }[]} */
            const list = [];
            for (const p of ctx.players()) {
                try {
                    const l = p.location;
                    list.push({ id: p.id, location: { x: l.x, y: l.y, z: l.z }, dim: dimId(p) });
                } catch { /* leaving */ }
            }
            ringsUpdate(rings, now, list);
        });
        ctx.every(1, "A raised loop", tickRaised);
        ctx.every(WATCHDOG_TICKS, "A watchdog", watchdog, 7);
        ctx.onWorldLoad("A restore scan", () => {
            for (const p of ctx.players()) {
                try {
                    stale(p, { keep: false });
                } catch (e) {
                    ctx.error("viewfinder restore scan", e);
                }
            }
        });

        ctx.on("input.button", (/** @type {any} */ p, /** @type {"sneak" | "jump"} */ button, /** @type {number} */ tick) => {
            const id = idOf(p) ?? "";
            const s = raisedSession(id);
            if (!s) {
                // lowered: the player's next Sneak press clears the "lowered by Sneak" mark (core/viewfinder.js; the
                // touch Sneak toggle) — Sneak + Aim opens the camera menu again. Every Jump / Sneak of every player
                // comes here: no session, or no mark, costs a map lookup.
                if (button !== "sneak") return;
                const idle = ctx.sessionOf(id);
                if (idle && !vfRaised(idle.vf) && sneakLowerTick(idle.vf) !== null) stepVf(p, idle, { type: "button", tick, button });
                return;
            }
            // SNEAK_SHOOTS (off): this path goes around the press router, so it keeps the shot gap itself
            if (SNEAK_SHOOTS && button === "sneak" && shotGapOpen(s.shotAt, tick)) stepVf(p, s, { type: "shutter", tick });
            stepVf(p, s, { type: "button", tick, button, nv: nvReading(p) });
        }, "A");
        ctx.on("after.playerSpawn", (/** @type {any} */ ev) => {
            const p = ev.player;
            const now = ctx.now();
            ctx.session(p).a.spawnAt = now;
            for (const pass of spawnPasses(now)) {
                ctx.later(pass.at - now, () => stale(p, { keep: pass.keep }), `A spawn +${pass.at - now}`);
            }
        }, "A");
        ctx.on("before.playerLeave", (/** @type {any} */ ev) => {
            const id = idOf(ev.player);
            if (id === undefined) return;
            const s = ctx.sessionOf(id);
            if (s) s.vf = step(s.vf, { type: "leave" }).state; // memory only: the marker waits for the next spawn
            raisedIds.delete(id);
            thermal.stop(id);
            ringsDrop(rings, id);
        }, "A");
        ctx.on("after.playerLeave", (/** @type {any} */ ev) => {
            raisedIds.delete(ev.playerId);
            thermal.stop(ev.playerId);
            ringsDrop(rings, ev.playerId);
        }, "A");
        ctx.on("after.entityDie", (/** @type {any} */ ev) => {
            if (!raisedIds.size) return;
            const s = raisedSession(idOf(ev.deadEntity) ?? "");
            if (s) stepVf(s.player, s, { type: "die", tick: ctx.now() });
        }, "A");
        ctx.on("after.entityHurt", (/** @type {any} */ ev) => {
            if (!raisedIds.size) return;
            const s = raisedSession(idOf(ev.hurtEntity) ?? "");
            if (!s) return;
            const p = s.player;
            stepVf(p, s, { type: "hurt", tick: ctx.now(), damage: ev.damage, health: healthOf(p), nv: nvReading(p) });
        }, "A");
        ctx.on("before.entityHurt", (/** @type {any} */ ev) => {
            if (!raisedIds.size) return; // fires for every entity: return fast while nobody is raised
            let src;
            try {
                src = ev.damageSource?.damagingEntity;
            } catch {
                return;
            }
            const s = src ? raisedSession(idOf(src) ?? "") : null;
            if (s) stepVf(s.player, s, { type: "attack" }, ev);
        }, "A");
        ctx.on("before.playerBreakBlock", (/** @type {any} */ ev) => {
            if (!raisedIds.size) return;
            const s = raisedSession(idOf(ev.player) ?? "");
            if (s) stepVf(s.player, s, { type: "breakBlock" }, ev);
        }, "A");
        ctx.on("after.playerHotbarSelectedSlotChange", (/** @type {any} */ ev) => {
            const s = raisedSession(idOf(ev.player) ?? "");
            if (s) safeExit(ev.player, s, "slot");
        }, "A");
        ctx.on("after.entityItemDrop", (/** @type {any} */ ev) => {
            if (!raisedIds.size) return;
            const s = raisedSession(idOf(ev.entity) ?? "");
            if (!s) return;
            const dropped = (ev.items ?? []).some((/** @type {any} */ it) => {
                try {
                    const st = it.getComponent("minecraft:item")?.itemStack;
                    return st?.typeId === CAMERA_ID && parseCam(st.getDynamicProperty(CAMERA_DP))?.id === s.vf.camId;
                } catch {
                    return false;
                }
            });
            if (dropped) safeExit(s.player, s, "drop");
        }, "A");
        ctx.on("after.playerDimensionChange", (/** @type {any} */ ev) => {
            const s = raisedSession(idOf(ev.player) ?? "");
            if (s) safeExit(ev.player, s, "dimension");
        }, "A");
        ctx.on("after.playerGameModeChange", (/** @type {any} */ ev) => {
            const s = raisedSession(idOf(ev.player) ?? "");
            if (s && String(ev.toGameMode) === "Spectator") safeExit(ev.player, s, "spectator");
        }, "A");
        ctx.on("after.playerInputModeChange", (/** @type {any} */ ev) => {
            const s = raisedSession(idOf(ev.player) ?? "");
            if (s) renderStatus(ev.player, s, true);
        }, "A");
        ctx.on("after.playerInputPermissionCategoryChange", (/** @type {any} */ ev) => {
            // Our own lock changes fire this event too (BDS: the next tick), indistinguishable from /inputpermission:
            // core lockChangeAction() ignores a re-lock of one of our categories and a stale unlock, and lowers on
            // anything else — never dropping one of our categories from the marker (it would stay locked).
            if (!raisedIds.size) return;
            const s = raisedSession(idOf(ev.player) ?? "");
            if (!s) return;
            const p = ev.player;
            const category = ev.category, enabled = ev.enabled === true, current = lockState(p, category);
            stepVf(p, s, { type: "foreignLock", tick: ctx.now(), category, enabled, current, nv: nvReading(p) });
            if (ctx.debug) ctx.dbg(`viewfinder: lock change ${s.name} category ${category} → ${enabled ? "enabled" : "disabled"} (now ${current}): ${vfRaised(s.vf) ? "ignored" : "lowered"}`);
        }, "A");
        ctx.on("settings.changed", (/** @type {any} */ values) => {
            for (const id of [...raisedIds]) {
                const s = raisedSession(id);
                if (s && ctx.valid(s.player)) stepVf(s.player, s, { type: "settings", tick: ctx.now(), tele: teleAllowed(values) });
            }
        }, "A");
    }

    const api = {
        install, raise, shutter, menu, refreshStatus, isRaised: isRaisedP, release, fix, status,
        // internals (unit tests, the E2E build)
        stale, watchdog, tickRaised, rings, raisedIds, thermal, exec, stepVf, hintFor, statusContent, nextZoom,
    };
    __vf.engine = api;
    return api;
}
