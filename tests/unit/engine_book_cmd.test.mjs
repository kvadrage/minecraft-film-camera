// Area E engine: the /filmcam: commands (engine/cmd_run.js) and their texts (engine/cmd_text.js), driven through a fake
// ctx; the other areas' ENGINE functions are replaced by recorders and restored — run: node --test tests/unit/engine_book_cmd.test.mjs
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createCommands, framesTakeAnswer, FIX_GAP, FIX_KEYS } from "../../src/behavior_pack/scripts/engine/cmd_run.js";
import { sourceOf, resultOf, FAILED_MESSAGE } from "../../src/behavior_pack/scripts/engine/cmd_origin.js";
import { statusLines, statusLine, inspectLines, framesLines, framesLine, pruneLines, pruneLine, kbText, hoursText, CONSOLE_LIST_MAX } from "../../src/behavior_pack/scripts/engine/cmd_text.js";
import { ENGINE, implement, setStubLogger } from "../../src/behavior_pack/scripts/engine/registry.js";
import { defaults, parseStored, serializeSettings, FEATURES } from "../../src/behavior_pack/scripts/core/settings.js";
import {
    memoryKV, loadStore, commitStoreFrame, measureBytes, storedBytes, FILM_STORE_MAX, FILM_STORE_BYTES_MAX, FRAME_BYTES_EST, ORPHAN_AGE, TICKS_PER_HOUR,
} from "../../src/behavior_pack/scripts/core/film_store.js";
import { CAPTURE_RAY_MS, CAPTURE_RAY_MS_LIGHT } from "../../src/behavior_pack/scripts/core/queue.js";
import { createQueueEngine } from "../../src/behavior_pack/scripts/engine/queue_engine.js";
import { loadFrames, FRAME_MAX } from "../../src/behavior_pack/scripts/core/frames.js";
import { serializeCam, serializeFilm } from "../../src/behavior_pack/scripts/core/item_data.js";
import { isPixelGlyph } from "../../src/behavior_pack/scripts/text.js";
import { encodeFilmRecord, encodeSnapshot, encodeSnapshotP2, encodeSnapshotP3, encodeStoreFrame, encodeStoreFrameW1 } from "../../src/behavior_pack/scripts/core/codec.js";
import { readFileSync } from "node:fs";
import { checkKeyArgs, checkForm, assertLangArgs } from "./lang_args.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

setStubLogger(() => {});

function hasKey(m, key) {
    if (!m || typeof m !== "object") return false;
    if (m.translate === key) return true;
    if (m.with && hasKey(m.with, key)) return true;
    if (Array.isArray(m)) return m.some((x) => hasKey(x, key));
    return Array.isArray(m.rawtext) && m.rawtext.some((x) => hasKey(x, key));
}
function findKey(m, key) {
    if (!m || typeof m !== "object") return undefined;
    if (m.translate === key) return m;
    if (Array.isArray(m)) for (const x of m) { const r = findKey(x, key); if (r) return r; }
    if (m.with) { const r = findKey(m.with, key); if (r) return r; }
    if (Array.isArray(m.rawtext)) for (const x of m.rawtext) { const r = findKey(x, key); if (r) return r; }
    return undefined;
}
const arg = (m, key, i) => { const n = findKey(m, key); const a = n?.with?.rawtext?.[i]; return a?.text ?? a; };
/** Every text node of a RawMessage tree. */
function texts(m, out = []) {
    if (!m || typeof m !== "object") return out;
    if (typeof m.text === "string") out.push(m.text);
    for (const x of m.with?.rawtext ?? []) texts(x, out);
    for (const x of m.rawtext ?? []) texts(x, out);
    if (Array.isArray(m)) for (const x of m) texts(x, out);
    return out;
}

/** Replace ENGINE functions with recorders; restore() puts the stubs back. */
function engine(fns) {
    const saved = {}, calls = [];
    for (const [path, ret] of Object.entries(fns)) {
        const [area, name] = path.split(".");
        saved[area] ??= {};
        saved[area][name] = ENGINE[area][name];
        implement(/** @type {any} */ (area), { [name]: (...args) => { calls.push({ fn: path, args }); return typeof ret === "function" ? ret(...args) : ret; } });
    }
    return { calls, restore: () => { for (const [area, f] of Object.entries(saved)) implement(/** @type {any} */ (area), f); } };
}

const player = (id, extra = {}) => ({ id, name: id, typeId: "minecraft:player", ...extra });

/** A fake ctx: deferred runs are queued (flush() runs them, like the end of the tick). */
function fakeCtx(o = {}) {
    const kv = memoryKV();
    const c = {
        tick: o.tick ?? 10_000, ready: o.ready ?? true, admins: new Set(o.admins ?? []), deferred: [], chats: [], msgs: [], logs: [], errors: [],
        values: parseStored(o.stored).values, saves: [], players: o.players ?? [], shown: [], debug: false,
        sessions: new Map(), slot: undefined, free: true,
        /** THE work queue's jobs (ctx.queue.jobs(): capture jobs carry data.roll and data.i, the frame reserved at the shutter) */
        jobs: o.jobs ?? [],
    };
    const ctx = {
        get ready() { return c.ready; },
        version: "0.1.1", readyTick: 400,
        get debug() { return c.debug; },
        set debug(v) { c.debug = v === true; },
        health: { errorCount: 2, errors: [], initFailed: [] },
        log: (m) => c.logs.push(m),
        error: (where, e) => c.errors.push([where, String(e)]),
        now: () => c.tick,
        run: (fn) => c.deferred.push(fn),
        isAdmin: (p) => c.admins.has(p.id),
        valid: (p) => !!p && p.gone !== true,
        session: (p) => { let s = c.sessions.get(p.id); if (!s) c.sessions.set(p.id, (s = { e: {} })); return s; },
        playerById: (id) => c.players.find((p) => p.id === id),
        chat: (p, key, args = [], opts) => { checkKeyArgs(key, args, "cmd chat"); c.chats.push(opts === undefined ? { player: p.id, key, args } : { player: p.id, key, args, opts }); },
        msg: (p, key, args = [], opts = {}) => { checkKeyArgs(key, args, "cmd msg"); c.msgs.push({ player: p.id, key, args, opts }); },
        settings: {
            features: FEATURES,
            get: () => Object.freeze({ ...c.values }),
            save(values) { const json = serializeSettings(values); c.saves.push(json); c.values = parseStored(json).values; },
        },
        queue: { jobs: () => c.jobs, status: () => o.queue ?? { size: 0, waiting: 0, parked: 0, reserved: 0, active: null, stats: { capture: { jobs: 2, ms: 3000, maxMs: 1800, rays: 11000, errors: 0 }, develop: { jobs: 0, ms: 0, maxMs: 0, rays: 0, errors: 0 } }, lastTickRays: 256, lastTickMs: 4.8, captureRayMs: 20 } },
        store: loadStore(kv, 0).store,
        frames: loadFrames(memoryKV()).frames,
        kv: { totalBytes: () => 123456 },
        items: {
            mainhand: () => c.slot,
            typeOf: (s) => (s && s.typeId ? s.typeId : undefined),
            readDP: (s, k) => s?.dp?.[k],
            hasFreeSlot: () => c.free,
        },
    };
    const ui = {
        actionForm: (title, body, buttons) => ({ title, body, buttons }),
        show: async (form, p) => { checkForm(form, "cmd form"); c.shown.push({ ...form, player: p.id }); return { canceled: true }; },
    };
    const books = [];
    const handbook = { give: (p, by) => { books.push([p.id, by]); return o.bookResult ?? "given"; } };
    const h = createCommands(ctx, { ui, handbook });
    const flush = async () => { while (c.deferred.length) c.deferred.shift()(); await Promise.resolve(); };
    return { c, ctx, h, flush, books, kv };
}
const asPlayer = (p) => ({ player: p, kind: "player", trusted: false });
/** A held item (ctx.items.mainhand), a store record, a capture job of THE work queue (area S: data.roll, data.i). */
const heldSlot = (typeId, dp = {}) => ({ typeId, amount: 1, dp, getDynamicPropertyIds: () => Object.keys(dp), getItem: () => ({ localizationKey: typeId.replace("filmcam:", "") }) });
const FRAME = '{"v":1,"h":{},"px":"W1:"}';
const captureJob = (roll, i, playerId = "op") => ({ jobId: `j${roll}${i}`, playerId, kind: "capture", reserve: 1, data: { roll, i } });
const CONSOLE = { player: undefined, kind: "console", trusted: true };
/** The engine's enums (scripts/commands.js passes the real CustomCommandSource / CustomCommandStatus). */
const SOURCE = Object.freeze({ Block: "Block", Entity: "Entity", NPCDialogue: "NPCDialogue", Server: "Server" });
const STATUS = Object.freeze({ Success: 0, Failure: 1 });

test("every GameDirectors command refuses a Member's script-run call with 'Only operators…' and changes nothing", async () => {
    const m = player("m");
    const { c, h, flush, books } = fakeCtx({ players: [m] });
    const rec = engine({ "viewfinder.release": true, "viewfinder.isRaised": false, "film.prune": { ok: true, dryRun: true, minAge: 0, rolls: [], frames: 0 }, "frames.adminTake": { ok: true, outcome: "taken" } });
    try {
        const runs = [h.status(asPlayer(m)), h.release(asPlayer(m), [m]), h.inspect(asPlayer(m)), h.set(asPlayer(m), "captionCoords", "on"),
            h.book(asPlayer(m), undefined), h.frames(asPlayer(m), undefined), h.prune(asPlayer(m), 1), h.debug(asPlayer(m), "on")];
        await flush();
        assert.ok(runs.every((r) => r.ok === false && r.message === undefined && r.told === true), JSON.stringify(runs));
        // a player who was told in chat gets Success with no message (a Failure without one: an empty red line on real clients)
        assert.ok(runs.every((r) => JSON.stringify(resultOf(r, asPlayer(m), STATUS)) === JSON.stringify({ status: STATUS.Success })));
        assert.equal(c.chats.length, 8);
        assert.ok(c.chats.every((x) => x.key === "filmcam.cmd.no_access"));
        assert.deepEqual([c.saves, books, c.shown, rec.calls, c.debug], [[], [], [], [], false]);
    } finally {
        rec.restore();
    }
});

test("/filmcam:fix is an Any command: a Member's works through ENGINE.viewfinder.fix, once per 20 ticks; the console is refused", async () => {
    const m = player("m");
    const { c, h, flush } = fakeCtx({ players: [m] });
    let result = "marker";
    const rec = engine({ "viewfinder.fix": () => result });
    try {
        assert.equal(h.fix(asPlayer(m)).ok, true);
        await flush();
        assert.deepEqual(c.chats.at(-1), { player: "m", key: FIX_KEYS.marker, args: [] });
        c.tick += FIX_GAP - 1;
        assert.equal(h.fix(asPlayer(m)).ok, false, "within 20 ticks");
        await flush();
        assert.equal(c.chats.at(-1).key, "filmcam.cmd.fix.wait");
        assert.equal(rec.calls.length, 1, "nothing restored the second time");
        c.tick += 1;
        result = "session";
        assert.equal(h.fix(asPlayer(m)).ok, true);
        await flush();
        assert.equal(c.chats.at(-1).key, FIX_KEYS.session);
        c.tick += FIX_GAP;
        result = "title";
        h.fix(asPlayer(m));
        await flush();
        assert.equal(c.chats.at(-1).key, FIX_KEYS.title);
        const r = h.fix(CONSOLE);
        assert.ok(!r.ok && /player/.test(r.message ?? ""));
    } finally {
        rec.restore();
    }
});

