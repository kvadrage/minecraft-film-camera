// Recipes (docs/v0.1-SPEC.md §12, decision 17) — run: node --test tests/unit/recipes.test.mjs
// Pins the 7 recipes of §12 (format 1.20.10, tags ["crafting_table"], unlock lists), checks that every ingredient,
// unlock and result id exists, and ports the stage-1 collision check (research collide.mjs): no recipe of ours may be
// matched by the same grid as another crafting-table recipe — vanilla (BDS 1.26.70.3, every vanilla_* pack, mirrors
// included), the sister add-ons (V-Cams, Prank Chest) and our own.
// The vanilla part reads tests/e2e/.data-1.26.70.3/behavior_packs/vanilla*/__brarchive/recipes.brarchive (downloaded by
// tests/e2e/run.sh, not in git) and is skipped with a reason when it is absent. The sister add-ons are read from
// ~/Dev/minecraft-security-cams and ~/Dev/minecraft-prank-chest when present, always together with a frozen copy of
// their patterns (below).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { MinecraftItemTypes } from "@minecraft/vanilla-data";
import { readBrarchive } from "../../tools/brarchive.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP = join(ROOT, "src/behavior_pack");
const VANILLA_BP = join(ROOT, "tests/e2e/.data-1.26.70.3/behavior_packs");
const SISTERS = [
    ["V-Cams", join(homedir(), "Dev/minecraft-security-cams/src/behavior_pack/recipes")],
    ["Prank Chest", join(homedir(), "Dev/minecraft-prank-chest/src/behavior_pack/recipes")],
];

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const jsonFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).sort() : []);
const OUR_ITEMS = new Set(jsonFiles(join(BP, "items")).map((f) => readJson(join(BP, "items", f))["minecraft:item"].description.identifier));
const VANILLA_ITEMS = new Set(Object.values(MinecraftItemTypes));

// ── §12, written out here on purpose (not imported from tools/gen-content.mjs) ────────────────────────────────────
const SNAPSHOTS = ["filmcam:snapshot_bw", "filmcam:snapshot_color", "filmcam:snapshot_night", "filmcam:snapshot_ir"];
/** file → { grid (rows of ingredient ids, null = empty) | ingredients, result, count, unlock } */
const SPEC = {
    camera: { grid: [["iron_ingot", "redstone", "iron_ingot"], ["iron_ingot", "glass_pane", "iron_ingot"]], result: "filmcam:camera", count: 1, unlock: ["minecraft:iron_ingot"] },
    film: { ingredients: ["paper", "paper", "paper", "iron_nugget"], result: "filmcam:film", count: 1, unlock: ["minecraft:paper"] },
    darkroom_table: { grid: [["red_stained_glass_pane", "glass_bottle"], ["#minecraft:planks", "#minecraft:planks"], ["#minecraft:planks", "#minecraft:planks"]], result: "filmcam:darkroom_table", count: 1, unlock: ["filmcam:exposed_film"] },
    photo_frame: { grid: [["stick", "stick", "stick"], ["stick", "paper", "stick"], ["stick", "stick", "stick"]], result: "filmcam:photo_frame", count: 1, unlock: SNAPSHOTS },
    night_developer: { ingredients: ["glass_bottle", "glow_ink_sac", "golden_carrot"], result: "filmcam:night_developer", count: 3, unlock: ["filmcam:exposed_film"] },
    ir_developer: { ingredients: ["glass_bottle", "blaze_powder", "redstone"], result: "filmcam:ir_developer", count: 3, unlock: ["filmcam:exposed_film"] },
    handbook: { ingredients: ["book", "glass_pane"], result: "filmcam:handbook", count: 1, unlock: ["minecraft:book", "filmcam:camera"] },
};

/** The sister add-ons' recipes as of 2026-12-12 (V-Cams v0.1, Prank Chest), used even when their repos are present. */
const FROZEN_SISTERS = [
    { id: "vcams:v_cam_recipe", pattern: [" I ", "IGI", " R "], key: { I: "iron_ingot", G: "glass_pane", R: "redstone" } },
    { id: "vcams:v_monitor_recipe", pattern: ["III", "IGI", " R "], key: { I: "iron_ingot", G: "glass_pane", R: "redstone" } },
    { id: "vcams:v_tablet_recipe", pattern: ["CGC", "CRC", "CCC"], key: { C: "copper_ingot", G: "glass_pane", R: "redstone" } },
    { id: "prankchest:prank_chest", pattern: ["#T#", "#R#", "###"], key: { "#": "#minecraft:planks", T: "tripwire_hook", R: "redstone" } },
].map((r) => ({ id: `${r.id} [frozen]`, shaped: true, grid: r.pattern.map((row) => [...row].map((c) => (c === " " ? null : r.key[c]))) }));

