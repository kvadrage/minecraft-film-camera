// engine/press_engine.js — every press of ours, routed once (spec §2 Presses, §8 opening, §10 taps, decision 16),
// driven through a fake ctx with fake events; the ENGINE handlers are replaced by recorders (and restored).
import { test } from "node:test";
import assert from "node:assert/strict";
import { install, ROUTES, ITEM_HINT_TICKS, HINT_OPTS } from "../../src/behavior_pack/scripts/engine/press_engine.js";
import { ENGINE, PLAN, implement, setStubLogger } from "../../src/behavior_pack/scripts/engine/registry.js";
import { initialState } from "../../src/behavior_pack/scripts/core/viewfinder.js";
import { debounceInit, HINT_VFRAME_REFUSED, HINT_VFRAME_SNAPSHOT } from "../../src/behavior_pack/scripts/core/press.js";
import { serializeCam } from "../../src/behavior_pack/scripts/core/item_data.js";

setStubLogger(() => {});

/** Replace every ENGINE function the routes (and the rewind retry) call with a recorder. */
function recordEngine() {
    const calls = [];
    const saved = {};
    for (const [area, name] of [...Object.values(ROUTES), ["film", "rewindRetry"]]) {
        saved[area] ??= {};
        saved[area][name] = ENGINE[area][name];
        implement(/** @type {any} */ (area), { [name]: (player, press) => calls.push({ fn: `${area}.${name}`, player: player.id, press }) });
    }
    return { calls, restore: () => { for (const [area, fns] of Object.entries(saved)) implement(/** @type {any} */ (area), fns); } };
}

function fakeCtx() {
    const handlers = new Map(), deferred = [], msgs = [], sessions = new Map(), errors = [];
    const c = { tick: 500, handlers, deferred, msgs, sessions, errors, mode: new Map(), sneak: new Map(), slot: 0 };
    const ctx = {
        on: (name, fn) => { handlers.set(name, fn); return () => {}; },
        run: (fn) => deferred.push(fn),
        now: () => c.tick,
        session: (p) => {
            let s = sessions.get(p.id);
            if (!s) sessions.set(p.id, (s = { id: p.id, vf: initialState(), deb: debounceInit(), blockDeb: debounceInit(), itemHintAt: {}, once: new Set() }));
            return s;
        },
        valid: (p) => p.isValid !== false,
        input: { mode: (p) => c.mode.get(p.id) ?? "Touch", sneaking: (p) => c.sneak.get(p.id) ?? false },
        items: { selected: () => c.slot },
        msg: (p, key, args = [], opts = {}) => msgs.push({ player: p.id, key, args, opts }),
        error: (where, err) => errors.push([where, String(err)]),
    };
    install(ctx);
    return { c, ctx };
}
const flush = (c) => { while (c.deferred.length) c.deferred.shift()(); };
const player = (id = "p1") => ({ id, name: id, isValid: true });
/** @param {string} typeId @param {Record<string, string>} [dp] */
const stack = (typeId, dp = {}) => ({ typeId, localizationKey: typeId.replace("filmcam:", "").replace(/(^|_)(\w)/g, (_, __, x) => x.toUpperCase()), getDynamicProperty: (k) => dp[k] });
/** @param {string} typeId @param {boolean} [inv] */
const block = (typeId, inv = false) => ({ typeId, location: { x: 1, y: 2, z: 3 }, dimension: { id: "minecraft:overworld" }, getComponent: (n) => (n === "minecraft:inventory" && inv ? {} : undefined) });

/** Fire a raw event; returns the event (for its cancel flag). */
function use(c, p, s) {
    const ev = { source: p, itemStack: s };
    c.handlers.get("after.itemUse")(ev);
    return ev;
}
function tap(c, p, s, b, first = false, cancel = false) {
    const ev = { player: p, itemStack: s, block: b, blockFace: "North", isFirstEvent: first, cancel };
    c.handlers.get("before.playerInteractWithBlock")(ev);
    return ev;
}
function touch(c, p, s, target = { typeId: "minecraft:cow", id: "-9" }) {
    const ev = { player: p, itemStack: s, target, cancel: false };
    c.handlers.get("before.playerInteractWithEntity")(ev);
    return ev;
}
const CAMERA = () => stack("filmcam:camera", { "filmcam:cam": serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: null }) });
const SHOT_CAMERA = () => stack("filmcam:camera", { "filmcam:cam": serializeCam({ v: 1, id: "abcd1234", mode: "plain", zoom: 1, film: { roll: "r0ll0001", n: 2, cap: 12, by: "A", byId: "1", m: "p1p1" } }) });

