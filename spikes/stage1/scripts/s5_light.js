// S5 light and weather (§9 develop.lightOf, §6 weather tracker): getLightLevel / getSkyLightLevel per cell and time.
import { world, system, BlockPermutation } from "@minecraft/server";
import { OPS, dim, err, mustPlayer, tryIt, sleep, fill, vec, Y, FLOOR_Y, EVENTS } from "./s1_core.js";

const X0 = 64, Z0 = 18;
export const CELLS = {
    open: { x: X0 + 2, y: Y, z: Z0 },
    open_y1: { x: X0 + 2, y: Y + 1, z: Z0 },
    covered: { x: X0 + 6, y: Y, z: Z0 },          // under a 7×7 roof, open sides (3 cells from the edge)
    covered_edge: { x: X0 + 9, y: Y, z: Z0 },     // just outside the roof
    enclosed: { x: X0 + 14, y: Y, z: Z0 },        // a sealed 1-cell stone box
    solid: { x: X0 + 13, y: Y, z: Z0 },           // inside the box wall (stone)
    torch_box: { x: X0 + 18, y: Y, z: Z0 },       // a sealed 1×2 box, torch in the other cell
    torch_box_far: { x: X0 + 18, y: Y, z: Z0 - 4 },// sealed box, 4 cells of tunnel from the torch? (see scene)
    torch_open: { x: X0 + 3, y: Y, z: Z0 + 5 },   // next to a torch in the open
    torch_open_3: { x: X0 + 5, y: Y, z: Z0 + 5 }, // 3 cells from that torch
    water_bottom: { x: X0 + 24, y: Y, z: Z0 },    // 3-deep pool: bottom cell (water)
    water_mid: { x: X0 + 24, y: Y + 1, z: Z0 },
    water_top: { x: X0 + 24, y: Y + 2, z: Z0 },   // surface water cell
    above_water: { x: X0 + 24, y: Y + 3, z: Z0 },
    table_box: { x: X0 + 28, y: Y, z: Z0 },       // sealed box with our darkroom table (light_emission 3) next to it
};