// ── normalisation (legacy data values, tags) ───────────────────────────────────
const COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];
/** minecraft:dye data values (legacy) → the modern ids. */
const DYE = ["ink_sac", "red_dye", "green_dye", "cocoa_beans", "lapis_lazuli", "purple_dye", "cyan_dye", "light_gray_dye", "gray_dye", "pink_dye",
    "lime_dye", "yellow_dye", "light_blue_dye", "magenta_dye", "orange_dye", "bone_meal", "black_dye", "brown_dye", "blue_dye", "white_dye"];
/** Legacy colour families: base id → the modern suffix (red_stained_glass_pane = stained_glass_pane data 14). */
const COLORED = { stained_glass: "stained_glass", stained_glass_pane: "stained_glass_pane", wool: "wool", carpet: "carpet",
    concrete: "concrete", concrete_powder: "concrete_powder", stained_hardened_clay: "terracotta" };
const strip = (id) => String(id).replace(/^minecraft:/, "");

/**
 * One recipe ingredient → a token: an item id without "minecraft:" (ours keep "filmcam:") or "#<tag>".
 * @param {string | {item?: string, tag?: string, data?: number}} i
 */
export function token(i) {
    if (typeof i === "string") i = { item: i };
    if (i.tag) return `#${i.tag}`;
    const id = strip(i.item ?? "");
    const data = i.data ?? 0;
    if (id === "dye") return DYE[data] ?? `dye:${data}`;
    if (id in COLORED && i.data !== undefined) return `${COLORS[data]}_${COLORED[id]}`;
    if (id === "planks" || id === "log" || id === "log2" || id === "wood") return id; // any wood: the tags below match them
    return data ? `${id}:${data}` : id;
}

const WOODS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "bamboo", "crimson", "warped", "pale_oak"];
/** Members of every tag the vanilla crafting recipes use (an unknown tag fails the vanilla test: add it here). */
const TAGS = {
    "minecraft:planks": (id) => id === "planks" || /_planks$/.test(id),
    "minecraft:metal_nuggets": (id) => /^(iron|gold|copper)_nugget$/.test(id),
    "minecraft:coals": (id) => id === "coal" || id === "charcoal",
    "minecraft:logs": (id) => ["log", "log2", "wood"].includes(id) || /(_log|_wood|_stem|_hyphae)$/.test(id),
    "minecraft:wooden_slabs": (id) => id === "wooden_slab" || WOODS.some((w) => id === `${w}_slab`),
    "minecraft:wool": (id) => id === "wool" || /_wool$/.test(id),
    "minecraft:stone_tool_materials": (id) => ["cobblestone", "blackstone", "cobbled_deepslate"].includes(id),
    "minecraft:stone_crafting_materials": (id) => ["cobblestone", "blackstone", "cobbled_deepslate"].includes(id),
    "minecraft:soul_fire_base_blocks": (id) => id === "soul_sand" || id === "soul_soil",
    "minecraft:egg": (id) => /(^|_)egg$/.test(id),
    "minecraft:mushrooms_for_stew": (id) => id === "red_mushroom" || id === "brown_mushroom",
};
const UNIVERSE = [...VANILLA_ITEMS].map(strip).concat(["planks", "log", "log2", "wood"]);
/** Can one item stand in both cells? (equal ids, an item in a tag, or two tags sharing an item) */
export function compatible(a, b) {
    if (a === b) return true;
    const ta = a.startsWith("#") ? TAGS[a.slice(1)] : undefined, tb = b.startsWith("#") ? TAGS[b.slice(1)] : undefined;
    if (a.startsWith("#") && !ta) throw new Error(`unknown tag ${a}: add its members to TAGS in tests/unit/recipes.test.mjs`);
    if (b.startsWith("#") && !tb) throw new Error(`unknown tag ${b}: add its members to TAGS in tests/unit/recipes.test.mjs`);
    if (ta && tb) return UNIVERSE.some((u) => ta(u) && tb(u));
    if (ta) return ta(b);
    if (tb) return tb(a);
    return false;
}