test("it subscribes exactly the press events and the selection hint", () => {
    const { c } = fakeCtx();
    assert.deepEqual([...c.handlers.keys()].sort(), ["after.itemUse", "after.playerHotbarSelectedSlotChange", "before.playerInteractWithBlock", "before.playerInteractWithEntity"]);
});

test("camera idle: use → raise (after the rewind retry), Sneak + use → menu; PressInfo carries what the event showed", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        c.slot = 4;
        use(c, p, CAMERA());
        assert.equal(rec.calls.length, 0, "nothing runs inside the event: it is deferred");
        flush(c);
        assert.deepEqual(rec.calls.map((x) => x.fn), ["film.rewindRetry", "viewfinder.raise"]);
        const press = rec.calls[1].press;
        assert.equal(press.action, "raise");
        assert.equal(press.kind, "camera");
        assert.equal(press.source, "use");
        assert.equal(press.itemType, "filmcam:camera");
        assert.equal(press.slot, 4);
        assert.match(press.data, /"id":"abcd1234"/);
        assert.equal(press.tick, 500);
        c.tick += 20;
        c.sneak.set(p.id, true);
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.menu");
        assert.equal(rec.calls.at(-1).press.sneaking, true);
    } finally {
        rec.restore();
    }
});

test("camera idle after a Sneak-lower (a live mark): the Sneak button HELD on a controller (ctx.input.sneakHeld) opens the menu — the PS5's hold ○ + L2 on the raised camera; released, or on touch: raise", () => {
    const { c, ctx } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        ctx.session(p).vf = { s: "idle", sneakAt: 480 }; // ○ pressed on the raised camera lowered it (the mark)...
        c.sneak.set(p.id, true); // ...and is still held: crouched
        let held = true;
        /** @type {any} */ (ctx.input).sneakHeld = () => held;
        c.mode.set(p.id, "Gamepad");
        use(c, p, CAMERA()); // L2 while holding ○
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.menu", "held ○ + L2: the camera menu");
        held = false; // ○ released, the crouch kept (a toggle-crouch setting)
        c.tick += 20;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise", "released: the mark raises");
        held = true;
        c.mode.set(p.id, "Touch"); // touch reports the button as a 1-tick pulse: a held reading is never trusted there
        c.tick += 20;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise", "touch: the mark decides (the toggle left the player crouched)");
        delete (/** @type {any} */ (ctx.input)).sneakHeld; // a ctx without the reading (older fakes): the mark rule alone
        c.mode.set(p.id, "Gamepad");
        c.tick += 20;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise");
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("the debounce: a press counts after 10 quiet ticks; a hold never re-arms (core/press.js)", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const raise = () => rec.calls.filter((x) => x.fn === "viewfinder.raise").length;
        use(c, p, CAMERA()); flush(c);
        c.tick += 4; use(c, p, CAMERA()); flush(c);
        c.tick += 8; use(c, p, CAMERA()); flush(c); // 8 ticks after the last raw event: still the same hold
        assert.equal(raise(), 1);
        c.tick += 10; use(c, p, CAMERA()); flush(c);
        assert.equal(raise(), 2);
    } finally {
        rec.restore();
    }
});

