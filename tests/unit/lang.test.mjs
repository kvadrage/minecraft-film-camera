// Lang files, item/block names — run: npm test
// Rules from Prank Chest (skill bedrock-addon-pipeline, references/pipeline.md §5, §9), each verified in game, and the
// v0.1 spec §13 (texts) / §1 (the name-key rule). tests/unit/keys.test.mjs checks the keys the code uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isPixelGlyph, NBSP } from "../../src/behavior_pack/scripts/text.js";
import { KEY_ARGS as HANDBOOK_KEYS } from "../../src/behavior_pack/scripts/core/guide_content.js";
import { markV2, XRAY_SPAN } from "../../src/behavior_pack/scripts/core/thermal.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP = join(ROOT, "src/behavior_pack");
const TEXTS = join(ROOT, "src/resource_pack/texts");
const LANGS = JSON.parse(readFileSync(join(TEXTS, "languages.json"), "utf8"));
const NS = "filmcam";
/**
 * The vanilla lang files of the minimum and the newest test server (downloaded by tests/e2e/run.sh; not in git): the
 * classic data dir .data-<v>, else a slot's copy .data-<v>-s<N> (E2E_SLOT=N; a worktree has only those).
 */
const E2E_DIR = join(ROOT, "tests/e2e");
const VANILLA_DIRS = ["1.26.30.5", "1.26.70.3"].flatMap((v) => {
    const classic = `.data-${v}`;
    const names = existsSync(E2E_DIR) ? readdirSync(E2E_DIR).filter((n) => n === classic || (n.startsWith(`${classic}-s`) && /^\d+$/.test(n.slice(classic.length + 2)))) : [];
    const pick = names.includes(classic) ? classic : names.sort()[0];
    return pick ? [join(E2E_DIR, pick, "resource_packs/vanilla/texts")] : [];
});

/** The item and block names of decisions 1, 12 and 17 (spec §1): key = the English name with spaces removed. */
const ITEM_NAMES = ["FilmCamera", "FilmRoll", "ExposedFilm", "Snapshot", "DarkroomTable", "PhotoFrame", "NightDeveloper", "InfraredDeveloper", "CameraHandbook"];

function readLang(code) {
    const raw = readFileSync(join(TEXTS, `${code}.lang`), "utf8");
    assert.ok(!raw.startsWith("﻿"), `${code}.lang: no BOM (the first key would carry it)`);
    assert.ok(!raw.includes("\r"), `${code}.lang: LF line ends only`);
    const out = new Map();
    for (const line of raw.split("\n")) {
        if (!line.trim() || line.startsWith("##")) continue;
        const i = line.indexOf("=");
        assert.ok(i > 0, `${code}: bad line ${line}`);
        const key = line.slice(0, i);
        assert.ok(!out.has(key), `${code}: duplicate key ${key}`);
        out.set(key, line.slice(i + 1));
    }
    return out;
}

/**
 * en_GB = en_US through this spelling map (spec §13); the map runs on values only, never on keys. armor → armour since
 * the handbook names the vanilla Armor Stand (en_GB's own lang: 'Armour Stand').
 */
const SPELLING_GB = Object.freeze([[/([Cc])olor/g, "$1olour"], [/([Gg])ray/g, "$1rey"], [/([Aa])rmor/g, "$1rmour"]]);
/** @param {string} s */
function british(s) {
    return SPELLING_GB.reduce((acc, [re, to]) => acc.replace(re, /** @type {string} */ (to)), s);
}

/** A name key: no dot (FilmCamera); everything else is namespaced (filmcam.…). */
const isNameKey = (k) => !k.includes(".");

