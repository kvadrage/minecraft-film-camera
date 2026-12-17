// Area E engine: the settings writer (engine/settings_engine.js), the Camera Handbook's forms (engine/book_flow.js) and
// its deliveries (engine/book_give.js), driven through a fake ctx and fake forms — run: node --test tests/unit/engine_book.test.mjs
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createSettingsWriter, install as installSettings } from "../../src/behavior_pack/scripts/engine/settings_engine.js";
import { createBook, guideRules, isChapter, PAGE_TURN, TIERS, VF_FALLBACKS, CREATIVE_FLIGHT, creativeFlightOf } from "../../src/behavior_pack/scripts/engine/book_flow.js";
import { createGiver, BOOK_FLAG, JOIN_DELAY, RETRY_TICKS } from "../../src/behavior_pack/scripts/engine/book_give.js";
import { defaults, parseStored, serializeSettings, FEATURES } from "../../src/behavior_pack/scripts/core/settings.js";
import { MAX_LINES, CHAPTERS, TIER_KEYS, chapterLines } from "../../src/behavior_pack/scripts/core/guide_content.js";
import { PLAYER_CAPTURES_MAX } from "../../src/behavior_pack/scripts/core/queue.js";
import { XRAY_SPAN, XRAY_RANGE, XRAY_PLAYERS } from "../../src/behavior_pack/scripts/core/thermal.js";
import { canRaise, supported } from "../../src/behavior_pack/scripts/core/standing.js";
import { TIERS as VIEWER_TIERS } from "../../src/behavior_pack/scripts/engine/viewer_pages.js";
import { COSTS, AS_SHOT, FRAMES_PER_PORTION } from "../../src/behavior_pack/scripts/core/darkroom.js";
import { FILM_CAP, FILM_SHARE_MAX, FILM_STORE_MAX } from "../../src/behavior_pack/scripts/core/film_store.js";
import { checkKeyArgs, checkForm, assertLangArgs } from "./lang_args.mjs";

afterEach(assertLangArgs); // every engine-built {translate} has its %s count of arguments (lang_args.mjs, review R8)

/** Does RawMessage m contain {translate: key} anywhere? */
function hasKey(m, key) {
    if (!m || typeof m !== "object") return false;
    if (m.translate === key) return true;
    if (m.with && hasKey(m.with, key)) return true;
    if (Array.isArray(m)) return m.some((x) => hasKey(x, key));
    return Array.isArray(m.rawtext) && m.rawtext.some((x) => hasKey(x, key));
}
/** The lines of a form body joined by lines() (separators "§r\n" dropped). */
const bodyLines = (body) => (body?.rawtext ?? []).filter((x) => x.text !== "§r\n");

/** A fake ctx with what the writer, the book and the giver use. */
function fakeCtx(o = {}) {
    const store = new Map(Object.entries(o.kv ?? {}));
    const c = {
        tick: o.tick ?? 1000, admins: new Set(o.admins ?? []), chats: [], sounds: [], logs: [], errors: [], saves: [],
        values: parseStored(o.stored).values, extra: {}, players: o.players ?? [], mode: new Map(), changed: [],
        inv: new Map(), full: new Set(),
    };
    const ctx = {
        log: (m) => c.logs.push(m),
        error: (where, e) => c.errors.push([where, String(e)]),
        now: () => c.tick,
        isAdmin: (p) => c.admins.has(p.id),
        valid: (p) => !!p && p.gone !== true,
        input: { mode: (p) => c.mode.get(p.id) },
        sound: (p, id) => c.sounds.push([p.id, id]),
        chat: (p, key, args = []) => { checkKeyArgs(key, args, "book chat"); c.chats.push({ player: p.id, key, args }); },
        settings: {
            features: o.features ?? FEATURES,
            get: () => Object.freeze({ ...c.values }),
            save(values) {
                const prev = Object.freeze({ ...c.values });
                const json = serializeSettings(values, c.extra);
                c.saves.push(json);
                c.values = parseStored(json).values;
                c.changed.push([Object.freeze({ ...c.values }), prev]);
            },
        },
        on: (name, fn) => { c.on = [name, fn]; return () => {}; },
        players: () => c.players.filter((p) => !p.gone),
        playerById: (id) => c.players.find((p) => p.id === id && !p.gone),
        kv: { get: (k) => store.get(k), set: (k, v) => (v === undefined ? store.delete(k) : store.set(k, v)) },
        items: {
            give(p, stack) {
                if (c.full.has(p.id)) return false;
                c.inv.set(p.id, [...(c.inv.get(p.id) ?? []), stack.typeId]);
                return true;
            },
            findIndex: (p, typeId) => (c.inv.get(p.id) ?? []).indexOf(typeId),
        },
        seams: { autoBook: true },
    };
    return { c, ctx, store };
}
const P = (id) => ({ id, name: id });