test("camera raised: use = shutter; block / entity taps are cancelled and are the shutter on every input (Touch too)", () => {
    const { c, ctx } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        ctx.session(p).vf = { s: "raised", t: 1, camId: "abcd1234", mode: "plain", zoom: 1, tele: false, anchor: { x: 0, y: 0, z: 0 }, shutterFrom: 0, marker: /** @type {any} */ ({}) };
        use(c, p, CAMERA()); flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.shutter");
        c.tick += 20;
        const t1 = tap(c, p, CAMERA(), block("minecraft:stone"));
        flush(c);
        assert.equal(t1.cancel, true);
        assert.equal(rec.calls.filter((x) => x.fn === "viewfinder.shutter").length, 2, "Touch: a tap on a block within reach is a close-range shot");
        c.tick += 20;
        c.mode.set(p.id, "KeyboardAndMouse");
        const t2 = tap(c, p, CAMERA(), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(t2.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.shutter", "raised: even our table is a shutter tap");
        c.tick += 20;
        const e = touch(c, p, CAMERA());
        flush(c);
        assert.equal(e.cancel, true);
        assert.equal(rec.calls.at(-1).press.entity.typeId, "minecraft:cow");
    } finally {
        rec.restore();
    }
});

test("idle block taps: our table / frame (cancel + action with the block), vanilla-interactive and containers pass, plain blocks raise", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const t = tap(c, p, CAMERA(), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(t.cancel, true);
        const open = rec.calls.at(-1);
        assert.equal(open.fn, "darkroom.open");
        assert.deepEqual({ ...open.press.block, ref: undefined }, { typeId: "filmcam:darkroom_table", location: { x: 1, y: 2, z: 3 }, dimension: "minecraft:overworld", face: "North", ref: undefined });
        c.tick += 20;
        tap(c, p, stack("filmcam:snapshot_color"), block("filmcam:photo_frame"));
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "frames.tap");
        assert.equal(rec.calls.at(-1).press.kind, "snapshot");
        const n = rec.calls.length;
        c.tick += 20;
        const chest = tap(c, p, CAMERA(), block("minecraft:barrel", true));
        c.tick += 20;
        const door = tap(c, p, CAMERA(), block("minecraft:wooden_door"));
        flush(c);
        assert.equal(chest.cancel || door.cancel, false, "vanilla acts: never cancelled");
        assert.equal(rec.calls.length, n, "and nothing of ours runs");
        c.tick += 20;
        const stone = tap(c, p, stack("filmcam:handbook"), block("minecraft:stone"));
        flush(c);
        assert.equal(stone.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "book.open");
    } finally {
        rec.restore();
    }
});

test("vanilla item frames (decision 16): exposed film and a camera with frames refused with the hint and its sound; a snapshot passes with a one-time hint", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const f1 = tap(c, p, stack("filmcam:exposed_film"), block("minecraft:frame"));
        c.tick += 20;
        const f2 = tap(c, p, SHOT_CAMERA(), block("minecraft:glow_frame"));
        c.tick += 20;
        const f3 = tap(c, p, CAMERA(), block("minecraft:frame"));
        flush(c);
        assert.equal(f1.cancel && f2.cancel, true);
        assert.equal(f3.cancel, false, "a camera with no shot frame passes");
        assert.deepEqual(c.msgs.map((m) => [m.key, m.opts]), [[HINT_VFRAME_REFUSED, HINT_OPTS[HINT_VFRAME_REFUSED]], [HINT_VFRAME_REFUSED, HINT_OPTS[HINT_VFRAME_REFUSED]]]);
        assert.deepEqual(HINT_OPTS[HINT_VFRAME_REFUSED], { sound: "random.click", pitch: 0.6 });
        assert.equal(rec.calls.filter((x) => x.fn !== "film.rewindRetry").length, 0, "a refusal is no action");
        c.tick += 20;
        const s1 = tap(c, p, stack("filmcam:snapshot_bw"), block("minecraft:frame"));
        c.tick += 20;
        tap(c, p, stack("filmcam:snapshot_bw"), block("minecraft:frame"));
        flush(c);
        assert.equal(s1.cancel, false);
        assert.equal(c.msgs.filter((m) => m.key === HINT_VFRAME_SNAPSHOT).length, 1, "once per session");
    } finally {
        rec.restore();
    }
});

test("idle entity taps are never presses; an event another add-on cancelled is ignored", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const e = touch(c, p, CAMERA());
        c.tick += 20;
        const t = tap(c, p, CAMERA(), block("filmcam:darkroom_table"), false, true);
        flush(c);
        assert.equal(e.cancel, false);
        assert.equal(t.cancel, true, "still cancelled: someone else did it");
        assert.equal(rec.calls.length, 0);
    } finally {
        rec.restore();
    }
});

