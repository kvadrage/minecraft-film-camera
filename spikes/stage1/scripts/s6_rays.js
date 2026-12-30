// S6 rays and capture cost (§6): passable/see-through blocks, water, origins inside blocks, filters, unloaded chunks,
// maxDistance flooring, µs per call, a full 80×60 capture as a system.runJob generator under a per-tick budget.
import { world, system, BlockPermutation } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, tryIt, sleep, fill, vec, r3, Y, FLOOR_Y, sayParts, live } from "./s1_core.js";

const RZ = 28; // the test row: blocks at z = RZ, backstop stone at z = RZ + 2, rays start at z = 25.5 going +z
const ROW = [
    "minecraft:poppy", "minecraft:dandelion", "minecraft:short_grass", "minecraft:torch", "minecraft:rail",
    "minecraft:light_block_15", "minecraft:structure_void", "minecraft:barrier", "minecraft:glass", "minecraft:glass_pane",
    "minecraft:iron_bars", "minecraft:red_stained_glass", "minecraft:red_stained_glass_pane", "minecraft:tinted_glass",
    "minecraft:oak_leaves", "minecraft:snow_layer", "minecraft:white_carpet", "minecraft:web", "minecraft:tall_grass",
];
const rowX = (i) => 2 + i * 2;
const hitInfo = (h, o) => (h ? { type: h.block.typeId, at: h.block.location, face: h.face, d: r3(Math.hypot(h.block.location.x + h.faceLocation.x - o.x, h.block.location.y + h.faceLocation.y - o.y, h.block.location.z + h.faceLocation.z - o.z)) } : null);
function ray(d, o, dir, opts) {
    try { return hitInfo(d.getBlockFromRay(o, dir, opts), o); } catch (e) { return "throw: " + err(e).slice(0, 120); }
}
const norm = (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };

Object.assign(OPS, {
    s6_scene() {
        const d = dim();
        const placed = {};
        fill(d, { x: 0, y: Y, z: 24 }, { x: 45, y: Y + 3, z: 31 }, "minecraft:air");
        ROW.forEach((t, i) => {
            const x = rowX(i);
            d.setBlockType({ x, y: Y, z: RZ + 2 }, "minecraft:stone");
            d.setBlockType({ x, y: Y + 1, z: RZ + 2 }, "minecraft:stone");
            placed[t] = tryIt(() => { d.setBlockType({ x, y: Y, z: RZ }, t); return d.getBlock({ x, y: Y, z: RZ }).typeId; });
        });
        // pool 2 deep at x 40..42 (on top of the floor, stone rim), leaves cube at x 44
        fill(d, { x: 39, y: Y, z: 25 }, { x: 43, y: Y + 1, z: 29 }, "minecraft:stone");
        fill(d, { x: 40, y: Y, z: 26 }, { x: 42, y: Y + 1, z: 28 }, "minecraft:water");
        d.setBlockType({ x: 45, y: Y + 1, z: 27 }, "minecraft:oak_leaves");
        d.setBlockType({ x: 45, y: Y + 1, z: 30 }, "minecraft:stone");
        // maxDistance wall: stone at z 30 in column x 50 (rays from z 24.5 → face at 5.5), nothing in between
        fill(d, { x: 50, y: Y, z: 22 }, { x: 50, y: Y + 1, z: 29 }, "minecraft:air");
        d.setBlockType({ x: 50, y: Y, z: 30 }, "minecraft:stone");
        return placed;
    },

    s6_passable() {
        const d = dim();
        const out = {};
        ROW.forEach((t, i) => {
            const x = rowX(i);
            const r = {};
            for (const [lbl, dx, dy] of [["c.05", 0.5, 0.05], ["c.3", 0.5, 0.3], ["c.7", 0.5, 0.7], ["off.3", 0.15, 0.3]]) {
                const o = { x: x + dx, y: Y + dy, z: 25.5 };
                const a = ray(d, o, { x: 0, y: 0, z: 1 }, { maxDistance: 10, includeLiquidBlocks: true, includePassableBlocks: true });
                const b = ray(d, o, { x: 0, y: 0, z: 1 }, { maxDistance: 10, includeLiquidBlocks: true, includePassableBlocks: false });
                const at = (h) => (h && typeof h === "object" ? `${h.type.replace("minecraft:", "")}@${h.d}` : String(h));
                r[lbl] = `P:${at(a)} | noP:${at(b)}`;
            }
            out[t] = r;
        });
        return out;
    },

    s6_water() {
        const d = dim();
        const res = {};
        // from above at 45° onto the pool surface (top of the water at y = Y + 2)
        const o = { x: 41.5, y: Y + 4.5, z: 25.0 };
        const dir = norm({ x: 0, y: -1, z: 1 });
        res.surfaceLiquidTrue = ray(d, o, dir, { maxDistance: 12, includeLiquidBlocks: true, includePassableBlocks: true });
        res.surfaceLiquidFalse = ray(d, o, dir, { maxDistance: 12, includeLiquidBlocks: false, includePassableBlocks: true });
        // origin inside water, horizontal
        const ow = { x: 40.5, y: Y + 0.5, z: 27.5 };
        res.insideWaterLiquidTrue = ray(d, ow, { x: 1, y: 0, z: 0 }, { maxDistance: 10, includeLiquidBlocks: true, includePassableBlocks: true });
        res.insideWaterLiquidFalse = ray(d, ow, { x: 1, y: 0, z: 0 }, { maxDistance: 10, includeLiquidBlocks: false, includePassableBlocks: true });
        // origin inside leaves
        const ol = { x: 45.5, y: Y + 1.5, z: 27.5 };
        res.insideLeaves = ray(d, ol, { x: 0, y: 0, z: 1 }, { maxDistance: 10, includeLiquidBlocks: true, includePassableBlocks: true });
        res.insideLeavesNoPass = ray(d, ol, { x: 0, y: 0, z: 1 }, { maxDistance: 10, includeLiquidBlocks: true, includePassableBlocks: false });
        // a non-unit direction: does it scale maxDistance? (stone face at 2.5 along +z from the leaves origin + 0.5)
        // leaves face at z 27 is 1.9 away from z 25.1: maxDistance 1.5 hits only if a ×2 direction scales the distance
        res.dirTimes2 = ray(d, { x: 45.5, y: Y + 1.5, z: 25.1 }, { x: 0, y: 0, z: 2 }, { maxDistance: 1.5, includeLiquidBlocks: true, includePassableBlocks: false });
        res.dirTimes1 = ray(d, { x: 45.5, y: Y + 1.5, z: 25.1 }, { x: 0, y: 0, z: 1 }, { maxDistance: 1.5, includeLiquidBlocks: true, includePassableBlocks: false });
        res.dirTimes1_2 = ray(d, { x: 45.5, y: Y + 1.5, z: 25.1 }, { x: 0, y: 0, z: 1 }, { maxDistance: 2.0, includeLiquidBlocks: true, includePassableBlocks: false });
        // from air horizontally into flowing water spreading from a source at x 48 (no rim on the ray side)
        d.setBlockType({ x: 48, y: Y, z: 22 }, "minecraft:water");
        res.flowCheck = d.getBlock({ x: 47, y: Y, z: 22 })?.typeId;
        return res;
    },

    /** excludeTypes / includeTypes on a ray: skip the block and go on, or stop? (glass at RZ, stone behind) */
    s6_filter() {
        const d = dim();
        const i = ROW.indexOf("minecraft:glass");
        const o = { x: rowX(i) + 0.5, y: Y + 0.5, z: 25.5 };
        const z = { x: 0, y: 0, z: 1 };
        const base = { maxDistance: 10, includeLiquidBlocks: true, includePassableBlocks: true };
        const j = ROW.indexOf("minecraft:torch");
        const ot = { x: rowX(j) + 0.5, y: Y + 0.3, z: 25.5 };
        return {
            plain: ray(d, o, z, base),
            excludeGlass: ray(d, o, z, { ...base, excludeTypes: ["minecraft:glass"] }),
            includeStoneOnly: ray(d, o, z, { ...base, includeTypes: ["minecraft:stone"] }),
            excludeTag: ray(d, o, z, { ...base, excludeTags: ["glass"] }),
            torchExclude: ray(d, ot, z, { ...base, excludeTypes: ["minecraft:torch"] }),
            excludeStoneBehindGlass: ray(d, o, z, { ...base, excludeTypes: ["minecraft:stone"] }),
        };
    },

    s6_maxdist() {
        const d = dim();
        const o = { x: 50.5, y: Y + 0.5, z: 24.5 }; // face of the stone at z 30 is 5.5 away
        const out = {};
        for (const m of [5.4, 5.5, 5.51, 5.6, 5.99, 6, 6.01, 6.5, 7]) out[m] = ray(d, o, { x: 0, y: 0, z: 1 }, { maxDistance: m, includeLiquidBlocks: true, includePassableBlocks: true });
        const o2 = { x: 50.5, y: Y + 0.5, z: 24.0 }; // face exactly 6.0 away
        for (const m of [5.99, 6, 6.5, 6.99, 7]) out["six_" + m] = ray(d, o2, { x: 0, y: 0, z: 1 }, { maxDistance: m, includeLiquidBlocks: true, includePassableBlocks: true });
        return out;
    },

    /** unloaded chunks: isChunkLoaded along +x, getBlock and rays there; the cost of a throw vs a hit */
    s6_unloaded(o) {
        const d = dim();
        const y = Y + 0.5, z = o.z ?? 5.5;
        const scan = [];
        for (let x = 80; x <= 400; x += 16) {
            const l = { x, y, z };
            scan.push({ x, loaded: tryIt(() => d.isChunkLoaded(l)).v, getBlock: (() => { const r = tryIt(() => d.getBlock(l)?.typeId ?? "undefined"); return r.ok ? r.v : "throw: " + r.error.slice(0, 60); })() });
        }
        const firstUnloaded = scan.find((s) => !s.loaded)?.x;
        const org = { x: 60.5, y, z };
        const res = { scan, firstUnloaded };
        res.horizontal300 = ray(d, org, { x: 1, y: 0, z: 0 }, { maxDistance: 300, includeLiquidBlocks: true, includePassableBlocks: true });
        // a ray that would hit the floor inside an unloaded chunk (slope 1.5/400)
        res.slopingIntoUnloaded = ray(d, org, norm({ x: 400, y: -1.6, z: 0 }), { maxDistance: 420, includeLiquidBlocks: true, includePassableBlocks: true });
        // from the last loaded chunk into the first unloaded one, aimed at the floor 4 blocks past the edge
        if (firstUnloaded) {
            const o3 = { x: firstUnloaded - 4.5, y: Y + 0.5, z };
            res.intoEdgeFloor = ray(d, o3, norm({ x: 8, y: -0.6, z: 0 }), { maxDistance: 20, includeLiquidBlocks: true, includePassableBlocks: true });
            res.insideLoadedFloor = ray(d, { x: firstUnloaded - 12.5, y: Y + 0.5, z }, norm({ x: 4, y: -0.6, z: 0 }), { maxDistance: 20, includeLiquidBlocks: true, includePassableBlocks: true });
            res.originUnloaded = ray(d, { x: firstUnloaded + 40.5, y: Y + 3, z }, { x: 0, y: -1, z: 0 }, { maxDistance: 10 });
            res.isLoadedEdge = [firstUnloaded - 17, firstUnloaded - 1, firstUnloaded, firstUnloaded + 1].map((x) => [x, d.isChunkLoaded({ x, y: Y, z })]);
        }
        // stops before the unloaded edge
        if (firstUnloaded) res.toEdge = ray(d, org, { x: 1, y: 0, z: 0 }, { maxDistance: firstUnloaded - 16 - org.x, includeLiquidBlocks: true, includePassableBlocks: true });
        // cost: 200 throwing rays vs 200 hits
        let t0 = Date.now(), thrown = 0;
        for (let i = 0; i < 200; i++) { try { d.getBlockFromRay(org, norm({ x: 400, y: -1.6, z: (i % 7) * 0.01 }), { maxDistance: 420 }); } catch { thrown++; } }
        res.throw200ms = Date.now() - t0; res.thrown = thrown;
        t0 = Date.now(); let hits = 0;
        for (let i = 0; i < 200; i++) { try { if (d.getBlockFromRay(org, norm({ x: 1, y: -0.3, z: (i % 7) * 0.01 }), { maxDistance: 20 })) hits++; } catch { /* */ } }
        res.hit200ms = Date.now() - t0; res.hits = hits;
        return res;
    },

    /** µs per call */
    s6_cost(o) {
        const p = mustPlayer(o.player);
        const d = dim();
        const eye = p.getHeadLocation();
        const N = o.n ?? 2000;
        const dirs = [];
        for (let i = 0; i < N; i++) {
            const a = ((i % 97) / 97 - 0.5) * 1.2, b = ((i % 61) / 61 - 0.6) * 0.8;
            dirs.push(norm({ x: Math.cos(b) * Math.cos(a), y: Math.sin(b), z: Math.cos(b) * Math.sin(a) }));
        }
        const res = { eye: vec(eye), n: N };
        for (const [lbl, opts] of [["d8P", { maxDistance: 8, includeLiquidBlocks: true, includePassableBlocks: true }],
            ["d32P", { maxDistance: 32, includeLiquidBlocks: true, includePassableBlocks: true }],
            ["d64P", { maxDistance: 64, includeLiquidBlocks: true, includePassableBlocks: true }],
            ["d96P", { maxDistance: 96, includeLiquidBlocks: true, includePassableBlocks: true }],
            ["d64noP", { maxDistance: 64 }],
            ["d64P_excl12", { maxDistance: 64, includeLiquidBlocks: true, includePassableBlocks: true, excludeTypes: ["minecraft:barrier", "minecraft:structure_void", "minecraft:light_block_15", "minecraft:light_block_0", "minecraft:glass", "minecraft:glass_pane", "minecraft:tinted_glass", "minecraft:red_stained_glass", "minecraft:iron_bars", "minecraft:white_stained_glass", "minecraft:black_stained_glass", "minecraft:blue_stained_glass"] }]]) {
            let hits = 0, errs = 0;
            const t0 = Date.now();
            for (let i = 0; i < N; i++) { try { const h = d.getBlockFromRay(eye, dirs[i], opts); if (h) { hits++; void h.block.typeId; } } catch { errs++; } }
            res[lbl] = { usPerRay: r3((Date.now() - t0) * 1000 / N), hits, errs };
        }
        // light reads on cells around the eye
        const cells = [];
        for (let i = 0; i < N; i++) cells.push({ x: Math.floor(eye.x) + (i % 20) - 10, y: Y + (i % 4), z: Math.floor(eye.z) + Math.floor(i / 20) % 20 - 10 });
        let t0 = Date.now();
        for (const c of cells) { d.getLightLevel(c); d.getSkyLightLevel(c); }
        res.dimLightPair = r3((Date.now() - t0) * 1000 / N);
        t0 = Date.now();
        for (const c of cells) { const b = d.getBlock(c); b.getLightLevel(); b.getSkyLightLevel(); }
        res.blockLightPair = r3((Date.now() - t0) * 1000 / N);
        t0 = Date.now();
        for (const c of cells) d.getBlock(c);
        res.getBlock = r3((Date.now() - t0) * 1000 / N);
        t0 = Date.now();
        for (const c of cells) d.isChunkLoaded(c);
        res.isChunkLoaded = r3((Date.now() - t0) * 1000 / N);
        const g = d.getBlock({ x: Math.floor(eye.x), y: FLOOR_Y, z: Math.floor(eye.z) });
        t0 = Date.now();
        for (let i = 0; i < N; i++) g.getComponent("minecraft:map_color")?.tintedColor;
        res.mapColor = r3((Date.now() - t0) * 1000 / N);
        t0 = Date.now();
        for (let i = 0; i < N; i++) g.typeId;
        res.typeId = r3((Date.now() - t0) * 1000 / N);
        t0 = Date.now();
        for (let i = 0; i < 500; i++) d.getBiome(cells[i]).id;
        res.getBiome = r3((Date.now() - t0) * 1000 / 500);
        t0 = Date.now();
        for (let i = 0; i < 500; i++) { const e = p.getAABB(); void e.center; }
        res.getAABB = r3((Date.now() - t0) * 1000 / 500);
        return res;
    },

    /** the stage-0 photo scene ahead (+x) of a viewer at (2, Y, 10) */
    s6_stage(o) {
        const d = dim();
        const x = o.x ?? 2, y = FLOOR_Y, z = o.z ?? 10;
        fill(d, { x: x + 1, y: Y, z: z - 9 }, { x: x + 16, y: Y + 7, z: z + 9 }, "minecraft:air");
        fill(d, { x: x + 6, y, z: z - 6 }, { x: x + 11, y, z: z - 2 }, "minecraft:water");
        fill(d, { x: x + 6, y, z: z + 3 }, { x: x + 8, y, z: z + 5 }, "minecraft:lava");
        fill(d, { x: x + 14, y: y + 1, z: z - 8 }, { x: x + 14, y: y + 6, z: z + 8 }, "minecraft:white_wool");
        ["red", "orange", "yellow", "lime", "light_blue", "blue", "purple", "magenta", "black"].forEach((c, i) =>
            fill(d, { x: x + 13, y: y + 2, z: z - 8 + i * 2 }, { x: x + 13, y: y + 3, z: z - 7 + i * 2 }, `minecraft:${c}_wool`));
        fill(d, { x: x + 10, y: y + 1, z: z + 7 }, { x: x + 10, y: y + 4, z: z + 7 }, "minecraft:oak_log");
        fill(d, { x: x + 9, y: y + 4, z: z + 6 }, { x: x + 11, y: y + 6, z: z + 8 }, "minecraft:oak_leaves");
        fill(d, { x: x + 3, y, z: z - 8 }, { x: x + 5, y, z: z - 6 }, "minecraft:stone");
        fill(d, { x: x + 4, y: y + 1, z }, { x: x + 4, y: y + 2, z }, "minecraft:glass");
        d.setBlockType({ x: x + 12, y: y + 1, z: z - 1 }, "minecraft:torch");
        d.setBlockType({ x: x + 5, y: y + 1, z: z + 2 }, "minecraft:poppy");
        const mobs = [["minecraft:cow", 7, -1], ["minecraft:pig", 8, 2], ["minecraft:sheep", 9, 0], ["minecraft:villager_v2", 11, -3], ["minecraft:armor_stand", 5, 3]];
        for (const e of d.getEntities({ location: { x: x + 8, y: Y, z }, maxDistance: 14 })) if (e.typeId !== "minecraft:player") { try { e.remove(); } catch { /* */ } }
        const spawned = mobs.map(([t, dx, dz]) => tryIt(() => d.spawnEntity(t, { x: x + dx + 0.5, y: Y, z: z + dz + 0.5 }).typeId).v ?? t + "?");
        return { spawned };
    },

    /** a full W×H capture as a runJob generator with a per-tick budget (ms), the §6 algorithm in outline */
    s6_capture(o, id) {
        const p = mustPlayer(o.player);
        const d = dim();
        const W = o.w ?? 80, H = o.h ?? 60, BUDGET = o.budget ?? 5, VFOV = o.vfov ?? 70, MAXD = o.maxd ?? 96;
        const eye = p.getHeadLocation(), f = p.getViewDirection();
        const rl = Math.hypot(f.z, f.x) || 1, right = { x: -f.z / rl, y: 0, z: f.x / rl };
        const up = { x: right.y * f.z - right.z * f.y, y: right.z * f.x - right.x * f.z, z: right.x * f.y - right.y * f.x };
        const tv = Math.tan((VFOV * Math.PI) / 360), th = tv * (W / H);
        const boxes = [];
        for (const e of d.getEntities({ location: eye, maxDistance: MAXD + 8 })) {
            if (e.id === p.id) continue;
            try { const a = e.getAABB(); boxes.push({ min: { x: a.center.x - a.extent.x, y: a.center.y - a.extent.y, z: a.center.z - a.extent.z }, max: { x: a.center.x + a.extent.x, y: a.center.y + a.extent.y, z: a.center.z + a.extent.z } }); } catch { /* */ }
        }
        const SEE = new Set(["minecraft:glass", "minecraft:glass_pane", "minecraft:tinted_glass", "minecraft:barrier", "minecraft:structure_void", "minecraft:light_block_15", "minecraft:iron_bars"]);
        const FN = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] };
        const light = new Map();
        const st = { rays: 0, hops: 0, lightReads: 0, lightHits: 0, throws: 0, sky: 0, ticks: [], startTick: system.currentTick, startMs: Date.now(), entityHits: 0 };
        const px = new Uint32Array(W * H);
        const slab = (o2, dv, mn, mx) => {
            let t0 = 0, t1 = Infinity;
            for (const a of ["x", "y", "z"]) {
                if (Math.abs(dv[a]) < 1e-9) { if (o2[a] < mn[a] || o2[a] > mx[a]) return null; continue; }
                let ta = (mn[a] - o2[a]) / dv[a], tb = (mx[a] - o2[a]) / dv[a];
                if (ta > tb) [ta, tb] = [tb, ta];
                t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
                if (t0 > t1) return null;
            }
            return t0;
        };
        const job = function* () {
            let tickStart = Date.now(), tickWork = 0, tick = system.currentTick, n = 0;
            for (let j = 0; j < H; j++) {
                for (let i = 0; i < W; i++) {
                    if (!p.isValid) return;
                    const t0 = Date.now();
                    const sx = ((i + 0.5) / W * 2 - 1) * th, sy = (1 - (j + 0.5) / H * 2) * tv;
                    const dv = norm({ x: f.x + right.x * sx + up.x * sy, y: f.y + right.y * sx + up.y * sy, z: f.z + right.z * sx + up.z * sy });
                    let org = eye, rest = MAXD, word = 0, dist = Infinity;
                    for (let hop = 0; hop < 4; hop++) {
                        st.rays++;
                        let h;
                        try { h = d.getBlockFromRay(org, dv, { maxDistance: Math.ceil(rest), includeLiquidBlocks: true, includePassableBlocks: true }); } catch { st.throws++; word = 1 << 30; break; }
                        if (!h) { st.sky++; word = 0; break; }
                        const b = h.block, L = b.location;
                        const hx = L.x + h.faceLocation.x, hy = L.y + h.faceLocation.y, hz = L.z + h.faceLocation.z;
                        const dd = Math.hypot(hx - eye.x, hy - eye.y, hz - eye.z);
                        const t = b.typeId;
                        if (SEE.has(t) || t === "minecraft:water") {
                            st.hops++;
                            org = { x: hx + dv.x * 1.01, y: hy + dv.y * 1.01, z: hz + dv.z * 1.01 }; // past this cell (approx.)
                            rest = MAXD - dd - 1.01;
                            if (rest <= 0) break;
                            continue;
                        }
                        const n3 = FN[h.face] ?? [0, 1, 0];
                        const c = { x: L.x + n3[0], y: L.y + n3[1], z: L.z + n3[2] };
                        const key = c.x * 73856093 ^ c.y * 19349663 ^ c.z * 83492791;
                        let lv = light.get(key);
                        if (lv === undefined) {
                            st.lightReads++;
                            try { lv = (d.getLightLevel(c) << 4) | d.getSkyLightLevel(c); } catch { lv = 0; }
                            light.set(key, lv);
                        } else st.lightHits++;
                        word = (2 << 30) | (lv << 14) | (t.length & 0xff) << 22;
                        dist = dd;
                        break;
                    }
                    for (const bx of boxes) { const tt = slab(eye, dv, bx.min, bx.max); if (tt !== null && tt < dist) { dist = tt; word = 3 << 30; st.entityHits++; } }
                    px[j * W + i] = word >>> 0;
                    tickWork += Date.now() - t0;
                    if (++n % 16 === 0 && Date.now() - tickStart >= BUDGET) {
                        st.ticks.push({ tick, ms: Date.now() - tickStart, work: tickWork, rays: n });
                        n = 0; tickWork = 0;
                        const cur = system.currentTick;
                        while (system.currentTick === cur) yield;
                        tick = system.currentTick; tickStart = Date.now();
                    }
                }
            }
            st.ticks.push({ tick, ms: Date.now() - tickStart, work: tickWork, rays: n });
            const ms = st.ticks.map((t) => t.ms);
            const summary = {
                w: W, h: H, budget: BUDGET, vfov: VFOV, rays: st.rays, hops: st.hops, sky: st.sky, throws: st.throws, entityHits: st.entityHits,
                lightReads: st.lightReads, lightCacheHits: st.lightHits, boxes: boxes.length,
                ticksElapsed: system.currentTick - st.startTick, tickSlices: st.ticks.length, wallMs: Date.now() - st.startMs,
                maxSliceMs: Math.max(...ms), avgSliceMs: r3(ms.reduce((a, b) => a + b, 0) / ms.length), slicesOver10ms: ms.filter((m) => m > 10).length,
                raysPerSlice: r3((W * H) / st.ticks.length), secondsPerPhoto: r3((Date.now() - st.startMs) / 1000),
                tps: r3((system.currentTick - st.startTick) / ((Date.now() - st.startMs) / 1000)),
            };
            console.warn(`FILMCAM_S1 ${JSON.stringify({ id, op: "s6_capture_done", result: summary })}`);
        };
        const jobId = system.runJob(job());
        return { started: true, jobId, startTick: st.startTick, boxes: boxes.length, eye: vec(eye), view: vec(f) };
    },

    /** tick rate with no load (reference for the capture's TPS) */
    async s6_idle(o) {
        const t0 = Date.now(), k0 = system.currentTick;
        await sleep(o.ticks ?? 100);
        return { ticks: system.currentTick - k0, ms: Date.now() - t0, tps: r3((system.currentTick - k0) / ((Date.now() - t0) / 1000)) };
    },
});

