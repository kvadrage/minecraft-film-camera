// Snapshot captions and lore (spec §9 text tier and Details, §13 caption keys, §1 lore; decision 15) — pure (no
// Minecraft imports). Tests: tests/unit/caption.test.mjs.
//
// Everything here is a RawMessage built from lang keys; the only literal text is language-neutral (player names,
// numbers, the "∙ " separator, "×", coordinates). Input is the frame header v1 (§6), as stored in the frame record and
// copied into the snapshot:
//   by (photographer), day (world.getDay at the shot), tod (getTimeOfDay 0..24000), dim (dimension id),
//   biome (getBiome(eye).id), eye ([x, y, z] or {x, y, z}), mode (plain | night | thermal), zoom (1 | 1.5 | 2 | 4 | 8),
//   top ([[block localizationKey, px], …]), mobs ([[entity localizationKey, count], …]), who ([[player name, px], …]).
// List entries may also be bare strings or {key|name, n} objects (tolerated, never required).
// Caption card lines (the text tier and Details):
//   Photographer: %s / Day: %s ∙ %s (morning | daytime | evening | night) / Where: %s ∙ %s (dimension ∙ biome) /
//   Coordinates: %s — ONLY while the world setting captionCoords is on (decision 15, read at viewing time) /
//   <process> ∙ <mode> ∙ <zoom> / In the picture: %s.
// Counts follow the §13 rule — a number never stands before a counted noun: 'Label: N' or 'Name ×N' (×N only for
// N > 1; a no-break space before ×). Dimension names are the game's own keys (dimension.dimensionName0/1/2, present
// in the vanilla en_US and ru_RU of 1.26.30.5 / 1.26.70.3); biomes have no vanilla lang keys, so they use the add-on's
// filmcam.biome.* keys (BIOME_EN gives the English names for the lang files); an unknown biome (custom) shows its id.

import { tr, cat, lines, NBSP } from "../text.js";

/** Caption line keys (spec §13). */
export const CAPTION_KEYS = Object.freeze({
    by: "filmcam.msg.caption.by", // Photographer: %s
    day: "filmcam.msg.caption.day", // Day: %s ∙ %s
    where: "filmcam.msg.caption.where", // Where: %s ∙ %s
    coords: "filmcam.msg.caption.coords", // Coordinates: %s
    in: "filmcam.msg.caption.in", // In the picture: %s
});

/** Parts of the day (the second %s of caption.day). */
export const TOD_KEYS = Object.freeze({
    morning: "filmcam.msg.caption.tod.morning", // morning
    day: "filmcam.msg.caption.tod.day", // daytime
    evening: "filmcam.msg.caption.tod.evening", // evening
    night: "filmcam.msg.caption.tod.night", // night
});

/** Live modes (shared with the rest of the add-on, §13). */
export const MODE_KEYS = Object.freeze({
    plain: "filmcam.mode.plain", // Plain view
    night: "filmcam.mode.night", // Night view
    thermal: "filmcam.mode.thermal", // Thermal view
});

/** Processes (§13); negative is the negatives viewer's own. */
export const PROCESS_KEYS = Object.freeze({
    bw: "filmcam.process.bw", // Black & White
    color: "filmcam.process.color", // Full color / Full colour
    night: "filmcam.process.night", // Night enhancement
    ir: "filmcam.process.ir", // Infrared
    negative: "filmcam.process.negative", // Negative
});

/** Vanilla dimension name keys (the game's own lang files). */
export const DIMENSION_KEYS = Object.freeze({
    "minecraft:overworld": "dimension.dimensionName0", // Overworld / Верхний мир
    "minecraft:nether": "dimension.dimensionName1", // Nether / Нижний мир
    "minecraft:the_end": "dimension.dimensionName2", // The End / Край
});

/** At most this many entries in 'In the picture' (players, then mobs, then blocks). */
export const IN_MAX = 8;
export const SEP = " ∙ ";
/**
 * The caption card's inline separator (Details, the text tier: a form body that wraps): U+00A0 before "∙", so a wrapped
 * line never starts with it (the lang files' rule; the retail walk read such a line as a new bullet). The lore keeps
 * SEP: a tooltip line never wraps, and v0.1.2's lore stays exactly what today's writer derives (upgrade.test.mjs).
 */
export const CARD_SEP = `${NBSP}∙ `;
export const LIST_SEP = ", ";