test("our blocks with any other item or an empty hand: table → darkroom, frame → frames (kind null); Sneak with an item places like vanilla", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        const t = tap(c, p, stack("minecraft:red_dye"), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(t.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "darkroom.open");
        assert.equal(rec.calls.at(-1).press.kind, null);
        assert.equal(rec.calls.at(-1).press.itemType, "minecraft:red_dye");
        c.tick += 20;
        const f = tap(c, p, undefined, block("filmcam:photo_frame"));
        flush(c);
        assert.equal(f.cancel, true);
        assert.equal(rec.calls.at(-1).fn, "frames.tap");
        assert.equal(rec.calls.at(-1).press.itemType, "");
        const n = rec.calls.length;
        c.tick += 20;
        c.sneak.set(p.id, true);
        const s = tap(c, p, stack("minecraft:dirt"), block("filmcam:darkroom_table"));
        c.tick += 20;
        const plain = tap(c, p, stack("minecraft:dirt"), block("minecraft:stone"));
        flush(c);
        assert.equal(s.cancel || plain.cancel, false);
        assert.equal(rec.calls.length, n);
        // a dye tap never swallows the camera's next press (separate debounce)
        c.sneak.set(p.id, false);
        c.tick += 20;
        tap(c, p, stack("minecraft:red_dye"), block("filmcam:darkroom_table"));
        c.tick += 2;
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.raise");
    } finally {
        rec.restore();
    }
});

test("selection hints: one per kind per ITEM_HINT_TICKS, with the item's name", () => {
    const { c } = fakeCtx();
    const p = player();
    const sel = (s) => c.handlers.get("after.playerHotbarSelectedSlotChange")({ player: p, itemStack: s, newSlotSelected: 1, previousSlotSelected: 0 });
    sel(CAMERA());
    sel(CAMERA());
    sel(stack("filmcam:handbook"));
    sel(stack("minecraft:dirt"));
    sel(undefined);
    c.tick += ITEM_HINT_TICKS;
    sel(CAMERA());
    assert.deepEqual(c.msgs.map((m) => [m.key, m.args]), [
        ["filmcam.msg.item.camera", [{ translate: "Camera" }]],
        ["filmcam.msg.item.handbook", [{ translate: "Handbook" }]],
        ["filmcam.msg.item.camera", [{ translate: "Camera" }]],
    ]);
    assert.ok(c.msgs.every((m) => m.opts.soft === true), "soft: the viewfinder's status (a raise right after) replaces the hint at once");
});

test("a throwing rewind retry (B) is logged and the routed handler still runs: the raise, the shutter, the table", () => {
    const { c, ctx } = fakeCtx();
    const rec = recordEngine();
    const saved = ENGINE.film.rewindRetry;
    try {
        implement("film", { rewindRetry: () => { throw new Error("odd camera state"); } });
        const p = player();
        use(c, p, CAMERA());
        flush(c);
        assert.deepEqual(rec.calls.map((x) => x.fn), ["viewfinder.raise"], "the raise ran although the retry threw");
        assert.deepEqual(c.errors, [["press rewindRetry", "Error: odd camera state"]]);
        c.tick += 20;
        ctx.session(p).vf = { s: "raised", t: 1, camId: "abcd1234", mode: "plain", zoom: 1, tele: false, anchor: { x: 0, y: 0, z: 0 }, shutterFrom: 0, marker: /** @type {any} */ ({}) };
        use(c, p, CAMERA());
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "viewfinder.shutter");
        ctx.session(p).vf = initialState();
        c.tick += 20;
        tap(c, p, CAMERA(), block("filmcam:darkroom_table"));
        flush(c);
        assert.equal(rec.calls.at(-1).fn, "darkroom.open");
        assert.equal(c.errors.length, 3, "each press logged its own retry failure");
    } finally {
        implement("film", { rewindRetry: saved });
        rec.restore();
    }
});

test("a departed player's deferred press does nothing", () => {
    const { c } = fakeCtx();
    const rec = recordEngine();
    try {
        const p = player();
        use(c, p, CAMERA());
        p.isValid = false;
        flush(c);
        assert.equal(rec.calls.length, 0);
        assert.ok(PLAN.viewfinder.raise.callers.includes("press"));
    } finally {
        rec.restore();
    }
});
