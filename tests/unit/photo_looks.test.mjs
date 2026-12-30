// core/photo/looks.js holds copies: of core/capture_plan.js's tables (which the new drawing never imports, so that 0.2.1's
// capture can go one day without it) and of plants.js's name lists (which a capture must not load the drawing for). A copy
// that drifts gives a plant the wrong handler or a leaf another green, so each one is compared with its source here.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as looks from "../../src/behavior_pack/scripts/core/photo/looks.js";
import * as plan from "../../src/behavior_pack/scripts/core/capture_plan.js";
import * as plants from "../../src/behavior_pack/scripts/core/photo/plants.js";
import * as hit from "../../src/behavior_pack/scripts/core/photo/hit.js";
import { blockIdsV1 } from "../../src/behavior_pack/scripts/data/block_colors_v1.js";

test("looks: capture_plan.js's tables, value for value, frozen", () => {
    for (const name of ["GLASS_DARKEN", "MATERIAL_BLOCKS", "LEAF_TEXTURE", "LEAF_SHADE"]) {
        assert.notEqual(plan[name], undefined, `capture_plan.js still exports ${name}`);
        assert.deepEqual(looks[name], plan[name], name); assert.ok(Object.isFrozen(looks[name]) || typeof looks[name] === "number", name);
    }
});

test("looks: plants.js's name lists, name for name", () => {
    for (const name of ["PLANTS", "BLOOMS", "TALL_PLANTS"]) assert.deepEqual([...looks[name]].sort(), [...plants[name]].sort(), name);
});

test("looks: every plant is a block the frozen table knows; a bloom or a tall plant is a plant", () => {
    const ids = new Set(blockIdsV1());
    for (const n of looks.PLANTS) assert.ok(ids.has(looks.full(n)), n);
    for (const n of [...looks.BLOOMS, ...looks.TALL_PLANTS]) assert.ok(looks.PLANTS.has(n), n);
});

test("looks: the four answers of a handler are the same for hit.js; names with and without 'minecraft:'", () => {
    assert.deepEqual([hit.KEEP, hit.HIT, hit.PASS, hit.SKIP], [looks.KEEP, looks.HIT, looks.PASS, looks.SKIP]);
    assert.equal(new Set([looks.KEEP, looks.HIT, looks.PASS, looks.SKIP]).size, 4);
    for (const [t, b] of [["minecraft:stone", "stone"], ["filmcam:photo_frame", "filmcam:photo_frame"], ["", ""]]) { assert.equal(looks.bare(t), b); assert.equal(looks.full(b), t); }
});