// ── the settings writer ──────────────────────────────────────────────────────

test("writer: an operator's toggle saves and confirms; a Member (or a demoted operator) writes nothing", () => {
    const { c, ctx } = fakeCtx({ admins: ["op"] });
    const w = createSettingsWriter(ctx);
    const r = w.toggle(P("op"), "captionCoords", ctx.settings.get());
    assert.ok(r.ok && r.changed && c.values.captionCoords === true && c.saves.length === 1, JSON.stringify(r));
    assert.equal(c.saves[0], '{"v":1,"captionCoords":true}', "only non-defaults stored");
    assert.deepEqual(w.toggle(P("member"), "captionCoords", ctx.settings.get()), { ok: false, error: "rights" });
    c.admins.delete("op");
    assert.deepEqual(w.toggle(P("op"), "captionCoords", ctx.settings.get()), { ok: false, error: "rights" }, "rights re-checked at the write");
    assert.equal(c.saves.length, 1);
});

test("writer: the toggle's target comes from the page the reader saw (compare-and-set), not a blind flip", () => {
    const { c, ctx } = fakeCtx({ admins: ["a", "b"] });
    const w = createSettingsWriter(ctx);
    const shownToA = ctx.settings.get(); // Off on A's page
    const shownToB = ctx.settings.get(); // Off on B's page
    w.toggle(P("b"), "captionCoords", shownToB); // B switches it On first
    const r = w.toggle(P("a"), "captionCoords", shownToA); // A pressed [Coordinates: Off] meaning "On"
    assert.ok(r.ok && !r.changed && c.values.captionCoords === true, "stays On; A's press doesn't flip it back");
    assert.equal(c.saves.length, 1, "nothing written the second time");
    // a choice cycles from the shown value too
    const shown = ctx.settings.get();
    w.toggle(P("a"), "captureLoad", shown);
    assert.equal(c.values.captureLoad, "light");
    const again = w.toggle(P("b"), "captureLoad", shown);
    assert.ok(again.ok && !again.changed && c.values.captureLoad === "light");
});

test("writer: /filmcam:set words like the loader (any case, unknown words named); trusted sources need no rights", () => {
    const { c, ctx } = fakeCtx();
    const w = createSettingsWriter(ctx);
    assert.deepEqual(w.words(P("member"), "captionCoords", "on"), { ok: false, error: "rights" });
    const r = w.words(undefined, "CAPTIONCOORDS", "On");
    assert.ok(r.ok && c.values.captionCoords === true, "the console: case-insensitive, no rights check");
    assert.deepEqual(w.words(undefined, "telephoto", "on"), { ok: false, error: "setting", word: "telephoto" }, "unshipped telephoto is an unknown word");
    assert.deepEqual(w.words(undefined, "captureLoad", "heavy"), { ok: false, error: "value", word: "heavy" });
    assert.deepEqual(w.words(undefined, "captionCoords", "light"), { ok: false, error: "value", word: "light" }, "a choice word is no bool value");
    assert.equal(c.saves.length, 1);
});

test("writer: reset restores the listed defaults (one save, only when something changed); unknown keys survive", () => {
    const { c, ctx } = fakeCtx({ admins: ["op"], stored: '{"v":1,"captionCoords":true,"captureLoad":"light","future":7}' });
    c.extra = { future: 7 };
    const w = createSettingsWriter(ctx);
    assert.deepEqual(w.reset(P("member")), { ok: false, error: "rights" });
    const r = w.reset(P("op"));
    assert.ok(r.ok && r.changed && c.values.captionCoords === false && c.values.captureLoad === "normal", JSON.stringify(r));
    assert.equal(c.saves.at(-1), '{"v":1,"future":7}', "the unknown key is kept");
    const again = w.reset(P("op"));
    assert.ok(again.ok && !again.changed && c.saves.length === 1, "nothing to reset: nothing written");
});

test("settings install: one log line per real change, none for a save that changed nothing", () => {
    const { c, ctx } = fakeCtx();
    installSettings(ctx);
    const [name, fn] = c.on;
    assert.equal(name, "settings.changed");
    fn({ ...defaults(), captionCoords: true }, defaults());
    fn(defaults(), defaults());
    assert.deepEqual(c.logs, ["world settings: captionCoords=on captureLoad=normal"]);
});

// ── the handbook's forms ─────────────────────────────────────────────────────

