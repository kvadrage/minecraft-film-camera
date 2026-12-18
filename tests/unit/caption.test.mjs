// src/behavior_pack/scripts/core/caption.js — run: node --test tests/unit/caption.test.mjs
// Spec §9 (text tier: who, when, where — coordinates only while captionCoords is on, decision 15 — mode, zoom,
// process, 'In the picture'), §13 (caption keys; counts as 'Label: N' / 'Name ×N'; pixel-font glyphs only), §1 lore.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    CAPTION_KEYS, TOD_KEYS, MODE_KEYS, PROCESS_KEYS, DIMENSION_KEYS, BIOME_NAME_OF, BIOME_EN, IN_MAX,
    partOfDay, dimensionName, biomeKey, biomeName, modeName, processName, zoomText, countLabel, coordsText, inPicture,
    shortCaption, dayLine, showsCoords, captionLines, captionCard, snapshotLore, captionLangKeys,
} from "../../src/behavior_pack/scripts/core/caption.js";
import { isPixelGlyph, NBSP } from "../../src/behavior_pack/scripts/text.js";
import * as guide from "../../src/behavior_pack/scripts/core/guide_content.js";
import { defaults } from "../../src/behavior_pack/scripts/core/settings.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The vanilla biome ids' typings (a transitive dev dependency: may be absent; the coverage test then says so). */
const BIOME_DTS = join(ROOT, "node_modules/@minecraft/vanilla-data/lib/mojang-biome.d.ts");

// ── a tiny client: renders a RawMessage with English templates ────────────────────────────────────────────────────

const EN = {
    "filmcam.msg.caption.by": "Photographer: %s",
    "filmcam.msg.caption.day": "Day: %s ∙ %s",
    "filmcam.msg.caption.where": "Where: %s ∙ %s",
    "filmcam.msg.caption.coords": "Coordinates: %s",
    "filmcam.msg.caption.in": "In the picture: %s",
    "filmcam.msg.caption.tod.morning": "morning",
    "filmcam.msg.caption.tod.day": "daytime",
    "filmcam.msg.caption.tod.evening": "evening",
    "filmcam.msg.caption.tod.night": "night",
    "filmcam.mode.plain": "Plain view",
    "filmcam.mode.night": "Night view",
    "filmcam.mode.thermal": "Thermal view",
    "filmcam.process.bw": "Black & White",
    "filmcam.process.color": "Full color",
    "filmcam.process.night": "Night enhancement",
    "filmcam.process.ir": "Infrared",
    "filmcam.process.negative": "Negative",
    "dimension.dimensionName0": "Overworld",
    "dimension.dimensionName1": "Nether",
    "dimension.dimensionName2": "The End",
    "entity.sheep.name": "Sheep",
    "entity.cow.name": "Cow",
    "tile.stone.stone.name": "Stone",
    "tile.grass.name": "Grass Block",
    ...Object.fromEntries(Object.entries(BIOME_EN).map(([s, n]) => [`filmcam.biome.${s}`, n])),
};

/** @param {any} m @returns {string} */
function render(m) {
    if (typeof m === "string") return m;
    if (m.rawtext) return m.rawtext.map(render).join("");
    if (m.text !== undefined) return m.text;
    if (m.translate !== undefined) {
        const tpl = EN[m.translate] ?? m.translate;
        const args = m.with ? m.with.rawtext.map(render) : [];
        let i = 0;
        return tpl.replace(/%s/g, () => args[i++] ?? "");
    }
    throw new Error(`not a RawMessage: ${JSON.stringify(m)}`);
}
/** Every literal text and every translate key in a RawMessage. */
function walk(m, texts = [], keys = []) {
    if (typeof m === "string") texts.push(m);
    else if (m.rawtext) m.rawtext.forEach((p) => walk(p, texts, keys));
    else if (m.text !== undefined) texts.push(m.text);
    else if (m.translate !== undefined) {
        keys.push(m.translate);
        if (m.with) m.with.rawtext.forEach((p) => walk(p, texts, keys));
    }
    return { texts, keys };
}