/** Keys the pack uses: "<ns>.x" string literals, plus `<ns>.x.${…}` template prefixes and "<ns>.x." prefix literals (as "<ns>.x.*"). */
function usedKeys() {
    const keys = new Set();
    const add = (k) => keys.add(k.endsWith(".") ? `${k}*` : k);
    const scan = (dir) => {
        if (!existsSync(dir)) return;
        for (const f of readdirSync(dir, { withFileTypes: true })) {
            const p = join(dir, f.name);
            if (f.isDirectory()) scan(p);
            else if (/\.(js|json)$/.test(f.name)) {
                const s = readFileSync(p, "utf8");
                for (const m of s.matchAll(new RegExp(`["'\`](${NS}\\.[a-z0-9_.]+)["'\`]`, "g"))) add(m[1]);
                for (const m of s.matchAll(new RegExp(`\`(${NS}\\.[a-z0-9_.]*)\\$\\{`, "g"))) keys.add(`${m[1]}*`);
                // `${NS}.x` in scripts (text.js exports NS)
                for (const m of s.matchAll(/`\$\{NS\}(\.[a-z0-9_.]+)`/g)) add(`${NS}${m[1]}`);
                for (const m of s.matchAll(/`\$\{NS\}(\.[a-z0-9_.]*)\$\{/g)) keys.add(`${NS}${m[1]}*`);
            }
        }
    };
    scan(BP);
    return keys;
}

/** display_name values of the pack's items and blocks. */
function displayNames() {
    const out = [];
    for (const [dir, root] of [["items", "minecraft:item"], ["blocks", "minecraft:block"]]) {
        const d = join(BP, dir);
        if (!existsSync(d)) continue;
        for (const f of readdirSync(d).filter((n) => n.endsWith(".json"))) {
            const comps = JSON.parse(readFileSync(join(d, f), "utf8"))[root]?.components ?? {};
            const dn = comps["minecraft:display_name"];
            const key = typeof dn === "string" ? dn : dn?.value;
            if (key !== undefined) out.push({ file: `${dir}/${f}`, key });
        }
    }
    return out;
}

/** The vanilla lang of one language, merged over the test servers that are present: key → value (later wins). */
function vanillaLang(code) {
    const out = new Map();
    for (const dir of VANILLA_DIRS) {
        const p = join(dir, `${code}.lang`);
        if (!existsSync(p)) continue;
        for (const line of readFileSync(p, "utf8").split("\n")) {
            const i = line.indexOf("=");
            if (i <= 0 || line.startsWith("#")) continue;
            out.set(line.slice(0, i), line.slice(i + 1).replace(/\t+#.*$/, "").trim());
        }
    }
    return out;
}
/** Every vanilla value of a language, lower case (and per test server: a name must be free in each). */
function vanillaValues(code) {
    const out = new Set();
    for (const dir of VANILLA_DIRS) {
        const p = join(dir, `${code}.lang`);
        if (!existsSync(p)) continue;
        for (const line of readFileSync(p, "utf8").split("\n")) {
            const i = line.indexOf("=");
            if (i > 0 && !line.startsWith("#")) out.add(line.slice(i + 1).replace(/\t+#.*$/, "").trim().toLowerCase());
        }
    }
    return out;
}
const hasVanilla = VANILLA_DIRS.some((d) => existsSync(join(d, "en_US.lang")));

test("languages.json lists exactly the .lang files", () => {
    const files = readdirSync(TEXTS).filter((f) => f.endsWith(".lang")).map((f) => f.slice(0, -5)).sort();
    assert.deepEqual([...LANGS].sort(), files);
    assert.deepEqual([...LANGS].sort(), ["en_GB", "en_US", "ru_RU"]);
});

test("the en_GB spelling map: color → colour, gray → grey, armor → armour, case kept, nothing else touched", () => {
    assert.equal(british("Full color"), "Full colour");
    assert.equal(british("Colored glass, gray and Gray"), "Coloured glass, grey and Grey");
    assert.equal(british("armor stands and an Armor Stand"), "armour stands and an Armour Stand");
    assert.equal(british("Night view ∙ 2×"), "Night view ∙ 2×");
    assert.equal(british(british("color")), "colour", "applying it twice changes nothing more");
    assert.equal(british(british("armor")), "armour");
});

test("en_GB is en_US through the spelling map: the same keys in the same order, values mapped", () => {
    const us = readLang("en_US"), gb = readLang("en_GB");
    assert.deepEqual([...gb.keys()], [...us.keys()]);
    for (const [k, v] of us) assert.equal(gb.get(k), british(v), `en_GB ${k}`);
    for (const [k, v] of us) assert.ok(!/colour|grey|armour/i.test(v), `en_US ${k} uses a British spelling: "${v}"`);
    for (const [k, v] of gb) assert.ok(!/color|gray|armor/i.test(v), `en_GB ${k} uses an American spelling: "${v}"`);
    // the map is not idle: the add-on has colour words (the colour process)
    assert.ok([...us].some(([k, v]) => gb.get(k) !== v), "at least one en_GB value differs from en_US");
});

test("every lang key the pack uses exists in every language", () => {
    const keys = [...usedKeys()];
    const fixed = keys.filter((k) => !k.endsWith("*")), dynamic = keys.filter((k) => k.endsWith("*"));
    assert.ok(fixed.length > 50, `the scan finds the pack's keys (${fixed.length})`);
    for (const code of LANGS) {
        const lang = readLang(code);
        assert.deepEqual(fixed.filter((k) => !lang.has(k)), [], `${code} misses keys`);
        for (const d of dynamic) assert.ok([...lang.keys()].some((k) => k.startsWith(d.slice(0, -1))), `${code}: nothing for ${d}`);
    }
});

test("all languages have the same keys and the same placeholders", () => {
    const [first, ...rest] = LANGS;
    const a = readLang(first);
    const ph = (s) => (s.match(/%(\d+\$)?[sd]/g) ?? []).sort().join(",");
    for (const code of rest) {
        const b = readLang(code);
        assert.deepEqual([...b.keys()].sort(), [...a.keys()].sort(), `${code} vs ${first}`);
        for (const [k, v] of a) assert.equal(ph(b.get(k)), ph(v), `${code} ${k}: placeholders`);
    }
});

test("a '%' only ever starts a placeholder (%s, %d, %1$s)", () => {
    for (const code of LANGS) for (const [k, v] of readLang(code)) assert.ok(!/%(?!(\d+\$)?[sd])/.test(v), `${code} ${k}: stray % in "${v}"`);
});

test("lang values don't start or end with a space (Bedrock may trim them) and are never empty", () => {
    for (const code of LANGS) for (const [k, v] of readLang(code)) {
        assert.equal(v, v.trim(), `${code} ${k}`);
        assert.ok(v.length > 0, `${code} ${k} is empty`);
    }
});

test("texts use only characters the game's pixel font has (one other glyph turns a whole page into a thin font)", () => {
    for (const code of LANGS) {
        for (const [k, v] of readLang(code)) assert.deepEqual([...v].filter((ch) => !isPixelGlyph(ch)), [], `${code} ${k}`);
    }
});

test("numbers are joined to units and to '×N' with a no-break space (U+00A0), never a plain space", () => {
    // literal numbers only: a %s may be a word (Russian «%s с …» = "%s with …"); durations get U+00A0 in text.js
    const unit = /\d (s|min|h|ms|px|KB|MB|ticks?|blocks?|с|мин|ч|мс|КБ|МБ|тиков|блоков)(?![\p{L}\d])/u;
    let times = 0;
    for (const code of LANGS) for (const [k, v] of readLang(code)) {
        assert.ok(!unit.test(v), `${code} ${k}: a plain space between a number and its unit in "${v}"`);
        assert.ok(!/ ×/.test(v), `${code} ${k}: 'Name ×N' needs a no-break space before × ("${v}")`);
        if (v.includes(`${NBSP}×`)) times++;
    }
    assert.ok(times >= 3, "the 'Name ×N' lines exist (recipes in the handbook) in every language");
});

test("a number never stands directly before a counted noun ('Label: N' or 'Name ×N', so Russian needs no plural forms)", () => {
    const counted = /(\d|%s)[ \u00a0]+(frames?|snapshots?|rolls?|portions?|players?|blocks?|items?|photos?|кадр\p{L}*|снимк\p{L}*|снимок|плён\p{L}*|плен\p{L}*|порци\p{L}*|игрок\p{L}*|блок\p{L}*|предмет\p{L}*|фоторамк\p{L}*)/iu;
    for (const code of LANGS) for (const [k, v] of readLang(code)) assert.ok(!counted.test(v), `${code} ${k}: "${v}"`);
    // the rule bites: this is how a forbidden text would look
    assert.ok(counted.test("%s frames left") && counted.test("Осталось 3 кадра") && !counted.test("Frames left: %s"));
});

test("no colour codes on buttons (light grey buttons, green while pressed: §-colours are unreadable there)", () => {
    // Button labels: item buttons, the menus' and viewers' [..] buttons, the handbook's chapter and navigation buttons,
    // the settings buttons, and the labels that go into '[Mode: %s]'-style buttons.
    const BUTTON = /^filmcam\.(action\.|msg\.(menu|dark|viewer)\.btn\.|msg\.eject\.(no|yes)$|book\.(camera|film|darkroom|snapshots|settings|next|back|other_controls)$|settings\.(caption_coords|telephoto|capture_load|reset|on|off|normal|light)$|(mode|process|tier)\.)/;
    for (const code of LANGS) {
        const buttons = [...readLang(code)].filter(([k]) => BUTTON.test(k));
        assert.ok(buttons.length >= 40, `${code}: the button pattern still matches the button keys (${buttons.length})`);
        for (const [k, v] of buttons) assert.ok(!v.includes("§"), `${code} ${k}: "${v}"`);
    }
});

test("item/block names: the key is the English name with spaces removed (a dedicated server prints the key itself)", () => {
    // BDS fills item names into vanilla command feedback (/give …) from its own English table, which has no add-on
    // keys, and prints the display_name value as is (retail 1.26.70.3 on BDS 1.26.70.3: «Вы получили
    // prankchest.item.prank_chest * 1»). With the English name (spaces removed) as the key the server prints a
    // readable name (spec §1: FilmCamera); clients translate the key from the RP lang files.
    const en = readLang("en_US");
    const nameKeys = [...en.keys()].filter(isNameKey);
    assert.deepEqual([...nameKeys].sort(), [...ITEM_NAMES].sort(), "the lang's name keys are exactly the spec's item names");
    for (const key of nameKeys) {
        assert.ok(/^[A-Z][A-Za-z0-9]*$/.test(key), `${key}: a name key is the English name without spaces (no '=', no dots)`);
        assert.equal(en.get(key).replace(/\s+/g, ""), key, `en_US ${key}=${en.get(key)}: the value without spaces must equal the key`);
        for (const code of LANGS) assert.ok(readLang(code).get(key), `${code}: ${key}`);
    }
    assert.equal(en.get("FilmCamera"), "Film Camera");
    for (const { file, key } of displayNames()) {
        assert.ok(!/\s|=/.test(key), `${file}: a lang key can't hold spaces or '=' ("${key}")`);
        assert.ok(en.has(key), `${file}: "${key}" has no en_US line`);
        assert.equal(en.get(key).replace(/\s+/g, ""), key, `${file}: the key "${key}" must be its English name without spaces`);
    }
});

test("the names (items, modes, processes, item buttons) differ from each other within a language", () => {
    for (const code of LANGS) {
        const lang = readLang(code);
        const names = [...lang].filter(([k]) => isNameKey(k) || /^filmcam\.(mode|process|action)\./.test(k));
        const seen = new Map();
        for (const [k, v] of names) {
            assert.ok(!seen.has(v.toLowerCase()), `${code}: ${k} and ${seen.get(v.toLowerCase())} are both "${v}"`);
            seen.set(v.toLowerCase(), k);
        }
    }
});

test("no item name, mode, process or item button equals a vanilla lang value (Prank Chest: «сундук-ловушка» was vanilla)", { skip: !hasVanilla && "no vanilla lang files (tests/e2e/.data-*)" }, () => {
    // Picture tiers are labels inside '[Picture: %s]', not names: 'Simple' is also the vanilla graphics mode, harmless.
    for (const code of LANGS) {
        const vanilla = vanillaValues(code);
        assert.ok(vanilla.size > 1000, `${code}: vanilla values loaded`);
        const names = [...readLang(code)].filter(([k]) => isNameKey(k) || /^filmcam\.(mode|process|action)\./.test(k));
        assert.ok(names.length >= 20);
        for (const [k, v] of names) assert.ok(!vanilla.has(v.toLowerCase()), `${code} ${k}: "${v}" is a vanilla value`);
    }
    // the check bites: the names the spec avoided are vanilla values
    assert.ok(vanillaValues("en_US").has("camera") && vanillaValues("ru_RU").has("камера"));
});

test("vanilla items are named by their exact vanilla names; the developers' lines start with our item names", { skip: !hasVanilla && "no vanilla lang files (tests/e2e/.data-*)" }, () => {
    const LINES = {
        "filmcam.guide.camera.craft": ["item.iron_ingot.name", "item.redstone.name", "tile.glass_pane.name"],
        "filmcam.guide.dark.night_dev": ["item.glass_bottle.name", "item.glow_ink_sac.name", "item.golden_carrot.name"],
        "filmcam.guide.dark.ir_dev": ["item.glass_bottle.name", "item.blaze_powder.name", "item.redstone.name"],
    };
    for (const code of LANGS) {
        const ours = readLang(code), vanilla = vanillaLang(code);
        for (const [key, names] of Object.entries(LINES)) {
            for (const n of names) {
                assert.ok(vanilla.get(n), `${code}: vanilla ${n}`);
                assert.ok(ours.get(key).includes(vanilla.get(n)), `${code} ${key}: "${ours.get(key)}" must name ${n} exactly as "${vanilla.get(n)}"`);
            }
        }
        assert.ok(ours.get("filmcam.guide.dark.night_dev").startsWith(`${ours.get("NightDeveloper")}${NBSP}×`), `${code}: night_dev`);
        assert.ok(ours.get("filmcam.guide.dark.ir_dev").startsWith(`${ours.get("InfraredDeveloper")}${NBSP}×`), `${code}: ir_dev`);
    }
});

/**
 * Does `line` name the vanilla `name` in any grammatical form? Each word of the name must appear, in order, with at
 * most its ending changed (a word longer than four letters loses its last two: «Спешик» → «спеш…», "Armor" → "arm…").
 * @param {string} line @param {string} name
 */
function namesInAnyForm(line, name) {
    const stem = (w) => (w.length > 4 ? w.slice(0, -2) : w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(name.toLowerCase().split(/\s+/).map((w) => `(?<!\\p{L})${stem(w)}\\p{L}*`).join(" "), "u").test(line.toLowerCase());
}

test("the hidden-stores line (filmcam.guide.snap.store_refused): its English, en_GB's armour, its Russian", () => {
    assert.equal(readLang("en_US").get("filmcam.guide.snap.store_refused"), "Decorated pots, shelves, armor stands and allays don't take them either");
    assert.equal(readLang("en_GB").get("filmcam.guide.snap.store_refused"), "Decorated pots, shelves, armour stands and allays don't take them either");
    assert.equal(readLang("ru_RU").get("filmcam.guide.snap.store_refused"), "Украшенные горшки, полки, стойки для доспехов и спешики их тоже не берут");
    // the name check below bites: the allay's subtitles say «Тихоня», its name is «Спешик»
    assert.ok(namesInAnyForm("и спешики их", "Спешик") && !namesInAnyForm("и тихони их", "Спешик") && namesInAnyForm("armour stands", "Armour Stand"));
});

test("the hidden-stores line names the vanilla blocks and mobs by the game's own names (any plural form)", { skip: !hasVanilla && "no vanilla lang files (tests/e2e/.data-*)" }, () => {
    // shelves: the game names them per wood ('Oak Shelf', «Полка из дуба»): the line uses the shelf word itself
    const HEAD = { en_US: -1, en_GB: -1, ru_RU: 0 };
    for (const code of LANGS) {
        const line = readLang(code).get("filmcam.guide.snap.store_refused"), vanilla = vanillaLang(code);
        for (const n of ["tile.decorated_pot.name", "item.armor_stand.name", "entity.allay.name"]) {
            assert.ok(vanilla.get(n), `${code}: vanilla ${n}`);
            assert.ok(namesInAnyForm(line, vanilla.get(n)), `${code}: "${line}" must name ${n} "${vanilla.get(n)}"`);
        }
        const shelf = vanilla.get("tile.oak_shelf.name")?.split(/\s+/).at(HEAD[code]);
        assert.ok(shelf && namesInAnyForm(line, shelf), `${code}: "${line}" must name shelves ("${shelf}")`);
    }
});

test("the handbook's clearer lines (integration check 2026-12-13): each player's room for rolls, the portion line heads the costs, a blank frame has no picture", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    // the number is FILM_SHARE_MAX in rolls (core/guide_content.js): what one photographer may keep, not the world's store
    assert.equal(en.get("filmcam.guide.film.store"), "Undeveloped film is kept in the world\u00a0∙ room for rolls per player:\u00a0%s");
    assert.equal(ru.get("filmcam.guide.film.store"), "Непроявленная плёнка хранится в мире\u00a0∙ у каждого места для плёнок:\u00a0%s");
    assert.equal(en.get("filmcam.guide.dark.portion"), "Frames per portion:\u00a0%s\u00a0∙ one portion costs:");
    assert.equal(ru.get("filmcam.guide.dark.portion"), "Кадров на одну порцию:\u00a0%s\u00a0∙ одна порция стоит:");
    assert.equal(en.get("filmcam.guide.film.blank"), "A blank frame has no picture any more (lost or already developed): it costs nothing");
    assert.equal(ru.get("filmcam.guide.film.blank"), "В пустом кадре картинки больше нет (потеряна или уже проявлена): за него не платят");
    // the portion line is the header of the cost lines under it (core/guide_content.js puts them right after it)
    for (const code of LANGS) assert.ok(readLang(code).get("filmcam.guide.dark.portion").endsWith(":"), `${code}: the portion line ends with ':'`);
});

test("the tiers line sets its explanation off with ' — ', never another '∙' (the tier names inside %s are joined with '∙')", () => {
    // re-walk 2026-12-13: «Картинка: Чёткая ∙ Простая ∙ Текст ∙ меняется в любом просмотре» wrapped before the last '∙',
    // which then read as a bullet of its own
    assert.equal(readLang("en_US").get("filmcam.guide.snap.tiers"), "Picture:\u00a0%s — switch it in any viewer");
    assert.equal(readLang("ru_RU").get("filmcam.guide.snap.tiers"), "Картинка:\u00a0%s — меняется в любом просмотре");
    for (const code of LANGS) {
        const v = readLang(code).get("filmcam.guide.snap.tiers");
        assert.ok(v.includes("%s — ") && !v.includes("∙"), `${code}: "${v}"`);
    }
});

test("the settings page explains capture load: the hint starts with the page's own word for Light; v0.2: what gets slower is the frames and snapshots getting ready (the shutter itself is instant), never 'photos take longer'", () => {
    assert.equal(readLang("en_US").get("filmcam.settings.capture_load_hint"), "Light: frames and snapshots are ready later and photos have no far land, the game stays smoother");
    assert.equal(readLang("ru_RU").get("filmcam.settings.capture_load_hint"), "Лёгкая: кадры и снимки готовятся дольше, на снимках нет дальнего плана, игра плавнее");
    for (const code of LANGS) assert.ok(!/photos take longer|снимки дольше,/i.test(readLang(code).get("filmcam.settings.capture_load_hint")), `${code}: v0.1's wording`);
    for (const code of LANGS) {
        const lang = readLang(code);
        assert.ok(lang.get("filmcam.settings.capture_load_hint").toLowerCase().startsWith(`${lang.get("filmcam.settings.light").toLowerCase()}:`), `${code}: names the value as [Capture load: …] does`);
    }
});

test("the /filmcam:status page: the pack's name as its title in every language, the rays line says it reads 0 while developing, [OK] is the game's own word", () => {
    for (const code of LANGS) assert.equal(readLang(code).get("filmcam.status.title"), "Film Camera", `${code}: the pack's name, untranslated`);
    // the work queue counts rays only for captures: during a development the last work tick has none
    assert.equal(readLang("en_US").get("filmcam.status.rays"), "Rays in the last work tick (0 while developing):\u00a0%s\u00a0∙ time:\u00a0%s");
    assert.equal(readLang("ru_RU").get("filmcam.status.rays"), "Лучей за последний рабочий тик (при проявке 0):\u00a0%s\u00a0∙ время:\u00a0%s");
    for (const code of LANGS) assert.ok(!readLang(code).has("filmcam.status.ok"), `${code}: the pages' [OK] is the vanilla gui.ok (RU «ОК»), not our own key`);
});

test("the vanilla keys our pages and buttons use exist in the game's own lang files (a missing one shows as the raw key)", { skip: !hasVanilla && "no vanilla lang files (tests/e2e/.data-*)" }, () => {
    for (const code of LANGS) {
        const vanilla = vanillaLang(code);
        for (const k of ["gui.ok", "gui.cancel", "hudScreen.tooltip.basic.sneak", "hudScreen.tooltip.basic.jump"]) assert.ok(vanilla.get(k), `${code}: ${k}`);
    }
    assert.equal(vanillaLang("ru_RU").get("gui.ok"), "ОК", "Russian [OK] is the game's Cyrillic «ОК»");
    assert.equal(vanillaLang("en_US").get("gui.ok"), "OK");
});

test("the touch Look control names the button the film and snapshots really have (filmcam.action.look), never the handbook's Read", () => {
    // the handbook chapters put it into 'Negatives: %s while holding the Exposed Film' and 'See a snapshot: %s …'
    for (const code of LANGS) {
        const lang = readLang(code);
        const look = lang.get("filmcam.guide.ctl.touch.look");
        assert.ok(look.includes(lang.get("filmcam.action.look")), `${code}: "${look}" names the item's Look button "${lang.get("filmcam.action.look")}"`);
        assert.ok(!/read|читать/i.test(look), `${code}: "${look}" names a Read button the film and snapshots don't have`);
    }
    assert.equal(readLang("en_US").get("filmcam.guide.ctl.touch.look"), "the Look button, or a tap on a block");
    assert.equal(readLang("ru_RU").get("filmcam.guide.ctl.touch.look"), "кнопка «Смотреть» или касание блока");
});

test("Russian: [Take the snapshot] is «Забрать снимок», never «Снять» (the shutter word); our frame is «Фоторамка», «Рамка» is vanilla", () => {
    const ru = readLang("ru_RU");
    assert.equal(ru.get("filmcam.msg.viewer.btn.take"), "Забрать снимок");
    for (const k of ["filmcam.msg.viewer.btn.take", "filmcam.guide.snap.anyone", "filmcam.guide.snap.take"]) assert.ok(!/снять/i.test(ru.get(k)), `${k}: "${ru.get(k)}"`);
    // texts about OUR frame never say bare «рамка» (vanilla Item Frame = «Рамка»)
    const ours = ["filmcam.msg.frame.empty", "filmcam.msg.frame.limit", "filmcam.book.snapshots", "filmcam.guide.snap.hang",
        "filmcam.guide.snap.take", "filmcam.guide.snap.anyone", "filmcam.guide.snap.adventure", "filmcam.guide.snap.wall", "PhotoFrame"];
    for (const k of ours) {
        assert.ok(/фоторам/i.test(ru.get(k)), `${k}: "${ru.get(k)}" names the Photo Frame`);
        assert.ok(!/(?<!\p{L})рам(к|ок)/iu.test(ru.get(k)), `${k}: "${ru.get(k)}" says bare «рамка»`);
    }
    // texts about vanilla item frames say «рамка»
    for (const k of ["filmcam.msg.vframe.refused", "filmcam.guide.snap.vframe_icon"]) assert.ok(/(?<!\p{L})рамк/iu.test(ru.get(k)), k);
});

test("Russian /filmcam:inspect: the roll id is the film's code («Код плёнки»), not a film called «abcd1234»", () => {
    const ru = readLang("ru_RU");
    assert.equal(ru.get("filmcam.cmd.inspect.roll"), "Код плёнки:\u00a0%s\u00a0∙ кадров в хранилище:\u00a0%s");
    assert.equal(ru.get("filmcam.cmd.inspect.snapshot"), "Снимок:\u00a0%s\u00a0∙ код плёнки\u00a0%s\u00a0∙ кадр\u00a0%s");
});

test("Russian: the handbook's item-frame lines say «обычная рамка», next to the chapter's «фоторамка» lines", () => {
    const ru = readLang("ru_RU");
    assert.equal(ru.get("filmcam.guide.snap.vframe_icon"), "В обычной рамке виден только значок снимка");
    assert.equal(ru.get("filmcam.guide.snap.vframe_refused"), "Отснятую плёнку и фотоаппарат с кадрами в обычную рамку не вставить");
    for (const k of ["filmcam.guide.snap.vframe_icon", "filmcam.guide.snap.vframe_refused"]) assert.ok(/(?<!\p{L})обычн\p{L}* рамк/iu.test(ru.get(k)), `${k}: "${ru.get(k)}"`);
});

test("Russian negatives buttons page frames: «Следующий» / «Предыдущий», never «Назад» — that word goes back (battery 2026-12-13); English keeps Next / Previous", () => {
    const ru = readLang("ru_RU"), en = readLang("en_US");
    assert.equal(ru.get("filmcam.msg.viewer.btn.next"), "Следующий");
    assert.equal(ru.get("filmcam.msg.viewer.btn.prev"), "Предыдущий");
    assert.equal(en.get("filmcam.msg.viewer.btn.next"), "Next");
    assert.equal(en.get("filmcam.msg.viewer.btn.prev"), "Previous");
    // [Back] of the Details page and the handbook goes back; the frame buttons must not share its word
    for (const code of LANGS) {
        const lang = readLang(code);
        const back = new Set(["filmcam.viewer.back", "filmcam.book.back"].map((k) => lang.get(k)));
        for (const k of ["filmcam.msg.viewer.btn.next", "filmcam.msg.viewer.btn.prev"]) assert.ok(!back.has(lang.get(k)), `${code} ${k}: "${lang.get(k)}" is also a [Back] label`);
    }
});

test("captions: the part of the day never repeats the day label ('Day: 5 ∙ daytime', «День: 5 ∙ днём»); the Russian photographer line is gender-neutral (battery 2026-12-13)", () => {
    const PARTS = ["morning", "day", "evening", "night"];
    const tod = (lang) => PARTS.map((p) => lang.get(`filmcam.msg.caption.tod.${p}`));
    assert.deepEqual(tod(readLang("en_US")), ["morning", "daytime", "evening", "night"]);
    assert.deepEqual(tod(readLang("ru_RU")), ["утром", "днём", "вечером", "ночью"]);
    for (const code of LANGS) {
        const lang = readLang(code);
        const label = lang.get("filmcam.msg.caption.day").split(":")[0].trim().toLowerCase(); // Day / День
        for (const word of tod(lang)) assert.notEqual(word.toLowerCase(), label, `${code}: "${lang.get("filmcam.msg.caption.day")}" with "${word}"`);
    }
    assert.equal(readLang("ru_RU").get("filmcam.msg.caption.by"), "Фотограф:\u00a0%s", "not the masculine «Снимал»");
    assert.equal(readLang("en_US").get("filmcam.msg.caption.by"), "Photographer:\u00a0%s");
});

// ── v0.2 (owner wishes 2026-12-13): the handbook's and the commands' texts ───────

/** The lang lines the Camera Handbook's pages are made of (core/guide_content.js KEY_ARGS), plus the first-raise chat lines. */
const HANDBOOK_LINES = [...Object.keys(HANDBOOK_KEYS), "filmcam.msg.hint.first", "filmcam.vf.hint.first_controller", "filmcam.vf.hint.first_keyboard"];

test("v0.2 the instant shutter: no handbook or first-raise line tells the reader to wait for a frame or says 'Exposing…'", () => {
    for (const code of LANGS) {
        const lang = readLang(code);
        for (const k of HANDBOOK_LINES) {
            assert.ok(lang.has(k), `${code}: ${k}`);
            // ('Exposed Film' is the item's name: only the progress words count)
            assert.ok(!/exposing|being exposed|\bwait|экспозиц|дождитесь|подожд/i.test(lang.get(k)), `${code} ${k}: "${lang.get(k)}"`);
        }
    }
    // the check bites: v0.1's progress line ('Exposing… %s', gone from the lang files with the wait) and its menu line would fail it
    const waits = (/** @type {string} */ t) => /exposing|being exposed|\bwait|экспозиц|дождитесь|подожд/i.test(t);
    assert.ok(waits("Exposing… %s") && waits("Экспозиция… %s") && waits("Exposing… wait for the frame") && waits("Экспозиция… дождитесь кадра"));
    for (const code of LANGS) assert.ok(!readLang(code).has("filmcam.msg.shot.exposing"), `${code}: the 'Exposing… N%' line is gone`);
    assert.equal(readLang("en_US").get("filmcam.guide.camera.instant"), "The shutter is instant: the frame finishes by itself while you keep shooting");
    assert.equal(readLang("ru_RU").get("filmcam.guide.camera.instant"), "Затвор срабатывает сразу: кадр готовится сам, а вы снимаете дальше");
});

test("v0.2 the handbook types no number: a digit in a handbook line is a recipe's own count (checked against the generated recipes); everything else comes in as %s from the code", () => {
    const recipe = (name) => JSON.parse(readFileSync(join(BP, "recipes", `${name}.json`), "utf8"));
    const cam = recipe("camera")["minecraft:recipe_shaped"];
    const iron = Object.entries(cam.key).find(([, v]) => v.item === "minecraft:iron_ingot")?.[0];
    const RECIPE_NUMBERS = {
        "filmcam.guide.camera.craft": [cam.pattern.join("").split(iron).length - 1],
        "filmcam.guide.dark.night_dev": [recipe("night_developer")["minecraft:recipe_shapeless"].result.count],
        "filmcam.guide.dark.ir_dev": [recipe("ir_developer")["minecraft:recipe_shapeless"].result.count],
    };
    assert.deepEqual(RECIPE_NUMBERS, { "filmcam.guide.camera.craft": [4], "filmcam.guide.dark.night_dev": [3], "filmcam.guide.dark.ir_dev": [3] });
    for (const code of LANGS) {
        const lang = readLang(code);
        for (const k of Object.keys(HANDBOOK_KEYS).filter((x) => /^filmcam\.(guide|book)\./.test(x))) {
            const digits = (lang.get(k).match(/\d+/g) ?? []).map(Number);
            assert.deepEqual(digits, RECIPE_NUMBERS[k] ?? [], `${code} ${k}: "${lang.get(k)}"`);
        }
    }
    // the lines that show the code's numbers take them as arguments
    assert.deepEqual([HANDBOOK_KEYS["filmcam.guide.camera.pending"], HANDBOOK_KEYS["filmcam.guide.camera.xray"]], [1, 2]);
});

test("v0.2 the camera menu's lines list [View frames] first, in the menu button's own words; the film chapter's line takes the button's label as its %s; the thermal lines open with the mode's name", () => {
    for (const code of LANGS) {
        const lang = readLang(code);
        const button = lang.get("filmcam.vf.menu_frames").toLowerCase();
        for (const k of ["filmcam.guide.camera.menu", "filmcam.book.menu_zoom"]) {
            const list = lang.get(k).slice(lang.get(k).indexOf(":") + 1).trim().toLowerCase();
            assert.ok(list.startsWith(`${button},`), `${code} ${k}: "${lang.get(k)}" must start its list with "${button}"`);
        }
        assert.ok(lang.get("filmcam.guide.film.cam_frames").includes("%s"), `${code}: the button's label comes in`);
        assert.ok(lang.get("filmcam.guide.camera.thermal").startsWith(`${lang.get("filmcam.mode.thermal")}:`), `${code}: "${lang.get("filmcam.guide.camera.thermal")}" opens with the mode's name`);
    }
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.book.menu_zoom"), "The camera menu: view frames, eject the film, the mode, the zoom, the picture, help");
    assert.equal(ru.get("filmcam.book.menu_zoom"), "Меню: смотреть кадры, вынуть плёнку, режим, зум, картинка, справка");
    assert.equal(en.get("filmcam.guide.camera.xray"), "It sees them through walls: thickness up to\u00a0%s, distance up to\u00a0%s (in blocks)");
    assert.equal(ru.get("filmcam.guide.camera.xray"), "Он видит их и сквозь стены: толщина до\u00a0%s, расстояние до\u00a0%s (в блоках)");
});

test("v0.2 the thermal page's water line states the rule — water counts as a wall, so deep water hides and a little water does not (core/thermal.js: the wall limits apply to the water on the line of sight) — never a bare 'water hides them'", () => {
    // the rule the line tells, from the core itself: the eye in the air, the water's surface 6 blocks along the line of
    // sight; the ray back from a target under water finds no surface (F23: water is hit only from the air), so the
    // obstacle is the whole way under water
    const eye = { x: 0, y: 0, z: 0 }, SURFACE = 6;
    const underWater = (/** @type {number} */ blocks) => {
        const d = SURFACE + blocks;
        return markV2(eye, { q: { x: 0, y: 0, z: d }, d, u: { x: 0, y: 0, z: 1 }, ang: 0.03, dc: d, far: false }, { hitT: SURFACE, backT: Infinity, cos: 1 }, true);
    };
    assert.equal(underWater(XRAY_SPAN - 1)?.occluded, true, "under a little water: shown, like behind a thin wall");
    assert.equal(underWater(XRAY_SPAN)?.occluded, true);
    assert.equal(underWater(XRAY_SPAN + 0.5), null, "deeper than a wall may be thick: hidden");
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.guide.camera.water"), "Water counts as a wall: deep water hides them");
    assert.equal(ru.get("filmcam.guide.camera.water"), "Вода считается стеной: в глубокой воде их не видно");
    for (const code of LANGS) {
        const line = readLang(code).get("filmcam.guide.camera.water");
        assert.ok(/deep water|глубокой воде/.test(line), `${code}: "${line}" names what hides`);
        assert.ok(!/^(Water hides them|Вода скрывает их)/.test(line), `${code}: "${line}" — shallow water does not hide`);
    }
});

test("v0.2 Russian handbook lines use the add-on's own words: «Фотоаппарат» at the table (never «камера» for the item there), «Тепловизор», «Творческий режим», «кадр» for a frame on film", () => {
    const ru = readLang("ru_RU");
    assert.equal(ru.get("filmcam.guide.dark.camera"), "Или с фотоаппаратом в руке: кадры проявятся, плёнка останется в нём — снимайте дальше");
    assert.ok(!/камер/i.test(ru.get("filmcam.guide.dark.camera")));
    assert.ok(ru.get("filmcam.guide.camera.fly").startsWith(ru.get("filmcam.guide.film.creative").split(":")[0]), "the same «Творческий режим» as the film chapter");
    assert.equal(ru.get("filmcam.guide.film.cam_frames"), "Плёнка ещё в фотоаппарате:\u00a0«%s» в меню камеры");
    // a frame still on the film is «кадр»; «снимок» is the developed Snapshot item
    for (const k of ["filmcam.guide.camera.instant", "filmcam.guide.camera.pending"]) assert.ok(/кадр/i.test(ru.get(k)) && !/снимк|снимок/i.test(ru.get(k)), `${k}: "${ru.get(k)}"`);
});

test("v0.2 /filmcam:inspect names a roll's frames: stored, developed, being exposed, lost — each 'Label: list' of frame NUMBERS (the retail walk read 'Stored frames: 4' next to 'frames in the store: 1' as a count) — and the lost ones keep the viewers' word (blank / «пустые»)", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    const KEYS = ["filmcam.cmd.inspect.kept", "filmcam.cmd.inspect.dev", "filmcam.cmd.inspect.exposing", "filmcam.cmd.inspect.blank"];
    assert.deepEqual(KEYS.map((k) => en.get(k)), ["Stored frame numbers:\u00a0%s", "Developed frame numbers:\u00a0%s", "Numbers of frames being exposed:\u00a0%s", "Lost frame numbers (blank):\u00a0%s"]);
    assert.deepEqual(KEYS.map((k) => ru.get(k)), ["Номера кадров в хранилище:\u00a0%s", "Номера проявленных кадров:\u00a0%s", "Номера кадров, которые ещё готовятся:\u00a0%s", "Номера потерянных (пустых) кадров:\u00a0%s"]);
    for (const code of LANGS) {
        const lang = readLang(code);
        for (const k of KEYS) {
            assert.ok(lang.get(k).endsWith(":\u00a0%s"), `${code} ${k}: "${lang.get(k)}"`);
            // a list of numbers says so (engine/cmd_text.js indexList: '1, 2, 3' or '—'), never reads as a count
            assert.ok(/numbers|Номера/i.test(lang.get(k)), `${code} ${k}: "${lang.get(k)}" names frame numbers`);
        }
        assert.equal(new Set(KEYS.map((k) => lang.get(k))).size, KEYS.length, `${code}: four different labels`);
        // the roll line's count stays a count, in other words than the lists
        assert.ok(!/numbers|Номера/i.test(lang.get("filmcam.cmd.inspect.roll")), `${code}: "${lang.get("filmcam.cmd.inspect.roll")}"`);
    }
    // the viewer shows such a frame as 'This frame is blank' / «Пустой кадр»: the operator's line names the same word
    assert.ok(/blank/i.test(en.get("filmcam.cmd.inspect.blank")) && /blank/i.test(en.get("filmcam.msg.viewer.blank")));
    assert.ok(/пуст/i.test(ru.get("filmcam.cmd.inspect.blank")) && /пуст/i.test(ru.get("filmcam.msg.viewer.blank")));
});

test("v0.2 /filmcam:status: the store line shows the byte budget itself (no 'about' / «около»: an estimated part is named by its own note); the frames being exposed have their line", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.status.store_old"), "Rolls unseen for\u00a0%s:\u00a0%s\u00a0∙ store data:\u00a0%s");
    assert.equal(ru.get("filmcam.status.store_old"), "Плёнок не видно дольше\u00a0%s:\u00a0%s\u00a0∙ данные хранилища:\u00a0%s");
    for (const code of LANGS) assert.ok(!/about|около/i.test(readLang(code).get("filmcam.status.store_old")), `${code}: v0.1's estimate wording`);
    assert.equal(en.get("filmcam.status.store_est"), "frames sized by estimate:\u00a0%s");
    assert.equal(ru.get("filmcam.status.store_est"), "кадров по оценке:\u00a0%s");
    // the count and — only while frames are being exposed (engine/cmd_text.js exposingRaw) — a capture's time per tick, joined by ' ∙ '
    assert.equal(en.get("filmcam.status.exposing"), "Frames being exposed:\u00a0%s");
    assert.equal(ru.get("filmcam.status.exposing"), "Кадров готовится:\u00a0%s");
    assert.equal(en.get("filmcam.status.capture_ms"), "capture time per tick:\u00a0%s");
    assert.equal(ru.get("filmcam.status.capture_ms"), "время съёмки за тик:\u00a0%s");
    for (const code of LANGS) assert.ok(/^\p{Ll}/u.test(readLang(code).get("filmcam.status.capture_ms")), `${code}: a part after ' ∙ ' starts in lower case, like 'frames sized by estimate'`);
});

test("v0.2 texts, edited: a camera frame's viewer pages are whole sentences like their neighbours ('This frame is blank'); Russian says «кадр готовится», never «Экспозиция», wherever v0.2 still shows a frame finishing; the camera menu's line no longer asks to wait for the frame", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.viewer.developed"), "This frame is developed already");
    assert.equal(ru.get("filmcam.viewer.developed"), "Кадр уже проявлен");
    assert.equal(en.get("filmcam.viewer.exposing"), "This frame is still being exposed…");
    assert.equal(ru.get("filmcam.viewer.exposing"), "Кадр ещё готовится…");
    // the same shape as the other frame pages of the viewers
    for (const k of ["filmcam.msg.viewer.blank", "filmcam.viewer.frame_damaged", "filmcam.viewer.developed", "filmcam.viewer.exposing"]) {
        assert.ok(en.get(k).startsWith("This frame is "), `en_US ${k}: "${en.get(k)}"`);
        assert.ok(/кадр/i.test(ru.get(k)), `ru_RU ${k}: "${ru.get(k)}"`);
    }
    // the camera menu while the last frames finish (its [Eject film] is hidden then): what happens, not an order to wait
    assert.equal(en.get("filmcam.msg.menu.exposing"), "The last frames are still being exposed: the film can be ejected in a moment");
    assert.equal(ru.get("filmcam.msg.menu.exposing"), "Последние кадры ещё готовятся: плёнку можно будет вынуть чуть позже");
    for (const code of LANGS) assert.ok(!/\bwait|дождитесь/i.test(readLang(code).get("filmcam.msg.menu.exposing")), `${code}: v0.1's 'wait for the frame'`);
    // every line v0.2 shows for a frame still finishing uses one plain Russian word, «готовится» (a child reads it)
    const SHOWN = ["filmcam.msg.menu.exposing", "filmcam.viewer.exposing", "filmcam.cmd.inspect.exposing", "filmcam.status.exposing", "filmcam.guide.camera.instant", "filmcam.guide.camera.pending"];
    for (const k of SHOWN) {
        assert.ok(/готов[ия]тся/i.test(ru.get(k)), `${k}: "${ru.get(k)}"`);
        assert.ok(!/экспозиц|экспонир/i.test(ru.get(k)), `${k}: "${ru.get(k)}"`);
    }
});

// ── v0.2 menu round (2026-12-17): the camera menu's body and the raised camera's lines ──
test("v0.2 the camera menu's second reason a film can't be ejected yet — snapshots still being developed at the Darkroom Table — reads like the first (frames still being exposed): what is going on and where, then the same promise that the film can be ejected in a moment, in the [Eject film] button's own verb; nothing asks to wait", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.vf.menu_developing"), "Snapshots are still being developed at the Darkroom Table: the film can be ejected in a moment");
    assert.equal(ru.get("filmcam.vf.menu_developing"), "Снимки ещё проявляются на проявочном столе: плёнку можно будет вынуть чуть позже");
    for (const code of LANGS) {
        const lang = readLang(code);
        const promise = (k) => lang.get(k).slice(lang.get(k).indexOf(":") + 1);
        assert.ok(lang.get("filmcam.vf.menu_developing").includes(": "), `${code}: reason, then the promise`);
        assert.equal(promise("filmcam.vf.menu_developing"), promise("filmcam.msg.menu.exposing"), `${code}: both lines end in the same promise`);
        assert.ok(promise("filmcam.vf.menu_developing").length > 15, `${code}: "${lang.get("filmcam.vf.menu_developing")}"`);
        for (const k of ["filmcam.vf.menu_developing", "filmcam.msg.menu.exposing"]) assert.ok(!/\bwait|дождитесь|подожд/i.test(lang.get(k)), `${code} ${k}: "${lang.get(k)}"`);
        // body lines, not buttons: whole sentences without a full stop, like the film line above them
        assert.ok(!/[.!]$/.test(lang.get("filmcam.vf.menu_developing")), `${code}: no full stop`);
        // the block: appended under a '## menu v0.2' comment — the three builders of the round each append keys there, and
        // the union merge (*.lang merge=union) may put another builder's keys between the comment and this one: the
        // nearest comment above the key is what counts, not the line right above it
        const raw = readFileSync(join(TEXTS, `${code}.lang`), "utf8").split("\n");
        const at = raw.findIndex((l) => l.startsWith("filmcam.vf.menu_developing="));
        const block = raw.slice(0, at).filter((l) => l.startsWith("## ")).at(-1);
        assert.ok(at > 0 && block === "## menu v0.2", `${code}: the key's place (under '${block}')`);
    }
    // the promise names the button: [Eject film] / «Вынуть плёнку»
    assert.ok(/\beject/i.test(en.get("filmcam.msg.menu.btn.eject")) && /\bejected\b/.test(en.get("filmcam.vf.menu_developing")));
    assert.ok(/^Вынуть плёнку$/.test(ru.get("filmcam.msg.menu.btn.eject")) && /плёнку можно будет вынуть/.test(ru.get("filmcam.vf.menu_developing")));
    // Russian for a child: the things being developed are «снимки» (the darkroom's button «Проявить снимки: N»), the word «проявляются»
    assert.ok(/^Снимки ещё проявляются /.test(ru.get("filmcam.vf.menu_developing")) && /Проявить снимки/.test(ru.get("filmcam.msg.dark.btn.develop")));
    // where: the table by its item name (en: 'Darkroom Table'; ru: «Проявочный стол», declined like «на проявочном столе» in
    // 'Film finished: develop it at a Darkroom Table') — every develop job runs there: this film with the camera in hand,
    // the player's Exposed Film, or this roll in a camera another player held at the table
    assert.ok(en.get("filmcam.vf.menu_developing").includes(`at the ${en.get("DarkroomTable")}:`), en.get("DarkroomTable"));
    assert.equal(ru.get("DarkroomTable"), "Проявочный стол");
    assert.ok(ru.get("filmcam.vf.menu_developing").includes(" на проявочном столе:") && ru.get("filmcam.msg.film.finished").includes("на проявочном столе"));
});

