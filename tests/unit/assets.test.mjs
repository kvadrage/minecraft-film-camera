// Resource-pack integrity for add-ons with their own textures/models (custom blocks, items) — run: npm test
// A missing texture key shows as the black/purple checkerboard only in the game; these checks catch it here.
// Lesson from Prank Chest v0.2: an RP file at a vanilla texture path repaints that block EVERYWHERE (it
// overrode the chest textures for every chest) → the add-on's own textures live under a folder named after
// the namespace. Vanilla keys are checked against the vanilla RP that BDS ships (tests/e2e/.data-*/…) when
// an E2E run has downloaded it; without it, unknown keys are only reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP = join(ROOT, "src/behavior_pack"), RP = join(ROOT, "src/resource_pack");
const NS = "filmcam";

/** Bedrock JSON allows // comments in some files: strip them before parsing. */
const readJson = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^\s*\/\/.*$/gm, ""));
function files(dir, re) {
    const out = [];
    const walk = (d) => {
        if (!existsSync(d)) return;
        for (const f of readdirSync(d, { withFileTypes: true })) {
            const p = join(d, f.name);
            if (f.isDirectory()) walk(p);
            else if (re.test(f.name)) out.push(p);
        }
    };
    walk(dir);
    return out;
}
/** texture_data of an atlas (item_texture.json / terrain_texture.json) → Map key → [paths]. */
function atlas(path) {
    const m = new Map();
    if (!existsSync(path)) return m;
    for (const [k, v] of Object.entries(readJson(path).texture_data ?? {})) {
        const list = Array.isArray(v.textures) ? v.textures : [v.textures];
        m.set(k, list.map((t) => (typeof t === "string" ? t : t?.path)).filter(Boolean));
    }
    return m;
}
function vanillaAtlas(name) {
    const e2e = join(ROOT, "tests/e2e");
    const dirs = existsSync(e2e) ? readdirSync(e2e).filter((d) => d.startsWith(".data-")) : [];
    for (const d of dirs) {
        const p = join(e2e, d, "resource_packs/vanilla/textures", name);
        if (existsSync(p)) return atlas(p);
    }
    return undefined;
}
const textureFile = (p) => [".png", ".tga"].some((ext) => existsSync(join(RP, p + ext)));
const ITEM_ATLAS = atlas(join(RP, "textures/item_texture.json")), TERRAIN_ATLAS = atlas(join(RP, "textures/terrain_texture.json"));

test("every texture path in the RP atlases exists as a .png/.tga", () => {
    for (const [name, a] of [["item_texture.json", ITEM_ATLAS], ["terrain_texture.json", TERRAIN_ATLAS]]) {
        for (const [k, paths] of a) for (const p of paths) assert.ok(textureFile(p), `${name} ${k}: ${p}(.png|.tga) missing`);
    }
});

test("the add-on's own textures live under a namespaced folder (never at a vanilla texture path)", () => {
    for (const f of files(join(RP, "textures"), /\.(png|tga)$/)) {
        const rel = relative(RP, f);
        assert.ok(rel.split("/").includes(NS), `${rel}: put it under textures/…/${NS}/ — a file at a vanilla path repaints that vanilla texture everywhere`);
    }
});

test("item icons and block textures resolve to an atlas key (RP or vanilla)", (t) => {
    const unknown = [];
    const vItems = vanillaAtlas("item_texture.json"), vTerrain = vanillaAtlas("terrain_texture.json");
    for (const f of files(join(BP, "items"), /\.json$/)) {
        const icon = readJson(f)["minecraft:item"]?.components?.["minecraft:icon"];
        const key = typeof icon === "string" ? icon : icon?.textures?.default ?? icon?.texture;
        if (key === undefined || ITEM_ATLAS.has(key)) continue;
        if (vItems) assert.ok(vItems.has(key), `${relative(BP, f)}: icon "${key}" is neither in the RP nor the vanilla item_texture.json`);
        else unknown.push(`${relative(BP, f)}: ${key}`);
    }
    for (const f of files(join(BP, "blocks"), /\.json$/)) {
        const mi = readJson(f)["minecraft:block"]?.components?.["minecraft:material_instances"] ?? {};
        for (const [face, inst] of Object.entries(mi)) {
            const key = inst?.texture;
            if (key === undefined || TERRAIN_ATLAS.has(key)) continue;
            if (vTerrain) assert.ok(vTerrain.has(key), `${relative(BP, f)} ${face}: texture "${key}" is neither in the RP nor the vanilla terrain_texture.json`);
            else unknown.push(`${relative(BP, f)} ${face}: ${key}`);
        }
    }
    if (unknown.length) t.diagnostic(`not in the RP; vanilla atlas not downloaded yet (run tests/e2e/run.sh once): ${unknown.join(", ")}`);
});

test("block geometry identifiers exist in the RP models (or are vanilla full blocks)", () => {
    const ids = new Set(["minecraft:geometry.full_block"]);
    for (const f of files(join(RP, "models"), /\.json$/)) {
        for (const g of readJson(f)["minecraft:geometry"] ?? []) if (g?.description?.identifier) ids.add(g.description.identifier);
    }
    for (const f of files(join(BP, "blocks"), /\.json$/)) {
        const geo = readJson(f)["minecraft:block"]?.components?.["minecraft:geometry"];
        const id = typeof geo === "string" ? geo : geo?.identifier;
        if (id !== undefined) assert.ok(ids.has(id), `${relative(BP, f)}: geometry "${id}" not found in src/resource_pack/models`);
    }
});

test("pack icons: present in both packs and the same picture", () => {
    const icons = ["behavior_pack", "resource_pack"].map((p) => join(ROOT, "src", p, "pack_icon.png"));
    const present = icons.filter(existsSync);
    if (!present.length) return; // the build refuses until there is one (tools/build-mcaddon.sh)
    assert.equal(present.length, 2, "pack_icon.png in both packs");
    assert.ok(readFileSync(icons[0]).equals(readFileSync(icons[1])), "the same pack_icon.png in BP and RP");
    assert.ok(statSync(icons[0]).size > 0);
});
