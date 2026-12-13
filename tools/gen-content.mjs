#!/usr/bin/env node
// Generates the pack content of v0.1 from the tables below (docs/v0.1-SPEC.md §0 formats, §1 items and blocks, §12
// recipes): src/behavior_pack/{items,blocks,recipes}/*.json, the photo-frame geometry
// src/resource_pack/models/blocks/filmcam/photo_frame.geo.json and src/resource_pack/blocks.json (sounds only; the textures
// come from the blocks' material_instances). Deterministic, no dependencies; the files are committed and
// tests/unit/content.test.mjs asserts they equal this output.
//
//   node tools/gen-content.mjs           write the files
//   node tools/gen-content.mjs --check   exit 1 if a committed file differs or is missing (writes nothing)
//
// Format versions verified on BDS 1.26.30.5 / 1.26.66.1 / 1.26.70.3 with and without experiments (F15, stage-1 S1).
// The textures and atlases (item_texture.json, terrain_texture.json) are tools/make-assets.py's; the keys used here are
// the shared contract: item icon "filmcam_<item>" → textures/items/filmcam/<item>.png, terrain keys filmcam_dt_* and
// filmcam_pf_* → textures/blocks/filmcam/darkroom_table_* and photo_frame_*.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export const ITEM_FV = "1.21.120";   // menu_category none items stay /give-able from 1.21.120 (F15)
export const BLOCK_FV = "1.21.100";
export const RECIPE_FV = "1.20.10";  // tags ["crafting_table"] + unlock lists

/**
 * The 12 items (§1). name = the lang key (the English name with spaces removed); icon = "filmcam_<file>"; placer = a
 * block_placer with replace_block_item (V-Cams pattern: 2D icon and the item's name for the block).
 * @typedef {{ file: string, id: string, name: string, category: "equipment"|"items"|"none", stack: number,
 *   interact?: string, placer?: boolean }} ItemDef
 * @type {ReadonlyArray<ItemDef>}
 */
export const ITEMS = Object.freeze([
    { file: "camera", id: "filmcam:camera", name: "FilmCamera", category: "equipment", stack: 1, interact: "filmcam.action.camera" },
    { file: "film", id: "filmcam:film", name: "FilmRoll", category: "items", stack: 16 },
    { file: "exposed_film", id: "filmcam:exposed_film", name: "ExposedFilm", category: "none", stack: 1, interact: "filmcam.action.look" },
    { file: "snapshot_bw", id: "filmcam:snapshot_bw", name: "Snapshot", category: "none", stack: 1, interact: "filmcam.action.look" },
    { file: "snapshot_color", id: "filmcam:snapshot_color", name: "Snapshot", category: "none", stack: 1, interact: "filmcam.action.look" },
    { file: "snapshot_night", id: "filmcam:snapshot_night", name: "Snapshot", category: "none", stack: 1, interact: "filmcam.action.look" },
    { file: "snapshot_ir", id: "filmcam:snapshot_ir", name: "Snapshot", category: "none", stack: 1, interact: "filmcam.action.look" },
    { file: "night_developer", id: "filmcam:night_developer", name: "NightDeveloper", category: "items", stack: 16 },
    { file: "ir_developer", id: "filmcam:ir_developer", name: "InfraredDeveloper", category: "items", stack: 16 },
    { file: "darkroom_table", id: "filmcam:darkroom_table", name: "DarkroomTable", category: "items", stack: 64, placer: true },
    { file: "photo_frame", id: "filmcam:photo_frame", name: "PhotoFrame", category: "items", stack: 16, placer: true },
    { file: "handbook", id: "filmcam:handbook", name: "CameraHandbook", category: "equipment", stack: 1, interact: "action.interact.read" },
]);