test("/filmcam:status: the operator's page with the registry's numbers; one English line for the console", async () => {
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    commitStoreFrame(ctx.store, { roll: "abcd1234", itemN: 0, frame: '{"v":1,"h":{},"px":"W1:"}', by: "op", byId: "op", playerId: "op", playerName: "op", now: 0 });
    const rec = engine({ "viewfinder.status": { raised: 1, names: ["Sam"], particlesPerSecond: 42 } });
    try {
        assert.equal(h.status(asPlayer(op)).ok, true);
        await flush();
        const page = c.shown[0];
        assert.ok(hasKey(page.title, "filmcam.status.title"));
        assert.deepEqual(page.buttons, [{ text: { translate: "gui.ok" } }], "one [OK]: the game's own word (RU «ОК»)");
        const b = page.body;
        assert.equal(arg(b, "filmcam.status.version", 0), "0.1.1");
        assert.equal(arg(b, "filmcam.status.raised", 0), "1");
        assert.equal(arg(b, "filmcam.status.raised_by", 0), "Sam");
        assert.equal(arg(b, "filmcam.status.particles", 0), "42");
        assert.deepEqual([arg(b, "filmcam.status.store", 0), arg(b, "filmcam.status.store", 1), arg(b, "filmcam.status.store", 2)], ["1", String(FILM_STORE_MAX), "1"]);
        assert.equal(arg(b, "filmcam.status.frames", 1), String(FRAME_MAX));
        assert.equal(arg(findKey(b, "filmcam.status.captures"), "filmcam.status.ms", 0), "1500", "average capture ms = 3000 / 2");
        assert.equal(arg(b, "filmcam.status.rays", 0), "256");
        assert.equal(arg(findKey(b, "filmcam.status.world"), "filmcam.status.kb", 0), "120.6");
        assert.ok(hasKey(b, "filmcam.status.active_none") && hasKey(b, "filmcam.settings.caption_coords") && hasKey(b, "filmcam.status.debug"));
        assert.equal(arg(b, "filmcam.status.failures", 0), "2");
        assert.ok(hasKey(b, "filmcam.status.not_ready"), "areas still on their stubs are named (the beta's merge check)");
        const line = h.status(CONSOLE).message ?? "";
        assert.match(line, /^Film Camera v0\.1\.1; running /);
        assert.match(line, /raised 1 \(Sam\)/);
        assert.match(line, /store frames 1\/192, rolls 1/);
        assert.match(line, /store frames 1\/192, rolls 1, unseen 4 h 0, data 0\/4996\.9 KB;/, "the byte budget: this session's tiny frame is counted exactly, of FILM_STORE_BYTES_MAX");
        assert.ok(!/about|estimate/.test(line), "nothing estimated: nothing labelled so");
        assert.match(line, /; frames being exposed 0; captures 2 avg/, "nothing is being exposed: no capture budget is claimed");
        assert.match(line, /captionCoords=off captureLoad=normal/);
        assert.ok(!/Error/.test(line), "never the word run.sh greps for");
    } finally {
        rec.restore();
    }
});

