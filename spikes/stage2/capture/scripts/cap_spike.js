// Stage-2 capture spike (v0.2 wishes 1 and 3: picture quality and capture speed) — throwaway, loaded only by
// spikes/stage2/capture/build.sh into a spike build of the pack (this file is the script entry; main.js is NOT
// loaded: nothing of the add-on runs besides the real core modules imported here).
//
// Ops: console `scriptevent filmcam_cap:op {"id":N,"op":"…",…}` → `FILMCAM_CAP {"id":N,"op":…,"result"|"error":…}`;
// big data as `FILMCAM_CAP_PART {"id":N,"key":…,"i":k,"n":n,"s":"…"}` lines (spikes/stage2/capture/op.sh collects them).
//   ping | setup (ticking areas, gamerules) | build {part?} (the scenes, sliced) | mobs | info {scene}
//   cap {scene, w, h, budget, impl?, dump?, reuse?} one capture over the REAL engine adapter, sliced like the queue
//   battery {scenes?, sizes?, budgets?, impl?, dump?} the timing matrix (one result line per run)
//   prof {scene, w, h} where the time goes (recorded tape → replays: rays only, light only, JS only, JS without boxes)
//   bench micro-benchmarks of the engine calls the capture makes
//   devbench {scene, w, h} in-engine develop + encode costs (shipped P1 tier, 12-bit T1/LZ, R1)
import { world, system, BlockPermutation, BlockTypes, HudVisibility } from "@minecraft/server";
import * as CORE from "./core/capture_plan.js";
import * as OPT from "./core/capture_plan_opt.js";
import { runSlice } from "./core/queue.js";
import { dimensionAdapter, cameraEntities, entitySnap } from "./engine/capture_world.js";
import { reach, chunkCache, CHUNK_SIZE } from "./core/reach.js";
import { rayCamera, rayDir, basisFromRotation } from "./core/raymath.js";
import { packPixel, KIND_BLOCK } from "./core/pixel.js";
import { base64urlEncode, encodeP1Tokens } from "./core/codec.js";
import { develop } from "./core/develop.js";
import { encodeR1, developRgb, quantizeRgb, encodeT1, encodePAL, lzss, bytes12, bytes12Up, wordPlanes } from "./cap_codecs.js";
import { G, REGIONS, H, inPond, onPath, hash2, TREES, treeBlocks, plantFree, FLOWERS, houseBlocks, POSES, originOf, MOBS } from "./cap_scenes.js";

const TAG = "FILMCAM_CAP";
const say = (o) => console.warn(`${TAG} ${JSON.stringify(o)}`);
const err = (e) => String(e && e.message ? e.message : e).slice(0, 300);
const dim = () => world.getDimension("overworld");
const sleep = (t) => new Promise((r) => system.runTimeout(r, Math.max(1, t)));
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

/** The entity types a photo never shows (copy of engine/ctx.js NOT_VISIBLE_TYPES). */
const NOT_VISIBLE = Object.freeze([
    "minecraft:item", "minecraft:xp_orb", "minecraft:arrow", "minecraft:snowball", "minecraft:egg", "minecraft:ender_pearl",
    "minecraft:splash_potion", "minecraft:lingering_potion", "minecraft:xp_bottle", "minecraft:thrown_trident",
    "minecraft:fireball", "minecraft:small_fireball", "minecraft:dragon_fireball", "minecraft:wither_skull",
    "minecraft:wither_skull_dangerous", "minecraft:shulker_bullet", "minecraft:fishing_hook", "minecraft:llama_spit",
    "minecraft:wind_charge_projectile", "minecraft:breeze_wind_charge_projectile", "minecraft:ice_ball",
    "minecraft:fireworks_rocket", "minecraft:area_effect_cloud", "minecraft:lightning_bolt",
]);
/** The CaptureEnv slice dimensionAdapter needs (engine/capture_env.js MC_ENV.blockTypeExists). */
const ENV = Object.freeze({
    blockTypeExists: (id) => { try { return BlockTypes.get(id) !== undefined; } catch { return false; } },
    hiddenEntityTypes: NOT_VISIBLE,
});

function parts(id, key, text, size = 6000) {
    const n = Math.ceil(text.length / size);
    for (let i = 0; i < n; i++) console.warn(`${TAG}_PART ${JSON.stringify({ id, key, i, n, s: text.slice(i * size, (i + 1) * size) })}`);
}

