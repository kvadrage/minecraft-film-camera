// S14 World dynamic properties at gallery scale (docs/v0.1-SPEC.md §16 S14; §7 world film store, §10 Photo Frame).
// Real records built with the shipped codecs (s14_codec.js over core/codec.js): W1 store frames of real captures of the
// S6 stage (core/capture_plan.js over the live Dimension), padded to the largest legal record (header 1,024 B →
// 26,647 B), roll records, and Photo Frame records (develop → P1, name padded to exactly 8,000 B).
// Ops (all through filmcam_s1:op, see README): s14_info, s14_limits, s14_prep {phase 1|2}, s14_fill {phase},
// s14_bench {label}, s14_ticks {mark|lastSec|since}, s14_mark {label}, s14_verify, s14_cycles {n} (answers early;
// "s14_cycles_done" later), s14_boot, s14_clear (deletes every S14 key). A per-tick observer (Date.now between ticks,
// a ring of 30 min) runs from script start; FILMCAM_S14_BOOT is printed at worldLoad.
import { world, system } from "@minecraft/server";
import { OPS, err, sleep, dim, r2, r3, spawnSim, Y } from "./s1_core.js";
import { createCapture, stepCapture, captureResult, captureDone } from "./core/capture_plan.js";
import { frameKey as frKey, rollKey } from "./core/film_store.js";
import { frameKey as pfKey } from "./core/frames.js";
import * as C from "./s14_codec.js";

const MODULE_T = Date.now();
const say = (tag, obj) => console.warn(`${tag} ${JSON.stringify(obj)}`);
const bc = () => world.getDynamicPropertyTotalByteCount();
const MAN_PREFIX = "filmcam_s14:man|";

// ── per-tick observer: ring of (t, dt) ────────────────────────────────────────────────────────────────────────────
const RING = 36000; // 30 min at 20 TPS
const OBS = { t: new Float64Array(RING), dt: new Float64Array(RING), tick: new Float64Array(RING), n: 0, last: 0, marks: [] };
system.runInterval(() => {
    const t = Date.now();
    if (OBS.last) {
        const i = OBS.n % RING;
        OBS.t[i] = t; OBS.dt[i] = t - OBS.last; OBS.tick[i] = system.currentTick; OBS.n++;
    }
    OBS.last = t;
}, 1);
function mark(label, extra) {
    const m = { label, t: Date.now(), iso: new Date().toISOString(), tick: system.currentTick, ...extra };
    OBS.marks.push(m);
    if (OBS.marks.length > 200) OBS.marks.shift();
    return m;
}
/** stats of the observed tick intervals with t in [from, to] */
function tickStats(from, to = Date.now(), top = 12) {
    const list = [];
    const lo = Math.max(0, OBS.n - RING);
    for (let k = lo; k < OBS.n; k++) {
        const i = k % RING;
        if (OBS.t[i] >= from && OBS.t[i] <= to) list.push([OBS.dt[i], OBS.t[i], OBS.tick[i]]);
    }
    if (!list.length) return { ticks: 0 };
    const dts = list.map((x) => x[0]).sort((a, b) => a - b);
    const q = (p) => dts[Math.min(dts.length - 1, Math.floor(p * dts.length))];
    const sum = dts.reduce((a, b) => a + b, 0);
    const longest = [...list].sort((a, b) => b[0] - a[0]).slice(0, top).map(([dt, t, tick]) => [dt, new Date(t).toISOString().slice(11, 23), tick]);
    return {
        ticks: list.length, seconds: r2((to - from) / 1000), tps: r2(list.length / (sum / 1000)), meanMs: r2(sum / list.length),
        p50: q(0.5), p95: q(0.95), p99: q(0.99), max: dts[dts.length - 1],
        over70: dts.filter((d) => d > 70).length, over100: dts.filter((d) => d > 100).length, over200: dts.filter((d) => d > 200).length, over500: dts.filter((d) => d > 500).length,
        longest,
    };
}