/** Fake forms: records every form, answers from a script (a function per form), closes when the script runs out. */
function fakeUi() {
    const shown = [], answers = [];
    const ui = {
        shown, answers,
        actionForm: (title, body, buttons) => ({ kind: "action", title, body, buttons }),
        messageForm: (title, body, b1, b2) => ({ kind: "message", title, body, b1, b2 }),
        show: async (form, player) => {
            checkForm(form, "book form");
            shown.push({ ...form, player: player.id });
            const a = answers.shift();
            return a ? a(form) : { canceled: true, cancelationReason: "UserClosed" };
        },
    };
    return ui;
}
const press = (key) => (f) => {
    const i = f.buttons.findIndex((b) => hasKey(b.text, key));
    return i < 0 ? { canceled: true } : { canceled: false, selection: i };
};
const at = (i) => () => ({ canceled: false, selection: i });
const yes = () => ({ canceled: false, selection: 1 });
const no = () => ({ canceled: false, selection: 0 });

test("guideRules come from the code's own tables (the handbook can't drift from the game)", () => {
    const { ctx } = fakeCtx();
    const r = guideRules(ctx);
    assert.deepEqual(r.zoomSteps, [1, 1.5, 2], "no telephoto in this build");
    assert.deepEqual(guideRules({ settings: { get: () => defaults(), features: { telephoto: true } } }).zoomSteps, [1, 1.5, 2, 4, 8]);
    assert.deepEqual(r.modes, ["plain", "night", "thermal"]);
    assert.equal(r.filmFrames, FILM_CAP);
    assert.equal(r.shareFrames, FILM_SHARE_MAX, "each photographer's room (the shutter's per-player cap), not the world's");
    assert.equal(r.framesPerPortion, FRAMES_PER_PORTION);
    assert.equal(r.costs, COSTS);
    assert.equal(r.asShot, AS_SHOT);
    // v0.2: the tiers are the viewers' own cycle (engine/viewer_pages.js) — Fine and Text, the Simple tier is retired
    assert.deepEqual(TIERS, ["fine", "text"]);
    assert.deepEqual(TIERS, [...VIEWER_TIERS], "the handbook lists what [Picture: …] cycles");
    assert.deepEqual(r.tiers, TIERS);
    for (const t of TIERS) assert.ok(Object.prototype.hasOwnProperty.call(TIER_KEYS, t), `${t}: every viewer tier has its name key`);
    assert.deepEqual(Object.keys(TIER_KEYS).sort(), [...TIERS].sort(), "…and the handbook knows no tier the viewers lack");
    assert.ok(isChapter("camera") && isChapter("settings") && !isChapter("toString") && !isChapter(5));
    // the camera's build fallbacks: the beta ships A's R5 menu zoom (MENU_ZOOM true) and not the R1 Sneak shutter
    assert.deepEqual(VF_FALLBACKS, { menuZoom: true, sneakShoots: false }, "mirrors area A's MENU_ZOOM / SNEAK_SHOOTS");
    assert.equal(r.menuZoom, true);
    assert.equal(r.sneakShoots, false);
    const other = guideRules(ctx, { menuZoom: false, sneakShoots: true });
    assert.deepEqual([other.menuZoom, other.sneakShoots], [false, true]);
});

test("v0.2 guideRules: the instant shutter's limit, the thermal view's limits and the creative-flight rule are the code's own (queue.js, thermal.js, standing.js)", () => {
    const { ctx } = fakeCtx();
    const r = guideRules(ctx);
    assert.equal(r.captures, PLAYER_CAPTURES_MAX, "frames of one player finishing at once");
    assert.deepEqual(r.thermal, { span: XRAY_SPAN, range: XRAY_RANGE, players: XRAY_PLAYERS });
    // the flight line follows the raise rule itself: a creative flyer standing still may raise, a Survival flyer may not
    const flyer = (creative) => canRaise({
        now: 100, ring: [92, 94, 96, 98].map((t) => ({ t, x: 0, y: 70, z: 0 })), location: { x: 0, y: 70, z: 0 },
        isOnGround: false, isSprinting: false, isFlying: true, isGliding: false, isSwimming: false, isInWater: false, isClimbing: false, isSleeping: false,
        riding: false, spectator: false, creative, enabled: { movement: true, jump: true, sneak: true },
    });
    assert.equal(CREATIVE_FLIGHT, flyer(true).ok, "CREATIVE_FLIGHT is what canRaise answers a hovering creative player");
    assert.equal(flyer(false).reason, "air", "…and only in Creative");
    assert.equal(r.creativeFlight, CREATIVE_FLIGHT);
    assert.equal(CREATIVE_FLIGHT, true, "v0.2 ships owner wish 2");
});