// ── a tick monitor: Date.now() of every tick (ring buffer), for TPS and tick intervals during a job ─────────────
const MON = { n: 4096, t: new Float64Array(4096), k: new Int32Array(4096), i: 0 };
system.runInterval(() => {
    const j = MON.i++ & (MON.n - 1);
    MON.t[j] = Date.now();
    MON.k[j] = system.currentTick;
}, 1);
/** tick-start times recorded for ticks in [k0, k1] */
function tickTimes(k0, k1) {
    const out = [];
    for (let j = 0; j < MON.n; j++) if (MON.k[j] >= k0 && MON.k[j] <= k1 && MON.t[j] > 0) out.push([MON.k[j], MON.t[j]]);
    out.sort((a, b) => a[0] - b[0]);
    return out;
}
function intervalStats(k0, k1) {
    const tt = tickTimes(k0, k1);
    const iv = [];
    for (let q = 1; q < tt.length; q++) if (tt[q][0] === tt[q - 1][0] + 1) iv.push(tt[q][1] - tt[q - 1][1]);
    if (!iv.length) return { n: 0 };
    iv.sort((a, b) => a - b);
    const mean = iv.reduce((s, v) => s + v, 0) / iv.length;
    return { n: iv.length, mean: r2(mean), p50: iv[iv.length >> 1], p95: iv[Math.floor(iv.length * 0.95)], max: iv[iv.length - 1], tps: r2(Math.min(20, 1000 / mean)) };
}

// ── setup and scene building ─────────────────────────────────────────────────────────────────────────────────────
function cmd(c) {
    try { return { c, ok: dim().runCommand(c).successCount }; } catch (e) { return { c, error: err(e) }; }
}
const PERM = new Map();
function perm(t, s) {
    const key = t + JSON.stringify(s ?? {});
    let p = PERM.get(key);
    if (!p) { p = s ? BlockPermutation.resolve(t, s) : BlockPermutation.resolve(t); PERM.set(key, p); }
    return p;
}
function setB(d, x, y, z, t, s) {
    try { d.setBlockPermutation({ x, y, z }, perm(t, s)); return true; } catch (e) { BUILD.errors.push(`${t}@${x},${y},${z}: ${err(e).slice(0, 80)}`); return false; }
}
const BUILD = { errors: [] };

/** A generator of block placements for the whole map (terrain → pond → path → trees → plants → house). */
function* placements() {
    for (const R of REGIONS) {
        for (let x = R.x0; x <= R.x1; x++) {
            for (let z = R.z0; z <= R.z1; z++) {
                if (inPond(x, z)) {
                    yield [x, G, z, "minecraft:water"]; yield [x, G - 1, z, "minecraft:water"]; yield [x, G - 2, z, "minecraft:sand"];
                    continue;
                }
                const top = H(x, z);
                for (let y = G + 1; y < top; y++) yield [x, y, z, "minecraft:dirt"];
                if (top > G) yield [x, top, z, "minecraft:grass_block"];
                if (onPath(x, z)) yield [x, top, z, "minecraft:grass_path"];
            }
        }
    }
    const trunks = new Set(TREES.map(([x, z]) => x + "," + z));
    for (const [x, z, h, kind] of TREES) {
        for (const [bx, by, bz, part] of treeBlocks(x, z, h)) {
            if (part === "log") yield [bx, by, bz, `minecraft:${kind}_log`];
            else yield [bx, by, bz, `minecraft:${kind}_leaves`, { persistent_bit: true }];
        }
    }
    for (const R of REGIONS) {
        for (let x = R.x0; x <= R.x1; x++) {
            for (let z = R.z0; z <= R.z1; z++) {
                if (inPond(x, z) || onPath(x, z) || trunks.has(x + "," + z) || plantFree(x, z)) continue;
                const v = hash2(x, z, 7);
                const top = H(x, z);
                if (v < 0.2) yield [x, top + 1, z, "minecraft:short_grass", null, true];
                else if (v < 0.235) yield [x, top + 1, z, FLOWERS[Math.floor(hash2(x, z, 11) * FLOWERS.length)], null, true];
            }
        }
    }
    for (const b of houseBlocks()) yield b;
}

/** Runs a generator of placements under a per-tick budget; plants only go on air (never over leaves). */
function runPlacements(gen, budgetMs = 40) {
    return new Promise((resolve) => {
        const d = dim();
        let n = 0, ticks = 0;
        const t0 = Date.now();
        const id = system.runInterval(() => {
            ticks++;
            const s = Date.now();
            for (;;) {
                const it = gen.next();
                if (it.done) { system.clearRun(id); resolve({ blocks: n, ticks, ms: Date.now() - t0, errors: BUILD.errors.length, firstErrors: BUILD.errors.slice(0, 8) }); return; }
                const [x, y, z, t, s2, onlyAir] = it.value;
                if (onlyAir) { try { if (!d.getBlock({ x, y, z })?.isAir) continue; } catch { continue; } }
                setB(d, x, y, z, t, s2 ?? undefined);
                n++;
                if ((n & 63) === 0 && Date.now() - s >= budgetMs) break;
            }
        }, 1);
    });
}

