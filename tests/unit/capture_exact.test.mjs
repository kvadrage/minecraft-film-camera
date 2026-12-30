// The v0.2 capture core (src/behavior_pack/scripts/core/capture_plan.js, the six safe optimizations O1–O6) against the
// v0.1 core kept verbatim (tests/e2e/scripts/e2e_capture_plan_v01.js, loaded by ./capture_v01.mjs): with every v0.2
// rule off, the same words, header counters (top, mobs, who) and stats, bit for bit — the stage-2 spike's
// tools/opt_exact.mjs check kept as a unit test, on its own scenes (spikes/stage2/capture/scripts/cap_scenes.js) and on
// the paths the spike's checks never ran (the skeptic's note 2): O1 firing, casts that throw, hits whose getters throw,
// light reads that throw, map_color / blockName that throw, a block changing type during the capture, cells beyond the
// numeric cache keys, a basis that is not orthonormal, an eye in a box, entities behind the camera.
// The recorded BDS dumps of the spike (spikes/stage2/capture/logs/frames.jsonl) are checked too: there the spike's
// optimized core gave the v0.1 core's words on BDS 1.26.66.1 and 1.26.70.3.
//   run: node --test tests/unit/capture_exact.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { V01 } from "./capture_v01.mjs";
import { createFakeWorld } from "./fakeworld.mjs";
import * as NEW from "../../src/behavior_pack/scripts/core/capture_plan.js";
import { basisFromRotation, basisFromView } from "../../src/behavior_pack/scripts/core/raymath.js";
import { decodeR1, R1_PREFIX } from "../../src/behavior_pack/scripts/core/codec.js";
import { kindOf, KIND_ENTITY } from "../../src/behavior_pack/scripts/core/pixel.js";
import { G, REGIONS, H, inPond, onPath, TREES, treeBlocks, houseBlocks, POSES, originOf } from "../../spikes/stage2/capture/scripts/cap_scenes.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const v = (x, y, z) => ({ x, y, z });

/** Both cores on the same params and world: words, counters and stats must be identical. */
function same(params, makeWorld, label) {
    const a = V01.runCapture(params, makeWorld());
    const b = NEW.runCapture(params, makeWorld());
    let diff = 0, first = -1;
    for (let i = 0; i < a.words.length; i++) if (a.words[i] !== b.words[i]) { diff++; if (first < 0) first = i; }
    assert.equal(diff, 0, `${label}: ${diff} words differ (first at ${first}: ${a.words[first]} vs ${b.words[first]})`);
    assert.equal(b.words.length, params.w * params.h);
    assert.deepEqual({ top: b.top, mobs: b.mobs, who: b.who }, { top: a.top, mobs: a.mobs, who: a.who }, `${label}: counters`);
    assert.equal(JSON.stringify(b.stats), JSON.stringify(a.stats), `${label}: stats`);
    return a;
}

// ── the spike's scene (tools/opt_exact.mjs) ────────────────────────────────────
const TINT = (k) => (String(k).includes("grass") ? { red: 0.55, green: 0.74, blue: 0.35 } : String(k).includes("leaves") ? { red: 0.3, green: 0.6, blue: 0.2 }
    : String(k).includes("water") ? { red: 0.25, green: 0.42, blue: 0.9 } : undefined);