/**
 * Bedrock biome id (without "minecraft:") → the biome name key's suffix. Legacy variants (hills, mutated, edge,
 * legacy_frozen_ocean) share their base biome's name; the deep oceans are biomes of their own and keep their own names
 * (Deep Ocean, Deep Cold Ocean …, as the game's editor lang names them). Covers every id of @minecraft/vanilla-data
 * 1.26.60 MinecraftBiomeTypes.
 * @type {Readonly<Record<string, string>>}
 */
export const BIOME_NAME_OF = Object.freeze({
    plains: "plains", sunflower_plains: "sunflower_plains",
    desert: "desert", desert_hills: "desert", desert_mutated: "desert",
    extreme_hills: "windswept_hills", extreme_hills_edge: "windswept_hills", extreme_hills_mutated: "windswept_hills",
    extreme_hills_plus_trees: "windswept_forest", extreme_hills_plus_trees_mutated: "windswept_forest",
    forest: "forest", forest_hills: "forest", flower_forest: "flower_forest",
    birch_forest: "birch_forest", birch_forest_hills: "birch_forest",
    birch_forest_mutated: "old_growth_birch_forest", birch_forest_hills_mutated: "old_growth_birch_forest",
    roofed_forest: "dark_forest", roofed_forest_mutated: "dark_forest",
    pale_garden: "pale_garden", dappled_forest: "dappled_forest",
    taiga: "taiga", taiga_hills: "taiga", taiga_mutated: "taiga",
    cold_taiga: "snowy_taiga", cold_taiga_hills: "snowy_taiga", cold_taiga_mutated: "snowy_taiga",
    mega_taiga: "old_growth_pine_taiga", mega_taiga_hills: "old_growth_pine_taiga",
    redwood_taiga_mutated: "old_growth_spruce_taiga", redwood_taiga_hills_mutated: "old_growth_spruce_taiga",
    swampland: "swamp", swampland_mutated: "swamp", mangrove_swamp: "mangrove_swamp",
    jungle: "jungle", jungle_hills: "jungle", jungle_mutated: "jungle",
    jungle_edge: "sparse_jungle", jungle_edge_mutated: "sparse_jungle",
    bamboo_jungle: "bamboo_jungle", bamboo_jungle_hills: "bamboo_jungle",
    savanna: "savanna", savanna_plateau: "savanna",
    savanna_mutated: "windswept_savanna", savanna_plateau_mutated: "windswept_savanna",
    mesa: "badlands", mesa_plateau: "badlands", mesa_plateau_mutated: "badlands",
    mesa_plateau_stone: "wooded_badlands", mesa_plateau_stone_mutated: "wooded_badlands", mesa_bryce: "eroded_badlands",
    ice_plains: "snowy_plains", ice_mountains: "snowy_plains", ice_caves: "snowy_plains", ice_plains_spikes: "ice_spikes",
    mushroom_island: "mushroom_fields", mushroom_island_shore: "mushroom_fields",
    beach: "beach", cold_beach: "snowy_beach", stone_beach: "stony_shore",
    river: "river", frozen_river: "frozen_river",
    ocean: "ocean", deep_ocean: "deep_ocean", cold_ocean: "cold_ocean", deep_cold_ocean: "deep_cold_ocean",
    lukewarm_ocean: "lukewarm_ocean", deep_lukewarm_ocean: "deep_lukewarm_ocean", warm_ocean: "warm_ocean",
    deep_warm_ocean: "deep_warm_ocean", frozen_ocean: "frozen_ocean", deep_frozen_ocean: "deep_frozen_ocean",
    legacy_frozen_ocean: "frozen_ocean",
    meadow: "meadow", grove: "grove", snowy_slopes: "snowy_slopes", jagged_peaks: "jagged_peaks",
    frozen_peaks: "frozen_peaks", stony_peaks: "stony_peaks", cherry_grove: "cherry_grove",
    lush_caves: "lush_caves", dripstone_caves: "dripstone_caves", deep_dark: "deep_dark", sulfur_caves: "sulfur_caves",
    hell: "nether_wastes", crimson_forest: "crimson_forest", warped_forest: "warped_forest",
    soulsand_valley: "soul_sand_valley", basalt_deltas: "basalt_deltas",
    the_end: "end_islands",
});