/** The body yaw of each scene mob (the cow and the pig turned three-quarters toward the house camera). */
const o2yaw = (t) => (t === "minecraft:cow" ? 150 : t === "minecraft:pig" ? -140 : 0);
function summonMobs() {
    const d = dim();
    const out = [];
    for (const t of ["minecraft:cow", "minecraft:pig", "minecraft:sheep", "minecraft:chicken"]) {
        for (const e of d.getEntities({ type: t })) { try { e.remove(); } catch { /* gone */ } }
    }
    for (const [t, x, z] of MOBS) {
        const y = H(Math.floor(x), Math.floor(z)) + 1;
        let e;
        try { e = d.spawnEntity(`${t}<minecraft:spawn_adult>`, { x, y, z }); } catch { e = d.spawnEntity(t, { x, y, z }); }
        try { e.addEffect("slowness", 20000000, { amplifier: 255, showParticles: false }); } catch (x2) { out.push(err(x2)); }
        try { e.setRotation({ x: 0, y: o2yaw(t) }); } catch { /* optional */ }
        out.push({ t, at: { x: r2(e.location.x), y: r2(e.location.y), z: r2(e.location.z) } });
    }
    return out;
}

// ── capture ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** Per scene: the entity snapshot (taken once, reused by every size and budget: the same shutter). */
const SNAP = new Map();
function snapshotEntities(scene) {
    const p = POSES[scene];
    const o = originOf(p);
    const ents = [];
    for (const e of cameraEntities(dim(), o, 96, 64, null, NOT_VISIBLE)) {
        const s = entitySnap(e);
        if (!s) continue;
        try { s.yaw = e.getRotation().y; } catch { /* the trial models need it; the core ignores it */ }
        ents.push(s);
    }
    SNAP.set(scene, ents);
    return ents;
}

function captureParams(scene, w, h) {
    const p = POSES[scene];
    const origin = originOf(p);
    const d = dim();
    let heightRange;
    try { const r = d.heightRange; heightRange = { min: r.min, max: r.max }; } catch { /* none */ }
    const entities = SNAP.get(scene) ?? snapshotEntities(scene);
    return { origin, yaw: p.yaw, pitch: p.pitch, w, h, vfov: 60, maxReach: 96, uw: false, entities, heightRange };
}

function headerFor(scene, w, h, res) {
    const p = POSES[scene];
    const o = originOf(p);
    return {
        v: 1, w, h, pal: 1, mode: "plain", zoom: 1, vfov: 60, tele: 0, dim: "minecraft:overworld", biome: "minecraft:plains",
        tod: world.getTimeOfDay(), day: world.getDay(), moon: Number(world.getMoonPhase()), wx: "clear", uw: 0,
        eye: [r2(o.x), r2(o.y), r2(o.z)], yaw: p.yaw, pitch: p.pitch, by: "spike", byId: "0", at: world.getAbsoluteTime(),
        tick: system.currentTick, top: res?.top ?? [], mobs: res?.mobs ?? [], who: res?.who ?? [], av: "spike",
    };
}

/** One capture job sliced exactly like the queue engine (core/queue.js runSlice: clock every 16 rays, ≥ 32 rays). */
function runJob(params, adapter, budgetMs, P) {
    return new Promise((resolve, reject) => {
        const c0 = Date.now();
        const job = P.createCapture(params, adapter);
        const createMs = Date.now() - c0;
        let slices = 0, ms = 0, maxMs = 0, rays = 0;
        const k0 = system.currentTick + 1, w0 = Date.now();
        const id = system.runInterval(() => {
            let s;
            try {
                s = runSlice({ budgetMs, clock: Date.now, step: () => P.stepCapture(job), done: () => P.captureDone(job) });
            } catch (e) { system.clearRun(id); reject(e); return; }
            slices++; ms += s.ms; maxMs = Math.max(maxMs, s.ms); rays += s.rays;
            if (s.error) { system.clearRun(id); reject(s.error); return; }
            if (s.done) {
                system.clearRun(id);
                const k1 = system.currentTick, w1 = Date.now();
                const r0 = Date.now();
                const res = P.captureResult(job);
                const resultMs = Date.now() - r0;
                resolve({ job, res, createMs, resultMs, slices, ms, maxMs, rays, k0, k1, wallMs: w1 - w0 });
            }
        }, 1);
    });
}

const BUDGETS = { 5: 5, 10: 10, 20: 20, inf: 1e9 };