function spikeWorld(o = {}) {
    const world = createFakeWorld({
        unloaded: o.unloaded ?? ["-6,0", "-6,1", "5,7", "6,7", "4,-5"],
        notTicking: o.notTicking ?? ["5,8", "-5,9"],
        lightFn: (c) => ({ L: Math.max(0, Math.min(15, 15 - ((c.x * 7 + c.z * 3 + c.y) & 7))), S: (c.y > G + 3 ? 15 : 12) }),
        tints: new Proxy({}, { get: (t, k) => TINT(k) }),
    });
    for (const R of REGIONS) {
        for (let x = R.x0; x <= R.x1; x += 1) {
            for (let z = R.z0; z <= R.z1; z += 1) {
                if (Math.abs(x) > 60 || z < -60 || z > 200) continue;
                if (inPond(x, z)) { world.set(x, G, z, "water"); world.set(x, G - 1, z, "water"); world.set(x, G - 2, z, "sand"); continue; }
                const top = H(x, z);
                world.set(x, top, z, onPath(x, z) ? "grass_path" : "grass_block");
                if ((x * 31 + z * 17) % 11 === 0) world.set(x, top + 1, z, "short_grass");
            }
        }
    }
    for (const [x, z, h, kind] of TREES) for (const [bx, by, bz, part] of treeBlocks(x, z, h)) world.set(bx, by, bz, `${kind}_${part}`);
    for (const [x, y, z, t] of houseBlocks()) if (t !== "minecraft:air") world.set(x, y, z, t); else world.blocks.delete(`${x},${y},${z}`);
    // glass, stained glass, tinted glass, a pane, ice, an unknown custom block, lava, barrier, deep water
    world.fill(-3, G + 1, 98, 3, G + 3, 98, "glass").set(0, G + 2, 98, "red_stained_glass").set(1, G + 2, 98, "tinted_glass");
    world.set(-6, G + 1, 104, "glass_pane").set(-7, G + 1, 104, "ice").set(5, G + 1, 104, "filmcam:darkroom_table");
    world.set(6, G + 1, 100, "lava").set(-5, G + 2, 100, "barrier");
    world.fill(10, G - 6, 96, 16, G, 102, "water");
    // a wall in the not-ticking column (5, 8): the casts that hit it throw (the spike's scene had nothing there)
    world.fill(84, G, 128, 84, G + 20, 143, "stone");
    return world;
}
const ENTS = [
    { typeId: "minecraft:cow", center: v(-1.5, G + 1.65, 110.5), extent: v(0.45, 0.65, 0.45), yaw: 150 },
    { typeId: "minecraft:pig", center: v(1.8, G + 1.45, 110), extent: v(0.45, 0.45, 0.45), yaw: -140 },
    { typeId: "minecraft:player", name: "Alex", center: v(3.5, G + 1.9, 108), extent: v(0.3, 0.9, 0.3), yaw: 0 },
    { typeId: "minecraft:sheep", color: 14, center: v(6.5, G + 1.65, -20.5), extent: v(0.45, 0.65, 0.45), yaw: 30 },
    { typeId: "minecraft:zombie", onFire: true, center: v(-4, G + 1.95, 101), extent: v(0.3, 0.95, 0.3), yaw: 200 },
];
const SPIKE_POSES = [
    { ...POSES.plains }, { ...POSES.house }, { ...POSES.night },
    { at: [0.5, 95.5], yaw: 0, pitch: 4 }, // through the glass wall
    { at: [13.5, 99.5], yaw: 30, pitch: 50 }, // into deep water
    { at: [-1.5, 110.5], yaw: 0, pitch: 0, eyeIn: true }, // the eye inside the cow box
    { at: [55.5, 120.5], yaw: -90, pitch: 0 }, // toward unloaded / not-ticking columns
];
let spike;
const spikeShared = () => (spike ??= spikeWorld());

test("bit-exact on the spike's scenes: 7 poses at 80×60, the three sample scenes at 160×120 too (words, top/mobs/who, stats)", () => {
    let throws = 0, glassy = 0;
    for (const p of SPIKE_POSES) {
        const sizes = p.tod !== undefined ? [[80, 60], [160, 120]] : [[80, 60]];
        for (const [w, h] of sizes) {
            const o = originOf(p);
            if (p.eyeIn) o.y = G + 1.6;
            const params = { origin: o, yaw: p.yaw, pitch: p.pitch, w, h, vfov: 60, maxReach: 96, entities: ENTS, heightRange: { min: -64, max: 320 } };
            const r = same(params, spikeShared, `${p.at} ${w}×${h}`);
            throws += r.stats.throws;
            glassy += r.words.filter((x) => x & 2).length;
        }
    }
    assert.ok(throws > 0, "the not-ticking pose throws (the throw path ran)");
    assert.ok(glassy > 0, "rays went through glass");
});

