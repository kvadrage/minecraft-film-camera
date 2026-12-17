// engine/capture_area.js + engine/capture_world.js — area B's shutter, capture job and commit (spec §6, §7, §14
// "commit"), driven by fakes: the real work queue, the real film store, a voxel fake world as the Dimension.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createCaptureArea, SHUTTER_SOUND, CURSOR_RETRY_TICKS, CLICK_HOLD_TICKS } from "../../src/behavior_pack/scripts/engine/capture_area.js";
import { createActionbar, postMessage, setProgress, setStatus, render, endAlert } from "../../src/behavior_pack/scripts/core/actionbar.js";
import {
    createFrameEncoder, headerOf, readSnapshot, dimensionAdapter, knownBlockTypes, entitySnap, shotCode, weatherWord,
    WX_PROPERTY, frameHeader, cameraEntities, CAPTURE_W, CAPTURE_H, CAPTURE_RULES, ADAPTIVE_MIN_W, ENCODE_POSITIONS,
} from "../../src/behavior_pack/scripts/engine/capture_world.js";
import { createFilmArea } from "../../src/behavior_pack/scripts/engine/film_area.js";
import { ENGINE } from "../../src/behavior_pack/scripts/engine/registry.js";
import {
    encodeStoreFrame, decodeStoreFrame, fitHeader, STORE_FRAME_MAX, utf8Bytes, encodeStoreFrameW1, storeRecordParts,
} from "../../src/behavior_pack/scripts/core/codec.js";
import {
    frameKey, rollKey, rollInfo, storedFrames, FILM_STORE_MAX, FILM_SHARE_MAX, ORPHAN_AGE, OP_HINT_TICKS, decodeRollRecord,
} from "../../src/behavior_pack/scripts/core/film_store.js";
import { CAM_DP, FILM_DP, ITEM_CAMERA, ITEM_EXPOSED, parseCam, parseFilmData } from "../../src/behavior_pack/scripts/core/item_data.js";
import { kindOf, KIND_BLOCK, KIND_ENTITY, hasFlag, FLAG_GLASS } from "../../src/behavior_pack/scripts/core/pixel.js";
import { zoomFov } from "../../src/behavior_pack/scripts/core/zoom.js";
import { QUEUE_CAP } from "../../src/behavior_pack/scripts/core/queue.js";
import {
    fakeCtx, fakeEnv, fakeDimension, fakePlayer, cameraStack, FakeStack, writes, tick, tickUntil, flush, stageWorld, rng,
} from "./engine_capture_fakes.mjs";
import { assertLangArgs } from "./lang_args.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

const SHOT = Object.freeze({ tick: 0, mode: "plain", zoom: 1, vfov: zoomFov(1), tele: false });

/** A world, a player holding a camera (slot 0), film rolls in slot 1; the area. */
function setup(o = {}) {
    const f = fakeCtx();
    const env = fakeEnv(o.env);
    const dim = fakeDimension(f.c, o.world ?? stageWorld(), o.dim);
    const p = fakePlayer({ dim, id: o.id ?? "-100", name: o.name ?? "Alex" });
    f.c.players.push(p);
    p.inv.setItem(0, cameraStack({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: o.film ?? null }));
    if (o.rolls !== 0) p.inv.setItem(1, new FakeStack("filmcam:film", o.rolls ?? 3));
    const film = createFilmArea(f.ctx, env);
    const cap = createCaptureArea(f.ctx, env, film);
    const refreshed = [];
    const orig = ENGINE.viewfinder.refreshStatus;
    ENGINE.viewfinder.refreshStatus = (pl) => { refreshed.push(pl.name); };
    const restore = () => { ENGINE.viewfinder.refreshStatus = orig; };
    return { ...f, env, dim, p, film, cap, refreshed, restore };
}
const camOf = (p, i = 0) => parseCam(p.inv.items[i]?.getDynamicProperty(CAM_DP));
const keys = (msgs) => msgs.map((m) => m.key);
/** Shoot and run the queue until it is empty. */
function shootAndRun(s, shot = SHOT) {
    s.cap.shutter(s.p, { ...shot, tick: s.c.tick });
    const t = tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
    assert.ok(t >= 0, "the job ended");
    return t;
}

