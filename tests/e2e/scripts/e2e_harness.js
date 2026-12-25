// E2E harness — shared by every test file (tests/e2e/scripts/e2e_<area>.js). Owned by the foundation: areas import from
// it and never edit it (a missing helper goes into the area's final report). Copied flat into the test pack's scripts/
// by tests/e2e/build_test_pack.py, so imports are "./main.js", "./engine/…", "./core/…".
//
// Output: one JSON line per result — FILMCAM_E2E {"test":…,"check":…,"pass":…,"detail":…}; forms {"test":…,"form":{…}};
// {"done":true,…} at the end. Triggered from the console: scriptevent filmcam_test:run [filter] |
// filmcam_test:run #nocheats [filter] | filmcam_test:persist_a | filmcam_test:persist_b | filmcam_test:smoke.
// `#nocheats` alone runs the tests registered with { nocheats: true } (run.sh --nocheats, a cheats-off server); a filter
// is a comma list of substrings of test names (every test name starts with its area: "viewfinder: …", "capture: …").
// The bot runner (tests/e2e/bot/run_bots.mjs) uses filmcam_test:bot {"id":N,"op":…} → FILMCAM_BOT {…}.
// Patterns and their reasons: skill bedrock-addon-pipeline, references/pipeline.md §10–§12; docs/engine-plan.md §9.
import { world, system, GameMode, CommandPermissionLevel, Player, ScreenDisplay, InputPermissionCategory } from "@minecraft/server";
import { ActionFormData as RealActionFormData, ModalFormData as RealModalFormData, MessageFormData as RealMessageFormData } from "@minecraft/server-ui";
import * as gt from "@minecraft/server-gametest";
import { __internals } from "./main.js";
import { useFormClasses } from "./forms.js";
import { REGISTERED as COMMAND_DEFS } from "./commands.js";
import { defaults } from "./core/settings.js";
import { FRAME_KEY_PREFIX as STORE_FRAME_PREFIX, ROLL_KEY_PREFIX } from "./core/film_store.js";
import { FRAME_KEY_PREFIX as PHOTO_FRAME_PREFIX } from "./core/frames.js";
import { cleanupFixtures } from "./e2e_fixtures.js";
import { digestPictures } from "./e2e_picture.js";
import { getViewer } from "./engine/viewer_engine.js";

/** main.js __internals: VERSION, ctx, ENGINE, planStatus, inject, isReady, isAdmin. */
export const M = __internals;

/**
 * One result line. Viewer pictures in it (form bodies, check details) are logged as one placeholder line per picture
 * ('[picture fine 80x60 #hash]', e2e_picture.js): a fine body is ~14 KB of glyphs, and render_forms reads placeholders.
 */
export const out = (obj) => {
    let o = obj;
    try { o = digestPictures(obj); } catch { /* never lose a result line over its digest */ }
    console.warn("FILMCAM_E2E " + JSON.stringify(o));
};
export const sleep = (t) => new Promise((r) => system.runTimeout(r, Math.max(1, t)));
export const results = [];
let currentTest = "?";
let NOCHEATS = false;
/** true while the suite runs on a cheats-off server (run.sh --nocheats). */
export const nocheats = () => NOCHEATS;
/** The name of the running test. */
export const testName = () => currentTest;
export function check(name, cond, detail) {
    const r = { test: currentTest, check: name, pass: !!cond, detail };
    results.push(r);
    out(r);
    return !!cond;
}
export const info = (name, detail) => out({ test: currentTest, info: name, detail });
/** Poll fn every `step` ticks until it returns something truthy (returned) or `timeout` ticks pass (undefined). */
export async function waitFor(fn, timeout, step = 2) {
    for (let t = 0; t <= timeout; t += step) {
        try { const v = fn(); if (v) return v; } catch { /* keep waiting */ }
        await sleep(step);
    }
    return undefined;
}
/** The overworld (set by setupWorld). */
export let dim;
/** A console-style command run by the script (bypasses rights and cheats). */
export function cmd(c) {
    try { return dim.runCommand(c); } catch (e) { info("command failed", `${c}: ${e}`); return undefined; }
}

const TESTS = [];
/**
 * Register a test. Name it "<area>: …" (core, viewfinder, capture, viewer, darkroom, frames, book) so filters work.
 * @param {string} name @param {() => Promise<void>} fn @param {{ nocheats?: boolean }} [opts]
 */