test("bit-exact with O1 firing (every column within maxReach loaded): no unloaded column near, and maxReach 24 beside unloaded ones", () => {
    const allLoaded = () => spikeWorld({ unloaded: [], notTicking: [] });
    const p = POSES.house;
    const job = NEW.createCapture({ origin: originOf(p), yaw: p.yaw, pitch: p.pitch, w: 8, h: 6, vfov: 60 }, allLoaded());
    assert.equal(job.allLoaded, true, "O1 is on");
    same({ origin: originOf(p), yaw: p.yaw, pitch: p.pitch, w: 80, h: 60, vfov: 60, entities: ENTS }, allLoaded, "all loaded, reach 96");
    // the spike's world: unloaded columns 4–5 chunks away; with reach 24 the square around the origin is loaded
    const q = { at: [0.5, 60.5], yaw: 180, pitch: 10 };
    const j24 = NEW.createCapture({ origin: originOf(q), yaw: q.yaw, pitch: q.pitch, w: 8, h: 6, vfov: 60, maxReach: 24 }, spikeWorld());
    assert.equal(j24.allLoaded, true, "O1 is on at reach 24");
    const j96 = NEW.createCapture({ origin: originOf(q), yaw: q.yaw, pitch: q.pitch, w: 8, h: 6, vfov: 60, maxReach: 96 }, spikeWorld());
    assert.equal(j96.allLoaded, false, "…and off at 96 (an unloaded column in the square)");
    same({ origin: originOf(q), yaw: q.yaw, pitch: q.pitch, w: 80, h: 60, vfov: 60, maxReach: 24, entities: ENTS }, spikeWorld, "reach 24");
});

test("bit-exact where getters throw: hits beyond z 105 come back unreadable (a chunk loaded but not ticking), light and map_color and blockName throwing", () => {
    const stale = () => {
        const w = spikeWorld();
        const real = w.getBlockFromRay.bind(w);
        w.getBlockFromRay = (l, d, o) => {
            const hit = real(l, d, o);
            if (!hit || hit.block.location.z < 105) return hit;
            const boom = () => { throw new Error("LocationInUnloadedChunkError"); };
            return { face: hit.face, faceLocation: hit.faceLocation, block: { get typeId() { return boom(); }, get location() { return boom(); } } };
        };
        return w;
    };
    const p = POSES.house;
    const r = same({ origin: originOf(p), yaw: p.yaw, pitch: p.pitch, w: 80, h: 60, vfov: 60, entities: ENTS }, stale, "unreadable hits");
    assert.ok(r.stats.throws > 100, `${r.stats.throws} throws`);
    const flaky = () => {
        const w = spikeWorld();
        let n = 0;
        const L = w.getLightLevel.bind(w);
        w.getLightLevel = (c) => { if (++n % 7 === 0) throw new Error("light"); return L(c); };
        w.mapColor = (hit) => { if (hit.block.location.x % 3 === 0) throw new Error("map"); return TINT(hit.block.typeId); };
        w.blockName = (hit) => { if (hit.block.typeId.includes("log")) throw new Error("name"); return `tile.${hit.block.typeId.slice(10)}.name`; };
        return w;
    };
    const r2 = same({ origin: originOf(p), yaw: p.yaw, pitch: p.pitch, w: 80, h: 60, vfov: 60, entities: ENTS }, flaky, "throwing light, map_color, blockName");
    assert.ok(r2.stats.lightErrors > 0, "light reads threw");
});