async function capture(o, id) {
    const scene = o.scene, w = o.w, h = o.h;
    const budgetMs = BUDGETS[o.budget ?? 5] ?? Number(o.budget);
    const P = o.impl === "opt" || o.impl === "q" || o.impl === "adapt" ? OPT : CORE;
    const params = captureParams(scene, w, h);
    if (o.impl === "q") { params.plantPass = true; params.mobModels = true; } // quality trials (not bit-identical)
    if (o.impl === "adapt") params.adaptive = true; // speed trial: half-resolution grid + copy (not bit-identical)
    const adapter = dimensionAdapter(dim(), ENV);
    await sleep(2);
    const r = await runJob(params, adapter, budgetMs, P);
    await sleep(3); // let the monitor record the last tick
    const iv = intervalStats(r.k0, r.k1 + 1);
    const st = r.res.stats;
    const out = {
        scene, w, h, budget: o.budget ?? 5, impl: o.impl ?? "core", pixels: w * h,
        scriptMs: r.ms + r.createMs + r.resultMs, sliceMs: r.ms, createMs: r.createMs, resultMs: r.resultMs, maxSliceMs: r.maxMs,
        slices: r.slices, ticks: r.k1 - r.k0 + 1, wallMs: r.wallMs, rays: r.rays, casts: st.casts, hops: st.hops,
        throws: st.throws, sky: st.sky, haze: st.haze, blocks: st.blocks, entities: st.entities, boxes: params.entities.length,
        lightReads: st.lightReads, lightHits: st.lightHits, reachMin: r2(st.reachMin), reachMax: r2(st.reachMax),
        unknown: st.unknown, usPerPixel: r2((1000 * (r.ms + r.createMs)) / (w * h)), usPerCast: r2((1000 * r.ms) / Math.max(1, st.casts)),
        tick: iv, top: r.res.top, mobs: r.res.mobs, copied: r.job.copied ?? 0,
    };
    if (o.dump) {
        const words = r.res.words;
        const bytes = new Uint8Array(4 * words.length);
        for (let i = 0; i < words.length; i++) { const x = words[i]; bytes[4 * i] = x >>> 24; bytes[4 * i + 1] = (x >>> 16) & 255; bytes[4 * i + 2] = (x >>> 8) & 255; bytes[4 * i + 3] = x & 255; }
        const header = headerFor(scene, w, h, r.res);
        parts(id, `frame:${scene}:${w}x${h}:${o.impl ?? "core"}`, JSON.stringify({ header, words: base64urlEncode(bytes) }));
        out.dumped = true;
    }
    LAST.set(`${scene}:${w}x${h}`, { words: r.res.words, header: headerFor(scene, w, h, r.res) });
    return out;
}
const LAST = new Map();

// ── profile: record a tape of every adapter call, then replay its parts ──────────────────────────────────────────
function recorder(real) {
    const tape = { rays: [], light: [], loaded: [], loadedBy: new Map(), tint: [], name: [] };
    const world2 = {
        getBlockFromRay(location, direction, options) {
            const rec = { l: { ...location }, d: { ...direction }, o: options.excludeTypes ? { ...options, excludeTypes: [...options.excludeTypes] } : { ...options } };
            let hit;
            try { hit = real.getBlockFromRay(location, direction, options); } catch (e) { rec.thr = 1; tape.rays.push(rec); throw e; }
            if (hit) {
                let typeId, loc;
                try { typeId = hit.block.typeId; loc = hit.block.location; } catch (e) { rec.gthr = 1; tape.rays.push(rec); throw e; }
                rec.h = { block: { typeId, location: { x: loc.x, y: loc.y, z: loc.z } }, face: hit.face, faceLocation: { ...hit.faceLocation } };
                rec.real = hit;
            }
            tape.rays.push(rec);
            return hit;
        },
        isChunkLoaded(l) { const v = real.isChunkLoaded(l); tape.loaded.push(v); tape.loadedBy.set(Math.floor(l.x / 16) + "," + Math.floor(l.z / 16), v); return v; },
        getLightLevel(l) { const v = real.getLightLevel(l); tape.light.push({ c: { ...l }, L: v }); return v; },
        getSkyLightLevel(l) { const v = real.getSkyLightLevel(l); tape.light[tape.light.length - 1].S = v; return v; },
        mapColor(hit) { const v = real.mapColor(hit); tape.tint.push(v ? { red: v.red, green: v.green, blue: v.blue } : undefined); return v; },
        blockName(hit) { const v = real.blockName(hit); tape.name.push(v); return v; },
    };
    return { tape, world: world2 };
}
/** A CaptureWorld that answers from a tape, in order (the core's call sequence is deterministic). */
function tapeWorld(tape, realLoaded) {
    let ri = 0, li = 0, ci = 0, ti = 0, ni = 0;
    const thrower = { get typeId() { throw new Error("unloaded"); }, get location() { throw new Error("unloaded"); } };
    return {
        getBlockFromRay() { const r = tape.rays[ri++]; if (r.thr) throw new Error("throw"); if (r.gthr) return { block: thrower }; return r.h; },
        isChunkLoaded(l) { ci++; const v = tape.loadedBy.get(Math.floor(l.x / 16) + "," + Math.floor(l.z / 16)); return v !== undefined ? v : realLoaded(l); },
        getLightLevel() { return tape.light[li].L; },
        getSkyLightLevel() { return tape.light[li++].S; },
        mapColor() { return tape.tint[ti++]; },
        blockName() { return tape.name[ni++]; },
        reset() { ri = li = ci = ti = ni = 0; },
    };
}

function timeIt(fn, reps = 1) {
    const t0 = Date.now();
    for (let i = 0; i < reps; i++) fn();
    return (Date.now() - t0) / reps;
}