export const test = (name, fn, opts = {}) => TESTS.push({ name, fn, ...opts });
const PERSIST = [];
/**
 * A persistence check across the server restart (run.sh: phase A, restart, phase B). a() builds state and saves what
 * b() should find (world dynamic properties named filmcam_test:<anything>); both may call check().
 * @param {string} name @param {{ a: () => Promise<void>, b: () => Promise<void> }} hooks
 */
export const persist = (name, hooks) => PERSIST.push({ name, ...hooks });

// ── world ──────────────────────────────────────────────────────────────────────
export const FLOOR_Y = -61; // the flat world's grass; players stand at y -60
export const Y = FLOOR_Y + 1;
/**
 * One 32×32 zone per area inside the two ticking areas (x 0..95, z 0..63): build and stand only in yours, and leave it
 * as you found it (remove placed blocks, frames, sims).
 */
export const ZONES = Object.freeze({
    book: { x0: 0, z0: 0, x1: 31, z1: 31 },
    core: { x0: 32, z0: 0, x1: 63, z1: 31 },
    viewfinder: { x0: 64, z0: 0, x1: 95, z1: 31 },
    capture: { x0: 0, z0: 32, x1: 31, z1: 63 },
    viewer: { x0: 32, z0: 32, x1: 63, z1: 63 }, // viewer + darkroom (area C)
    darkroom: { x0: 32, z0: 32, x1: 63, z1: 63 },
    frames: { x0: 64, z0: 32, x1: 95, z1: 63 },
});
export async function setupWorld() {
    dim = world.getDimension("overworld");
    cmd("tickingarea add 0 -64 0 95 -40 31 e2e_area true");
    cmd("tickingarea add 0 -64 32 95 -40 63 e2e_area2 true");
    await waitFor(() => dim.getBlock({ x: 0, y: FLOOR_Y, z: 0 }) && dim.getBlock({ x: 95, y: FLOOR_Y, z: 31 }) &&
        dim.getBlock({ x: 0, y: FLOOR_Y, z: 63 }) && dim.getBlock({ x: 95, y: FLOOR_Y, z: 63 }), 600, 10);
    cmd("gamerule domobspawning false");
    cmd("gamerule doDaylightCycle false");
    if (!await waitFor(() => M.isReady(), 100)) throw new Error("the add-on did not initialise (worldLoad)");
    M.ctx.seams.autoBook = false; // tests get no automatic Camera Handbook (E's test turns it on for itself)
}

// ── simulated players (need BDS >= 1.21.120 for world-level spawning; --smoke skips them) ──────
const sims = [];
export function spawnSim(name, x, z, yaw = 0, mode = GameMode.Survival) {
    const sim = gt.spawnSimulatedPlayer({ x: x + 0.5, y: Y, z: z + 0.5, dimension: dim }, name, mode);
    sim.teleport({ x: x + 0.5, y: Y, z: z + 0.5 }, { dimension: dim, rotation: { x: 0, y: yaw } });
    sims.push(sim);
    try { owners.set(sim.onScreenDisplay, sim.name); } catch { /* the capture's fallback attribution */ }
    return sim;
}
export function removeSims() {
    for (const s of sims.splice(0)) {
        try { s.remove(); } catch { /* already gone */ }
    }
}
/** A script's /op does NOT make a simulated player an Operator (verified): give it GameDirectors rights. */
export function makeOperator(p) {
    p.commandPermissionLevel = CommandPermissionLevel.GameDirectors;
}
/** A command run BY THE SCRIPT as player p — it bypasses p's rights and the cheats setting (verified). */
export const runAs = (p, c) => {
    try {
        return p.runCommand(c)?.successCount ?? 0;
    } catch (e) {
        info("command refused", `${p.name}: ${c}: ${e}`);
        return -1;
    }
};
/** Inject Sneak / Jump presses and the joystick for a simulated player (ctx.inject: sims have no real input). */
export const input = {
    sneak: (p) => M.inject.button(p, "sneak"),
    jump: (p) => M.inject.button(p, "jump"),
    /** the joystick / WASD vector (x+ = left, y+ = forward, as touch reports it); undefined releases it */
    stick: (p, v) => M.inject.movement(p.id, v),
    /** "Touch" | "KeyboardAndMouse" | "Gamepad"; undefined = the real value */
    mode: (p, m) => M.inject.mode(p.id, m),
    sneaking: (p, b) => M.inject.sneaking(p.id, b),
};