/** Terrain atlas keys (the shared contract with tools/make-assets.py). */
export const TERRAIN = Object.freeze({
    tableSide: "filmcam_dt_side", tableTop: "filmcam_dt_top", tableBottom: "filmcam_dt_bottom",
    frameBorder: "filmcam_pf_border",
});
/** block_face → rotation of the north-looking frame model (§1; V-Cams verified north 0, west 90, south 180, east 270). */
export const FACES = Object.freeze([["north", 0], ["west", 90], ["south", 180], ["east", 270]]);
/** filmcam:pic 0..4 (§1; core/frames.js PIC_OF_PROCESS: bw 1, color 2, night 3, ir 4). */
export const PICS = Object.freeze(["empty", "bw", "color", "night", "ir"]);
/** The photo frame's custom component (registered by scripts/engine/blocks.js, F16). */
export const FRAME_COMPONENT = "filmcam:photo_frame";
export const FRAME_GEOMETRY = "geometry.filmcam.photo_frame";
/** The 14×14×1 px plate against the south edge of the cell; its picture face looks north at rotation 0. */
export const PLATE = Object.freeze({ origin: Object.freeze([-7, 1, 7]), size: Object.freeze([14, 14, 1]) });

/**
 * The 7 recipes of §12. An ingredient "#<tag>" is a tag; unlock = the recipe-book unlock list.
 * @typedef {{ file: string, id: string, result: string, count: number, unlock: string[],
 *   pattern?: string[], key?: Record<string, string>, ingredients?: string[] }} RecipeDef
 * @type {ReadonlyArray<RecipeDef>}
 */
export const RECIPES = Object.freeze([
    { file: "camera", id: "filmcam:camera_recipe", pattern: ["IRI", "IGI"],
      key: { I: "minecraft:iron_ingot", R: "minecraft:redstone", G: "minecraft:glass_pane" },
      result: "filmcam:camera", count: 1, unlock: ["minecraft:iron_ingot"] },
    { file: "film", id: "filmcam:film_recipe",
      ingredients: ["minecraft:paper", "minecraft:paper", "minecraft:paper", "minecraft:iron_nugget"],
      result: "filmcam:film", count: 1, unlock: ["minecraft:paper"] },
    { file: "darkroom_table", id: "filmcam:darkroom_table_recipe", pattern: ["RB", "##", "##"],
      key: { R: "minecraft:red_stained_glass_pane", B: "minecraft:glass_bottle", "#": "#minecraft:planks" },
      result: "filmcam:darkroom_table", count: 1, unlock: ["filmcam:exposed_film"] },
    { file: "photo_frame", id: "filmcam:photo_frame_recipe", pattern: ["SSS", "SPS", "SSS"],
      key: { S: "minecraft:stick", P: "minecraft:paper" },
      result: "filmcam:photo_frame", count: 1,
      unlock: ["filmcam:snapshot_bw", "filmcam:snapshot_color", "filmcam:snapshot_night", "filmcam:snapshot_ir"] },
    { file: "night_developer", id: "filmcam:night_developer_recipe",
      ingredients: ["minecraft:glass_bottle", "minecraft:glow_ink_sac", "minecraft:golden_carrot"],
      result: "filmcam:night_developer", count: 3, unlock: ["filmcam:exposed_film"] },
    { file: "ir_developer", id: "filmcam:ir_developer_recipe",
      ingredients: ["minecraft:glass_bottle", "minecraft:blaze_powder", "minecraft:redstone"],
      result: "filmcam:ir_developer", count: 3, unlock: ["filmcam:exposed_film"] },
    { file: "handbook", id: "filmcam:handbook_recipe",
      ingredients: ["minecraft:book", "minecraft:glass_pane"],
      result: "filmcam:handbook", count: 1, unlock: ["minecraft:book", "filmcam:camera"] },
]);

/** @param {ItemDef} d */
function item(d) {
    /** @type {Record<string, unknown>} */
    const c = {
        "minecraft:icon": `filmcam_${d.file}`,
        "minecraft:display_name": { value: d.name },
        "minecraft:max_stack_size": d.stack,
    };
    if (d.interact) c["minecraft:interact_button"] = d.interact;
    if (d.placer) c["minecraft:block_placer"] = { block: d.id, replace_block_item: true };
    return {
        format_version: ITEM_FV,
        "minecraft:item": { description: { identifier: d.id, menu_category: { category: d.category } }, components: c },
    };
}