function header(over = {}) {
    return {
        v: 1, w: 80, h: 60, pal: 1, mode: "night", zoom: 2, vfov: 38.59, tele: 0, dim: "minecraft:overworld", biome: "minecraft:birch_forest",
        tod: 13250, day: 42, moon: 3, wx: "rain", uw: 0, eye: [123.45, 71.62, -845.3], yaw: -123.4, pitch: 12.5,
        by: "Steve", byId: "-4294967295", at: 1234567, tick: 1234567, reach: 96,
        top: [["tile.stone.stone.name", 1200], ["tile.grass.name", 900]],
        mobs: [["entity.sheep.name", 3], ["entity.cow.name", 1]], who: [["Alex", 12]], ms: 1432, av: "0.1.0",
        ...over,
    };
}
const ON = { ...defaults(), captionCoords: true };
const OFF = defaults();

// ── the card ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("caption card with coordinates off (the default): who, when, where (dimension ∙ biome), what, in the picture", () => {
    assert.equal(OFF.captionCoords, false, "decision 15: off by default");
    const out = captionLines(header(), { process: "color", settings: OFF }).map(render);
    assert.deepEqual(out, [
        "Photographer: Steve",
        "Day: 42 ∙ evening",
        "Where: Overworld ∙ Birch Forest",
        `Full color${NBSP}∙ Night view${NBSP}∙ 2×`,
        `In the picture: Alex, Sheep${NBSP}×3, Cow, Stone, Grass Block`,
    ]);
    assert.ok(!out.join("\n").includes("123"), "no coordinates anywhere");
    assert.deepEqual(captionLines(header(), { process: "color" }).map(render), out, "no settings = off");
});

test("coordinates appear ONLY while captionCoords is exactly true (decision 15), floored, after the where line", () => {
    const out = captionLines(header(), { process: "bw", settings: ON }).map(render);
    assert.deepEqual(out.slice(2, 4), ["Where: Overworld ∙ Birch Forest", "Coordinates: 123 71 -846"]);
    for (const s of [{ captionCoords: "true" }, { captionCoords: 1 }, { captionCoords: false }, null, undefined, "on", true]) {
        assert.ok(!captionLines(header(), { process: "bw", settings: s }).map(render).some((l) => l.startsWith("Coordinates")), JSON.stringify(s));
    }
    assert.equal(showsCoords(ON), true);
    assert.equal(showsCoords(OFF), false);
    // an eye that isn't three numbers shows nothing, even with the setting on
    for (const eye of [undefined, [1, 2], [1, "2", 3], [1, NaN, 3], "1 2 3", null]) {
        assert.ok(!captionLines(header({ eye }), { settings: ON }).map(render).some((l) => l.startsWith("Coordinates")), JSON.stringify(eye));
    }
    assert.equal(coordsText({ x: -0.5, y: 64, z: 10.99 }), "-1 64 10");
    assert.equal(coordsText([-0.2, 0, 0.2]), "-1 0 0");
    assert.equal(coordsText([0.4, -0, 0]), "0 0 0", "no -0");
});

test("the card as one RawMessage: lines joined with §r\\n (colours never carry over)", () => {
    const card = captionCard(header(), { process: "ir", settings: ON });
    const text = render(card);
    assert.equal(text.split("§r\n").length, 6);
    assert.ok(text.startsWith("Photographer: Steve§r\nDay: 42 ∙ evening"));
});