/**
 * The restricted-mode probe (F28): isPermissionCategoryEnabled throws inside before-events and command callbacks
 * (world.setDynamicProperty does NOT — it is allowed there). Returns the error text, or null in normal mode.
 * @param {any} player
 * @returns {string | null}
 */
export function readOnlyProbe(player) {
    try {
        player.inputPermissions.isPermissionCategoryEnabled(InputPermissionCategory.Movement);
        return null;
    } catch (e) {
        const s = String(e);
        return /restrict|read-?only|privilege/i.test(s) ? s : null;
    }
}

// ── the scripted player: recording form fakes + chat capture ─────────────────────────
export const forms = [], formErrors = [], chats = [];
let answers = [], missedAnswers = 0;
/** Does RawMessage m contain {translate: key} anywhere? */
export function hasKey(m, key) {
    if (!m || typeof m !== "object") return false;
    if (m.translate === key) return true;
    if (m.with && hasKey(m.with, key)) return true;
    if (Array.isArray(m)) return m.some((x) => hasKey(x, key));
    return Array.isArray(m.rawtext) && m.rawtext.some((x) => hasKey(x, key));
}
/** The {translate: key} node of m (with its `with` arguments), or undefined. */
export function findKey(m, key) {
    if (!m || typeof m !== "object") return undefined;
    if (m.translate === key) return m;
    if (Array.isArray(m)) for (const x of m) { const r = findKey(x, key); if (r) return r; }
    if (m.with) { const r = findKey(m.with, key); if (r) return r; }
    if (Array.isArray(m.rawtext)) for (const x of m.rawtext) { const r = findKey(x, key); if (r) return r; }
    return undefined;
}
function recordForm(kind, f, player) {
    const rec = { kind, player: player?.name, title: f._title, body: f._body, buttons: f._buttons, fields: f._fields, submit: f._submit, b1: f._b1, b2: f._b2 };
    forms.push(rec); // the tests read the real texts (a viewer's full picture body included)
    const logged = digestPictures(rec); // pictures as placeholders: the log line stays short (out() digests too)
    out({ test: currentTest, form: logged }); // tests/e2e/render_forms.mjs turns these into forms-*.md
    // the real show() can't run in restricted mode (before-events, command callbacks): the probe tells (F28)
    const ro = readOnlyProbe(player);
    if (ro) formErrors.push(`show() of ${kind} called in restricted mode: ${ro}`);
    // texts the engine would reject when showing (RawMessageError): the action bar parses them too — the digested
    // copies (same structure and keys; a picture's ~14 KB of glyphs is not sent to a simulated player's actionbar)
    for (const m of [logged.title, logged.body, ...(logged.buttons ?? []).map((b) => b.text), logged.b1, logged.b2, logged.submit, ...(logged.fields ?? []).flatMap((x) => [x.label, ...(x.items ?? [])])]) {
        if (m === undefined) continue;
        try {
            ORIG.setActionBar ? ORIG.setActionBar.call(player.onScreenDisplay, m) : player.onScreenDisplay.setActionBar(m);
        } catch (e) {
            formErrors.push(`RawMessage rejected: ${JSON.stringify(m).slice(0, 160)}: ${e}`);
        }
    }
    const a = answers.shift();
    let r;
    try {
        r = a ? a(rec) : undefined;
    } catch (e) {
        info("form answer failed", String(e));
    }
    if (a && r === undefined) missedAnswers++;
    return Promise.resolve(r ?? { canceled: true, cancelationReason: "UserClosed" });
}
/** The same builder call on the real class (never shown): catches content the real builders reject. */
function shadow(f, method, args) {
    try {
        f._real[method](...args);
    } catch (e) {
        formErrors.push(`${method}(${JSON.stringify(args).slice(0, 200)}): ${e}`);
    }
}
class FakeAction {
    constructor() { this._buttons = []; this._real = new RealActionFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    body(b) { shadow(this, "body", [b]); this._body = b; return this; }
    button(text, icon) { shadow(this, "button", icon === undefined ? [text] : [text, icon]); this._buttons.push({ text, icon }); return this; }
    show(p) { return recordForm("action", this, p); }
}
class FakeModal {
    constructor() { this._fields = []; this._real = new RealModalFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    textField(label, placeholder, o) {
        shadow(this, "textField", o === undefined ? [label, placeholder] : [label, placeholder, o]);
        this._fields.push({ type: "text", label, placeholder, def: o?.defaultValue });
        return this;
    }
    toggle(label, o) { shadow(this, "toggle", o === undefined ? [label] : [label, o]); this._fields.push({ type: "toggle", label, def: o?.defaultValue }); return this; }
    dropdown(label, items, o) {
        shadow(this, "dropdown", o === undefined ? [label, items] : [label, items, o]);
        this._fields.push({ type: "dropdown", label, items, def: o?.defaultValueIndex });
        return this;
    }
    slider(label, min, max, o) { shadow(this, "slider", o === undefined ? [label, min, max] : [label, min, max, o]); this._fields.push({ type: "slider", label, min, max }); return this; }
    submitButton(t) { shadow(this, "submitButton", [t]); this._submit = t; return this; }
    show(p) { return recordForm("modal", this, p); }
}
class FakeMessage {
    constructor() { this._real = new RealMessageFormData(); }
    title(t) { shadow(this, "title", [t]); this._title = t; return this; }
    body(b) { shadow(this, "body", [b]); this._body = b; return this; }
    button1(t) { shadow(this, "button1", [t]); this._b1 = t; return this; }
    button2(t) { shadow(this, "button2", [t]); this._b2 = t; return this; }
    show(p) { return recordForm("message", this, p); }
}
const FAKE_UI = { ActionFormData: FakeAction, ModalFormData: FakeModal, MessageFormData: FakeMessage };

// chat: wrap Player.prototype.sendMessage (SimulatedPlayer extends Player); proven by a probe
export const CHAT = { ok: false, orig: undefined };
function captureChat(on) {
    try {
        if (on && !CHAT.orig) {
            const orig = Player.prototype.sendMessage;
            Player.prototype.sendMessage = function (m) {
                try { chats.push({ player: this.name, message: m, test: currentTest }); } catch { /* */ }
                return orig.call(this, m);
            };
            CHAT.orig = orig;
            CHAT.ok = false;
        } else if (!on && CHAT.orig) {
            Player.prototype.sendMessage = CHAT.orig;
            CHAT.orig = undefined;
        }
    } catch (e) {
        info("chat capture not possible", String(e));
        CHAT.ok = false;
    }
}
export function proveChat(p) {
    const n = chats.length;
    try { p.sendMessage({ translate: "filmcam_test.probe" }); } catch { /* */ }
    CHAT.ok = chats.length === n + 1;
    return CHAT.ok;
}
export const chatWith = (from, name, key) => chats.slice(from).filter((c) => c.player === name && hasKey(c.message, key));
export function scriptedStart() {
    useFormClasses(FAKE_UI);
    captureChat(true);
}
export function scriptedEnd() {
    useFormClasses(undefined);
    captureChat(false);
}

// answers to the forms, in order
export const press = (key) => (rec) => {
    const i = (rec.buttons ?? []).findIndex((b) => hasKey(b.text, key));
    return i < 0 ? undefined : { canceled: false, selection: i };
};
export const pressAt = (i) => (rec) => (rec.kind === "action" && i < rec.buttons.length ? { canceled: false, selection: i } : undefined);
export const typeIn = (text) => (rec) => (rec.kind === "modal" ? { canceled: false, formValues: [text] } : undefined);
/** A modal answer with these values, in field order. */
export const submit = (values) => (rec) => (rec.kind === "modal" ? { canceled: false, formValues: values } : undefined);
export const confirmYes = (rec) => (rec.kind === "message" ? { canceled: false, selection: 1 } : undefined); // button2
export const confirmNo = (rec) => (rec.kind === "message" ? { canceled: false, selection: 0 } : undefined); // button1
export const close = (rec) => ({ canceled: true, cancelationReason: "UserClosed", _for: rec.kind });
export const busy = () => ({ canceled: true, cancelationReason: "UserBusy" });
/** Whether a picture is being made for a page now: how long that takes is the server's matter (a negative at captureLoad light: over 2 s on 1.26.30.5). A lane that stands aside for the work queue does not count. */
const drawing = () => (getViewer()?.stats().lane ?? 0) > 0 && M.ctx.queue.status().size === 0;
/** Start something that opens forms, answer them in order, return what was shown; left = answers not used. An answer has 80 ticks, a page made for it not counted. */
export async function drive(start, script, settle = 10) {
    answers = [...script];
    const from = forms.length, errs = formErrors.length, missed0 = missedAnswers;
    await start();
    for (let n = 0, idle = 0; n < 1200 && idle < 80 && (answers.length > 0 || drawing()); n++) { if (!drawing()) idle++; await sleep(1); }
    await sleep(settle);
    const left = answers.length + (missedAnswers - missed0);
    answers = [];
    return { shown: forms.slice(from), left, errors: formErrors.slice(errs) };
}

// ── observing a simulated player: actionbar lines, titles, sounds (sims have no client) ─────
// Player.prototype.onScreenDisplay (a getter) is wrapped to remember which player a ScreenDisplay belongs to; then
// ScreenDisplay.prototype.setActionBar / setTitle and Player.prototype.playSound record {player, kind, value}.
// proveCapture(sim) says whether it works on this server (like proveChat); check `CAPTURE.ok` before relying on it.
export const CAPTURE = { ok: false, on: false, calls: [] };
const ORIG = { setActionBar: undefined, setTitle: undefined, playSound: undefined, osd: undefined };
const owners = new WeakMap();
export function captureStart() {
    if (CAPTURE.on) return;
    try {
        const d = Object.getOwnPropertyDescriptor(Player.prototype, "onScreenDisplay");
        if (d?.get && d.configurable) {
            ORIG.osd = d;
            Object.defineProperty(Player.prototype, "onScreenDisplay", {
                configurable: true, enumerable: d.enumerable,
                get() { const s = d.get.call(this); try { owners.set(s, this.name); } catch { /* */ } return s; },
            });
        }
        ORIG.setActionBar = ScreenDisplay.prototype.setActionBar;
        ORIG.setTitle = ScreenDisplay.prototype.setTitle;
        ORIG.playSound = Player.prototype.playSound;
        ScreenDisplay.prototype.setActionBar = function (m) {
            CAPTURE.calls.push({ player: owners.get(this), kind: "actionbar", value: m, test: currentTest, tick: system.currentTick });
            return ORIG.setActionBar.call(this, m);
        };
        ScreenDisplay.prototype.setTitle = function (t, o) {
            CAPTURE.calls.push({ player: owners.get(this), kind: "title", value: t, options: o, test: currentTest, tick: system.currentTick });
            return ORIG.setTitle.call(this, t, o);
        };
        Player.prototype.playSound = function (id, o) {
            CAPTURE.calls.push({ player: this.name, kind: "sound", value: id, options: o, test: currentTest, tick: system.currentTick });
            return ORIG.playSound.call(this, id, o);
        };
        CAPTURE.on = true;
    } catch (e) {
        info("capture not possible", String(e));
        captureEnd();
    }
}
export function captureEnd() {
    try {
        if (ORIG.setActionBar) ScreenDisplay.prototype.setActionBar = ORIG.setActionBar;
        if (ORIG.setTitle) ScreenDisplay.prototype.setTitle = ORIG.setTitle;
        if (ORIG.playSound) Player.prototype.playSound = ORIG.playSound;
        if (ORIG.osd) Object.defineProperty(Player.prototype, "onScreenDisplay", ORIG.osd);
    } catch (e) {
        info("capture restore failed", String(e));
    }
    ORIG.setActionBar = ORIG.setTitle = ORIG.playSound = ORIG.osd = undefined;
    CAPTURE.on = false;
}
/** After captureStart(): do the three hooks see this player's calls? */
export function proveCapture(p) {
    const n = CAPTURE.calls.length;
    try { if (!owners.has(p.onScreenDisplay)) owners.set(p.onScreenDisplay, p.name); } catch { /* */ }
    try {
        p.onScreenDisplay.setActionBar({ text: "probe" });
        p.onScreenDisplay.setTitle("§r", { fadeInDuration: 0, stayDuration: 1, fadeOutDuration: 0 });
        p.playSound("random.click", { volume: 0 });
    } catch { /* */ }
    const mine = CAPTURE.calls.slice(n).filter((c) => c.player === p.name);
    CAPTURE.ok = ["actionbar", "title", "sound"].every((k) => mine.some((c) => c.kind === k));
    return CAPTURE.ok;
}
/** Captured calls of one kind for a player since index `from` (CAPTURE.calls.length before the action). */
export const captured = (from, name, kind) => CAPTURE.calls.slice(from).filter((c) => c.player === name && c.kind === kind);
/** Actionbar lines of a player since `from` that contain {translate: key}. */
export const actionbarWith = (from, name, key) => captured(from, name, "actionbar").filter((c) => hasKey(c.value, key));

// ── engine helpers ─────────────────────────────────────────────────────────────
/**
 * Replace ENGINE[area][name] with a recorder (optionally calling through to the current function); returns
 * { calls, restore }. Always restore in a finally.
 * @param {string} area @param {string} name @param {{ through?: boolean, returns?: any }} [o]
 */
export function spy(area, name, o = {}) {
    const target = M.ENGINE[area];
    const orig = target[name];
    const calls = [];
    target[name] = (...args) => {
        calls.push({ args, tick: system.currentTick });
        if (o.through) return orig(...args);
        return o.returns;
    };
    return { calls, restore: () => { target[name] = orig; } };
}
/**
 * The number of engine failures (ctx.error) so far: ctx.health.errorCount keeps counting after the recorded list
 * (the last 50) is full. Take it before an action, then engineErrorsSince(n) lists the recorded ones after it.
 */
export const engineErrorCount = () => M.ctx.health.errorCount;
/** Recorded engine failures (ctx.error) after count `from` (engineErrorCount() before; the last 50 are kept). */
export const engineErrorsSince = (from) => M.ctx.health.errors.filter((e) => e.seq > from);

// ── the world store between runs and tests ─────────────────────────────────────
/** World property keys of the film store (frames, rolls) and of the Photo Frame records. */
export function worldStoreKeys() {
    return M.ctx.kv.ids().filter((k) => k.startsWith(STORE_FRAME_PREFIX) || k.startsWith(ROLL_KEY_PREFIX) || k.startsWith(PHOTO_FRAME_PREFIX));
}
/** Delete these store / frame-record keys and reload ctx.store and ctx.frames from the world (E2E only). */
function dropWorldStoreKeys(keys) {
    for (const k of keys) {
        try { M.ctx.kv.set(k, undefined); } catch (e) { info("store key not deleted", `${k}: ${e}`); }
    }
    M.inject.reloadWorldStore();
}

// ── the runner ─────────────────────────────────────────────────────────────────
/**
 * Between tests: nothing one test leaves behind may change the next one. Store and frame records the test created
 * and left (a failed test, a capture nobody deleted) are deleted here, with an info line naming them.
 * @param {Set<string>} [keysBefore] worldStoreKeys() when the test started
 */
async function isolate(keysBefore) {
    removeSims();
    scriptedEnd();
    captureEnd();
    answers = [];
    M.inject.clear();
    M.ctx.debug = false;
    cleanupFixtures();
    const d = defaults(), cur = M.ctx.settings.get();
    if (Object.keys(d).some((k) => cur[k] !== d[k])) {
        try { M.ctx.settings.save(d); } catch (e) { info("settings reset failed", String(e)); }
    }
    await waitFor(() => M.ctx.queue.status().size === 0, 400, 5);
    if (keysBefore) {
        const left = worldStoreKeys().filter((k) => !keysBefore.has(k));
        if (left.length) {
            info("the test left film-store / photo-frame records behind: deleted", left);
            dropWorldStoreKeys(left);
        }
    }
}

/**
 * A run starts from an empty world store: rolls, frames and Photo Frame records of earlier runs (a crashed test, a
 * capture never cleaned up) would fill FILM_STORE_MAX / FRAME_MAX and fail tests far from the cause. Settings back
 * to their defaults too. Only runAll does this (persistence phase B must find what phase A stored).
 */
function resetWorldStore() {
    const keys = worldStoreKeys();
    if (keys.length) {
        info("leftover film-store / photo-frame records from earlier runs: deleted", keys.length);
        dropWorldStoreKeys(keys);
    }
    const d = defaults(), cur = M.ctx.settings.get();
    if (Object.keys(d).some((k) => cur[k] !== d[k])) M.ctx.settings.save(d);
}

async function runAll(filter) {
    results.length = 0;
    currentTest = "setup";
    NOCHEATS = !!filter?.startsWith("#nocheats");
    if (NOCHEATS) filter = filter.slice("#nocheats".length).trim() || undefined; // run.sh --nocheats
    try {
        await setupWorld();
        resetWorldStore();
    } catch (e) {
        out({ test: "setup", check: "setup", pass: false, detail: String(e) });
        out({ done: true, passed: 0, failed: 1 });
        return;
    }
    let ran = 0;
    for (const t of TESTS) {
        if (NOCHEATS && !t.nocheats) continue; // a cheats-off server runs only the tests made for it, filter or not
        if (filter && !filter.split(",").some((f) => t.name.includes(f.trim()))) continue;
        ran++;
        currentTest = t.name;
        out({ test: t.name, start: true, tick: system.currentTick });
        const e0 = engineErrorCount();
        const keys0 = new Set(worldStoreKeys());
        try { await t.fn(); } catch (e) { check("no exception", false, `${e}\n${e?.stack ?? ""}`); }
        await isolate(keys0);
        const n = engineErrorCount() - e0;
        if (n > 0) check("the engine reported no errors (ctx.error) during the test", false, { count: n, recorded: engineErrorsSince(e0) });
    }
    removeSims();
    if (!ran) {
        currentTest = "selection";
        check("at least one test matched the selection", false, { filter, nocheats: NOCHEATS });
    }
    const failed = results.filter((r) => !r.pass);
    out({ done: true, passed: results.length - failed.length, failed: failed.length, failures: failed.map((f) => `${f.test} :: ${f.check}`) });
}

// Persistence across a server restart (run.sh restarts the container between A and B).
const PERSIST_KEY = "filmcam_test:persist";
async function persistA() {
    results.length = 0;
    currentTest = "persist (before restart)";
    await setupWorld();
    world.setDynamicProperty(PERSIST_KEY, JSON.stringify({ tick: system.currentTick }));
    check("state saved", true);
    for (const p of PERSIST) {
        currentTest = `persist A: ${p.name}`;
        try { await p.a(); } catch (e) { check("no exception", false, `${e}\n${e?.stack ?? ""}`); }
        removeSims();
    }
    out({ done: true, phase: "A", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}
async function persistB() {
    results.length = 0;
    currentTest = "persist (after restart)";
    dim = world.getDimension("overworld");
    const saved = JSON.parse(String(world.getDynamicProperty(PERSIST_KEY) ?? "null"));
    check("phase A data present", saved);
    check("system.currentTick continued after the restart", saved && system.currentTick > saved.tick, { saved, now: system.currentTick });
    if (PERSIST.length) {
        if (!await waitFor(() => M.isReady(), 200)) check("the add-on initialised after the restart", false);
        M.ctx.seams.autoBook = false;
    }
    for (const p of PERSIST) {
        currentTest = `persist B: ${p.name}`;
        try { await p.b(); } catch (e) { check("no exception", false, `${e}\n${e?.stack ?? ""}`); }
        removeSims();
    }
    out({ done: true, phase: "B", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}
async function smoke() {
    results.length = 0;
    currentTest = "smoke";
    await setupWorld();
    check("add-on initialised", M.isReady());
    check("commands registered", COMMAND_DEFS.length > 0, COMMAND_DEFS.map((d) => d.name));
    out({ done: true, phase: "smoke", passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass).length });
}

// ── hooks for the real-client bots ────────────────────────────────────────────
const botReply = (id, obj) => console.warn("FILMCAM_BOT " + JSON.stringify({ id, ...obj }));
async function botHook(req) {
    dim = world.getDimension("overworld");
    const p = req.name ? world.getPlayers({ name: req.name })[0] : undefined;
    if (req.name && !p) return { error: `no player ${req.name}` };
    switch (req.op) {
        case "setup": await setupWorld(); return { ok: true };
        case "player": return { perm: p.playerPermissionLevel, cmd: p.commandPermissionLevel, loc: p.location, admin: M.isAdmin(p) };
        case "wait": await sleep(req.ticks ?? 20); return { tick: system.currentTick };
        default: return { error: `unknown op ${req.op}` };
    }
}

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id === "filmcam_test:bot") {
        let req;
        try { req = JSON.parse(ev.message ?? "{}"); } catch (e) { botReply(-1, { error: String(e) }); return; }
        botHook(req).then((r) => botReply(req.id, r)).catch((e) => botReply(req.id, { error: String(e) }));
    } else if (ev.id === "filmcam_test:run") runAll(ev.message?.trim() || undefined);
    else if (ev.id === "filmcam_test:persist_a") persistA().catch((e) => out({ error: String(e) }));
    else if (ev.id === "filmcam_test:persist_b") persistB().catch((e) => out({ error: String(e) }));
    else if (ev.id === "filmcam_test:smoke") smoke().catch((e) => out({ error: String(e) }));
});