test("v0.2 the raised camera's refusals: a hovering Creative player may raise, so the 'moving' line no longer says 'Stand' — 'Hold still to aim' (Russian «Остановитесь» fits both); 'Land first' stays for the others in the air; 'Switch to first person' (a line no code shows) is gone", () => {
    const en = readLang("en_US"), gb = readLang("en_GB"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.msg.refuse.still"), "Hold still to aim");
    assert.equal(gb.get("filmcam.msg.refuse.still"), "Hold still to aim");
    assert.equal(ru.get("filmcam.msg.refuse.still"), "Остановитесь, чтобы навести");
    for (const code of LANGS) {
        const lang = readLang(code);
        assert.ok(!/\bstand\b|встаньте|стойте/i.test(lang.get("filmcam.msg.refuse.still")), `${code}: "${lang.get("filmcam.msg.refuse.still")}" — a flyer cannot stand`);
        assert.ok(!lang.has("filmcam.msg.refuse.perspective"), `${code}: the first-person refusal`);
        assert.deepEqual([...lang.keys()].filter((k) => k.startsWith("filmcam.msg.refuse.")).map((k) => k.split(".").pop()), ["still", "air", "water", "ride", "locked"], code);
    }
    assert.equal(en.get("filmcam.msg.refuse.air"), "Land first");
    assert.equal(ru.get("filmcam.msg.refuse.air"), "Сначала приземлитесь");
});

test("v0.2 the first-raise chat lines say what the camera menu holds — the frames on the film still in the camera ([View frames], owner wish 5), the film ([Eject film]) and the mode — before its keys; the keys and the handbook pointer stay", () => {
    const WANT = {
        en_US: {
            "filmcam.msg.hint.first": "Camera menu (frames, film, mode):\u00a0%s + Aim / Shoot\u00a0∙ the Camera Handbook explains the rest",
            "filmcam.vf.hint.first_controller": "Camera menu (frames, film, mode):\u00a0%s + Use\u00a0∙ the Camera Handbook explains the rest",
            "filmcam.vf.hint.first_keyboard": "Camera menu (frames, film, mode): Shift + right click\u00a0∙ the Camera Handbook explains the rest",
        },
        ru_RU: {
            "filmcam.msg.hint.first": "Меню камеры (кадры, плёнка, режим):\u00a0%s + «Навести / Снять»\u00a0∙ остальное — в Справочнике фотографа",
            "filmcam.vf.hint.first_controller": "Меню камеры (кадры, плёнка, режим):\u00a0%s + «Использовать»\u00a0∙ остальное — в Справочнике фотографа",
            "filmcam.vf.hint.first_keyboard": "Меню камеры (кадры, плёнка, режим): Shift + ПКМ\u00a0∙ остальное — в Справочнике фотографа",
        },
    };
    WANT.en_GB = WANT.en_US;
    for (const code of LANGS) {
        const lang = readLang(code);
        for (const [k, v] of Object.entries(WANT[code])) assert.equal(lang.get(k), v, `${code} ${k}`);
    }
    // the words in the brackets are the menu's own: [View frames], [Eject film], [Mode: …]
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.ok(/frames/.test(en.get("filmcam.vf.menu_frames")) && /film/.test(en.get("filmcam.msg.menu.btn.eject")) && /^Mode:/.test(en.get("filmcam.msg.menu.btn.mode")));
    assert.ok(/кадры/.test(ru.get("filmcam.vf.menu_frames")) && /плёнку/.test(ru.get("filmcam.msg.menu.btn.eject")) && /^Режим:/.test(ru.get("filmcam.msg.menu.btn.mode")));
    // the Aim / Shoot button is named as the item's button calls it
    assert.ok(WANT.en_US["filmcam.msg.hint.first"].includes(en.get("filmcam.action.camera")) && WANT.ru_RU["filmcam.msg.hint.first"].includes(`«${ru.get("filmcam.action.camera")}»`));
});

test("v0.2 frames: data this version can't read is not called empty or lost — the frame line and the break line name a newer version and fit the actionbar (≤ 48 characters); the viewer and the darkroom say to keep it; a child's Russian", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.msg.frame.unreadable"), "This frame needs a newer Film Camera version");
    assert.equal(ru.get("filmcam.msg.frame.unreadable"), "Этой фоторамке нужна новая версия Film Camera");
    assert.equal(en.get("filmcam.msg.frame.kept"), "The snapshot stays here for a newer version");
    assert.equal(ru.get("filmcam.msg.frame.kept"), "Снимок остался здесь: ждёт новую версию");
    assert.equal(en.get("filmcam.viewer.newer"), "A newer Film Camera version may show it: keep it");
    assert.equal(ru.get("filmcam.viewer.newer"), "Возможно, его покажет новая версия Film Camera: не выбрасывайте");
    assert.equal(en.get("filmcam.dark.kept"), "They stay on the film: a newer Film Camera version may develop them");
    assert.equal(ru.get("filmcam.dark.kept"), "Они останутся на плёнке: их может проявить новая версия Film Camera");
    // In English the camera ITEM is called "Film Camera" (FilmCamera=Film Camera): 'needs a newer Film Camera' reads as
    // "craft a new camera" — the child crafts one, taps again and reads the same line. Every line names a VERSION.
    for (const code of ["en_US", "en_GB"]) {
        const l = readLang(code);
        assert.equal(l.get("FilmCamera"), "Film Camera", `${code}: the item's name`);
        for (const k of ["filmcam.msg.frame.unreadable", "filmcam.msg.frame.kept", "filmcam.viewer.newer", "filmcam.dark.kept"]) {
            assert.ok(/\bversion\b/.test(l.get(k)) && !/newer Film Camera(?! version)/.test(l.get(k)), `${code} ${k}: "${l.get(k)}"`);
        }
    }
    // the tap line is about the FRAME: the player may be holding a snapshot of their own, which is fine — never 'This
    // snapshot' / «Этому снимку» there (the frame refuses a damaged snapshot in the hand with 'This snapshot is damaged')
    assert.ok(!/snapshot/i.test(en.get("filmcam.msg.frame.unreadable")) && /frame/.test(en.get("filmcam.msg.frame.unreadable")));
    assert.ok(!/снимк/i.test(ru.get("filmcam.msg.frame.unreadable")) && /фоторамк/.test(ru.get("filmcam.msg.frame.unreadable")));
    for (const code of LANGS) {
        const l = readLang(code);
        // the two actionbar lines (tests/unit/actionbar_width.mjs ACTIONBAR_MAX: the iPad's 4:3 width)
        for (const k of ["filmcam.msg.frame.unreadable", "filmcam.msg.frame.kept"]) assert.ok([...l.get(k)].length <= 48, `${code} ${k}: ${[...l.get(k)].length} characters`);
        // never the words of a loss: such a picture is neither empty nor gone
        for (const k of ["filmcam.msg.frame.unreadable", "filmcam.msg.frame.kept", "filmcam.viewer.newer", "filmcam.dark.kept"]) {
            assert.ok(!/empty|blank|lost|discard|пуст|потер|выбро[сш]ена/i.test(l.get(k)), `${code} ${k}: "${l.get(k)}"`);
        }
    }
    // the add-on's own words: «Фоторамка», «снимок», «плёнка» — and its name as the status page writes it
    assert.ok(/Снимок/.test(ru.get("filmcam.msg.frame.kept")) && /плёнке/.test(ru.get("filmcam.dark.kept")));
    for (const k of ["filmcam.msg.frame.unreadable", "filmcam.viewer.newer", "filmcam.dark.kept"]) {
        assert.ok(en.get(k).includes("newer Film Camera version"), k);
        assert.ok(ru.get(k).includes("новая версия Film Camera"), k);
    }
    // one block '## frames v0.2' in each file, opening with these four in the same order
    for (const code of LANGS) {
        const lines = readFileSync(join(TEXTS, `${code}.lang`), "utf8").trimEnd().split("\n");
        const at = lines.indexOf("## frames v0.2");
        assert.ok(at > 0 && lines.lastIndexOf("## frames v0.2") === at, `${code}: the block`);
        assert.deepEqual(lines.slice(at + 1, at + 5).map((x) => x.split("=")[0]), ["filmcam.msg.frame.unreadable", "filmcam.msg.frame.kept", "filmcam.viewer.newer", "filmcam.dark.kept"], code);
    }
});