async function profile(o) {
    const scene = o.scene, w = o.w ?? 80, h = o.h ?? 60;
    const d = dim();
    const real = dimensionAdapter(d, ENV);
    const params = captureParams(scene, w, h);
    const { tape, world: recW } = recorder(real);
    // 1. the recorded run (all in one go; its time includes the recorder)
    const t0 = Date.now();
    const job = CORE.createCapture(params, recW);
    CORE.stepCapture(job, Infinity);
    const recMs = Date.now() - t0;
    const base = CORE.captureResult(job).words;
    await sleep(2);
    // 2. the plain run (real adapter, one go) — the reference total
    const full = [];
    for (let k = 0; k < (o.reps ?? 2); k++) {
        full.push(timeIt(() => { const j = CORE.createCapture(params, real); CORE.stepCapture(j, Infinity); }));
        await sleep(2);
    }
    // 3. rays only (same args), with the two getters the core reads; then without the getters
    const raysGet = timeIt(() => {
        for (const r of tape.rays) {
            try { const hit = d.getBlockFromRay(r.l, r.d, r.o); if (hit) { void hit.block.location; void hit.block.typeId; } } catch { /* as recorded */ }
        }
    });
    await sleep(2);
    const raysOnly = timeIt(() => { for (const r of tape.rays) { try { d.getBlockFromRay(r.l, r.d, r.o); } catch { /* */ } } });
    await sleep(2);
    // rays without excludeTypes (to price the re-casts' option)
    const excl = tape.rays.filter((r) => r.o.excludeTypes);
    const exclMs = timeIt(() => { for (const r of excl) { try { d.getBlockFromRay(r.l, r.d, r.o); } catch { /* */ } } });
    const exclPlainMs = timeIt(() => { for (const r of excl) { const { excludeTypes, ...rest } = r.o; try { d.getBlockFromRay(r.l, r.d, rest); } catch { /* */ } } });
    // 4. light only
    const lightMs = timeIt(() => { for (const q of tape.light) { d.getLightLevel(q.c); d.getSkyLightLevel(q.c); } });
    // 5. map colour + name reads on the recorded hits (the same Block objects)
    const hits = tape.rays.filter((r) => r.real);
    let tintN = 0, nameN = 0;
    const tintMs = timeIt(() => { for (const r of hits) { if (r.h.block.typeId.includes("grass") || r.h.block.typeId.includes("leaves")) { tintN++; try { void r.real.block.getComponent("minecraft:map_color")?.tintedColor; } catch { /* */ } } } });
    const nameMs = timeIt(() => { for (let q = 0; q < Math.min(hits.length, 2000); q++) { nameN++; try { void hits[q].real.block.localizationKey; } catch { /* */ } } });
    // 6. JS only: the core over the tape (with and without the entity boxes)
    const tw = tapeWorld(tape, (l) => d.isChunkLoaded(l));
    const js = [], jsNoBox = [], optJs = [];
    let same = true, optSame = true;
    for (let k = 0; k < (o.reps ?? 3); k++) {
        tw.reset();
        js.push(timeIt(() => { const j = CORE.createCapture(params, tw); CORE.stepCapture(j, Infinity); if (k === 0) { const wd = CORE.captureResult(j).words; for (let i = 0; i < wd.length; i++) if (wd[i] !== base[i]) { same = false; break; } } }));
        tw.reset();
        const p0 = { ...params, entities: [] };
        jsNoBox.push(timeIt(() => { const j = CORE.createCapture(p0, tw); CORE.stepCapture(j, Infinity); }));
        tw.reset();
        optJs.push(timeIt(() => { const j = OPT.createCapture(params, tw); OPT.stepCapture(j, Infinity); if (k === 0) { const wd = OPT.captureResult(j).words; for (let i = 0; i < wd.length; i++) if (wd[i] !== base[i]) { optSame = false; break; } } }));
        await sleep(1);
    }
    // 7. pieces of the JS: rayDir + reach per pixel, packPixel, box tests
    const cam = rayCamera(basisFromRotation(params.yaw, params.pitch), w, h, 60);
    const isLoaded = chunkCache((cx, cz) => { try { return d.isChunkLoaded({ x: cx * CHUNK_SIZE + 8, y: Math.floor(params.origin.y), z: cz * CHUNK_SIZE + 8 }); } catch { return false; } });
    const rayDirMs = timeIt(() => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) rayDir(cam, i, j); });
    const reachMs = timeIt(() => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) reach(params.origin, rayDir(cam, i, j), isLoaded, 96); }) - rayDirMs;
    const packMs = timeIt(() => { for (let k = 0; k < w * h; k++) packPixel({ kind: KIND_BLOCK, albedo: k & 255, L: 15, S: 15, heat: 2, face: 0, depth: 10, flags: 0 }); });
    const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
    return {
        scene, w, h, boxes: params.entities.length,
        counts: { casts: tape.rays.length, castsExcl: excl.length, hits: hits.length, throws: tape.rays.filter((r) => r.thr || r.gthr).length, light: tape.light.length, loaded: tape.loaded.length, tint: tape.tint.length, names: tape.name.length },
        ms: {
            recorded: recMs, full: full.map(r2), raysWithGetters: r2(raysGet), raysOnly: r2(raysOnly), exclCasts: r2(exclMs), exclCastsWithout: r2(exclPlainMs),
            light: r2(lightMs), tint: r2(tintMs), tintN, names: r2(nameMs), nameN, js: js.map(r2), jsNoBoxes: jsNoBox.map(r2), optJs: optJs.map(r2),
            rayDir: r2(rayDirMs), reach: r2(reachMs), packPixel: r2(packMs),
        },
        perPixelUs: {
            full: r2((1000 * med(full)) / (w * h)), rays: r2((1000 * raysGet) / (w * h)), light: r2((1000 * lightMs) / (w * h)),
            js: r2((1000 * med(js)) / (w * h)), boxes: r2((1000 * (med(js) - med(jsNoBox))) / (w * h)), optJs: r2((1000 * med(optJs)) / (w * h)),
        },
        usPerCast: r2((1000 * raysOnly) / tape.rays.length), usGetters: r2((1000 * (raysGet - raysOnly)) / Math.max(1, hits.length)),
        tapeReplayExact: same, optExact: optSame,
    };
}