/** Biome name suffix → English name (for en_US; the lang files hold filmcam.biome.<suffix>). @type {Readonly<Record<string, string>>} */
export const BIOME_EN = Object.freeze({
    plains: "Plains", sunflower_plains: "Sunflower Plains", desert: "Desert", windswept_hills: "Windswept Hills",
    windswept_forest: "Windswept Forest", forest: "Forest", flower_forest: "Flower Forest", birch_forest: "Birch Forest",
    old_growth_birch_forest: "Old Growth Birch Forest", dark_forest: "Dark Forest", pale_garden: "Pale Garden",
    dappled_forest: "Dappled Forest", taiga: "Taiga", snowy_taiga: "Snowy Taiga",
    old_growth_pine_taiga: "Old Growth Pine Taiga", old_growth_spruce_taiga: "Old Growth Spruce Taiga", swamp: "Swamp",
    mangrove_swamp: "Mangrove Swamp", jungle: "Jungle", sparse_jungle: "Sparse Jungle", bamboo_jungle: "Bamboo Jungle",
    savanna: "Savanna", windswept_savanna: "Windswept Savanna", badlands: "Badlands", wooded_badlands: "Wooded Badlands",
    eroded_badlands: "Eroded Badlands", snowy_plains: "Snowy Plains", ice_spikes: "Ice Spikes",
    mushroom_fields: "Mushroom Fields", beach: "Beach", snowy_beach: "Snowy Beach", stony_shore: "Stony Shore",
    river: "River", frozen_river: "Frozen River", ocean: "Ocean", cold_ocean: "Cold Ocean",
    lukewarm_ocean: "Lukewarm Ocean", warm_ocean: "Warm Ocean", frozen_ocean: "Frozen Ocean", deep_ocean: "Deep Ocean",
    deep_cold_ocean: "Deep Cold Ocean", deep_lukewarm_ocean: "Deep Lukewarm Ocean", deep_warm_ocean: "Deep Warm Ocean",
    deep_frozen_ocean: "Deep Frozen Ocean", meadow: "Meadow",
    grove: "Grove", snowy_slopes: "Snowy Slopes", jagged_peaks: "Jagged Peaks", frozen_peaks: "Frozen Peaks",
    stony_peaks: "Stony Peaks", cherry_grove: "Cherry Grove", lush_caves: "Lush Caves",
    dripstone_caves: "Dripstone Caves", deep_dark: "Deep Dark", sulfur_caves: "Sulfur Caves",
    nether_wastes: "Nether Wastes", crimson_forest: "Crimson Forest", warped_forest: "Warped Forest",
    soul_sand_valley: "Soul Sand Valley", basalt_deltas: "Basalt Deltas", end_islands: "End Islands",
});

/** @typedef {{ rawtext: any[] } | { translate: string, with?: any } | { text: string }} Raw */
/** @typedef {"morning" | "day" | "evening" | "night"} DayPart */

const hasOwn = (/** @type {object} */ o, /** @type {PropertyKey} */ k) => Object.prototype.hasOwnProperty.call(o, k);
/** @param {unknown} v @returns {v is number} */
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
/** @param {unknown} v @returns {v is string} */
const isStr = (v) => typeof v === "string" && v.length > 0;

/**
 * The part of the day of a getTimeOfDay value: morning 23000–4000 (05:00–10:00), day 4000–11000, evening
 * 11000–13500 (sunset), night 13500–23000. Folded into one day first.
 * @param {number} tod
 * @returns {DayPart}
 */
export function partOfDay(tod) {
    const t = ((tod % 24000) + 24000) % 24000;
    if (t >= 23000 || t < 4000) return "morning";
    if (t < 11000) return "day";
    if (t < 13500) return "evening";
    return "night";
}

/** The dimension's name: the vanilla key, or the id without its namespace (custom dimensions). @param {unknown} dim @returns {Raw} */
export function dimensionName(dim) {
    const id = isStr(dim) ? dim : "minecraft:overworld";
    const full = id.includes(":") ? id : `minecraft:${id}`;
    return hasOwn(DIMENSION_KEYS, full) ? tr(DIMENSION_KEYS[/** @type {keyof typeof DIMENSION_KEYS} */ (full)]) : { text: id.replace(/^[^:]*:/, "") };
}

/**
 * The lang key of a biome id ("minecraft:cherry_grove" or "cherry_grove"), or undefined for an unknown id.
 * @param {unknown} biome
 * @returns {string | undefined}
 */
export function biomeKey(biome) {
    if (!isStr(biome)) return undefined;
    const bare = biome.startsWith("minecraft:") ? biome.slice(10) : biome;
    return hasOwn(BIOME_NAME_OF, bare) ? `filmcam.biome.${BIOME_NAME_OF[bare]}` : undefined;
}

