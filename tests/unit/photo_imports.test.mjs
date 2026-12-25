// The new drawing's modules (scripts/core/photo/, docs/v0.3-PLAN.md section 1): who may import whom, nothing of Minecraft, and
// what the engine may reach. Areas that work beside each other meet only in the signatures of section 7; an import against
// the direction ties them together or closes a circle. This file stays the lead's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src/behavior_pack/scripts"), PHOTO = join(SCRIPTS, "core/photo");
/** From the trial merge on (section 7) no module of core/photo/ may switch the type check off; until then an area may, for a while. */
const TRIAL_MERGED = false;

const LEAVES = ["looks", "surface", "settings"];
const PICTURE = [...LEAVES, "thin", "palette"];
const DRAWING = ["families", "tiles", "grounds", "patterns", "raster", "blocks", "plants", "mobs", "compose", "air", "enlarge", "processes"];
/** What each module may import of core/photo/. families.js is a table of names without any import: the capture takes a surface's tag from it. */
const MAY = {
    looks: [], settings: [], surface: ["looks"], families: [], palette: [],
    hit: LEAVES, thin: LEAVES, corner_light: LEAVES,
    capture: [...LEAVES, "hit", "thin", "corner_light", "families"],
    film: [...LEAVES, "thin"],
    picture: PICTURE,
    ...Object.fromEntries(DRAWING.slice(1).map((m) => [m, [...PICTURE, "picture", ...DRAWING]])),
    draw: [...PICTURE, "picture", ...DRAWING, "film"],
    picture_text: ["palette"],
};
/** Of the rest of the add-on: these pure modules (null = anything of theirs), of codec.js and develop.js just these names, and data/. */
const OUTSIDE = {
    raymath: null, reach: null, sky: null, pixel: null, mobmodels: null,
    codec: ["base64urlEncode", "base64urlDecode", "encodeP1Tokens", "decodeP1Tokens", "utf8Bytes"],
    develop: ["LEVELS", "levelIndex", "brightness", "dayLight", "lightFactors", "openSkyLevel", "FULL_DAY", "WARM_TINT", "FACE_SHADE",
        "FACE_SHADE_V020", "TINT_TEXTURE_V020", "textureColor", "prepareDevelop", "bindFrame", "developPixel", "pixelColor", "albedoColor",
        "shadeOf", "hazed", "rgbCode", "greyCode", "groundOf", "IR_HAZE", "IR_RAMP", "irLevel", "NIGHT_EXP", "NIGHT_GAIN", "NIGHT_RAMP",
        "nightBrightness", "rampColor"],
};
/** What the engine and main.js may import of core/photo/. */
const FOR_THE_ENGINE = ["settings", "capture", "film", "draw", "picture_text", "tiles"];
/** What a module of core/ may import of it: a picture's glyphs need its codes' colours. Whoever needs more asks the lead, who writes it here. */
const FOR_CORE = { glyphs: ["palette"] };

const uncommented = (/** @type {string} */ s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
/** The static imports and re-exports of a source: [module, names | null for a whole module]. */
function importsOf(/** @type {string} */ source) {
    const out = [], s = uncommented(source);
    for (const m of s.matchAll(/^\s*(?:import|export)\s+(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+["']([^"']+)["']/gm)) out.push({ from: m[2], names: m[1].startsWith("*") ? null : m[1].slice(1, -1).split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean) });
    const all = [...s.matchAll(/\bfrom\s+["'][^"']+["']/g)].length + [...s.matchAll(/^\s*import\s+["']|\bimport\s*\(/gm)].length;
    assert.equal(out.length, all, "every import has a form this test can read");
    return out;
}
/** Every module of core/photo/ a source outside it names, whatever the form: `from "..."`, `import "..."`, `import("...")`. */
const photoOf = (/** @type {string} */ source) => [...uncommented(source).matchAll(/\b(?:from|import)\s*\(?\s*["'`](?:[^"'`]*\/)?photo\/(\w+)\.js["'`]/g)].map((m) => m[1]);
const files = readdirSync(PHOTO).filter((f) => f.endsWith(".js")).sort(), sources = new Map(files.map((f) => [f.slice(0, -3), readFileSync(join(PHOTO, f), "utf8")]));

test("photo: every module of core/photo/ has a place in the plan's map, and every place is taken", () => {
    assert.deepEqual([...sources.keys()].filter((m) => !Object.hasOwn(MAY, m)), [], "a module the map does not know");
    assert.deepEqual(Object.keys(MAY).filter((m) => !sources.has(m)), [], "a module that is gone");
});

test("photo: no module names a Minecraft module", () => {
    for (const [m, s] of sources) assert.ok(!s.includes("@minecraft/"), `${m}.js`);
});

test("photo: the import direction of the plan; from outside only the named pure modules and data/", () => {
    for (const [m, s] of sources) for (const { from, names } of importsOf(s)) {
        const path = relative(SCRIPTS, normalize(join(PHOTO, from))), say = `${m}.js imports ${from}`; assert.ok(existsSync(join(SCRIPTS, path)), say);
        if (path.startsWith("core/photo/")) assert.ok(MAY[m].includes(path.slice(11, -3)), say);
        else if (path.startsWith("data/")) assert.ok(names, `${say} by name`);
        else {
            const o = path.match(/^core\/(\w+)\.js$/)?.[1] ?? ""; assert.ok(Object.hasOwn(OUTSIDE, o), say);
            if (OUTSIDE[o]) for (const n of names ?? ["*"]) assert.ok(OUTSIDE[o].includes(n), `${say}: ${n}`);
        }
    }
});

test("photo: no circle among the modules", () => {
    const state = new Map();
    const visit = (/** @type {string} */ m, /** @type {string[]} */ way) => {
        assert.notEqual(state.get(m), "open", [...way, m].join(" -> ")); if (state.has(m)) return;
        state.set(m, "open"); for (const { from } of importsOf(sources.get(m))) if (from.startsWith("./")) visit(from.slice(2, -3), [...way, m]); state.set(m, "done");
    };
    for (const m of sources.keys()) visit(m, []);
    assert.equal(state.size, sources.size);
});

test("photo: the engine and main.js import the facade modules and nothing deeper, the rest of core/ what the map lists, everybody else nothing", () => {
    const all = readdirSync(SCRIPTS, { recursive: true }).map((f) => String(f).replaceAll("\\", "/")).filter((f) => f.endsWith(".js") && !f.startsWith("core/photo/")); assert.ok(all.length > 60 && all.includes("commands.js") && all.includes("core/queue.js"));
    for (const f of all) {
        const may = f === "main.js" || f.startsWith("engine/") ? FOR_THE_ENGINE : FOR_CORE[f.match(/^core\/(\w+)\.js$/)?.[1] ?? ""] ?? [];
        for (const m of photoOf(readFileSync(join(SCRIPTS, f), "utf8"))) assert.ok(may.includes(m), `${f} imports core/photo/${m}.js`);
    }
    assert.deepEqual(photoOf(`import { a } from "./photo/film.js"; import "../core/photo/hit.js";\nconst q = await import('../core/photo/patterns.js'); // from "./photo/air.js"`), ["film", "hit", "patterns", "air"], "the forms it reads");
});

test("photo: no module switches the type check off", { skip: TRIAL_MERGED ? false : "from the trial merge on" }, () => {
    for (const [m, s] of sources) assert.ok(!s.includes("@ts-nocheck"), `${m}.js`);
});