// ── micro-benchmarks of the calls a capture makes ────────────────────────────────────────────────────────────────
async function bench(o) {
    const d = dim();
    const p = POSES[o.scene ?? "plains"];
    const origin = originOf(p);
    const N = o.n ?? 4000;
    const out = {};
    const dir = { x: 0.1, y: -0.2, z: 0.97 };
    const opts = { maxDistance: 60, includeLiquidBlocks: true, includePassableBlocks: true };
    out.rayHitNear = timeIt(() => { for (let i = 0; i < N; i++) d.getBlockFromRay(origin, dir, opts); }) * 1000 / N;
    const up = { x: 0, y: 0.6, z: 0.8 };
    out.rayMissSky = timeIt(() => { for (let i = 0; i < N; i++) d.getBlockFromRay(origin, up, { maxDistance: 96, includeLiquidBlocks: true, includePassableBlocks: true }); }) * 1000 / N;
    const far = { x: 0, y: -0.02, z: 1 };
    out.rayFar = timeIt(() => { for (let i = 0; i < N; i++) d.getBlockFromRay(origin, far, { maxDistance: 96, includeLiquidBlocks: true, includePassableBlocks: true }); }) * 1000 / N;
    out.rayFarExcl = timeIt(() => { for (let i = 0; i < N; i++) d.getBlockFromRay(origin, far, { maxDistance: 96, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: ["minecraft:glass", "minecraft:glass_pane"] }); }) * 1000 / N;
    const hit = d.getBlockFromRay(origin, dir, opts);
    if (hit) {
        out.getBlockObj = timeIt(() => { for (let i = 0; i < N; i++) void hit.block; }) * 1000 / N;
        const blk = hit.block;
        out.getLocationCachedBlock = timeIt(() => { for (let i = 0; i < N; i++) void blk.location; }) * 1000 / N;
        out.getLocation = timeIt(() => { for (let i = 0; i < N; i++) void hit.block.location; }) * 1000 / N;
        out.getTypeId = timeIt(() => { for (let i = 0; i < N; i++) void hit.block.typeId; }) * 1000 / N;
        out.getFace = timeIt(() => { for (let i = 0; i < N; i++) void hit.face; }) * 1000 / N;
        out.getFaceLocation = timeIt(() => { for (let i = 0; i < N; i++) void hit.faceLocation; }) * 1000 / N;
        out.mapColor = timeIt(() => { for (let i = 0; i < N; i++) void hit.block.getComponent("minecraft:map_color")?.tintedColor; }) * 1000 / N;
        out.localizationKey = timeIt(() => { for (let i = 0; i < N; i++) void hit.block.localizationKey; }) * 1000 / N;
        out.hitType = hit.block.typeId;
    }
    const c = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) + 3 };
    out.lightPair = timeIt(() => { for (let i = 0; i < N; i++) { d.getLightLevel(c); d.getSkyLightLevel(c); } }) * 1000 / N;
    out.isChunkLoaded = timeIt(() => { for (let i = 0; i < N; i++) d.isChunkLoaded(c); }) * 1000 / N;
    out.getBlock = timeIt(() => { for (let i = 0; i < N; i++) d.getBlock(c); }) * 1000 / N;
    out.dateNow = timeIt(() => { for (let i = 0; i < N * 10; i++) Date.now(); }) * 1000 / (N * 10);
    out.emptyLoop = timeIt(() => { let s = 0; for (let i = 0; i < N * 10; i++) s += i; return s; }) * 1000 / (N * 10);
    out.objectAlloc = timeIt(() => { let s; for (let i = 0; i < N * 10; i++) s = { x: i, y: i, z: i }; return s; }) * 1000 / (N * 10);
    out.mathHypot = timeIt(() => { let s = 0; for (let i = 0; i < N * 10; i++) s += Math.hypot(i, 1, 2); return s; }) * 1000 / (N * 10);
    for (const k of Object.keys(out)) if (typeof out[k] === "number") out[k] = r3(out[k]);
    out.n = N;
    out.hasPerformance = typeof globalThis.performance;
    return out;
}