// ── boot: the first reads after the world loads ─────────────────────────────────────────────────────────────────
let BOOT;
world.afterEvents.worldLoad.subscribe(() => {
    const t0 = Date.now();
    let ids = [];
    try { ids = world.getDynamicPropertyIds(); } catch (e) { BOOT = { error: err(e) }; return; }
    const t1 = Date.now();
    const total = bc();
    const t2 = Date.now();
    const man = ids.filter((k) => k.startsWith(MAN_PREFIX));
    BOOT = { moduleT: MODULE_T, moduleIso: new Date(MODULE_T).toISOString(), loadIso: new Date(t0).toISOString(), msModuleToLoad: t0 - MODULE_T, tick: system.currentTick,
        ids: ids.length, idsMs: t1 - t0, totalBytes: total, totalMs: t2 - t1, manifests: man };
    say("FILMCAM_S14_BOOT", BOOT);
});

// ── captures of the S6 stage → records ───────────────────────────────────────────────────────────────────────
const PREP = { phase: 0, fr: [], roll: [], pf: [], caps: [], stats: undefined };
const PEOPLE = [["S14Photographer", "-4294967295"], ["Alex", "-8589934591"], ["LongGamertag1234", "-12884901887"], ["Мария_Иванова", "-17179869183"]];
const MODES = [["normal", 1, 70], ["night", 1.5, 50.05], ["thermal", 2, 38.59]];

function adapter(d) {
    return {
        getBlockFromRay: (o, v, opt) => d.getBlockFromRay(o, v, opt),
        isChunkLoaded: (l) => d.isChunkLoaded(l),
        getLightLevel: (l) => d.getLightLevel(l),
        getSkyLightLevel: (l) => d.getSkyLightLevel(l),
        mapColor: (hit) => { try { return hit.block.getComponent("minecraft:map_color")?.tintedColor; } catch { return undefined; } },
        blockName: (hit) => { try { return hit.block.localizationKey; } catch { return undefined; } },
    };
}
function entitySnaps(d, origin) {
    const out = [];
    for (const e of d.getEntities({ location: origin, maxDistance: 100 })) {
        try {
            const a = e.getAABB();
            const s = { typeId: e.typeId, center: a.center, extent: a.extent, id: e.id, localizationKey: e.localizationKey };
            if (e.typeId === "minecraft:player") s.name = e.name;
            const col = e.getComponent("minecraft:color");
            if (col) s.color = col.value;
            out.push(s);
        } catch { /* gone */ }
    }
    return out;
}
async function capture(d, k, pose) {
    const [mode, zoom, vfov] = MODES[k % 3];
    const origin = { x: pose.x, y: pose.y, z: pose.z };
    const t0 = Date.now();
    const job = createCapture({ origin, yaw: pose.yaw, pitch: pose.pitch, w: C.W, h: C.H, vfov, heightRange: d.heightRange, entities: entitySnaps(d, origin) }, adapter(d));
    let work = 0, ticks = 0;
    while (!captureDone(job)) {
        const s = Date.now();
        while (!captureDone(job) && Date.now() - s < 40) stepCapture(job, 32);
        work += Date.now() - s; ticks++;
        if (!captureDone(job)) await sleep(1);
    }
    const r = captureResult(job);
    let biome = "minecraft:plains";
    try { biome = d.getBiome(origin).id; } catch { /* */ }
    const [by, byId] = PEOPLE[k % 4];
    const header = {
        v: 1, w: C.W, h: C.H, pal: 1, mode, zoom, vfov, tele: 0, dim: "minecraft:overworld", biome,
        tod: world.getTimeOfDay(), day: world.getDay(), moon: world.getMoonPhase(), wx: "clear", uw: 0,
        eye: [r2(origin.x), r2(origin.y), r2(origin.z)], yaw: r2(pose.yaw), pitch: r2(pose.pitch), by, byId,
        at: system.currentTick, tick: system.currentTick, reach: 96, top: r.top, mobs: r.mobs, who: r.who, ms: Date.now() - t0, av: "0.1.0",
    };
    return { words: r.words, header, workMs: work, ticks, wallMs: Date.now() - t0, stats: { casts: r.stats.casts, hops: r.stats.hops, sky: r.stats.sky, haze: r.stats.haze, blocks: r.stats.blocks, entities: r.stats.entities, throws: r.stats.throws } };
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : undefined; };
const mmm = (a) => (a.length ? { min: Math.min(...a), med: med(a), max: Math.max(...a), mean: r2(a.reduce((x, y) => x + y, 0) / a.length) } : {});