/** A recipe JSON → {id, shaped, grid | items} with tokens; null for non-crafting-table or other recipe types. */
export function shape(j, label) {
    const s = j["minecraft:recipe_shaped"], l = j["minecraft:recipe_shapeless"];
    const r = s ?? l;
    if (!r || !(r.tags ?? []).includes("crafting_table")) return null;
    const id = `${r.description?.identifier}${label ? ` [${label}]` : ""}`;
    if (s) return { id, shaped: true, grid: s.pattern.map((row) => [...row].map((c) => (c === " " ? null : token(s.key[c])))) };
    const items = [];
    for (const i of l.ingredients) for (let k = 0; k < (typeof i === "object" && i.count ? i.count : 1); k++) items.push(token(i));
    return { id, shaped: false, items };
}
const itemsOf = (r) => (r.shaped ? r.grid.flat().filter(Boolean) : r.items);
/** Drop empty rows and columns (a pattern matches anywhere in the grid). */
function trim(g) {
    let rows = g.filter((r) => r.some(Boolean));
    if (!rows.length) return rows;
    const w = Math.max(...rows.map((r) => r.length));
    rows = rows.map((r) => [...r, ...Array(w - r.length).fill(null)]);
    let lo = 0, hi = w - 1;
    while (rows.every((r) => !r[lo])) lo++;
    while (rows.every((r) => !r[hi])) hi--;
    return rows.map((r) => r.slice(lo, hi + 1));
}
function sameGrid(a, b) {
    a = trim(a), b = trim(b);
    if (a.length !== b.length || a[0].length !== b[0].length) return false;
    return a.every((row, y) => row.every((c, x) => (c === null) === (b[y][x] === null) && (c === null || compatible(c, b[y][x]))));
}
/** The same multiset of ingredients (tags matched by backtracking). */
function sameItems(a, b) {
    if (a.length !== b.length) return false;
    const used = Array(b.length).fill(false);
    const go = (i) => {
        if (i === a.length) return true;
        for (let k = 0; k < b.length; k++) {
            if (used[k] || !compatible(a[i], b[k])) continue;
            used[k] = true;
            if (go(i + 1)) return true;
            used[k] = false;
        }
        return false;
    };
    return go(0);
}
const mirror = (g) => g.map((r) => [...r].reverse());
/** Would one grid in the crafting table match both recipes? (shapeless accepts any arrangement; shaped also mirrored) */
export function collides(p, v) {
    if (p.shaped && v.shaped) return sameGrid(p.grid, v.grid) || sameGrid(mirror(p.grid), v.grid);
    return sameItems(itemsOf(p), itemsOf(v));
}
const hits = (ours, others) => ours.flatMap((p) => others.filter((v) => v.id !== p.id && collides(p, v)).map((v) => `${p.id} ⨯ ${v.id}`));

// ── loaders ────────────────────────────────────────────────────────────────────
const OURS = jsonFiles(join(BP, "recipes")).map((f) => ({ file: f.slice(0, -5), json: readJson(join(BP, "recipes", f)) }));
const ourShapes = () => OURS.map((r) => shape(r.json));

function sisterShapes() {
    const live = [];
    for (const [name, dir] of SISTERS) for (const f of jsonFiles(dir)) {
        const s = shape(readJson(join(dir, f)), name);
        if (s) live.push(s);
    }
    return { live, all: [...live, ...FROZEN_SISTERS] };
}

const hasVanilla = existsSync(VANILLA_BP) && readdirSync(VANILLA_BP).some((p) => existsSync(join(VANILLA_BP, p, "__brarchive/recipes.brarchive")));
/** Every crafting-table recipe of every vanilla* pack (all versions: stricter than the merged set), deduplicated. */
function vanillaShapes() {
    const out = [], seen = new Set();
    for (const pack of readdirSync(VANILLA_BP).filter((p) => /^vanilla(_[\d.]+)?$/.test(p)).sort()) {
        const f = join(VANILLA_BP, pack, "__brarchive/recipes.brarchive");
        if (!existsSync(f)) continue;
        for (const [, txt] of readBrarchive(f)) {
            const s = shape(JSON.parse(txt), pack);
            if (!s) continue;
            const key = JSON.stringify([s.id.replace(/ \[.*\]$/, ""), s.shaped, s.grid ?? s.items]);
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(s);
        }
    }
    return out;
}

