// engine/film_area.js — area B's film lifecycle around the world film store (spec §7, §14 "film_store", decision 14):
// the rewind, the eject with its confirmation, the pending set and rewindRetry, the sightings, the prune, the
// operators' store-full pointer. Driven by fakes (the real film store and work queue).
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createFilmArea, cameraDevelops, DEATH_RADIUS, ITEM_SWEEP_RADIUS } from "../../src/behavior_pack/scripts/engine/film_area.js";
import { ENGINE } from "../../src/behavior_pack/scripts/engine/registry.js";
import { encodeStoreFrame } from "../../src/behavior_pack/scripts/core/codec.js";
import {
    commitStoreFrame, rollInfo, frameKey, rollKey, decodeRollRecord, ORPHAN_AGE, OP_HINT_TICKS, TICKS_PER_HOUR, planAutoPrune,
} from "../../src/behavior_pack/scripts/core/film_store.js";
import { CAM_DP, FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, parseCam, parseFilmData, serializeFilm } from "../../src/behavior_pack/scripts/core/item_data.js";
import {
    fakeCtx, fakeEnv, fakeDimension, fakePlayer, cameraStack, FakeStack, itemEntity, flush, tick,
} from "./engine_capture_fakes.mjs";
import { assertLangArgs } from "./lang_args.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

const W = 80, H = 60;
const header = (tick) => ({ v: 1, w: W, h: H, pal: 1, mode: "plain", zoom: 1, by: "Alex", byId: "-100", tick, top: [], mobs: [], who: [] });

/** Store `n` frames of a roll as shot by player p (the commit's own store call), → the roll. */
function storeFrames(f, p, roll, n, tick0 = 500) {
    for (let i = 0; i < n; i++) {
        const r = commitStoreFrame(f.store, { roll, itemN: i, frame: encodeStoreFrame(header(tick0 + i), new Uint32Array(W * H)), by: p.name, byId: p.id, playerId: p.id, playerName: p.name, now: f.c.tick });
        assert.equal(r.ok, true);
    }
    return roll;
}

function setup(o = {}) {
    const f = fakeCtx();
    const env = fakeEnv({ answers: o.answers });
    const dim = fakeDimension(f.c);
    const p = fakePlayer({ dim });
    f.c.players.push(p);
    const film = createFilmArea(f.ctx, env);
    const refreshed = [];
    const orig = ENGINE.viewfinder.refreshStatus;
    ENGINE.viewfinder.refreshStatus = (pl) => { refreshed.push(pl.name); };
    return { ...f, env, dim, p, film, refreshed, restore: () => { ENGINE.viewfinder.refreshStatus = orig; } };
}
const camAt = (p, i = 0) => parseCam(p.inv.items[i]?.getDynamicProperty(CAM_DP));
const filmIn = (p) => {
    const i = p.inv.find((x) => x.typeId === ITEM_EXPOSED);
    return i < 0 ? null : { i, film: parseFilmData(p.inv.items[i].getDynamicProperty(FILM_DP)) };
};
const loaded = (roll, n, cap = 12) => ({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: { roll, n, cap, by: "Alex", byId: "-100", m: "p1".repeat(n) } });
const settle = () => new Promise((r) => setImmediate(r));

test("rewind: no free slot → nothing moves ('noroom'); with room → the Exposed Film (roll, shot, fr, m, by, t0 from the first frame) is given, then the camera forgets the roll; 'Film finished…'; the holder is stamped", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "roll0001", 5, 700);
        s.p.inv.setItem(0, cameraStack(loaded("roll0001", 5)));
        for (let i = 1; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "noroom");
        assert.equal(camAt(s.p).film.n, 5, "the camera keeps the roll");
        s.p.inv.setItem(9, undefined);
        s.c.tick = 5000;
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "done");
        assert.equal(camAt(s.p).film, null);
        const got = filmIn(s.p);
        assert.equal(got.i, 9);
        assert.equal(got.film.roll, "roll0001");
        assert.equal(got.film.shot, 5);
        assert.deepEqual(got.film.fr, [0, 1, 2, 3, 4]);
        assert.equal(got.film.m, "p1p1p1p1p1");
        assert.equal(got.film.by, "Alex");
        assert.equal(got.film.t0, 700, "the first frame's shutter tick");
        assert.equal(got.film.t1, 5000);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.film.finished" && m.opts.sound === "crossbow.loading.end"));
        assert.equal(rollInfo(s.store, "roll0001").hold, s.p.id);
        assert.equal(rollInfo(s.store, "roll0001").frames.size, 5, "no frame moved or deleted");
        assert.deepEqual(s.refreshed, ["Alex"]);
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "gone", "nothing left to rewind");
    } finally {
        s.restore();
    }
});

