// Lang keys the code uses vs the lang files — run: node --test tests/unit/keys.test.mjs
// The contract is the spec's §13 (message table, names, modes, processes, tiers) plus every key the pure modules
// (src/behavior_pack/scripts/core/*.js) write as a string literal or list in an exported key table. Each must exist in
// en_US, en_GB and ru_RU with exactly its number of %s. The format rules of the texts are in tests/unit/lang.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { captionLangKeys, BIOME_EN } from "../../src/behavior_pack/scripts/core/caption.js";
import { KEY_ARGS, HANDBOOK_NAME_KEY, langKeys } from "../../src/behavior_pack/scripts/core/guide_content.js";
import { OPTIONS, VALUE_KEYS, settingsLangKeys } from "../../src/behavior_pack/scripts/core/settings.js";
import { refusalKey } from "../../src/behavior_pack/scripts/core/standing.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPTS = join(ROOT, "src/behavior_pack/scripts");
const CORE = join(SCRIPTS, "core");
const TEXTS = join(ROOT, "src/resource_pack/texts");
const LANGS = ["en_US", "en_GB", "ru_RU"];

/** key → value of one lang file (comments and blank lines skipped). */
function readLang(code) {
    const out = new Map();
    for (const line of readFileSync(join(TEXTS, `${code}.lang`), "utf8").split("\n")) {
        if (!line.trim() || line.startsWith("##")) continue;
        const i = line.indexOf("=");
        if (i > 0) out.set(line.slice(0, i), line.slice(i + 1));
    }
    return out;
}
const LANG = Object.fromEntries(LANGS.map((c) => [c, readLang(c)]));
/** Number of placeholders in a value. @param {string} v */
const argc = (v) => (v.match(/%(\d+\$)?[sd]/g) ?? []).length;

/**
 * The spec's §13 contract: key → number of %s. Names (§1, decisions 1, 12, 17) use the name-key rule; messages are
 * filmcam.msg.<table key>. The last group are keys the spec's forms need but its table doesn't name (spec gaps).
 */