test("v0.2 the handbook's flight line follows the raise rule: the rule is asked about a FLYER in Creative (off the ground, not gliding), and a rule without creative flight takes the line out", async () => {
    assert.equal(creativeFlightOf(), CREATIVE_FLIGHT);
    assert.equal(creativeFlightOf(supported), true);
    /** @type {any[]} */
    const asked = [];
    creativeFlightOf((s) => { asked.push(s); return true; });
    assert.deepEqual(asked, [{ isOnGround: false, isFlying: true, isGliding: false, creative: true }], "one question: a hovering creative flyer");
    // v0.1's rule (on the ground only), and a rule that lets every flyer but a creative one raise: no line
    assert.equal(creativeFlightOf((s) => !s.isGliding && !s.isFlying && s.isOnGround === true), false, "v0.1: no raise in the air");
    assert.equal(creativeFlightOf((s) => s.isOnGround === true), false, "a rule for players on the ground says nothing about a flyer");
    assert.equal(creativeFlightOf((s) => s.isFlying && !s.creative), false);
    assert.equal(creativeFlightOf(() => "yes"), false, "strictly true");
    // …and the page: with the rule's answer false the line is gone, 'Stand still …' stays
    const { ctx } = fakeCtx();
    const page = (creativeFlight) => chapterLines("camera", { rules: { ...guideRules(ctx), creativeFlight } })[1].map((l) => l.rawtext?.[1]?.translate);
    assert.ok(page(creativeFlightOf(supported)).includes("filmcam.guide.camera.fly"));
    const without = page(creativeFlightOf((s) => s.isOnGround === true));
    assert.ok(!without.includes("filmcam.guide.camera.fly") && without.includes("filmcam.guide.camera.still"), JSON.stringify(without));
});