test("rewind leaves a slot for an item on the inventory cursor (R1, decision 14: at the screen's close vanilla drops it if its slot was filled): one free slot + a cursor item → 'noroom' for rewind, the pending retry, rewindRetry and the eject; two free slots, or the cursor empty → rewound; an unreadable cursor counts as empty", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "curs0001", 12);
        s.p.inv.setItem(0, cameraStack(loaded("curs0001", 12)));
        for (let i = 1; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(20, undefined); // one free slot
        s.p.cursor = new FakeStack("filmcam:snapshot_color"); // a photo item carried on the cursor
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "noroom");
        s.film.addPending(s.p.id);
        s.film.pendingTick();
        assert.equal(camAt(s.p).film.n, 12, "the pending retry keeps the roll in the camera");
        assert.ok(s.film.pending.has(s.p.id), "'noroom' keeps the player pending");
        s.film.rewindRetry(s.p);
        assert.equal(camAt(s.p).film.n, 12, "rewindRetry too");
        s.film.eject(s.p); // a full roll: no confirmation
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.inv.full"), "the eject: 'Make room in your inventory'");
        assert.equal(camAt(s.p).film.n, 12);
        assert.equal(s.p.inv.items[20], undefined, "the cursor item's slot stays free");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "nothing given");
        s.p.inv.setItem(21, undefined); // a second free slot: one for the cursor item, one for the film
        s.film.pendingTick();
        assert.equal(camAt(s.p).film, null, "rewound with two free slots");
        assert.ok(!s.film.pending.has(s.p.id));
        // an empty cursor needs no slot; an unreadable one counts as empty (like the darkroom's carriedCount)
        storeFrames(s, s.p, "curs0003", 12);
        s.p.inv.setItem(0, cameraStack(loaded("curs0003", 12)));
        for (let i = 1; i < 36; i++) if (!s.p.inv.items[i]) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(30, undefined);
        s.p.cursor = undefined;
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "done", "an empty cursor needs no slot");
        storeFrames(s, s.p, "curs0004", 12);
        s.p.inv.setItem(0, cameraStack(loaded("curs0004", 12)));
        s.p.inv.setItem(30, undefined);
        const get = s.p.getComponent;
        s.p.getComponent = (id) => { if (id === "minecraft:cursor_inventory") throw new Error("no cursor here"); return get(id); };
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "done", "an unreadable cursor counts as empty");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("eject of an unshot roll: the confirmation says the Film Roll comes back; Eject → the roll is back and 'Film ejected'; Cancel or a closed form → nothing", async () => {
    const s = setup({ answers: [{ canceled: false, selection: 0 }, undefined, { canceled: false, selection: 1 }] });
    try {
        s.p.inv.setItem(0, cameraStack(loaded("unsh0001", 0)));
        s.film.eject(s.p);
        await settle();
        assert.equal(s.env.forms.length, 1);
        assert.equal(s.env.forms[0].form.body.translate, "filmcam.msg.eject.body_empty");
        assert.equal(s.env.forms[0].form.b1.translate, "filmcam.msg.eject.no");
        assert.equal(s.env.forms[0].form.b2.translate, "filmcam.msg.eject.yes");
        assert.equal(s.env.forms[0].form.title.translate, "filmcam.msg.menu.title");
        assert.ok(camAt(s.p).film, "Cancel: nothing");
        s.film.eject(s.p);
        await settle();
        assert.ok(camAt(s.p).film, "closed: nothing");
        s.film.eject(s.p);
        await settle();
        assert.equal(camAt(s.p).film, null, "ejected");
        assert.equal(s.p.inv.items[1]?.typeId, "filmcam:film", "the Film Roll came back");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.film.ejected"));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("eject of a roll with frames: the confirmation counts the unshot frames; Eject → the rewind; a full inventory → 'Make room in your inventory', nothing moves", async () => {
    const s = setup({ answers: [{ canceled: false, selection: 1 }, { canceled: false, selection: 1 }] });
    try {
        storeFrames(s, s.p, "shot0001", 3);
        s.p.inv.setItem(0, cameraStack(loaded("shot0001", 3)));
        for (let i = 1; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.film.eject(s.p);
        await settle();
        assert.equal(s.env.forms[0].form.body.translate, "filmcam.msg.eject.body");
        assert.deepEqual(s.env.forms[0].form.body.with.rawtext, [{ text: "9" }], "unshot frames lost: 9");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.inv.full" && m.opts.pitch === 0.6));
        assert.equal(camAt(s.p).film.n, 3);
        s.p.inv.setItem(4, undefined);
        s.film.eject(s.p);
        await settle();
        assert.equal(camAt(s.p).film, null);
        assert.equal(filmIn(s.p).film.roll, "shot0001");
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.film.ejected_shot" && m.opts.sound === "crossbow.loading.end"), "'Film ejected: develop it at a Darkroom Table'");
        assert.ok(!s.c.chats.some((m) => m.key === "filmcam.msg.film.finished"), "not 'Film finished' (a full roll's rewind)");
    } finally {
        s.restore();
    }
});

test("eject while a job is queued → 'Camera busy' and no form; a stale answer (the roll changed meanwhile) does nothing", async () => {
    let release;
    const s = setup({ answers: [new Promise((r) => { release = r; })] });
    try {
        s.p.inv.setItem(0, cameraStack(loaded("busy0001", 0)));
        s.ctx.queue.enqueue({ playerId: s.p.id, kind: "capture", handlers: { step: () => 0, done: () => false } });
        s.film.eject(s.p);
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.shot.busy"));
        assert.equal(s.env.forms.length, 0);
        s.ctx.queue.releasePlayer(s.p.id);
        tick(s.c, 11);
        s.film.eject(s.p);
        // the answer comes after the camera got another roll
        s.ctx.items.updateCam(s.p.inv.getSlot(0), (c) => ({ ...c, film: { ...c.film, roll: "othr0001" } }));
        release({ canceled: false, selection: 1 });
        await settle();
        await settle();
        assert.equal(camAt(s.p).film.roll, "othr0001", "nothing ejected");
        assert.equal(s.p.inv.find((x) => x.typeId === "filmcam:film"), -1);
    } finally {
        s.restore();
    }
});

test("a full roll ejects without a confirmation (nothing is lost)", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "full0002", 12);
        s.p.inv.setItem(0, cameraStack(loaded("full0002", 12)));
        s.film.eject(s.p);
        assert.equal(s.env.forms.length, 0);
        assert.equal(camAt(s.p).film, null);
        assert.equal(filmIn(s.p).film.shot, 12);
        assert.deepEqual(s.c.chats.map((m) => m.key), ["filmcam.film.ejected_shot"], "a menu eject says 'Film ejected: develop it …'");
    } finally {
        s.restore();
    }
});