Object.assign(OPS, {
    /** from air horizontally into water spreading from the source at (48, Y, 22) (run s6_water first, wait for the flow) */
    s6_water2() {
        const d = dim();
        const out = { cells: [] };
        for (let x = 44; x <= 52; x++) out.cells.push([x, d.getBlock({ x, y: Y, z: 22 })?.typeId?.replace("minecraft:", ""), tryIt(() => d.getBlock({ x, y: Y, z: 22 }).permutation.getAllStates().liquid_depth).v]);
        for (const h of [0.1, 0.5, 0.95]) {
            out["fromWest_h" + h] = ray(d, { x: 40.0, y: Y + h, z: 22.5 }, { x: 1, y: 0, z: 0 }, { maxDistance: 12, includeLiquidBlocks: true, includePassableBlocks: true });
            out["fromEast_h" + h] = ray(d, { x: 56.0, y: Y + h, z: 22.5 }, { x: -1, y: 0, z: 0 }, { maxDistance: 12, includeLiquidBlocks: true, includePassableBlocks: true });
        }
        out.downOnSource = ray(d, { x: 48.5, y: Y + 3, z: 22.5 }, { x: 0, y: -1, z: 0 }, { maxDistance: 6, includeLiquidBlocks: true, includePassableBlocks: true });
        out.downOnFlow = ray(d, { x: 50.5, y: Y + 3, z: 22.5 }, { x: 0, y: -1, z: 0 }, { maxDistance: 6, includeLiquidBlocks: true, includePassableBlocks: true });
        return out;
    },
});