// ── v0.2 texts round (2026-12-17, the first retail walk of v0.2: touch, Android 26.70 against BDS 1.26.70.3) ─────
/**
 * Texts that never wrap, so their inline " ∙ " keeps a plain space: the actionbar's lines (one line, ≤ 48 characters —
 * tests/unit/actionbar_width.mjs) and the camera menu's first line (≤ 30 characters, also the camera's lore). Every other
 * text may wrap in a form body or in chat, and a wrapped line that starts with "∙" reads as a new bullet.
 */
const ONE_LINE = Object.freeze([
    "filmcam.msg.vf.status", "filmcam.msg.vf.status_nofilm", "filmcam.vf.status_ready",
    "filmcam.msg.hint.touch", "filmcam.msg.hint.keyboard", "filmcam.msg.hint.controller", "filmcam.vf.hint.sneak_shoots",
    "filmcam.msg.item.exposed", "filmcam.msg.item.snapshot", "filmcam.msg.film.loaded",
    "filmcam.msg.menu.film", "filmcam.msg.menu.nofilm", "filmcam.vf.menu_ready",
    "filmcam.dark.developing_paused",
]);

test("v0.2 an inline '∙' never starts a wrapped line: a no-break space (U+00A0) before every ' ∙ ' inside a text — the retail walk read 'Thermal view: … glow' / '∙ far ones as one spot' as a new bullet (handbook, film page, /filmcam:inspect)", () => {
    const plain = / ∙/; // an ordinary space before the separator: the game may break the line right there
    for (const code of LANGS) {
        const lang = readLang(code);
        let glued = 0;
        for (const [k, v] of lang) {
            if (ONE_LINE.includes(k)) continue;
            assert.ok(!plain.test(v), `${code} ${k}: "${v.replace(/\u00a0/g, "<NBSP>")}" — U+00A0 before an inline ∙`);
            assert.ok(!v.startsWith("∙"), `${code} ${k}: a bullet belongs to the code (text.js BULLET), not to a value`);
            glued += (v.match(/\u00a0∙ /g) ?? []).length;
        }
        assert.ok(glued >= 40, `${code}: the rule bites (${glued} glued separators)`);
        // the one-line texts: still there, still with a separator, and really short
        for (const k of ONE_LINE) assert.ok(lang.has(k) && lang.get(k).includes(" ∙ "), `${code} ${k}: listed as a one-line text`);
        // every mode's name (the longest differs by language: «Обычный вид», 'Thermal view')
        for (const mode of ["plain", "night", "thermal"].map((m) => lang.get(`filmcam.mode.${m}`))) {
            for (const [k, args] of [["filmcam.msg.menu.film", ["12", "12", mode]], ["filmcam.msg.menu.nofilm", [mode]], ["filmcam.vf.menu_ready", [mode]]]) {
                let i = 0;
                const line = lang.get(k).replace(/%s/g, () => args[i++]);
                assert.ok([...line].length <= 30, `${code} ${k}: "${line}" (${[...line].length}) must stay one short line`);
            }
        }
        // the handbook's thermal line: the thermal round (fix/v0.2-thermal) dropped its inline '∙' for a comma — taken over
        // word for word, so the two rounds change the line alike (the union merge of the lang files would keep both)
        assert.ok(!lang.get("filmcam.guide.camera.thermal").includes("∙"), `${code}: "${lang.get("filmcam.guide.camera.thermal")}"`);
    }
    // the code's own separators (engine/cmd_text.js, core/guide_content.js, core/caption.js) follow it: engine_book_cmd.test.mjs
});