test("rewindRetry: a no-op for a camera that isn't full (one slot read); the pending set and pendingTick rewind once a slot frees; offline players leave the set; it never throws", () => {
    const s = setup();
    try {
        s.p.inv.setItem(0, cameraStack(loaded("half0001", 4)));
        s.film.rewindRetry(s.p);
        assert.equal(camAt(s.p).film.n, 4, "not full: nothing");
        storeFrames(s, s.p, "full0003", 12);
        s.p.inv.setItem(3, cameraStack({ ...loaded("full0003", 12), id: "cam00002" }));
        for (let i = 4; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(1, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(2, new FakeStack("minecraft:dirt", 64));
        s.film.sightPlayer(s.p); // the spawn scan finds the full camera
        assert.ok(s.film.pending.has(s.p.id), "a full roll in the inventory → pending");
        s.film.pendingTick();
        assert.equal(camAt(s.p, 3).film.n, 12, "still no room");
        s.p.inv.setItem(30, undefined);
        s.film.pendingTick();
        assert.equal(camAt(s.p, 3).film, null, "rewound by the periodic retry");
        assert.ok(!s.film.pending.has(s.p.id));
        s.film.addPending("gone-player");
        s.film.pendingTick();
        assert.ok(!s.film.pending.has("gone-player"));
        s.p.inv.broken = true;
        s.film.addPending(s.p.id);
        assert.doesNotThrow(() => s.film.rewindRetry(s.p));
        assert.equal(s.c.errors.length, 1, "a ctx.error instead");
    } finally {
        s.restore();
    }
});

test("sightings: the round-robin sweep stamps hold on the holder (inventory, cursor, ender chest); a roll that left the inventory gets hold '' with seen unchanged", () => {
    const s = setup();
    try {
        const q = fakePlayer({ dim: s.dim, id: "-300", name: "Bea" });
        s.c.players.push(q);
        storeFrames(s, s.p, "inv00001", 1);
        storeFrames(s, s.p, "cur00001", 1);
        storeFrames(s, s.p, "end00001", 1);
        storeFrames(s, s.p, "bea00001", 1);
        for (const r of ["inv00001", "cur00001", "end00001", "bea00001"]) {
            const e = rollInfo(s.store, r);
            e.hold = "";
            e.holdName = "";
        }
        s.p.inv.setItem(2, cameraStack(loaded("inv00001", 1)));
        const film = new FakeStack(ITEM_EXPOSED);
        film.dp.set(FILM_DP, serializeFilm({ v: 1, roll: "cur00001", cap: 12, shot: 1, by: "Alex", byId: "-100", t0: 0, t1: 0, fr: [0], m: "p1" }));
        s.p.cursor = film;
        const ender = new FakeStack(ITEM_EXPOSED);
        ender.dp.set(FILM_DP, serializeFilm({ v: 1, roll: "end00001", cap: 12, shot: 1, by: "Alex", byId: "-100", t0: 0, t1: 0, fr: [0], m: "p1" }));
        s.p.ender.setItem(5, ender);
        const beas = new FakeStack(ITEM_EXPOSED);
        beas.dp.set(FILM_DP, serializeFilm({ v: 1, roll: "bea00001", cap: 12, shot: 1, by: "Alex", byId: "-100", t0: 0, t1: 0, fr: [0], m: "p1" }));
        q.inv.setItem(0, beas);
        s.c.tick += 100;
        s.film.sweepTick(); // Alex
        for (const r of ["inv00001", "cur00001", "end00001"]) assert.equal(rollInfo(s.store, r).hold, s.p.id, r);
        assert.equal(rollInfo(s.store, "bea00001").hold, "", "Bea not scanned yet");
        s.film.sweepTick(); // Bea
        assert.equal(rollInfo(s.store, "bea00001").hold, q.id);
        assert.equal(decodeRollRecord(s.kv.get(rollKey("bea00001"))).record.holdName, "Bea", "the holder's name is stored");
        const seen = rollInfo(s.store, "inv00001").seen;
        s.p.inv.setItem(2, undefined);
        s.c.tick += 100;
        s.film.sweepTick(); // Alex again
        assert.equal(rollInfo(s.store, "inv00001").hold, "");
        assert.equal(rollInfo(s.store, "inv00001").seen, seen, "seen unchanged when it left");
    } finally {
        s.restore();
    }
});

test("sightings: a camera whose data this version cannot read (a later version's: \"v\":2) still shows its roll to the sweep — held, never an orphan for the auto-prune; its bytes are not touched", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "late0001", 2);
        Object.assign(rollInfo(s.store, "late0001"), { hold: "", holdName: "" });
        const later = JSON.stringify({ ...JSON.parse(cameraStack(loaded("late0001", 2)).dp.get(CAM_DP)), v: 2, lens: "wide" });
        assert.equal(parseCam(later), null, "this version cannot read it");
        const cam = new FakeStack(ITEM_CAMERA);
        cam.dp.set(CAM_DP, later);
        s.p.inv.setItem(4, cam);
        s.c.tick += 100;
        s.film.sweepTick();
        assert.equal(rollInfo(s.store, "late0001").hold, s.p.id, "held by the player who carries it");
        assert.equal(rollInfo(s.store, "late0001").seen, s.c.tick, "seen now");
        assert.equal(s.p.inv.items[4].getDynamicProperty(CAM_DP), later, "the camera's data byte for byte");
        assert.deepEqual(planAutoPrune(s.store, { now: s.c.tick + 2 * ORPHAN_AGE }).map((e) => e.roll), [], "never a candidate of the auto-prune: it is held");
    } finally {
        s.restore();
    }
});

