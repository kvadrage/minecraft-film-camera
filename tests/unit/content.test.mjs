// Pack content (items, blocks, the photo-frame geometry, blocks.json) — run: node --test tests/unit/content.test.mjs
// The facts of docs/v0.1-SPEC.md §0 (format versions, F15), §1 (items and blocks), §10 (the frame) and the P2 shared
// contract (atlas keys, the frame geometry), pinned here independently of tools/gen-content.mjs; a last test asserts
// the committed files equal the generator's output. The recipes are tests/unit/recipes.test.mjs's.
// The item and terrain atlases are REQUIRED (tools/make-assets.py, icons hook): without them every item shows no icon
// and both blocks render as the missing-texture checkerboard, so their absence fails here — never a skip. Our keys can
// never come from a vanilla atlas (filmcam_* keys are ours alone; BDS ships no vanilla atlas to fall back on anyway).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import typescript from "typescript";
import { generate, OWNED_DIRS } from "../../tools/gen-content.mjs";
import { registerBlockComponents, PHOTO_FRAME_COMPONENT, REGISTERED_BLOCK_COMPONENTS } from "../../src/behavior_pack/scripts/engine/blocks.js";
import * as press from "../../src/behavior_pack/scripts/core/press.js";
import * as codec from "../../src/behavior_pack/scripts/core/codec.js";
import * as frames from "../../src/behavior_pack/scripts/core/frames.js";
import * as darkroom from "../../src/behavior_pack/scripts/core/darkroom.js";
import { ICON } from "../../src/behavior_pack/scripts/core/guide_content.js";
import { OPTIONS } from "../../src/behavior_pack/scripts/core/settings.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP = join(ROOT, "src/behavior_pack"), RP = join(ROOT, "src/resource_pack");
const LANGS = ["en_US", "en_GB", "ru_RU"];
/** The vanilla lang of the newest test server (tests/e2e/run.sh downloads it; not in git). */
const VANILLA_EN = join(ROOT, "tests/e2e/.data-1.26.70.3/resource_packs/vanilla/texts/en_US.lang");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const jsonFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).sort() : []);
function readLang(path) {
    const out = new Map();
    for (const line of readFileSync(path, "utf8").split("\n")) {
        const i = line.indexOf("=");
        if (i > 0 && !line.startsWith("#")) out.set(line.slice(0, i), line.slice(i + 1).replace(/\t+#.*$/, "").trim());
    }
    return out;
}

// ── the spec's table (§1), written out here on purpose (not imported from the generator) ─────────────────────────
const LOOK = "filmcam.action.look";
/** file → [id, lang key, menu category, max stack, interact_button | undefined, block_placer] */
const ITEMS = {
    camera: ["filmcam:camera", "FilmCamera", "equipment", 1, "filmcam.action.camera", false],
    film: ["filmcam:film", "FilmRoll", "items", 16, undefined, false],
    exposed_film: ["filmcam:exposed_film", "ExposedFilm", "none", 1, LOOK, false],
    snapshot_bw: ["filmcam:snapshot_bw", "Snapshot", "none", 1, LOOK, false],
    snapshot_color: ["filmcam:snapshot_color", "Snapshot", "none", 1, LOOK, false],
    snapshot_night: ["filmcam:snapshot_night", "Snapshot", "none", 1, LOOK, false],
    snapshot_ir: ["filmcam:snapshot_ir", "Snapshot", "none", 1, LOOK, false],
    night_developer: ["filmcam:night_developer", "NightDeveloper", "items", 16, undefined, false],
    ir_developer: ["filmcam:ir_developer", "InfraredDeveloper", "items", 16, undefined, false],
    darkroom_table: ["filmcam:darkroom_table", "DarkroomTable", "items", 64, undefined, true],
    photo_frame: ["filmcam:photo_frame", "PhotoFrame", "items", 16, undefined, true],
    handbook: ["filmcam:handbook", "CameraHandbook", "equipment", 1, "action.interact.read", false],
};
/** The item atlas keys of the P2 contract: key → textures/items/filmcam/<key without "filmcam_">. */
const ICON_KEYS = ["filmcam_camera", "filmcam_film", "filmcam_exposed_film", "filmcam_snapshot_bw", "filmcam_snapshot_color",
    "filmcam_snapshot_night", "filmcam_snapshot_ir", "filmcam_night_developer", "filmcam_ir_developer", "filmcam_handbook",
    "filmcam_darkroom_table", "filmcam_photo_frame"];
/** The terrain atlas keys of the contract → their file under textures/blocks/filmcam/. */
const TERRAIN = {
    filmcam_dt_side: "darkroom_table_side", filmcam_dt_top: "darkroom_table_top", filmcam_dt_bottom: "darkroom_table_bottom",
    filmcam_pf_border: "photo_frame_border", filmcam_pf_empty: "photo_frame_empty", filmcam_pf_bw: "photo_frame_bw",
    filmcam_pf_color: "photo_frame_color", filmcam_pf_night: "photo_frame_night", filmcam_pf_ir: "photo_frame_ir",
};
const FACE_ROTATION = { north: 0, west: 90, south: 180, east: 270 };
const PICS = ["empty", "bw", "color", "night", "ir"];
/** The components an item may carry (camera: no use_modifiers, no cooldown; nothing unplanned). */
const ITEM_COMPONENTS = new Set(["minecraft:icon", "minecraft:display_name", "minecraft:max_stack_size", "minecraft:interact_button", "minecraft:block_placer"]);

const itemFile = (f) => readJson(join(BP, "items", `${f}.json`));
const table = () => readJson(join(BP, "blocks/darkroom_table.json"));
const frame = () => readJson(join(BP, "blocks/photo_frame.json"));
/** Every material instance of a block: its components' and every permutation's. */
function materialInstances(block) {
    const b = block["minecraft:block"];
    const out = [];
    const add = (where, mi) => { for (const [name, v] of Object.entries(mi ?? {})) out.push({ where, name, ...v }); };
    add("components", b.components["minecraft:material_instances"]);
    for (const [i, p] of (b.permutations ?? []).entries()) add(`permutation ${i}`, p.components["minecraft:material_instances"]);
    return out;
}
/** Component keys outside the minecraft: namespace (= custom components), from components and permutations. */
function customComponents(block) {
    const b = block["minecraft:block"];
    const keys = new Set(Object.keys(b.components));
    for (const p of b.permutations ?? []) for (const k of Object.keys(p.components)) keys.add(k);
    return [...keys].filter((k) => !k.startsWith("minecraft:")).sort();
}
/** An atlas entry's texture paths: "p", ["p", …] or [{path: "p"}, …] (all valid in texture_data). */
const atlasPaths = (entry) => [entry?.textures].flat().map((t) => (typeof t === "string" ? t : t?.path)).filter(Boolean);
const MAKE_ASSETS = "run python3 tools/make-assets.py (tools/assets/icons.py writes the atlases and the textures)";
/** A required RP atlas: exists, has the right texture_name, and only namespaced keys (a bare key like "apple" would
 * repaint that vanilla icon everywhere). → its texture_data. */
function requiredAtlas(rel, textureName) {
    const p = join(RP, rel);
    assert.ok(existsSync(p), `src/resource_pack/${rel} is missing: ${MAKE_ASSETS}`);
    const j = readJson(p);
    assert.equal(j.texture_name, textureName, `${rel}: texture_name`);
    const data = j.texture_data ?? {};
    for (const k of Object.keys(data)) assert.ok(k.startsWith("filmcam_"), `${rel}: key ${k} is not namespaced (filmcam_…)`);
    return data;
}
/**
 * The contract's texture format: an 8-bit RGBA (colour type 6), non-interlaced 16×16 PNG. Decodes it (every filter
 * type) → alpha(x, y) and px(x, y) = [r, g, b, a].
 * @param {string} rel path under src/resource_pack without ".png"
 */
function texture16(rel) {
    const p = join(RP, `${rel}.png`);
    assert.ok(existsSync(p), `${rel}.png is missing: ${MAKE_ASSETS}`);
    const buf = readFileSync(p);
    assert.equal(buf.toString("latin1", 1, 4), "PNG", `${rel}: not a PNG`);
    let pos = 8, ihdr;
    const idat = [];
    for (;;) {
        assert.ok(pos + 12 <= buf.length, `${rel}: truncated PNG`);
        const len = buf.readUInt32BE(pos), type = buf.toString("latin1", pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
        if (type === "IHDR") ihdr = data;
        else if (type === "IDAT") idat.push(data);
        pos += 12 + len;
        if (type === "IEND") break;
    }
    assert.ok(ihdr, `${rel}: no IHDR`);
    const [w, h, depth, ctype, interlace] = [ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), ihdr[8], ihdr[9], ihdr[12]];
    assert.deepEqual({ w, h, depth, ctype, interlace }, { w: 16, h: 16, depth: 8, ctype: 6, interlace: 0 }, `${rel}: 16×16, 8-bit RGBA, not interlaced`);
    const stride = 64, raw = inflateSync(Buffer.concat(idat));
    assert.equal(raw.length, 16 * (stride + 1), `${rel}: IDAT size`);
    const rows = [];
    let prev = new Uint8Array(stride);
    for (let y = 0; y < 16; y++) {
        const f = raw[y * (stride + 1)], cur = Uint8Array.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
        for (let i = 0; i < stride; i++) {
            const a = i >= 4 ? cur[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0;
            if (f === 1) cur[i] = (cur[i] + a) & 255;
            else if (f === 2) cur[i] = (cur[i] + b) & 255;
            else if (f === 3) cur[i] = (cur[i] + ((a + b) >> 1)) & 255;
            else if (f === 4) {
                const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
                cur[i] = (cur[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
            } else assert.equal(f, 0, `${rel}: filter type ${f}`);
        }
        rows.push(cur);
        prev = cur;
    }
    const px = (x, y) => Array.from(rows[y].subarray(x * 4, x * 4 + 4));
    return { px, alpha: (x, y) => rows[y][x * 4 + 3] };
}
/** "q.block_state('minecraft:block_face') == 'north' && q.block_state('filmcam:pic') == 3" → {face, pic} */
function parseCondition(c) {
    const m = /^q\.block_state\('minecraft:block_face'\) == '(\w+)' && q\.block_state\('filmcam:pic'\) == (\d+)$/.exec(c);
    return m ? { face: m[1], pic: Number(m[2]) } : null;
}

// ── items ──────────────────────────────────────────────────────────────────────
test("items: exactly the 12 item files of §1, each at format 1.21.120 with its own id (F15)", () => {
    assert.deepEqual(jsonFiles(join(BP, "items")), Object.keys(ITEMS).map((f) => `${f}.json`).sort());
    for (const [f, [id]] of Object.entries(ITEMS)) {
        const j = itemFile(f);
        assert.equal(j.format_version, "1.21.120", f);
        assert.deepEqual(Object.keys(j), ["format_version", "minecraft:item"], f);
        assert.equal(j["minecraft:item"].description.identifier, id, f);
        assert.equal(`filmcam:${f}`, id, `${f}: the file is named after the id`);
    }
});

test("items: names, stacks, menu categories, item buttons and block placers as §1 says", () => {
    for (const [f, [id, name, category, stack, interact, placer]] of Object.entries(ITEMS)) {
        const it = itemFile(f)["minecraft:item"], c = it.components;
        assert.deepEqual(it.description.menu_category, { category }, `${f} menu_category`);
        assert.deepEqual(c["minecraft:display_name"], { value: name }, `${f} display_name`);
        assert.equal(c["minecraft:max_stack_size"], stack, `${f} max_stack_size`);
        assert.equal(c["minecraft:interact_button"], interact, `${f} interact_button`);
        assert.deepEqual(c["minecraft:block_placer"], placer ? { block: id, replace_block_item: true } : undefined, `${f} block_placer`);
        for (const k of Object.keys(c)) assert.ok(ITEM_COMPONENTS.has(k), `${f}: unplanned component ${k}`);
    }
    // §1: the camera has no use_modifiers and no cooldown (every tap goes to the press router as it comes)
    const cam = itemFile("camera")["minecraft:item"].components;
    assert.ok(!("minecraft:use_modifiers" in cam) && !("minecraft:cooldown" in cam));
    // decision 12: four snapshot ids, one name
    const snaps = Object.entries(ITEMS).filter(([f]) => f.startsWith("snapshot_"));
    assert.equal(snaps.length, 4);
    assert.ok(snaps.every(([, v]) => v[1] === "Snapshot"));
});

test("items: every display name and item button exists in all three lang files (the handbook's button is vanilla)", () => {
    const langs = LANGS.map((code) => [code, readLang(join(RP, "texts", `${code}.lang`))]);
    for (const [f] of Object.entries(ITEMS)) {
        const c = itemFile(f)["minecraft:item"].components;
        const button = c["minecraft:interact_button"];
        const keys = [c["minecraft:display_name"].value, ...(button?.startsWith("filmcam.") ? [button] : [])];
        for (const [code, lang] of langs) for (const k of keys) assert.ok(lang.get(k), `${code}: ${f} needs ${k}`);
        if (button && !button.startsWith("filmcam.")) assert.equal(f, "handbook", `${f}: a vanilla button key`);
    }
    for (const [, lang] of langs) assert.ok(!lang.has("action.interact.read"), "the handbook uses the vanilla key, not an add-on copy");
});

test("items: the handbook's button key action.interact.read is a vanilla key", { skip: !existsSync(VANILLA_EN) && "no vanilla lang (tests/e2e/.data-1.26.70.3; run tests/e2e/run.sh once)" }, () => {
    assert.equal(readLang(VANILLA_EN).get("action.interact.read"), "Read");
});

test("items: icons are exactly the contract's item atlas keys (filmcam_<file>)", () => {
    const icons = Object.keys(ITEMS).map((f) => itemFile(f)["minecraft:item"].components["minecraft:icon"]);
    assert.deepEqual([...icons].sort(), [...ICON_KEYS].sort());
    for (const f of Object.keys(ITEMS)) assert.equal(itemFile(f)["minecraft:item"].components["minecraft:icon"], `filmcam_${f}`);
    // the handbook pages and the settings page point at the same files (core/guide_content.js ICON, settings OPTIONS)
    const paths = new Set(ICON_KEYS.map((k) => `textures/items/filmcam/${k.slice("filmcam_".length)}`));
    const used = [...Object.values(ICON), ...OPTIONS.map((o) => o.icon)].filter((p) => p && p.includes("/filmcam/"));
    assert.ok(used.length >= 4);
    for (const p of used) assert.ok(paths.has(p), `${p}: not one of the item textures`);
});

test("items: the item atlas exists and maps every icon key to textures/items/filmcam/<name>, a 16×16 RGBA PNG", () => {
    const data = requiredAtlas("textures/item_texture.json", "atlas.items");
    for (const k of ICON_KEYS) {
        const path = `textures/items/filmcam/${k.slice("filmcam_".length)}`;
        assert.deepEqual(atlasPaths(data[k]), [path], `item_texture.json ${k}: not in our atlas (an item without it shows no icon)`);
        texture16(path);
    }
});

test("items: the ids the core modules use are our items", () => {
    const ids = new Set(Object.values(ITEMS).map((v) => v[0]));
    const used = [press.ITEM_CAMERA, press.ITEM_EXPOSED, press.ITEM_HANDBOOK, ...press.SNAPSHOT_IDS, ...Object.values(codec.SNAPSHOT_IDS),
        darkroom.EXPOSED_FILM, press.BLOCK_TABLE, press.BLOCK_FRAME, frames.FRAME_BLOCK];
    for (const c of darkroom.COSTS) for (const s of c.slots) for (const i of s.ids) if (i.startsWith("filmcam:")) used.push(i);
    assert.ok(used.includes("filmcam:night_developer") && used.includes("filmcam:ir_developer"), "the darkroom costs name the developers");
    for (const id of used) assert.ok(ids.has(id), `${id}: no such item`);
    assert.deepEqual([...press.SNAPSHOT_IDS].sort(), Object.values(codec.SNAPSHOT_IDS).sort());
});

// ── blocks ─────────────────────────────────────────────────────────────────────
test("blocks: exactly the table and the frame, at format 1.21.100, named by the items' lang keys (F15)", () => {
    assert.deepEqual(jsonFiles(join(BP, "blocks")), ["darkroom_table.json", "photo_frame.json"]);
    for (const [j, id, name] of [[table(), "filmcam:darkroom_table", "DarkroomTable"], [frame(), "filmcam:photo_frame", "PhotoFrame"]]) {
        assert.equal(j.format_version, "1.21.100", id);
        assert.equal(j["minecraft:block"].description.identifier, id);
        assert.equal(j["minecraft:block"].components["minecraft:display_name"], name, `${id}: the block's name = its item's`);
    }
});

test("darkroom table: a full cube with \"*\"/up/down material instances, safelight 3, map colour #7A2A2A, 2.5 s, no state", () => {
    const b = table()["minecraft:block"], c = b.components;
    assert.equal(c["minecraft:geometry"], "minecraft:geometry.full_block");
    // S1: "*" instead of a "side" instance (the "side" name is unverified)
    assert.deepEqual(c["minecraft:material_instances"], {
        "*": { texture: "filmcam_dt_side", render_method: "opaque" },
        up: { texture: "filmcam_dt_top", render_method: "opaque" },
        down: { texture: "filmcam_dt_bottom", render_method: "opaque" },
    });
    assert.equal(c["minecraft:light_emission"], 3);
    assert.equal(c["minecraft:map_color"], "#7A2A2A");
    assert.deepEqual(c["minecraft:destructible_by_mining"], { seconds_to_destroy: 2.5 });
    assert.equal(b.description.states, undefined, "no state");
    assert.equal(b.permutations, undefined);
    assert.deepEqual(customComponents(table()), [], "no custom component: taps go through the world before-event (S8, F28)");
});

test("photo frame: block_face placement on side faces, int state filmcam:pic 0..4, a thin plate that can't be pushed or blown up", () => {
    const b = frame()["minecraft:block"], c = b.components;
    assert.deepEqual(b.description.traits, { "minecraft:placement_position": { enabled_states: ["minecraft:block_face"] } });
    assert.deepEqual(c["minecraft:placement_filter"], { conditions: [{ allowed_faces: ["side"] }] });
    assert.deepEqual(b.description.states, { "filmcam:pic": { values: { min: 0, max: 4 } } });
    assert.equal(c["minecraft:geometry"], "geometry.filmcam.photo_frame");
    assert.equal(c["minecraft:collision_box"], false);
    assert.deepEqual(c["minecraft:selection_box"], { origin: [-7, 1, 7], size: [14, 14, 1] });
    assert.equal(c["minecraft:light_dampening"], 0);
    assert.equal(c["minecraft:destructible_by_explosion"], false);
    assert.deepEqual(c["minecraft:movable"], { movement_type: "immovable" });
    assert.deepEqual(c["minecraft:destructible_by_mining"], { seconds_to_destroy: 0.3 });
    assert.ok(!("minecraft:replaceable" in c), "onBreak doesn't fire for replaceable blocks");
    assert.deepEqual(c["minecraft:material_instances"], {
        "*": { texture: "filmcam_pf_border", render_method: "alpha_test" },
        picture: { texture: "filmcam_pf_empty", render_method: "alpha_test" },
    });
});

test("photo frame: 20 permutations = 4 faces × 5 pics, each rotated (north 0, west 90, south 180, east 270) with its picture", () => {
    const perms = frame()["minecraft:block"].permutations;
    assert.equal(perms.length, 20);
    const seen = new Set();
    for (const p of perms) {
        const k = parseCondition(p.condition);
        assert.ok(k, `condition not in the expected form: ${p.condition}`);
        assert.ok(k.face in FACE_ROTATION && k.pic >= 0 && k.pic <= 4, p.condition);
        const key = `${k.face}/${k.pic}`;
        assert.ok(!seen.has(key), `duplicate ${key}`);
        seen.add(key);
        assert.deepEqual(Object.keys(p.components).sort(), ["minecraft:material_instances", "minecraft:transformation"]);
        assert.deepEqual(p.components["minecraft:transformation"], { rotation: [0, FACE_ROTATION[k.face], 0] }, key);
        assert.deepEqual(p.components["minecraft:material_instances"], {
            "*": { texture: "filmcam_pf_border", render_method: "alpha_test" },
            picture: { texture: `filmcam_pf_${PICS[k.pic]}`, render_method: "alpha_test" },
        }, key);
    }
    assert.equal(seen.size, 20);
});

test("photo frame: the pic order matches core/frames.js (0 empty, then the processes) and its clamp to 0..4", () => {
    assert.equal(frames.PIC_EMPTY, 0);
    assert.equal(frames.PIC_MAX, PICS.length - 1);
    for (const [process, pic] of Object.entries(frames.PIC_OF_PROCESS)) assert.equal(PICS[pic], process, process);
    assert.deepEqual(Object.keys(frames.PIC_OF_PROCESS).sort(), Object.keys(codec.SNAPSHOT_IDS).sort());
});

test("the block textures are exactly the contract's terrain keys", () => {
    const used = new Set();
    for (const blk of [table(), frame()]) for (const m of materialInstances(blk)) used.add(m.texture);
    assert.deepEqual([...used].sort(), Object.keys(TERRAIN).sort());
});

test("the terrain atlas exists and maps every block texture key to textures/blocks/filmcam/<file>, a 16×16 RGBA PNG; alpha_test ones have binary alpha", () => {
    const data = requiredAtlas("textures/terrain_texture.json", "atlas.terrain");
    const alphaTest = new Set();
    for (const blk of [table(), frame()]) for (const m of materialInstances(blk)) if (m.render_method === "alpha_test") alphaTest.add(m.texture);
    assert.ok(alphaTest.size >= 6, "the frame's border and five pictures use alpha_test");
    for (const [k, file] of Object.entries(TERRAIN)) {
        const path = `textures/blocks/filmcam/${file}`;
        assert.deepEqual(atlasPaths(data[k]), [path], `terrain_texture.json ${k}: not in our atlas (the block would render the missing texture)`);
        const tex = texture16(path);
        if (!alphaTest.has(k)) continue;
        const soft = [];
        for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (tex.alpha(x, y) % 255 !== 0) soft.push(`${x},${y}=${tex.alpha(x, y)}`);
        assert.deepEqual(soft, [], `${file}: alpha_test needs alpha 0 or 255 only`);
    }
});

test("photo frame textures: the north face shows pixels 1..14 of photo_frame_<pic>; its outer ring is opaque and the same in all five", () => {
    // contract: the geometry maps the picture face to uv [1,1] size [14,14], so each picture draws the wooden ring inside
    // that area; a hole there (alpha_test) or a ring that differs per picture would show on the wall
    const ring = (tex) => {
        const out = [];
        for (let y = 1; y <= 14; y++) for (let x = 1; x <= 14; x++) if (x === 1 || x === 14 || y === 1 || y === 14) out.push(tex.px(x, y));
        return out;
    };
    const rings = PICS.map((pic) => [pic, ring(texture16(`textures/blocks/filmcam/photo_frame_${pic}`))]);
    for (const [pic, r] of rings) {
        assert.equal(r.length, 52);
        assert.ok(r.every((p) => p[3] === 255), `photo_frame_${pic}: the ring at pixels 1..14 must be opaque`);
        assert.deepEqual(r, rings[0][1], `photo_frame_${pic}: the ring differs from photo_frame_${rings[0][0]}`);
    }
});

// ── the custom component (F16) ────────────────────────────────────────────────
test("the frame's custom component is exactly what engine/blocks.js registers, with onBreak only and no side effects", () => {
    /** @type {Record<string, any>} */
    const reg = {};
    const names = registerBlockComponents({ registerCustomComponent: (n, c) => { reg[n] = c; } });
    assert.deepEqual(names, [PHOTO_FRAME_COMPONENT]);
    assert.ok(REGISTERED_BLOCK_COMPONENTS.includes(PHOTO_FRAME_COMPONENT));
    const named = [...new Set([...customComponents(table()), ...customComponents(frame())])].sort();
    assert.deepEqual(named, Object.keys(reg).sort(), "every custom component a block names is registered (else the block fails to load, F16)");
    assert.deepEqual(frame()["minecraft:block"].components[PHOTO_FRAME_COMPONENT], {});
    assert.deepEqual(Object.keys(reg[PHOTO_FRAME_COMPONENT]), ["onBreak"], "onBreak only (S8: taps reach the world before-event)");
    // the stub touches nothing: an event whose every access throws passes through silently
    const trap = new Proxy({}, { get: (_, k) => { throw new Error(`stub read e.${String(k)}`); } });
    assert.doesNotThrow(() => reg[PHOTO_FRAME_COMPONENT].onBreak(trap, { params: {} }));
    // with a handler (P5): it is called, and its error is logged instead of escaping into the engine
    const calls = [], logs = [];
    const reg2 = {};
    registerBlockComponents({ registerCustomComponent: (n, c) => { reg2[n] = c; } }, {
        frameBreak: (e) => { calls.push(e); throw new Error("boom"); }, log: (m) => logs.push(m),
    });
    assert.doesNotThrow(() => reg2[PHOTO_FRAME_COMPONENT].onBreak({ id: 1 }, { params: {} }));
    assert.deepEqual(calls, [{ id: 1 }]);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /boom/);
    // with an error handler (main.js passes ctx.error: recorded, so the E2E fails the test), the failure goes there
    const errs = [], logs3 = [];
    const reg3 = {};
    registerBlockComponents({ registerCustomComponent: (n, c) => { reg3[n] = c; } }, {
        frameBreak: () => { throw new Error("D's onBreak"); }, log: (m) => logs3.push(m), error: (w, e) => errs.push([w, String(e)]),
    });
    assert.doesNotThrow(() => reg3[PHOTO_FRAME_COMPONENT].onBreak({ id: 2 }, { params: {} }));
    assert.deepEqual(errs, [["frames.onBreak", "Error: D's onBreak"]]);
    assert.deepEqual(logs3, []);
    const main = readFileSync(join(BP, "scripts/main.js"), "utf8");
    assert.match(main, /error: \(where, err\) => ctx\.error\(where, err\)/, "main.js routes onBreak failures to ctx.error");
});

test("main.js registers the block components first in startup, in their own try/catch, before the commands", () => {
    const src = readFileSync(join(BP, "scripts/main.js"), "utf8");
    const subs = [...src.matchAll(/system\.beforeEvents\.startup\.subscribe\(/g)];
    assert.equal(subs.length, 1, "one startup subscriber (its order is the registration order)");
    const body = src.slice(subs[0].index);
    const reg = body.indexOf("registerBlockComponents(ev.blockComponentRegistry"), cmd = body.indexOf("registerCommands(");
    assert.ok(reg > 0 && cmd > reg, "registerBlockComponents comes before registerCommands");
    const head = body.slice(0, reg);
    assert.match(head, /=>\s*\{\s*try\s*\{\s*$/, "nothing runs before it, and it sits in its own try");
    assert.match(body.slice(reg, cmd), /\}\s*catch\s*\(/, "its try is closed by a catch before the commands");
    assert.match(src, /import \{ registerBlockComponents \} from "\.\/engine\/blocks\.js";/);
});

test("engine/blocks.js is typechecked (a root file of tsconfig.json's program) and imports nothing", () => {
    const program = typescript.parseJsonConfigFileContent(readJson(join(ROOT, "tsconfig.json")), typescript.sys, ROOT);
    assert.ok(program.fileNames.some((f) => f.endsWith("/src/behavior_pack/scripts/engine/blocks.js")), "tsc checks it");
    const src = readFileSync(join(BP, "scripts/engine/blocks.js"), "utf8");
    assert.ok(!/^\s*import\s/m.test(src), "no imports: the registry comes in as a parameter");
});

// ── resource pack: geometry and blocks.json ───────────────────────────────────
test("frame geometry: one 14×14×1 cube against the south edge, the north face shows the picture instance (contract UVs)", () => {
    const p = join(RP, "models/blocks/filmcam/photo_frame.geo.json");
    const geos = readJson(p)["minecraft:geometry"];
    assert.equal(geos.length, 1);
    const g = geos[0];
    assert.equal(g.description.identifier, "geometry.filmcam.photo_frame");
    assert.equal(g.description.texture_width, 16);
    assert.equal(g.description.texture_height, 16);
    const cubes = g.bones.flatMap((b) => b.cubes ?? []);
    assert.equal(cubes.length, 1);
    const [cube] = cubes;
    assert.deepEqual(cube.origin, [-7, 1, 7]);
    assert.deepEqual(cube.size, [14, 14, 1]);
    // The selection box is the plate itself, defined once for rotation 0 (the permutations carry no selection_box, see
    // the 20-permutation test). ASSUMPTION, not yet a verified fact: the permutation's minecraft:transformation turns
    // the selection box with the geometry (Bedrock Wiki, block components: the transformation "determines the
    // transformation of the block's geometry, collision box and selection box"). Every stage-1 check used north frames
    // only. Headless check: the E2E test "content: the table and a frame on each wall face …" casts a ray at the plate
    // of a west/south/east frame (BDS); the client's tap box is the retail walk's (R1/P9: hang and take on a west and
    // an east frame). If it does not turn, tools/gen-content.mjs must put a per-face selection_box into the
    // permutations (west → origin [7,1,-7] size [1,14,14], …) and this test must pin them.
    const sel = frame()["minecraft:block"].components["minecraft:selection_box"];
    assert.deepEqual([sel.origin, sel.size], [cube.origin, cube.size]);
    assert.deepEqual(cube.uv, {
        north: { uv: [1, 1], uv_size: [14, 14], material_instance: "picture" },
        south: { uv: [1, 1], uv_size: [14, 14] },
        east: { uv: [0, 1], uv_size: [1, 14] },
        west: { uv: [0, 1], uv_size: [1, 14] },
        up: { uv: [1, 0], uv_size: [14, 1] },
        down: { uv: [1, 15], uv_size: [14, 1] },
    });
    // inside the cell: x, z in [-8, 8], y in [0, 16]
    for (const [a, lo, hi] of [[0, -8, 8], [1, 0, 16], [2, -8, 8]]) assert.ok(cube.origin[a] >= lo && cube.origin[a] + cube.size[a] <= hi, `axis ${a}`);
});

test("blocks.json: sounds only (wood for the table, the item-frame group for the frame); textures come from material_instances", () => {
    const j = readJson(join(RP, "blocks.json"));
    assert.deepEqual(j, {
        format_version: [1, 1, 0],
        "filmcam:darkroom_table": { sound: "wood" },
        "filmcam:photo_frame": { sound: "itemframe" },
    });
});

// ── the generator ──────────────────────────────────────────────────────────────
test("the committed content equals tools/gen-content.mjs output, and nothing in items/blocks/recipes is hand-made", () => {
    const files = generate();
    assert.equal(files.size, 12 + 2 + 7 + 2);
    for (const [rel, body] of files) {
        const p = join(ROOT, rel);
        assert.ok(existsSync(p), `${rel} missing: run node tools/gen-content.mjs`);
        assert.equal(readFileSync(p, "utf8"), body, `${rel} differs from the generator: run node tools/gen-content.mjs`);
    }
    for (const dir of OWNED_DIRS) for (const f of jsonFiles(join(ROOT, dir))) assert.ok(files.has(`${dir}/${f}`), `${dir}/${f} is not generated`);
    // deterministic
    const again = generate();
    assert.deepEqual([...again], [...files]);
});