test("the first shot loads a Film Roll (a new roll id), queues one capture job, and the commit stores frame 0: store frame → roll record → camera (n 1, m code) → 'Click! Frames left: 11'", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        const cam = camOf(s.p);
        assert.ok(cam.film && /^[0-9a-z]{8}$/.test(cam.film.roll) && cam.film.n === 0 && cam.film.cap === 12, "the film is loaded at once");
        assert.equal(s.p.inv.items[1].amount, 2, "one Film Roll taken");
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.loaded"], "'Film loaded ∙ frames: 12' (no 'Click!' over it)");
        assert.deepEqual(s.c.msgs[0].args, ["12"]);
        assert.equal(s.c.msgs[0].opts.sound, "crossbow.loading.end");
        assert.equal(s.c.soundsAt.length, 1, "one public shutter sound");
        assert.equal(SHUTTER_SOUND, "random.click", "spec §6: random.click until the retail walk hears camera.take_picture");
        assert.equal(s.c.soundsAt[0].id, SHUTTER_SOUND);
        assert.deepEqual(s.c.soundsAt[0].location, s.p.getHeadLocation(), "at the head");
        assert.equal(s.c.soundsAt[0].opts.volume, 0.7);
        assert.deepEqual(s.c.sounds, [], "no private second layer: the photographer hears the public shutter once");
        assert.equal(s.p.fades.length, 1, "the black fade");
        assert.deepEqual(s.refreshed, ["Alex"], "refreshStatus after the film load");
        const job = s.ctx.queue.jobOf(s.p.id);
        assert.ok(job && job.kind === "capture" && job.reserve === 1 && job.data.roll === cam.film.roll, "a capture job with the roll, reserving one frame");
        assert.ok(s.ctx.queue.queuedRolls().has(cam.film.roll));
        writes.length = 0;
        const ticks = tickUntil(s.c, () => s.ctx.queue.status().size === 0, 3000);
        assert.ok(ticks > 1, `the job ran in slices (${ticks} ticks)`);
        const roll = cam.film.roll;
        const order = writes.filter((w) => w === `kv:${frameKey(roll, 0)}` || w === `kv:${rollKey(roll)}` || w === `item:${CAM_DP}`);
        assert.deepEqual(order.slice(0, 3), [`kv:${frameKey(roll, 0)}`, `kv:${rollKey(roll)}`, `item:${CAM_DP}`], "write order: store frame, roll record, camera");
        const after = camOf(s.p);
        assert.equal(after.film.n, 1);
        assert.equal(after.film.m, "p1", "the per-frame code: plain, 1×");
        assert.equal(after.id, "cam00001");
        const dec = decodeStoreFrame(s.kv.get(frameKey(roll, 0)));
        assert.equal(dec.ok, true, "the stored frame decodes");
        assert.equal(dec.header.w, 80);
        assert.equal(dec.header.h, 60);
        assert.equal(dec.header.by, "Alex");
        assert.equal(dec.header.mode, "plain");
        assert.equal(dec.header.reach, 96, "every chunk loaded: full reach");
        const rec = decodeRollRecord(s.kv.get(rollKey(roll)));
        assert.equal(rec.ok, true);
        assert.equal(rec.record.next, 1);
        assert.equal(rec.record.hold, s.p.id, "the shooter holds the roll");
        assert.equal(rec.record.byId, s.p.id);
        const done = s.c.msgs.find((m) => m.key === "filmcam.msg.shot.done");
        assert.ok(done && done.args[0] === "11", "'Click! Frames left: 11'");
        assert.equal(s.refreshed.length, 2, "refreshStatus after the commit");
        assert.equal(s.cap.last.outcome, "stored");
        assert.equal(s.cap.last.stats.throws, 0);
        assert.equal(s.ctx.queue.reserved(), 0, "the reservation ended with the job");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("the picture: the wool block in the middle, the glass flag through glass, the floor below; the stats count the rays", () => {
    const s = setup();
    try {
        shootAndRun(s);
        const roll = camOf(s.p).film.roll;
        const dec = decodeStoreFrame(s.kv.get(frameKey(roll, 0)));
        const words = dec.words;
        const at = (i, j) => words[j * 80 + i];
        assert.equal(kindOf(at(40, 30)), KIND_BLOCK);
        assert.ok(dec.header.top.some(([k]) => k === "tile.white_wool.name"), "the wool counted in top");
        assert.ok(dec.header.top.some(([k]) => k === "tile.grass_block.name"), "the floor counted");
        const glassPx = [...words].filter((w) => hasFlag(w, FLAG_GLASS)).length;
        assert.ok(glassPx > 0, "pixels seen through the glass carry the glass flag");
        assert.ok(s.cap.last.stats.casts >= 4800, "a ray per pixel at least");
    } finally {
        s.restore();
    }
});

test("no Film Roll in the inventory → 'No film: put a Film Roll in your inventory' (random.click), nothing loaded or queued", () => {
    const s = setup({ rolls: 0 });
    try {
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.none"]);
        assert.equal(s.c.msgs[0].opts.sound, "random.click");
        assert.equal(camOf(s.p).film, null);
        assert.equal(s.ctx.queue.status().size, 0);
        assert.equal(s.c.soundsAt.length, 0, "no shutter sound");
    } finally {
        s.restore();
    }
});

test("creative: the Film Roll loads without being consumed", () => {
    const s = setup({ rolls: 1 });
    try {
        s.c.creative.add(s.p.id);
        s.cap.shutter(s.p, SHOT);
        assert.ok(camOf(s.p).film, "loaded");
        assert.equal(s.p.inv.items[1]?.amount, 1, "the roll is still there");
    } finally {
        s.restore();
    }
});

test("a camera that was never raised (no id) gets one at the shutter, so the commit can find it", () => {
    const s = setup();
    try {
        s.p.inv.setItem(0, new FakeStack(ITEM_CAMERA)); // a /give camera: no data at all
        shootAndRun(s);
        const cam = camOf(s.p);
        assert.ok(/^[0-9a-z]{8}$/.test(cam.id) && cam.film.n === 1, JSON.stringify(cam));
    } finally {
        s.restore();
    }
});

test("busy: a second shutter during the job, or within the 10-tick relock, → 'Camera busy, try again' and nothing changes; a full queue refuses too", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.busy"]);
        assert.equal(s.ctx.queue.status().size, 1, "still one job");
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.busy"], "the relock right after the release");
        tick(s.c, 11);
        // fill the queue with other players' jobs
        for (let k = 0; k < QUEUE_CAP; k++) s.ctx.queue.enqueue({ playerId: `other${k}`, kind: "develop", handlers: { step: () => 0, done: () => false } });
        s.c.msgs.length = 0;
        const n = camOf(s.p).film.n;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.shot.busy"], "a full queue");
        assert.equal(camOf(s.p).film.n, n);
        assert.ok(!s.ctx.queue.jobOf(s.p.id));
    } finally {
        s.restore();
    }
});

test("the commit after an eject or a new roll: 'The frame was lost: the film was changed', nothing is written to the store or the camera", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        const roll = camOf(s.p).film.roll;
        // the film changes while the job runs (another roll in the camera)
        s.ctx.items.updateCam(s.p.inv.getSlot(0), (c) => ({ ...c, film: { ...c.film, roll: "zzzz0000" } }));
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film" && m.opts.pitch === 0.6));
        assert.equal(s.kv.get(frameKey(roll, 0)), undefined);
        assert.equal(rollInfo(s.store, roll), undefined);
        assert.equal(rollInfo(s.store, "zzzz0000"), undefined);
        assert.equal(camOf(s.p).film.n, 0, "no counter moved");
        // an eject (no film at all) is the same
        s.c.chats.length = 0;
        tick(s.c, 11);
        s.ctx.items.updateCam(s.p.inv.getSlot(0), (c) => ({ ...c, film: { roll: "abcd0001", n: 0, cap: 12, by: "Alex", byId: s.p.id, m: "" } }));
        s.cap.shutter(s.p, SHOT);
        s.ctx.items.updateCam(s.p.inv.getSlot(0), (c) => ({ ...c, film: null }));
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"));
        assert.equal(storedFrames(s.store), 0);
    } finally {
        s.restore();
    }
});

