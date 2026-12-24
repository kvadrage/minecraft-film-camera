// src/behavior_pack/scripts/core/guide_content.js — run: node --test tests/unit/guide_content.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
    MAX_LINES, VANILLA_KEYS, HANDBOOK_NAME_KEY, KEY_ARGS, ICON, INPUT_KINDS, CONTROLS, SNEAK_SHOOT_CONTROLS, CAMERA_PAGE_ACTIONS, CHAPTERS, ACTION_KEYS,
    KIND_KEYS, inputKindOf, nextInputKind, zoomText, slotRaw, costLine, controlCell, controlLine, chapterLines, pageCount,
    mainPage, chapterPage, settingsPage, resetConfirm, pageBody, langKeys, modeLabel, processLabel, tierLabel, thermalLines,
    TIER_KEYS, MENU_FRAMES_KEY,
} from "../../src/behavior_pack/scripts/core/guide_content.js";
import { OPTIONS, VALUE_KEYS, defaults } from "../../src/behavior_pack/scripts/core/settings.js";
import { isPixelGlyph, NBSP } from "../../src/behavior_pack/scripts/text.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CORE = join(ROOT, "src/behavior_pack/scripts/core");

/** Shaped like the game's own tables (spec §4, §7, §8, §9); the engine passes the real ones. */
const RULES = Object.freeze({
    zoomSteps: [1, 1.5, 2],
    modes: ["plain", "night", "thermal"],
    filmFrames: 12,
    shareFrames: 96,
    framesPerPortion: 4,
    costs: [
        { process: "bw", slots: [{ ids: ["minecraft:ink_sac", "minecraft:black_dye"], count: 1 }] },
        { process: "color", slots: [{ ids: ["minecraft:red_dye"], count: 1 }, { ids: ["minecraft:yellow_dye"], count: 1 }, { ids: ["minecraft:blue_dye", "minecraft:lapis_lazuli"], count: 1 }] },
        { process: "night", slots: [{ ids: ["filmcam:night_developer"], count: 1 }] },
        { process: "ir", slots: [{ ids: ["filmcam:ir_developer"], count: 1 }] },
    ],
    asShot: { plain: "color", night: "night", thermal: "ir" },
    tiers: ["fine", "text"],
    // v0.2: core/queue.js PLAYER_CAPTURES_MAX, core/standing.js supported(a creative flyer), core/thermal.js XRAY_*
    captures: 3,
    creativeFlight: true,
    thermal: { span: 3, range: 28, players: "notSneaking" },
});
const nameOf = (id) => ({ text: `[${id}]` });
const TELE = { telephoto: true }, NO_TELE = { telephoto: false };
const ctx = (extra = {}) => ({ rules: RULES, nameOf, ...extra });
const STORY = ["camera", "film", "darkroom", "snapshots"];

/** The camera's build fallbacks (GuideRules.menuZoom = R5, sneakShoots = R1) in every combination. */
const FALLBACKS = [{}, { menuZoom: true }, { sneakShoots: true }, { menuZoom: true, sneakShoots: true }];

/** Every page a reader can reach, across input kinds, rights, the telephoto build and the camera's fallbacks. */
function allPages(rules = RULES) {
    const out = [mainPage()];
    for (const fb of FALLBACKS) for (const kind of INPUT_KINDS) for (const ch of STORY) {
        const c = { rules: { ...rules, ...fb }, nameOf, kind };
        for (let i = 0; i < pageCount(ch, c); i++) out.push(chapterPage(ch, i, c));
    }
    // the thermal view's other player rules (core/thermal.js XRAY_PLAYERS is one constant the owner may flip)
    for (const players of ["always", "never"]) {
        const c = { rules: { ...rules, thermal: { ...rules.thermal, players } }, nameOf };
        for (let i = 0; i < pageCount("camera", c); i++) out.push(chapterPage("camera", i, c));
    }
    const changed = { captionCoords: true, telephoto: false, captureLoad: "light" };
    for (const values of [defaults(), changed]) for (const isAdmin of [false, true]) for (const features of [TELE, NO_TELE]) {
        out.push(settingsPage({ rules, values, isAdmin, features }));
    }
    return out;
}

/** All { translate, with } nodes and all text nodes inside a RawMessage tree. */
function walk(raw, keys = [], texts = []) {
    if (raw === undefined || raw === null) return { keys, texts };
    if (typeof raw === "string") { texts.push(raw); return { keys, texts }; }
    if (raw.translate !== undefined) {
        keys.push(raw);
        for (const a of raw.with?.rawtext ?? []) walk(a, keys, texts);
    }
    if (raw.text !== undefined) texts.push(raw.text);
    for (const p of raw.rawtext ?? []) walk(p, keys, texts);
    return { keys, texts };
}

/** key → expected %s count: the handbook's own, the settings registry's, the vanilla words (0). */
function expectedArgs() {
    const m = new Map(Object.entries(KEY_ARGS));
    for (const o of OPTIONS) m.set(o.label, 1);
    for (const k of Object.values(VALUE_KEYS)) m.set(k, 0);
    for (const k of Object.values(VANILLA_KEYS)) m.set(k, 0);
    return m;
}

/** A plain-text rendering with keys in brackets (to compare generated content). */
function flat(raw) {
    if (raw === undefined || raw === null) return "";
    if (typeof raw === "string") return raw;
    if (raw.translate !== undefined) return `<${raw.translate}${(raw.with?.rawtext ?? []).map((a) => `|${flat(a)}`).join("")}>`;
    if (raw.text !== undefined) return raw.text;
    return (raw.rawtext ?? []).map(flat).join("");
}

test("main page: the handbook's name, one intro line, the five chapters for everyone in the spec's order", () => {
    const p = mainPage();
    assert.equal(HANDBOOK_NAME_KEY, "CameraHandbook");
    assert.deepEqual(p.title, { translate: "CameraHandbook" });
    assert.deepEqual(p.lines, [{ translate: "filmcam.book.intro" }]);
    assert.deepEqual(p.buttons.map((b) => b.id), ["camera", "film", "darkroom", "snapshots", "settings"]);
    assert.deepEqual(p.buttons.map((b) => b.label.translate), [
        "filmcam.book.camera", "filmcam.book.film", "filmcam.book.darkroom", "filmcam.book.snapshots", "filmcam.book.settings",
    ]);
    for (const b of p.buttons) assert.deepEqual(b.go, { to: "chapter", chapter: b.id, page: 0 });
    assert.deepEqual(CHAPTERS.map((c) => c.id), p.buttons.map((b) => b.id));
});

test("every page has 1–6 lines, in every input kind, for operators and members, with and without telephoto", () => {
    for (const p of allPages()) {
        assert.ok(p.lines.length >= 1, `${p.id}: empty page`);
        assert.ok(p.lines.length <= MAX_LINES, `${p.id}: ${p.lines.length} lines`);
        assert.ok(p.buttons.length >= 1, `${p.id}: no way back`);
    }
    assert.equal(MAX_LINES, 6);
});

