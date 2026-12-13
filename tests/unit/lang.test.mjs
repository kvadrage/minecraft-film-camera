// Lang files, item/block names — run: npm test
// Rules from Prank Chest (skill bedrock-addon-pipeline, references/pipeline.md §5, §9), each verified in game.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isPixelGlyph } from "../../src/behavior_pack/scripts/text.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP = join(ROOT, "src/behavior_pack");
const TEXTS = join(ROOT, "src/resource_pack/texts");
const LANGS = JSON.parse(readFileSync(join(TEXTS, "languages.json"), "utf8"));
const NS = "filmcam";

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

/** Keys the pack uses: "<ns>.x" string literals, plus `<ns>.x.${…}` template prefixes (as "<ns>.x.*"). */
function usedKeys() {
    const keys = new Set();
    const scan = (dir) => {
        if (!existsSync(dir)) return;
        for (const f of readdirSync(dir, { withFileTypes: true })) {
            const p = join(dir, f.name);
            if (f.isDirectory()) scan(p);
            else if (/\.(js|json)$/.test(f.name)) {
                const s = readFileSync(p, "utf8");
                for (const m of s.matchAll(new RegExp(`["'\`](${NS}\\.[a-z0-9_.]+)["'\`]`, "g"))) keys.add(m[1]);
                for (const m of s.matchAll(new RegExp(`\`(${NS}\\.[a-z0-9_.]*)\\$\\{`, "g"))) keys.add(`${m[1]}*`);
                // `${NS}.x` in scripts (text.js exports NS)
                for (const m of s.matchAll(/`\$\{NS\}(\.[a-z0-9_.]+)`/g)) keys.add(`${NS}${m[1]}`);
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

test("languages.json lists exactly the .lang files; en_GB is a copy of en_US", () => {
    const files = readdirSync(TEXTS).filter((f) => f.endsWith(".lang")).map((f) => f.slice(0, -5)).sort();
    assert.deepEqual([...LANGS].sort(), files);
    if (LANGS.includes("en_GB")) assert.deepEqual([...readLang("en_GB")], [...readLang("en_US")]);
});

test("every lang key the pack uses exists in every language", () => {
    const keys = [...usedKeys()];
    const fixed = keys.filter((k) => !k.endsWith("*")), dynamic = keys.filter((k) => k.endsWith("*"));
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

test("lang values don't start or end with a space (Bedrock may trim them)", () => {
    for (const code of LANGS) for (const [k, v] of readLang(code)) assert.equal(v, v.trim(), `${code} ${k}`);
});

test("texts use only characters the game's pixel font has (one other glyph turns a whole page into a thin font)", () => {
    for (const code of LANGS) {
        for (const [k, v] of readLang(code)) assert.deepEqual([...v].filter((ch) => !isPixelGlyph(ch)), [], `${code} ${k}`);
    }
});

test("item/block names are lang keys that read as the English name (a dedicated server prints the key itself)", () => {
    // BDS fills item names into vanilla command feedback (/give …) from its own English table, which has no
    // add-on keys, and prints the display_name value as is (retail 1.26.70.3 on BDS 1.26.70.3: «Вы получили
    // prankchest.item.prank_chest * 1»). With the English name as the key the server prints a real name;
    // clients still translate the key from the RP lang files.
    const en = readLang("en_US");
    for (const { file, key } of displayNames()) {
        assert.ok(!/\s|=/.test(key), `${file}: a lang key can't hold spaces or '=' ("${key}")`);
        assert.equal(en.get(key), key, `${file}: the key "${key}" must read as its English name (en_US: ${key}=${key})`);
        for (const code of LANGS) assert.ok(readLang(code).get(key), `${code}: ${key}`);
    }
});