/**
 * A biome's name: its key, else the id without the namespace and with spaces for underscores; "—" when missing.
 * @param {unknown} biome
 * @returns {Raw}
 */
export function biomeName(biome) {
    const key = biomeKey(biome);
    if (key) return tr(key);
    if (!isStr(biome)) return { text: "—" };
    return { text: biome.replace(/^[^:]*:/, "").replace(/_/g, " ") };
}

/** A mode's name (unknown → plain). @param {unknown} mode @returns {Raw} */
export function modeName(mode) {
    return tr(isStr(mode) && hasOwn(MODE_KEYS, mode) ? MODE_KEYS[/** @type {keyof typeof MODE_KEYS} */ (mode)] : MODE_KEYS.plain);
}

/** A process's name, or undefined for an unknown process. @param {unknown} process @returns {Raw | undefined} */
export function processName(process) {
    return isStr(process) && hasOwn(PROCESS_KEYS, process) ? tr(PROCESS_KEYS[/** @type {keyof typeof PROCESS_KEYS} */ (process)]) : undefined;
}

/**
 * '1.5×' — the zoom as the viewfinder shows it (language-neutral text); a missing zoom reads 1×.
 * @param {unknown} z
 * @returns {string}
 */
export function zoomText(z) {
    const r = isNum(z) && z > 0 ? Math.round(z * 100) / 100 : 1;
    return `${r}×`;
}

/**
 * 'Name ×N' for N > 1, else just the name (§13 count rule; a no-break space before ×).
 * @param {Raw | string} name
 * @param {number} n
 * @returns {Raw}
 */
export function countLabel(name, n) {
    const raw = typeof name === "string" ? { text: name } : name;
    return isNum(n) && n > 1 ? cat(raw, `${NBSP}×${Math.floor(n)}`) : raw;
}

/**
 * The exact coordinates "x y z" (each floored) of header.eye, or undefined when it isn't three finite numbers.
 * @param {unknown} eye [x, y, z] or {x, y, z}
 * @returns {string | undefined}
 */
export function coordsText(eye) {
    /** @type {unknown[]} */
    let v;
    if (Array.isArray(eye)) v = eye;
    else if (eye && typeof eye === "object") v = [/** @type {any} */ (eye).x, /** @type {any} */ (eye).y, /** @type {any} */ (eye).z];
    else return undefined;
    if (v.length !== 3 || !v.every(isNum)) return undefined;
    return v.map((c) => String(Math.floor(/** @type {number} */ (c)) + 0)).join(" ");
}

/**
 * One counter entry as [label, n]: [s, n] arrays, bare strings (n = 1) or {key|name, n} objects; anything else null.
 * @param {unknown} e
 * @returns {[string, number] | null}
 */
function entry(e) {
    if (isStr(e)) return [e, 1];
    if (Array.isArray(e) && isStr(e[0])) return [e[0], isNum(e[1]) ? e[1] : 1];
    if (e && typeof e === "object") {
        const o = /** @type {Record<string, unknown>} */ (e);
        const label = isStr(o.key) ? o.key : isStr(o.name) ? o.name : undefined;
        if (label) return [label, isNum(o.n) ? o.n : 1];
    }
    return null;
}

/** @param {unknown} list @returns {Array<[string, number]>} */
const entries = (list) => (Array.isArray(list) ? list.map(entry).filter((e) => e !== null) : []);

/**
 * 'What is in it' from the header counters, at most `max` parts: players (who; names as text), then mobs (mobs;
 * {translate: localizationKey}, 'Name ×N' when N > 1), then blocks (top; {translate: localizationKey}, no counts —
 * their numbers are pixels, not things).
 * @param {Record<string, any>} header
 * @param {number} [max]
 * @returns {Raw[]}
 */
export function inPicture(header, max = IN_MAX) {
    /** @type {Raw[]} */
    const out = [];
    for (const [name] of entries(header.who)) out.push({ text: name });
    for (const [key, n] of entries(header.mobs)) out.push(countLabel(tr(key), n));
    for (const [key] of entries(header.top)) out.push(tr(key));
    return out.slice(0, Math.max(0, max));
}

/**
 * '<process> ∙ <mode> ∙ <zoom>' (lore line 1; the process is left out when unknown or not given).
 * @param {Record<string, any>} header
 * @param {string} [process]
 * @param {string} [sep] SEP (the lore), CARD_SEP (the caption card)
 * @returns {Raw}
 */