/** build the records of a phase from caps [{words, header}] */
async function buildRecords(caps, phase, rollSeed, pfZ, kOffset) {
    const r = C.rng(rollSeed);
    const fr = [], roll = [], pf = [];
    const r1 = [], pic = [], encMs = [];
    const nRolls = Math.floor(caps.length / 12);
    for (let q = 0; q < nRolls; q++) {
        const id = C.rollId(r);
        const [by, byId] = PEOPLE[q % 4];
        for (let i = 0; i < 12; i++) {
            const c = caps[q * 12 + i];
            const t = Date.now();
            fr.push([frKey(id, i), C.storeRecord({ ...c.header, by, byId }, c.words)]);
            encMs.push(Date.now() - t);
            r1.push(C.encodeR1(c.words).payload.length);
        }
        roll.push([rollKey(id), C.rollRecord(by, byId, system.currentTick)]);
        await sleep(1);
    }
    for (let k = 0; k < 128 && k < caps.length; k++) {
        const c = caps[(k * 3) % caps.length];
        const [by, byId] = PEOPLE[k % 4];
        const key = pfKey({ dim: "overworld", x: 100 + (k % 16), y: -59 + Math.floor(k / 16), z: pfZ });
        try {
            const f = C.frameRecord(c.words, c.header, k + kOffset, { roll: "pf" + String(k).padStart(6, "0"), fr: k % 12, by, byId, day: c.header.day });
            pf.push([key, f.json]);
            pic.push(f.picChars);
        } catch (e) { pf.push([key, null, err(e)]); }
        if (k % 8 === 7) await sleep(1);
    }
    return { fr, roll, pf, r1, pic, encMs };
}

function poses(n, seed) {
    const r = C.rng(seed);
    const out = [];
    for (let k = 0; k < n; k++) {
        out.push({ x: -8 + r() * 10.5, y: Y + 1.62 + (r() < 0.25 ? r() * 5 : 0), z: 3 + r() * 14, yaw: -90 + (r() * 2 - 1) * 40, pitch: -8 + r() * 28 });
    }
    return out;
}

// ── manifest (key → [bytes, hash]) persisted in world properties (≤ 32 KB each) ─────────────────────────────────
function manifestOf(entries) {
    const m = {};
    for (const [k, v] of entries) if (typeof v === "string") m[k] = [C.utf8Bytes(v), C.hash64(v)];
    return m;
}
function manifestHash(m) {
    return C.hash64(Object.keys(m).sort().map((k) => `${k}:${m[k][0]}:${m[k][1]}`).join("\n"));
}
function saveManifest(name, m) {
    const json = JSON.stringify(m);
    world.setDynamicProperty(MAN_PREFIX + name, json);
    return { key: MAN_PREFIX + name, bytes: C.utf8Bytes(json), entries: Object.keys(m).length, hash: manifestHash(m) };
}
function loadManifests() {
    const all = {};
    const names = [];
    for (const k of world.getDynamicPropertyIds()) {
        if (!k.startsWith(MAN_PREFIX)) continue;
        names.push(k);
        Object.assign(all, JSON.parse(String(world.getDynamicProperty(k))));
    }
    return { all, names };
}
function prefixCounts(ids) {
    const c = {};
    for (const k of ids) { const p = k.startsWith("filmcam:") ? k.split("|")[0] : k.startsWith(MAN_PREFIX) ? MAN_PREFIX : k.split(":")[0] + ":*"; c[p] = (c[p] ?? 0) + 1; }
    return c;
}