// ── 0.2.1 polish (the 0.2.0 gate on the retail client, Android 26.70, 2026-12-18): a value never wraps away from its label ──
/** A placeholder, bare or quoted («%s», '%s', "%s"). */
const VALUE = `[«"']?%(?:\\d+\\$)?[sd]`;
/** Shows the no-break spaces of a value in a failure message. @param {string} v */
const shown = (v) => v.replace(/\u00a0/g, "<NBSP>");

/** A label's ':' and its value with an ordinary space between: the game may break the line right there. */
const COLON_PLAIN = new RegExp(`:[ \\t]+${VALUE}`);
const COLON_JOINED = new RegExp(`:\\u00a0${VALUE}`, "g");
/** Each language joins at least this many labels to their values (108 in 0.2.1): fewer means the check reads nothing. */
const COLON_FLOOR = 100;
/**
 * The colon rule over one language: no plain space between ':' and %s in any key — ONE_LINE texts and button labels
 * too (they never wrap, and U+00A0 does them no harm) — and the rule is not vacuous (a broken pattern would pass all).
 * @param {string} code @param {Map<string, string>} lang
 */
function checkColonRule(code, lang) {
    let glued = 0;
    for (const [k, v] of lang) {
        assert.ok(!COLON_PLAIN.test(v), `${code} ${k}: "${shown(v)}" — a plain space after a label's ':' lets its value wrap away from it: write ':' + U+00A0 + %s`);
        glued += (v.match(COLON_JOINED) ?? []).length;
    }
    assert.ok(glued >= COLON_FLOOR, `${code}: the rule bites (${glued} labels joined to their values, at least ${COLON_FLOOR})`);
}

