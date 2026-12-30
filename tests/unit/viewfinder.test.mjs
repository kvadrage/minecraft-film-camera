// src/behavior_pack/scripts/core/viewfinder.js — run: node --test tests/unit/viewfinder.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CAMERA_ID, MODES, SHUTTER_GUARD_TICKS, SLOT_CHECK_TICKS, TITLE_RESEND_TICKS, RAISE_FOV_EASE, SOUND_RAISE, MSG_HURT, MSG_MOVED,
    initialState, isRaised, sneakLowerTick, normalizeMode, modeStep, cameraSettings, cameraIdOf, newCamId, dueChecks,
    heldCheck, step, lockChangeAction,
} from "../../src/behavior_pack/scripts/core/viewfinder.js";
import { planRestore, serializeMarker, SOUND_LOWER, FOV_CLEAR_COMMAND } from "../../src/behavior_pack/scripts/core/marker.js";
import { NV_SIG, NV_POLL_TICKS } from "../../src/behavior_pack/scripts/core/nv_policy.js";
import { VF_CODE } from "../../src/behavior_pack/scripts/core/ui_codes.js";
import { BASE_FOV, fovForZoom, ZOOM_EASE_S } from "../../src/behavior_pack/scripts/core/zoom.js";

const T0 = 1000;
const DIM = "minecraft:overworld";
const ANCHOR = { x: 0.5, y: 64, z: 0.5, dim: DIM };
const CAM = "cam00001";
const camDp = (id = CAM) => JSON.stringify({ v: 1, id, mode: "plain", zoom: 1, film: null });

const raiseEv = (over = {}) => ({
    type: "raise", tick: T0, camId: CAM, mode: "plain", anchor: ANCHOR,
    locksEnabled: { movement: true, jump: true, sneak: true }, hiddenHud: [], nv: null, ...over,
});

/** Raise from IDLE; returns the RAISED state and the raise effects. */
function raised(over = {}) {
    const out = step(initialState(), raiseEv(over));
    assert.equal(out.state.s, "raised");
    return out;
}

const ops = (fx) => fx.map((e) => e.op);

// ── A fake player executing effects (F20 NV semantics, F26/F27 client state) ───

function fakePlayer(over = {}) {
    return {
        locks: new Set(over.locks ?? []), hud: new Set(over.hud ?? []), title: "", fov: "default", camera: "default",
        nv: over.nv ? { ...over.nv } : null, dp: undefined, thermal: false, tele: null, cancelled: 0,
    };
}

function exec(p, fx) {
    for (const e of fx) {
        switch (e.op) {
            case "markerWrite": p.dp = serializeMarker(e.marker); break;
            case "markerDelete": p.dp = undefined; break;
            case "lock": p.locks.add(e.category); break;
            case "unlock": p.locks.delete(e.category); break;
            case "hudHide": for (const h of e.elements) p.hud.add(h); break;
            case "hudReset": for (const h of e.elements) p.hud.delete(h); break;
            case "firstPerson": p.camera = "first_person"; break;
            case "camClear": p.camera = "default"; p.tele = null; break;
            case "setFov": p.fov = e.fov; break;
            case "fovClear": p.fov = "default"; break;
            case "title": p.title = e.code; break;
            case "titleClear": p.title = "§r"; break;
            case "nvAdd": {
                const c = p.nv;
                if (!c || e.amplifier > c.amplifier) p.nv = { duration: e.duration, amplifier: e.amplifier };
                else if (e.amplifier === c.amplifier && c.duration >= 0 && e.duration >= c.duration) c.duration = e.duration;
                break;
            }
            case "nvRemove": p.nv = null; break;
            case "thermal": p.thermal = e.on; break;
            case "tele": p.tele = e.zoom; p.camera = "tele"; break;
            case "teleEnd": p.tele = null; p.camera = "first_person"; break;
            case "cancel": p.cancelled++; break;
            default: break; // sounds, status, messages, camera item writes: no player state
        }
    }
    return p;
}

const tickNv = (p, n) => {
    if (p.nv && p.nv.duration >= 0) { p.nv.duration -= n; if (p.nv.duration <= 0) p.nv = null; }
};

const view = (p) => ({
    locks: [...p.locks].sort((a, b) => a - b), hud: [...p.hud].sort((a, b) => a - b), overlay: p.title.startsWith("§f§c"),
    fov: p.fov, camera: p.camera, nv: p.nv ? { ...p.nv } : null, thermal: p.thermal, tele: p.tele,
});

/** The restore steps inside a lower's effects (everything planRestore can emit). */
const RESTORE_OPS = new Set(["camClear", "fovClear", "nvAdd", "nvRemove", "titleClear", "hudReset", "unlock", "sound", "markerDelete"]);

// ── Tests ─────────────────────────────────────────────────────────────────────

test("constants and helpers", () => {
    assert.deepEqual(MODES, ["plain", "night", "thermal"]);
    assert.equal(SHUTTER_GUARD_TICKS, 10);
    assert.equal(SLOT_CHECK_TICKS, 5);
    assert.equal(TITLE_RESEND_TICKS, 100);
    assert.equal(RAISE_FOV_EASE, 0.15);
    const s = initialState();
    assert.deepEqual(s, { s: "idle", sneakAt: null });
    assert.equal(isRaised(s), false);
    assert.equal(sneakLowerTick(s), null);
    assert.equal(normalizeMode("night"), "night");
    assert.equal(normalizeMode("x-ray"), "plain");
    assert.equal(modeStep("plain", 1), "night");
    assert.equal(modeStep("thermal", 1), "plain", "wraps forward");
    assert.equal(modeStep("plain", -1), "thermal", "wraps back");
    assert.equal(modeStep("night", 0), "night");
});