// ── capture drivers: the same per-pixel work under three schedulers ────────────────────────────────
function makeCapture(p, o) {
    const d = dim();
    const W = o.w ?? 80, H = o.h ?? 60, VFOV = o.vfov ?? 70, MAXD = o.maxd ?? 96;
    const eye = p.getHeadLocation(), f = p.getViewDirection();
    const rl = Math.hypot(f.z, f.x) || 1, right = { x: -f.z / rl, y: 0, z: f.x / rl };
    const up = { x: right.y * f.z - right.z * f.y, y: right.z * f.x - right.x * f.z, z: right.x * f.y - right.y * f.x };
    const tv = Math.tan((VFOV * Math.PI) / 360), th = tv * (W / H);
    const FN = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], East: [1, 0, 0], West: [-1, 0, 0] };
    const SEE = new Set(["minecraft:glass", "minecraft:glass_pane", "minecraft:tinted_glass", "minecraft:barrier", "minecraft:structure_void", "minecraft:water"]);
    const light = new Map();
    let k = 0;
    const st = { rays: 0, lightReads: 0 };
    function pixel() {
        const i = k % W, j = Math.floor(k / W);
        const sx = ((i + 0.5) / W * 2 - 1) * th, sy = (1 - (j + 0.5) / H * 2) * tv;
        const dv = norm({ x: f.x + right.x * sx + up.x * sy, y: f.y + right.y * sx + up.y * sy, z: f.z + right.z * sx + up.z * sy });
        let org = eye, rest = MAXD;
        for (let hop = 0; hop < 4; hop++) {
            st.rays++;
            let h;
            try { h = d.getBlockFromRay(org, dv, { maxDistance: Math.ceil(rest), includeLiquidBlocks: true, includePassableBlocks: true }); } catch { break; }
            if (!h) break;
            const b = h.block, L = b.location, t = b.typeId;
            const hx = L.x + h.faceLocation.x, hy = L.y + h.faceLocation.y, hz = L.z + h.faceLocation.z;
            if (SEE.has(t)) { const dd = Math.hypot(hx - eye.x, hy - eye.y, hz - eye.z); org = { x: hx + dv.x * 1.01, y: hy + dv.y * 1.01, z: hz + dv.z * 1.01 }; rest = MAXD - dd - 1.01; if (rest <= 0) break; continue; }
            const n3 = FN[h.face] ?? [0, 1, 0];
            const c = { x: L.x + n3[0], y: L.y + n3[1], z: L.z + n3[2] };
            const key = `${c.x},${c.y},${c.z}`;
            if (!light.has(key)) { st.lightReads++; light.set(key, (d.getLightLevel(c) << 4) | d.getSkyLightLevel(c)); }
            break;
        }
        k++;
        return k >= W * H;
    }
    return { pixel, st, total: W * H };
}