Object.assign(OPS, {
    s5_scene() {
        const d = dim();
        const S = "minecraft:stone";
        // covered: a 7×7 roof 3 above the floor, centred on `covered`
        const c = CELLS.covered;
        fill(d, { x: c.x - 3, y: Y + 3, z: c.z - 3 }, { x: c.x + 3, y: Y + 3, z: c.z + 3 }, S);
        // enclosed 1-cell box
        const e = CELLS.enclosed;
        fill(d, { x: e.x - 1, y: Y, z: e.z - 1 }, { x: e.x + 1, y: Y + 1, z: e.z + 1 }, S);
        d.setBlockType(e, "minecraft:air");
        // torch box: 1×2 interior, torch at z+1 (on the floor), measured cell at z
        const t = CELLS.torch_box;
        fill(d, { x: t.x - 1, y: Y, z: t.z - 1 }, { x: t.x + 1, y: Y + 1, z: t.z + 2 }, S);
        d.setBlockType(t, "minecraft:air");
        d.setBlockType({ x: t.x, y: Y, z: t.z + 1 }, "minecraft:torch");
        // a sealed tunnel from the torch box going north: cells z-1..z-4 → light falls off with distance
        fill(d, { x: t.x - 1, y: Y, z: t.z - 5 }, { x: t.x + 1, y: Y + 1, z: t.z - 1 }, S);
        for (let k = 1; k <= 4; k++) d.setBlockType({ x: t.x, y: Y, z: t.z - k }, "minecraft:air");
        // torch in the open
        d.setBlockType({ x: CELLS.torch_open.x - 1, y: Y, z: CELLS.torch_open.z }, "minecraft:torch");
        // 3-deep pool inside a stone rim
        const w = CELLS.water_bottom;
        fill(d, { x: w.x - 2, y: Y, z: w.z - 2 }, { x: w.x + 2, y: Y + 2, z: w.z + 2 }, S);
        fill(d, { x: w.x - 1, y: Y, z: w.z - 1 }, { x: w.x + 1, y: Y + 2, z: w.z + 1 }, "minecraft:water");
        // sealed box with the darkroom table
        const b = CELLS.table_box;
        fill(d, { x: b.x - 1, y: Y, z: b.z - 1 }, { x: b.x + 1, y: Y + 1, z: b.z + 2 }, S);
        d.setBlockType(b, "minecraft:air");
        d.setBlockType({ x: b.x, y: Y, z: b.z + 1 }, "filmcam:darkroom_table");
        return CELLS;
    },

    /** read every cell (Dimension and Block versions) with the current time and the last weather event seen */
    s5_read(o) {
        const d = dim();
        const out = { label: o.label, tod: world.getTimeOfDay(), day: world.getDay(), weatherEvents: EVENTS.filter((e) => e.kind === "after.weatherChange").map((e) => e.newWeather) };
        for (const [k, loc] of Object.entries(CELLS)) {
            const b = tryIt(() => d.getBlock(loc));
            out[k] = {
                type: b.v?.typeId,
                L: tryIt(() => d.getLightLevel(loc)).v ?? tryIt(() => d.getLightLevel(loc)).error,
                S: tryIt(() => d.getSkyLightLevel(loc)).v ?? tryIt(() => d.getSkyLightLevel(loc)).error,
                bL: tryIt(() => b.v.getLightLevel()).v,
                bS: tryIt(() => b.v.getSkyLightLevel()).v,
            };
        }
        return out;
    },

    /** the Nether: teleport a player there, find an air cell below the roof, read light; also y out of range */
    async s5_nether(o) {
        const p = mustPlayer(o.player);
        const n = dim("nether");
        p.teleport({ x: 8.5, y: 64, z: 8.5 }, { dimension: n });
        let cell;
        for (let t = 0; t < 200 && !cell; t += 10) {
            await sleep(10);
            if (!tryIt(() => n.isChunkLoaded({ x: 8, y: 64, z: 8 })).v) continue;
            for (let y = 120; y > 5; y--) {
                const b = tryIt(() => n.getBlock({ x: 8, y, z: 8 })).v;
                const below = tryIt(() => n.getBlock({ x: 8, y: y - 1, z: 8 })).v;
                if (b?.typeId === "minecraft:air" && below && below.typeId !== "minecraft:air") { cell = { x: 8, y, z: 8 }; break; }
            }
        }
        if (!cell) return { error: "no nether air cell found", loaded: tryIt(() => n.isChunkLoaded({ x: 8, y: 64, z: 8 })).v };
        const res = { cell, below: n.getBlock({ x: 8, y: cell.y - 1, z: 8 }).typeId };
        for (const dy of [0, 1, 2]) {
            const l = { x: 8, y: cell.y + dy, z: 8 };
            res["dy" + dy] = { type: n.getBlock(l)?.typeId, L: tryIt(() => n.getLightLevel(l)).v, S: tryIt(() => n.getSkyLightLevel(l)).v };
        }
        res.ow_y400 = tryIt(() => dim().getLightLevel({ x: 0, y: 400, z: 0 }));
        res.ow_unloaded = tryIt(() => dim().getLightLevel({ x: 5000, y: -60, z: 5000 }));
        p.teleport({ x: 40.5, y: Y, z: 12.5 }, { dimension: dim() });
        return res;
    },
});

Object.assign(OPS, {
    /** histogram of L/S over the air cells of one Nether chunk (needs the s1_nether ticking area) + light sources seen */
    s5_nether_scan() {
        const n = dim("nether");
        const hist = {}, sources = {};
        let air = 0;
        for (let y = 8; y < 126; y++) for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
            const l = { x, y, z };
            const b = n.getBlock(l);
            if (!b) continue;
            const t = b.typeId;
            if (/lava|glowstone|fire|shroomlight|magma/.test(t)) sources[t] = (sources[t] ?? 0) + 1;
            if (t !== "minecraft:air") continue;
            air++;
            const k = `L${n.getLightLevel(l)}/S${n.getSkyLightLevel(l)}`;
            hist[k] = (hist[k] ?? 0) + 1;
        }
        return { air, hist, sources, loaded: n.isChunkLoaded({ x: 8, y: 64, z: 8 }) };
    },
    /** light reads where the chunk is unloaded or y is out of range: value or throw? */
    s5_edges() {
        const d = dim();
        const r = {};
        for (const [k, l] of [["unloaded", { x: 5000, y: -60, z: 5000 }], ["y400", { x: 10, y: 400, z: 10 }], ["yMinus100", { x: 10, y: -100, z: 10 }], ["loadedAir", { x: 10, y: -50, z: 10 }]]) {
            r[k] = { loaded: tryIt(() => d.isChunkLoaded(l)).v, L: tryIt(() => d.getLightLevel(l)), S: tryIt(() => d.getSkyLightLevel(l)), block: tryIt(() => d.getBlock(l)?.typeId ?? "undefined") };
        }
        return r;
    },
});