test("camera DP helpers: settings with defaults, the id, new ids from an injected rng", () => {
    assert.deepEqual(cameraSettings(JSON.stringify({ v: 1, id: "abc", mode: "thermal", zoom: 1.5 })), { id: "abc", mode: "thermal", zoom: 1.5 });
    assert.deepEqual(cameraSettings(undefined), { id: undefined, mode: "plain", zoom: 1 });
    assert.deepEqual(cameraSettings("{bad"), { id: undefined, mode: "plain", zoom: 1 });
    assert.deepEqual(cameraSettings(JSON.stringify({ v: 2, id: "abc" })), { id: undefined, mode: "plain", zoom: 1 });
    assert.deepEqual(cameraSettings(JSON.stringify({ v: 1, id: "", mode: "x", zoom: "2" })), { id: undefined, mode: "plain", zoom: 1 });
    assert.equal(cameraIdOf(camDp("zz")), "zz");
    let i = 0;
    const seq = [0, 0.5, 0.999, 0.1, 0.2, 0.3, 0.4, 0.99];
    const id = newCamId(() => seq[i++ % seq.length]);
    assert.match(id, /^[0-9a-z]{8}$/);
    assert.equal(id, "0iz37aez");
    assert.equal(newCamId(() => 1), "zzzzzzzz", "rng = 1 is clamped");
});

test("raise: the ordered effects of §2 steps 1–9, the marker written once and first", () => {
    const { state, effects } = raised();
    assert.deepEqual(ops(effects), [
        "markerWrite", "lock", "lock", "lock", "clearVelocity", "hudHide", "firstPerson", "setFov", "title", "sound", "status",
    ]);
    assert.equal(effects.filter((e) => e.op === "markerWrite").length, 1);
    const m = effects[0].marker;
    assert.deepEqual(effects.filter((e) => e.op === "lock").map((e) => e.category), [2, 6, 5], "Movement, Jump, Sneak");
    assert.deepEqual(m.locks, [2, 6, 5], "exactly the planned locks");
    assert.deepEqual(effects.find((e) => e.op === "hudHide").elements, m.hud);
    assert.equal(m.hud.length, 12);
    assert.ok(!m.hud.includes(3), "TouchControls is never hidden");
    assert.deepEqual({ t: m.t, camId: m.camId, title: m.title, fov: m.fov, cam: m.cam, dead: m.dead }, { t: T0, camId: CAM, title: 1, fov: 1, cam: 1, dead: 0 });
    assert.deepEqual(effects.find((e) => e.op === "setFov"), { op: "setFov", fov: BASE_FOV, ease: RAISE_FOV_EASE }, "1× = the default slider value (60°)");
    assert.deepEqual(effects.find((e) => e.op === "title"), { op: "title", code: VF_CODE.plain });
    assert.deepEqual(effects.find((e) => e.op === "sound"), { op: "sound", id: SOUND_RAISE });
    assert.deepEqual(effects.at(-1), { op: "status", hint: true });
    assert.equal(state.t, T0, "the raise tick is the session nonce");
    assert.equal(state.zoom, 1);
    assert.equal(state.shutterFrom, T0 + SHUTTER_GUARD_TICKS);
    assert.deepEqual(state.marker, m, "the in-memory copy equals the written marker");
    assert.deepEqual(state.anchor, ANCHOR);
});

test("raise plans only what is not already so: disabled locks and hidden HUD elements are left alone", () => {
    const { effects } = raised({ locksEnabled: { movement: true, jump: false, sneak: true }, hiddenHud: [0, 4, 11] });
    const m = effects[0].marker;
    assert.deepEqual(m.locks, [2, 5]);
    assert.deepEqual(effects.filter((e) => e.op === "lock").map((e) => e.category), [2, 5]);
    for (const h of [0, 4, 11, 3]) assert.ok(!m.hud.includes(h), `HUD ${h} not ours`);
    const all = raised({ hiddenHud: [0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12] }).effects;
    assert.equal(all.some((e) => e.op === "hudHide"), false, "nothing to hide: no hudHide");
});

test("raise: a new camera id is written right after the marker; the first raise ever ends with the chat hint", () => {
    const { effects } = raised({ camIdNew: true, firstEver: true });
    assert.deepEqual(effects[1], { op: "cameraInit", camId: CAM });
    assert.deepEqual(effects.at(-1), { op: "firstHint" });
});

test("raise in a night mode: NV planned in the marker before it is added; thermal starts its markers", () => {
    const night = raised({ mode: "night" });
    const m = night.effects[0].marker;
    assert.deepEqual(m.nv, { own: 1, at: T0, prev: null });
    const add = night.effects.findIndex((e) => e.op === "nvAdd");
    assert.ok(add > 0, "added after the marker write");
    assert.deepEqual(night.effects[add], { op: "nvAdd", duration: NV_SIG, amplifier: 0, showParticles: false });
    assert.deepEqual(night.effects.find((e) => e.op === "title"), { op: "title", code: VF_CODE.night });
    assert.equal(night.effects.some((e) => e.op === "thermal"), false);

    const th = raised({ mode: "thermal" });
    assert.deepEqual(th.effects.find((e) => e.op === "thermal"), { op: "thermal", on: true });
    assert.deepEqual(th.effects.find((e) => e.op === "title"), { op: "title", code: VF_CODE.thermal });

    const potion = raised({ mode: "night", nv: { duration: 3600, amplifier: 0 } });
    assert.equal(potion.effects.some((e) => e.op === "nvAdd"), false, "a potion with > 300 left: nothing added");
    assert.deepEqual(potion.effects[0].marker.nv, { own: 0, at: null, prev: { d: 3600, a: 0, t: T0 } });
});