Object.assign(OPS, {
    /** driver: "busy" (spec: yield until currentTick changes), "plain" (yield every `every` pixels), "interval" (runInterval, budget per tick) */
    s6_driver(o, id) {
        const p = mustPlayer(o.player);
        const cap = makeCapture(p, o);
        const BUDGET = o.budget ?? 5, every = o.every ?? 16;
        const t0 = Date.now(), k0 = system.currentTick;
        const perTick = new Map(); // tick → {ms, px}
        const note = (ms, n) => { const e = perTick.get(system.currentTick) ?? { ms: 0, px: 0 }; e.ms += ms; e.px += n; perTick.set(system.currentTick, e); };
        const finish = () => {
            const ticks = [...perTick.values()];
            const ms = ticks.map((t) => t.ms);
            const r = { driver: o.driver, budget: BUDGET, every, rays: cap.st.rays, lightReads: cap.st.lightReads, ticksElapsed: system.currentTick - k0, wallMs: Date.now() - t0,
                tps: r3((system.currentTick - k0) / ((Date.now() - t0) / 1000)), ticksWithWork: ticks.length, maxTickWorkMs: Math.max(...ms), avgTickWorkMs: r3(ms.reduce((a, b) => a + b, 0) / ms.length),
                avgPxPerTick: r3(cap.total / ticks.length) };
            console.warn(`FILMCAM_S1 ${JSON.stringify({ id, op: "s6_driver_done", result: r })}`);
        };
        if (o.driver === "interval") {
            const h = system.runInterval(() => {
                const s = Date.now();
                let n = 0, done = false;
                while (!done && Date.now() - s < BUDGET) { for (let q = 0; q < 16 && !done; q++) { done = cap.pixel(); n++; } }
                note(Date.now() - s, n);
                if (done) { system.clearRun(h); finish(); }
            }, 1);
        } else {
            system.runJob((function* () {
                let s = Date.now(), n = 0, cur = system.currentTick;
                for (;;) {
                    const done = cap.pixel(); n++;
                    if (done) { note(Date.now() - s, n); finish(); return; }
                    if (o.driver === "busy") {
                        if (n % 16 === 0 && Date.now() - s >= BUDGET) {
                            note(Date.now() - s, n); n = 0;
                            while (system.currentTick === cur) yield;
                            cur = system.currentTick; s = Date.now();
                        }
                    } else if (n % every === 0) {
                        note(Date.now() - s, n); n = 0;
                        yield;
                        s = Date.now();
                    }
                }
            })());
        }
        return { started: o.driver };
    },
});

Object.assign(OPS, {
    /** burn `ms` of script time per tick for `ticks` ticks (watchdog thresholds: slow 10 ms over ticks, spike 100 ms) */
    s6_burn(o) {
        let n = 0;
        const h = system.runInterval(() => {
            const s = Date.now();
            while (Date.now() - s < (o.ms ?? 20)) { /* spin */ }
            if (++n >= (o.ticks ?? 40)) system.clearRun(h);
        }, 1);
        return { ms: o.ms, ticks: o.ticks };
    },
});