test("sightings outside inventories: item entities near players (every 200 ticks), an opened container, a dead player's drops 1 tick later → seen = now, hold ''", () => {
    const s = setup();
    try {
        for (const r of ["drop0001", "chst0001", "dead0001", "far00001"]) storeFrames(s, s.p, r, 1);
        const mk = (roll) => {
            const st = new FakeStack(ITEM_EXPOSED);
            st.dp.set(FILM_DP, serializeFilm({ v: 1, roll, cap: 12, shot: 1, by: "Alex", byId: "-100", t0: 0, t1: 0, fr: [0], m: "p1" }));
            return st;
        };
        const loc = s.p.location;
        s.dim.items.push(itemEntity(mk("drop0001"), { x: loc.x + 10, y: loc.y, z: loc.z }));
        s.dim.items.push(itemEntity(mk("far00001"), { x: loc.x + ITEM_SWEEP_RADIUS + 10, y: loc.y, z: loc.z }));
        s.c.tick += 1000;
        s.film.itemSweepTick();
        assert.equal(rollInfo(s.store, "drop0001").seen, s.c.tick);
        assert.equal(rollInfo(s.store, "drop0001").hold, "");
        assert.notEqual(rollInfo(s.store, "far00001").seen, s.c.tick, "beyond 64 blocks: not seen");
        // a chest a player opens
        const chest = { getComponent: (k) => (k === "minecraft:inventory" ? { container: (() => { const c = new (s.p.inv.constructor)(27); c.setItem(3, mk("chst0001")); return c; })() } : undefined) };
        s.c.tick += 10;
        s.film.onContainerOpened({ block: chest, dimension: s.dim, openSource: { entity: s.p } });
        assert.equal(rollInfo(s.store, "chst0001").seen, s.c.tick);
        // a dead player's drops
        s.dim.items.push(itemEntity(mk("dead0001"), { x: loc.x + 1, y: loc.y, z: loc.z + 1 }));
        s.c.tick += 10;
        s.film.onDie({ deadEntity: s.p });
        assert.notEqual(rollInfo(s.store, "dead0001").seen, s.c.tick, "not in the event's own tick");
        tick(s.c);
        assert.equal(rollInfo(s.store, "dead0001").seen, s.c.tick, "1 tick later");
        assert.ok(DEATH_RADIUS >= 2);
        s.film.onDie({ deadEntity: { typeId: "minecraft:cow" } });
        tick(s.c);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("the item sweep reads each item entity once per sweep (R11): two players near the same items read every item once, not once per player; items only one of them is near are still seen; the next sweep reads them again", () => {
    const s = setup();
    try {
        const q = fakePlayer({ dim: s.dim, id: "-300", name: "Bea" });
        s.c.players.push(q);
        for (const r of ["shrd0001", "shrd0002", "near0003"]) storeFrames(s, s.p, r, 1);
        const mk = (roll) => {
            const st = new FakeStack(ITEM_EXPOSED);
            st.dp.set(FILM_DP, serializeFilm({ v: 1, roll, cap: 12, shot: 1, by: "Alex", byId: "-100", t0: 0, t1: 0, fr: [0], m: "p1" }));
            return st;
        };
        const loc = s.p.location;
        q.location = { x: loc.x + 40, y: loc.y, z: loc.z }; // both within 64 blocks of the shared items
        const shared = [itemEntity(mk("shrd0001"), { x: loc.x + 20, y: loc.y, z: loc.z }), itemEntity(mk("shrd0002"), { x: loc.x + 21, y: loc.y, z: loc.z })];
        const dirt = Array.from({ length: 30 }, (_, k) => itemEntity(new FakeStack("minecraft:dirt", 1), { x: loc.x + 15 + k % 10, y: loc.y, z: loc.z + 1 }));
        const bea = itemEntity(mk("near0003"), { x: q.location.x + 50, y: loc.y, z: loc.z }); // only Bea is near it (90 from Alex)
        s.dim.items.push(...shared, ...dirt, bea);
        s.c.tick += 1000;
        s.film.itemSweepTick();
        for (const e of [...shared, ...dirt, bea]) assert.equal(e.reads, 1, `${e.id}: read once`);
        for (const r of ["shrd0001", "shrd0002", "near0003"]) assert.equal(rollInfo(s.store, r).seen, s.c.tick, `${r} seen`);
        s.c.tick += 200;
        s.film.itemSweepTick();
        for (const e of [...shared, ...dirt, bea]) assert.equal(e.reads, 2, `${e.id}: read again by the next sweep`);
        assert.equal(rollInfo(s.store, "shrd0001").seen, s.c.tick);
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("a leaving player: the inventory is read in the before-event, the store write is deferred (restricted mode)", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "left0001", 1);
        rollInfo(s.store, "left0001").hold = "";
        s.p.inv.setItem(0, cameraStack(loaded("left0001", 1)));
        s.film.onLeave({ player: s.p });
        assert.equal(rollInfo(s.store, "left0001").hold, "", "nothing written inside the event");
        assert.equal(s.c.deferred.length, 1);
        s.p.isValid = false;
        flush(s.c);
        assert.equal(rollInfo(s.store, "left0001").hold, s.p.id, "held by the (now offline) player");
    } finally {
        s.restore();
    }
});

test("prune: a fresh scan, then the dry run lists rolls unseen ≥ 4 h (offline-held ones included); with hours it deletes them — never a roll in an online inventory or with a queued job; bad hours are refused", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "old00001", 2); // an orphan
        storeFrames(s, s.p, "offl0001", 1); // held by an offline player
        storeFrames(s, s.p, "mine0001", 1); // in Alex's inventory
        storeFrames(s, s.p, "queu0001", 1); // a queued job's roll
        storeFrames(s, s.p, "new00001", 1); // recently seen
        Object.assign(rollInfo(s.store, "old00001"), { hold: "", holdName: "", seen: 0 });
        Object.assign(rollInfo(s.store, "offl0001"), { hold: "-999", holdName: "Zed", seen: 0 });
        Object.assign(rollInfo(s.store, "mine0001"), { hold: "", seen: 0 });
        Object.assign(rollInfo(s.store, "queu0001"), { hold: "", seen: 0 });
        s.p.inv.setItem(0, cameraStack(loaded("mine0001", 1)));
        s.ctx.queue.enqueue({ playerId: "x", kind: "capture", reserve: 1, data: { roll: "queu0001" }, handlers: { step: () => 0, done: () => false } });
        s.c.tick = ORPHAN_AGE + 10;
        Object.assign(rollInfo(s.store, "new00001"), { hold: "", seen: s.c.tick - 100 });
        const dry = ENGINE_PRUNE(s, null);
        assert.equal(dry.ok, true);
        assert.equal(dry.dryRun, true);
        assert.deepEqual(dry.rolls.map((r) => r.roll).sort(), ["offl0001", "old00001"]);
        assert.equal(dry.rolls.find((r) => r.roll === "offl0001").holdName, "Zed", "'held by Zed (offline)'");
        assert.ok(rollInfo(s.store, "old00001"), "a dry run deletes nothing");
        const real = ENGINE_PRUNE(s, 4);
        assert.equal(real.dryRun, false);
        assert.equal(real.frames, 3);
        assert.equal(rollInfo(s.store, "old00001"), undefined);
        assert.equal(s.kv.get(frameKey("old00001", 1)), undefined, "its records are gone");
        assert.ok(rollInfo(s.store, "mine0001") && rollInfo(s.store, "queu0001") && rollInfo(s.store, "new00001"));
        assert.ok(s.c.logs.some((l) => l.includes("old00001")), "each pruned roll is logged");
        assert.deepEqual(ENGINE_PRUNE(s, 0.1), { ok: false, reason: "hours" });
        assert.equal(Math.round(TICKS_PER_HOUR * 4), ORPHAN_AGE);
    } finally {
        s.restore();
    }
});
/** @param {any} s @param {number | null} h */
function ENGINE_PRUNE(s, h) {
    return s.film.prune(h);
}