test("raise: zoom resets to 1× unless keepZoom (the R5 fallback); telephoto only when allowed", () => {
    assert.equal(raised({ zoom: 2 }).state.zoom, 1);
    const k = raised({ zoom: 1.5, keepZoom: true });
    assert.equal(k.state.zoom, 1.5);
    assert.ok(Math.abs(k.effects.find((e) => e.op === "setFov").fov - 42.10) < 0.01);
    const tele = raised({ zoom: 4, keepZoom: true, tele: true });
    assert.equal(tele.effects.find((e) => e.op === "setFov").fov, 30);
    assert.deepEqual(tele.effects.find((e) => e.op === "tele"), { op: "tele", zoom: 4 });
    const off = raised({ zoom: 8, keepZoom: true, tele: false });
    assert.equal(off.state.zoom, 2, "telephoto off: 8× becomes 2×");
    assert.equal(off.effects.some((e) => e.op === "tele"), false);
    assert.equal(raised({ mode: "sepia" }).state.mode, "plain", "an unknown stored mode raises in plain view");
});

test("a raise while raised is ignored; events while IDLE do nothing", () => {
    const { state } = raised();
    const again = step(state, raiseEv({ tick: T0 + 30 }));
    assert.equal(again.state, state);
    assert.deepEqual(again.effects, []);
    const idle = initialState();
    for (const ev of [
        { type: "shutter", tick: 5 }, { type: "zoom", tick: 5, delta: 1 }, { type: "mode", tick: 5, delta: 1 },
        { type: "button", tick: 5, button: "sneak" }, { type: "button", tick: 5, button: "jump" },
        { type: "exit", tick: 5, reason: "slot" }, { type: "hurt", tick: 5, damage: 4, health: 2 }, { type: "die", tick: 5 },
        { type: "foreignLock", tick: 5, category: 2 }, { type: "tick", tick: 5, location: ANCHOR }, { type: "nvPoll", tick: 5, nv: null },
        { type: "commit", tick: 5 }, { type: "breakBlock" }, { type: "attack" }, { type: "settings", tick: 5, tele: false },
    ]) {
        const out = step(idle, ev);
        assert.equal(out.state, idle, ev.type);
        assert.deepEqual(out.effects, [], ev.type);
    }
});

/** Every exit, as an event builder on a raised state at tick tk with NV reading nv. */
const EXITS = {
    sneak: (tk, nv) => ({ type: "button", tick: tk, button: "sneak", nv }),
    jump: (tk, nv) => ({ type: "button", tick: tk, button: "jump", nv }),
    hotbar: (tk, nv) => ({ type: "exit", tick: tk, reason: "slot", nv }),
    drop: (tk, nv) => ({ type: "exit", tick: tk, reason: "drop", nv }),
    dimensionEvent: (tk, nv) => ({ type: "exit", tick: tk, reason: "dimension", nv }),
    spectator: (tk, nv) => ({ type: "exit", tick: tk, reason: "spectator", nv }),
    riding: (tk, nv) => ({ type: "exit", tick: tk, reason: "riding", nv }),
    release: (tk, nv) => ({ type: "exit", tick: tk, reason: "release", nv }),
    fix: (tk, nv) => ({ type: "exit", tick: tk, reason: "fix", nv }),
    error: (tk, nv) => ({ type: "exit", tick: tk, reason: "error", nv }),
    hurt: (tk, nv) => ({ type: "hurt", tick: tk, damage: 2, health: 14, nv }),
    slotCheckItem: (tk, nv) => ({ type: "tick", tick: tk, held: { typeId: "minecraft:stick", cam: undefined, dim: DIM }, nv }),
    slotCheckOtherCamera: (tk, nv) => ({ type: "tick", tick: tk, held: { typeId: CAMERA_ID, cam: camDp("other123"), dim: DIM }, nv }),
    slotCheckDimension: (tk, nv) => ({ type: "tick", tick: tk, held: { typeId: CAMERA_ID, cam: camDp(), dim: "minecraft:nether" }, nv }),
    drift: (tk, nv) => ({ type: "tick", tick: tk, location: { x: 0.9, y: 64, z: 0.5, dim: DIM }, nv }),
    // someone else's /inputpermission on a category we never lock (Camera)
    foreignLockOther: (tk, nv) => ({ type: "foreignLock", tick: tk, category: 1, enabled: false, current: false, nv }),
    // someone else gave Movement back while raised (it reads enabled now)
    foreignLockEnable: (tk, nv) => ({ type: "foreignLock", tick: tk, category: 2, enabled: true, current: true, nv }),
};