test("a bigger cost table (or a longer ladder) still pages at 6 lines, nothing lost", () => {
    const procs = ["bw", "color", "night", "ir", "x1", "x2", "x3", "x4"];
    const rules = { ...RULES, zoomSteps: [1, 1.5, 2, 4, 8], costs: procs.map((p) => ({ process: p, slots: [{ ids: [`filmcam:${p}`], count: 2 }] })) };
    const c = { rules, nameOf };
    const pages = chapterLines("darkroom", c);
    for (const p of pages) assert.ok(p.length <= MAX_LINES);
    const text = pages.flat().map(flat).join("\n");
    for (const p of procs) assert.ok(text.includes(`[filmcam:${p}]${NBSP}×2`), p);
    for (const p of allPages(rules)) assert.ok(p.lines.length <= MAX_LINES, p.id);
});

test("every key on every page is ours (langKeys) or vanilla, with exactly its number of %s", () => {
    const args = expectedArgs();
    const ours = langKeys(RULES);
    const vanilla = new Set(Object.values(VANILLA_KEYS));
    const used = new Set();
    for (const p of allPages()) {
        const nodes = [p.title, ...p.lines, ...p.buttons.map((b) => b.label)].flatMap((r) => walk(r).keys);
        for (const n of nodes) {
            assert.ok(ours.has(n.translate) || vanilla.has(n.translate), `${p.id}: unknown key ${n.translate}`);
            assert.equal(n.with?.rawtext?.length ?? 0, args.get(n.translate), `${p.id}: ${n.translate} %s count`);
            used.add(n.translate);
        }
    }
    const rc = resetConfirm();
    for (const r of Object.values(rc)) for (const n of walk(r).keys) {
        assert.ok(ours.has(n.translate) || vanilla.has(n.translate), n.translate);
        assert.equal(n.with?.rawtext?.length ?? 0, args.get(n.translate), n.translate);
        used.add(n.translate);
    }
    // every key the module lists is reachable from some page (no dead lang lines)
    const unused = [...ours].filter((k) => !used.has(k));
    assert.deepEqual(unused, [], "keys no page ever shows");
});