const M = "filmcam.msg.";
const CONTRACT = Object.freeze({
    // names
    FilmCamera: 0, FilmRoll: 0, ExposedFilm: 0, Snapshot: 0, DarkroomTable: 0, PhotoFrame: 0, NightDeveloper: 0,
    InfraredDeveloper: 0, CameraHandbook: 0,
    "filmcam.action.camera": 0, "filmcam.action.look": 0,
    "filmcam.mode.plain": 0, "filmcam.mode.night": 0, "filmcam.mode.thermal": 0,
    "filmcam.process.as_shot": 0, "filmcam.process.bw": 0, "filmcam.process.color": 0, "filmcam.process.night": 0,
    "filmcam.process.ir": 0, "filmcam.process.negative": 0,
    "filmcam.tier.fine": 0, "filmcam.tier.text": 0,
    // the message table
    [`${M}vf.status`]: 4, [`${M}vf.status_nofilm`]: 2,
    [`${M}hint.touch`]: 1, [`${M}hint.keyboard`]: 0, [`${M}hint.controller`]: 1, [`${M}hint.first`]: 1,
    // (refuse.perspective, §13's 'Switch to first person to aim', is gone: 'only if R8 fails' — R8 passed, the raise sets
    // first person itself and no code ever showed the line)
    [`${M}refuse.still`]: 0, [`${M}refuse.air`]: 0, [`${M}refuse.water`]: 0, [`${M}refuse.ride`]: 0, [`${M}refuse.locked`]: 0,
    [`${M}lowered.hurt`]: 0, [`${M}lowered.moved`]: 0,
    [`${M}film.loaded`]: 1, [`${M}film.none`]: 0,
    // v0.2 (the instant shutter): shot.click, shot.exposing ('Exposing… %s') and shot.lost_camera are retired — 'Click!
    // Frames left: N' (shot.done) shows at once, no frame waits on the screen, and the commit needs no camera
    [`${M}shot.done`]: 1, [`${M}shot.busy`]: 0, [`${M}shot.lost_film`]: 0,
    [`${M}film.finished`]: 0, [`${M}film.make_room`]: 0, [`${M}inv.full`]: 0,
    [`${M}store.full`]: 0, [`${M}store.share`]: 0, [`${M}store.op_hint`]: 0,
    [`${M}menu.title`]: 0, [`${M}menu.film`]: 3, [`${M}menu.nofilm`]: 1, [`${M}menu.exposing`]: 0,
    [`${M}menu.btn.eject`]: 0, [`${M}menu.btn.mode`]: 1, [`${M}menu.btn.zoom`]: 1, [`${M}menu.btn.picture`]: 1, [`${M}menu.btn.help`]: 0,
    [`${M}eject.body`]: 1, [`${M}eject.body_empty`]: 0, [`${M}eject.no`]: 0, [`${M}eject.yes`]: 0,
    [`${M}item.camera`]: 1, [`${M}item.exposed`]: 1, [`${M}item.snapshot`]: 1, [`${M}item.handbook`]: 1,
    [`${M}vframe.snapshot`]: 0, [`${M}vframe.refused`]: 0,
    [`${M}frame.empty`]: 0, [`${M}frame.hold`]: 0, [`${M}frame.view_only`]: 0, [`${M}frame.limit`]: 1,
    // v0.2: a Photo Frame over a record this version cannot read (a later version's) — a tap's line and a breaker's
    [`${M}frame.unreadable`]: 0, [`${M}frame.kept`]: 0,
    [`${M}dark.film`]: 2, [`${M}dark.process`]: 1, [`${M}dark.costs`]: 1, [`${M}dark.ok`]: 0, [`${M}dark.missing`]: 1, [`${M}dark.room`]: 1,
    [`${M}dark.btn.develop`]: 1, [`${M}dark.btn.bw`]: 0, [`${M}dark.btn.change`]: 0, [`${M}dark.btn.negatives`]: 0,
    [`${M}dark.or`]: 2, [`${M}dark.done`]: 1,
    [`${M}dark.blank`]: 1, [`${M}dark.all_blank`]: 0, [`${M}dark.btn.discard`]: 0,
    [`${M}dark.developing`]: 1, [`${M}dark.changed`]: 0,
    [`${M}viewer.title`]: 4, [`${M}viewer.damaged`]: 0, [`${M}viewer.blank`]: 0,
    [`${M}cmd.no_player`]: 0, [`${M}cmd.bad_word`]: 1, [`${M}cmd.pruned`]: 2,
    [`${M}viewer.btn.next`]: 0, [`${M}viewer.btn.prev`]: 0, [`${M}viewer.btn.details`]: 0, [`${M}viewer.btn.take`]: 0,
    [`${M}caption.by`]: 1, [`${M}caption.day`]: 2, [`${M}caption.where`]: 2, [`${M}caption.coords`]: 1, [`${M}caption.in`]: 1,
    // the handbook (§11, §13 book.* / guide.* / settings.*): titles, navigation, settings — the rest is guide_content's KEY_ARGS
    "filmcam.book.camera": 0, "filmcam.book.film": 0, "filmcam.book.darkroom": 0, "filmcam.book.snapshots": 0,
    "filmcam.book.settings": 0, "filmcam.book.other_controls": 0,
    "filmcam.settings.caption_coords": 1, "filmcam.settings.telephoto": 1, "filmcam.settings.capture_load": 1,
    "filmcam.settings.on": 0, "filmcam.settings.off": 0, "filmcam.settings.normal": 0, "filmcam.settings.light": 0,
    "filmcam.settings.reset": 0, "filmcam.settings.only_ops": 0,
    // spec gaps: §7 a blank frame's title 'Frame 3/12'; §8 the ModalForm's dropdown label and frame toggles 'Frame 3 ∙ Night view ∙ 2×'
    [`${M}viewer.title_blank`]: 2, [`${M}dark.choice`]: 0, [`${M}dark.frame`]: 3,
});

/**
 * The lang keys written in scripts: "filmcam.x" literals (fixed), "filmcam.x." literals and `filmcam.x.${…}` templates
 * (prefixes), and `${NS}.x` / `${NS}.x.${…}` (text.js NS) in the same two forms.
 * @param {string[]} files
 */