for (const mode of MODES) {
    for (const [name, mkEv] of Object.entries(EXITS)) {
        test(`exit "${name}" in ${mode} view: restore equals the marker and the player is back where it was`, () => {
            const p = fakePlayer({ locks: [1], hud: [11] });
            const original = view(p);
            const r = step(initialState(), raiseEv({ mode, hiddenHud: [...p.hud] }));
            exec(p, r.effects);
            assert.notDeepEqual(view(p), original);
            const tk = T0 + 37;
            tickNv(p, 37);
            const ev = mkEv(tk, p.nv);
            const out = step(r.state, ev);
            assert.equal(out.state.s, "idle");
            const used = r.state.marker; // never a dropped category: every exit restores the whole marker
            const restore = out.effects.filter((e) => RESTORE_OPS.has(e.op));
            assert.deepEqual(restore, planRestore(used, { nv: ev.nv, now: tk }), "the restore steps are exactly the marker's plan");
            assert.deepEqual(out.effects.filter((e) => e.op === "unlock").map((e) => e.category), used.locks.slice().reverse());
            assert.equal(out.effects.filter((e) => e.op === "markerDelete").length, 1);
            assert.equal(out.effects.some((e) => e.op === "markerWrite"), false, "a lower never rewrites the marker");
            assert.deepEqual(out.effects.find((e) => e.op === "cameraWrite"), { op: "cameraWrite", camId: CAM, mode, zoom: 1 });
            assert.deepEqual(out.effects.at(-1), { op: "rewindRetry" });
            if (mode === "thermal") assert.deepEqual(out.effects[0], { op: "thermal", on: false }, "the markers stop first");
            if (mode !== "plain") assert.ok(out.effects.some((e) => e.op === "nvRemove"), "ours removed by this event's reading");
            if (name === "foreignLockEnable") p.locks.delete(2); // the foreign /inputpermission re-enabled Movement itself
            exec(p, out.effects);
            assert.deepEqual(view(p), original);
            assert.equal(p.dp, undefined);
        });
    }
}

test("exit messages: hurt and moved say why; Sneak sets the 'lowered by Sneak' mark, a session without one gets none from the other exits", () => {
    const { state } = raised();
    const hurt = step(state, EXITS.hurt(T0 + 20, null));
    assert.deepEqual(hurt.effects.find((e) => e.op === "message"), { op: "message", key: MSG_HURT });
    const moved = step(state, EXITS.drift(T0 + 20, null));
    assert.deepEqual(moved.effects.find((e) => e.op === "message"), { op: "message", key: MSG_MOVED });
    assert.equal(step(state, EXITS.release(T0 + 20, null)).effects.some((e) => e.op === "message"), false);
    const sneak = step(state, EXITS.sneak(T0 + 20, null));
    assert.equal(sneakLowerTick(sneak.state), T0 + 20);
    for (const name of ["jump", "hotbar", "hurt", "drift", "error"]) {
        assert.equal(sneakLowerTick(step(state, EXITS[name](T0 + 20, null)).state), null, name);
    }
});

test("the 'lowered by Sneak' mark (the touch Sneak toggle): kept through raises and every other lower until the player's next Sneak press while lowered", () => {
    // retail walk, touch 1.26.70.3: the Sneak tap that lowers the camera also turns crouching on, and the client
    // re-asserts it — the player stays crouched until they press Sneak again, however the camera goes up and down
    const s1 = step(raised().state, EXITS.sneak(T0 + 20, null)).state;
    assert.equal(sneakLowerTick(s1), T0 + 20);
    const up = step(s1, raiseEv({ tick: T0 + 400 }));
    assert.equal(up.state.s, "raised");
    assert.equal(sneakLowerTick(up.state), T0 + 20, "a raise carries the mark into the session");
    for (const name of ["jump", "hotbar", "drop", "hurt", "drift", "slotCheckItem", "riding", "release", "fix", "error", "foreignLockOther"]) {
        assert.equal(sneakLowerTick(step(up.state, EXITS[name](T0 + 437, null)).state), T0 + 20, `${name}: the crouch is still on, the mark kept`);
    }
    assert.equal(sneakLowerTick(step(up.state, { type: "die", tick: T0 + 437 }).state), T0 + 20, "death keeps it (a stale mark is harmless: it only matters while sneaking)");
    assert.equal(sneakLowerTick(step(up.state, EXITS.sneak(T0 + 437, null)).state), T0 + 437, "a Sneak lower in the new session renews it");
    const zoomed = step(up.state, { type: "zoom", tick: T0 + 410, delta: 1 }).state;
    assert.equal(sneakLowerTick(step(zoomed, EXITS.jump(T0 + 437, null)).state), T0 + 20, "zoom and mode steps keep it in the session");

    const down = step(up.state, EXITS.jump(T0 + 437, null)).state;
    const jump = step(down, { type: "button", tick: T0 + 500, button: "jump" });
    assert.equal(jump.state, down, "a Jump press while lowered: nothing");
    const same = step(down, { type: "button", tick: T0 + 20, button: "sneak" });
    assert.equal(same.state, down, "a Sneak press in the mark's own tick is the lowering press itself: kept");
    const next = step(down, { type: "button", tick: T0 + 900, button: "sneak" });
    assert.deepEqual(next.effects, []);
    assert.equal(next.state.s, "idle");
    assert.equal(sneakLowerTick(next.state), null, "the next Sneak press (the toggle off, or a new hold) clears it");
    assert.equal(next.state.why, "jump", "the last lower's reason stays (diagnostics)");
    const fresh = step(next.state, raiseEv({ tick: T0 + 950 })).state;
    assert.equal(sneakLowerTick(step(fresh, EXITS.jump(T0 + 990, null)).state), null, "after the clear the next sessions carry none");
});