// ── tests ──────────────────────────────────────────────────────────────────────
test("recipes: exactly the 7 of §12, format 1.20.10, crafting table only, unique filmcam ids", () => {
    assert.deepEqual(OURS.map((r) => r.file), Object.keys(SPEC).sort());
    const ids = new Set();
    for (const { file, json } of OURS) {
        assert.equal(json.format_version, "1.20.10", file);
        const keys = Object.keys(json).filter((k) => k !== "format_version");
        assert.equal(keys.length, 1, file);
        assert.ok(["minecraft:recipe_shaped", "minecraft:recipe_shapeless"].includes(keys[0]), file);
        const r = json[keys[0]];
        assert.deepEqual(r.tags, ["crafting_table"], file);
        assert.equal(r.description.identifier, `filmcam:${file}_recipe`, file);
        assert.ok(!ids.has(r.description.identifier));
        ids.add(r.description.identifier);
    }
});

test("recipes: patterns, ingredients, yields and unlock lists as §12 says", () => {
    for (const { file, json } of OURS) {
        const want = SPEC[file], s = shape(json);
        const r = json["minecraft:recipe_shaped"] ?? json["minecraft:recipe_shapeless"];
        if (want.grid) {
            assert.ok(s.shaped, `${file}: shaped`);
            assert.deepEqual(s.grid, want.grid, `${file}: pattern`);
            for (const row of r.pattern) assert.equal(row.length, r.pattern[0].length, `${file}: rows of equal width`);
            const letters = new Set(r.pattern.join("").replace(/ /g, ""));
            assert.deepEqual([...letters].sort(), Object.keys(r.key).sort(), `${file}: every key letter is used`);
        } else {
            assert.ok(!s.shaped, `${file}: shapeless`);
            assert.deepEqual([...s.items].sort(), [...want.ingredients].sort(), `${file}: ingredients`);
        }
        assert.deepEqual(r.result, { item: want.result, count: want.count }, `${file}: result`);
        assert.deepEqual(r.unlock, want.unlock.map((item) => ({ item })), `${file}: unlock`);
    }
});

test("recipes: every ingredient, unlock and result id exists (vanilla-data 1.26.60 or our items); the only tag is minecraft:planks", () => {
    assert.ok(VANILLA_ITEMS.size > 1000 && OUR_ITEMS.size === 12);
    for (const { file, json } of OURS) {
        const r = json["minecraft:recipe_shaped"] ?? json["minecraft:recipe_shapeless"];
        const ings = r.key ? Object.values(r.key) : r.ingredients;
        for (const i of ings) {
            if (i.tag) assert.equal(i.tag, "minecraft:planks", `${file}: tag`);
            else assert.ok(VANILLA_ITEMS.has(i.item), `${file}: ${i.item} is not a vanilla item`);
            assert.equal(i.data, undefined, `${file}: no legacy data values`);
        }
        for (const u of r.unlock) assert.ok(VANILLA_ITEMS.has(u.item) || OUR_ITEMS.has(u.item), `${file}: unlock ${u.item}`);
        assert.ok(OUR_ITEMS.has(r.result.item), `${file}: result ${r.result.item}`);
    }
    // every item a player crafts has a recipe, the rest are made by the add-on
    const crafted = new Set(OURS.map(({ json }) => (json["minecraft:recipe_shaped"] ?? json["minecraft:recipe_shapeless"]).result.item));
    assert.deepEqual([...OUR_ITEMS].filter((i) => !crafted.has(i)).sort(), ["filmcam:exposed_film", ...SNAPSHOTS].sort());
});