test("the operators' store-full pointer: online operators only, at most once per 12,000 ticks", () => {
    const s = setup();
    try {
        const op = fakePlayer({ dim: s.dim, id: "-5", name: "Op" });
        s.c.players.push(op);
        s.c.admins.add(op.id);
        s.film.opHint();
        s.film.opHint();
        assert.deepEqual(s.c.chats.map((m) => [m.p, m.key]), [["Op", "filmcam.msg.store.op_hint"]]);
        s.c.tick += OP_HINT_TICKS;
        s.film.opHint();
        assert.equal(s.c.chats.length, 2);
    } finally {
        s.restore();
    }
});

test("spawn: a full scan (a full camera joins the pending set) and a rewind 2 ticks later", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "spwn0001", 12);
        s.p.inv.setItem(0, cameraStack(loaded("spwn0001", 12)));
        s.film.onSpawn({ player: s.p, initialSpawn: true });
        assert.ok(s.film.pending.has(s.p.id));
        tick(s.c, 2);
        assert.equal(camAt(s.p).film, null, "rewound after the spawn");
        assert.equal(filmIn(s.p).film.roll, "spwn0001");
        assert.equal(s.p.inv.items[0].typeId, ITEM_CAMERA);
    } finally {
        s.restore();
    }
});

/** An Exposed Film stack naming `roll`. @param {string} roll */
const filmStack = (roll) => {
    const st = new FakeStack(ITEM_EXPOSED);
    st.dp.set(FILM_DP, serializeFilm({ v: 1, roll, cap: 12, shot: 1, by: "Alex", byId: "-100", t0: 0, t1: 0, fr: [0], m: "p1" }));
    return st;
};
/** A bundle holding `items` (F41: one of our items each in real play; more here to test the early stop). */
const bundleOf = (typeId, ...items) => {
    const b = new FakeStack(typeId);
    items.forEach((it, i) => b.inv.setItem(i, it));
    return b;
};