test("bit-exact on the unit tests' paths: underwater eye, eye in leaves, an aquarium, deep water, panes and bars, invisible blocks, plants, a skewed basis, a wide aspect, long reach", () => {
    const mk = () => {
        const w = createFakeWorld({ lightFn: (c) => ({ L: (c.x + c.y) & 15, S: (c.z & 7) + 8 }), tints: { "minecraft:water": { red: 0.2, green: 0.4, blue: 0.9 }, "minecraft:oak_leaves": { red: 0.3, green: 0.7, blue: 0.2 } } });
        w.fill(-20, 60, 30, 40, 90, 30, "stone").fill(-20, 59, -10, 40, 59, 30, "grass_block");
        w.fill(0, 60, 10, 6, 63, 10, "glass").fill(1, 60, 11, 5, 63, 14, "water").fill(0, 60, 15, 6, 63, 15, "glass");
        w.set(10, 60, 8, "glass_pane").set(11, 60, 8, "iron_bars").set(12, 61, 8, "barrier").set(13, 60, 8, "structure_void").set(14, 60, 8, "light_block");
        w.set(-3, 60, 6, "poppy").set(-4, 60, 6, "short_grass").set(-5, 60, 6, "torch").set(-6, 60, 6, "lava");
        w.fill(-10, 50, 20, -2, 58, 26, "water"); // a deep pool under the floor's hole
        for (let x = -10; x <= -2; x++) for (let z = 20; z <= 26; z++) w.blocks.delete(`${x},59,${z}`);
        w.fill(20, 60, 4, 22, 62, 6, "oak_leaves");
        w.fill(-30, 60, 700, 40, 90, 700, "sandstone"); // 650+ blocks out: cells beyond the numeric keys
        return w;
    };
    const ents = [
        { typeId: "minecraft:sheep", color: 3, center: v(3, 61.4, 12.5), extent: v(0.45, 0.65, 0.45) }, // in the aquarium
        { typeId: "minecraft:player", name: "Sam", armor: "minecraft:diamond_chestplate", center: v(-2, 61, 22), extent: v(0.3, 0.9, 0.3) },
        { typeId: "minecraft:creeper", center: v(8, 61, -3), extent: v(0.3, 0.85, 0.3) }, // behind the camera
        { typeId: "minecraft:iron_golem", center: v(4.4, 61.4, 4.4), extent: v(0.7, 1.45, 0.7) }, // around the eye
        { typeId: "minecraft:boat", center: v(3.2, 61.2, 5.4), extent: v(0.5, 0.4, 2.6) }, // beside the eye, half behind it
        { typeId: "minecraft:sheep", color: 9, center: v(6, 62, 9), extent: v(0.45, 0.65, 0.45) },
    ];
    const eye = v(4.37, 61.62, 4.43);
    const cases = [
        ["level", { origin: eye, yaw: 0, pitch: 5 }],
        ["down into the pool", { origin: v(-6.4, 61.6, 18.3), yaw: 10, pitch: 60 }],
        ["underwater eye", { origin: v(3.37, 61.4, 12.6), yaw: 20, pitch: 0, uw: true, waterTint: { red: 0.2, green: 0.4, blue: 0.9 } }],
        ["eye in leaves", { origin: v(21.37, 61.41, 5.43), yaw: -30, pitch: 10 }],
        ["toward the panes", { origin: v(12.3, 61.6, 3.3), yaw: 0, pitch: 20 }],
        ["skewed basis (f not unit nor square to r: O5 off)", { origin: eye, basis: { f: v(0.5, 0, 1), r: v(-1, 0, 0), u: v(0, 1, 0) } }],
        ["view basis", { origin: eye, basis: basisFromView(v(0.2, -0.1, 1), 0) }],
        ["wide aspect, narrow fov", { origin: eye, yaw: 5, pitch: 2, aspect: 2.1, vfov: 32.2 }],
        ["long reach", { origin: v(4.37, 75.6, 40.4), yaw: 0, pitch: 0, maxReach: 700 }],
    ];
    for (const [label, c] of cases) {
        same({ w: 48, h: 36, vfov: 70, entities: ents, ...c }, mk, label);
    }
});

test("bit-exact under slicing and with a block that changes type during the capture (the map-colour cache's second type in one cell)", () => {
    const p = POSES.plains;
    const params = { origin: originOf(p), yaw: p.yaw, pitch: p.pitch, w: 40, h: 30, vfov: 60, entities: ENTS };
    // the grass 3 blocks either side of z −52 turns into (differently tinted) leaves after pixel 880 — cells that rows 21
    // and 22 both hit — in both runs
    /** @param {typeof NEW} M */
    const run = (M) => {
        const w = spikeWorld();
        const job = M.createCapture(params, w);
        let changed = false;
        while (!M.captureDone(job)) {
            M.stepCapture(job, changed ? 37 : 1);
            if (!changed && job.next >= 880) {
                for (let x = -12; x <= 12; x++) for (let z = -53; z <= -51; z++) { const y = H(x, z); if (w.get(x, y, z) === "minecraft:grass_block") w.set(x, y, z, "oak_leaves"); }
                changed = true;
            }
        }
        return { job, res: M.captureResult(job) };
    };
    const { res: a } = run(V01), { job, res: b } = run(NEW);
    assert.ok([...job.tints.keys()].some((key) => typeof key === "string" && key.startsWith("minecraft:oak_leaves|")), "a cell met with a second type (the cache's string key)");
    assert.deepEqual(Array.from(b.words), Array.from(a.words));
    assert.equal(JSON.stringify([b.top, b.mobs, b.who, b.stats]), JSON.stringify([a.top, a.mobs, a.who, a.stats]));
    const plain = NEW.runCapture(params, spikeWorld());
    assert.notDeepEqual(Array.from(b.words), Array.from(plain.words), "the change shows in the picture");
    assert.ok(b.top.some(([k]) => k.includes("leaves")) && b.top.some(([k]) => k.includes("grass")), JSON.stringify(b.top));
});