// ── in-engine develop + encode costs ─────────────────────────────────────────────────────────────────────────────
async function devbench(o) {
    const key = `${o.scene}:${o.w}x${o.h}`;
    const f = LAST.get(key);
    if (!f) return { error: `no capture ${key} in memory: run cap first` };
    const { words, header } = f;
    const w = o.w, h = o.h;
    const out = { key };
    let idx;
    out.developColor = timeIt(() => { idx = develop(words, header, "color"); });
    await sleep(1);
    let p1;
    out.encodeP1 = timeIt(() => { p1 = "P1:" + base64urlEncode(encodeP1Tokens(idx, w)); });
    out.p1Chars = p1.length;
    await sleep(1);
    let rgb, q12;
    out.developRgb = timeIt(() => { rgb = developRgb(words, header); });
    out.quantize12 = timeIt(() => { q12 = quantizeRgb(rgb, w, h, 4, 0); });
    await sleep(1);
    let t1;
    out.encodeT1 = timeIt(() => { t1 = encodeT1(q12, w, h); });
    out.t1Bytes = t1.bytes;
    let pal;
    out.encodePAL = timeIt(() => { pal = encodePAL(q12, w, h); });
    out.palBytes = pal.bytes; out.palColours = pal.distinct;
    await sleep(1);
    let lz;
    out.lzUp12 = timeIt(() => { lz = lzss(bytes12Up(q12, w)); });
    out.lzUp12Bytes = lz.bytes;
    await sleep(1);
    let r1;
    out.encodeR1 = timeIt(() => { r1 = encodeR1(words, w, h); });
    out.r1Bytes = r1.bytes;
    await sleep(1);
    let lzw;
    out.lzWords = timeIt(() => { lzw = lzss(wordPlanes(words)); });
    out.lzWordsBytes = lzw.bytes;
    let b64;
    out.base64W1 = timeIt(() => { const bytes = new Uint8Array(4 * words.length); for (let i = 0; i < words.length; i++) { const x = words[i]; bytes[4 * i] = x >>> 24; bytes[4 * i + 1] = (x >>> 16) & 255; bytes[4 * i + 2] = (x >>> 8) & 255; bytes[4 * i + 3] = x & 255; } b64 = base64urlEncode(bytes); });
    out.w1Chars = b64.length + 3;
    // a world dynamic property write + read of the W1 payload split into ≤ 32,000-char parts
    const partsN = Math.ceil(b64.length / 32000);
    out.dpWrite = timeIt(() => { for (let k = 0; k < partsN; k++) world.setDynamicProperty(`filmcam_cap:t${k}`, b64.slice(k * 32000, (k + 1) * 32000)); });
    out.dpRead = timeIt(() => { for (let k = 0; k < partsN; k++) world.getDynamicProperty(`filmcam_cap:t${k}`); });
    for (let k = 0; k < partsN; k++) world.setDynamicProperty(`filmcam_cap:t${k}`, undefined);
    out.dpParts = partsN;
    return out;
}