test("sightings inside bundles (F41): a bundle in the 36 slots, on the cursor, in the ender chest, on the ground or in an opened container shows the film or camera it holds; a dyed bundle counts; an unreadable bundle never stops the scan", () => {
    const s = setup();
    try {
        for (const r of ["bndl0001", "bndl0002", "bndl0003", "bndl0004", "bndl0005", "bndl0006", "plain001"]) {
            storeFrames(s, s.p, r, 1);
            Object.assign(rollInfo(s.store, r), { hold: "", holdName: "" });
        }
        s.p.inv.setItem(6, bundleOf("minecraft:bundle", filmStack("bndl0001")));
        s.p.inv.setItem(7, bundleOf("minecraft:red_bundle", new FakeStack("minecraft:dirt", 3), cameraStack(loaded("bndl0002", 1))));
        const broken = bundleOf("minecraft:bundle", filmStack("bndl0006"));
        broken.brokenInv = true;
        s.p.inv.setItem(8, broken);
        s.p.inv.setItem(9, filmStack("plain001"));
        s.p.cursor = bundleOf("minecraft:blue_bundle", filmStack("bndl0003"));
        s.p.ender.setItem(2, bundleOf("minecraft:bundle", filmStack("bndl0004")));
        s.c.tick += 100;
        s.film.sweepTick();
        for (const r of ["bndl0001", "bndl0002", "bndl0003", "bndl0004", "plain001"]) assert.equal(rollInfo(s.store, r).hold, s.p.id, r);
        assert.equal(rollInfo(s.store, "bndl0006").hold, "", "the unreadable bundle is skipped, the rest of the scan went on");
        assert.ok(!s.film.pending.has(s.p.id), "a camera in a bundle is not a full camera to rewind");
        // the bundle leaves the inventory: hold '' (seen unchanged), like any other item
        const seen = rollInfo(s.store, "bndl0001").seen;
        s.p.inv.setItem(6, undefined);
        s.c.tick += 100;
        s.film.sweepTick();
        assert.equal(rollInfo(s.store, "bndl0001").hold, "");
        assert.equal(rollInfo(s.store, "bndl0001").seen, seen);
        // on the ground (the 200-tick item sweep) and in an opened chest
        const loc = s.p.location;
        s.dim.items.push(itemEntity(bundleOf("minecraft:bundle", filmStack("bndl0005")), { x: loc.x + 5, y: loc.y, z: loc.z }));
        s.c.tick += 1000;
        s.film.itemSweepTick();
        assert.equal(rollInfo(s.store, "bndl0005").seen, s.c.tick, "a bundle lying on the ground");
        const chest = new (s.p.inv.constructor)(27);
        chest.setItem(4, bundleOf("minecraft:bundle", filmStack("bndl0001")));
        s.c.tick += 10;
        s.film.onContainerOpened({ block: { getComponent: (k) => (k === "minecraft:inventory" ? { container: chest } : undefined) } });
        assert.equal(rollInfo(s.store, "bndl0001").seen, s.c.tick, "a bundle in an opened chest");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("ENGINE.film.prune never throws (like every B entry point): the store not loaded yet, or a world-property write that throws → a ctx.error 'B prune' and the stub's safe answer (an empty dry run)", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "old00002", 2);
        Object.assign(rollInfo(s.store, "old00002"), { hold: "", holdName: "", seen: 0 });
        s.c.tick = ORPHAN_AGE + 10;
        const realSet = s.kv.set;
        s.kv.set = () => { throw new Error("world property write failed"); };
        let r;
        assert.doesNotThrow(() => { r = s.film.prune(4); });
        assert.deepEqual(r, { ok: true, dryRun: true, minAge: 0, rolls: [], frames: 0 });
        assert.deepEqual(s.c.errors.map((e) => e[0]), ["B prune"]);
        s.kv.set = realSet;
        Object.defineProperty(s.ctx, "store", { configurable: true, get() { throw new Error("the film store is not loaded yet"); } });
        assert.doesNotThrow(() => { r = s.film.prune(null); });
        assert.equal(r.ok, true);
        assert.equal(r.dryRun, true);
        assert.ok(s.c.errors.length >= 2 && s.c.errors.every((e) => e[0] === "B prune" || e[0] === "B rescan"), JSON.stringify(s.c.errors));
    } finally {
        s.restore();
    }
});

test("rewind with copies: the camera holding the roll is found by id AND roll, even when a same-id copy with another roll is selected", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "full0009", 12);
        s.p.inv.setItem(0, cameraStack(loaded("othr0009", 3))); // the selected copy: same id, another roll
        s.p.inv.setItem(5, cameraStack(loaded("full0009", 12)));
        assert.equal(s.film.rewind(s.p, { camId: "cam00001", roll: "full0009" }), "done");
        assert.equal(camAt(s.p, 5).film, null, "the full camera rewound");
        assert.equal(camAt(s.p, 0).film.roll, "othr0009", "the copy keeps its roll");
        assert.equal(filmIn(s.p).film.roll, "full0009");
        // the camera menu's eject (by the held camera's id and roll) and the pending retry still work on the held one
        s.film.rewindRetry(s.p);
        assert.equal(camAt(s.p, 0).film.n, 3, "the copy is not full: nothing");
    } finally {
        s.restore();
    }
});