test("Jump only lowers (decision 13): no menu, no shutter; the next raise is a fresh session", () => {
    const { state } = raised({ mode: "night" });
    const out = step(state, EXITS.jump(T0 + 15, { duration: NV_SIG - 15, amplifier: 0 }));
    assert.equal(out.state.s, "idle");
    assert.equal(out.effects.some((e) => e.op === "shutter"), false);
    assert.ok(out.effects.some((e) => e.op === "nvRemove"));
    const again = step(out.state, raiseEv({ tick: T0 + 40 }));
    assert.equal(again.state.t, T0 + 40);
    assert.equal(again.effects[0].marker.t, T0 + 40, "a new nonce");
});

test("hurt: no damage → nothing; lethal → the death path (dead = 1 first, client steps, marker kept); entityDie after it → nothing", () => {
    const { state } = raised({ mode: "thermal" });
    const none = step(state, { type: "hurt", tick: T0 + 5, damage: 0, health: 20 });
    assert.equal(none.state, state);
    assert.deepEqual(none.effects, []);
    const lethal = step(state, { type: "hurt", tick: T0 + 5, damage: 30, health: 0, nv: { duration: NV_SIG - 5, amplifier: 0 } });
    assert.equal(lethal.state.s, "idle");
    assert.deepEqual(ops(lethal.effects), ["thermal", "markerWrite", "camClear", "fovClear", "titleClear", "hudReset", "unlock", "unlock", "unlock"]);
    assert.equal(lethal.effects[1].marker.dead, 1);
    assert.equal(lethal.effects[1].marker.t, T0);
    for (const op of ["markerDelete", "nvRemove", "nvAdd", "sound", "cameraWrite"]) assert.ok(!ops(lethal.effects).includes(op), op);
    const die = step(lethal.state, { type: "die", tick: T0 + 6 });
    assert.deepEqual(die.effects, [], "the death path runs once");
});

test("entityDie while raised: the death path", () => {
    const { state } = raised();
    const out = step(state, { type: "die", tick: T0 + 9 });
    assert.equal(out.state.s, "idle");
    assert.equal(out.effects[0].op, "markerWrite");
    assert.equal(out.effects[0].marker.dead, 1);
    assert.deepEqual(out.effects.slice(1), planRestore(state.marker, { death: true }).slice(1));
});

test("lock changes while raised (our own fire the event too): a re-lock of ours and a stale unlock are ignored; anything else lowers with the whole marker — no category is ever dropped", () => {
    const { state } = raised();
    const m = state.marker;
    // the classifier
    assert.equal(lockChangeAction(m, 2, false, false), "ignore", "Movement disabled: ours (any delay, any repeat) or a re-lock — nothing visible changed");
    assert.equal(lockChangeAction(m, 6, false, undefined), "ignore");
    assert.equal(lockChangeAction(m, 5, true, false), "ignore", "Sneak 'enabled' but disabled now: a stale unlock of an earlier session");
    assert.equal(lockChangeAction(m, 2, true, true), "lower", "someone gave Movement back");
    assert.equal(lockChangeAction(m, 2, true, undefined), "lower", "unknown state: lowering restores everything");
    assert.equal(lockChangeAction(m, 1, false, false), "lower", "a category we never lock (Camera): someone else controls the player");
    assert.equal(lockChangeAction(m, 1, true, true), "lower");
    assert.equal(lockChangeAction({ ...m, locks: [2, 5] }, 6, false, false), "lower", "Jump was not ours (disabled before the raise)");
    // the reducer
    for (const [category, enabled, current] of [[2, false, false], [6, false, false], [5, false, true], [2, true, false], [6, true, false]]) {
        const out = step(state, { type: "foreignLock", tick: T0 + 50, category, enabled, current, nv: null });
        assert.equal(out.state, state, `${category}/${enabled}/${current}: still raised`);
        assert.deepEqual(out.effects, [], `${category}/${enabled}/${current}: nothing done`);
    }
    for (const ev of [{ category: 6, enabled: true, current: true }, { category: 1, enabled: false, current: false }]) {
        const out = step(state, { type: "foreignLock", tick: T0 + 50, ...ev, nv: null });
        assert.equal(out.state.s, "idle", JSON.stringify(ev));
        assert.equal(out.effects.some((e) => e.op === "markerWrite"), false, "the marker is never rewritten without a category");
        assert.deepEqual(out.effects.filter((e) => e.op === "unlock").map((e) => e.category), [5, 6, 2], "every lock of ours re-enabled");
        assert.equal(out.state.why, "foreignLock");
    }
    // an event without `enabled` (unknown) on a held category is never a reason to drop or lower
    assert.equal(step(state, { type: "foreignLock", tick: T0 + 50, category: 2, nv: null }).state, state);
});