/** @param {string} texture @param {string} method */
const mat = (texture, method) => ({ texture, render_method: method });

function darkroomTable() {
    return {
        format_version: BLOCK_FV,
        "minecraft:block": {
            description: { identifier: "filmcam:darkroom_table", menu_category: { category: "items" } },
            components: {
                "minecraft:display_name": "DarkroomTable",
                "minecraft:geometry": "minecraft:geometry.full_block",
                // "*" instead of a "side" instance (S1: "side" is unverified; BDS validates nothing in the RP)
                "minecraft:material_instances": {
                    "*": mat(TERRAIN.tableSide, "opaque"),
                    up: mat(TERRAIN.tableTop, "opaque"),
                    down: mat(TERRAIN.tableBottom, "opaque"),
                },
                "minecraft:light_emission": 3, // the red safelight
                "minecraft:map_color": "#7A2A2A",
                "minecraft:destructible_by_mining": { seconds_to_destroy: 2.5 },
            },
        },
    };
}

/** @param {number} pic */
const frameMaterials = (pic) => ({
    "*": mat(TERRAIN.frameBorder, "alpha_test"),
    picture: mat(`filmcam_pf_${PICS[pic]}`, "alpha_test"),
});

function photoFrame() {
    const permutations = [];
    for (const [face, rot] of FACES) {
        for (let pic = 0; pic < PICS.length; pic++) {
            permutations.push({
                condition: `q.block_state('minecraft:block_face') == '${face}' && q.block_state('filmcam:pic') == ${pic}`,
                components: {
                    "minecraft:transformation": { rotation: [0, rot, 0] },
                    "minecraft:material_instances": frameMaterials(pic),
                },
            });
        }
    }
    return {
        format_version: BLOCK_FV,
        "minecraft:block": {
            description: {
                identifier: "filmcam:photo_frame",
                menu_category: { category: "items" },
                states: { "filmcam:pic": { values: { min: 0, max: PICS.length - 1 } } },
                traits: { "minecraft:placement_position": { enabled_states: ["minecraft:block_face"] } },
            },
            components: {
                "minecraft:display_name": "PhotoFrame",
                "minecraft:geometry": FRAME_GEOMETRY,
                "minecraft:material_instances": frameMaterials(0),
                "minecraft:collision_box": false,
                "minecraft:selection_box": { origin: [...PLATE.origin], size: [...PLATE.size] },
                "minecraft:light_dampening": 0,
                "minecraft:destructible_by_explosion": false,
                "minecraft:movable": { movement_type: "immovable" },
                "minecraft:destructible_by_mining": { seconds_to_destroy: 0.3 },
                "minecraft:placement_filter": { conditions: [{ allowed_faces: ["side"] }] },
                "minecraft:map_color": "#8B6A3E",
                [FRAME_COMPONENT]: {},
            },
            permutations,
        },
    };
}

function frameGeometry() {
    const face = (uv, size, inst) => (inst ? { uv, uv_size: size, material_instance: inst } : { uv, uv_size: size });
    return {
        format_version: "1.12.0",
        "minecraft:geometry": [{
            description: {
                identifier: FRAME_GEOMETRY, texture_width: 16, texture_height: 16,
                visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 0.5, 0],
            },
            bones: [{
                name: "frame", pivot: [0, 0, 0],
                cubes: [{
                    origin: [...PLATE.origin], size: [...PLATE.size],
                    uv: {
                        // the front shows pixels 1..14 of photo_frame_<pic>.png (its wooden ring is drawn inside them)
                        north: face([1, 1], [14, 14], "picture"),
                        south: face([1, 1], [14, 14]),
                        east: face([0, 1], [1, 14]),
                        west: face([0, 1], [1, 14]),
                        up: face([1, 0], [14, 1]),
                        down: face([1, 15], [14, 1]),
                    },
                }],
            }],
        }],
    };
}