test("v0.2 the rewind waits while frames of the roll still expose (their capture jobs): 'pending', nothing moves; retryFull keeps the player pending; the eject says 'Camera busy'; once the jobs are gone it rewinds", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "pend0001", 11);
        s.p.inv.setItem(0, cameraStack(loaded("pend0001", 12)));
        // a frame of the roll still exposing — another player's (a copy of the camera) or the photographer's own
        const q = s.ctx.queue.enqueue({ playerId: "-200", kind: "capture", reserve: 1, data: { roll: "pend0001", i: 11 }, handlers: { step: () => 1, done: () => false } });
        assert.equal(q.ok, true);
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "pending");
        assert.equal(camAt(s.p).film.n, 12, "the camera keeps the roll");
        assert.equal(filmIn(s.p), null, "no Exposed Film yet");
        assert.equal(s.film.retryFull(s.p), "pending");
        assert.ok(s.film.pending.has(s.p.id), "pending: the 40-tick retry rewinds after the last frame");
        s.film.finishEject(s.p, { camId: "cam00001", index: 0, roll: "pend0001" });
        assert.deepEqual(s.c.msgs.map((m) => [m.key, m.opts.alert]), [["filmcam.msg.shot.busy", true]], "the eject answers 'Camera busy'");
        // a capture of another roll doesn't hold it back
        if (q.ok) s.ctx.queue.cancel(q.job.jobId);
        s.ctx.queue.enqueue({ playerId: "-201", kind: "capture", reserve: 1, data: { roll: "othr0001", i: 0 }, handlers: { step: () => 1, done: () => false } });
        s.film.pendingTick();
        assert.equal(camAt(s.p).film, null, "rewound");
        assert.deepEqual(filmIn(s.p)?.film.fr, [...Array(12).keys()]);
        assert.ok(!s.film.pending.has(s.p.id));
    } finally {
        s.restore();
    }
});