test("langKeys lists exactly the lang keys written in guide_content.js and settings.js (both ways)", () => {
    const literal = new Set();
    for (const f of ["guide_content.js", "settings.js"]) {
        const src = readFileSync(join(CORE, f), "utf8");
        for (const m of src.matchAll(/["'`](filmcam\.[a-z0-9_.]+)["'`]/g)) literal.add(m[1]);
    }
    const listed = new Set([...langKeys()].filter((k) => k.startsWith("filmcam.")));
    assert.deepEqual([...listed].filter((k) => !literal.has(k)).sort(), [], "listed but never written");
    assert.deepEqual([...literal].filter((k) => !listed.has(k)).sort(), [], "written but not listed");
    assert.ok(langKeys().has("CameraHandbook"));
    for (const k of langKeys()) assert.ok(!/\s|=/.test(k) && (k === "CameraHandbook" || /^filmcam\.[a-z0-9_.]+$/.test(k)), k);
    for (const k of Object.values(VANILLA_KEYS)) assert.ok(!langKeys().has(k), `${k} is vanilla, not in our lang files`);
});

test("langKeys(rules) adds label keys for ids the spec doesn't name", () => {
    const rules = { ...RULES, modes: [...RULES.modes, "xray"], tiers: [...RULES.tiers, "huge"], costs: [...RULES.costs, { process: "sepia", slots: [] }] };
    const k = langKeys(rules);
    assert.ok(k.has("filmcam.mode.xray") && k.has("filmcam.tier.huge") && k.has("filmcam.process.sepia"));
    assert.ok(!langKeys(RULES).has("filmcam.mode.xray"));
    assert.deepEqual(modeLabel("night"), { translate: "filmcam.mode.night" });
    assert.deepEqual(processLabel("toString"), { translate: "filmcam.process.toString" }, "never an inherited property");
    assert.deepEqual(tierLabel("fine"), { translate: "filmcam.tier.fine" });
});

test("texts in the pages use only pixel-font glyphs; button labels carry no colour codes", () => {
    for (const p of allPages()) {
        for (const r of [p.title, ...p.lines, ...p.buttons.map((b) => b.label)]) {
            for (const t of walk(r).texts) assert.deepEqual([...t].filter((ch) => !isPixelGlyph(ch)), [], `${p.id}: ${JSON.stringify(t)}`);
        }
        for (const b of p.buttons) for (const t of walk(b.label).texts) assert.ok(!t.includes("§"), `${p.id} ${b.id}`);
        for (const l of p.lines) for (const t of walk(l).texts) assert.ok(!t.includes("§"), `${p.id}: no codes inside lines`);
    }
});

test("inputKindOf: lastInputModeUsed → the reader's controls; unknown → touch", () => {
    assert.equal(inputKindOf("Touch"), "touch");
    assert.equal(inputKindOf("KeyboardAndMouse"), "keyboard");
    assert.equal(inputKindOf("Gamepad"), "controller");
    assert.equal(inputKindOf("MotionController"), "controller");
    assert.equal(inputKindOf(undefined), "touch");
    assert.equal(inputKindOf("Mouse"), "touch");
    assert.deepEqual([...INPUT_KINDS], ["touch", "keyboard", "controller"]);
    assert.equal(nextInputKind("touch"), "keyboard");
    assert.equal(nextInputKind("keyboard"), "controller");
    assert.equal(nextInputKind("controller"), "touch");
});

test("the camera chapter starts with the reader's controls: a header and the five camera actions in order", () => {
    for (const kind of INPUT_KINDS) {
        const p = chapterPage("camera", 0, ctx({ kind }));
        assert.equal(p.lines.length, 1 + CAMERA_PAGE_ACTIONS.length);
        assert.equal(flat(p.lines[0]), `<filmcam.guide.ctl.header|<${KIND_KEYS[kind]}>>`);
        CAMERA_PAGE_ACTIONS.forEach((a, i) => assert.equal(flat(p.lines[i + 1]), `∙ ${flat(controlLine(a, kind))}`, `${kind} ${a}`));
    }
    assert.deepEqual([...CAMERA_PAGE_ACTIONS], ["shoot", "zoom", "mode", "lower", "menu"]);
});

test("controls per input kind follow spec §3: vanilla Sneak/Jump on touch and controller, keys only for the keyboard", () => {
    const S = `<${VANILLA_KEYS.sneak}>`, J = `<${VANILLA_KEYS.jump}>`;
    assert.equal(flat(controlCell("lower", "touch")), `<filmcam.guide.ctl.either|${J}|${S}>`);
    assert.equal(flat(controlCell("lower", "controller")), `<filmcam.guide.ctl.either|${S}|${J}>`);
    assert.equal(flat(controlCell("lower", "keyboard")), "<filmcam.guide.ctl.keyboard.lower>");
    assert.equal(flat(controlCell("menu", "touch")), `<filmcam.guide.ctl.touch.menu|${S}>`);
    assert.equal(flat(controlCell("menu", "controller")), `<filmcam.guide.ctl.controller.menu|${S}>`);
    assert.equal(flat(controlCell("menu", "keyboard")), "<filmcam.guide.ctl.keyboard.menu>");
    assert.equal(flat(controlLine("zoom", "keyboard")), "<filmcam.guide.act.zoom|<filmcam.guide.ctl.keyboard.zoom>>");
    assert.equal(controlLine("look", "touch"), undefined, "Look has no line of its own");
    assert.deepEqual(Object.keys(ACTION_KEYS), [...CAMERA_PAGE_ACTIONS]);
    assert.equal(controlCell(/** @type {any} */ ("dance"), "touch"), undefined);
    assert.equal(controlLine(/** @type {any} */ ("dance"), "touch"), undefined);
    // the keyboard never names Sneak/Jump words, touch and controller never name keyboard keys
    for (const c of CONTROLS) {
        assert.ok(!(c.keyboard.args ?? []).length, `${c.action}: keyboard keys are its own words`);
        assert.ok(!c.touch.key.includes("keyboard") && !c.controller.key.includes("keyboard"), c.action);
    }
});

test("touch: 'Lower: Jump or Sneak' — Jump first (the touch Sneak button is a toggle: a Sneak-lower leaves the reader crouched and the next Aim opens the menu); only the touch row", () => {
    const S = `<${VANILLA_KEYS.sneak}>`, J = `<${VANILLA_KEYS.jump}>`;
    for (const fb of [{}, { menuZoom: true }]) {
        const touch = chapterPage("camera", 0, ctx({ kind: "touch", rules: { ...RULES, ...fb } })).lines.map(flat);
        assert.equal(touch[4], `∙ <filmcam.guide.act.lower|<filmcam.guide.ctl.either|${J}|${S}>>`, JSON.stringify(fb));
        const pad = chapterPage("camera", 0, ctx({ kind: "controller", rules: { ...RULES, ...fb } })).lines.map(flat);
        assert.equal(pad[4], `∙ <filmcam.guide.act.lower|<filmcam.guide.ctl.either|${S}|${J}>>`, "the controller keeps Sneak first");
        const kb = chapterPage("camera", 0, ctx({ kind: "keyboard", rules: { ...RULES, ...fb } })).lines.map(flat);
        assert.equal(kb[4], "∙ <filmcam.guide.act.lower|<filmcam.guide.ctl.keyboard.lower>>");
    }
    // the menu line still names Sneak: the camera menu is Sneak, then Aim / Shoot
    assert.equal(flat(controlCell("menu", "touch")), `<filmcam.guide.ctl.touch.menu|${S}>`);
    const lower = CONTROLS.find((c) => c.action === "lower");
    assert.deepEqual([lower?.touch.args, lower?.controller.args], [["jump", "sneak"], ["sneak", "jump"]]);
});

test("[Other controls] cycles touch → keyboard → controller on the controls page; Next and Back keep the kind", () => {
    let kind = "touch";
    for (const expected of ["keyboard", "controller", "touch"]) {
        const p = chapterPage("camera", 0, ctx({ kind }));
        const b = p.buttons.find((x) => x.id === "other_controls");
        assert.deepEqual(b?.go, { to: "chapter", chapter: "camera", page: 0, kind: expected });
        kind = expected;
    }
    const p0 = chapterPage("camera", 0, ctx({ kind: "controller" }));
    assert.deepEqual(p0.buttons.map((b) => b.id), ["next", "other_controls", "back"], "most used first");
    assert.deepEqual(p0.buttons[0].go, { to: "chapter", chapter: "camera", page: 1, kind: "controller" });
    assert.deepEqual(p0.buttons[2].go, { to: "main" });
    const p1 = chapterPage("camera", 1, ctx({ kind: "controller" }));
    assert.ok(!p1.buttons.some((b) => b.id === "other_controls"), "only on the controls page");
    assert.deepEqual(p1.buttons.find((b) => b.id === "back")?.go, { to: "chapter", chapter: "camera", page: 0, kind: "controller" });
    assert.equal(chapterPage("camera", 0, ctx({ kind: /** @type {any} */ ("vr") })).lines[0].with.rawtext[0].translate, KIND_KEYS.touch);
});

test("zoom line comes from the ladder the game offers (telephoto steps only when passed in)", () => {
    const zoomLine = (rules) => chapterLines("camera", { rules, nameOf }).flat().map(flat).find((l) => l.includes("filmcam.guide.camera.zoom"));
    assert.equal(zoomLine(RULES), "∙ <filmcam.guide.camera.zoom|1×\u00a0∙ 1.5×\u00a0∙ 2×>");
    assert.equal(zoomLine({ ...RULES, zoomSteps: [1, 1.5, 2, 4, 8] }), "∙ <filmcam.guide.camera.zoom|1×\u00a0∙ 1.5×\u00a0∙ 2×\u00a0∙ 4×\u00a0∙ 8×>");
    assert.equal(zoomLine({ ...RULES, zoomSteps: [] }), undefined, "no ladder, no line (never a made-up one)");
    assert.equal(zoomText(1.5), "1.5×");
    assert.equal(zoomText(2), "2×");
    assert.equal(zoomText(1.4999999), "1.5×");
    const modes = chapterLines("camera", ctx()).flat().map(flat).find((l) => l.includes("filmcam.guide.camera.modes"));
    assert.equal(modes, "∙ <filmcam.guide.camera.modes|<filmcam.mode.plain>\u00a0∙ <filmcam.mode.night>\u00a0∙ <filmcam.mode.thermal>>");
});

test("darkroom costs are generated from the cost table: 'Name ×N', alternatives with the darkroom's 'or'", () => {
    assert.equal(flat(slotRaw({ ids: ["minecraft:red_dye"], count: 1 }, nameOf)), `[minecraft:red_dye]${NBSP}×1`);
    assert.equal(flat(slotRaw({ ids: ["minecraft:blue_dye", "minecraft:lapis_lazuli"], count: 1 }, nameOf)),
        `<filmcam.msg.dark.or|[minecraft:blue_dye]|[minecraft:lapis_lazuli]>${NBSP}×1`);
    assert.equal(flat(slotRaw({ ids: ["a", "b", "c"], count: 3 }, nameOf)), `<filmcam.msg.dark.or|[a]|<filmcam.msg.dark.or|[b]|[c]>>${NBSP}×3`);
    assert.equal(flat(costLine(RULES.costs[1], nameOf)),
        `<filmcam.guide.dark.cost|<filmcam.process.color>|[minecraft:red_dye]${NBSP}×1 + [minecraft:yellow_dye]${NBSP}×1 + <filmcam.msg.dark.or|[minecraft:blue_dye]|[minecraft:lapis_lazuli]>${NBSP}×1>`);
    const pages = chapterLines("darkroom", ctx()).map((p) => p.map(flat));
    const costPage = pages.find((p) => p.some((l) => l.includes("filmcam.guide.dark.portion")));
    assert.ok(costPage);
    assert.equal(costPage[0], "<filmcam.guide.dark.portion|4>");
    assert.deepEqual(costPage.slice(1, 5).map((l) => l.match(/filmcam\.process\.(\w+)/)?.[1]), ["bw", "color", "night", "ir"]);
    assert.equal(costPage[5], "∙ <filmcam.guide.dark.creative>");
    // the guide follows the table: another cost or portion size shows at once
    const changed = { ...RULES, framesPerPortion: 3, costs: [{ process: "bw", slots: [{ ids: ["minecraft:black_dye"], count: 2 }] }] };
    const text = chapterLines("darkroom", { rules: changed, nameOf }).flat().map(flat);
    assert.ok(text.includes("<filmcam.guide.dark.portion|3>"));
    const costs = text.filter((l) => l.includes("filmcam.guide.dark.cost"));
    assert.deepEqual(costs, [`∙ <filmcam.guide.dark.cost|<filmcam.process.bw>|[minecraft:black_dye]${NBSP}×2>`]);
});

test("the portion line is a header ('… ∙ one portion costs:'): a cost line always follows it on its page, and no costs means no header", () => {
    for (const rules of [RULES, { ...RULES, costs: RULES.costs.slice(0, 1) }, { ...RULES, costs: [...RULES.costs, ...RULES.costs] }]) {
        const pages = chapterLines("darkroom", { rules, nameOf }).map((p) => p.map(flat));
        const page = pages.find((p) => p.some((l) => l.startsWith("<filmcam.guide.dark.portion|")));
        assert.ok(page, "the header is there");
        const at = page.findIndex((l) => l.startsWith("<filmcam.guide.dark.portion|"));
        assert.ok(page[at + 1]?.startsWith("∙ <filmcam.guide.dark.cost|"), `${rules.costs.length} costs: ${page[at + 1]}`);
    }
    const none = chapterLines("darkroom", { rules: { ...RULES, costs: [] }, nameOf }).flat().map(flat);
    assert.ok(!none.some((l) => l.includes("filmcam.guide.dark.portion")), "no cost table: no header left hanging");
    assert.ok(none.includes("∙ <filmcam.guide.dark.creative>"), "the creative line stays");
});

test("'As shot' lines come from the darkroom's mode → process table", () => {
    const first = chapterLines("darkroom", ctx())[0].map(flat);
    assert.deepEqual(first.slice(3, 6), [
        "∙ <filmcam.mode.plain> » <filmcam.process.color>",
        "∙ <filmcam.mode.night> » <filmcam.process.night>",
        "∙ <filmcam.mode.thermal> » <filmcam.process.ir>",
    ]);
    const other = chapterLines("darkroom", { rules: { ...RULES, asShot: { plain: "bw" } }, nameOf })[0].map(flat);
    assert.ok(other.includes("∙ <filmcam.mode.plain> » <filmcam.process.bw>"));
    assert.ok(!other.some((l) => l.includes("filmcam.mode.night")));
});

test("film chapter: frames per roll and each photographer's room in rolls (FILM_SHARE_MAX 96 / 12 = 8) come from the rules; Look follows the input kind", () => {
    const text = chapterLines("film", ctx({ kind: "keyboard" })).flat().map(flat);
    assert.ok(text.includes("∙ <filmcam.guide.film.frames|12>"));
    // the shutter refuses a photographer's 97th undeveloped frame (the 9th roll): the world's 192 / 12 = 16 is never the reader's room
    assert.ok(text.includes("∙ <filmcam.guide.film.store|8>"), JSON.stringify(text));
    assert.ok(!text.some((l) => l.includes("film.store|16")));
    assert.ok(text.includes("∙ <filmcam.guide.film.negatives|<filmcam.guide.ctl.keyboard.look>>"));
    const touch = chapterLines("film", ctx({ kind: "touch" })).flat().map(flat);
    assert.ok(touch.includes("∙ <filmcam.guide.film.negatives|<filmcam.guide.ctl.touch.look>>"));
    const other = chapterLines("film", { rules: { ...RULES, shareFrames: 48 }, nameOf }).flat().map(flat);
    assert.ok(other.includes("∙ <filmcam.guide.film.store|4>"));
    // a partial roll is no room for a roll (rounded down); no share at all leaves the line out
    assert.ok(chapterLines("film", { rules: { ...RULES, shareFrames: 100 }, nameOf }).flat().map(flat).includes("∙ <filmcam.guide.film.store|8>"));
    const none = chapterLines("film", { rules: { ...RULES, shareFrames: 0 }, nameOf }).flat().map(flat);
    assert.ok(!none.some((l) => l.includes("filmcam.guide.film.store")));
});

test("snapshots chapter: the picture tiers come from the rules; the vanilla item frame rules are there", () => {
    const text = chapterLines("snapshots", ctx()).flat().map(flat);
    assert.ok(text.includes("∙ <filmcam.guide.snap.tiers|<filmcam.tier.fine>\u00a0∙ <filmcam.tier.text>>"), JSON.stringify(text));
    // v0.2: the Simple tier is retired (the viewers cycle Fine and Text): no key table of the handbook names it
    assert.deepEqual(TIER_KEYS, { fine: "filmcam.tier.fine", text: "filmcam.tier.text" });
    assert.ok(!Object.keys(KEY_ARGS).includes("filmcam.tier.simple") && !langKeys().has("filmcam.tier.simple"));
    assert.ok(!allPages().some((p) => p.lines.map(flat).join("\n").includes("tier.simple")), "no page lists Simple");
    assert.ok(text.includes("∙ <filmcam.guide.snap.vframe_icon>"));
    assert.ok(text.includes("∙ <filmcam.guide.snap.vframe_refused>"));
    assert.ok(text.includes("∙ <filmcam.guide.snap.adventure>"));
});

test("snapshots chapter: decorated pots, shelves, armor stands and allays refuse them too — right under the item-frame refusal, on its page", () => {
    // core/press.js refuses an exposed film or a camera with shot frames there (integration 2026-12-13, spec §11): the
    // sweep can't see inside them, so the film would look orphaned and could be pruned at the cap
    for (const fb of FALLBACKS) for (const kind of INPUT_KINDS) {
        const pages = chapterLines("snapshots", ctx({ kind, rules: { ...RULES, ...fb } })).map((p) => p.map(flat));
        const page = pages.find((p) => p.includes("∙ <filmcam.guide.snap.vframe_refused>"));
        assert.ok(page, `${kind}: the item-frame page`);
        assert.equal(page[page.indexOf("∙ <filmcam.guide.snap.vframe_refused>") + 1], "∙ <filmcam.guide.snap.store_refused>", `${kind} ${JSON.stringify(fb)}`);
        assert.equal(pages.flat().filter((l) => l.includes("store_refused")).length, 1, "once");
    }
    assert.equal(KEY_ARGS["filmcam.guide.snap.store_refused"], 0);
});

test("missing rule data never throws and never invents a value: the line is left out", () => {
    const bare = { rules: /** @type {any} */ ({}), nameOf };
    for (const ch of STORY) {
        const pages = chapterLines(/** @type {any} */ (ch), bare);
        for (const p of pages) assert.ok(p.length >= 1 && p.length <= MAX_LINES);
        const text = pages.flat().map(flat).join("\n");
        for (const k of ["filmcam.guide.camera.zoom", "filmcam.guide.film.frames", "filmcam.guide.film.store", "filmcam.guide.dark.portion", "filmcam.guide.dark.cost", "filmcam.guide.snap.tiers",
            "filmcam.guide.camera.pending", "filmcam.guide.camera.xray", "filmcam.guide.camera.fly", "filmcam.guide.camera.thermal"]) {
            assert.ok(!text.includes(k), `${ch}: ${k}`);
        }
    }
    // the default item namer only strips the vanilla namespace
    const irCost = chapterLines("darkroom", { rules: RULES }).flat().map(flat).find((l) => l.includes("dark.cost|<filmcam.process.ir>"));
    assert.equal(irCost, `∙ <filmcam.guide.dark.cost|<filmcam.process.ir>|filmcam:ir_developer${NBSP}×1>`);
    const bwCost = chapterLines("darkroom", { rules: RULES }).flat().map(flat).find((l) => l.includes("dark.cost|<filmcam.process.bw>"));
    assert.ok(bwCost?.includes("<filmcam.msg.dark.or|ink_sac|black_dye>"), bwCost);
});

test("a fallback controls table (R1: Sneak takes the picture) changes the controls page", () => {
    const controls = CONTROLS.map((c) => (c.action === "shoot" ? { ...c, touch: { key: "filmcam.guide.ctl.touch.menu", args: /** @type {const} */ (["sneak"]) } } : c));
    const p = chapterPage("camera", 0, { rules: { ...RULES, controls }, nameOf, kind: "touch" });
    assert.equal(flat(p.lines[1]), `∙ <filmcam.guide.act.shoot|<filmcam.guide.ctl.touch.menu|<${VANILLA_KEYS.sneak}>>>`);
    assert.equal(flat(chapterPage("camera", 0, ctx({ kind: "touch" })).lines[1]), "∙ <filmcam.guide.act.shoot|<filmcam.guide.ctl.touch.shoot>>");
});

test("R5 fallback (menuZoom, the beta build): the zoom line adds 'or the camera menu', the menu line names the zoom and says it is kept", () => {
    for (const kind of INPUT_KINDS) {
        const on = chapterLines("camera", ctx({ kind, rules: { ...RULES, menuZoom: true } })).map((p) => p.map(flat));
        const off = chapterLines("camera", ctx({ kind })).map((p) => p.map(flat));
        const zoomCell = flat(controlCell("zoom", kind));
        assert.equal(on[0][2], `∙ <filmcam.guide.act.zoom|<filmcam.book.ctl.or_menu|${zoomCell}>>`, kind);
        assert.equal(off[0][2], `∙ <filmcam.guide.act.zoom|${zoomCell}>`, kind);
        assert.deepEqual(on[0].filter((_, i) => i !== 2), off[0].filter((_, i) => i !== 2), "only the zoom line changes on the controls page");
        assert.equal(on.length, off.length, "same pages");
        // the shot-and-menu page (v0.2: the instant shutter's lines come first, the thermal view has the next page)
        assert.deepEqual(on[2].slice(-2), ["∙ <filmcam.book.menu_zoom>", "∙ <filmcam.book.menu_keeps>"]);
        assert.equal(off[2].at(-1), "∙ <filmcam.guide.camera.menu>");
        assert.deepEqual(on[2].slice(0, -2), off[2].slice(0, -1), "the lines above the menu are the same");
        assert.ok(!on.flat().includes("∙ <filmcam.guide.camera.menu>") && !off.flat().some((l) => l.includes("filmcam.book.menu_")), "one menu line per build");
    }
    assert.equal(flat(controlLine("zoom", "controller", CONTROLS, { menuZoom: true })),
        "<filmcam.guide.act.zoom|<filmcam.book.ctl.or_menu|<filmcam.guide.ctl.controller.zoom>>>");
    assert.equal(flat(controlLine("zoom", "controller", CONTROLS, { menuZoom: false })), "<filmcam.guide.act.zoom|<filmcam.guide.ctl.controller.zoom>>", "the zoom only with menuZoom");
    assert.equal(chapterLines("camera", ctx({ rules: { ...RULES, menuZoom: /** @type {any} */ ("yes") } }))[2].map(flat).at(-1), "∙ <filmcam.guide.camera.menu>", "strictly true");
});

test("the mode line always adds 'or the camera menu' (the menu's [Mode: …] sets the mode the next raise uses, in every build)", () => {
    for (const fb of FALLBACKS) for (const kind of INPUT_KINDS) {
        const c = ctx({ kind, rules: { ...RULES, ...fb } });
        const modeLine = chapterPage("camera", 0, c).lines.map(flat)[3];
        const cell = flat(controlCell("mode", kind, fb.sneakShoots ? SNEAK_SHOOT_CONTROLS : CONTROLS));
        assert.equal(modeLine, `∙ <filmcam.guide.act.mode|<filmcam.book.ctl.or_menu|${cell}>>`, `${kind} ${JSON.stringify(fb)}`);
    }
    for (const o of [{}, { menuZoom: true }, { menuZoom: false }]) {
        assert.equal(flat(controlLine("mode", "touch", CONTROLS, o)), "<filmcam.guide.act.mode|<filmcam.book.ctl.or_menu|<filmcam.guide.ctl.touch.mode>>>", JSON.stringify(o));
    }
    // the other lines never name the menu: shoot, lower, menu (the menu line is the menu itself)
    for (const a of /** @type {const} */ (["shoot", "lower", "menu"])) {
        for (const kind of INPUT_KINDS) assert.ok(!flat(controlLine(a, kind, CONTROLS, { menuZoom: true })).includes("or_menu"), `${a} ${kind}`);
    }
    // a custom controls table gets it too
    const custom = CONTROLS.map((c) => (c.action === "mode" ? { ...c, touch: { key: "filmcam.guide.ctl.touch.zoom" } } : c));
    assert.equal(flat(controlLine("mode", "touch", custom)), "<filmcam.guide.act.mode|<filmcam.book.ctl.or_menu|<filmcam.guide.ctl.touch.zoom>>>");
});

test("R1 fallback (sneakShoots): Sneak takes the picture and lowers, Jump lowers — on every input kind", () => {
    const S = `<${VANILLA_KEYS.sneak}>`, J = `<${VANILLA_KEYS.jump}>`;
    const page = (kind) => chapterPage("camera", 0, ctx({ kind, rules: { ...RULES, sneakShoots: true } })).lines.map(flat);
    assert.equal(page("touch")[1], `∙ <filmcam.guide.act.shoot|<filmcam.book.ctl.touch.shoot_sneak|${S}>>`);
    assert.equal(page("touch")[4], `∙ <filmcam.guide.act.lower|${J}>`);
    assert.equal(page("keyboard")[1], "∙ <filmcam.guide.act.shoot|<filmcam.book.ctl.keyboard.shoot_sneak>>");
    assert.equal(page("keyboard")[4], "∙ <filmcam.guide.act.lower|<filmcam.book.ctl.keyboard.space>>");
    assert.equal(page("controller")[1], `∙ <filmcam.guide.act.shoot|<filmcam.book.ctl.controller.shoot_sneak|${S}>>`);
    assert.equal(page("controller")[4], `∙ <filmcam.guide.act.lower|${J}>`);
    for (const kind of INPUT_KINDS) {
        const plain = chapterPage("camera", 0, ctx({ kind })).lines.map(flat);
        assert.deepEqual([page(kind)[2], page(kind)[3], page(kind)[5]], [plain[2], plain[3], plain[5]], `${kind}: zoom, mode and menu unchanged`);
        assert.equal(page(kind).length, 1 + CAMERA_PAGE_ACTIONS.length);
    }
    assert.deepEqual(SNEAK_SHOOT_CONTROLS.map((c) => c.action), CONTROLS.map((c) => c.action));
    // an explicit controls table still wins over the flag
    const custom = CONTROLS.map((c) => (c.action === "shoot" ? { ...c, touch: { key: "filmcam.guide.ctl.touch.menu", args: /** @type {const} */ (["sneak"]) } } : c));
    assert.equal(chapterPage("camera", 0, ctx({ kind: "touch", rules: { ...RULES, sneakShoots: true, controls: custom } })).lines.map(flat)[1],
        `∙ <filmcam.guide.act.shoot|<filmcam.guide.ctl.touch.menu|${S}>>`);
    // langKeys(rules) never lists a vanilla word as ours
    assert.ok(!langKeys({ ...RULES, controls: SNEAK_SHOOT_CONTROLS }).has(VANILLA_KEYS.jump));
    assert.ok(langKeys({ ...RULES, controls: SNEAK_SHOOT_CONTROLS }).has("filmcam.book.ctl.keyboard.space"));
});

// ── v0.2 (owner wishes 2026-12-13): the handbook tells the game as it is now ─────

test("v0.2 camera chapter: controls, then raising it (standing still — or flying in Creative), the instant shutter with the camera menu, and the thermal view — four pages, each a theme", () => {
    for (const kind of INPUT_KINDS) {
        const pages = chapterLines("camera", ctx({ kind, rules: { ...RULES, menuZoom: true } })).map((p) => p.map(flat));
        assert.equal(pages.length, 4, kind);
        assert.deepEqual(pages[1], [
            "∙ <filmcam.guide.camera.craft>",
            "∙ <filmcam.guide.camera.still>",
            "∙ <filmcam.guide.camera.fly>",
            "∙ <filmcam.guide.camera.lowered>",
            "∙ <filmcam.guide.camera.zoom|1×\u00a0∙ 1.5×\u00a0∙ 2×>",
            "∙ <filmcam.guide.camera.modes|<filmcam.mode.plain>\u00a0∙ <filmcam.mode.night>\u00a0∙ <filmcam.mode.thermal>>",
        ], kind);
        assert.deepEqual(pages[2], [
            "∙ <filmcam.guide.camera.instant>",
            "∙ <filmcam.guide.camera.pending|3>",
            "∙ <filmcam.guide.camera.shutter>",
            "∙ <filmcam.guide.camera.far>",
            "∙ <filmcam.book.menu_zoom>",
            "∙ <filmcam.book.menu_keeps>",
        ], kind);
        assert.deepEqual(pages[3], [
            "∙ <filmcam.guide.camera.nofilm>",
            "∙ <filmcam.guide.camera.thermal>",
            "∙ <filmcam.guide.camera.xray|3|28>",
            "∙ <filmcam.guide.camera.xray_sneak>",
            "∙ <filmcam.guide.camera.water>",
        ], kind);
    }
    assert.deepEqual([KEY_ARGS["filmcam.guide.camera.pending"], KEY_ARGS["filmcam.guide.camera.xray"], KEY_ARGS["filmcam.guide.camera.fly"]], [1, 2, 0]);
});

test("v0.2 the instant shutter: how many frames may be finishing at once is the queue's number (PLAYER_CAPTURES_MAX), never typed in; without it the line is left out", () => {
    const shot = (rules) => chapterLines("camera", { rules, nameOf })[2].map(flat);
    assert.equal(shot(RULES)[1], "∙ <filmcam.guide.camera.pending|3>");
    assert.equal(shot({ ...RULES, captures: 5 })[1], "∙ <filmcam.guide.camera.pending|5>", "another limit shows at once");
    for (const captures of [undefined, 0, -1, NaN, Infinity, /** @type {any} */ ("3")]) {
        const ls = shot({ ...RULES, captures });
        assert.ok(!ls.some((l) => l.includes("camera.pending")), `${String(captures)}: no number, no line`);
        assert.equal(ls[0], "∙ <filmcam.guide.camera.instant>", "the instant shutter itself is told in every build");
    }
    // no page of the handbook asks the reader to wait for a frame any more
    assert.ok(!Object.keys(KEY_ARGS).some((k) => /exposing|wait/.test(k)), "no 'Exposing…' / 'wait' key in the handbook");
});

test("v0.2 raising while flying in Creative is told only while the code's own rule allows it (GuideRules.creativeFlight, strictly true)", () => {
    const page = (rules) => chapterLines("camera", { rules, nameOf })[1].map(flat);
    assert.equal(page(RULES)[2], "∙ <filmcam.guide.camera.fly>", "right under 'Stand still …'");
    assert.equal(page(RULES)[1], "∙ <filmcam.guide.camera.still>");
    for (const creativeFlight of [false, undefined, /** @type {any} */ ("yes"), /** @type {any} */ (1)]) {
        const ls = page({ ...RULES, creativeFlight });
        assert.ok(!ls.includes("∙ <filmcam.guide.camera.fly>"), String(creativeFlight));
        assert.deepEqual(ls.slice(0, 3), ["∙ <filmcam.guide.camera.craft>", "∙ <filmcam.guide.camera.still>", "∙ <filmcam.guide.camera.lowered>"]);
    }
});

test("v0.2 the thermal view: the wall thickness and the distance come from the rules (core/thermal.js XRAY_SPAN / XRAY_RANGE); the players' line follows XRAY_PLAYERS; water hides", () => {
    const th = (thermal, modes = RULES.modes) => chapterLines("camera", { rules: { ...RULES, thermal, modes }, nameOf }).flat().map(flat).filter((l) => /camera\.(thermal|xray|water)/.test(l));
    assert.deepEqual(th({ span: 3, range: 28, players: "notSneaking" }), [
        "∙ <filmcam.guide.camera.thermal>", "∙ <filmcam.guide.camera.xray|3|28>", "∙ <filmcam.guide.camera.xray_sneak>", "∙ <filmcam.guide.camera.water>",
    ]);
    assert.deepEqual(th({ span: 2, range: 40, players: "notSneaking" })[1], "∙ <filmcam.guide.camera.xray|2|40>", "other limits show at once");
    assert.deepEqual(th({ span: 3, range: 28, players: "never" })[2], "∙ <filmcam.guide.camera.xray_never>", "players never through walls");
    assert.deepEqual(th({ span: 3, range: 28, players: "always" }), [
        "∙ <filmcam.guide.camera.thermal>", "∙ <filmcam.guide.camera.xray|3|28>", "∙ <filmcam.guide.camera.water>",
    ], "players like mobs: no line of their own");
    // no numbers, no made-up numbers; an unknown players rule says nothing about players
    assert.deepEqual(th(undefined), ["∙ <filmcam.guide.camera.thermal>", "∙ <filmcam.guide.camera.water>"]);
    assert.deepEqual(th({ span: 0, range: 28, players: /** @type {any} */ ("sometimes") }), ["∙ <filmcam.guide.camera.thermal>", "∙ <filmcam.guide.camera.water>"]);
    assert.deepEqual(th({ span: 3, range: NaN }), ["∙ <filmcam.guide.camera.thermal>", "∙ <filmcam.guide.camera.water>"]);
    // a camera without the thermal mode has no thermal lines at all
    assert.deepEqual(th({ span: 3, range: 28, players: "notSneaking" }, ["plain", "night"]), []);
    assert.deepEqual(thermalLines({ span: 3, range: 28 }).map(flat), ["∙ <filmcam.guide.camera.thermal>", "∙ <filmcam.guide.camera.xray|3|28>", "∙ <filmcam.guide.camera.water>"]);
});

test("v0.2 the thermal lines carry no inline '∙' (the walk: 'Thermal view: mobs and players glow ∙ far ones as one spot' wrapped, and its '∙' at a line start read as a new bullet) — each is one bullet, its parts joined by a comma or a dash", () => {
    const keys = ["filmcam.guide.camera.thermal", "filmcam.guide.camera.xray", "filmcam.guide.camera.xray_sneak", "filmcam.guide.camera.xray_never", "filmcam.guide.camera.water"];
    for (const code of ["en_US", "en_GB", "ru_RU"]) {
        const lang = new Map(readFileSync(join(ROOT, `src/resource_pack/texts/${code}.lang`), "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
        for (const k of keys) {
            assert.ok(lang.has(k), `${code} ${k}`);
            assert.ok(!lang.get(k).includes("∙"), `${code} ${k}: "${lang.get(k)}"`);
        }
    }
    const en = new Map(readFileSync(join(ROOT, "src/resource_pack/texts/en_US.lang"), "utf8").split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    const ru = new Map(readFileSync(join(ROOT, "src/resource_pack/texts/ru_RU.lang"), "utf8").split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    assert.equal(en.get("filmcam.guide.camera.thermal"), "Thermal view: mobs and players glow, far ones as one spot");
    assert.equal(ru.get("filmcam.guide.camera.thermal"), "Тепловизор: мобы и игроки светятся, дальние — одним пятном");
});

test("v0.2 the camera menu starts with [View frames]: the film chapter names the button by the camera menu's own label, right under the Exposed Film's negatives", () => {
    assert.equal(MENU_FRAMES_KEY, "filmcam.vf.menu_frames");
    for (const kind of INPUT_KINDS) {
        const page = chapterLines("film", ctx({ kind }))[1].map(flat);
        assert.equal(page[0], `∙ <filmcam.guide.film.negatives|${flat(controlCell("look", kind))}>`, kind);
        assert.equal(page[1], "∙ <filmcam.guide.film.cam_frames|<filmcam.vf.menu_frames>>", kind);
        assert.ok(page.length <= MAX_LINES);
    }
    assert.equal(KEY_ARGS["filmcam.guide.film.cam_frames"], 1);
    assert.equal(KEY_ARGS[MENU_FRAMES_KEY], 0, "the button's label is one of the keys the handbook shows");
});

test("v0.2 darkroom chapter: the table takes an Exposed Film or the camera in hand (second line); 'Change process or frames' moved to the last page, nothing lost", () => {
    const pages = chapterLines("darkroom", ctx()).map((p) => p.map(flat));
    assert.deepEqual(pages[0], [
        "∙ <filmcam.guide.dark.table>",
        "∙ <filmcam.guide.dark.camera>",
        "∙ <filmcam.guide.dark.as_shot>",
        "∙ <filmcam.mode.plain> » <filmcam.process.color>",
        "∙ <filmcam.mode.night> » <filmcam.process.night>",
        "∙ <filmcam.mode.thermal> » <filmcam.process.ir>",
    ]);
    assert.deepEqual(pages.at(-1), [
        "∙ <filmcam.guide.dark.night_dev>", "∙ <filmcam.guide.dark.ir_dev>", "∙ <filmcam.guide.dark.change>",
        "∙ <filmcam.guide.dark.room>", "∙ <filmcam.guide.dark.rest>", "∙ <filmcam.guide.dark.blank>",
    ]);
    assert.equal(pages.length, 3, "still three pages");
    assert.equal(pages.flat().filter((l) => l.includes("dark.change")).length, 1);
});

test("v0.2 every chapter stays short: camera 4 pages, film 2, darkroom 3, snapshots 3 — each page at most 6 lines, on every input kind and fallback", () => {
    for (const fb of FALLBACKS) for (const kind of INPUT_KINDS) {
        const c = ctx({ kind, rules: { ...RULES, ...fb } });
        assert.deepEqual(STORY.map((ch) => pageCount(/** @type {any} */ (ch), c)), [4, 2, 3, 3], `${kind} ${JSON.stringify(fb)}`);
        for (const ch of STORY) for (const p of chapterLines(/** @type {any} */ (ch), c)) assert.ok(p.length >= 1 && p.length <= MAX_LINES, `${ch}: ${p.length}`);
    }
});

test("chapter navigation: titled 'chapter ∙ i/n', Next until the last page, Back to the previous page or the main page", () => {
    for (const ch of STORY) {
        const c = ctx({ kind: "touch" });
        const n = pageCount(/** @type {any} */ (ch), c);
        assert.ok(n >= 2, `${ch} has pages`);
        for (let i = 0; i < n; i++) {
            const p = chapterPage(/** @type {any} */ (ch), i, c);
            assert.equal(flat(p.title), `<filmcam.book.page|<filmcam.book.${ch}>|${i + 1}|${n}>`);
            assert.equal(p.id, `${ch}.${i + 1}`);
            assert.equal(p.buttons.some((b) => b.id === "next"), i + 1 < n);
            const back = p.buttons.find((b) => b.id === "back");
            assert.equal(p.buttons[p.buttons.length - 1], back, "Back is last");
            if (i === 0) assert.deepEqual(back?.go, { to: "main" });
            else assert.equal(/** @type {any} */ (back?.go).page, i - 1);
        }
        assert.equal(chapterPage(/** @type {any} */ (ch), 99, c).id, `${ch}.${n}`, "clamped to the last page");
        assert.equal(chapterPage(/** @type {any} */ (ch), -3, c).id, `${ch}.1`);
        assert.equal(chapterPage(/** @type {any} */ (ch), NaN, c).id, `${ch}.1`);
    }
    assert.equal(chapterPage(/** @type {any} */ ("nope"), 0, ctx()).id, "main");
    assert.equal(chapterPage("settings", 3, ctx({ values: defaults() })).id, "settings");
    assert.equal(pageCount("settings", ctx()), 1);
});

test("settings page, member: every value shown, 'Only operators can change these.', no setting buttons", () => {
    const p = settingsPage({ rules: RULES, values: { ...defaults(), captionCoords: true }, isAdmin: false, features: NO_TELE });
    assert.deepEqual(p.lines.map(flat), [
        "∙ <filmcam.settings.caption_coords|<filmcam.settings.on>>",
        "∙ <filmcam.settings.capture_load|<filmcam.settings.normal>> (<filmcam.settings.capture_load_hint>)",
        "<filmcam.settings.only_ops>",
    ]);
    assert.deepEqual(p.buttons.map((b) => b.id), ["back"]);
    assert.deepEqual(p.buttons[0].go, { to: "main" });
    assert.equal(flat(p.title), "<filmcam.book.settings>");
});

test("settings page, operator: a toggle / cycle button per listed option, then Reset and Back; telephoto only if shipped", () => {
    const values = { captionCoords: false, telephoto: false, captureLoad: "light" };
    const p = settingsPage({ rules: RULES, values, isAdmin: true, features: TELE });
    assert.deepEqual(p.buttons.map((b) => b.id), ["opt.captionCoords", "opt.telephoto", "opt.captureLoad", "reset", "back"]);
    assert.deepEqual(p.buttons.map((b) => flat(b.label)), [
        "<filmcam.settings.caption_coords|<filmcam.settings.off>>",
        "<filmcam.settings.telephoto|<filmcam.settings.off>>",
        "<filmcam.settings.capture_load|<filmcam.settings.light>>",
        "<filmcam.settings.reset>",
        "<filmcam.book.back>",
    ]);
    assert.deepEqual(p.buttons[0].go, { to: "option", option: "captionCoords" });
    assert.deepEqual(p.buttons[3].go, { to: "reset" });
    assert.ok(!p.lines.map(flat).includes("<filmcam.settings.only_ops>"));
    assert.deepEqual(p.lines.map(flat), [
        "∙ <filmcam.settings.caption_coords|<filmcam.settings.off>>",
        "∙ <filmcam.settings.telephoto|<filmcam.settings.off>>",
        "∙ <filmcam.settings.capture_load|<filmcam.settings.light>> (<filmcam.settings.capture_load_hint>)",
    ], "the values are shown in the body too, and what Light means");
    const q = settingsPage({ rules: RULES, values, isAdmin: true, features: NO_TELE });
    assert.deepEqual(q.buttons.map((b) => b.id), ["opt.captionCoords", "opt.captureLoad", "reset", "back"]);
    // a broken stored value shows its default, never a raw word
    const r = settingsPage({ rules: RULES, values: { captureLoad: "heavy" }, isAdmin: true, features: NO_TELE });
    assert.equal(flat(r.buttons[1].label), "<filmcam.settings.capture_load|<filmcam.settings.normal>>");
});

test("settings page: what Light means sits in parentheses on the capture load line itself — never a line of its own that reads like another setting — for everyone, whatever the value", () => {
    // re-walk 2026-12-13: 'Light: photos take longer, the game stays smoother' under the bulleted values read like a third setting
    for (const isAdmin of [false, true]) for (const features of [TELE, NO_TELE]) for (const captureLoad of ["normal", "light"]) {
        const p = settingsPage({ rules: RULES, values: { ...defaults(), captureLoad }, isAdmin, features });
        const ls = p.lines.map(flat);
        const why = JSON.stringify({ isAdmin, features, captureLoad, ls });
        assert.equal(ls.find((l) => l.startsWith("∙ <filmcam.settings.capture_load|")),
            `∙ <filmcam.settings.capture_load|<filmcam.settings.${captureLoad}>> (<filmcam.settings.capture_load_hint>)`, why);
        assert.equal(ls.filter((l) => l.includes("capture_load_hint")).length, 1, why);
        // every body line is a bulleted value; only a member's closing note isn't
        assert.deepEqual(ls.filter((l) => !l.startsWith("∙ ")), isAdmin ? [] : ["<filmcam.settings.only_ops>"], why);
        // the operator's buttons keep the bare 'Capture load: Normal'
        for (const b of p.buttons) assert.ok(!flat(b.label).includes("capture_load_hint"), `${b.id} ${why}`);
    }
    assert.equal(KEY_ARGS["filmcam.settings.capture_load_hint"], 0);
});

test("reset confirmation: Cancel is the vanilla word and comes first; Reset second", () => {
    const rc = resetConfirm();
    assert.deepEqual(rc.no, { translate: "gui.cancel" });
    assert.deepEqual(rc.yes, { translate: "filmcam.settings.reset" });
    assert.deepEqual(rc.body, { translate: "filmcam.settings.reset_body" });
    assert.deepEqual(rc.done, { translate: "filmcam.settings.reset_done" });
});

test("pageBody joins the lines with the formatting reset between them", () => {
    const p = chapterPage("film", 0, ctx());
    const body = pageBody(p);
    assert.equal(body.rawtext.length, p.lines.length * 2 - 1);
    assert.deepEqual(body.rawtext[1], { text: "§r\n" });
});

test("icons: vanilla paths Prank Chest verified, or our namespaced ones", () => {
    const vanilla = new Set(["textures/ui/settings_glyph_color_2x", "textures/items/book_writable", "textures/ui/arrow_right", "textures/ui/arrow_left", "textures/ui/refresh_light"]);
    for (const [k, path] of Object.entries(ICON)) assert.ok(vanilla.has(path) || path.startsWith("textures/items/filmcam/"), `${k}: ${path}`);
    for (const p of allPages()) for (const b of p.buttons) if (b.icon) assert.ok(typeof b.icon === "string" && b.icon.startsWith("textures/"), `${p.id} ${b.id}`);
});