export function shortCaption(header, process, sep = SEP) {
    const p = processName(process);
    return p ? cat(p, sep, modeName(header.mode), sep, zoomText(header.zoom)) : cat(modeName(header.mode), sep, zoomText(header.zoom));
}

/**
 * 'Day: N ∙ <part of day>' or undefined when day or tod is missing.
 * @param {Record<string, any>} header
 * @returns {Raw | undefined}
 */
export function dayLine(header) {
    if (!isNum(header.day) || !isNum(header.tod)) return undefined;
    return tr(CAPTION_KEYS.day, String(Math.floor(header.day)), tr(TOD_KEYS[partOfDay(header.tod)]));
}

/**
 * Whether captions show exact coordinates: only when the world setting captionCoords is exactly true (decision 15;
 * the caller passes the settings read at viewing time).
 * @param {unknown} settings settings values (core/settings.js) or undefined
 * @returns {boolean}
 */
export function showsCoords(settings) {
    return !!settings && typeof settings === "object" && /** @type {Record<string, unknown>} */ (settings).captionCoords === true;
}

/**
 * The caption card's lines for the text tier and Details. Lines whose data is missing are left out; the coordinates
 * line only while captionCoords is on and header.eye is valid.
 * @param {Record<string, any>} header frame header v1
 * @param {{ process?: string, settings?: unknown }} [opts] the picture's process; the world's settings values
 * @returns {Raw[]}
 */
export function captionLines(header, opts = {}) {
    const h = header && typeof header === "object" ? header : {};
    /** @type {Raw[]} */
    const out = [];
    if (isStr(h.by)) out.push(tr(CAPTION_KEYS.by, h.by));
    const day = dayLine(h);
    if (day) out.push(day);
    out.push(tr(CAPTION_KEYS.where, dimensionName(h.dim), biomeName(h.biome)));
    if (showsCoords(opts.settings)) {
        const c = coordsText(h.eye);
        if (c) out.push(tr(CAPTION_KEYS.coords, c));
    }
    out.push(shortCaption(h, opts.process, CARD_SEP));
    const parts = inPicture(h);
    if (parts.length) {
        /** @type {Array<Raw | string>} */
        const list = [];
        parts.forEach((p, i) => {
            if (i) list.push(LIST_SEP);
            list.push(p);
        });
        out.push(tr(CAPTION_KEYS.in, cat(...list)));
    }
    return out;
}

/**
 * The caption card as one RawMessage (lines joined with "§r\n", text.js lines()).
 * @param {Record<string, any>} header
 * @param {{ process?: string, settings?: unknown }} [opts]
 * @returns {Raw}
 */
export function captionCard(header, opts = {}) {
    return lines(...captionLines(header, opts));
}

/**
 * A snapshot's lore (§1): ['<process> ∙ <mode> ∙ <zoom>', '<photographer> ∙ Day: N ∙ <part>'] — RawMessage lines for
 * setLore. Never coordinates (lore travels with the item and can't follow the world setting).
 * @param {Record<string, any>} header
 * @param {string} process
 * @returns {Raw[]}
 */
export function snapshotLore(header, process) {
    const h = header && typeof header === "object" ? header : {};
    /** @type {Raw[]} */
    const out = [shortCaption(h, process)];
    const day = dayLine(h);
    if (isStr(h.by) && day) out.push(cat(h.by, SEP, day));
    else if (isStr(h.by)) out.push({ text: h.by });
    else if (day) out.push(day);
    return out;
}

/**
 * Every lang key the captions can use, with its %s count (for the lang files and their test). Vanilla keys
 * (DIMENSION_KEYS) are not listed: the game ships them.
 * @returns {Record<string, number>}
 */
export function captionLangKeys() {
    /** @type {Record<string, number>} */
    const out = {
        [CAPTION_KEYS.by]: 1, [CAPTION_KEYS.day]: 2, [CAPTION_KEYS.where]: 2, [CAPTION_KEYS.coords]: 1, [CAPTION_KEYS.in]: 1,
    };
    for (const k of [...Object.values(TOD_KEYS), ...Object.values(MODE_KEYS), ...Object.values(PROCESS_KEYS)]) out[k] = 0;
    for (const s of Object.keys(BIOME_EN)) out[`filmcam.biome.${s}`] = 0;
    return out;
}