test("tick in a night mode: the reading comes every tick and any exit removes ours with it; the NV poll still runs only on its due ticks", () => {
    for (const mode of ["night", "thermal"]) {
        const { state } = raised({ mode });
        const nvAt = (t) => ({ duration: NV_SIG - (t - T0), amplifier: 0 });
        // a non-poll tick with the reading and nothing wrong: no poll, no marker write
        assert.deepEqual(step(state, { type: "tick", tick: T0 + 3, location: ANCHOR, nv: nvAt(T0 + 3) }).effects, [], `${mode}: no poll off schedule`);
        // ours low but off schedule: still no re-add until the due tick
        const low = { duration: 300, amplifier: 0 };
        assert.deepEqual(step(state, { type: "tick", tick: T0 + 7, location: ANCHOR, nv: low }).effects, []);
        assert.deepEqual(ops(step(state, { type: "tick", tick: T0 + 20, location: ANCHOR, nv: { duration: NV_SIG - 20, amplifier: 0 } }).effects), [], "due, ours fine: nothing");
        // drift at a non-poll tick (3): ours removed
        const drift = step(state, { type: "tick", tick: T0 + 3, location: { x: 0.9, y: 64, z: 0.5, dim: DIM }, nv: nvAt(T0 + 3) });
        assert.equal(drift.state.s, "idle");
        assert.ok(drift.effects.some((e) => e.op === "nvRemove"), `${mode}: drift removes ours`);
        assert.equal(drift.state.why, "moved");
        // the held check at tick 5 (not an NV poll tick): ours removed
        const held = step(state, { type: "tick", tick: T0 + 5, held: { typeId: "minecraft:stick", cam: undefined, dim: DIM }, location: ANCHOR, nv: nvAt(T0 + 5) });
        assert.equal(held.state.s, "idle");
        assert.ok(held.effects.some((e) => e.op === "nvRemove"), `${mode}: the held check removes ours`);
        assert.equal(held.state.why, "slot");
        // the old engine sent no reading off schedule: then nothing could be removed (why the engine reads every tick)
        assert.equal(step(state, { type: "tick", tick: T0 + 3, location: { x: 0.9, y: 64, z: 0.5, dim: DIM } }).effects.some((e) => e.op === "nvRemove"), false);
    }
});

test("tick: the location in another dimension lowers as 'dimension' before the drift check — no 'you moved' (a portal or /tp, seen before playerDimensionChange)", () => {
    const { state } = raised({ mode: "night" });
    const out = step(state, { type: "tick", tick: T0 + 3, location: { x: 0.5, y: 128, z: 0.5, dim: "minecraft:nether" }, nv: { duration: NV_SIG - 3, amplifier: 0 } });
    assert.equal(out.state.s, "idle");
    assert.equal(out.state.why, "dimension");
    assert.equal(out.effects.some((e) => e.op === "message"), false, "no 'Camera lowered: you moved'");
    assert.ok(out.effects.some((e) => e.op === "nvRemove"), "ours removed");
    // the same place in another dimension (an exact /tp): still a dimension exit
    assert.equal(step(state, { type: "tick", tick: T0 + 3, location: { ...ANCHOR, dim: "minecraft:the_end" } }).state.why, "dimension");
    // the raise dimension, a small sway: no exit
    assert.equal(step(state, { type: "tick", tick: T0 + 3, location: { x: 0.6, y: 64.1, z: 0.4, dim: DIM } }).state, state);
});

test("a lowered state records why (diagnostics only); the death path says death; a fresh IDLE has none", () => {
    const { state } = raised();
    assert.equal(step(state, EXITS.jump(T0 + 20, null)).state.why, "jump");
    assert.equal(step(state, EXITS.hotbar(T0 + 20, null)).state.why, "slot");
    assert.equal(step(state, EXITS.slotCheckDimension(T0 + 20, null)).state.why, "dimension");
    assert.equal(step(state, EXITS.hurt(T0 + 20, null)).state.why, "hurt");
    assert.equal(step(state, { type: "die", tick: T0 + 20 }).state.why, "death");
    assert.equal(step(state, { type: "hurt", tick: T0 + 20, damage: 30, health: 0 }).state.why, "death");
    assert.equal(initialState().why, undefined);
    assert.equal(step(state, { type: "leave" }).state.why, undefined, "leave is not a lower");
});

test("zoom while raised: absolute FOV per step, ends do nothing, telephoto enter / switch / leave; never lowers", () => {
    let { state } = raised({ tele: true });
    const z = (delta) => {
        const out = step(state, { type: "zoom", tick: T0 + 20, delta });
        assert.equal(out.state.s, "raised");
        state = out.state;
        return out.effects;
    };
    assert.deepEqual(z(-1), [], "1× is the bottom");
    let fx = z(1);
    assert.deepEqual(ops(fx), ["setFov", "sound", "status"]);
    assert.ok(Math.abs(fx[0].fov - 42.10) < 0.01);
    assert.equal(fx[0].ease, ZOOM_EASE_S);
    assert.deepEqual(fx[1], { op: "sound", id: "random.click", pitch: 0.9 });
    fx = z(1);
    assert.ok(Math.abs(fx[0].fov - 32.20) < 0.01);
    fx = z(1);
    assert.deepEqual(ops(fx), ["setFov", "tele", "sound", "status"], "entering the telephoto: FOV 30 then the dolly");
    assert.equal(fx[0].fov, 30);
    assert.deepEqual(fx[1], { op: "tele", zoom: 4 });
    fx = z(1);
    assert.deepEqual(ops(fx), ["tele", "sound", "status"], "4× → 8×: only the dolly factor changes");
    assert.deepEqual(z(1), [], "8× is the top");
    z(-1);
    fx = z(-1);
    assert.deepEqual(ops(fx), ["teleEnd", "setFov", "sound", "status"], "leaving: first person, then f(2)");
    assert.equal(fx[1].fov, fovForZoom(2));
    assert.equal(state.zoom, 2);
    const noTele = raised({ tele: false }).state;
    const s2 = step(step(noTele, { type: "zoom", tick: T0, delta: 1 }).state, { type: "zoom", tick: T0, delta: 1 }).state;
    assert.equal(s2.zoom, 2);
    assert.deepEqual(step(s2, { type: "zoom", tick: T0, delta: 1 }).effects, [], "without telephoto 2× is the top");
});