test("missing data drops its line; an empty or broken header still gives where + mode ∙ zoom, never a throw", () => {
    // the card's process ∙ mode ∙ zoom line: U+00A0 before "∙" (a wrap never starts a line with it); the lore keeps " ∙ "
    assert.deepEqual(captionLines({}).map(render), ["Where: Overworld ∙ —", `Plain view${NBSP}∙ 1×`]);
    assert.deepEqual(captionLines(/** @type {any} */ (null)).map(render), ["Where: Overworld ∙ —", `Plain view${NBSP}∙ 1×`]);
    const noTod = captionLines(header({ tod: undefined, top: [], mobs: [], who: [] }), { process: "bw" }).map(render);
    assert.deepEqual(noTod, ["Photographer: Steve", "Where: Overworld ∙ Birch Forest", `Black & White${NBSP}∙ Night view${NBSP}∙ 2×`]);
    assert.equal(dayLine({ day: 3 }), undefined);
    assert.equal(dayLine({ tod: 3 }), undefined);
    const junk = header({ by: 7, mode: "xray", zoom: -3, top: "stone", mobs: [null, 5, ["entity.cow.name", "x"]], who: [{}] });
    assert.deepEqual(captionLines(junk, { process: "sepia" }).map(render), [
        "Day: 42 ∙ evening", "Where: Overworld ∙ Birch Forest", `Plain view${NBSP}∙ 1×`, "In the picture: Cow",
    ]);
});

test("parts of the day: morning 23000–4000, day 4000–11000, evening 11000–13500, night 13500–23000", () => {
    const cases = [[0, "morning"], [3999, "morning"], [4000, "day"], [6000, "day"], [10999, "day"], [11000, "evening"],
        [13499, "evening"], [13500, "night"], [18000, "night"], [22999, "night"], [23000, "morning"], [23999, "morning"],
        [24000 + 6000, "day"], [-1000, "morning"], [-6000, "night"]];
    for (const [t, want] of cases) assert.equal(partOfDay(t), want, `tod ${t}`);
    for (const p of ["morning", "day", "evening", "night"]) assert.ok(Object.values(TOD_KEYS).includes(`filmcam.msg.caption.tod.${p}`));
    assert.equal(render(dayLine({ day: 7.9, tod: 6000 })), "Day: 7 ∙ daytime", "a whole day number");
});

test("where: the game's own dimension names; Bedrock biome ids by their modern names; unknown ids as text", () => {
    assert.deepEqual(DIMENSION_KEYS, {
        "minecraft:overworld": "dimension.dimensionName0", "minecraft:nether": "dimension.dimensionName1", "minecraft:the_end": "dimension.dimensionName2",
    });
    assert.equal(render(dimensionName("minecraft:nether")), "Nether");
    assert.equal(render(dimensionName("the_end")), "The End");
    assert.equal(render(dimensionName("mypack:moon")), "moon");
    assert.equal(render(dimensionName(undefined)), "Overworld");
    assert.equal(render(biomeName("minecraft:hell")), "Nether Wastes");
    assert.equal(render(biomeName("roofed_forest_mutated")), "Dark Forest");
    assert.equal(render(biomeName("minecraft:mesa_bryce")), "Eroded Badlands");
    assert.equal(render(biomeName("minecraft:cherry_grove")), "Cherry Grove");
    // the deep oceans are biomes of their own (not legacy variants): their own names, never folded into the shallow ones
    for (const [id, want] of [["deep_ocean", "Deep Ocean"], ["deep_cold_ocean", "Deep Cold Ocean"],
        ["deep_lukewarm_ocean", "Deep Lukewarm Ocean"], ["deep_warm_ocean", "Deep Warm Ocean"], ["deep_frozen_ocean", "Deep Frozen Ocean"]]) {
        assert.equal(render(biomeName(`minecraft:${id}`)), want, id);
        assert.equal(biomeKey(id), `filmcam.biome.${id}`);
        assert.notEqual(biomeKey(id), biomeKey(id.replace("deep_", "")), `${id} is not its shallow ocean`);
    }
    assert.equal(render(biomeName("minecraft:legacy_frozen_ocean")), "Frozen Ocean", "a legacy id keeps its base name");
    assert.equal(render(biomeName("mypack:glowing_marsh")), "glowing marsh");
    assert.equal(render(biomeName("")), "—");
    assert.equal(biomeKey("minecraft:toString"), undefined, "own properties only");
    assert.equal(biomeKey("minecraft:plains"), "filmcam.biome.plains");
    const nether = captionLines(header({ dim: "minecraft:nether", biome: "minecraft:soulsand_valley" })).map(render);
    assert.ok(nether.includes("Where: Nether ∙ Soul Sand Valley"));
});