// ── ops ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const OPS = {
    ping: () => ({ tick: system.currentTick, players: world.getAllPlayers().map((p) => p.name), tod: world.getTimeOfDay() }),
    setup() {
        const out = [];
        out.push(cmd("gamerule dodaylightcycle false"), cmd("gamerule domobspawning false"), cmd("gamerule doweathercycle false"),
            cmd("gamerule randomtickspeed 0"), cmd("weather clear"), cmd("time set 6000"));
        for (const R of REGIONS) out.push(cmd(`tickingarea add ${R.x0} -64 ${R.z0} ${R.x1} 0 ${R.z1} ${R.name}`));
        out.push(cmd("tickingarea list"));
        return out;
    },
    async loaded() {
        const d = dim();
        const pts = [];
        for (const R of REGIONS) for (const [x, z] of [[R.x0, R.z0], [R.x1, R.z1], [(R.x0 + R.x1) >> 1, (R.z0 + R.z1) >> 1]]) pts.push({ x, z, ok: d.isChunkLoaded({ x, y: G, z }) });
        return pts;
    },
    async build(o) {
        BUILD.errors = [];
        const r = await runPlacements(placements(), o.budget ?? 40);
        return r;
    },
    mobs: () => summonMobs(),
    time(o) { return [cmd(`time set ${o.tod}`), world.getTimeOfDay()]; },
    info(o) {
        const p = POSES[o.scene];
        const origin = originOf(p);
        const ents = snapshotEntities(o.scene);
        const d = dim();
        const L = d.getLightLevel({ x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) });
        return { origin, yaw: p.yaw, pitch: p.pitch, tod: world.getTimeOfDay(), light: L, entities: ents.map((e) => ({ t: e.typeId, c: e.center, x: e.extent })) };
    },
    cap: (o, id) => capture(o, id),
    async battery(o, id) {
        const scenes = o.scenes ?? ["plains", "house", "night"];
        const sizes = o.sizes ?? [[80, 60], [120, 90], [160, 120]];
        const budgets = o.budgets ?? [5, 10, 20, "inf"];
        const rows = [];
        for (const scene of scenes) {
            const tod = POSES[scene].tod;
            if (world.getTimeOfDay() !== tod) { cmd(`time set ${tod}`); await sleep(40); }
            snapshotEntities(scene);
            for (const [w, h] of sizes) {
                for (const b of budgets) {
                    const r = await capture({ scene, w, h, budget: b, impl: o.impl, dump: o.dump && b === budgets[0] }, id);
                    rows.push(r);
                    say({ id, op: "battery-row", row: r });
                    await sleep(o.gap ?? 20);
                }
            }
        }
        return { runs: rows.length };
    },
    prof: (o) => profile(o),
    bench: (o) => bench(o),
    devbench: (o) => devbench(o),
    snap: (o) => snapshotEntities(o.scene).length,
    /** {n, off?} N extra cows in a grid in front of the house camera (frozen), or remove them (off). Then op snap. */
    herd(o) {
        const d = dim();
        for (const e of d.getEntities({ tags: ["cap_herd"] })) { try { e.remove(); } catch { /* gone */ } }
        if (o.off) return 0;
        const out = [];
        for (let k = 0; k < (o.n ?? 30); k++) {
            const x = -7.5 + (k % 6) * 3, z = 113.5 + Math.floor(k / 6) * 2.2;
            let e;
            try { e = d.spawnEntity("minecraft:cow<minecraft:spawn_adult>", { x, y: G + 1, z }); } catch { e = d.spawnEntity("minecraft:cow", { x, y: G + 1, z }); }
            e.addTag("cap_herd");
            try { e.addEffect("slowness", 20000000, { amplifier: 255, showParticles: false }); } catch { /* */ }
            out.push(e.id);
        }
        return out.length;
    },
    who: () => world.getAllPlayers().map((p) => ({ name: p.name, id: p.id, at: { x: r2(p.location.x), y: r2(p.location.y), z: r2(p.location.z) }, mode: String(p.getGameMode()) })),
    /**
     * The retail reference (spikes/render-p2 scene, a real client): the player stands at the pose, a free camera at the
     * exact capture origin and rotation (no hand), FOV 60 (= vfov of the capture at 1×), HUD hidden, the scene's clock.
     * {scene, off?: true} — off restores the camera, FOV and HUD.
     */
    ref(o) {
        const p = world.getAllPlayers()[0];
        if (!p) throw new Error("no player online");
        if (o.off) {
            p.camera.clear(); p.camera.setFov(); p.onScreenDisplay.setHudVisibility(HudVisibility.Reset);
            return "restored";
        }
        const pose = POSES[o.scene];
        const origin = originOf(pose);
        cmd(`time set ${pose.tod}`);
        p.teleport({ x: pose.at[0], y: origin.y - 1.62, z: pose.at[1] }, { rotation: { x: pose.pitch, y: pose.yaw } });
        p.onScreenDisplay.setHudVisibility(HudVisibility.Hide);
        p.camera.setCamera("minecraft:free", { location: origin, rotation: { x: pose.pitch, y: pose.yaw } });
        if (o.fov !== false) p.camera.setFov({ fov: o.fov ?? 60 });
        return { origin, yaw: pose.yaw, pitch: pose.pitch, tod: world.getTimeOfDay(), fov: o.fov ?? 60 };
    },
    /** Date.now() granularity: the step sizes seen while polling it for ~200 ms */
    clock() {
        const steps = new Map();
        let last = Date.now(), n = 0;
        const end = last + 200;
        for (;;) {
            const t = Date.now(); n++;
            if (t !== last) { steps.set(t - last, (steps.get(t - last) ?? 0) + 1); last = t; if (t >= end) break; }
        }
        return { polls: n, steps: [...steps.entries()].sort((a, b) => a[0] - b[0]) };
    },
    cmd: (o) => (o.cmds ?? [o.c]).map(cmd),
    async idle(o) {
        const k0 = system.currentTick;
        await sleep(o.ticks ?? 100);
        return intervalStats(k0 + 1, system.currentTick);
    },
};

system.afterEvents.scriptEventReceive.subscribe((ev) => {
    if (ev.id !== "filmcam_cap:op") return;
    let o;
    try { o = JSON.parse(ev.message); } catch (e) { say({ error: "bad json: " + err(e) }); return; }
    const f = OPS[o.op];
    if (!f) { say({ id: o.id, op: o.op, error: "unknown op " + o.op }); return; }
    system.run(async () => {
        try {
            const result = await f(o, o.id);
            say({ id: o.id, op: o.op, tick: system.currentTick, result });
        } catch (e) {
            say({ id: o.id, op: o.op, error: err(e), stack: String(e?.stack ?? "").slice(0, 600) });
        }
    });
});

world.afterEvents.worldLoad.subscribe(() => {
    system.runTimeout(() => console.warn(`${TAG}_LOADED ${JSON.stringify({ tick: system.currentTick })}`), 20);
});