test("the collision check bites: mirrors, offsets, tags, shapeless vs shaped, legacy data values", () => {
    const G = (rows, key) => ({ id: rows.join("/"), shaped: true, grid: rows.map((r) => [...r].map((c) => (c === " " ? null : key[c]))) });
    const S = (...items) => ({ id: items.join("+"), shaped: false, items });
    assert.ok(collides(G(["AB"], { A: "stick", B: "paper" }), G(["BA"], { A: "stick", B: "paper" })), "mirror");
    assert.ok(collides(G(["A ", "B "], { A: "stick", B: "paper" }), G([" A", " B"], { A: "stick", B: "paper" })), "offset");
    assert.ok(!collides(G(["AB", "  "], { A: "stick", B: "paper" }), G(["A ", "B "], { A: "stick", B: "paper" })), "different shapes");
    assert.ok(collides(G(["#", "#"], { "#": "#minecraft:planks" }), G(["P", "P"], { P: "oak_planks" })), "tag vs item");
    assert.ok(collides(G(["#", "#"], { "#": "#minecraft:planks" }), G(["P", "P"], { P: token({ item: "minecraft:planks", data: 2 }) })), "tag vs legacy planks");
    assert.ok(!collides(G(["#", "#"], { "#": "#minecraft:planks" }), G(["P", "P"], { P: "#minecraft:logs" })), "two tags with no common item");
    assert.ok(collides(S("paper", "iron_nugget"), S("#minecraft:metal_nuggets", "paper")), "shapeless with a tag");
    assert.ok(collides(S("stick", "paper"), G(["SP"], { S: "stick", P: "paper" })), "shapeless vs shaped, same items");
    assert.ok(!collides(S("paper", "paper", "iron_nugget"), S("paper", "iron_nugget")), "counts matter");
    assert.equal(token({ item: "minecraft:stained_glass_pane", data: 14 }), "red_stained_glass_pane");
    assert.equal(token({ item: "minecraft:dye", data: 0 }), "ink_sac");
    assert.equal(token({ item: "minecraft:dye", data: 16 }), "black_dye");
    assert.equal(token({ item: "minecraft:paper", data: 0 }), "paper");
    assert.equal(token({ tag: "minecraft:planks" }), "#minecraft:planks");
    assert.throws(() => compatible("#minecraft:no_such_tag", "stick"), /unknown tag/);
});

test("no two of our recipes collide", () => {
    const ours = ourShapes();
    assert.equal(ours.length, 7);
    assert.deepEqual(hits(ours, ours), []);
});

test("no collision with the sister add-ons' recipes (V-Cams, Prank Chest; live files when present + the frozen copy)", (t) => {
    const { live, all } = sisterShapes();
    assert.deepEqual(hits(ourShapes(), all), []);
    // drift of the frozen copy is only reported: the check above always uses both
    const unknown = live.filter((l) => !FROZEN_SISTERS.some((f) => f.id.startsWith(l.id.replace(/ \[.*\]$/, "")) && sameGrid(f.grid, l.grid)));
    if (unknown.length) t.diagnostic(`sister recipes not in the frozen copy (update FROZEN_SISTERS): ${unknown.map((u) => u.id).join(", ")}`);
    if (!live.length) t.diagnostic("the sister repos are not on this machine: only the frozen copy was checked");
});

test("no collision with any vanilla crafting-table recipe of BDS 1.26.70.3 (all vanilla_* packs, mirrors included)", { skip: !hasVanilla && "no vanilla behavior packs (tests/e2e/.data-1.26.70.3; run tests/e2e/run.sh once)" }, () => {
    const vanilla = vanillaShapes();
    assert.ok(vanilla.length > 1500, `vanilla crafting recipes loaded (${vanilla.length})`);
    // the check bites on real vanilla recipes: the 1.26.10 name tag (paper + a metal_nuggets tag), purple dye, sticks,
    // and the oak stairs mirrored
    const S = (...items) => ({ id: items.join("+"), shaped: false, items });
    const G = (rows, key) => ({ id: rows.join("/"), shaped: true, grid: rows.map((r) => [...r].map((c) => (c === " " ? null : key[c]))) });
    for (const probe of [S("paper", "iron_nugget"), S("red_dye", "blue_dye"), G(["#", "#"], { "#": "#minecraft:planks" }), G(["  #", " ##", "###"], { "#": "oak_planks" })]) {
        assert.ok(hits([probe], vanilla).length > 0, `${probe.id} should collide with vanilla`);
    }
    assert.deepEqual(hits(ourShapes(), vanilla), []);
});