test("every vanilla biome id (@minecraft/vanilla-data MinecraftBiomeTypes) has a name",
    { skip: existsSync(BIOME_DTS) ? false : "no @minecraft/vanilla-data typings in node_modules (transitive dependency)" }, () => {
        const ids = [...new Set([...readFileSync(BIOME_DTS, "utf8").matchAll(/"minecraft:([a-z_]+)"/g)].map((m) => m[1]))];
        assert.ok(ids.length >= 80, `${ids.length} ids`);
        assert.deepEqual(ids.filter((id) => !Object.prototype.hasOwnProperty.call(BIOME_NAME_OF, id)), []);
    });

test("every biome name is used and English", () => {
    const used = new Set(Object.values(BIOME_NAME_OF));
    assert.deepEqual([...used].filter((s) => !Object.prototype.hasOwnProperty.call(BIOME_EN, s)), [], "every suffix has a name");
    assert.deepEqual(Object.keys(BIOME_EN).filter((s) => !used.has(s)), [], "no unused names");
    for (const [s, n] of Object.entries(BIOME_EN)) {
        assert.match(s, /^[a-z_]+$/);
        assert.equal(n, n.trim());
        assert.deepEqual([...n].filter((ch) => !isPixelGlyph(ch)), [], s);
    }
});

test("in the picture: players, then mobs ('Name ×N' only for N > 1, no-break space), then blocks without counts; at most 8", () => {
    const parts = inPicture(header()).map(render);
    assert.deepEqual(parts, ["Alex", `Sheep${NBSP}×3`, "Cow", "Stone", "Grass Block"]);
    // §13 count rule: a number never stands before a counted noun
    for (const p of parts) assert.ok(!/^\d/.test(p), p);
    assert.equal(render(countLabel("Cow", 1)), "Cow");
    assert.equal(render(countLabel("Cow", 2.7)), `Cow${NBSP}×2`);
    assert.equal(render(countLabel({ translate: "entity.cow.name" }, 0)), "Cow");
    const crowd = header({
        who: Array.from({ length: 5 }, (_, i) => [`P${i}`, 9]),
        mobs: Array.from({ length: 5 }, (_, i) => [`entity.m${i}.name`, 2]),
    });
    const list = inPicture(crowd);
    assert.equal(IN_MAX, 8);
    assert.equal(list.length, 8);
    assert.deepEqual(list.slice(0, 5).map(render), ["P0", "P1", "P2", "P3", "P4"]);
    assert.equal(inPicture(crowd, 2).length, 2);
    // tolerated entry shapes
    assert.deepEqual(inPicture({ who: ["Bob", { name: "Ann" }], mobs: [{ key: "entity.cow.name", n: 4 }], top: ["tile.stone.stone.name"] }).map(render),
        ["Bob", "Ann", `Cow${NBSP}×4`, "Stone"]);
    assert.deepEqual(inPicture({}), []);
    assert.ok(!captionLines(header({ top: [], mobs: [], who: [] })).map(render).some((l) => l.startsWith("In the picture")), "no empty list line");
});

test("mode, zoom and process names", () => {
    assert.equal(zoomText(1), "1×");
    assert.equal(zoomText(1.5), "1.5×");
    assert.equal(zoomText(8), "8×");
    assert.equal(zoomText(undefined), "1×");
    assert.equal(zoomText(0), "1×");
    for (const z of [1, 1.5, 2, 4, 8]) assert.equal(zoomText(z), guide.zoomText(z), "the same text as the handbook");
    assert.equal(render(modeName("thermal")), "Thermal view");
    assert.equal(render(modeName("constructor")), "Plain view", "own properties only");
    assert.equal(render(processName("negative")), "Negative");
    assert.equal(processName("sepia"), undefined);
    assert.equal(render(shortCaption({ mode: "plain", zoom: 1.5 }, "night")), "Night enhancement ∙ Plain view ∙ 1.5×");
    assert.equal(render(shortCaption({ mode: "plain", zoom: 1.5 })), "Plain view ∙ 1.5×");
});