/** @param {string} s */
const ingredient = (s) => (s.startsWith("#") ? { tag: s.slice(1) } : { item: s });

/** @param {RecipeDef} r */
function recipe(r) {
    const common = { description: { identifier: r.id }, tags: ["crafting_table"] };
    const tail = { unlock: r.unlock.map((i) => ({ item: i })), result: { item: r.result, count: r.count } };
    if (r.pattern) {
        const key = Object.fromEntries(Object.entries(r.key ?? {}).map(([k, v]) => [k, ingredient(v)]));
        return { format_version: RECIPE_FV, "minecraft:recipe_shaped": { ...common, pattern: [...r.pattern], key, ...tail } };
    }
    return { format_version: RECIPE_FV, "minecraft:recipe_shapeless": { ...common, ingredients: (r.ingredients ?? []).map(ingredient), ...tail } };
}

/**
 * JSON with 4-space indents; an array of plain values that fits in 80 characters stays on one line ([-7, 1, 7]).
 * @param {unknown} v @param {string} [ind]
 * @returns {string}
 */
function fmt(v, ind = "") {
    const inner = ind + "    ";
    if (Array.isArray(v)) {
        if (v.every((x) => x === null || typeof x !== "object")) {
            const flat = `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
            if (flat.length <= 80) return flat;
        }
        return v.length ? `[\n${v.map((x) => inner + fmt(x, inner)).join(",\n")}\n${ind}]` : "[]";
    }
    if (v && typeof v === "object") {
        const keys = Object.keys(v);
        if (!keys.length) return "{}";
        return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${fmt(/** @type {any} */ (v)[k], inner)}`).join(",\n")}\n${ind}}`;
    }
    return JSON.stringify(v);
}
/** @param {unknown} obj */
const text = (obj) => fmt(obj) + "\n";

/**
 * Every generated file: repo-relative path → its exact text.
 * @returns {Map<string, string>}
 */
export function generate() {
    /** @type {Map<string, string>} */
    const out = new Map();
    for (const d of ITEMS) out.set(`src/behavior_pack/items/${d.file}.json`, text(item(d)));
    out.set("src/behavior_pack/blocks/darkroom_table.json", text(darkroomTable()));
    out.set("src/behavior_pack/blocks/photo_frame.json", text(photoFrame()));
    for (const r of RECIPES) out.set(`src/behavior_pack/recipes/${r.file}.json`, text(recipe(r)));
    out.set("src/resource_pack/models/blocks/filmcam/photo_frame.geo.json", text(frameGeometry()));
    out.set("src/resource_pack/blocks.json", text({
        format_version: [1, 1, 0],
        "filmcam:darkroom_table": { sound: "wood" },
        "filmcam:photo_frame": { sound: "itemframe" }, // the vanilla item frame's block sound group
    }));
    return out;
}

/** The directories whose every .json file is generated (a stray file there is an error in --check and the test). */
export const OWNED_DIRS = Object.freeze(["src/behavior_pack/items", "src/behavior_pack/blocks", "src/behavior_pack/recipes"]);

function main() {
    const check = process.argv.includes("--check");
    const files = generate();
    let bad = 0;
    for (const [rel, body] of files) {
        const p = path.join(ROOT, rel);
        const now = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : undefined;
        if (now === body) continue;
        if (check) {
            console.error(`${now === undefined ? "missing" : "differs"}: ${rel}`);
            bad++;
        } else {
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, body);
            console.log(`wrote ${rel}`);
        }
    }
    for (const dir of OWNED_DIRS) {
        const d = path.join(ROOT, dir);
        if (!fs.existsSync(d)) continue;
        for (const f of fs.readdirSync(d).filter((n) => n.endsWith(".json"))) {
            if (!files.has(`${dir}/${f}`)) {
                console.error(`not generated (remove it or add it to tools/gen-content.mjs): ${dir}/${f}`);
                bad++;
            }
        }
    }
    if (bad) process.exitCode = 1;
    else console.log(check ? `content up to date (${files.size} files)` : `content: ${files.size} files`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