Object.assign(OPS, {
    s14_boot: () => BOOT,

    /** delete every S14 key (store, frame records, manifests): the same world with an empty store, for load timings */
    s14_clear() {
        const ids = world.getDynamicPropertyIds().filter((k) => k.startsWith("filmcam:fr|") || k.startsWith("filmcam:roll|") || k.startsWith("filmcam:pf|") || k.startsWith("filmcam_s14:"));
        const t = Date.now();
        for (const k of ids) world.setDynamicProperty(k, undefined);
        return { deleted: ids.length, ms: Date.now() - t, totalBytes: bc(), ids: world.getDynamicPropertyIds().length };
    },
    s14_mark(o) { return mark(o.label ?? "mark"); },

    /** total byte count, key counts by prefix, the cost of ids()/totalByteCount (avg of `n` calls) */
    s14_info(o) {
        const n = o.n ?? 20;
        let t = Date.now(); let ids;
        for (let i = 0; i < n; i++) ids = world.getDynamicPropertyIds();
        const idsMs = (Date.now() - t) / n;
        t = Date.now(); let total;
        for (let i = 0; i < n; i++) total = bc();
        const bcMs = (Date.now() - t) / n;
        return { totalBytes: total, ids: ids.length, idsMsAvg: r3(idsMs), bcMsAvg: r3(bcMs), n, byPrefix: prefixCounts(ids) };
    },

    /** WORLD property limits: value bytes (ASCII, 2-, 3-, 4-byte UTF-8), key lengths, what the byte count counts */
    s14_limits() {
        const res = { values: [], keys: [], byteCount: [], keepsOld: undefined };
        const tryVal = (label, v) => {
            const key = "filmcam_s14:lim";
            world.setDynamicProperty(key, undefined);
            const before = bc();
            const r = { label, chars: v.length, utf8: C.utf8Bytes(v) };
            try {
                world.setDynamicProperty(key, v);
                const back = world.getDynamicProperty(key);
                r.ok = true; r.exact = back === v; r.bcDelta = bc() - before;
            } catch (e) { r.ok = false; r.error = err(e).slice(0, 160); }
            world.setDynamicProperty(key, undefined);
            res.values.push(r);
        };
        const E2 = "é", E3 = "", E4 = "\u{1F600}";
        tryVal("ascii 32767", "a".repeat(32767));
        tryVal("ascii 32768", "a".repeat(32768));
        tryVal("2-byte 16383 + 1 ascii = 32767 B", E2.repeat(16383) + "a");
        tryVal("2-byte 16384 = 32768 B", E2.repeat(16384));
        tryVal("3-byte (PUA) 10922 + 1 ascii = 32767 B", E3.repeat(10922) + "a");
        tryVal("3-byte (PUA) 10922 + 2 ascii = 32768 B", E3.repeat(10922) + "ab");
        tryVal("4-byte (emoji) 8191 + 3 ascii = 32767 B", E4.repeat(8191) + "aaa");
        tryVal("4-byte (emoji) 8191 + 4 ascii = 32768 B", E4.repeat(8191) + "aaaa");
        tryVal("3-byte 32767 chars (98,301 B)", E3.repeat(32767));
        tryVal("ascii 26647 (a store record)", "b".repeat(26647));
        tryVal("ascii 8000 (a frame record)", "c".repeat(8000));
        // a failed write keeps the old value?
        {
            const key = "filmcam_s14:keep";
            world.setDynamicProperty(key, "old-value");
            let threw = false;
            try { world.setDynamicProperty(key, "x".repeat(32768)); } catch { threw = true; }
            res.keepsOld = { threw, after: world.getDynamicProperty(key) };
            world.setDynamicProperty(key, undefined);
        }
        // key lengths (value "x")
        for (const len of [14, 30, 31, 32, 64, 100, 128, 200, 255, 256, 257, 512, 1000, 4096, 32767]) {
            const key = ("filmcam_s14:k|" + "q".repeat(len)).slice(0, len);
            const r = { len };
            try {
                world.setDynamicProperty(key, "x");
                r.ok = world.getDynamicProperty(key) === "x";
                r.listed = world.getDynamicPropertyIds().includes(key);
                world.setDynamicProperty(key, undefined);
            } catch (e) { r.ok = false; r.error = err(e).slice(0, 160); }
            res.keys.push(r);
        }
        // store-shaped keys
        for (const key of ["filmcam:fr|abcd1234|11", "filmcam:roll|abcd1234", "filmcam:pf|overworld|-30000000|-64|30000000", "filmcam:pf|minecraft:the_end|1|2|3", "filmcam:é|ключ|∙"]) {
            const r = { key, len: key.length };
            try { world.setDynamicProperty(key, "x"); r.ok = world.getDynamicProperty(key) === "x"; r.listed = world.getDynamicPropertyIds().includes(key); world.setDynamicProperty(key, undefined); }
            catch (e) { r.ok = false; r.error = err(e).slice(0, 160); }
            res.keys.push(r);
        }
        // what getDynamicPropertyTotalByteCount counts
        const delta = (key, v) => { world.setDynamicProperty(key, undefined); const b = bc(); world.setDynamicProperty(key, v); const d = bc() - b; world.setDynamicProperty(key, undefined); return d; };
        res.byteCount.push({ what: "key 14 chars, 1000 ascii", delta: delta("filmcam_s14:bc", "a".repeat(1000)) });
        res.byteCount.push({ what: "key 30 chars, 1000 ascii", delta: delta("filmcam_s14:bc|" + "z".repeat(15), "a".repeat(1000)) });
        res.byteCount.push({ what: "key 14 chars, 1000 PUA (3000 B UTF-8)", delta: delta("filmcam_s14:bc", E3.repeat(1000)) });
        res.byteCount.push({ what: "key 14 chars, 1000 é (2000 B UTF-8)", delta: delta("filmcam_s14:bc", E2.repeat(1000)) });
        res.byteCount.push({ what: "key 14 chars, empty string", delta: delta("filmcam_s14:bc", "") });
        res.byteCount.push({ what: "key 14 chars, number 1.5", delta: delta("filmcam_s14:bc", 1.5) });
        res.byteCount.push({ what: "key 14 chars, boolean", delta: delta("filmcam_s14:bc", true) });
        res.totalAfter = bc();
        return res;
    },

    /** captures of the S6 stage (phase 1: `n` new captures; phase 2: the phase-1 frames read back and mirrored) → records */
    async s14_prep(o) {
        const phase = o.phase ?? 1;
        const d = dim();
        const t0 = Date.now();
        let caps = [];
        const st = { phase };
        if (phase === 1) {
            if (o.stage !== false) { st.stage = OPS.s6_stage({}); spawnSim("S14A", 2, 10, { yaw: -90 }); await sleep(40); }
            const list = poses(o.n ?? 192, 1414);
            const work = [], ticks = [], casts = [];
            for (let k = 0; k < list.length; k++) {
                const c = await capture(d, k, list[k]);
                caps.push({ words: c.words, header: c.header });
                work.push(c.workMs); ticks.push(c.ticks); casts.push(c.stats.casts);
                if (k === 0) st.firstStats = c.stats;
            }
            st.capture = { n: caps.length, workMs: mmm(work), ticks: mmm(ticks), casts: mmm(casts) };
            const uniq = new Set(caps.map((c) => C.hashWords(c.words)));
            st.capture.distinctFrames = uniq.size;
        } else {
            // phase 2: read the phase-1 store frames back, mirror them, new rolls / positions
            const keys = world.getDynamicPropertyIds().filter((k) => k.startsWith("filmcam:fr|") && !k.startsWith("filmcam:fr|cy")).sort();
            const t = Date.now();
            for (const k of keys.slice(0, o.n ?? 192)) {
                const dec = C.decodeStoreFrame(world.getDynamicProperty(k));
                if (dec.ok !== true) { st.decodeError = (st.decodeError ?? 0) + 1; continue; }
                const header = { ...dec.header, biome: String(dec.header.biome).replace(/~+$/, ""), yaw: r2(-dec.header.yaw), at: dec.header.at + 100000, tick: dec.header.tick + 100000 };
                caps.push({ words: C.mirror(dec.words), header });
                if (caps.length % 16 === 0) await sleep(1);
            }
            st.readBackMs = Date.now() - t;
            st.readBack = caps.length;
        }
        const b = await buildRecords(caps, phase, 1400 + phase, 200 + phase, phase === 1 ? 0 : 1);
        PREP.phase = phase; PREP.fr = b.fr; PREP.roll = b.roll; PREP.pf = b.pf;
        PREP.caps = caps; // kept for s14_codec stats only
        const sizes = (l) => mmm(l.filter((x) => typeof x[1] === "string").map((x) => C.utf8Bytes(x[1])));
        st.records = { fr: b.fr.length, roll: b.roll.length, pf: b.pf.length, pfErrors: b.pf.filter((x) => x[1] === null).map((x) => x[2]).slice(0, 3) };
        st.bytes = { fr: sizes(b.fr), roll: sizes(b.roll), pf: sizes(b.pf), keyLen: { fr: mmm(b.fr.map((x) => x[0].length)), roll: mmm(b.roll.map((x) => x[0].length)), pf: mmm(b.pf.map((x) => x[0].length)) } };
        st.total = b.fr.concat(b.roll, b.pf).reduce((a, [k, v]) => a + (typeof v === "string" ? C.utf8Bytes(v) + k.length : 0), 0);
        st.w1Chars = 25603;
        st.r1Chars = mmm(b.r1);
        st.r1Ratio = { med: r3(med(b.r1) / 25603), min: r3(Math.min(...b.r1) / 25603), max: r3(Math.max(...b.r1) / 25603), totalW1: b.r1.length * 25603, totalR1: b.r1.reduce((x, y) => x + y, 0) };
        st.picChars = mmm(b.pic);
        st.encodeMs = mmm(b.encMs);
        st.wallMs = Date.now() - t0;
        return st;
    },

    /** write the prepared records, 8 per tick; per write Date.now, per group of 8 the byte count after */
    async s14_fill(o) {
        const G = o.group ?? 8;
        const list = [];
        const fr = PREP.fr, pf = PREP.pf.filter((x) => typeof x[1] === "string");
        let ip = 0;
        for (let j = 0; j < fr.length; j++) {
            list.push(["fr", ...fr[j]]);
            if (j % 12 === 11) list.push(["roll", ...PREP.roll[Math.floor(j / 12)]]);
            while (ip < pf.length && ip * fr.length <= j * pf.length) list.push(["pf", ...pf[ip++]]);
        }
        while (ip < pf.length) list.push(["pf", ...pf[ip++]]);
        if (!list.length) throw new Error("nothing prepared: run s14_prep first");
        const m0 = mark(`fill${PREP.phase}-start`);
        const kinds = {};
        const groups = [];
        const before = bc();
        const ids0 = world.getDynamicPropertyIds().length;
        let maxWrite = 0;
        for (let g = 0; g * G < list.length; g++) {
            const part = list.slice(g * G, (g + 1) * G);
            const gs = Date.now();
            let gmax = 0;
            for (const [kind, key, val] of part) {
                const t = Date.now();
                world.setDynamicProperty(key, val);
                const ms = Date.now() - t;
                const kk = (kinds[kind] ??= { n: 0, sumMs: 0, maxMs: 0, bytes: 0 });
                kk.n++; kk.sumMs += ms; kk.maxMs = Math.max(kk.maxMs, ms); kk.bytes += C.utf8Bytes(val);
                gmax = Math.max(gmax, ms);
            }
            const gms = Date.now() - gs;
            const tb = Date.now(); const after = bc(); const bcMs = Date.now() - tb;
            groups.push([g, part.length, gms, gmax, after, bcMs]);
            maxWrite = Math.max(maxWrite, gmax);
            await sleep(1);
        }
        const m1 = mark(`fill${PREP.phase}-end`);
        for (const k of Object.values(kinds)) k.avgMs = r3(k.sumMs / k.n);
        const man = manifestOf(list.map((x) => [x[1], x[2]]));
        const saved = saveManifest(String(PREP.phase), man);
        return {
            phase: PREP.phase, writes: list.length, kinds, maxWriteMs: maxWrite, bytesBefore: before, bytesAfter: bc(), idsBefore: ids0, idsAfter: world.getDynamicPropertyIds().length,
            wallMs: m1.t - m0.t, ticks: m1.tick - m0.tick, manifest: saved, ticksDuring: tickStats(m0.t, m1.t + 60, 6),
            groupCols: "g,n,ms,maxWriteMs,bytesAfter,bcMs", groups,
        };
    },

    /** micro-benchmarks at the current store size (scratch keys, removed afterwards) */
    async s14_bench(o) {
        const anyFr = world.getDynamicPropertyIds().find((k) => k.startsWith("filmcam:fr|"));
        const V26a = anyFr ? String(world.getDynamicProperty(anyFr)) : "a".repeat(26647);
        const V26b = V26a.slice(1) + V26a[0];
        const V8a = "p".repeat(8000), V8b = "q".repeat(8000), V150a = "r".repeat(150), V150b = "s".repeat(150);
        const res = { label: o.label, totalBytes: bc(), ids: world.getDynamicPropertyIds().length };
        // µs per call over R rounds of n calls (Date.now has 1 ms resolution: R·n calls per figure)
        const R = o.rounds ?? 10;
        const loop = (n, f) => { const t = Date.now(); for (let i = 0; i < n; i++) f(i); return Date.now() - t; };
        const K = (i) => `filmcam_s14:b|${i}`;
        const N = o.n ?? 50;
        for (const [label, A, B, n] of [["26647 B", V26a, V26b, N], ["8000 B", V8a, V8b, N], ["150 B", V150a, V150b, N * 4]]) {
            const ms = { new: 0, overwrite: 0, sameValue: 0, read: 0, delete: 0 };
            let len = 0;
            for (let k = 0; k < R; k++) {
                ms.new += loop(n, (i) => world.setDynamicProperty(K(i), A));
                ms.overwrite += loop(n, (i) => world.setDynamicProperty(K(i), B));
                ms.sameValue += loop(n, (i) => world.setDynamicProperty(K(i), B));
                ms.read += loop(n, (i) => { len += String(world.getDynamicProperty(K(i))).length; });
                ms.delete += loop(n, (i) => world.setDynamicProperty(K(i), undefined));
                await sleep(1);
            }
            const r = { calls: R * n, readOk: len === B.length * n * R };
            for (const [k, v] of Object.entries(ms)) r[k + "Us"] = r3((v * 1000) / (R * n));
            res[label] = r;
        }
        const loopUs = (n, f) => r3((loop(n, f) * 1000) / n);
        res.idsUs = loopUs(200, () => world.getDynamicPropertyIds());
        res.bcUs = loopUs(200, () => bc());
        res.totalAfter = bc();
        return res;
    },

    s14_ticks(o) {
        let from = o.since ?? 0;
        if (o.mark) { const m = [...OBS.marks].reverse().find((x) => x.label === o.mark); if (!m) throw new Error("no mark " + o.mark); from = m.t; }
        if (o.lastSec) from = Date.now() - o.lastSec * 1000;
        const to = Date.now();
        return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), stats: tickStats(from, to, o.top ?? 12), marks: OBS.marks.filter((m) => m.t >= from).map((m) => [m.label, m.iso.slice(11, 23), m.tick]) };
    },

    /** read every manifest-listed key back: byte-exact (UTF-8 length + 64-bit hash), read cost, extra/missing keys */
    async s14_verify(o) {
        const t0 = Date.now();
        const { all, names } = loadManifests();
        const keys = Object.keys(all);
        let ok = 0, readMs = 0, hashMs = 0, maxRead = 0, bytes = 0;
        const bad = [], missing = [];
        for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            const t = Date.now();
            const v = world.getDynamicProperty(k);
            const rm = Date.now() - t;
            readMs += rm; maxRead = Math.max(maxRead, rm);
            if (typeof v !== "string") { missing.push(k); continue; }
            const th = Date.now();
            const len = C.utf8Bytes(v), h = C.hash64(v);
            hashMs += Date.now() - th;
            bytes += len;
            if (len === all[k][0] && h === all[k][1]) ok++; else bad.push([k, len, all[k][0], h, all[k][1]]);
            if (i % 16 === 15) await sleep(1);
        }
        const ids = world.getDynamicPropertyIds();
        const extra = ids.filter((k) => !(k in all) && !k.startsWith(MAN_PREFIX));
        return {
            manifests: names, checked: keys.length, ok, mismatched: bad.length, firstMismatches: bad.slice(0, 5), missing: missing.length, firstMissing: missing.slice(0, 5),
            bytesRead: bytes, readMsTotal: readMs, readMsAvg: r3(readMs / Math.max(1, keys.length)), readMsMax: maxRead, hashMsTotal: hashMs,
            manifestHash: manifestHash(all), ids: ids.length, extraByPrefix: prefixCounts(extra), totalBytes: bc(), wallMs: Date.now() - t0, boot: BOOT,
        };
    },

    /** set/delete cycles at 1 Hz on top of the store: per cycle a frame commit (26.6 KB + roll record) and a hang or a
     *  take (8 KB set / delete); every 12 cycles a develop deletes the previous roll (12 frames + its record) at once */
    s14_cycles(o, id) {
        const n = o.n ?? 600, every = o.every ?? 20;
        const frs = world.getDynamicPropertyIds().filter((k) => k.startsWith("filmcam:fr|") && !k.startsWith("filmcam:fr|cy")).slice(0, 24).map((k) => String(world.getDynamicProperty(k)));
        const pfs = world.getDynamicPropertyIds().filter((k) => k.startsWith("filmcam:pf|")).slice(0, 8).map((k) => String(world.getDynamicProperty(k)));
        if (frs.length < 12 || pfs.length < 2) throw new Error("fill first");
        const ops = { frSet: [], rollSet: [], pfSet: [], pfDel: [], develop: [] };
        const bytesSeen = [];
        const live = new Map(); // roll → frame keys
        const m0 = mark("cycles-start", { n });
        let c = 0;
        const rid = (q) => "cy" + q.toString(36).padStart(6, "0");
        const t = (f) => { const s = Date.now(); f(); return Date.now() - s; };
        const pfK = (cc) => pfKey({ dim: "overworld", x: 300 + (cc % 32), y: -59, z: 300 });
        const h = system.runInterval(() => {
            try {
                const q = Math.floor(c / 12), i = c % 12, roll = rid(q);
                const key = frKey(roll, i);
                ops.frSet.push(t(() => world.setDynamicProperty(key, frs[c % frs.length])));
                if (!live.has(roll)) live.set(roll, []);
                live.get(roll).push(key);
                ops.rollSet.push(t(() => world.setDynamicProperty(rollKey(roll), C.rollRecord("S14Photographer", "-4294967295", system.currentTick))));
                if (i === 11 && q >= 1) { // develop the previous roll
                    const prev = rid(q - 1), list = live.get(prev) ?? [];
                    ops.develop.push(t(() => { for (const k of list) world.setDynamicProperty(k, undefined); world.setDynamicProperty(rollKey(prev), undefined); }));
                    live.delete(prev);
                }
                if (c % 2 === 0) ops.pfSet.push(t(() => world.setDynamicProperty(pfK(c), pfs[c % pfs.length])));
                else ops.pfDel.push(t(() => world.setDynamicProperty(pfK(c - 1), undefined)));
                if (c % 10 === 0) bytesSeen.push(bc());
            } catch (e) { ops.error = err(e); }
            c++;
            if (c >= n || ops.error) {
                system.clearRun(h);
                const m1 = mark("cycles-end");
                const sum = (a) => ({ n: a.length, sumMs: a.reduce((x, y) => x + y, 0), avgMs: r3(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)), maxMs: a.length ? Math.max(...a) : 0 });
                // leftovers: the live cycle frames/rolls (+ a hung pf if n is odd) → their own manifest for the next verify
                const left = [];
                for (const [roll, list] of live) { for (const k of list) left.push([k, world.getDynamicProperty(k)]); left.push([rollKey(roll), world.getDynamicProperty(rollKey(roll))]); }
                for (const k of world.getDynamicPropertyIds().filter((x) => x.startsWith("filmcam:pf|overworld|") && x.endsWith("|-59|300"))) left.push([k, world.getDynamicProperty(k)]);
                const saved = saveManifest("cyc", manifestOf(left));
                const res = {
                    cycles: c, everyTicks: every, error: ops.error, frSet: sum(ops.frSet), rollSet: sum(ops.rollSet), pfSet: sum(ops.pfSet), pfDel: sum(ops.pfDel), develop12: sum(ops.develop),
                    bytes: mmm(bytesSeen), bytesFirst: bytesSeen[0], bytesLast: bc(), leftovers: left.length, manifest: saved,
                    wallMs: m1.t - m0.t, ticks: m1.tick - m0.tick, ticksDuring: tickStats(m0.t, m1.t, 12),
                };
                console.warn(`FILMCAM_S1 ${JSON.stringify({ id, op: "s14_cycles_done", result: res })}`);
            }
        }, every);
        return { started: true, n, everyTicks: every, poolFr: frs.length, poolPf: pfs.length, bytes: bc() };
    },
});