test("0.2.1 a label's ':' and its value are joined by U+00A0: never a plain space between ':' and %s, in any key of any language — the gate read «Плёнка в фотоаппарате ∙ кадров:» / «7 ∙ <name>», «…места для плёнок:» / «8», «(пустых) кадров:» / «—», «кадров по оценке:» / «17» on separate lines (and the iPad's 4:3 form may be narrower — not measured)", () => {
    for (const code of LANGS) checkColonRule(code, readLang(code));
    // the rule bites on the gate's lines as 0.2.0 had them, and leaves a colon that ends a label alone
    for (const old of ["Плёнка в фотоаппарате\u00a0∙ кадров: %s\u00a0∙ %s", "кадров по оценке: %s", "Плёнка ещё в фотоаппарате: «%s» в меню камеры", "Day: %1$s"]) {
        assert.ok(COLON_PLAIN.test(old), `the check bites: "${old}"`);
    }
    for (const fine of ["кадров:\u00a0%s", "Film: ready", "%s: look", "Take a snapshot: /filmcam:frames <number>"]) assert.ok(!COLON_PLAIN.test(fine), fine);
    // and so does the whole check: a plain space fails it, and so does a language with too few joined labels
    assert.throws(() => checkColonRule("xx", new Map([["k", "кадров: %s"]])), /xx k: .* a plain space after a label's ':'/);
    const few = new Map(Array.from({ length: COLON_FLOOR - 1 }, (_, i) => [`k${i}`, "кадров:\u00a0%s"]));
    assert.throws(() => checkColonRule("xx", few), /xx: the rule bites \(99 labels joined/);
    few.set("one more", "Film:\u00a0%s");
    assert.doesNotThrow(() => checkColonRule("xx", few));
});

/**
 * Words that lead into a number (an estimate, a limit, an age), joined to it by U+00A0 so the word never stays alone at a
 * line end: 'about' / «около» (0.1.2's store line, on the gate's status page while the old resource pack still lay on top:
 * «данные хранилища: около» / «442.4/4996.9 КБ»), 'up to' / «до», 'unseen for' / «дольше».
 */
const NUMBER_WORDS = Object.freeze({ en: ["about", "to", "for"], ru: ["около", "до", "дольше"] });
/** A word of NUMBER_WORDS, as a whole word, then a plain space and a placeholder. @param {"en" | "ru"} lang */
const numberWordRule = (lang) => new RegExp(`(?<!\\p{L})(${NUMBER_WORDS[lang].join("|")}) ${VALUE}`, "u");

test("0.2.1 a word that leads into a number keeps it company (U+00A0): no 'about %s' / «около %s», 'up to %s' / «до %s», 'unseen for %s' / «дольше %s» with a plain space; a snapshot's roll and frame numbers stay with their words on /filmcam:inspect", () => {
    for (const code of LANGS) {
        const plain = numberWordRule(/** @type {"en" | "ru"} */ (code.slice(0, 2)));
        for (const [k, v] of readLang(code)) {
            const m = plain.exec(v);
            assert.ok(!m, `${code} ${k}: "${shown(v)}" — '${m?.[1]}' leads into a number: join them with U+00A0, so the word never stays alone at a line end`);
        }
    }
    // the check bites on every word by itself — one phrase per word, so a word dropped from NUMBER_WORDS fails here:
    // 0.1.2's status line (the gate saw «данные хранилища: около» / «442.4/4996.9 КБ»), v0.2.0's handbook and store lines
    const BITES = { en: ["store data: about %s", "thickness up to %s", "Rolls unseen for %s"], ru: ["данные хранилища: около %s", "толщина до %s", "Плёнок не видно дольше %s"] };
    for (const lang of /** @type {("en" | "ru")[]} */ (["en", "ru"])) {
        const rule = numberWordRule(lang);
        for (const phrase of BITES[lang]) {
            assert.ok(rule.test(phrase), `the check bites: "${phrase}"`);
            assert.ok(!rule.test(phrase.replace(/ %s$/, "\u00a0%s")), `joined, it passes: "${phrase}"`);
        }
    }
    // a whole word only, and only before a value: 'into' and «надо» are no 'to' and «до»
    const ru = numberWordRule("ru"), en = numberWordRule("en");
    assert.ok(!ru.test("Кадров на одну порцию:\u00a0%s") && !en.test("Photo Frame %s") && !en.test("into %s") && !ru.test("надо %s"));
    // the store line of 0.2.0 says no 'about' at all (the byte budget is shown as counted): only its age is led in
    assert.equal(readLang("en_US").get("filmcam.status.store_old"), "Rolls unseen for\u00a0%s:\u00a0%s\u00a0∙ store data:\u00a0%s");
    assert.equal(readLang("en_US").get("filmcam.guide.camera.pending"), "Frames finishing at a time: up to\u00a0%s\u00a0∙ with more the camera is busy for a moment");
    assert.equal(readLang("ru_RU").get("filmcam.guide.camera.pending"), "Готовится кадров за раз: до\u00a0%s\u00a0∙ если больше, камера ненадолго занята");
    // /filmcam:inspect of a snapshot: 'roll 2kq…' and 'frame 7' — the word names the number after it
    assert.equal(readLang("en_US").get("filmcam.cmd.inspect.snapshot"), "Snapshot:\u00a0%s\u00a0∙ roll\u00a0%s\u00a0∙ frame\u00a0%s");
    assert.equal(readLang("ru_RU").get("filmcam.cmd.inspect.snapshot"), "Снимок:\u00a0%s\u00a0∙ код плёнки\u00a0%s\u00a0∙ кадр\u00a0%s");
});

test("v0.2 the roll's first shot says 'Click!' like every shot — 'Click! Film loaded ∙ frames left: 11': it took frame 1 (the retail walk: 'Film loaded ∙ frames: 12' hid the shot from a child); ≤ 48 characters", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.msg.film.loaded"), "Click! Film loaded ∙ frames left:\u00a0%s");
    assert.equal(ru.get("filmcam.msg.film.loaded"), "Щёлк! Плёнка заправлена ∙ осталось кадров:\u00a0%s");
    for (const code of LANGS) {
        const lang = readLang(code);
        const click = lang.get("filmcam.msg.shot.done").split(" ")[0]; // 'Click!' / «Щёлк!»
        assert.ok(/!$/.test(click) && lang.get("filmcam.msg.film.loaded").startsWith(`${click} `), `${code}: "${lang.get("filmcam.msg.film.loaded")}" opens with "${click}"`);
        // the count is the frames LEFT, in the shot line's own words
        const left = lang.get("filmcam.msg.shot.done").slice(click.length + 1).toLowerCase(); // 'frames left:\u00a0%s' / «осталось кадров:\u00a0%s»
        assert.ok(lang.get("filmcam.msg.film.loaded").endsWith(left), `${code}: ends like the shot line, "${left}"`);
        assert.ok([...lang.get("filmcam.msg.film.loaded").replace("%s", "11")].length <= 48, `${code}: fits the iPad's actionbar`);
    }
});

test("v0.2 a development set aside for captures says so: 'Developing… 40% ∙ paused while frames finish' (the retail walk: a number standing still read as stuck); ≤ 48 characters; Russian says «кадры готовятся»", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.dark.developing_paused"), "Developing… %s ∙ paused while frames finish");
    assert.equal(ru.get("filmcam.dark.developing_paused"), "Проявка… %s ∙ пауза, пока кадры готовятся");
    for (const code of LANGS) {
        const lang = readLang(code);
        // the running line, then why it stands still: the same words while it runs and while it waits
        assert.ok(lang.get("filmcam.dark.developing_paused").startsWith(`${lang.get("filmcam.msg.dark.developing")} ∙ `), `${code}: "${lang.get("filmcam.dark.developing_paused")}"`);
        assert.ok([...lang.get("filmcam.dark.developing_paused").replace("%s", "100%")].length <= 48, `${code}: fits the iPad's actionbar`);
        assert.ok(!/\bwait|подожд|дождитесь/i.test(lang.get("filmcam.dark.developing_paused")), `${code}: says what happens, asks nothing`);
    }
    assert.ok(/кадры готовятся/.test(ru.get("filmcam.dark.developing_paused")), "the add-on's own word for a frame being finished");
});