function scanKeys(files) {
    const fixed = new Map(), prefixes = new Map();
    /** @param {Map<string, string[]>} m @param {string} k @param {string} f */
    const add = (m, k, f) => m.set(k, [...(m.get(k) ?? []), f]);
    for (const p of files) {
        const f = p.slice(ROOT.length + 1);
        const s = readFileSync(p, "utf8");
        for (const m of s.matchAll(/["'`](filmcam\.[a-z0-9_.]+)["'`]/g)) add(m[1].endsWith(".") ? prefixes : fixed, m[1], f);
        for (const m of s.matchAll(/`(filmcam\.[a-z0-9_.]*)\$\{/g)) add(prefixes, m[1], f);
        for (const m of s.matchAll(/`\$\{NS\}(\.[a-z0-9_.]+)`/g)) add(m[1].endsWith(".") ? prefixes : fixed, `filmcam${m[1]}`, f);
        for (const m of s.matchAll(/`\$\{NS\}(\.[a-z0-9_.]*)\$\{/g)) add(prefixes, `filmcam${m[1]}`, f);
    }
    return { fixed, prefixes };
}
const jsIn = (dir) => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".js")).map((n) => join(dir, n)) : []);
const CORE_FILES = jsIn(CORE);
const SCRIPT_FILES = [...jsIn(SCRIPTS), ...CORE_FILES, ...jsIn(join(SCRIPTS, "engine"))];

/** key → %s count from the core modules' exported key tables. */
function exportedKeys() {
    const out = new Map();
    for (const [k, n] of Object.entries(captionLangKeys())) out.set(k, n);
    for (const [k, n] of Object.entries(KEY_ARGS)) out.set(k, n);
    for (const o of OPTIONS) out.set(o.label, 1);
    for (const k of Object.values(VALUE_KEYS)) out.set(k, 0);
    for (const r of ["still", "air", "water", "ride", "locked"]) out.set(/** @type {string} */ (refusalKey(/** @type {any} */ (r))), 0);
    return out;
}

test("the spec's §13 contract: every key exists in en_US, en_GB and ru_RU with exactly its number of %s", () => {
    assert.ok(Object.keys(CONTRACT).length > 110);
    for (const code of LANGS) {
        const lang = LANG[code];
        assert.deepEqual(Object.keys(CONTRACT).filter((k) => !lang.has(k)), [], `${code} misses contract keys`);
        for (const [k, n] of Object.entries(CONTRACT)) assert.equal(argc(lang.get(k)), n, `${code} ${k}="${lang.get(k)}": %s count`);
    }
});

test("every key written as a literal in scripts/core/*.js exists in all three files; every prefix has keys", () => {
    assert.ok(CORE_FILES.length >= 10, "the core modules are there");
    const { fixed, prefixes } = scanKeys(CORE_FILES);
    assert.ok(fixed.size >= 100, `the scan finds the core's keys (${fixed.size})`);
    for (const code of LANGS) {
        const lang = LANG[code];
        const missing = [...fixed].filter(([k]) => !lang.has(k)).map(([k, f]) => `${k} (${[...new Set(f)].join(", ")})`);
        assert.deepEqual(missing, [], `${code} misses keys the core uses`);
        for (const [p, f] of prefixes) assert.ok([...lang.keys()].some((k) => k.startsWith(p) && k.length > p.length), `${code}: no key for the prefix ${p} (${f.join(", ")})`);
    }
});

test("the core modules' key tables (captions, handbook, settings, refusals) exist with their %s counts", () => {
    const keys = exportedKeys();
    assert.ok(keys.size >= 150, `key tables loaded (${keys.size})`);
    assert.equal(refusalKey("spectator"), null, "a Spectator gets no message");
    assert.ok(keys.has(HANDBOOK_NAME_KEY) && keys.has("filmcam.msg.caption.by") && keys.has("filmcam.settings.on"));
    for (const k of langKeys()) assert.ok(keys.has(k), `${k}: guide_content.langKeys() lists a key without a %s count`);
    for (const k of settingsLangKeys()) assert.ok(keys.has(k), `${k}: settingsLangKeys()`);
    for (const code of LANGS) {
        const lang = LANG[code];
        for (const [k, n] of keys) {
            assert.ok(lang.has(k), `${code}: ${k}`);
            assert.equal(argc(lang.get(k)), n, `${code} ${k}="${lang.get(k)}": %s count`);
        }
    }
});

test("the code and the contract agree on %s counts wherever both name a key", () => {
    const keys = exportedKeys();
    for (const [k, n] of Object.entries(CONTRACT)) if (keys.has(k)) assert.equal(keys.get(k), n, k);
});

test("biome names: en_US holds caption.js's BIOME_EN, and no biome key the code can't produce", () => {
    const en = LANG.en_US;
    const expected = new Set(Object.keys(BIOME_EN).map((s) => `filmcam.biome.${s}`));
    for (const [s, name] of Object.entries(BIOME_EN)) assert.equal(en.get(`filmcam.biome.${s}`), name, s);
    for (const code of LANGS) {
        const extra = [...LANG[code].keys()].filter((k) => k.startsWith("filmcam.biome.") && !expected.has(k));
        assert.deepEqual(extra, [], `${code}: biome keys caption.js doesn't know`);
    }
    // Russian biome names are translated, not left in English
    for (const k of expected) assert.notEqual(LANG.ru_RU.get(k), en.get(k), `ru_RU ${k}`);
});

/** Lang keys the pack's content names: every "filmcam.…" string in the generated BP items and blocks (interact buttons). */
function contentKeys() {
    const out = new Set();
    for (const dir of ["items", "blocks"]) {
        const d = join(ROOT, "src/behavior_pack", dir);
        for (const n of existsSync(d) ? readdirSync(d).filter((x) => x.endsWith(".json")) : []) {
            for (const m of readFileSync(join(d, n), "utf8").matchAll(/"(filmcam\.[a-z0-9_.]+)"/g)) out.add(m[1]);
        }
    }
    return out;
}

/** v0.1 lines that v0.2 no longer shows (docs/v0.2-PLAN.md S: the instant shutter). */
const RETIRED = [`${M}shot.click`, `${M}shot.exposing`, `${M}shot.lost_camera`];
/**
 * Contract keys no code shows that stay on purpose: §13's viewer title (the viewers title with filmcam.viewer.title
 * since v0.1; tests/unit/e2e_forms.test.mjs renders this one as its sample line).
 */
const UNSHOWN_KEPT = [`${M}viewer.title`];

test("no dead contract keys: every filmcam.* key the contract lists is still written in the scripts, listed in a core key table or named by the pack's items — a line the game stopped showing leaves the lang files (v0.2: 'Exposing… %s', 'Click!', 'the camera left your inventory')", () => {
    const { fixed, prefixes } = scanKeys(SCRIPT_FILES);
    const tables = exportedKeys(), content = contentKeys();
    assert.ok(content.has("filmcam.action.camera") && content.has("filmcam.action.look"), "the items' interact buttons are found");
    const used = (/** @type {string} */ k) => fixed.has(k) || tables.has(k) || content.has(k) || [...prefixes.keys()].some((p) => k.startsWith(p));
    assert.deepEqual(Object.keys(CONTRACT).filter((k) => k.startsWith("filmcam.") && !used(k)), UNSHOWN_KEPT, "contract keys nothing shows any more");
    for (const k of RETIRED) {
        assert.ok(!used(k) && !Object.prototype.hasOwnProperty.call(CONTRACT, k), `${k}: retired`);
        for (const code of LANGS) assert.ok(!LANG[code].has(k), `${code}: ${k} is a line no code shows`);
    }
    // the check bites: a contract key that IS shown passes, a made-up one would not
    assert.ok(used(`${M}shot.done`) && used("filmcam.tier.fine") && !used("filmcam.msg.shot.made_up"));
});

test("the refusal lines are exactly the reasons canRaise gives (core/standing.js): the prefix 'filmcam.msg.refuse.' alone would keep any line under it alive — 'Switch to first person to aim' was one no code could show", () => {
    const REASONS = ["still", "air", "water", "ride", "locked"];
    const want = REASONS.map((r) => refusalKey(/** @type {any} */ (r))).sort();
    assert.deepEqual(want, REASONS.map((r) => `${M}refuse.${r}`).sort());
    // every reason canRaise's source can return has its line (the Refusal type, read from the module itself)
    const src = readFileSync(join(CORE, "standing.js"), "utf8");
    const returned = [...new Set([...src.matchAll(/\bno\("([a-z]+)"\)/g)].map((m) => m[1]))].filter((r) => r !== "spectator").sort();
    assert.deepEqual(returned, [...REASONS].sort(), "canRaise's reasons");
    for (const code of LANGS) {
        assert.deepEqual([...LANG[code].keys()].filter((k) => k.startsWith(`${M}refuse.`)).sort(), want, `${code}: the refusal lines`);
    }
    assert.ok(!Object.prototype.hasOwnProperty.call(CONTRACT, `${M}refuse.perspective`));
});

test("no orphan keys: every lang key is in the contract, in a core key table, or written in the scripts", () => {
    const { fixed, prefixes } = scanKeys(SCRIPT_FILES);
    const known = new Set([...Object.keys(CONTRACT), ...exportedKeys().keys(), ...fixed.keys()]);
    for (const code of LANGS) {
        const orphans = [...LANG[code].keys()].filter((k) => !known.has(k) && ![...prefixes.keys()].some((p) => k.startsWith(p)));
        assert.deepEqual(orphans, [], `${code}: keys nothing uses (a typo, or a key the contract should list)`);
    }
});