test("bit-exact on ties: two block types and two mobs with equal counts are ordered by their FIRST pixel (row-major)", () => {
    // a 16×12 wall: A on the top-left and bottom-right quarters, B on the others → 96 px each; A's first pixel is 0, B's
    // 8, but B's last pixel (183) comes before A's (191)
    // (the eye on both dividing planes: the picture is symmetric)
    const mk = () => {
        const w = createFakeWorld();
        for (let x = -30; x <= 30; x++) for (let y = 40; y <= 100; y++) w.set(x, y, 20, (x >= 0) === (y >= 70) ? "stone" : "dirt");
        return w;
    };
    const r = same({ origin: v(0, 70, 0.5), yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70 }, mk, "block ties");
    assert.deepEqual(r.top.map(([, n]) => n), [96, 96], JSON.stringify(r.top));
    // a tall mob seen first (higher) but ending lower than a short one: ordered by the first pixel
    const ents = [
        { typeId: "minecraft:pig", center: v(1.3, 70, 5), extent: v(0.6, 0.6, 0.6) },
        { typeId: "minecraft:cow", center: v(-1.4, 70, 5), extent: v(0.6, 1.6, 0.6) },
    ];
    const r2 = same({ origin: v(0, 70, 0.5), yaw: 0, pitch: 0, w: 16, h: 12, vfov: 70, entities: ents }, mk, "mob ties");
    assert.deepEqual(r2.mobs, [["entity.cow.name", 1], ["entity.pig.name", 1]]);
});

test("a herd: 31 mobs in view (the spike's herd30) — bit-exact, and O5 tests each box only on its rectangle", () => {
    const herd = [];
    const types = ["minecraft:cow", "minecraft:pig", "minecraft:sheep", "minecraft:chicken", "minecraft:zombie", "minecraft:villager_v2", "minecraft:wolf"];
    for (let k = 0; k < 31; k++) {
        herd.push({ typeId: types[k % types.length], color: k % 16, center: v(-12 + (k % 8) * 3.1, G + 1.5, -40 + Math.floor(k / 8) * 4.3), extent: v(0.45, 0.6, 0.45), yaw: k * 37 });
    }
    const p = POSES.plains;
    const params = { origin: originOf(p), yaw: p.yaw, pitch: 12, w: 80, h: 60, vfov: 60, entities: herd };
    const r = same(params, spikeShared, "herd");
    assert.ok(r.mobs.reduce((n, [, c]) => n + c, 0) >= 12, JSON.stringify(r.mobs));
    const job = NEW.createCapture(params, spikeShared());
    const tests = job.boxRows.reduce((n, row) => n + row.length, 0);
    assert.ok(tests < job.boxes.length * job.h, `rows with boxes ${tests} < every box on every row ${job.boxes.length * job.h}`);
});

// ── the spike's recorded BDS dumps ─────────────────────────────────────────────

test("recorded BDS dumps (spikes/stage2/capture/logs/frames.jsonl): the spike's optimized core gave the v0.1 core's words on both builds (every pixel without a mob; on 1.26.66.1, where the mobs stood still, every pixel); every dump decodes with core/codec.js R1", () => {
    const frames = new Map();
    for (const line of readFileSync(join(ROOT, "spikes/stage2/capture/logs/frames.jsonl"), "utf8").split("\n")) {
        if (!line.trim()) continue;
        const o = JSON.parse(line);
        const d = decodeR1(R1_PREFIX + o.r1, o.header.w, o.header.h);
        assert.equal(d.ok, true, `${o.v} ${o.key}: ${d.reason}`);
        frames.set(`${o.v} ${o.key}`, d.words);
    }
    let pairs = 0;
    for (const [k, words] of frames) {
        if (!k.endsWith(":core")) continue;
        const opt = frames.get(k.replace(/:core$/, ":opt"));
        if (!opt) continue;
        pairs++;
        let diff = 0, still = 0;
        for (let i = 0; i < words.length; i++) {
            if (words[i] === opt[i]) continue;
            diff++;
            if (kindOf(words[i]) !== KIND_ENTITY && kindOf(opt[i]) !== KIND_ENTITY) still++;
        }
        assert.equal(still, 0, `${k}: ${still} words without a mob differ between the v0.1 core and the optimized one`);
        if (k.startsWith("1.26.66.1")) assert.equal(diff, 0, `${k}: ${diff} words differ`);
    }
    assert.ok(pairs >= 9, `${pairs} core/opt pairs`);
});