test("v0.2 /filmcam:status: the film store line shows the byte budget — used/allowed as the shutter's room check counts it — and says how many frames are still sized by estimate; never v0.1's 'about … KB'", async () => {
    const op = player("op");
    const { c, h, flush, ctx, kv } = fakeCtx({ admins: ["op"], players: [op] });
    const rec = engine({ "viewfinder.status": { raised: 0, names: [], particlesPerSecond: 0 } });
    const page = async () => { h.status(asPlayer(op)); await flush(); return c.shown.at(-1).body; };
    const data = (b) => findKey(b, "filmcam.status.store_old")?.with?.rawtext?.[2];
    try {
        // a world just loaded with two frames written in an earlier session: the index knows their keys, not their sizes
        for (const i of [0, 1]) commitStoreFrame(ctx.store, { roll: "abcd1234", itemN: i, frame: FRAME, by: "op", byId: "op", playerId: "op", playerName: "op", now: 0 });
        ctx.store = loadStore(kv, 100).store;
        let b = await page();
        assert.equal(storedBytes(ctx.store), 2 * FRAME_BYTES_EST, "the budget counts both by estimate");
        assert.deepEqual(data(b), { rawtext: [
            { translate: "filmcam.status.kb", with: { rawtext: [{ text: `${kbText(2 * FRAME_BYTES_EST)}/${kbText(FILM_STORE_BYTES_MAX)}` }] } },
            { text: "\u00a0∙ " },
            { translate: "filmcam.status.store_est", with: { rawtext: [{ text: "2" }] } },
        ] });
        assert.equal(`${kbText(2 * FRAME_BYTES_EST)}/${kbText(FILM_STORE_BYTES_MAX)}`, "52.1/4996.9", "52.1 of 4996.9 KB");
        assert.match(h.status(CONSOLE).message ?? "", /unseen 4 h 0, data 52\.1\/4996\.9 KB \(frames sized by estimate: 2\);/);
        // a frame committed in this session is counted exactly; the two old ones stay estimated
        commitStoreFrame(ctx.store, { roll: "abcd1234", itemN: 2, frame: FRAME, by: "op", byId: "op", playerId: "op", playerName: "op", now: 200 });
        b = await page();
        assert.equal(arg(data(b), "filmcam.status.store_est", 0), "2");
        assert.equal(arg(data(b), "filmcam.status.kb", 0), `${kbText(storedBytes(ctx.store))}/4996.9`);
        assert.ok(storedBytes(ctx.store) > 2 * FRAME_BYTES_EST && storedBytes(ctx.store) < 2 * FRAME_BYTES_EST + 200, "…plus the new frame's real bytes");
        // once the store measured them (it does when an estimate alone would refuse a shot) nothing is labelled estimated
        measureBytes(ctx.store);
        b = await page();
        assert.deepEqual(data(b), { translate: "filmcam.status.kb", with: { rawtext: [{ text: `${kbText(storedBytes(ctx.store))}/4996.9` }] } }, "exact: no estimate note");
        assert.ok(!hasKey(b, "filmcam.status.store_est"));
        assert.ok(!/estimate/.test(h.status(CONSOLE).message ?? ""));
        assert.ok(!/about/.test(JSON.stringify(b)), "never 'about'");
        // the status never measures on its own: reading the page left the estimates alone above (no values read)
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("v0.2 /filmcam:status: 'Frames being exposed: N' counts the capture jobs in the queue; while there are any, the line adds the time per tick a capture gets now (the pacer's 20 / 10 / 5 ms; 5 with captureLoad light)", async () => {
    const op = player("op");
    const mk = (o) => fakeCtx({ admins: ["op"], players: [op], ...o });
    const QUEUE = (captureRayMs) => ({ size: 3, waiting: 2, parked: 0, reserved: 2, active: { jobId: "j1", playerId: "op", kind: "capture", age: 12 }, stats: undefined, lastTickRays: 100, lastTickMs: 19, captureRayMs });
    const rec = engine({ "viewfinder.status": { raised: 0, names: [], particlesPerSecond: 0 } });
    /** The body line that carries the key (a line is one element of the page's rawtext). */
    const lineOf = (body, key) => body.rawtext.find((x) => hasKey(x, key));
    try {
        for (const [level, ms] of CAPTURE_RAY_MS.entries()) {
            const { c, h, flush } = mk({ queue: QUEUE(ms), jobs: [captureJob("abcd1234", 0), captureJob("abcd1234", 1), { jobId: "d", playerId: "x", kind: "develop", reserve: 0, data: { roll: "abcd1234" } }] });
            h.status(asPlayer(op));
            await flush();
            const line = lineOf(c.shown[0].body, "filmcam.status.exposing");
            assert.equal(arg(line, "filmcam.status.exposing", 0), "2", "two capture jobs; the develop job is no frame being exposed");
            assert.deepEqual(line.rawtext.map((x) => x.translate ?? x.text), ["filmcam.status.exposing", "\u00a0∙ ", "filmcam.status.capture_ms"], "'Frames being exposed: 2 ∙ capture time per tick: …' (U+00A0 before ∙: a wrap never starts a line with it)");
            assert.equal(arg(findKey(line, "filmcam.status.capture_ms"), "filmcam.status.ms", 0), String(ms), `pacer level ${level}`);
            assert.match(h.status(CONSOLE).message ?? "", new RegExp(`frames being exposed 2 at ${ms} ms per tick;`));
        }
        assert.deepEqual([...CAPTURE_RAY_MS], [20, 10, 5]);
        // captureLoad light: capture jobs run at 5 ms whatever the pacer says
        const light = mk({ queue: QUEUE(20), jobs: [captureJob("abcd1234", 0)], stored: '{"v":1,"captureLoad":"light"}' });
        light.h.status(asPlayer(op));
        await light.flush();
        const l = lineOf(light.c.shown[0].body, "filmcam.status.exposing");
        assert.deepEqual([arg(l, "filmcam.status.exposing", 0), arg(findKey(l, "filmcam.status.capture_ms"), "filmcam.status.ms", 0)], ["1", String(CAPTURE_RAY_MS_LIGHT)]);
        // the line sits right under the queue's own lines
        const body = light.c.shown[0].body.rawtext.filter((x) => x.text !== "§r\n");
        assert.ok(hasKey(body[body.indexOf(l) - 1], "filmcam.status.active"), "under 'Active job: …'");
        // a queue that can't be read: '?', never a made-up number (and no budget beside an unknown count)
        const broken = mk({});
        broken.ctx.queue.status = () => { throw new Error("queue broke"); };
        delete broken.ctx.queue.jobs;
        broken.h.status(asPlayer(op));
        await broken.flush();
        const q = lineOf(broken.c.shown[0].body, "filmcam.status.exposing");
        assert.deepEqual(q, { translate: "filmcam.status.exposing", with: { rawtext: [{ text: "?" }] } });
    } finally {
        rec.restore();
    }
});

test("v0.2 /filmcam:status with nothing being exposed says 'Frames being exposed: 0' and no time per tick: with no capture in the queue there is no live budget to show — the idle queue reports what the NEXT capture will get (20 ms), not the last busy period's backed-off level", async () => {
    const op = player("op");
    const rec = engine({ "viewfinder.status": { raised: 0, names: [], particlesPerSecond: 0 } });
    try {
        // the real queue engine after a slow busy period: busy, its status is the pacer's backed-off level; idle, it is
        // what the next capture gets again…
        let now = 100, clock = 0;
        const intervals = new Map();
        const qctx = {
            now: () => now, clock: () => clock, runInterval: (fn) => { const id = intervals.size + 1 + now; intervals.set(id, fn); return id; }, clearRun: (id) => intervals.delete(id),
            run: (fn) => fn(), error: (w, e) => { throw e; }, settings: { get: () => ({ captureLoad: "normal" }) }, actionbar: { progress() {} }, playerById: () => undefined, on: () => () => {},
        };
        const queue = createQueueEngine(/** @type {any} */ (qctx));
        const tick = (ms) => { now += 1; clock += ms; for (const fn of [...intervals.values()]) fn(); };
        let finished = false;
        const capture = () => queue.enqueue({ playerId: "op", kind: "capture", perPlayer: 3, data: { roll: "abcd1234", i: 0 }, handlers: { step: () => { clock += 6; return 40; }, done: () => finished, finish() {} } });
        capture();
        tick(50); tick(200); tick(200); // two slow ticks: 20 → 10 → 5 ms
        assert.deepEqual([queue.status().size, queue.status().captureRayMs], [1, 5], "busy: the pacer backed off to 5 ms");
        const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
        ctx.queue = queue;
        const exposingLine = async () => { h.status(asPlayer(op)); await flush(); return c.shown.at(-1).body.rawtext.find((x) => hasKey(x, "filmcam.status.exposing")); };
        let l = await exposingLine();
        assert.deepEqual([arg(l, "filmcam.status.exposing", 0), arg(findKey(l, "filmcam.status.capture_ms"), "filmcam.status.ms", 0)], ["1", "5"], "a frame is being exposed: its live budget");
        assert.match(h.status(CONSOLE).message ?? "", /; frames being exposed 1 at 5 ms per tick;/);
        finished = true;
        tick(50);
        assert.deepEqual([queue.status().size, queue.running(), queue.status().captureRayMs], [0, false, CAPTURE_RAY_MS[0]], "idle now: the queue reports what the next capture gets, not the old level");
        l = await exposingLine();
        assert.deepEqual(l, { translate: "filmcam.status.exposing", with: { rawtext: [{ text: "0" }] } }, "the page: the count alone");
        assert.ok(!hasKey(c.shown.at(-1).body, "filmcam.status.capture_ms"));
        const line = h.status(CONSOLE).message ?? "";
        assert.match(line, /; frames being exposed 0; captures /);
        assert.ok(!/ms per tick/.test(line), line);
        // …and the next capture does start at that budget
        finished = false;
        capture();
        l = await exposingLine();
        assert.equal(arg(findKey(l, "filmcam.status.capture_ms"), "filmcam.status.ms", 0), String(CAPTURE_RAY_MS[0]));
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("/filmcam:status keeps working when a reading throws (the page shows '?', the failure is recorded)", async () => {
    const op = player("op");
    const { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    const rec = engine({ "viewfinder.status": () => { throw new Error("A broke"); } });
    try {
        h.status(asPlayer(op));
        await flush();
        assert.equal(arg(c.shown[0].body, "filmcam.status.raised", 0), "?");
        assert.equal(c.errors[0][0], "E status viewfinder");
    } finally {
        rec.restore();
    }
});

test("/filmcam:release <name>: one live target lowered through ENGINE.viewfinder.release; no / several targets refused", async () => {
    const op = player("op"), t = player("Sam");
    const { c, h, flush, logs } = fakeCtx({ admins: ["op"], players: [op, t] });
    let lowered = true;
    const rec = engine({ "viewfinder.release": () => lowered, "viewfinder.isRaised": () => lowered });
    try {
        assert.equal(h.release(asPlayer(op), [t]).ok, true);
        await flush();
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.release.done", args: ["Sam"] });
        lowered = false;
        h.release(asPlayer(op), [t]);
        await flush();
        assert.equal(c.chats.at(-1).key, "filmcam.cmd.release.none");
        assert.equal(h.release(asPlayer(op), []).ok, false);
        await flush();
        assert.equal(c.chats.at(-1).key, "filmcam.msg.cmd.no_player", "F30: an unknown name arrives as an empty array");
        h.release(asPlayer(op), [t, op]);
        await flush();
        assert.equal(c.chats.at(-1).key, "filmcam.cmd.one_player");
        assert.equal(rec.calls.filter((x) => x.fn === "viewfinder.release").length, 2);
        lowered = true;
        assert.equal(h.release(CONSOLE, [t]).message, "Sam: lowering the camera");
        assert.equal(h.release(CONSOLE, []).message, "No such player");
        await flush();
    } finally {
        rec.restore();
    }
});

test("/filmcam:set: no words lists, one word shows, two set (any case); unknown words named; the console answers in English", async () => {
    const op = player("op");
    const { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    h.set(asPlayer(op), undefined, undefined);
    await flush();
    assert.deepEqual(c.chats.map((x) => [x.key, x.args[0].translate]), [["filmcam.settings.caption_coords", "filmcam.settings.off"], ["filmcam.settings.capture_load", "filmcam.settings.normal"]]);
    c.chats.length = 0;
    assert.equal(h.set(asPlayer(op), "CaptionCoords", "ON").ok, true);
    await flush();
    assert.equal(c.values.captionCoords, true);
    assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.settings.caption_coords", args: [{ translate: "filmcam.settings.on" }] });
    for (const [s, v, bad] of [["nope", "on", "nope"], ["captionCoords", "maybe", "maybe"], ["telephoto", "on", "telephoto"], ["captureLoad", "on", "on"]]) {
        assert.equal(h.set(asPlayer(op), s, v).ok, false, `${s} ${v}`);
        await flush();
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.msg.cmd.bad_word", args: [bad] });
    }
    h.set(asPlayer(op), "captureload", undefined);
    await flush();
    assert.deepEqual(c.chats.at(-1).args, [{ translate: "filmcam.settings.normal" }], "one word shows that setting");
    assert.equal(h.set(CONSOLE, undefined, undefined).message, "captionCoords=on captureLoad=normal");
    assert.equal(h.set(CONSOLE, "captureLoad", "Light").message, "captureLoad=light");
    assert.equal(h.set(CONSOLE, "x", "on").message, "Unknown word: x");
    await flush();
    assert.equal(c.values.captureLoad, "light");
    assert.equal(c.saves.length, 2);
});

test("/filmcam:set re-checks the operator right before the deferred write", async () => {
    const op = player("op");
    const { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    assert.equal(h.set(asPlayer(op), "captionCoords", "on").ok, true);
    c.admins.delete("op"); // demoted in the same tick, before the write
    await flush();
    assert.deepEqual([c.saves, c.values.captionCoords], [[], false]);
});

test("/filmcam:book [player]: yourself, a named player (the operator told), pending when full; the console must name one", async () => {
    const op = player("op"), m = player("m");
    const { c, h, flush, books } = fakeCtx({ admins: ["op"], players: [op, m] });
    h.book(asPlayer(op), undefined);
    h.book(asPlayer(op), [m]);
    await flush();
    assert.deepEqual(books, [["op", "op"], ["m", "op"]]);
    assert.deepEqual(c.chats, [{ player: "op", key: "filmcam.cmd.book.done", args: ["m"] }], "the receiver's own line comes from the giver");
    assert.ok(/name a player/i.test(h.book(CONSOLE, undefined).message ?? ""));
    const full = fakeCtx({ admins: ["op"], players: [op, m], bookResult: "pending" });
    full.h.book(asPlayer(op), [m]);
    await full.flush();
    assert.deepEqual(full.c.chats.at(-1), { player: "op", key: "filmcam.cmd.book.waiting", args: ["m"] });
});

test("/filmcam:frames: the list page / console line; n → ENGINE.frames.adminTake with the key of line n AS SHOWN; refusals", async () => {
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    const A = "filmcam:pf|minecraft:overworld|1|-60|2", B = "filmcam:pf|minecraft:overworld|5|-60|7";
    ctx.frames.index.set(B, { by: "Ann", byId: "1", bytes: 5300 });
    ctx.frames.index.set(A, { by: "Bob", byId: "2", bytes: 4096 });
    let take = { ok: true, outcome: "taken" };
    const rec = engine({ "frames.adminTake": () => take });
    try {
        const n0 = h.frames(asPlayer(op), 2);
        await flush();
        assert.ok(n0.told && rec.calls.length === 0, "no list shown yet: nothing taken");
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.list_first", args: [] });
        h.frames(asPlayer(op), undefined);
        await flush();
        const b = c.shown[0].body;
        assert.deepEqual([arg(b, "filmcam.cmd.frames.head", 0), arg(b, "filmcam.cmd.frames.head", 1)], ["2", String(FRAME_MAX)]);
        assert.equal(arg(b, "filmcam.cmd.frames.line", 2), "1 -60 2", "sorted by key: n 1 is the frame at 1 -60 2");
        assert.ok(hasKey(b, "filmcam.cmd.frames.hint"));
        assert.match(h.frames(CONSOLE, undefined).message ?? "", /^photo frames with a snapshot 2\/128: 1 overworld 1 -60 2 Bob 4 KB; 2 overworld 5 -60 7 Ann 5.2 KB$/);
        h.frames(asPlayer(op), 2);
        await flush();
        assert.deepEqual(rec.calls[0].args, [op, B]);
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.taken", args: ["2"] });
        // the list the operator read: frame 1 (A) emptied since → '2' still means B, never a frame that moved up
        ctx.frames.index.delete(B); // B was taken above (D deletes the record)
        ctx.frames.index.delete(A);
        const C = "filmcam:pf|minecraft:overworld|9|-60|9";
        ctx.frames.index.set(C, { by: "Cy", byId: "3", bytes: 3000 }); // a new frame: a fresh list would number it 1
        h.frames(asPlayer(op), 1);
        await flush();
        assert.equal(rec.calls.length, 1, "line 1 (A) is gone: nothing taken, not the new frame");
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.empty", args: [] });
        // re-hung at the same place by someone else: refused as changed
        ctx.frames.index.set(A, { by: "Dee", byId: "4", bytes: 4100 });
        h.frames(asPlayer(op), 1);
        await flush();
        assert.equal(rec.calls.length, 1);
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.changed", args: ["1"] });
        // a fresh list numbers what is there now
        h.frames(asPlayer(op), undefined);
        await flush();
        assert.deepEqual(c.sessions.get("op").e.frameList.map((x) => x.key), [A, C]);
        take = { ok: false, outcome: "empty", msg: { key: "filmcam.msg.frame.empty" } };
        h.frames(asPlayer(op), 1);
        await flush();
        assert.deepEqual(rec.calls.at(-1).args, [op, A]);
        assert.equal(c.chats.at(-1).key, "filmcam.cmd.frames.empty", "D's outcomes are mapped, not passed through");
        take = { ok: false, outcome: "rights" };
        h.frames(asPlayer(op), 2);
        await flush();
        assert.deepEqual(rec.calls.at(-1).args, [op, C]);
        assert.equal(c.chats.at(-1).key, "filmcam.cmd.no_access", "D re-checks isAdmin: 'Only operators can do this.'");
        // a full inventory answers in CHAT like every other answer of the command (review R6), with the refusal click
        const FULL = { player: "op", key: "filmcam.msg.inv.full", args: [], opts: { sound: "random.click", pitch: 0.6 } };
        take = { ok: false, outcome: "inv_full", msg: { key: "filmcam.msg.inv.full" } };
        const m0 = c.msgs.length, c0 = c.chats.length;
        h.frames(asPlayer(op), 2);
        await flush();
        assert.deepEqual(c.chats.slice(c0), [FULL], "adminTake's inv_full");
        c.free = false;
        const calls = rec.calls.length;
        h.frames(asPlayer(op), 1);
        await flush();
        assert.deepEqual(c.chats.at(-1), FULL, "the pre-check");
        assert.equal(rec.calls.length, calls, "a full inventory never reaches adminTake");
        assert.equal(c.msgs.length, m0, "never the actionbar");
        for (const bad of [0, 3, -1, 1.5]) {
            const r = h.frames(asPlayer(op), bad);
            assert.equal(r.ok, false);
            assert.equal(r.told, true);
            await flush();
            assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.bad", args: [String(bad)] });
        }
        assert.ok(/player/.test(h.frames(CONSOLE, 1).message ?? ""), "from the console: refused (the snapshot goes to an inventory)");
    } finally {
        rec.restore();
    }
});

test("/filmcam:frames lists the records this version cannot read after the readable ones (marked, with what n does), and n on such a line deletes it through ENGINE.frames.adminTake — no free slot needed, compared with the list as shown", async () => {
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    const A = "filmcam:pf|minecraft:overworld|1|-60|2", U = "filmcam:pf|minecraft:overworld|5|-60|7", U2 = "filmcam:pf|minecraft:the_nether|0|40|0";
    ctx.frames.index.set(A, { by: "Bob", byId: "2", bytes: 4096 });
    ctx.frames.unreadable = new Map([[U2, 900], [U, 5300]]);
    let take = { ok: true, outcome: "cleared" };
    const rec = engine({ "frames.adminTake": () => take });
    try {
        h.frames(asPlayer(op), undefined);
        await flush();
        const b = c.shown[0].body;
        assert.deepEqual([arg(b, "filmcam.cmd.frames.head", 0), arg(b, "filmcam.cmd.frames.head", 1)], ["1", String(FRAME_MAX)], "the head counts the snapshots: the unreadable records are in no cap");
        assert.deepEqual([arg(b, "filmcam.cmd.frames.unreadable", 0), arg(b, "filmcam.cmd.frames.unreadable", 2)], ["2", "5 -60 7"], "numbered on after the readable ones, sorted by key");
        assert.ok(hasKey(b, "filmcam.cmd.frames.hint") && hasKey(b, "filmcam.cmd.frames.hint_unreadable"));
        assert.deepEqual(c.sessions.get("op").e.frameList.map((x) => [x.key, x.unreadable]), [[A, false], [U, true], [U2, true]]);
        assert.match(h.frames(CONSOLE, undefined).message ?? "", /^photo frames with a snapshot 1\/128: 1 overworld 1 -60 2 Bob 4 KB; records this version can't read 2: 2 overworld 5 -60 7 5.2 KB; 3 the_nether 0 40 0 0.9 KB$/);
        // n on an unreadable line: adminTake with its key, although the inventory is full (nothing is given)
        c.free = false;
        h.frames(asPlayer(op), 2);
        await flush();
        assert.deepEqual(rec.calls.at(-1).args, [op, U]);
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.cleared", args: ["2"] });
        // a readable line still needs room
        const calls = rec.calls.length;
        h.frames(asPlayer(op), 1);
        await flush();
        assert.equal(rec.calls.length, calls, "a full inventory never reaches adminTake for a snapshot");
        assert.equal(c.chats.at(-1).key, "filmcam.msg.inv.full");
        // the record is not what the list said any more (cleared meanwhile → gone; readable now → listed otherwise)
        ctx.frames.unreadable.delete(U2);
        h.frames(asPlayer(op), 3);
        await flush();
        assert.equal(rec.calls.length, calls);
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.empty", args: [] });
        ctx.frames.unreadable.delete(U);
        ctx.frames.index.set(U, { by: "", byId: "", bytes: 5300 });
        h.frames(asPlayer(op), 2);
        await flush();
        assert.equal(rec.calls.length, calls, "a record that reads now is never deleted on an old list's word");
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.changed", args: ["2"] });
        // D's refusals of a clear are mapped too
        ctx.frames.index.delete(U);
        ctx.frames.unreadable.set(U, 5300);
        take = { ok: false, outcome: "readable" };
        h.frames(asPlayer(op), 2);
        await flush();
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.cmd.frames.changed", args: ["2"] });
        // only unreadable records: 'No Photo Frame holds a snapshot', then they
        ctx.frames.index.clear();
        h.frames(asPlayer(op), undefined);
        await flush();
        const b2 = c.shown.at(-1).body;
        assert.ok(hasKey(b2, "filmcam.cmd.frames.none") && hasKey(b2, "filmcam.cmd.frames.unreadable") && hasKey(b2, "filmcam.cmd.frames.hint_unreadable") && !hasKey(b2, "filmcam.cmd.frames.hint"));
    } finally {
        rec.restore();
    }
});

test("framesTakeAnswer maps every adminTake outcome", () => {
    assert.deepEqual(framesTakeAnswer({ ok: true, outcome: "taken" }), { kind: "taken", key: "filmcam.cmd.frames.taken" });
    assert.deepEqual(framesTakeAnswer({ ok: true, outcome: "cleared" }), { kind: "cleared", key: "filmcam.cmd.frames.cleared" });
    for (const o of ["unreadable", "readable"]) assert.deepEqual(framesTakeAnswer({ ok: false, outcome: o }), { kind: "changed", key: "filmcam.cmd.frames.changed" }, o);
    assert.deepEqual(framesTakeAnswer({ ok: false, outcome: "rights" }), { kind: "rights", key: "filmcam.cmd.no_access" });
    assert.deepEqual(framesTakeAnswer({ ok: false, outcome: "inv_full" }), { kind: "inv_full", key: "filmcam.msg.inv.full" });
    for (const o of ["gone", "empty", "stale", "unknown_op", ""]) assert.equal(framesTakeAnswer({ ok: false, outcome: o }).kind, "empty", o);
    assert.equal(framesTakeAnswer(undefined).kind, "empty");
});

test("sourceOf: the console, command blocks, non-player entities and NPC buttons are trusted; a player never; an unknown source fails closed", () => {
    const pl = { typeId: "minecraft:player", name: "Ann", id: "1" }, cow = { typeId: "minecraft:cow" };
    assert.deepEqual(sourceOf({ sourceType: "Server" }, SOURCE), { player: undefined, kind: "console", trusted: true });
    assert.deepEqual(sourceOf({ sourceType: "Block", sourceBlock: {} }, SOURCE), { player: undefined, kind: "block", trusted: true });
    assert.deepEqual(sourceOf({ sourceType: "Entity", sourceEntity: pl }, SOURCE), { player: pl, kind: "player", trusted: false });
    assert.deepEqual(sourceOf({ sourceType: "Entity", sourceEntity: cow }, SOURCE), { player: undefined, kind: "entity", trusted: true });
    assert.deepEqual(sourceOf({ sourceType: "NPCDialogue", initiator: pl, sourceEntity: { typeId: "minecraft:npc" } }, SOURCE), { player: pl, kind: "npc", trusted: true });
    assert.deepEqual(sourceOf({ sourceType: "NPCDialogue" }, SOURCE), { player: undefined, kind: "npc", trusted: true });
    assert.deepEqual(sourceOf({ sourceType: "Future", sourceEntity: pl }, SOURCE), { player: pl, kind: "unknown", trusted: false });
    assert.deepEqual(sourceOf({ sourceType: "Future" }, SOURCE), { player: undefined, kind: "unknown", trusted: false });
    // a removed entity (its getters throw) reads as no player — never as a trusted one
    const dead = { get typeId() { throw new Error("removed"); } };
    assert.deepEqual(sourceOf({ sourceType: "Entity", sourceEntity: dead }, SOURCE), { player: undefined, kind: "entity", trusted: true });
    assert.deepEqual(sourceOf({ sourceType: "Future", sourceEntity: dead }, SOURCE), { player: undefined, kind: "unknown", trusted: false });
    // whatever the origin, a player source is never trusted
    for (const t of ["Server", "Block", "Entity", "NPCDialogue", "Future", undefined]) {
        const s = sourceOf({ sourceType: t, sourceEntity: pl, initiator: pl }, SOURCE);
        assert.ok(!(s.kind === "player" && s.trusted), String(t));
    }
});

test("resultOf: a player told in chat → Success without a message; the console keeps Failure + its English line", () => {
    const p = asPlayer(player("op"));
    assert.deepEqual(resultOf({ ok: false, told: true }, p, STATUS), { status: STATUS.Success });
    assert.deepEqual(resultOf({ ok: true, told: true }, p, STATUS), { status: STATUS.Success });
    assert.deepEqual(resultOf({ ok: true }, p, STATUS), { status: STATUS.Success });
    assert.deepEqual(resultOf({ ok: false, message: "Unknown word: x" }, CONSOLE, STATUS), { status: STATUS.Failure, message: "Unknown word: x" });
    assert.deepEqual(resultOf({ ok: false, told: true, message: "x" }, CONSOLE, STATUS), { status: STATUS.Failure, message: "x" }, "no player: told means nothing");
    assert.deepEqual(resultOf({ ok: true, message: "debug on" }, CONSOLE, STATUS), { status: STATUS.Success, message: "debug on" });
    assert.equal(resultOf(undefined, CONSOLE, STATUS).status, STATUS.Failure);
    assert.ok(!/Error/.test(FAILED_MESSAGE));
});

test("a source that is neither trusted nor a player (an unknown origin) is refused; a trusted NPC button runs with its clicker as the player", async () => {
    const m = player("m");
    const { c, h, flush } = fakeCtx({ players: [m] });
    const r = h.status({ player: undefined, kind: "unknown", trusted: false });
    assert.equal(r.ok, false);
    assert.match(r.message ?? "", /operators/);
    const npc = { player: m, kind: "npc", trusted: true };
    assert.equal(h.status(npc).ok, true, "an NPC button an operator wrote runs for a Member who clicks it");
    await flush();
    assert.ok(hasKey(c.shown.at(-1)?.title, "filmcam.status.title") && c.shown.at(-1).player === "m");
});

test("/filmcam:prune: dry run page and console log; hours → 'Pruned rolls: …'; under 0.25 h refused before B is asked", async () => {
    const op = player("op");
    const { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    const entry = { roll: "abcd1234", by: "Ann", byId: "1", frames: 12, unseenTicks: 5 * TICKS_PER_HOUR, unseenHours: 5, hold: "9", holdName: "Bob" };
    let result = { ok: true, dryRun: true, minAge: ORPHAN_AGE, rolls: [entry], frames: 12 };
    const rec = engine({ "film.prune": () => result });
    try {
        h.prune(asPlayer(op), undefined);
        await flush();
        assert.deepEqual(rec.calls[0].args, [null]);
        const b = c.shown[0].body;
        assert.ok(hasKey(c.shown[0].title, "filmcam.cmd.prune.title") && hasKey(b, "filmcam.cmd.prune.held") && hasKey(b, "filmcam.cmd.prune.how"));
        assert.deepEqual(c.shown[0].buttons, [{ text: { translate: "gui.ok" } }], "the dry-run page's [OK] is the game's own word too");
        assert.deepEqual([arg(b, "filmcam.cmd.prune.dry", 1), arg(b, "filmcam.cmd.prune.dry", 2)], ["1", "12"]);
        assert.equal(arg(b, "filmcam.cmd.prune.how", 0), "4", "'Delete them: /filmcam:prune 4' — the page's own age (a smaller number deletes more)");
        result = { ok: true, dryRun: false, minAge: 2 * TICKS_PER_HOUR, rolls: [entry, { ...entry, roll: "efgh5678", hold: "", holdName: "" }], frames: 24 };
        h.prune(asPlayer(op), 2);
        await flush();
        assert.deepEqual(rec.calls[1].args, [2]);
        assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.msg.cmd.pruned", args: ["2", "24"] });
        assert.equal(h.prune(asPlayer(op), 0.1).ok, false);
        await flush();
        assert.equal(c.chats.at(-1).key, "filmcam.cmd.prune.min");
        assert.equal(rec.calls.length, 2, "B is never asked with a bad age");
        assert.match(h.prune(CONSOLE, 3).message ?? "", /log/);
        await flush();
        assert.match(c.logs.at(-1), /^\/filmcam:prune: Pruned rolls: 2, frames: 24: abcd1234 Ann 12 frames unseen 5 h held by Bob \(offline\); efgh5678/);
    } finally {
        rec.restore();
    }
});

test("/filmcam:debug on|off sets ctx.debug (memory only); a bad word is named", async () => {
    const op = player("op");
    const { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    assert.equal(h.debug(asPlayer(op), "ON").ok, true);
    assert.equal(c.debug, true);
    await flush();
    assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.status.debug", args: [{ translate: "filmcam.settings.on" }] });
    assert.equal(h.debug(CONSOLE, "off").message, "debug off");
    assert.equal(c.debug, false);
    assert.equal(h.debug(asPlayer(op), "maybe").ok, false);
    await flush();
    assert.deepEqual(c.chats.at(-1), { player: "op", key: "filmcam.msg.cmd.bad_word", args: ["maybe"] });
});

test("/filmcam:inspect: a camera's roll (stored, blank, holder), an exposed film, a snapshot, other items, an empty hand", async () => {
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    for (const i of [0, 2]) commitStoreFrame(ctx.store, { roll: "abcd1234", itemN: i, frame: '{"v":1,"h":{},"px":"W1:"}', by: "op", byId: "op", playerId: "op", playerName: "op", now: c.tick - 200 });
    const slot = (typeId, dp = {}) => ({ typeId, amount: 1, dp, getDynamicPropertyIds: () => Object.keys(dp), getItem: () => ({ localizationKey: typeId.replace("filmcam:", "") }) });
    const cam = serializeCam({ v: 1, id: "cam00001", mode: "night", zoom: 2, film: { roll: "abcd1234", n: 3, cap: 12, by: "op", byId: "op", m: "n2n2n2" } });
    c.slot = slot("filmcam:camera", { "filmcam:cam": cam });
    h.inspect(asPlayer(op));
    await flush();
    let b = c.shown.at(-1).body;
    assert.ok(hasKey(c.shown.at(-1).title, "filmcam.cmd.inspect.title"));
    assert.deepEqual(c.shown.at(-1).buttons, [{ text: { translate: "gui.ok" } }]);
    assert.deepEqual([arg(b, "filmcam.cmd.inspect.camera", 0), arg(b, "filmcam.cmd.inspect.camera", 2)], ["cam00001", "2×"]);
    assert.deepEqual([arg(b, "filmcam.cmd.inspect.film", 0), arg(b, "filmcam.cmd.inspect.film", 1)], ["3", "12"]);
    assert.deepEqual([arg(b, "filmcam.cmd.inspect.roll", 0), arg(b, "filmcam.cmd.inspect.roll", 1)], ["abcd1234", "2"]);
    assert.equal(arg(b, "filmcam.cmd.inspect.blank", 0), "2", "frame index 1 (shown as 2) has no record");
    assert.equal(arg(b, "filmcam.cmd.inspect.seen", 1), "op", "the online holder by name");
    // each property on a labelled line, 'Data: filmcam:cam v1 — 155 B' (v0.2 texts round: a bare '∙ filmcam:cam v1: 155 B'
    // under the item line read as the item line's wrapped end)
    assert.equal(arg(b, "filmcam.cmd.inspect.data", 0), "filmcam:cam v1", "each property with its schema version");
    assert.equal(findKey(b, "filmcam.cmd.inspect.data")?.with?.rawtext?.[1]?.translate, "filmcam.status.bytes", "and its bytes");
    assert.ok(!texts(b).some((t) => t.startsWith("∙")), "no bare bullet line on the page");
    c.slot = slot("filmcam:exposed_film", { "filmcam:film": serializeFilm({ v: 1, roll: "zzzz9999", cap: 12, shot: 4, by: "Ann", byId: "1", t0: 0, t1: 0, fr: [0, 1, 3], m: "p1p1p1p1" }) });
    h.inspect(asPlayer(op));
    await flush();
    b = c.shown.at(-1).body;
    assert.deepEqual([arg(b, "filmcam.cmd.inspect.exposed", 0), arg(b, "filmcam.cmd.inspect.exposed", 1)], ["3", "4"]);
    assert.ok(hasKey(b, "filmcam.cmd.inspect.not_stored") && arg(b, "filmcam.cmd.inspect.blank", 0) === "1, 2, 4", "an unknown roll: every listed frame blank");
    c.slot = slot("filmcam:snapshot_bw", { "filmcam:snap": "{bad", "filmcam:pic": "P1:x" });
    h.inspect(asPlayer(op));
    await flush();
    assert.ok(hasKey(c.shown.at(-1).body, "filmcam.cmd.inspect.damaged"));
    c.slot = slot("filmcam:handbook");
    h.inspect(asPlayer(op));
    await flush();
    assert.ok(hasKey(c.shown.at(-1).body, "filmcam.cmd.inspect.nodata"));
    c.slot = undefined;
    h.inspect(asPlayer(op));
    await flush();
    assert.ok(hasKey(c.shown.at(-1).body, "filmcam.cmd.inspect.none"));
    assert.ok(/player/.test(h.inspect(CONSOLE).message ?? ""));
});

test("/filmcam:inspect: an offline holder reads '%s (offline)' in the reader's language — the stored name, '—' without one, never the raw player id", async () => {
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    const GONE = "-4294967295"; // a player id; that player is not online
    const slot = (typeId, dp = {}) => ({ typeId, amount: 1, dp, getDynamicPropertyIds: () => Object.keys(dp), getItem: () => ({ localizationKey: typeId.replace("filmcam:", "") }) });
    for (const [roll, name, shown] of [["offl0001", "Bob", "Bob"], ["offl0002", "", "—"]]) {
        commitStoreFrame(ctx.store, { roll, itemN: 0, frame: '{"v":1,"h":{},"px":"W1:"}', by: "Ann", byId: "1", playerId: GONE, playerName: name, now: c.tick - 100 });
        c.slot = slot("filmcam:exposed_film", { "filmcam:film": serializeFilm({ v: 1, roll, cap: 12, shot: 1, by: "Ann", byId: "1", t0: 0, t1: 0, fr: [0], m: "p1" }) });
        h.inspect(asPlayer(op));
        await flush();
        const b = c.shown.at(-1).body;
        assert.deepEqual(findKey(b, "filmcam.cmd.inspect.seen")?.with?.rawtext?.[1], { translate: "filmcam.cmd.inspect.offline", with: { rawtext: [{ text: shown }] } }, name || "no name");
        assert.ok(!JSON.stringify(b).includes(GONE), "never the raw player id");
        assert.ok(!texts(b).some((t) => /offline/i.test(t)), "no English word inside the translated page");
    }
    // the online holder by name, nobody as 'nobody'
    assert.deepEqual(inspectLines({ typeId: "filmcam:exposed_film", amount: 1, props: [{ id: "filmcam:film", bytes: 9 }], kind: "exposed", film: null,
        roll: { roll: "r", known: true, stored: 1, blank: [], seenAge: 0, holder: "Sam", offline: false } }).at(-1).with.rawtext[1], { text: "Sam" });
    assert.deepEqual(inspectLines({ typeId: "filmcam:exposed_film", amount: 1, props: [{ id: "filmcam:film", bytes: 9 }], kind: "exposed", film: null,
        roll: { roll: "r", known: true, stored: 1, blank: [], seenAge: 0, holder: "", offline: false } }).at(-1).with.rawtext[1], { translate: "filmcam.cmd.inspect.nobody" });
});

// ── v0.2: /filmcam:inspect names every frame ─────────────────────────────────

/** The four frame lines of an inspect page as text. */
const frameLines = (b) => Object.fromEntries(["kept", "dev", "exposing", "blank"].map((k) => [k, arg(b, `filmcam.cmd.inspect.${k}`, 0)]));

test("v0.2 /filmcam:inspect, a camera: frames developed in the camera (CamFilm.dev) read 'Developed', a frame whose capture job is still in the queue 'being exposed', the rest stored or lost — none of them blank by mistake", async () => {
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    const roll = "abcd1234";
    // six frames shot: 1 and 2 developed in the camera (their records are gone), 3 and 4 stored, 5 lost, 6 still exposing
    for (const i of [2, 3]) commitStoreFrame(ctx.store, { roll, itemN: i, frame: FRAME, by: "op", byId: "op", playerId: "op", playerName: "op", now: c.tick - 50 });
    c.jobs = [captureJob(roll, 5)];
    const cam = serializeCam({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: { roll, n: 6, cap: 12, by: "op", byId: "op", m: "p1p1p1p1p1p1", dev: [0, 1] } });
    c.slot = heldSlot("filmcam:camera", { "filmcam:cam": cam });
    h.inspect(asPlayer(op));
    await flush();
    let b = c.shown.at(-1).body;
    assert.deepEqual([arg(b, "filmcam.cmd.inspect.film", 0), arg(b, "filmcam.cmd.inspect.film", 1)], ["6", "12"]);
    assert.equal(arg(b, "filmcam.cmd.inspect.roll", 1), "2", "two records in the store");
    assert.deepEqual(frameLines(b), { kept: "3, 4", dev: "1, 2", exposing: "6", blank: "5" });
    // only a CAPTURE job of THIS roll naming THAT index makes a frame 'being exposed' (area S's rule, as the viewers read it)
    c.jobs = [captureJob("zzzz0000", 4), { ...captureJob(roll, 4), kind: "develop" }, { jobId: "x", playerId: "op", kind: "capture", reserve: 1, data: { roll } }, captureJob(roll, 9)];
    h.inspect(asPlayer(op));
    await flush();
    assert.deepEqual(frameLines(c.shown.at(-1).body), { kept: "3, 4", dev: "1, 2", exposing: "—", blank: "5, 6" }, "another roll's job, a develop job, a job without an index, an index the camera never shot");
    // a job naming a frame that has its record (a copy took the index: the job's frame goes to the next one) leaves it stored
    c.jobs = [captureJob(roll, 2), captureJob(roll, 4), captureJob(roll, 5)];
    h.inspect(asPlayer(op));
    await flush();
    assert.deepEqual(frameLines(c.shown.at(-1).body), { kept: "3, 4", dev: "1, 2", exposing: "5, 6", blank: "—" }, "three frames finishing at once (PLAYER_CAPTURES_MAX), one of them over a stored index");
    // every frame developed: nothing stored, nothing lost — and a dev mark at or past n (a damaged mark) is not shown
    c.jobs = [];
    c.slot = heldSlot("filmcam:camera", { "filmcam:cam": serializeCam({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: { roll: "full0001", n: 2, cap: 12, by: "op", byId: "op", m: "p1p1", dev: [0, 1, 7] } }) });
    h.inspect(asPlayer(op));
    await flush();
    b = c.shown.at(-1).body;
    assert.deepEqual(frameLines(b), { kept: "—", dev: "1, 2", exposing: "—", blank: "—" });
    assert.ok(hasKey(b, "filmcam.cmd.inspect.not_stored"), "its roll has no record left");
    assert.deepEqual(c.errors, []);
});

test("v0.2 /filmcam:inspect, an Exposed Film: frames developed in the camera before the rewind (FilmData.dev) read 'Developed'; what is left is stored or lost; a frame that left the film at the table (developed there, or dropped as blank) is claimed by no line", async () => {
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    const roll = "expo0001";
    for (const i of [1, 3]) commitStoreFrame(ctx.store, { roll, itemN: i, frame: FRAME, by: "Ann", byId: "1", playerId: "op", playerName: "op", now: c.tick - 50 });
    // five frames shot: 1 developed in the camera (dev), 3 gone at the table (no longer in fr: core commitTail drops a
    // developed frame and a blank one alike, so the item can't say which), 2 and 4 stored, 5 lost
    c.slot = heldSlot("filmcam:exposed_film", { "filmcam:film": serializeFilm({ v: 1, roll, cap: 12, shot: 5, by: "Ann", byId: "1", t0: 0, t1: 0, fr: [1, 3, 4], m: "p1p1p1p1p1", dev: [0] }) });
    h.inspect(asPlayer(op));
    await flush();
    const b = c.shown.at(-1).body;
    assert.deepEqual([arg(b, "filmcam.cmd.inspect.exposed", 0), arg(b, "filmcam.cmd.inspect.exposed", 1)], ["3", "5"], "3 to develop of 5 shot");
    assert.deepEqual(frameLines(b), { kept: "2, 4", dev: "1", exposing: "—", blank: "5" }, "frame 3 is in no list: never 'developed' on a guess");
    // a junk mark (not below cap) is not shown
    c.slot = heldSlot("filmcam:exposed_film", { "filmcam:film": JSON.stringify({ v: 1, roll, cap: 12, shot: 5, by: "Ann", byId: "1", t0: 0, t1: 0, fr: [1, 3, 4], m: "p1p1p1p1p1", dev: [0, 12, "x", 0] }) });
    h.inspect(asPlayer(op));
    await flush();
    assert.deepEqual(frameLines(c.shown.at(-1).body), { kept: "2, 4", dev: "1", exposing: "—", blank: "5" });
    // a v0.1 film (no dev, nothing developed yet): every shot frame is listed, none reads as developed
    c.slot = heldSlot("filmcam:exposed_film", { "filmcam:film": serializeFilm({ v: 1, roll, cap: 12, shot: 2, by: "Ann", byId: "1", t0: 0, t1: 0, fr: [0, 1], m: "p1p1" }) });
    h.inspect(asPlayer(op));
    await flush();
    assert.deepEqual(frameLines(c.shown.at(-1).body), { kept: "2", dev: "—", exposing: "—", blank: "1" });
    assert.deepEqual(c.errors, []);
});

test("v0.2 inspectLines: the roll's frames in four named lines — stored, developed, being exposed, lost — in this order, '—' for none; a queue without jobs() changes nothing", async () => {
    const roll = { roll: "r", known: true, stored: 2, kept: [0, 3], dev: [1], exposing: [4], blank: [2], seenAge: 0, holder: "Sam", offline: false };
    const ls = inspectLines({ typeId: "filmcam:camera", amount: 1, props: [{ id: "filmcam:cam", bytes: 9 }], kind: "camera", cam: undefined, roll });
    const keys = ls.map((l) => l.translate).filter((k) => /inspect\.(roll|kept|dev|exposing|blank|seen)$/.test(k ?? ""));
    assert.deepEqual(keys, ["filmcam.cmd.inspect.roll", "filmcam.cmd.inspect.kept", "filmcam.cmd.inspect.dev", "filmcam.cmd.inspect.exposing", "filmcam.cmd.inspect.blank", "filmcam.cmd.inspect.seen"]);
    assert.deepEqual(frameLines(ls), { kept: "1, 4", dev: "2", exposing: "5", blank: "3" }, "frames as people count them");
    const bare = inspectLines({ typeId: "filmcam:exposed_film", amount: 1, props: [{ id: "filmcam:film", bytes: 9 }], kind: "exposed", film: null, roll: { roll: "r", known: true, stored: 0, blank: [], seenAge: 0, holder: "" } });
    assert.deepEqual(frameLines(bare), { kept: "—", dev: "—", exposing: "—", blank: "—" });
    // a ctx whose queue has no jobs() (not installed yet): the page still shows, nothing is 'being exposed'
    const op = player("op");
    const { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    delete ctx.queue.jobs;
    c.slot = heldSlot("filmcam:camera", { "filmcam:cam": serializeCam({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: { roll: "abcd1234", n: 1, cap: 12, by: "op", byId: "op", m: "p1" } }) });
    h.inspect(asPlayer(op));
    await flush();
    assert.deepEqual(frameLines(c.shown.at(-1).body), { kept: "—", dev: "—", exposing: "—", blank: "1" });
    assert.deepEqual(c.errors, []);
});

test("v0.2 /filmcam:status names a development set aside for captures (the work queue runs captures first): 'Paused while frames are being exposed: development ∙ Ann ∙ 2 s' right under the active job's line, and on the console line; nothing of it when no development stands aside — through the real queue engine too", async () => {
    const base = {
        version: "0.2.0", uptime: 250, vf: { raised: 0, names: [], particlesPerSecond: 0 },
        store: { frames: 0, max: 192, rolls: 0, unseen: 0, bytes: 0 }, unseenAge: ORPHAN_AGE,
        frames: { frames: 0, max: 128, bytes: 0 }, worldBytes: 0, settings: defaults(), features: FEATURES, debug: false, failures: 0, stubs: [],
    };
    const queue = { size: 2, waiting: 1, parked: 0, active: { jobId: "j2", playerId: "b", kind: "capture", age: 8 }, aside: { jobId: "j1", playerId: "a", kind: "develop", age: 60, waited: 44 }, stats: undefined, lastTickRays: 0, lastTickMs: 0 };
    const ls = statusLines({ ...base, queue, activeName: "Bob", asideName: "Ann" });
    const line = findKey(ls, "filmcam.status.aside");
    assert.deepEqual(line?.with?.rawtext?.[0], { translate: "filmcam.status.kind.develop" }, "the kind's word");
    assert.deepEqual(line?.with?.rawtext?.[1], { text: "Ann" }, "its player");
    assert.deepEqual(texts(line?.with?.rawtext?.[2]), ["2\u00a0"], "how long it has stood aside: 44 ticks = 2 s");
    const flat = ls.map((l) => l.translate ?? "");
    assert.equal(flat.indexOf("filmcam.status.aside"), flat.indexOf("filmcam.status.active") + 1, "right under 'Active job: …'");
    assert.match(statusLine({ ...base, queue, activeName: "Bob", asideName: "Ann" }), /queue 2 \(waiting 1, parked 0\), active capture of Bob for 0 s, develop of Ann set aside for captures for 2 s;/);
    // a player who left: the id instead of the name; no development set aside: no line, the console line as before
    assert.deepEqual(findKey(statusLines({ ...base, queue }), "filmcam.status.aside")?.with?.rawtext?.[1], { text: "a" });
    const plain = { ...base, queue: { ...queue, aside: null }, activeName: "Bob" };
    assert.ok(!hasKey(statusLines(plain), "filmcam.status.aside"));
    assert.match(statusLine(plain), /active capture of Bob for 0 s; frames being exposed/);
    // the real queue engine: a development runs, a capture is enqueued — the next tick the page names both
    const ann = player("ann"), bob = player("bob");
    const rec = engine({ "viewfinder.status": { raised: 0, names: [], particlesPerSecond: 0 } });
    try {
        let now = 100, clock = 0;
        const intervals = new Map();
        const qctx = {
            now: () => now, clock: () => clock, runInterval: (fn) => { const id = intervals.size + 1 + now; intervals.set(id, fn); return id; }, clearRun: (id) => intervals.delete(id),
            run: (fn) => fn(), error: (w, e) => { throw e; }, settings: { get: () => ({ captureLoad: "normal" }) }, actionbar: { progress() {} }, playerById: () => undefined, on: () => () => {},
        };
        const queueEngine = createQueueEngine(/** @type {any} */ (qctx));
        const tick = () => { now += 1; for (const fn of [...intervals.values()]) fn(); };
        queueEngine.enqueue({ playerId: "ann", kind: "develop", perKind: 1, data: { roll: "abcd1234" }, handlers: { step: () => { clock += 5; return 0; }, done: () => false, finish() {} } });
        tick();
        queueEngine.enqueue({ playerId: "bob", kind: "capture", perKind: 3, data: { roll: "efgh5678", i: 0 }, handlers: { step: () => { clock += 10; return 16; }, done: () => false, finish() {} } });
        for (let k = 0; k < 41; k++) tick();
        const { c, h, flush, ctx } = fakeCtx({ admins: ["ann"], players: [ann, bob] });
        ctx.queue = queueEngine;
        h.status(asPlayer(ann));
        await flush();
        const body = c.shown.at(-1).body.rawtext.filter((x) => x.text !== "§r\n");
        const k = body.findIndex((x) => hasKey(x, "filmcam.status.aside"));
        assert.ok(k > 0 && hasKey(body[k - 1], "filmcam.status.active") && hasKey(body[k - 1], "filmcam.status.kind.capture"), "under the active capture's line");
        assert.deepEqual([body[k].with.rawtext[0], body[k].with.rawtext[1], texts(body[k].with.rawtext[2])], [{ translate: "filmcam.status.kind.develop" }, { text: "ann" }, ["2\u00a0"]]);
        assert.deepEqual([arg(body, "filmcam.status.queue", 0), arg(body, "filmcam.status.queue", 1), arg(body, "filmcam.status.queue", 2)], ["2", "1", "0"], "'Work queue: 2 ∙ waiting: 1 ∙ parked: 0': the development set aside is the one waiting");
        assert.match(h.status(CONSOLE).message ?? "", /active capture of bob for 2 s, develop of ann set aside for captures for 2 s;/);
        assert.deepEqual(c.errors, []);
    } finally {
        rec.restore();
    }
});

test("/filmcam:status and /filmcam:inspect durations are whole seconds: «0 с назад», never «0.4 с назад» (the server can't know the reader's language)", () => {
    const d = {
        version: "0.1.2", uptime: 250, vf: { raised: 0, names: [], particlesPerSecond: 0 },
        queue: { size: 1, waiting: 0, parked: 0, active: { jobId: "j1", playerId: "p", kind: "capture", age: 8 }, stats: undefined, lastTickRays: 0, lastTickMs: 0 },
        activeName: "Ann", store: { frames: 0, max: 192, rolls: 0, unseen: 0, bytes: 0 }, unseenAge: ORPHAN_AGE,
        frames: { frames: 0, max: 128, bytes: 0 }, worldBytes: 0, settings: defaults(), features: FEATURES, debug: false, failures: 0, stubs: [],
    };
    const ls = statusLines(d);
    assert.deepEqual(texts(findKey(ls, "filmcam.status.uptime")), ["13\u00a0"], "12.5 s");
    assert.deepEqual(texts(findKey(ls, "filmcam.status.active")).slice(-1), ["0\u00a0"], "the active job's 0.4 s");
    const seen = findKey(inspectLines({ typeId: "filmcam:exposed_film", amount: 1, props: [{ id: "filmcam:film", bytes: 9 }], kind: "exposed", film: null,
        roll: { roll: "r", known: true, stored: 1, blank: [], seenAge: 8, holder: "Sam", offline: false } }), "filmcam.cmd.inspect.seen");
    assert.deepEqual(seen?.with?.rawtext?.[0], { rawtext: [{ text: "0\u00a0" }, { translate: "filmcam.unit.s" }] }, "'Last seen: 0 s ago'");
    assert.match(statusLine(d), /running 13 s; .*active capture of Ann for 0 s;/);
});

test("before the world is ready every command answers 'still starting' and does nothing", async () => {
    const op = player("op");
    const { c, h, flush } = fakeCtx({ admins: ["op"], players: [op], ready: false });
    assert.equal(h.status(asPlayer(op)).ok, false);
    assert.equal(h.fix(asPlayer(op)).ok, false);
    await flush();
    assert.deepEqual(c.chats.map((x) => x.key), ["filmcam.cmd.not_ready", "filmcam.cmd.not_ready"]);
    assert.equal(c.shown.length, 0);
    assert.match(h.status(CONSOLE).message ?? "", /still starting/, "the console is told why");
});

// ── the texts ────────────────────────────────────────────────────────────────

test("texts: every text node is pixel-font only, units ride on lang keys, no 'Error' in console lines", () => {
    const d = {
        version: "0.1.1", uptime: 7200, vf: { raised: 0, names: [], particlesPerSecond: 0 },
        queue: { size: 1, waiting: 0, parked: 0, active: { jobId: "j1", playerId: "p", kind: "capture", age: 30 }, stats: undefined, lastTickRays: 0, lastTickMs: 0 },
        activeName: "Ann", store: { frames: 0, max: 192, rolls: 0, unseen: 0, bytes: 0 }, unseenAge: ORPHAN_AGE,
        frames: { frames: 0, max: 128, bytes: 0 }, worldBytes: 0, settings: defaults(), features: FEATURES, debug: false, failures: 0, stubs: [],
    };
    const ls = statusLines(d);
    assert.ok(hasKey(ls, "filmcam.status.active") && hasKey(findKey(ls, "filmcam.status.active"), "filmcam.status.kind.capture"));
    for (const t of texts(ls)) assert.deepEqual([...t].filter((ch) => !isPixelGlyph(ch)), [], t);
    assert.ok(!hasKey(ls, "filmcam.status.not_ready") && !hasKey(ls, "filmcam.status.raised_by"));
    assert.match(statusLine(d), /active capture of Ann for 2 s/);
    assert.equal(kbText(1024), "1");
    assert.equal(kbText(undefined), "?");
    const many = Array.from({ length: CONSOLE_LIST_MAX + 3 }, (_, i) => ({ n: i + 1, key: `k${i}`, dim: "minecraft:nether", x: i, y: 64, z: 0, by: "", byId: "", bytes: 2048 }));
    assert.match(framesLine(many, 128), /; and 3 more$/);
    assert.ok(hasKey(framesLines([], 128), "filmcam.cmd.frames.none"));
    assert.ok(hasKey(framesLines(many, 128), "dimension.dimensionName1"), "the vanilla dimension names");
    const dry = { ok: true, dryRun: true, minAge: ORPHAN_AGE, rolls: [], frames: 0 };
    assert.ok(!hasKey(pruneLines(dry), "filmcam.cmd.prune.how"), "nothing to delete: no how-to line");
    // the how-to line names the age the page listed, in hours as /filmcam:prune takes them (the dry run lists 4 h)
    const roll = { roll: "r1", by: "", byId: "", frames: 1, unseenTicks: ORPHAN_AGE, unseenHours: 4, hold: "", holdName: "" };
    for (const [minAge, hours] of [[ORPHAN_AGE, "4"], [2.5 * TICKS_PER_HOUR, "2.5"], [0.25 * TICKS_PER_HOUR, "0.25"], [1.1 * TICKS_PER_HOUR, "1.1"], [Math.round(TICKS_PER_HOUR / 3), "0.34"]]) {
        assert.equal(arg(pruneLines({ ...dry, minAge, rolls: [roll], frames: 1 }), "filmcam.cmd.prune.how", 0), hours, `${minAge} ticks`);
        // typed back (/filmcam:prune rounds hours to ticks like core planPrune), it never reaches a younger roll than listed
        assert.ok(Math.round(Number(hours) * TICKS_PER_HOUR) >= minAge, `${hours} h`);
    }
    assert.equal(Math.round(Number(hoursText(ORPHAN_AGE)) * TICKS_PER_HOUR), ORPHAN_AGE, "whole hours: exactly the listed age");
    assert.equal(hoursText(Number.NaN), "?", "never a made-up age");
    assert.match(pruneLine(dry), /^dry run: rolls unseen for 4 h or more: 0, frames 0$/);
    assert.deepEqual(inspectLines(null), [{ translate: "filmcam.cmd.inspect.none" }]);
    for (const line of [statusLine(d), framesLine(many, 128), pruneLine(dry)]) assert.ok(!/Error/.test(line));
});

// ── v0.2 texts round (2026-12-17, the first retail walk of v0.2) ─────────────
test("v0.2 texts round: the command pages as read — the separators the code builds carry U+00A0 before '∙' (a wrapped line never starts with it), every property is a labelled 'Data:' line, the frame lists are NUMBERS ('Stored frame numbers: 4' beside 'frames in the store: 1')", async () => {
    const { renderLine } = await import("./actionbar_width.mjs");
    const d = {
        typeId: "filmcam:camera", nameKey: "FilmCamera", amount: 1, props: [{ id: "filmcam:cam", bytes: 155, v: 1 }, { id: "filmcam:odd", bytes: 7 }], kind: /** @type {const} */ ("camera"),
        cam: { v: 1, id: "9kkwm5c9", mode: "thermal", zoom: 1, film: { roll: "ukz4sd71", n: 4, cap: 12, by: "Ann", byId: "1", m: "t1t1t1t1" } },
        roll: { roll: "ukz4sd71", known: true, stored: 1, kept: [3], dev: [0, 1, 2], exposing: [], blank: [], seenAge: 20, holder: "Ann", offline: false },
    };
    const en = inspectLines(/** @type {any} */ (d)).map((l) => renderLine(l, "en_US"));
    const ru = inspectLines(/** @type {any} */ (d)).map((l) => renderLine(l, "ru_RU"));
    assert.deepEqual(en.slice(1, 3), ["Data:\u00a0filmcam:cam v1 — 155\u00a0B", "Data:\u00a0filmcam:odd — 7\u00a0B"], JSON.stringify(en));
    assert.ok(en.includes("Roll:\u00a0ukz4sd71\u00a0∙ frames in the store:\u00a01") && en.includes("Stored frame numbers:\u00a04") && en.includes("Developed frame numbers:\u00a01, 2, 3"), JSON.stringify(en));
    assert.ok(ru.includes("Номера кадров в хранилище:\u00a04") && ru.includes("Данные:\u00a0filmcam:cam v1 — 155\u00a0Б"), JSON.stringify(ru));
    for (const line of [...en, ...ru]) {
        assert.ok(!line.startsWith("∙"), `"${line}": no bare bullet line on the inspect page`);
        assert.ok(!/ ∙/.test(line), `"${line}": U+00A0 before every inline ∙`);
        // the colon rule (0.2.1): every label's ':' is followed by U+00A0 and its value — the gate's retail screen read
        // «Номера потерянных (пустых) кадров:» / «—» — so no ': ' is left on the page at all
        assert.ok(!/: /.test(line), `"${line}": U+00A0 after a label's ':', its value never wraps away from it`);
    }
    // the separators engine/cmd_text.js builds itself: the store's estimate note, the capture time, a prune entry's holder
    const sep = (/** @type {any} */ m) => (m.rawtext ?? []).filter((/** @type {any} */ x) => typeof x.text === "string" && x.text.includes("∙")).map((/** @type {any} */ x) => x.text);
    const status = statusLines({
        version: "0.2.0", uptime: 0, store: { frames: 2, max: 192, rolls: 1, unseen: 0, budgetBytes: 10, bytesMax: 100, estimated: 2 }, unseenAge: ORPHAN_AGE,
        exposing: 1, captureMs: 20, settings: defaults(), features: FEATURES, debug: false, failures: 0, stubs: [],
    });
    const built = [findKey(status, "filmcam.status.store_old")?.with?.rawtext?.[2], status.find((l) => hasKey(l, "filmcam.status.capture_ms"))];
    const prune = pruneLines({ ok: true, dryRun: true, minAge: ORPHAN_AGE, frames: 12, rolls: [{ roll: "abcd1234", by: "Ann", byId: "1", frames: 12, unseenTicks: ORPHAN_AGE, unseenHours: 4, hold: "2", holdName: "Bob" }] });
    built.push(findKey(prune, "filmcam.cmd.prune.entry") && prune.find((l) => hasKey(l, "filmcam.cmd.prune.held"))?.rawtext?.[1]);
    for (const m of built) assert.deepEqual(sep(m), ["\u00a0∙ "], JSON.stringify(m));
    // the deliberate lists keep their bullets at the line start: the settings on the status page, the rolls of a prune
    assert.ok(status.some((l) => l?.rawtext?.[0] === "∙ " || l?.rawtext?.[0]?.text === "∙ "), "the settings list");
});

test("status, far land (docs/v0.3-DESIGN.md): one line of counts and the last picture's word, one line of the look ahead for the page's reader; the console gets the copies too and never the word 'Error'", async () => {
    const { renderLine } = await import("./actionbar_width.mjs");
    const base = { version: "0.3.0", uptime: 0, unseenAge: ORPHAN_AGE, settings: defaults(), features: FEATURES, debug: false, failures: 0, stubs: [] };
    const stats = { asleepColumns: 45, drawn: 431, lost: 2, copies: 12, air: 1, refused: 0, capped: 0 };
    const far = (o) => ({ ...base, far: { with: 3, without: 5, last: "far", stats, reach: 108, open: 0, ...o } });
    const shown = (d, lang) => statusLines(/** @type {any} */ (d)).filter((l) => hasKey(l, "filmcam.status.far") || hasKey(l, "filmcam.status.far_ahead")).map((l) => renderLine(l, lang));
    assert.deepEqual(shown(far({ ahead: 108 }), "en_US"), ["Photos with far land:\u00a03\u00a0∙ without:\u00a05\u00a0∙ last one:\u00a0far", "Far land this way:\u00a0108 (in blocks)"]);
    assert.deepEqual(shown(far({ ahead: 72 }), "ru_RU"), ["Снимков с дальним планом:\u00a03\u00a0∙ без него:\u00a05\u00a0∙ последний:\u00a0с дальним планом", "Дальний план в эту сторону:\u00a072 (в блоках)"]);
    const words = { far: "far", missing: "not loaded", near: "nothing far in view", weather: "bad weather", place: "not in this place", light: "Capture load is Light", error: "error" };
    for (const [word, text] of Object.entries(words)) {
        const lines = shown(far({ last: word, ahead: word }), "en_US");
        assert.ok(lines[0].endsWith(`:\u00a0${text}`) && lines[1].endsWith(`:\u00a0${text}`), JSON.stringify(lines));
        assert.ok(!/Error/i.test(statusLine(/** @type {any} */ (far({ last: word })))), word);
    }
    assert.deepEqual(shown(far({ last: null }), "en_US"), ["Photos with far land:\u00a03\u00a0∙ without:\u00a05\u00a0∙ last one:\u00a0—"], "no picture yet, nobody to look for");
    assert.deepEqual(shown(base, "en_US"), ["Photos with far land:\u00a0?\u00a0∙ without:\u00a0?\u00a0∙ last one:\u00a0?"], "the capture area did not answer");
    const line = statusLine(/** @type {any} */ (far({ open: 4 })));
    assert.match(line, /photos with far land 3, without 5, last far/);
    assert.match(line, /copies now 4/);
    for (const n of ["108", "431", "12"]) assert.ok(line.includes(n), `${n} in: ${line}`);
    statusLine(/** @type {any} */ (base));
});

test("/filmcam:status looks for far land in the reader's direction, after the command and never in its callback; the console's line asks for nobody", async () => {
    const op = player("op");
    const { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    const rec = engine({ "capture.farStatus": (p) => ({ with: 0, without: 0, last: null, open: 0, ahead: p ? 88 : undefined }) });
    try {
        h.status(asPlayer(op));
        assert.ok(!rec.calls.some((k) => k.args[0]), "no ray in the command's callback");
        await flush();
        assert.equal(rec.calls.filter((k) => k.args[0]).length, 1);
        assert.equal(arg(c.shown[0].body, "filmcam.status.far.blocks", 0), "88");
        rec.calls.length = 0;
        assert.match(h.status(CONSOLE).message ?? "", /photos with far land 0, without 0, last none/);
        assert.ok(rec.calls.length === 1 && rec.calls[0].args[0] === undefined);
    } finally { rec.restore(); }
});

// ── v0.3: the new drawing of the photo ────────────────────────────────────────────────────────────────────────────────
const PHOTO = JSON.parse(readFileSync(new URL("./fixtures/photo_v03.json", import.meta.url), "utf8"));

test("v0.3 /filmcam:status: 'Last photo: shot … ms, development … ms' from the two areas' own status — '—' for one that has not happened, '?' for one that cannot be read; the console adds ticks and the film text's share", async () => {
    const { renderLine } = await import("./actionbar_width.mjs");
    const op = player("op"), { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    const shot = { shotMs: 1210.4, shotTicks: 64, filmMs: 95.5 }, dev = { developMs: 1650, developTicks: 331 };
    for (const [last, done, en, ru, line] of /** @type {[any, any, string, string, RegExp][]} */ ([
        [shot, dev, "Last photo: shot 1210 ms, development 1650 ms", "Последний снимок: съёмка 1210 мс, проявка 1650 мс", /; last photo: shot 1210 ms in 64 ticks \(film text 96 ms\), development 1650 ms in 331 ticks;/],
        [shot, null, "Last photo: shot 1210 ms, development —", "Последний снимок: съёмка 1210 мс, проявка —", /; last photo: shot 1210 ms in 64 ticks \(film text 96 ms\), development none;/],
        [null, null, "Last photo: shot —, development —", "Последний снимок: съёмка —, проявка —", /; last photo: shot none, development none;/],
    ])) {
        const rec = engine({ "capture.status": { last }, "darkroom.status": { last: done } });
        try {
            h.status(asPlayer(op));
            await flush();
            const l = findKey(c.shown.at(-1).body, "filmcam.status.last_photo");
            assert.deepEqual([renderLine(l, "en_US"), renderLine(l, "ru_RU")].map((x) => x.replace(/\u00a0/g, " ")), [en, ru]);
            assert.match(h.status(CONSOLE).message ?? "", line);
        } finally { rec.restore(); }
    }
    const broken = engine({ "capture.status": () => { throw new Error("no"); }, "darkroom.status": { last: dev } });
    try {
        h.status(asPlayer(op));
        await flush();
        assert.match(renderLine(findKey(c.shown.at(-1).body, "filmcam.status.last_photo"), "en_US"), /shot\s\?.*, development\s1650\sms/);
        assert.match(h.status(CONSOLE).message ?? "", /last photo: shot \?, development 1650 ms/);
        assert.ok(c.errors.length >= 1, "recorded");
    } finally { broken.restore(); }
});

test("v0.3 /filmcam:inspect, a snapshot: the format and the picture's OWN size — a P3 240×180 shot at 120×90 —, 'readable' only if it opens", async () => {
    const op = player("op"), { c, h, flush } = fakeCtx({ admins: ["op"], players: [op] });
    const snapOf = (/** @type {number} */ w, /** @type {number} */ hh) => ({ v: 1, p: "color", roll: "abcd1234", fr: 1, dev: { by: "Ann", byId: "1", day: 3 }, h: { ...PHOTO.films[0].h, w, h: hh } });
    const show = async (/** @type {{ snap: string, pic: string }} */ s) => {
        c.slot = heldSlot("filmcam:snapshot_color", { "filmcam:snap": s.snap, "filmcam:pic": s.pic });
        h.inspect(asPlayer(op));
        await flush();
        return c.shown.at(-1).body;
    };
    const [large, middle] = PHOTO.texts.map((/** @type {any} */ t) => t.pic);
    for (const [s, w, hh, format] of /** @type {[any, string, string, string][]} */ ([
        [encodeSnapshotP3(/** @type {any} */ (snapOf(120, 90)), large), "240", "180", "P3"], [encodeSnapshotP3(/** @type {any} */ (snapOf(120, 90)), middle), "160", "120", "P3"],
        [encodeSnapshotP2(/** @type {any} */ (snapOf(160, 120)), new Uint16Array(19200)), "160", "120", "P2"], [encodeSnapshot(/** @type {any} */ (snapOf(80, 60)), new Uint8Array(4800)), "80", "60", "P1"],
    ])) {
        const b = await show(s);
        assert.deepEqual([0, 1, 2].map((i) => arg(b, "filmcam.cmd.inspect.picture", i)), [w, hh, format]);
        assert.ok(hasKey(b, "filmcam.cmd.inspect.readable") && !hasKey(b, "filmcam.cmd.inspect.damaged"), format);
    }
    const b = await show({ ...encodeSnapshotP3(/** @type {any} */ (snapOf(120, 90)), large), pic: large.slice(0, 60) + (large[60] === "a" ? "b" : "a") + large.slice(61) });
    assert.ok(hasKey(b, "filmcam.cmd.inspect.damaged") && !hasKey(b, "filmcam.cmd.inspect.readable"), "the codec's look passes it, the opening does not");
    assert.deepEqual(c.errors, []);
});

test("v0.3 /filmcam:inspect, a roll: how many stored frames of each format — a film begun before 0.3 goes on with new frames —, '?' for one this version does not know; no line without frames", async () => {
    const op = player("op"), { c, h, flush, ctx } = fakeCtx({ admins: ["op"], players: [op] });
    const { h: head, px } = PHOTO.films[0], old = { ...head, w: 80, h: 60 }, words = new Uint32Array(4800);
    const frames = [encodeStoreFrameW1(old, words), encodeStoreFrame(old, words), encodeFilmRecord(head, px), encodeFilmRecord(head, px + "a".repeat(40000)), '{"v":1,"h":{},"px":"F7:abc"}'];
    frames.forEach((frame, itemN) => assert.ok(commitStoreFrame(ctx.store, { roll: "abcd1234", itemN, frame, by: "op", byId: "op", playerId: "op", playerName: "op", now: 0 }).ok, String(itemN)));
    const cam = (/** @type {string} */ roll) => heldSlot("filmcam:camera", { "filmcam:cam": serializeCam({ v: 1, id: "cam00001", mode: "plain", zoom: 1, film: { roll, n: 6, cap: 12, by: "op", byId: "op", m: "p1".repeat(6) } }) });
    c.slot = cam("abcd1234");
    h.inspect(asPlayer(op));
    await flush();
    assert.equal(arg(c.shown.at(-1).body, "filmcam.cmd.inspect.formats", 0), "W1\u00a0×1, R1\u00a0×1, F1\u00a0×2, ?\u00a0×1", "a record in two parts counts once");
    c.slot = cam("zzzz9999");
    h.inspect(asPlayer(op));
    await flush();
    assert.ok(!hasKey(c.shown.at(-1).body, "filmcam.cmd.inspect.formats"));
    assert.deepEqual(c.errors, []);
});
