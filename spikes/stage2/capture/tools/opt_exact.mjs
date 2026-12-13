#!/usr/bin/env node
// Stage-2 capture spike — the scratch optimized core (opt/capture_plan_opt.js) must produce bit-identical words and
// header counters to the real core/capture_plan.js. Node check over the unit tests' voxel fake world
// (tests/unit/fakeworld.mjs) with the spike's scenes plus glass, stained glass, water, lava, an unknown block, biome tints,
// unloaded and not-ticking columns, entity boxes (one around the eye), several poses and sizes.
//   node spikes/stage2/capture/tools/opt_exact.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFakeWorld } from "../../../../tests/unit/fakeworld.mjs";
import { G, REGIONS, H, inPond, onPath, TREES, treeBlocks, houseBlocks, POSES, originOf } from "../scripts/cap_scenes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// both from the spike build (build.sh: src/behavior_pack/scripts copied as is + the opt copy next to the core)
const core = path.resolve(here, "../.build/filmcam_bp/scripts/core");
const CORE = await import(path.join(core, "capture_plan.js"));
const OPT = await import(path.join(core, "capture_plan_opt.js"));

const tints = {};
const world = createFakeWorld({
    unloaded: ["-6,0", "-6,1", "5,7", "6,7", "4,-5"],
    notTicking: ["5,8", "-5,9"],
    lightFn: (c) => ({ L: Math.max(0, Math.min(15, 15 - ((c.x * 7 + c.z * 3 + c.y) & 7))), S: (c.y > G + 3 ? 15 : 12) }),
    tints: new Proxy(tints, { get: (t, k) => (String(k).includes("grass") || String(k).includes("leaves") ? { red: 0.55, green: 0.74, blue: 0.35 } : String(k).includes("water") ? { red: 0.25, green: 0.42, blue: 0.9 } : undefined) }),
});
// map colours by typeId (the fake world reads tints[typeId])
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
// extras: glass, stained glass, tinted glass, a pane, ice, an unknown custom block, lava, barrier, deep water
world.fill(-3, G + 1, 98, 3, G + 3, 98, "glass").set(0, G + 2, 98, "red_stained_glass").set(1, G + 2, 98, "tinted_glass");
world.set(-6, G + 1, 104, "glass_pane").set(-7, G + 1, 104, "ice").set(5, G + 1, 104, "filmcam:darkroom_table");
world.set(6, G + 1, 100, "lava").set(-5, G + 2, 100, "barrier");
world.fill(10, G - 6, 96, 16, G, 102, "water");

const ents = [
    { typeId: "minecraft:cow", center: { x: -1.5, y: G + 1.65, z: 110.5 }, extent: { x: 0.45, y: 0.65, z: 0.45 } },
    { typeId: "minecraft:pig", center: { x: 1.8, y: G + 1.45, z: 110 }, extent: { x: 0.45, y: 0.45, z: 0.45 } },
    { typeId: "minecraft:player", name: "Alex", center: { x: 3.5, y: G + 1.9, z: 108 }, extent: { x: 0.3, y: 0.9, z: 0.3 } },
    { typeId: "minecraft:sheep", color: 14, center: { x: 6.5, y: G + 1.65, z: -20.5 }, extent: { x: 0.45, y: 0.65, z: 0.45 } },
    { typeId: "minecraft:zombie", onFire: true, center: { x: -4, y: G + 1.95, z: 101 }, extent: { x: 0.3, y: 0.95, z: 0.3 } },
];
const poses = [
    { ...POSES.plains }, { ...POSES.house }, { ...POSES.night },
    { at: [0.5, 95.5], yaw: 0, pitch: 4, tod: 6000 }, // through the glass wall
    { at: [13.5, 99.5], yaw: 30, pitch: 50, tod: 6000 }, // into deep water
    { at: [-1.5, 110.5], yaw: 0, pitch: 0, tod: 6000, eyeIn: true }, // the eye inside the cow box
    { at: [55.5, 120.5], yaw: -90, pitch: 0, tod: 6000 }, // toward unloaded / not-ticking columns
];
let bad = 0, runs = 0;
for (const p of poses) {
    for (const [w, h] of [[80, 60], [120, 90], [160, 120]]) {
        const o = originOf(p);
        if (p.eyeIn) o.y = G + 1.6;
        const params = { origin: o, yaw: p.yaw, pitch: p.pitch, w, h, vfov: 60, maxReach: 96, entities: ents, heightRange: { min: -64, max: 320 } };
        const a = CORE.runCapture(params, world);
        const b = OPT.runCapture(params, world);
        runs++;
        let diff = 0;
        for (let i = 0; i < a.words.length; i++) if (a.words[i] !== b.words[i]) diff++;
        const sa = JSON.stringify({ top: a.top, mobs: a.mobs, who: a.who, stats: a.stats });
        const sb = JSON.stringify({ top: b.top, mobs: b.mobs, who: b.who, stats: b.stats });
        if (diff || sa !== sb) { bad++; console.log("MISMATCH", p.at, w, h, "words", diff, sa === sb ? "" : `\n  ${sa}\n  ${sb}`); }
        else console.log("same", p.at, `${w}x${h}`, `casts ${a.stats.casts} hops ${a.stats.hops} throws ${a.stats.throws} ent ${a.stats.entities} light ${a.stats.lightReads}/${a.stats.lightHits} unknown ${a.stats.unknown}`);
    }
}
console.log(bad ? `${bad}/${runs} MISMATCHES` : `all ${runs} runs bit-identical (words + top/mobs/who/stats)`);
process.exit(bad ? 1 : 0);