test("lore: 'process ∙ mode ∙ zoom' and 'photographer ∙ Day: N ∙ part' — never coordinates", () => {
    const lore = snapshotLore(header(), "night").map(render);
    assert.deepEqual(lore, ["Night enhancement ∙ Night view ∙ 2×", "Steve ∙ Day: 42 ∙ evening"]);
    assert.ok(!lore.join(" ").includes("123"));
    assert.deepEqual(snapshotLore(header({ by: undefined }), "bw").map(render), ["Black & White ∙ Night view ∙ 2×", "Day: 42 ∙ evening"]);
    assert.deepEqual(snapshotLore(header({ day: undefined }), "bw").map(render), ["Black & White ∙ Night view ∙ 2×", "Steve"]);
    assert.deepEqual(snapshotLore({}, "ir").map(render), ["Infrared ∙ Plain view ∙ 1×"]);
    assert.ok(snapshotLore(header(), "color").length <= 20, "setLore takes at most 20 lines");
});

test("only lang keys and language-neutral, pixel-font text: every literal is a name, a number, a separator or a glyph", () => {
    const all = [
        ...captionLines(header({ who: [["Alex", 5]] }), { process: "color", settings: ON }),
        ...snapshotLore(header(), "negative"),
        captionCard(header(), { process: "bw" }),
    ];
    const { texts, keys } = walk({ rawtext: all });
    const allowed = new Set([" ∙ ", `${NBSP}∙ `, ", ", "§r\n", "Steve", "Alex", "—"]);
    for (const t of texts) {
        assert.deepEqual([...t].filter((ch) => !isPixelGlyph(ch) && ch !== "\n"), [], JSON.stringify(t));
        assert.ok(allowed.has(t) || /^[\d.]+×$/.test(t) || /^-?\d+ -?\d+ -?\d+$/.test(t) || /^\d+$/.test(t) || /^ ×\d+$/.test(t), `literal ${JSON.stringify(t)}`);
    }
    for (const k of keys) assert.ok(k.startsWith("filmcam.") || k.startsWith("dimension.") || k.startsWith("tile.") || k.startsWith("entity."), k);
});

test("captionLangKeys lists every add-on key the captions use, with its %s count; keys agree with the handbook's", () => {
    const keys = captionLangKeys();
    assert.equal(keys["filmcam.msg.caption.by"], 1);
    assert.equal(keys["filmcam.msg.caption.day"], 2);
    assert.equal(keys["filmcam.msg.caption.where"], 2);
    assert.equal(keys["filmcam.msg.caption.coords"], 1);
    assert.equal(keys["filmcam.msg.caption.in"], 1);
    for (const k of Object.keys(keys)) assert.match(k, /^filmcam\.[a-z0-9_.]+$/);
    for (const [k, n] of Object.entries(EN)) if (k.startsWith("filmcam.")) assert.equal(keys[k], (n.match(/%s/g) ?? []).length, k);
    const { keys: used } = walk({ rawtext: [...captionLines(header(), { process: "negative", settings: ON }), ...snapshotLore(header(), "ir")] });
    for (const k of used.filter((k) => k.startsWith("filmcam."))) assert.ok(k in keys, k);
    assert.deepEqual(Object.values(CAPTION_KEYS).sort(), Object.keys(keys).filter((k) => k.startsWith("filmcam.msg.caption.") && !k.includes(".tod.")).sort());
    // the same mode and process keys as the rest of the add-on
    for (const m of Object.keys(guide.MODE_KEYS)) assert.equal(MODE_KEYS[m], guide.MODE_KEYS[m]);
    for (const p of Object.keys(guide.PROCESS_KEYS)) assert.equal(PROCESS_KEYS[p], guide.PROCESS_KEYS[p]);
    assert.equal(PROCESS_KEYS.negative, "filmcam.process.negative");
});