test("mode changes: overlay code, NV on entering and leaving the night modes (write-ahead), thermal on/off; never lowers", () => {
    const p = fakePlayer();
    let r = raised();
    exec(p, r.effects);
    let state = r.state;
    const lockedBefore = state.marker.locks;

    let out = step(state, { type: "mode", tick: T0 + 20, delta: 1, nv: p.nv });
    assert.deepEqual(ops(out.effects), ["title", "markerWrite", "nvAdd", "status"], "plain → night: the marker records ours before the add");
    assert.equal(out.effects[0].code, VF_CODE.night);
    assert.deepEqual(out.effects[1].marker.nv, { own: 1, at: T0 + 20, prev: null });
    exec(p, out.effects);
    state = out.state;
    assert.equal(state.s, "raised");

    out = step(state, { type: "mode", tick: T0 + 30, delta: 1, nv: p.nv });
    assert.deepEqual(ops(out.effects), ["title", "thermal", "status"], "night → thermal: NV stays, no marker write");
    assert.deepEqual(out.effects[1], { op: "thermal", on: true });
    exec(p, out.effects);
    state = out.state;

    tickNv(p, 20);
    out = step(state, { type: "mode", tick: T0 + 40, delta: 1, nv: p.nv });
    assert.deepEqual(ops(out.effects), ["title", "nvRemove", "markerWrite", "thermal", "status"], "thermal → plain: remove ours, then record it");
    assert.deepEqual(out.effects[2].marker.nv, { own: 0, at: null, prev: null });
    assert.deepEqual(out.effects[3], { op: "thermal", on: false });
    exec(p, out.effects);
    state = out.state;
    assert.equal(p.nv, null);
    assert.equal(state.mode, "plain");
    assert.deepEqual(state.marker.locks, lockedBefore, "a mode change never touches the locks");
    assert.equal(step(state, { type: "mode", tick: T0 + 50, delta: -1, nv: null }).state.mode, "thermal", "x+ from plain wraps to thermal");
});

test("NV poll: nothing in plain view; ours refreshed below 400 (marker before the add); a steady potion writes nothing", () => {
    const plain = raised().state;
    assert.deepEqual(step(plain, { type: "nvPoll", tick: T0 + 20, nv: null }).effects, []);
    const night = raised({ mode: "night" }).state;
    assert.deepEqual(step(night, { type: "nvPoll", tick: T0 + 20, nv: { duration: NV_SIG - 20, amplifier: 0 } }).effects, []);
    const low = step(night, { type: "nvPoll", tick: T0 + 220, nv: { duration: NV_SIG - 220, amplifier: 0 } });
    assert.deepEqual(ops(low.effects), ["markerWrite", "nvAdd"]);
    assert.equal(low.state.marker.nv.at, T0 + 220);
    const potion = raised({ mode: "night", nv: { duration: 3600, amplifier: 0 } }).state;
    assert.deepEqual(step(potion, { type: "nvPoll", tick: T0 + 20, nv: { duration: 3580, amplifier: 0 } }).effects, []);
    const milk = step(potion, { type: "nvPoll", tick: T0 + 40, nv: null });
    assert.deepEqual(ops(milk.effects), ["markerWrite", "nvAdd"], "milk: ours comes back");
    assert.equal(milk.state.marker.nv.prev, null);
});

test("dueChecks: held every 5 ticks, NV every 20 in night modes, the title every 100, location every tick", () => {
    const plain = raised().state;
    assert.deepEqual(dueChecks(plain, T0), { held: false, location: true, nv: false, title: false });
    assert.equal(dueChecks(plain, T0 + 5).held, true);
    assert.equal(dueChecks(plain, T0 + 7).held, false);
    assert.equal(dueChecks(plain, T0 + NV_POLL_TICKS).nv, false, "plain view: no NV poll");
    assert.equal(dueChecks(raised({ mode: "night" }).state, T0 + NV_POLL_TICKS).nv, true);
    assert.equal(dueChecks(raised({ mode: "thermal" }).state, T0 + 30).nv, false);
    assert.equal(dueChecks(plain, T0 + 100).title, true);
    assert.deepEqual(dueChecks(initialState(), T0 + 100), { held: false, location: false, nv: false, title: false });
});

test("tick: a good camera and no drift keep the camera raised; the title is re-sent every 100 ticks", () => {
    const { state } = raised({ mode: "thermal" });
    const ok = step(state, { type: "tick", tick: T0 + 5, held: { typeId: CAMERA_ID, cam: camDp(), dim: DIM }, location: { x: 0.6, y: 64.1, z: 0.4, dim: DIM } });
    assert.equal(ok.state, state);
    assert.deepEqual(ok.effects, []);
    const title = step(state, { type: "tick", tick: T0 + 100, location: ANCHOR });
    assert.deepEqual(title.effects, [{ op: "title", code: VF_CODE.thermal }]);
    const both = step(raised({ mode: "night" }).state, { type: "tick", tick: T0 + 300, location: ANCHOR, nv: { duration: NV_SIG - 300, amplifier: 0 } });
    assert.deepEqual(ops(both.effects), ["title", "markerWrite", "nvAdd"]);
    assert.equal(heldCheck(state, { typeId: CAMERA_ID, cam: camDp(), dim: DIM }), "ok");
    assert.equal(heldCheck(state, { typeId: CAMERA_ID, cam: camDp(), dim: undefined }), "ok", "dimension unknown: not a change");
    assert.equal(heldCheck(state, { typeId: undefined, cam: undefined, dim: DIM }), "slot", "empty hand");
});