test("v0.2 the darkroom's process counts keep 'frames: N' together (U+00A0): the retail walk saw '3)' / «кадров: 12)» alone on a line", () => {
    const en = readLang("en_US"), ru = readLang("ru_RU");
    assert.equal(en.get("filmcam.dark.process_frames"), "%s — frames:\u00a0%s");
    assert.equal(ru.get("filmcam.dark.process_frames"), "%s — кадров:\u00a0%s");
    // the process line itself names the choice only: its counts go on lines of their own (engine/darkroom_pages.js processLines)
    for (const code of LANGS) assert.equal(readLang(code).get("filmcam.msg.dark.process").split("%s").length, 2, code);
});

test("v0.2 /filmcam:inspect: each item property on a labelled line 'Data: <id> v1 — 155 B' (a bare '∙ filmcam:cam v1: 155 B' under the item line read as its wrapped end)", () => {
    assert.equal(readLang("en_US").get("filmcam.cmd.inspect.data"), "Data:\u00a0%s — %s");
    assert.equal(readLang("ru_RU").get("filmcam.cmd.inspect.data"), "Данные:\u00a0%s — %s");
});

test("v0.2 texts round: one block '## texts v0.2b' at the end of each file, the same keys in the same order", () => {
    /** @type {string[][]} */
    const blocks = LANGS.map((code) => {
        const lines = readFileSync(join(TEXTS, `${code}.lang`), "utf8").trimEnd().split("\n");
        const at = lines.indexOf("## texts v0.2b");
        assert.ok(at > 0 && lines.lastIndexOf("## texts v0.2b") === at, `${code}: the block`);
        const keys = [];
        for (const l of lines.slice(at + 1)) {
            if (l.startsWith("## ")) break;
            keys.push(l.split("=")[0]);
        }
        return keys;
    });
    for (const b of blocks) assert.deepEqual(b, ["filmcam.cmd.inspect.data", "filmcam.dark.developing_paused"]);
});