test("v0.2 book: the camera chapter's pages carry the code's numbers — 'up to 3' frames at once, the thermal view through walls 3 thick within 28 — and the flight line", async () => {
    const { ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    ui.answers.push(press("filmcam.book.next"), press("filmcam.book.next"), press("filmcam.book.next"));
    await book.openChapter(P("r"), "camera", 0);
    assert.equal(ui.shown.length, 4, "four pages");
    const [, raise, shot, thermal] = ui.shown.map((f) => bodyLines(f.body));
    const argsOf = (ls, key) => ls.map((l) => l.rawtext?.[1]).find((n) => n?.translate === key)?.with?.rawtext?.map((a) => a.text);
    assert.ok(raise.some((l) => hasKey(l, "filmcam.guide.camera.still")) && raise.some((l) => hasKey(l, "filmcam.guide.camera.fly")), "standing still, or flying in Creative");
    assert.ok(shot.some((l) => hasKey(l, "filmcam.guide.camera.instant")), "the instant shutter");
    assert.deepEqual(argsOf(shot, "filmcam.guide.camera.pending"), [String(PLAYER_CAPTURES_MAX)]);
    assert.deepEqual(argsOf(shot, "filmcam.guide.camera.pending"), ["3"]);
    assert.deepEqual(argsOf(thermal, "filmcam.guide.camera.xray"), [String(XRAY_SPAN), String(XRAY_RANGE)]);
    assert.deepEqual(argsOf(thermal, "filmcam.guide.camera.xray"), ["3", "28"]);
    assert.ok(thermal.some((l) => hasKey(l, "filmcam.guide.camera.xray_sneak")), "XRAY_PLAYERS notSneaking: a sneaking player is hidden behind walls");
    assert.ok(thermal.some((l) => hasKey(l, "filmcam.guide.camera.water")));
    for (const f of ui.shown) assert.ok(bodyLines(f.body).length <= MAX_LINES);
});

test("v0.2 book: the film chapter points to the camera menu's [View frames]; the darkroom chapter says the camera in hand works too; the snapshot chapter lists Fine and Text only", async () => {
    const { ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui, { nameOf: (id) => ({ text: id }) });
    ui.answers.push(press("filmcam.book.next"));
    await book.openChapter(P("r"), "film", 0);
    const frames = ui.shown.flatMap((f) => bodyLines(f.body)).find((l) => hasKey(l, "filmcam.guide.film.cam_frames"));
    assert.ok(frames && hasKey(frames, "filmcam.vf.menu_frames"), "the button by its own label");
    ui.shown.length = 0;
    await book.openChapter(P("r"), "darkroom", 0);
    const first = bodyLines(ui.shown[0].body);
    assert.ok(hasKey(first[0], "filmcam.guide.dark.table") && hasKey(first[1], "filmcam.guide.dark.camera"), "an Exposed Film, or the camera in hand");
    ui.shown.length = 0;
    await book.openChapter(P("r"), "snapshots", 0);
    const tiers = bodyLines(ui.shown[0].body).find((l) => hasKey(l, "filmcam.guide.snap.tiers"));
    assert.ok(hasKey(tiers, "filmcam.tier.fine") && hasKey(tiers, "filmcam.tier.text") && !hasKey(tiers, "filmcam.tier.simple"), JSON.stringify(tiers));
});

test("book: the film chapter gives the reader's own room — FILM_SHARE_MAX / FILM_CAP = 8 rolls (the shutter refuses the 9th), never the world's 16", async () => {
    const { ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    ui.answers.push(press("filmcam.book.next"));
    await book.openChapter(P("r"), "film", 0);
    const line = ui.shown.flatMap((f) => bodyLines(f.body)).find((l) => hasKey(l, "filmcam.guide.film.store"));
    const n = line?.rawtext?.[1]?.with?.rawtext?.[0]?.text;
    assert.equal(n, String(FILM_SHARE_MAX / FILM_CAP), JSON.stringify(line));
    assert.equal(n, "8");
    assert.notEqual(n, String(FILM_STORE_MAX / FILM_CAP), "the world's cap is no player's room");
});

test("book: the camera chapter describes the beta's camera menu — [Zoom: …] in the menu line, 'or the camera menu' on the zoom line", async () => {
    const { ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    ui.answers.push(press("filmcam.book.next"), press("filmcam.book.next"));
    await book.openChapter(P("r"), "camera", 0);
    const [controls, , last] = ui.shown;
    assert.ok(bodyLines(controls.body).some((l) => hasKey(l, "filmcam.guide.act.zoom") && hasKey(l, "filmcam.book.ctl.or_menu")), "the zoom line names the menu");
    assert.ok(bodyLines(controls.body).some((l) => hasKey(l, "filmcam.guide.act.mode") && hasKey(l, "filmcam.book.ctl.or_menu")), "the mode line names the menu");
    assert.ok(hasKey(last.body, "filmcam.book.menu_zoom") && hasKey(last.body, "filmcam.book.menu_keeps"), "the menu line names the zoom");
    assert.ok(!hasKey(last.body, "filmcam.guide.camera.menu"), "never the line without the zoom");
    assert.ok(!hasKey(controls.body, "filmcam.book.ctl.touch.shoot_sneak"), "the R1 fallback is off in this build");
});

test("book: the main page, then every chapter page by page with Next and Back, each ≤ 6 lines; a page-turn per press", async () => {
    const { c, ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui, { nameOf: (id) => ({ text: id }) });
    const reader = P("r");
    for (const ch of CHAPTERS.filter((x) => x.id !== "settings")) {
        ui.answers.push(press(ch.title));
        const n0 = ui.shown.length;
        // Next until the last page, then Back to the first and Back to the main page
        for (let i = 0; i < 6; i++) ui.answers.push((f) => (f.buttons.some((b) => hasKey(b.text, "filmcam.book.next")) ? press("filmcam.book.next")(f) : press("filmcam.book.back")(f)));
        await book.openMain(reader);
        const pages = ui.shown.slice(n0 + 1).filter((f) => hasKey(f.title, ch.title));
        assert.ok(pages.length >= 1, `${ch.id}: pages shown`);
        for (const f of pages) assert.ok(bodyLines(f.body).length >= 1 && bodyLines(f.body).length <= MAX_LINES, `${ch.id}: ${bodyLines(f.body).length} lines`);
        ui.answers.length = 0;
    }
    assert.ok(c.sounds.length > 4 && c.sounds.every(([p, id]) => p === "r" && id === PAGE_TURN), "the page-turn sound, for the reader only");
    assert.deepEqual(c.errors, []);
});

test("book: the camera chapter shows the reader's controls first; [Other controls] cycles touch → keyboard → controller", async () => {
    const { c, ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    const reader = P("r");
    c.mode.set("r", "Gamepad");
    ui.answers.push(press("filmcam.book.other_controls"), press("filmcam.book.other_controls"), press("filmcam.book.other_controls"));
    await book.openChapter(reader, "camera", 0);
    const kinds = ui.shown.map((f) => bodyLines(f.body)[0]?.with?.rawtext?.[0]?.translate);
    assert.deepEqual(kinds, ["filmcam.guide.kind.controller", "filmcam.guide.kind.touch", "filmcam.guide.kind.keyboard", "filmcam.guide.kind.controller"]);
    assert.ok(hasKey(ui.shown[0].title, "filmcam.book.camera"));
});

test("book: openChapter — darkroom (C's table without film) has the cost lines from the darkroom table; unknown → main page", async () => {
    const { ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui, { nameOf: (id) => ({ text: id }) });
    ui.answers.push(press("filmcam.book.next"));
    await book.openChapter(P("r"), "darkroom", 0);
    assert.ok(hasKey(ui.shown[0].title, "filmcam.book.darkroom"));
    const costs = ui.shown[1].body.rawtext.filter((x) => hasKey(x, "filmcam.guide.dark.cost"));
    assert.equal(costs.length, COSTS.length, "one cost line per process of the darkroom's table");
    await book.openChapter(P("r"), "bogus");
    assert.ok(hasKey(ui.shown.at(-1).title, "CameraHandbook"), "an unknown chapter opens the main page");
});

test("book: a forged or out-of-range answer does nothing (no sound, no next page)", async () => {
    const { c, ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    for (const bad of [at(99), at(-1), () => ({ canceled: false, selection: 1.5 }), () => ({ canceled: false, selection: "0" }), () => ({ canceled: false })]) {
        ui.answers.push(bad);
        await book.openMain(P("r"));
    }
    assert.equal(ui.shown.length, 5);
    assert.deepEqual(c.sounds, []);
});

test("book: settings page — a Member sees every value and 'Only operators…', no setting buttons", async () => {
    const { ctx } = fakeCtx();
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    ui.answers.push(press("filmcam.book.settings"));
    await book.openMain(P("m"));
    const page = ui.shown[1];
    assert.ok(hasKey(page.body, "filmcam.settings.caption_coords") && hasKey(page.body, "filmcam.settings.capture_load") && hasKey(page.body, "filmcam.settings.only_ops"));
    assert.ok(hasKey(page.body, "filmcam.settings.capture_load_hint"), "what Light means");
    const load = bodyLines(page.body).filter((l) => hasKey(l, "filmcam.settings.capture_load") || hasKey(l, "filmcam.settings.capture_load_hint"));
    assert.equal(load.length, 1, "on the capture load line itself, in parentheses after the value — not a line of its own");
    assert.ok(hasKey(load[0], "filmcam.settings.capture_load") && hasKey(load[0], "filmcam.settings.capture_load_hint"));
    assert.ok(!hasKey(page.body, "filmcam.settings.telephoto"), "telephoto stays hidden (FEATURES.telephoto false)");
    assert.deepEqual(page.buttons.map((b) => b.text.translate), ["filmcam.book.back"]);
});

test("book: settings page — an operator toggles, cycles (each saved and confirmed in chat, the page comes back), resets after a confirmation", async () => {
    const { c, ctx } = fakeCtx({ admins: ["op"] });
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    const op = P("op");
    ui.answers.push(press("filmcam.settings.caption_coords"), press("filmcam.settings.capture_load"), press("filmcam.settings.reset"), no, press("filmcam.settings.reset"), yes);
    await book.openSettings(op);
    const kinds = ui.shown.map((f) => f.kind);
    assert.deepEqual(kinds, ["action", "action", "action", "message", "action", "message", "action"]);
    assert.deepEqual(ui.shown[0].buttons.map((b) => b.text.translate), ["filmcam.settings.caption_coords", "filmcam.settings.capture_load", "filmcam.settings.reset", "filmcam.book.back"]);
    assert.ok(hasKey(ui.shown[1].buttons[0].text, "filmcam.settings.on"), "the page came back with the new value");
    assert.deepEqual(c.chats.slice(0, 2).map((x) => [x.key, x.args[0].translate]), [["filmcam.settings.caption_coords", "filmcam.settings.on"], ["filmcam.settings.capture_load", "filmcam.settings.light"]]);
    assert.ok(hasKey(ui.shown[3].b1, "gui.cancel") && hasKey(ui.shown[3].b2, "filmcam.settings.reset"), "Cancel first, Reset second");
    assert.equal(c.saves.length, 3, "toggle, cycle, the confirmed reset (Cancel wrote nothing)");
    assert.deepEqual(c.values, defaults());
    assert.equal(c.chats.at(-1).key, "filmcam.settings.reset_done");
    assert.ok(c.sounds.every(([, id]) => id === PAGE_TURN));
});

test("book: rights are re-checked before every write — an operator demoted while the page is open changes nothing", async () => {
    const { c, ctx } = fakeCtx({ admins: ["op"] });
    const ui = fakeUi();
    const book = createBook(ctx, ui);
    ui.answers.push((f) => {
        c.admins.delete("op"); // demoted while looking at the operator page
        return press("filmcam.settings.caption_coords")(f);
    });
    await book.openSettings(P("op"));
    assert.equal(c.saves.length, 0);
    assert.equal(c.chats[0].key, "filmcam.cmd.no_access");
    assert.deepEqual(ui.shown[1].buttons.map((b) => b.text.translate), ["filmcam.book.back"], "the page comes back as a Member's");
});

// ── the deliveries ───────────────────────────────────────────────────────────

const BOOK = () => ({ typeId: "filmcam:handbook" });

test("giver: the first operator gets one JOIN_DELAY ticks after joining, once per world (the flag set only when it's in the inventory)", () => {
    const op1 = P("op1"), op2 = P("op2"), m = P("m");
    const { c, ctx, store } = fakeCtx({ admins: ["op1", "op2"], players: [m, op1] });
    const g = createGiver(ctx, { makeBook: BOOK });
    g.onWorldLoad(c.tick);
    g.onSpawn(op1, true, c.tick);
    c.tick += JOIN_DELAY - 1;
    g.tick(c.tick);
    assert.equal(c.inv.size, 0, "not before JOIN_DELAY");
    c.tick += 1;
    g.tick(c.tick);
    assert.deepEqual(c.inv.get("op1"), ["filmcam:handbook"]);
    assert.ok(!c.inv.has("m"), "a Member gets none");
    assert.ok(store.has(BOOK_FLAG) && JSON.parse(store.get(BOOK_FLAG)).to === "op1");
    assert.deepEqual(c.chats, [{ player: "op1", key: "filmcam.book.got", args: [] }]);
    c.players.push(op2);
    g.onSpawn(op2, true, c.tick);
    c.tick += 200;
    g.tick(c.tick);
    assert.ok(!c.inv.has("op2"), "the second operator gets none: once per world");
    // a fresh giver (a restart) reads the flag from the world
    const g2 = createGiver(ctx, { makeBook: BOOK });
    g2.onWorldLoad(c.tick);
    c.tick += 100;
    g2.tick(c.tick);
    assert.ok(!c.inv.has("op2"));
});

test("giver: a full inventory → pending: one 'Make room…' line, retried every check; the flag waits for the real delivery", () => {
    const op = P("op");
    const { c, ctx, store } = fakeCtx({ admins: ["op"], players: [op] });
    const g = createGiver(ctx, { makeBook: BOOK });
    g.onWorldLoad(c.tick);
    c.full.add("op");
    for (let i = 0; i < 4; i++) {
        c.tick += RETRY_TICKS;
        g.tick(c.tick);
    }
    assert.ok(!store.has(BOOK_FLAG));
    assert.deepEqual(c.chats.map((x) => x.key), ["filmcam.book.waiting"], "told once");
    c.full.delete("op");
    c.tick += RETRY_TICKS;
    g.tick(c.tick);
    assert.deepEqual(c.inv.get("op"), ["filmcam:handbook"]);
    assert.ok(store.has(BOOK_FLAG));
});

test("giver: an operator who already carries a handbook settles the flag without a second book; seams.autoBook off → nothing", () => {
    const op = P("op");
    const { c, ctx, store } = fakeCtx({ admins: ["op"], players: [op] });
    const g = createGiver(ctx, { makeBook: BOOK });
    ctx.seams.autoBook = false;
    g.onWorldLoad(c.tick);
    c.tick += 500;
    g.tick(c.tick);
    assert.ok(!store.has(BOOK_FLAG) && !c.inv.has("op"), "the E2E seam turns it off");
    ctx.seams.autoBook = true;
    c.inv.set("op", ["filmcam:handbook"]);
    c.tick += RETRY_TICKS;
    g.tick(c.tick);
    assert.deepEqual(c.inv.get("op"), ["filmcam:handbook"]);
    assert.ok(store.has(BOOK_FLAG));
    assert.deepEqual(c.chats, []);
});

test("giver: an operator made operator later (a server's /op) gets it at the next check; an unreadable flag gives nothing", () => {
    const p = P("p");
    const { c, ctx } = fakeCtx({ players: [p] });
    const g = createGiver(ctx, { makeBook: BOOK });
    g.onWorldLoad(c.tick);
    c.tick += 100;
    g.tick(c.tick);
    assert.ok(!c.inv.has("p"), "a Member");
    c.admins.add("p");
    c.tick += RETRY_TICKS;
    g.tick(c.tick);
    assert.deepEqual(c.inv.get("p"), ["filmcam:handbook"]);
    const { c: c2, ctx: ctx2 } = fakeCtx({ admins: ["q"], players: [P("q")] });
    ctx2.kv.get = () => { throw new Error("not readable now"); };
    const g2 = createGiver(ctx2, { makeBook: BOOK });
    g2.onWorldLoad(0);
    g2.tick(500);
    assert.ok(!c2.inv.has("q"), "never a second 'first' book when the flag can't be read");
});

test("giver: the automatic book is tied to the first operator — a second operator with room never gets it while the first is online with a full inventory", () => {
    const op1 = P("op1"), op2 = P("op2");
    const { c, ctx, store } = fakeCtx({ admins: ["op1", "op2"], players: [op1] });
    const g = createGiver(ctx, { makeBook: BOOK });
    g.onWorldLoad(c.tick);
    c.full.add("op1");
    c.tick += 10;
    c.players.push(op2);
    g.onSpawn(op2, true, c.tick); // joins later than op1, with room
    for (let i = 0; i < 5; i++) {
        c.tick += RETRY_TICKS;
        g.tick(c.tick);
    }
    assert.equal(g.target(), "op1", "the first operator to join");
    assert.ok(!c.inv.has("op2"), "nobody else gets the first operator's book");
    assert.ok(!store.has(BOOK_FLAG));
    assert.deepEqual(c.chats, [{ player: "op1", key: "filmcam.book.waiting", args: [] }], "the first operator is told once; op2 hears nothing");
    c.full.delete("op1");
    c.tick += RETRY_TICKS;
    g.tick(c.tick);
    assert.deepEqual(c.inv.get("op1"), ["filmcam:handbook"], "room → the first operator's book");
    assert.ok(!c.inv.has("op2") && JSON.parse(store.get(BOOK_FLAG)).to === "op1");
    assert.equal(g.target(), null, "settled");
});

test("giver: the book moves on to the next operator only when the first leaves or is no longer an operator", () => {
    const op1 = P("op1"), op2 = P("op2"), op3 = P("op3");
    const { c, ctx, store } = fakeCtx({ admins: ["op1", "op2", "op3"], players: [op1, op2] });
    const g = createGiver(ctx, { makeBook: BOOK });
    g.onSpawn(op1, true, c.tick);
    g.onSpawn(op2, true, c.tick + 5);
    c.full.add("op1");
    c.tick += JOIN_DELAY + RETRY_TICKS;
    g.tick(c.tick);
    assert.equal(g.target(), "op1");
    op1.gone = true; // leaves
    g.onLeave("op1");
    assert.equal(g.target(), null);
    c.tick += RETRY_TICKS;
    g.tick(c.tick);
    assert.deepEqual(c.inv.get("op2"), ["filmcam:handbook"], "the next operator who joined gets it");
    assert.ok(JSON.parse(store.get(BOOK_FLAG)).to === "op2");
    // demoted: a fresh world (no flag), op3 first but full, then demoted → op2 gets it
    const w = fakeCtx({ admins: ["op3", "op2"], players: [op3, op2] });
    const g2 = createGiver(w.ctx, { makeBook: BOOK });
    g2.onSpawn(op3, true, w.c.tick);
    g2.onSpawn(op2, true, w.c.tick + 1);
    w.c.full.add("op3");
    w.c.tick += JOIN_DELAY + RETRY_TICKS;
    g2.tick(w.c.tick);
    assert.equal(g2.target(), "op3");
    assert.ok(!w.c.inv.has("op2"));
    w.c.admins.delete("op3");
    w.c.tick += RETRY_TICKS;
    g2.tick(w.c.tick);
    assert.deepEqual(w.c.inv.get("op2"), ["filmcam:handbook"], "no longer an operator: the next one gets it");
    // the first operator's JOIN_DELAY is waited for, even when another operator could take it now
    const v = fakeCtx({ admins: ["a", "b"], players: [P("a"), P("b")] });
    const g3 = createGiver(v.ctx, { makeBook: BOOK });
    g3.onSpawn(P("b"), true, v.c.tick - 1000);
    g3.onSpawn(P("a"), true, v.c.tick - 2000);
    v.c.full.add("a");
    g3.tick(v.c.tick);
    assert.equal(g3.target(), "a", "the earliest join");
    assert.ok(!v.c.inv.has("b"));
});

test("giver: /filmcam:book gives now or keeps it pending (retried while online, dropped on leave)", () => {
    const a = P("a"), b = P("b");
    const { c, ctx } = fakeCtx({ players: [a, b] });
    const g = createGiver(ctx, { makeBook: BOOK });
    assert.equal(g.give(a, "op"), "given");
    assert.deepEqual(c.inv.get("a"), ["filmcam:handbook"]);
    c.full.add("b");
    assert.equal(g.give(b, "op"), "pending");
    assert.deepEqual([...g.pending().keys()], ["b"]);
    g.tick(c.tick += RETRY_TICKS);
    assert.ok(!c.inv.has("b"));
    c.full.delete("b");
    g.tick(c.tick += RETRY_TICKS);
    assert.deepEqual(c.inv.get("b"), ["filmcam:handbook"]);
    assert.equal(g.pending().size, 0);
    assert.deepEqual(c.chats.map((x) => [x.player, x.key]), [["a", "filmcam.book.got"], ["b", "filmcam.book.waiting"], ["b", "filmcam.book.got"]]);
    c.full.add("a");
    g.give(a);
    g.onLeave("a");
    assert.equal(g.pending().size, 0, "pending deliveries are memory only");
});