test("v0.2 the rewind waits while the Darkroom Table develops frames of the roll IN THE CAMERA (a develop job with data.camId — its commit marks them on the camera): 'pending', the film stays; the pending set rewinds after the job; a development of an Exposed Film (no camId) or of another roll holds nothing back", () => {
    const s = setup();
    try {
        storeFrames(s, s.p, "devl0001", 12);
        s.p.inv.setItem(0, cameraStack(loaded("devl0001", 12)));
        const handlers = { step: () => 0, done: () => false };
        // an Exposed Film of the same roll (a copy) and a camera's film of another roll being developed: not this camera's
        s.ctx.queue.enqueue({ playerId: "-300", kind: "develop", data: { roll: "devl0001", frames: [] }, handlers });
        s.ctx.queue.enqueue({ playerId: "-301", kind: "develop", data: { roll: "othr0001", camId: "cam00009", frames: [] }, handlers });
        assert.equal(cameraDevelops(s.ctx, "devl0001"), 0);
        // the photographer's own development of this film in the camera (queued at the table right after the last shot)
        const q = s.ctx.queue.enqueue({ playerId: s.p.id, kind: "develop", data: { roll: "devl0001", camId: "cam00001", frames: [] }, handlers });
        assert.equal(q.ok, true);
        assert.equal(cameraDevelops(s.ctx, "devl0001"), 1);
        assert.equal(s.film.rewind(s.p, { camId: "cam00001" }), "pending", "the old rewind took the film out from under the job: its commit found no camera with the roll ('Something changed: nothing was developed')");
        assert.equal(camAt(s.p).film.n, 12, "the camera keeps the roll");
        assert.equal(filmIn(s.p), null, "no Exposed Film yet");
        assert.equal(s.film.retryFull(s.p), "pending");
        assert.ok(s.film.pending.has(s.p.id), "pending: the 40-tick retry rewinds after the development");
        s.film.rewindRetry(s.p);
        assert.equal(camAt(s.p).film?.roll, "devl0001", "a press or a lower meanwhile does nothing");
        // the job commits (frames 0–3 developed: marked on the camera, their records are the darkroom's to delete) and leaves
        s.ctx.items.updateCam(s.ctx.items.slot(s.p, 0), (c) => ({ ...c, film: { ...c.film, dev: [0, 1, 2, 3] } }));
        if (q.ok) s.ctx.queue.cancel(q.job.jobId);
        s.film.pendingTick();
        assert.equal(camAt(s.p).film, null, "rewound by the pending retry");
        const got = filmIn(s.p)?.film;
        assert.deepEqual(got?.fr, [4, 5, 6, 7, 8, 9, 10, 11], "the Exposed Film lists the frames still to develop…");
        assert.deepEqual(got?.dev, [0, 1, 2, 3], "…and carries the marks of the ones developed in the camera");
        assert.ok(!s.film.pending.has(s.p.id));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("v0.2 frames developed in the camera (area P's CamFilm.dev, kept by every camera write) stay out of the Exposed Film's fr at the rewind and go with it as FilmData.dev (sorted, shot frames only; none → no dev key); junk in dev is ignored", () => {
    const f = fakeCtx({ keepUnknown: true });
    const env = fakeEnv();
    const p = fakePlayer({ dim: fakeDimension(f.c) });
    f.c.players.push(p);
    const film = createFilmArea(f.ctx, env);
    const orig = ENGINE.viewfinder.refreshStatus;
    ENGINE.viewfinder.refreshStatus = () => {};
    // what the rewind hands to ctx.items.newExposedFilm: core/item_data.js serializeFilm stores FilmData.dev once area
    // P's format knows it (this branch's drops the unknown field), so the hand-over is what is checked here
    /** @type {any[]} */
    const handed = [];
    const newExposedFilm = f.ctx.items.newExposedFilm;
    f.ctx.items.newExposedFilm = (/** @type {any} */ data) => {
        handed.push(JSON.parse(JSON.stringify(data)));
        return newExposedFilm(data);
    };
    try {
        storeFrames(f, p, "devd0001", 5);
        const cam = loaded("devd0001", 6);
        // 3 before 1, 3 twice, junk, and 8: below cap but not shot yet (n 6) — never a developed frame
        p.inv.setItem(0, cameraStack({ ...cam, film: { ...cam.film, dev: [3, 1, 3, -1, 2.5, 8, 99, "x"] } }, true));
        assert.equal(film.rewind(p, { camId: "cam00001" }), "done");
        const got = filmIn(p);
        assert.equal(got.film.shot, 6);
        assert.deepEqual(got.film.fr, [0, 2, 4, 5], "every shot frame but the developed 1 and 3");
        assert.equal(got.film.m, "p1".repeat(6), "the codes as they are");
        assert.ok(f.c.chats.some((m) => m.key === "filmcam.msg.film.finished"));
        // docs/v0.2-PLAN.md: CamFilm.dev is "carried to the Exposed Film at the rewind" (FilmData.dev: its viewers show
        // those frames as 'Developed') — sorted, each once, only shot frames
        assert.equal(handed.length, 1);
        assert.deepEqual(handed[0].dev, [1, 3], "the developed frames go with the film");
        assert.deepEqual(handed[0].fr, [0, 2, 4, 5]);
        // a film with nothing developed carries no dev at all: byte-identical to a v0.1 Exposed Film
        storeFrames(f, p, "devd0002", 2);
        p.inv.setItem(0, cameraStack(loaded("devd0002", 2), true));
        assert.equal(film.rewind(p, { camId: "cam00001" }), "done");
        assert.equal(handed.length, 2);
        assert.equal("dev" in handed[1], false, "no dev key without developed frames");
        assert.deepEqual(Object.keys(handed[1]), ["v", "roll", "cap", "shot", "by", "byId", "t0", "t1", "fr", "m"]);
    } finally {
        f.ctx.items.newExposedFilm = newExposedFilm;
        ENGINE.viewfinder.refreshStatus = orig;
    }
});

test("v0.2 a roll with every shot frame developed in the camera: no Exposed Film (an empty one disappears) — the camera lets the film go, 'Film finished: every frame is developed already' (the eject: 'Film ejected: …'), an empty roll record is deleted, the pending set cleared", () => {
    const f = fakeCtx({ keepUnknown: true });
    const env = fakeEnv({ answers: [{ selection: 1 }] });
    const p = fakePlayer({ dim: fakeDimension(f.c) });
    f.c.players.push(p);
    const film = createFilmArea(f.ctx, env);
    const orig = ENGINE.viewfinder.refreshStatus;
    const refreshed = [];
    ENGINE.viewfinder.refreshStatus = (pl) => refreshed.push(pl.name);
    try {
        // a full roll whose 12 frames were developed (area P deleted their records; the roll record is left)
        storeFrames(f, p, "alld0001", 2);
        for (const i of [0, 1]) f.store.kv.set(frameKey("alld0001", i), undefined);
        rollInfo(f.store, "alld0001").frames.clear();
        const cam = loaded("alld0001", 12);
        p.inv.setItem(0, cameraStack({ ...cam, film: { ...cam.film, dev: [...Array(12).keys()] } }, true));
        for (let i = 1; i < 36; i++) p.inv.setItem(i, new FakeStack("minecraft:dirt", 64)); // no room needed for nothing
        film.addPending(p.id);
        assert.equal(film.retryFull(p), "done");
        assert.equal(camAt(p).film, null, "the camera is empty");
        assert.equal(filmIn(p), null, "no Exposed Film");
        assert.deepEqual(f.c.chats.map((m) => [m.key, m.opts.sound]), [["filmcam.film.finished_empty", "crossbow.loading.end"]]);
        assert.equal(rollInfo(f.store, "alld0001"), undefined, "the empty roll record is gone");
        assert.equal(f.kv.get(rollKey("alld0001")), undefined);
        assert.ok(!film.pending.has(p.id));
        assert.deepEqual(refreshed, ["Alex"]);
        // the eject of a partly shot roll whose shot frames are all developed; a copy's frame keeps the roll record
        storeFrames(f, p, "alld0002", 3);
        for (const i of [0, 1]) f.store.kv.set(frameKey("alld0002", i), undefined);
        rollInfo(f.store, "alld0002").frames.delete(0);
        rollInfo(f.store, "alld0002").frames.delete(1);
        const c2 = loaded("alld0002", 2);
        p.inv.setItem(0, cameraStack({ ...c2, film: { ...c2.film, dev: [0, 1] } }, true));
        f.c.chats.length = 0;
        film.finishEject(p, { camId: "cam00001", index: 0, roll: "alld0002" });
        assert.equal(camAt(p).film, null);
        assert.equal(filmIn(p), null);
        assert.deepEqual(f.c.chats.map((m) => m.key), ["filmcam.film.ejected_empty"]);
        assert.ok(rollInfo(f.store, "alld0002"), "a roll record with a frame left (a copy's) stays");
        assert.deepEqual(f.c.errors, []);
    } finally {
        ENGINE.viewfinder.refreshStatus = orig;
    }
});