test("v0.3 the photo's texts: one block '## photo v0.3' at the end of each file, the same keys in the same order; the two lines of a wait in the viewer fit the actionbar and say what is waited for", () => {
    for (const code of LANGS) {
        const lines = readFileSync(join(TEXTS, `${code}.lang`), "utf8").trimEnd().split("\n"), at = lines.indexOf("## photo v0.3");
        assert.ok(at > 0 && lines.lastIndexOf("## photo v0.3") === at, `${code}: the block`);
        const rest = lines.slice(at + 1), end = rest.findIndex((l) => l.startsWith("## "));
        assert.deepEqual((end < 0 ? rest : rest.slice(0, end)).filter((l) => l).map((l) => l.split("=")[0]), ["filmcam.viewer.preparing", "filmcam.viewer.opening", "filmcam.status.last_photo", "filmcam.cmd.inspect.formats"], code);
        const l = readLang(code);
        for (const k of ["filmcam.viewer.preparing", "filmcam.viewer.opening"]) assert.ok([...l.get(k).replace("%s", "99%")].length <= 48, `${code}: "${l.get(k)}"`);
        assert.match(l.get("filmcam.viewer.preparing"), /negative|[Нн]егатив/);
        assert.match(l.get("filmcam.viewer.opening"), /snapshot|[Сс]нимок/);
        assert.equal(l.get("filmcam.cmd.inspect.picture").split("%s").length, 5, "width, height, format, readable");
    }
});