test("shutter: ignored for 10 ticks after the raise, then the pose's mode and zoom; never lowers", () => {
    let { state } = raised({ mode: "night" });
    assert.deepEqual(step(state, { type: "shutter", tick: T0 }).effects, [], "the raise tick itself");
    assert.deepEqual(step(state, { type: "shutter", tick: T0 + SHUTTER_GUARD_TICKS - 1 }).effects, [], "the 10th tick of the guard");
    assert.deepEqual(step(state, { type: "shutter", tick: T0 + SHUTTER_GUARD_TICKS }).effects, [{ op: "shutter", mode: "night", zoom: 1 }],
        "the guard is exactly 10 ticks: T0 + 10 counts");
    state = step(state, { type: "zoom", tick: T0 + 11, delta: 1 }).state;
    const out = step(state, { type: "shutter", tick: T0 + 12 });
    assert.deepEqual(out.effects, [{ op: "shutter", mode: "night", zoom: 1.5 }]);
    assert.equal(out.state.s, "raised");
});

test("a frame commit or a film change while raised re-renders the status and never lowers", () => {
    const { state } = raised();
    for (const type of ["commit", "film"]) {
        const out = step(state, { type, tick: T0 + 30 });
        assert.equal(out.state, state);
        assert.deepEqual(out.effects, [{ op: "status" }]);
    }
});

test("settings: telephoto switched off drops 4×/8× to 2×; on just widens the ladder", () => {
    let { state } = raised({ tele: true, zoom: 8, keepZoom: true });
    const off = step(state, { type: "settings", tick: T0 + 3, tele: false });
    assert.deepEqual(ops(off.effects), ["teleEnd", "setFov", "sound", "status"]);
    assert.equal(off.state.zoom, 2);
    assert.equal(off.state.tele, false);
    const mid = raised({ tele: true, zoom: 1.5, keepZoom: true }).state;
    const quiet = step(mid, { type: "settings", tick: T0 + 3, tele: false });
    assert.deepEqual(quiet.effects, []);
    assert.equal(quiet.state.tele, false);
    assert.equal(step(quiet.state, { type: "settings", tick: T0 + 4, tele: true }).state.tele, true);
});

test("guards: a raised photographer's block breaks and attacks are cancelled", () => {
    const { state } = raised();
    assert.deepEqual(step(state, { type: "breakBlock" }).effects, [{ op: "cancel" }]);
    assert.deepEqual(step(state, { type: "attack" }).effects, [{ op: "cancel" }]);
    assert.equal(step(state, { type: "attack" }).state, state);
});

test("leave drops the in-memory state only: no effects, the marker waits for the next spawn", () => {
    const { state } = raised();
    const out = step(state, { type: "leave" });
    assert.deepEqual(out, { state: initialState(), effects: [] });
});

test("a whole session: a low potion topped up by ours, zoom and modes, then Sneak — the player keeps the potion's real remainder", () => {
    const p = fakePlayer({ nv: { duration: 250, amplifier: 0 } });
    let r = step(initialState(), raiseEv({ mode: "night", nv: p.nv }));
    exec(p, r.effects);
    let state = r.state;
    assert.deepEqual(p.nv, { duration: NV_SIG, amplifier: 0 }, "ours took over the low potion");
    for (let t = T0 + 1; t <= T0 + 100; t++) {
        tickNv(p, 1);
        const due = dueChecks(state, t);
        const ev = { type: "tick", tick: t, location: ANCHOR };
        if (due.held) ev.held = { typeId: CAMERA_ID, cam: camDp(), dim: DIM };
        if (due.nv) ev.nv = p.nv;
        r = step(state, ev);
        exec(p, r.effects);
        state = r.state;
        if (t === T0 + 30) { r = step(state, { type: "zoom", tick: t, delta: 1 }); exec(p, r.effects); state = r.state; }
        if (t === T0 + 60) { r = step(state, { type: "mode", tick: t, delta: 1, nv: p.nv }); exec(p, r.effects); state = r.state; }
        assert.equal(state.s, "raised", `t=${t}`);
    }
    assert.equal(p.thermal, true);
    r = step(state, { type: "button", tick: T0 + 100, button: "sneak", nv: p.nv });
    exec(p, r.effects);
    assert.deepEqual(view(p), {
        locks: [], hud: [], overlay: false, fov: "default", camera: "default",
        nv: { duration: 150, amplifier: 0 }, thermal: false, tele: null,
    });
    assert.equal(p.dp, undefined);
    assert.equal(sneakLowerTick(r.state), T0 + 100);
    assert.ok(r.effects.some((e) => e.op === "fovClear" && e.fallback === FOV_CLEAR_COMMAND));
    assert.ok(r.effects.some((e) => e.op === "sound" && e.id === SOUND_LOWER));
});