test("the cursor retry: a camera that left the inventory parks the job; back within 200 ticks → committed; gone for 200 ticks → 'The frame was lost: the camera left your inventory'", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        const roll = camOf(s.p).film.roll;
        const held = s.p.inv.items[0];
        s.p.inv.setItem(0, undefined); // on the cursor
        tickUntil(s.c, () => s.ctx.queue.status().parked === 1, 3000);
        assert.equal(s.ctx.queue.status().parked, 1, "parked");
        assert.ok(s.ctx.queue.isBusy(s.p.id), "the shutter stays locked while parked");
        assert.equal(s.ctx.queue.reserved(), 1, "the frame stays reserved");
        tick(s.c, 40);
        s.p.inv.setItem(5, held); // back, in another slot
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 100);
        assert.equal(camOf(s.p, 5).film.n, 1, "committed into the camera wherever it is");
        assert.ok(typeof s.kv.get(frameKey(roll, 0)) === "string");
        // now gone for good
        tick(s.c, 11);
        s.p.selectedSlotIndex = 5;
        s.cap.shutter(s.p, SHOT);
        s.p.inv.setItem(5, undefined);
        const t0 = s.c.tick;
        tickUntil(s.c, () => s.ctx.queue.status().size === 0, 1000);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_camera"), "lost after the retries");
        assert.ok(s.c.tick - t0 >= CURSOR_RETRY_TICKS, `waited ${s.c.tick - t0} ticks`);
        assert.equal(storedFrames(s.store), 1, "nothing stored for the lost frame");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("frame 12: i + 1 = cap → the rewind: an Exposed Film naming the roll (shot 12, fr 0…11, m, t0 from the first frame's header), the camera empty, 'Film finished: develop it …'", () => {
    const s = setup();
    try {
        for (let k = 0; k < 12; k++) {
            shootAndRun(s, { ...SHOT, mode: k % 2 ? "night" : "plain", zoom: k % 3 === 2 ? 2 : 1 });
            tick(s.c, 11);
        }
        const cam = camOf(s.p);
        assert.equal(cam.film, null, "the camera is empty after the rewind");
        const fi = s.p.inv.find((x) => x.typeId === ITEM_EXPOSED);
        assert.ok(fi >= 0, "an Exposed Film in the inventory");
        const film = parseFilmData(s.p.inv.items[fi].getDynamicProperty(FILM_DP));
        assert.equal(film.shot, 12);
        assert.deepEqual(film.fr, [...Array(12).keys()]);
        assert.equal(film.m.length, 24);
        assert.equal(film.m.slice(0, 6), "p1n1p2", "codes per frame (mode letter + zoom)");
        assert.equal(storedFrames(s.store), 12, "12 records under the roll");
        assert.equal(rollInfo(s.store, film.roll).frames.size, 12);
        const h0 = headerOf(s.kv.get(frameKey(film.roll, 0)));
        assert.equal(film.t0, h0.tick, "t0 = the first frame's shutter tick");
        assert.ok(film.t1 >= film.t0);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.film.finished" && m.opts.sound === "crossbow.loading.end"));
        assert.ok(utf8Bytes(s.p.inv.items[fi].getDynamicProperty(FILM_DP)) < 1024, "the film data stays < 1 KB");
        assert.equal(s.p.inv.items[1].amount, 2, "one roll used for 12 frames");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("a full inventory keeps the full roll in the camera (n = 12): 'make room …', the shutter refuses with the hint and queues nothing; once a slot frees, rewindRetry rewinds", () => {
    const s = setup({ film: { roll: "full0001", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        for (let i = 2; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        shootAndRun(s);
        assert.equal(camOf(s.p).film.n, 12, "the camera keeps the full roll");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.film.make_room" && m.opts.pitch === 0.6));
        assert.ok(s.film.pending.has(s.p.id), "pending");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "nothing dropped, nothing given");
        tick(s.c, 11);
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.make_room"], "the shutter refuses with the hint");
        assert.equal(s.ctx.queue.status().size, 0);
        s.p.inv.setItem(20, undefined); // a slot frees
        s.film.rewindRetry(s.p);
        assert.equal(camOf(s.p).film, null, "rewound");
        assert.equal(s.p.inv.items[20]?.typeId, ITEM_EXPOSED);
        assert.ok(!s.film.pending.has(s.p.id));
    } finally {
        s.restore();
    }
});

test("the 12th frame's commit with an item on the inventory cursor and one free slot (R1, decision 14): that slot is the cursor item's — 'make room …', pending, nothing given; the cursor emptied → the 40-tick retry rewinds into it", () => {
    const s = setup({ film: { roll: "curs0002", n: 11, cap: 12, by: "Alex", byId: "-100", m: "p1".repeat(11) } });
    try {
        for (let i = 2; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(20, undefined); // one free slot …
        s.p.cursor = new FakeStack("filmcam:snapshot_bw"); // … that the snapshot on the cursor goes back to when the screen closes
        shootAndRun(s);
        assert.equal(camOf(s.p).film.n, 12, "the camera keeps the full roll");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.film.make_room"), "'Film finished: make room …'");
        assert.ok(s.film.pending.has(s.p.id), "pending");
        assert.equal(s.p.inv.items[20], undefined, "the cursor item's slot stays free");
        s.p.cursor = undefined; // put down somewhere else: the slot is free for the Exposed Film now
        s.film.pendingTick();
        assert.equal(camOf(s.p).film, null, "rewound");
        assert.equal(s.p.inv.items[20]?.typeId, ITEM_EXPOSED);
        assert.ok(!s.film.pending.has(s.p.id));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("copies: two cameras naming one roll allocate i = max(n, next) — the second commit takes the next index and m gets '--' for the skipped one", () => {
    const s = setup();
    try {
        shootAndRun(s); // camera A: frame 0
        const a = camOf(s.p);
        const copy = cameraStack({ ...a, film: { ...a.film } }); // a /clone copy (n 1)
        tick(s.c, 11);
        shootAndRun(s); // A: frame 1 (n 2)
        s.p.inv.setItem(0, copy); // now shoot with the copy (its n is still 1)
        tick(s.c, 11);
        shootAndRun(s);
        const b = camOf(s.p);
        assert.equal(b.film.n, 3, "the copy took index 2 = roll.next");
        assert.equal(b.film.m, "p1--p1", "index 1 was shot by the other camera");
        assert.deepEqual([...rollInfo(s.store, a.film.roll).frames].sort(), [0, 1, 2]);
    } finally {
        s.restore();
    }
});

test("the store full at the commit (an operator change meanwhile) → refused with the store hint, nothing counted", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        const roll = camOf(s.p).film.roll;
        // the store fills while the job runs (held rolls: never pruned)
        s.store.rolls.set("fill0001", { by: "X", byId: "x", next: FILM_STORE_MAX, seen: s.c.tick, hold: "x", holdName: "X", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: s.c.tick });
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.store.full"));
        assert.equal(camOf(s.p).film.n, 0);
        assert.equal(s.kv.get(frameKey(roll, 0)), undefined);
    } finally {
        s.restore();
    }
});

test("at the world cap: the shutter refuses with the store hint (+ the operators' pointer once per 12,000 ticks); an old orphan is pruned automatically and the shot goes on", () => {
    const s = setup();
    try {
        const op = fakePlayer({ dim: s.dim, id: "-200", name: "Op" });
        s.c.players.push(op);
        s.c.admins.add(op.id);
        // the store is full of rolls held in an offline inventory: never pruned automatically
        s.store.rolls.set("held0001", { by: "X", byId: "x", next: 192, seen: 0, hold: "offline1", holdName: "X", frames: new Set([...Array(FILM_STORE_MAX).keys()]), wroteSeen: 0 });
        s.c.tick = ORPHAN_AGE + 5000;
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.store.full"]);
        assert.equal(s.c.msgs[0].opts.pitch, 0.6);
        assert.equal(camOf(s.p).film, null, "nothing loaded");
        assert.equal(s.p.inv.items[1].amount, 3, "nothing consumed");
        assert.deepEqual(s.c.chats.map((m) => [m.p, m.key]), [["Op", "filmcam.msg.store.op_hint"]], "operators get the pointer");
        s.cap.shutter(s.p, SHOT);
        assert.equal(s.c.chats.length, 1, "once per 12,000 ticks");
        s.c.tick += OP_HINT_TICKS;
        s.cap.shutter(s.p, SHOT);
        assert.equal(s.c.chats.length, 2);
        // an orphan (hold "", unseen ≥ 4 h): the automatic prune frees room
        const held = s.store.rolls.get("held0001");
        held.frames = new Set([...Array(FILM_STORE_MAX - 20).keys()]);
        s.store.rolls.set("orph0001", { by: "Y", byId: "y", next: 20, seen: 10, hold: "", holdName: "", frames: new Set([...Array(20).keys()]), wroteSeen: 10 });
        s.c.msgs.length = 0;
        s.cap.shutter(s.p, SHOT);
        assert.ok(!s.store.rolls.has("orph0001"), "the orphan was pruned");
        assert.ok(s.c.logs.some((l) => l.includes("orph0001")), "the pruned roll is logged");
        assert.ok(s.ctx.queue.jobOf(s.p.id), "the shot goes on");
    } finally {
        s.restore();
    }
});

test("over the photographer's share (96) → 'You have too much undeveloped film …', nothing consumed", () => {
    const s = setup();
    try {
        s.store.rolls.set("mine0001", { by: "Alex", byId: s.p.id, next: 96, seen: s.c.tick, hold: s.p.id, holdName: "Alex", frames: new Set([...Array(FILM_SHARE_MAX).keys()]), wroteSeen: s.c.tick });
        s.cap.shutter(s.p, SHOT);
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.store.share"]);
        assert.equal(s.p.inv.items[1].amount, 3);
        assert.ok(s.store.rolls.has("mine0001"), "a share refusal prunes nothing");
    } finally {
        s.restore();
    }
});

test("a job released by an error or the watchdog loses the frame with 'The frame was lost: try again'", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        s.ctx.queue.jobOf(s.p.id).data.params.vfov = Number.NaN; // createCapture throws in start()
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        flush(s.c);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.capture.lost"), JSON.stringify(s.c.chats));
        assert.equal(s.cap.last.outcome, "error");
        assert.equal(camOf(s.p).film.n, 0);
    } finally {
        s.restore();
    }
});

test("the progress line: 'Exposing… N%' while the job runs", () => {
    const s = setup();
    try {
        s.cap.shutter(s.p, SHOT);
        tick(s.c, 2);
        const p = s.c.progress.find((x) => x.content?.translate === "filmcam.msg.shot.exposing");
        assert.ok(p && /^\d+%$/.test(p.content.with.rawtext[0].text), JSON.stringify(s.c.progress.slice(0, 2)));
    } finally {
        s.restore();
    }
});

test("the camera is seen working (beta walk 2026-12-13): 'Click!' holds 20 ticks, 'Exposing… 0%' at the shutter, then the queue's 'Exposing… N%'; a second tap's 'Camera busy' (an alert) stays its full hold over the progress and the commit's 'Click! Frames left', which shows its whole hold after it — through the real arbiter", () => {
    // ~5,400 rays at 0.07 ms each in 5-ms slices ≈ 76 ticks: the retail scene's ~3.4 s
    const s = setup({ film: { roll: "seqn0001", n: 0, cap: 12, by: "Alex", byId: "-100", m: "" }, dim: { msPerRay: 0.07 } });
    try {
        // engine/ctx.js in small: ctx.msg and ctx.actionbar.progress feed one arbiter, rendered every tick
        const ab = createActionbar(), sent = [];
        const msg0 = s.ctx.msg;
        s.ctx.msg = (p, key, args = [], opts = {}) => { msg0(p, key, args, opts); postMessage(ab, key, s.c.tick, opts.hold, opts.soft === true, opts.alert === true); };
        s.ctx.actionbar.progress = (p, content) => {
            s.c.progress.push({ p: p.name, content });
            setProgress(ab, content ? `exposing ${content.with.rawtext[0].text}` : null, s.c.tick);
        };
        const see = () => { const c = render(ab, s.c.tick); if (c !== undefined) sent.push([s.c.tick, c]); };
        setStatus(ab, "status");
        see();
        const t0 = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: t0 });
        see();
        assert.equal(CLICK_HOLD_TICKS, 20);
        assert.equal(s.c.msgs.find((m) => m.key === "filmcam.msg.shot.click")?.opts.hold, 20, "'Click!' asks for 20 ticks");
        assert.equal(s.c.progress[0]?.content?.with?.rawtext?.[0]?.text, "0%", "'Exposing… 0%' at the shutter");
        let tBusy = -1;
        for (let k = 0; k < 600 && !(tBusy > 0 && s.ctx.queue.status().size === 0 && s.c.tick > tBusy + 140); k++) {
            tick(s.c);
            if (s.c.tick === t0 + 40) {
                assert.ok(s.ctx.queue.jobOf(s.p.id), "the job still runs at the second tap");
                s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
                tBusy = s.c.tick;
                assert.equal(s.c.msgs.at(-1).key, "filmcam.msg.shot.busy");
                assert.equal(s.c.msgs.at(-1).opts.alert, true, "the refusal is an alert");
            }
            see();
        }
        const done = s.c.msgs.find((m) => m.key === "filmcam.msg.shot.done");
        assert.ok(done && done.tick > tBusy && done.tick < tBusy + 60, `the commit came while 'Camera busy' was held (commit at ${done?.tick}, busy at ${tBusy})`);
        const at = (t) => sent.filter(([x]) => x === t).map(([, c]) => c);
        assert.deepEqual(at(t0), ["status", "filmcam.msg.shot.click"].slice(sent[0][0] === t0 ? 0 : 1), JSON.stringify(sent.slice(0, 3)));
        assert.ok(sent.filter(([t]) => t > t0 && t < t0 + 20).length === 0, "nothing replaces 'Click!' for 20 ticks");
        assert.match(at(t0 + 20)[0] ?? "", /^exposing \d+%$/, "then the progress, at once");
        assert.ok(sent.some(([t, c]) => t > t0 + 20 && t < tBusy && /^exposing [1-9]\d*%$/.test(c)), "the progress moves on");
        assert.deepEqual(at(tBusy), ["filmcam.msg.shot.busy"]);
        const during = sent.filter(([t]) => t > tBusy && t < tBusy + 60);
        assert.ok(during.every(([, c]) => c === "filmcam.msg.shot.busy"), `'Camera busy' held its 60 ticks: ${JSON.stringify(during)}`);
        assert.deepEqual(at(tBusy + 60), ["filmcam.msg.shot.done"], "then 'Click! Frames left: 11' — which waited behind the alert");
        assert.deepEqual(sent.at(-1), [tBusy + 120, "status"], "and the status, after that line's whole hold");
    } finally {
        s.restore();
    }
});

test("a roll's first shot (re-walk 2026-12-13): 'Film loaded ∙ frames: 12' holds only CLICK_HOLD_TICKS, like the 'Click!' it replaces, then 'Exposing… N%' shows until the commit's 'Click! Frames left: 11' — through the real arbiter", () => {
    // no film in the camera: this shot loads one (setup's slot 1); ~76 ticks of exposure as on the retail scene
    const s = setup({ dim: { msPerRay: 0.07 } });
    try {
        // engine/ctx.js in small: ctx.msg and ctx.actionbar.progress feed one arbiter, rendered every tick
        const ab = createActionbar(), sent = [];
        const msg0 = s.ctx.msg;
        s.ctx.msg = (p, key, args = [], opts = {}) => { msg0(p, key, args, opts); postMessage(ab, key, s.c.tick, opts.hold, opts.soft === true, opts.alert === true); };
        s.ctx.actionbar.progress = (p, content) => {
            s.c.progress.push({ p: p.name, content });
            setProgress(ab, content ? `exposing ${content.with.rawtext[0].text}` : null, s.c.tick);
        };
        const see = () => { const c = render(ab, s.c.tick); if (c !== undefined) sent.push([s.c.tick, c]); };
        setStatus(ab, "status");
        see();
        const t0 = s.c.tick;
        s.cap.shutter(s.p, { ...SHOT, tick: t0 });
        see();
        assert.ok(camOf(s.p).film, "the shot loaded the film");
        const loaded = s.c.msgs.find((m) => m.key === "filmcam.msg.film.loaded");
        assert.ok(loaded, "'Film loaded ∙ frames: 12'");
        assert.equal(loaded.opts.hold, CLICK_HOLD_TICKS, "it asks for the short hold of 'Click!'");
        assert.equal(loaded.opts.sound, "crossbow.loading.end", "with its sound");
        assert.ok(!s.c.msgs.some((m) => m.key === "filmcam.msg.shot.click"), "no 'Click!' over it");
        for (let k = 0; k < 600 && s.ctx.queue.status().size > 0; k++) { tick(s.c); see(); }
        assert.equal(s.ctx.queue.status().size, 0, "the job ended");
        for (let k = 0; k < 80; k++) { tick(s.c); see(); }
        const at = (t) => sent.filter(([x]) => x === t).map(([, c]) => c);
        assert.equal(at(t0).at(-1), "filmcam.msg.film.loaded", JSON.stringify(sent.slice(0, 3)));
        assert.ok(sent.filter(([t]) => t > t0 && t < t0 + CLICK_HOLD_TICKS).length === 0, "nothing replaces it for 20 ticks");
        assert.match(at(t0 + CLICK_HOLD_TICKS)[0] ?? "", /^exposing \d+%$/, `then the progress, at once: ${JSON.stringify(sent.slice(0, 4))}`);
        const done = s.c.msgs.find((m) => m.key === "filmcam.msg.shot.done");
        assert.ok(done && done.args[0] === "11" && done.tick > t0 + CLICK_HOLD_TICKS + 20, `the commit came later (${done?.tick})`);
        assert.ok(sent.some(([t, c]) => t > t0 + CLICK_HOLD_TICKS && t < done.tick && /^exposing [1-9]\d*%$/.test(c)), "the progress moves on before the commit");
        assert.ok(sent.filter(([t]) => t > t0 + CLICK_HOLD_TICKS && t < done.tick).every(([, c]) => /^exposing \d+%$/.test(c)), "only the progress until the commit");
        assert.deepEqual(at(done.tick), ["filmcam.msg.shot.done"], "then 'Click! Frames left: 11'");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("a press the camera takes again ends an earlier 'Camera busy' (the alert is stale): a child tapping every 10 ticks sees the new shot's 'Click!' at once and then its progress, never 'Camera busy, try again' over a shot that was taken", () => {
    const s = setup({ film: { roll: "seqn0002", n: 0, cap: 12, by: "Alex", byId: "-100", m: "" }, dim: { msPerRay: 0.07 } });
    try {
        // engine/ctx.js in small: ctx.msg, ctx.actionbar.progress and .endAlert feed one arbiter, rendered every tick
        const ab = createActionbar(), sent = [];
        const msg0 = s.ctx.msg;
        s.ctx.msg = (p, key, args = [], opts = {}) => { msg0(p, key, args, opts); postMessage(ab, key, s.c.tick, opts.hold, opts.soft === true, opts.alert === true); };
        s.ctx.actionbar.progress = (p, content) => {
            s.c.progress.push({ p: p.name, content });
            setProgress(ab, content ? `exposing ${content.with.rawtext[0].text}` : null, s.c.tick);
        };
        const end0 = s.ctx.actionbar.endAlert;
        s.ctx.actionbar.endAlert = (p) => { end0?.(p); endAlert(ab); };
        const see = () => { const c = render(ab, s.c.tick); if (c !== undefined) sent.push([s.c.tick, c]); };
        setStatus(ab, "status");
        see();
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        see();
        // a tap every 10 ticks: refused while the first photo is exposed (and in the 10-tick relock), taken once it is free
        let lastBusy = -1, taken = -1;
        for (let k = 0; k < 400 && taken < 0; k++) {
            tick(s.c);
            if (s.c.tick % 10 === 0) {
                const n = s.c.msgs.length;
                s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
                const answer = s.c.msgs.slice(n).map((m) => m.key);
                if (answer.includes("filmcam.msg.shot.busy")) lastBusy = s.c.tick;
                else if (answer.includes("filmcam.msg.shot.click")) taken = s.c.tick;
            }
            see();
        }
        assert.ok(lastBusy > 0 && taken > lastBusy && taken - lastBusy < 60, `the second shot (${taken}) came while the last 'Camera busy' (${lastBusy}) was still held`);
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.shot.done" && m.tick < taken), "the first photo was committed before");
        for (let k = 0; k < 40; k++) { tick(s.c); see(); }
        const at = (t) => sent.filter(([x]) => x === t).map(([, c]) => c);
        assert.deepEqual(at(taken), ["filmcam.msg.shot.click"], `the new shot's 'Click!' at once: ${JSON.stringify(sent.filter(([t]) => t >= lastBusy))}`);
        assert.ok(sent.every(([t, c]) => t <= taken || c !== "filmcam.msg.shot.busy"), "'Camera busy' never comes back over the shot");
        assert.match(at(taken + CLICK_HOLD_TICKS)[0] ?? "", /^exposing \d+%$/, "then the new photo's progress");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("the shutter never throws: a broken inventory is a ctx.error, the press goes on", () => {
    const s = setup();
    try {
        s.p.inv.broken = true;
        assert.doesNotThrow(() => s.cap.shutter(s.p, SHOT));
        assert.equal(s.c.errors.length, 1);
    } finally {
        s.restore();
    }
});

test("weather: after.weatherChange stores the overworld's weather word; other dimensions are ignored; readSnapshot reads it", () => {
    const s = setup();
    try {
        s.cap.onWeather({ dimension: "overworld", newWeather: "Thunder", previousWeather: "Clear" });
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        s.cap.onWeather({ dimension: "nether", newWeather: "Rain" });
        assert.equal(s.kv.get(WX_PROPERTY), "thunder");
        assert.equal(weatherWord("Rain"), "rain");
        assert.equal(weatherWord(undefined), "clear");
        const snap = readSnapshot(s.ctx, s.env, s.p, SHOT);
        assert.equal(snap.base.wx, "thunder");
    } finally {
        s.restore();
    }
});

test("readSnapshot: every read of the shutter tick — pose, FOV (zoomFov when the request's is bad), clock, biome, the underwater eye and its tint, entities", () => {
    const f = fakeCtx();
    const env = fakeEnv();
    const dim = fakeDimension(f.c, stageWorld(), { waterAtEye: true, biome: "minecraft:river" });
    const p = fakePlayer({ dim, rot: { x: 12.345, y: -33.333 } });
    const ent = (o) => ({ isValid: true, getEffect: () => undefined, getGameMode: () => "Survival", ...o });
    const sheep = ent({ typeId: "minecraft:sheep", id: "7", location: { x: 9, y: -60, z: 12 }, localizationKey: "entity.sheep.name", getAABB: () => ({ center: { x: 9, y: -59.35, z: 12 }, extent: { x: 0.45, y: 0.65, z: 0.45 } }), getComponent: (k) => (k === "minecraft:color" ? { value: 14 } : undefined), getRotation: () => ({ x: 0, y: 123.5 }) });
    const other = ent({ typeId: "minecraft:player", id: "8", name: "Bob", location: { x: 10, y: -60, z: 13 }, getAABB: () => ({ center: { x: 10, y: -59.1, z: 13 }, extent: { x: 0.3, y: 0.9, z: 0.3 } }),
        getComponent: (k) => (k === "minecraft:equippable" ? { getEquipment: () => ({ typeId: "minecraft:iron_chestplate" }) } : k === "minecraft:onfire" ? {} : undefined) });
    const broken = ent({ typeId: "minecraft:cow", id: "9", location: { x: 11, y: -60, z: 14 }, getAABB: () => { throw new Error("gone"); } });
    dim.items.push(sheep, other, broken);
    const s = readSnapshot(f.ctx, env, p, { tick: 1, mode: "night", zoom: 2, vfov: Number.NaN, tele: false });
    assert.equal(s.base.vfov, Math.round(zoomFov(2) * 100) / 100, "the FOV of 2× when the request's is unusable");
    assert.equal(s.base.mode, "night");
    assert.equal(s.base.zoom, 2);
    assert.equal(s.base.yaw, -33.33);
    assert.equal(s.base.pitch, 12.35);
    assert.equal(s.base.biome, "minecraft:river");
    assert.equal(s.base.uw, 1);
    assert.equal(s.base.tod, 6000);
    assert.equal(s.base.day, 3);
    assert.equal(s.base.moon, 2);
    assert.equal(s.base.at, 123456);
    assert.equal(s.base.by, "Alex");
    assert.deepEqual(s.params.waterTint, { red: 0.2, green: 0.3, blue: 0.9, alpha: 1 });
    assert.deepEqual(s.params.heightRange, { min: -64, max: 320 });
    assert.equal(s.params.entities.length, 2, "an entity without a box is skipped");
    assert.equal(s.params.entities[0].color, 14);
    assert.equal(s.params.entities[1].name, "Bob");
    assert.equal(s.params.entities[1].armor, "minecraft:iron_chestplate");
    assert.equal(s.params.entities[1].onFire, true);
    assert.equal(s.params.entities[0].yaw, 123.5, "the body yaw a model turns by");
    assert.equal(s.params.entities[1].yaw, undefined, "no getRotation: no yaw (that entity stays one box)");
    assert.equal(s.params.vfov, zoomFov(2));
    // the v0.2 capture rules (each off = v0.1): see-through plants and mob models on, adaptive only from 120 px wide
    assert.deepEqual(CAPTURE_RULES, { plantPass: true, mobModels: true, adaptive: true });
    assert.equal(s.params.plantPass, true);
    assert.equal(s.params.mobModels, true);
    assert.equal(s.params.adaptive, CAPTURE_W >= ADAPTIVE_MIN_W);
    assert.equal(ADAPTIVE_MIN_W, 120);
    assert.deepEqual(s.params.origin, p.getHeadLocation());
    assert.equal(entitySnap({ typeId: "x", getAABB: () => ({ center: { x: 0 }, extent: {} }) }), null);
    assert.equal(shotCode("thermal", 1.5), "th");
    assert.equal(shotCode("plain", 8), "p8");
});

test("the frame encoder builds exactly encodeStoreFrame's v0.2 record (R1, parts declared past one property), a few hundred plane bytes per step, at every size; headerOf reads the header back, also from part 0 alone and from a v0.1 record", () => {
    const r = rng(3);
    for (const [w, h] of [[80, 60], [96, 43], [120, 90], [160, 120]]) {
        const words = new Uint32Array(w * h).map(() => Math.floor(r() * 2 ** 32));
        const header = fitHeader({ v: 1, w, h, pal: 1, mode: "plain", zoom: 1, by: "Ünïcödé", byId: "1", tick: 77, top: [["tile.stone.name", 3]], mobs: [], who: [] });
        const enc = createFrameEncoder(header, words);
        let steps = 0;
        while (!enc.step()) steps++;
        const rec = enc.record();
        assert.equal(rec, encodeStoreFrame(header, words), `${w}×${h}`);
        assert.ok(rec.includes('"px":"R1:'), "R1");
        assert.ok(steps >= Math.floor((4 * w * h) / ENCODE_POSITIONS) - 1, `sliced (${steps} steps)`);
        assert.deepEqual(headerOf(rec), header);
        const parts = storeRecordParts(rec);
        assert.equal(parts.length > 1, w * h > 4800, "noise needs more than one property past 80×60 (R1's worst case there is 25,806 chars)");
        assert.deepEqual(headerOf(parts[0]), header, "the header is in part 0");
        for (const p of parts) assert.ok(utf8Bytes(p) <= STORE_FRAME_MAX);
        assert.deepEqual(decodeStoreFrame(rec).words, words);
    }
    const v1 = encodeStoreFrameW1(fitHeader({ v: 1, w: 80, h: 60, pal: 1, mode: "plain", zoom: 1, tick: 5, top: [], mobs: [], who: [] }), new Uint32Array(4800));
    assert.equal(headerOf(v1)?.tick, 5, "a v0.1 W1 record");
    assert.throws(() => createFrameEncoder({ v: 2, w: 80, h: 60 }, new Uint32Array(4800)), RangeError);
    assert.throws(() => createFrameEncoder({ v: 1, w: 80, h: 60 }, new Uint32Array(10)), RangeError);
    assert.throws(() => createFrameEncoder({ v: 1, w: 80, h: 60 }, [...new Uint32Array(4800)].map((x, i) => (i === 7 ? -1 : x))), RangeError, "a word that is no uint32");
    assert.equal(headerOf("nonsense"), null);
    assert.equal(headerOf('{"v":1,"h":{bad,"px":"W1:"}'), null);
    assert.deepEqual(headerOf('{"v":1,"n":2,"h":{"w":1},"px":"R1:AA'), { w: 1 }, "the start of a multi-part record's part 0");
    assert.equal(headerOf('{"v":1,"n":2,"h":[1],"px":"R1:AA'), null, "a header that is no object");
});

test("frameHeader: the shutter's fields + the counters + reach and ms; lists trimmed to 1 KB", () => {
    const base = { w: CAPTURE_W, h: CAPTURE_H, mode: "plain", zoom: 1, vfov: 70, tele: 0, dim: "minecraft:overworld", biome: "minecraft:plains", tod: 1, day: 2, moon: 3, wx: "rain", uw: 0, eye: [1, 2, 3], yaw: 4, pitch: 5, by: "A", byId: "1", at: 9, tick: 10, av: "0.1.1" };
    const big = [...Array(60)].map((_, i) => [`tile.some_long_block_name_${i}.name`, i]);
    const h = frameHeader(base, { top: big, mobs: big.slice(0, 20), who: [["Bob", 9]] }, { reach: 42.123, ms: 1234.6 });
    assert.equal(h.reach, 42.1);
    assert.equal(h.ms, 1235);
    assert.equal(h.wx, "rain");
    assert.equal(h.pal, 1);
    assert.ok(utf8Bytes(JSON.stringify(h)) <= 1024, "fits 1 KB");
    assert.ok(h.top.length < 60, "trimmed");
});

test("dimensionAdapter: rays, light and chunk probes go to the dimension; excludeTypes keeps only the ids this server knows", () => {
    const f = fakeCtx();
    const dim = fakeDimension(f.c, stageWorld());
    const env = fakeEnv({ known: (id) => id !== "minecraft:future_glass" });
    const a = dimensionAdapter(dim, env);
    a.getBlockFromRay({ x: 8.5, y: -58, z: 8.5 }, { x: 0, y: 0, z: 1 }, { maxDistance: 20, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: ["minecraft:glass", "minecraft:future_glass", "minecraft:barrier"] });
    assert.deepEqual(dim.rayOptions.at(-1).excludeTypes, ["minecraft:glass", "minecraft:barrier"]);
    const list = ["minecraft:glass"];
    assert.equal(knownBlockTypes(list, env), list, "nothing unknown: the same array");
    assert.equal(a.isChunkLoaded({ x: 0, y: 0, z: 0 }), true);
    assert.equal(a.getLightLevel({ x: 0, y: -60, z: 0 }), 15);
});

test("cameraEntities (B's visibleEntities): mobs are found; spectators, invisible ones, self and hidden types are not; the nearest n", () => {
    const f = fakeCtx();
    const dim = fakeDimension(f.c, stageWorld());
    const at = (x) => ({ x, y: -60, z: 10 });
    const ent = (o) => ({ isValid: true, getEffect: () => undefined, getGameMode: () => "Survival", ...o });
    const self = ent({ typeId: "minecraft:player", id: "1", location: at(8) });
    const sheep = ent({ typeId: "minecraft:sheep", id: "2", location: at(9) });
    const spec = ent({ typeId: "minecraft:player", id: "3", location: at(9.5), getGameMode: () => "Spectator" });
    const ghost = ent({ typeId: "minecraft:zombie", id: "4", location: at(10), getEffect: (k) => (k === "invisibility" ? {} : undefined) });
    const arrow = ent({ typeId: "minecraft:arrow", id: "5", location: at(10.5) });
    const cow = ent({ typeId: "minecraft:cow", id: "6", location: at(12) });
    const far = ent({ typeId: "minecraft:pig", id: "7", location: at(200) });
    const gone = ent({ typeId: "minecraft:chicken", id: "8", location: at(11), isValid: false });
    dim.items.push(far, cow, arrow, ghost, spec, sheep, self, gone);
    const got = cameraEntities(dim, { x: 8.5, y: -58.4, z: 10 }, 96, 64, self, ["minecraft:arrow"]).map((e) => e.typeId);
    assert.deepEqual(got, ["minecraft:sheep", "minecraft:cow"], "a mob is found (the engine's excludeGameModes would drop it)");
    assert.deepEqual(cameraEntities(dim, { x: 8.5, y: -58.4, z: 10 }, 96, 1, self, []).map((e) => e.typeId), ["minecraft:sheep"], "the nearest n");
    assert.deepEqual(cameraEntities({ getEntities: () => { throw new Error("x"); } }, { x: 0, y: 0, z: 0 }, 96, 64, null, []), [], "a failing query: none");
});

test("copies, full inventory: a camera whose roll a copy filled loses the frame and is marked full (n = cap, its m kept); the next shutter refuses up front with the hint (no capture runs); a freed slot rewinds it via the pending set", () => {
    const s = setup();
    try {
        shootAndRun(s); // camera A: frame 0 (n 1)
        const a = camOf(s.p);
        const roll = a.film.roll;
        rollInfo(s.store, roll).next = 12; // a copy shot the rest of the roll meanwhile (as far as the store knows)
        for (let i = 2; i < 36; i++) s.p.inv.setItem(i, new FakeStack("minecraft:dirt", 64));
        s.p.inv.setItem(1, new FakeStack("minecraft:dirt", 64)); // the Film Rolls are gone too: no free slot at all
        tick(s.c, 11);
        s.c.chats.length = 0;
        s.c.msgs.length = 0;
        shootAndRun(s);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), "the frame is lost");
        const marked = camOf(s.p);
        assert.equal(marked.film.roll, roll);
        assert.equal(marked.film.n, 12, "marked full: n = cap");
        assert.equal(marked.film.m, "p1", "its own codes kept (the copy's indices read '--')");
        assert.ok(s.c.msgs.some((m) => m.key === "filmcam.msg.film.make_room"), "'Film finished: make room …'");
        assert.ok(s.film.pending.has(s.p.id), "pending: the 40-tick retry and every press retry the rewind");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "nothing given, nothing dropped");
        s.film.pendingTick();
        assert.ok(s.film.pending.has(s.p.id), "still pending while there is no room (fullCameraIndex finds it now)");
        // the next shutter refuses at step 0: no capture job, nothing lost after a 3-5 s capture
        tick(s.c, 11);
        s.c.msgs.length = 0;
        const shutters = s.c.soundsAt.length;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        assert.deepEqual(keys(s.c.msgs), ["filmcam.msg.film.make_room"], "refused up front with the hint");
        assert.equal(s.ctx.queue.status().size, 0, "no capture job");
        assert.equal(s.c.soundsAt.length, shutters, "no shutter sound for a refused shot");
        // a slot frees: the pending retry rewinds the whole roll
        s.p.inv.setItem(20, undefined);
        s.film.pendingTick();
        assert.equal(camOf(s.p).film, null, "rewound");
        const film = parseFilmData(s.p.inv.items[20].getDynamicProperty(FILM_DP));
        assert.equal(film.roll, roll);
        assert.equal(film.shot, 12);
        assert.deepEqual(film.fr, [...Array(12).keys()], "the whole roll, the copy's frames included");
        assert.equal(film.m, "p1");
        assert.ok(!s.film.pending.has(s.p.id));
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("copies, two rolls under one camera id: the commit takes the camera that holds the job's roll, even when the copy with another roll is selected (no false 'film was changed')", () => {
    const s = setup();
    try {
        // camera X (slot 0) and its /clone copy Y (slot 4), Y re-loaded with another roll after an eject
        const other = { roll: "othr0001", n: 0, cap: 12, by: "Alex", byId: s.p.id, m: "" };
        s.p.inv.setItem(4, cameraStack({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: other }));
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick }); // X loads a roll and shoots
        const roll = camOf(s.p, 0).film.roll;
        assert.notEqual(roll, other.roll);
        s.p.selectedSlotIndex = 4; // the player selects the copy before the commit
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(!s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), JSON.stringify(s.c.chats));
        assert.equal(camOf(s.p, 0).film.n, 1, "the frame went into X");
        assert.deepEqual(camOf(s.p, 4).film, other, "Y is untouched");
        assert.equal(s.cap.last.outcome, "stored");
        // the id-only fallback still reports a changed film when no camera holds the roll any more
        tick(s.c, 11);
        s.p.selectedSlotIndex = 0;
        s.cap.shutter(s.p, { ...SHOT, tick: s.c.tick });
        s.ctx.items.updateCam(s.p.inv.getSlot(0), (c) => ({ ...c, film: { ...c.film, roll: "zzzz0002" } }));
        tickUntil(s.c, () => s.ctx.queue.status().size === 0);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), "lost: no camera holds the roll");
        assert.deepEqual(s.c.errors, []);
    } finally {
        s.restore();
    }
});

test("copies: a copy whose roll the other camera filled meanwhile loses the frame; with frames of its own it rewinds, with none its film is unloaded", () => {
    const s = setup();
    try {
        shootAndRun(s); // the original: frame 0 → roll.next 1
        const a = camOf(s.p);
        const roll = a.film.roll;
        rollInfo(s.store, roll).next = 12; // the original shot the rest of the roll (as far as the store knows)
        // a copy made before any shot: n 0
        s.p.inv.setItem(0, cameraStack({ ...a, film: { ...a.film, n: 0, m: "" } }));
        tick(s.c, 11);
        s.c.chats.length = 0;
        shootAndRun(s);
        assert.ok(s.c.chats.some((m) => m.key === "filmcam.msg.shot.lost_film"), "the frame is lost");
        assert.equal(camOf(s.p).film, null, "nothing of its own to rewind: the film is unloaded");
        assert.equal(s.p.inv.find((x) => x.typeId === ITEM_EXPOSED), -1, "no empty Exposed Film");
        // a copy with frames of its own (n 1) rewinds into an Exposed Film
        s.p.inv.setItem(0, cameraStack({ ...a, film: { ...a.film, n: 1 } }));
        tick(s.c, 11);
        shootAndRun(s);
        assert.equal(camOf(s.p).film, null);
        const fi = s.p.inv.find((x) => x.typeId === ITEM_EXPOSED);
        assert.ok(fi >= 0 && parseFilmData(s.p.inv.items[fi].getDynamicProperty(FILM_DP)).roll === roll);
    } finally {
        s.restore();
    }
});

test("a shot into chunks that are loaded but not ticking (rays come back with blocks whose getters throw, BDS 1.26.66.1): the capture completes and stores the frame, those rays are counted throws and haze, no ctx.error", () => {
    const s = setup();
    try {
        // every hit at z ≥ 16 (the stone wall at z 20) is in a chunk row that doesn't tick
        const real = s.dim.getBlockFromRay;
        s.dim.getBlockFromRay = (l, d, opt) => {
            const h = real(l, d, opt);
            if (!h || h.block.location.z < 16) return h;
            const boom = () => { throw new Error("LocationInUnloadedChunkError: Trying to access location (…) which is not in a chunk currently loaded and ticking."); };
            return { face: h.face, faceLocation: h.faceLocation, block: { get typeId() { return boom(); }, get location() { return boom(); }, get localizationKey() { return boom(); }, getComponent: boom } };
        };
        shootAndRun(s);
        assert.equal(s.cap.last.outcome, "stored");
        assert.ok(s.cap.last.stats.throws > 0, `throws ${s.cap.last.stats.throws}`);
        assert.ok(s.cap.last.stats.haze >= s.cap.last.stats.throws, "each unreadable hit is a haze pixel");
        const dec = decodeStoreFrame(s.kv.get(frameKey(camOf(s.p).film.roll, 0)));
        assert.equal(dec.ok, true);
        assert.ok(!dec.header.top.some(([k]) => /stone/.test(k)), "the unreadable wall is never counted");
        assert.deepEqual(s.c.errors, [], "no ctx.error (the job was not released with 'error')");
        assert.ok(!s.c.chats.some((m) => m.key === "filmcam.capture.lost"));
    } finally {
        s.restore();
    }
});
