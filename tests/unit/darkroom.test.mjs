// src/behavior_pack/scripts/core/darkroom.js — run: node --test tests/unit/darkroom.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    FRAMES_PER_PORTION, EXPOSED_FILM, INVENTORY_SLOTS, PROCESSES, CHOICES, AS_SHOT, AS_SHOT_FALLBACK, COSTS, DONE_SOUND, MSG,
    isProcess, parseFilm, frameCode, modeOfCode, asShotProcess, chooseFilm, findFilm, costOf, emptySlots, allocate, fitPlan,
    planDarkroom, changeForm, parseChangeAnswer, developJob, samePlan, pressDevelop, planCommit, commitTail, planDiscard,
    snapshotSnap, camCommitTail,
} from "../../src/behavior_pack/scripts/core/darkroom.js";
import { SNAPSHOT_IDS, encodeSnapshot, decodeSnapshot } from "../../src/behavior_pack/scripts/core/codec.js";
import { KEYS as PAGE_KEYS, d1Body, d1Buttons } from "../../src/behavior_pack/scripts/engine/darkroom_pages.js";

// ── helpers ────────────────────────────────────────────────────────────────────

const ROLL = "aaaaaaaa";
const INK = "minecraft:ink_sac", BLACK = "minecraft:black_dye", RED = "minecraft:red_dye", YELLOW = "minecraft:yellow_dye";
const BLUE = "minecraft:blue_dye", LAPIS = "minecraft:lapis_lazuli", NIGHT = "filmcam:night_developer", IR = "filmcam:ir_developer";
const JUNK = "minecraft:cobblestone";

/**
 * @param {number[]} fr
 * @param {string} m
 * @returns {import("../../src/behavior_pack/scripts/core/darkroom.js").FilmData}
 */
const film = (fr, m, roll = ROLL) => ({ v: 1, roll, cap: 12, shot: m.length / 2, by: "Alex", byId: "P1", fr, m });

/**
 * 36 slots: the given ones, the rest empty — or junk when `full`.
 * @param {Record<number, [string, number]>} spec
 * @param {{ full?: boolean, filmData?: unknown }} [o]
 */
function inv(spec, o = {}) {
    /** @type {import("../../src/behavior_pack/scripts/core/darkroom.js").InvSlot[]} */
    const out = [];
    for (let k = 0; k < INVENTORY_SLOTS; k++) {
        const s = spec[k];
        if (s) out.push({ typeId: s[0], amount: s[1], ...(s[0] === EXPOSED_FILM ? { film: o.filmData } : {}) });
        else out.push(o.full ? { typeId: JUNK, amount: 64 } : undefined);
    }
    return out;
}

/** hasFrame for a set of stored indices. @param {number[]} stored */
const stored = (stored) => (/** @type {number} */ i) => stored.includes(i);

/** 6 plain + 3 night frames (indices 0..8), all stored. */
const NINE = film([0, 1, 2, 3, 4, 5, 6, 7, 8], "p1p1php2p1p1n2n1n2");

// ── tables ─────────────────────────────────────────────────────────────────────

test("decision 9: one portion per 4 frames; B/W ink sac first, colour red + yellow + blue (lapis counts), the developers", () => {
    assert.equal(FRAMES_PER_PORTION, 4);
    assert.deepEqual([...PROCESSES], ["bw", "color", "night", "ir"]);
    assert.deepEqual([...CHOICES], ["as_shot", "bw", "color", "night", "ir"], "the dropdown order of spec §8");
    assert.deepEqual({ ...AS_SHOT }, { plain: "color", night: "night", thermal: "ir" });
    const byP = Object.fromEntries(COSTS.map((c) => [c.process, c.slots.map((s) => [[...s.ids], s.count])]));
    assert.deepEqual(byP, {
        bw: [[[INK, BLACK], 1]],
        color: [[[RED], 1], [[YELLOW], 1], [[BLUE, LAPIS], 1]],
        night: [[[NIGHT], 1]],
        ir: [[[IR], 1]],
    });
    assert.equal(isProcess("ir"), true);
    assert.equal(isProcess("negative"), false, "negatives are never developed into snapshots");
    for (const p of PROCESSES) assert.ok(SNAPSHOT_IDS[p], `a snapshot id for ${p}`);
});

test("parseFilm validates the exposed film's data; fr keeps order, drops duplicates and indices outside the roll", () => {
    const f = parseFilm(JSON.stringify({ v: 1, roll: ROLL, cap: 12, shot: 12, by: "Alex", byId: "P1", fr: [3, 1, 3, -1, 12, 2.5, "4", 11], m: "p1".repeat(12), t0: 1 }));
    assert.deepEqual(f, { v: 1, roll: ROLL, cap: 12, shot: 12, by: "Alex", byId: "P1", fr: [3, 1, 11], m: "p1".repeat(12) });
    for (const bad of [undefined, "", "{", "[]", JSON.stringify({ v: 2, roll: ROLL, fr: [] }), JSON.stringify({ v: 1, roll: "x", fr: [] }),
        JSON.stringify({ v: 1, roll: ROLL, fr: "0,1" })]) {
        assert.equal(parseFilm(bad), null, String(bad));
    }
    assert.deepEqual(parseFilm({ v: 1, roll: ROLL, fr: [0] })?.m, "", "an object works too; missing fields default");
});

test("per-frame codes: mode letter p|n|t; '--' (a skipped index) and unknown letters develop as plain view (colour)", () => {
    assert.equal(frameCode("p1n2t4", 1), "n2");
    assert.equal(frameCode("p1", 3), "--");
    assert.equal(modeOfCode("n2"), "night");
    assert.equal(modeOfCode("th"), "thermal");
    assert.equal(modeOfCode("--"), null);
    assert.equal(modeOfCode("x1"), null);
    assert.equal(asShotProcess("plain"), "color");
    assert.equal(asShotProcess("night"), "night");
    assert.equal(asShotProcess("thermal"), "ir");
    assert.equal(asShotProcess(null), AS_SHOT_FALLBACK);
    assert.equal(AS_SHOT_FALLBACK, "color");
});

// ── costs ──────────────────────────────────────────────────────────────────────

test("costOf: ceil(count / 4) portions per process; colour needs three dyes per portion", () => {
    const fr = (/** @type {string} */ p, /** @type {number} */ n) => Array.from({ length: n }, () => ({ process: /** @type {any} */ (p) }));
    for (const [n, portions] of [[1, 1], [4, 1], [5, 2], [8, 2], [9, 3], [12, 3]]) {
        assert.deepEqual(costOf(fr("bw", n)), { counts: [{ process: "bw", count: n, portions }], needs: [{ ids: [INK, BLACK], count: portions }] }, `${n} frames`);
    }
    const mix = costOf([...fr("night", 3), ...fr("color", 6), ...fr("ir", 1)]);
    assert.deepEqual(mix.counts, [{ process: "color", count: 6, portions: 2 }, { process: "night", count: 3, portions: 1 }, { process: "ir", count: 1, portions: 1 }]);
    assert.deepEqual(mix.needs.map((n) => [n.ids[n.ids.length - 1], n.count]), [[RED, 2], [YELLOW, 2], [LAPIS, 2], [NIGHT, 1], [IR, 1]]);
    assert.deepEqual(costOf([]), { counts: [], needs: [] });
});

test("allocate: alternatives in order (ink sac first, blue dye before lapis), smallest stacks first, freed slots, missing", () => {
    const slots = inv({ 0: [BLACK, 5], 1: [INK, 3], 2: [INK, 1], 3: [LAPIS, 9], 4: [BLUE, 1] });
    const a = allocate(slots, [{ ids: [INK, BLACK], count: 5 }, { ids: [BLUE, LAPIS], count: 2 }]);
    assert.deepEqual(a.take, [
        { slot: 2, typeId: INK, amount: 1 }, { slot: 1, typeId: INK, amount: 3 }, { slot: 0, typeId: BLACK, amount: 1 },
        { slot: 4, typeId: BLUE, amount: 1 }, { slot: 3, typeId: LAPIS, amount: 1 },
    ]);
    assert.deepEqual(a.missing, []);
    assert.equal(a.freed, 3, "both ink sac slots and the blue dye slot empty");
    const b = allocate(inv({ 0: [RED, 1] }), [{ ids: [RED], count: 2 }, { ids: [BLUE, LAPIS], count: 1 }]);
    assert.deepEqual(b.missing, [{ ids: [RED], count: 1 }, { ids: [BLUE, LAPIS], count: 1 }], "alternatives are always named");
    assert.equal(b.freed, 1);
    assert.equal(emptySlots(inv({ 0: [RED, 1], 1: [JUNK, 0] })), 35);
    assert.equal(emptySlots(inv({}, { full: true })), 0);
});

// ── page D1 ────────────────────────────────────────────────────────────────────

test("D1 'As shot': colour ×6 and night enhancement ×3 cost 2 colour portions and 1 Night Developer", () => {
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 2], 2: [YELLOW, 5], 3: [LAPIS, 2], 4: [NIGHT, 1] });
    const p = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots });
    assert.equal(p.frames, 9);
    assert.deepEqual(p.counts, [{ process: "color", count: 6, portions: 2 }, { process: "night", count: 3, portions: 1 }]);
    assert.deepEqual(p.develop.map((f) => [f.i, f.process]), [[0, "color"], [1, "color"], [2, "color"], [3, "color"], [4, "color"], [5, "color"],
        [6, "night"], [7, "night"], [8, "night"]]);
    assert.deepEqual(p.needs.map((n) => n.count), [2, 2, 2, 1]);
    assert.equal(p.affordable, true);
    assert.deepEqual(p.missing, []);
    assert.equal(p.room, null, "the capacity doesn't limit this plan");
    assert.equal(p.bw, null);
    assert.deepEqual(p.buttons, ["develop", "change", "negatives"]);
    assert.equal(p.filmEmpties, true);
});

test("D1 Missing names the alternatives; no [Develop] without the ingredients", () => {
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 2], 2: [YELLOW, 2], 3: [BLUE, 1], 4: [NIGHT, 1] });
    const p = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots });
    assert.equal(p.affordable, false);
    assert.deepEqual(p.missing, [{ ids: [BLUE, LAPIS], count: 1 }], "'Missing: Blue Dye or Lapis Lazuli ×1'");
    assert.deepEqual(p.buttons, ["change", "negatives"], "no B/W shortcut either: there is no ink sac or black dye");
});

test("the one-tap Black & White shortcut appears only when 'As shot' is unaffordable and B/W is affordable", () => {
    const hasAll = stored(NINE.fr);
    const poor = inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 2], 2: [BLACK, 1] });
    const p = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: poor });
    assert.deepEqual(p.buttons, ["bw", "change", "negatives"]);
    assert.ok(p.bw);
    assert.deepEqual(p.bw.develop.map((f) => f.process), Array(9).fill("bw"), "one tap for all planned frames");
    assert.deepEqual(p.bw.needs, [{ ids: [INK, BLACK], count: 3 }]);
    assert.deepEqual(p.bw.take, [{ slot: 1, typeId: INK, amount: 2 }, { slot: 2, typeId: BLACK, amount: 1 }], "ink sacs first");
    // 'As shot' affordable → no shortcut
    const rich = inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 9], 2: [RED, 9], 3: [YELLOW, 9], 4: [BLUE, 9], 5: [NIGHT, 9] });
    assert.deepEqual(planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: rich }).buttons, ["develop", "change", "negatives"]);
    // B/W unaffordable too → no shortcut
    const tooPoor = inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 2] });
    assert.deepEqual(planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: tooPoor }).buttons, ["change", "negatives"]);
    // another process chosen → no shortcut (the choice is the player's)
    const chosen = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: poor, choice: { process: "ir" } });
    assert.equal(chosen.bw, null);
    assert.deepEqual(chosen.buttons, ["change", "negatives"]);
});

test("the one-tap Full color fallback: 'As shot' unaffordable (no Night Developer), colour affordable → [Develop in Full color] for every frame, before the B/W one", () => {
    const hasAll = stored(NINE.fr);
    // NINE = 6 plain + 3 night: 'As shot' needs 2 colour portions + 1 Night Developer; in colour 9 frames = 3 portions
    const dyes = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 3], 2: [YELLOW, 3], 3: [LAPIS, 3] });
    const p = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: dyes });
    assert.equal(p.affordable, false, "'As shot' misses the Night Developer");
    assert.deepEqual(p.buttons, ["color", "change", "negatives"]);
    assert.ok(p.color);
    assert.deepEqual(p.color.develop.map((f) => [f.i, f.process]), NINE.fr.map((i) => [i, "color"]), "every live frame in colour");
    assert.deepEqual(p.color.needs.map((n) => [[...n.ids], n.count]), [[[RED], 3], [[YELLOW], 3], [[BLUE, LAPIS], 3]]);
    assert.equal(p.bw, null, "no ink sac or black dye: no B/W fallback");
    const job = developJob(p, "color");
    assert.deepEqual(job, { roll: ROLL, filmSlot: 0, frames: NINE.fr.map((i) => ({ i, process: "color" })) });
    assert.deepEqual(pressDevelop(p, p, "color"), { ok: true, job });
    assert.equal(developJob(p, "bw"), null);
    // both fallbacks: colour first
    const both = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 3], 2: [YELLOW, 3], 3: [BLUE, 3], 4: [INK, 3] }) });
    assert.deepEqual(both.buttons, ["color", "bw", "change", "negatives"]);
    // a Night Developer arrives: 'As shot' is affordable → [Develop snapshots: 9], no fallback; a stale colour press is refused
    const rich = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 3], 2: [YELLOW, 3], 3: [LAPIS, 3], 4: [NIGHT, 1] }) });
    assert.deepEqual(rich.buttons, ["develop", "change", "negatives"]);
    assert.equal(rich.color, null);
    assert.deepEqual(pressDevelop(p, rich, "color"), { ok: false, msg: MSG.changed });
    // colour unaffordable too (2 portions for 9 frames) → only the B/W fallback
    const short = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 2], 2: [YELLOW, 2], 3: [BLUE, 2], 4: [INK, 3] }) });
    assert.deepEqual(short.buttons, ["bw", "change", "negatives"]);
    // a film of plain frames only: 'As shot' IS colour — no second button for the same plan
    const plain = film([0, 1, 2], "p1p1p1");
    const pp = planDarkroom({ film: plain, filmSlot: 0, hasFrame: stored(plain.fr), slots: inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 1], 2: [YELLOW, 1] }) });
    assert.equal(pp.color, null);
    assert.deepEqual(pp.buttons, ["change", "negatives"]);
    // another process chosen, a Visitor, a job still queued, creative → no fallback
    assert.equal(planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: dyes, choice: { process: "ir" } }).color, null);
    // (with dyes and an ink sac: no fallback plan at all, so D1 names no fallback costs to a player who can't press one)
    const dyesInk = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 3], 2: [YELLOW, 3], 3: [BLUE, 3], 4: [INK, 3] });
    for (const o of [{ visitor: true }, { developing: true }]) {
        const pg = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: dyesInk, ...o });
        assert.deepEqual([pg.buttons, pg.color, pg.bw], [["negatives"], null, null], JSON.stringify(o));
    }
    const free = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: hasAll, slots: inv({ 0: [EXPOSED_FILM, 1] }), creative: true });
    assert.deepEqual(free.buttons, ["develop", "change", "negatives"]);
    assert.equal(free.color, null);
});

test("blank frames are never planned or charged and are counted on D1", () => {
    const f = film([0, 1, 2, 3, 4, 5], "p1p1p1p1p1p1");
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 1], 2: [YELLOW, 1], 3: [BLUE, 1] });
    const p = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([2, 3, 4, 5]), slots });
    assert.deepEqual(p.blank, [0, 1]);
    assert.deepEqual(p.live, [2, 3, 4, 5]);
    assert.equal(p.frames, 6, "'Exposed Film ∙ frames: 6'");
    assert.deepEqual(p.counts, [{ process: "color", count: 4, portions: 1 }], "4 live frames = 1 portion, not 2");
    assert.equal(p.affordable, true);
    assert.equal(p.filmEmpties, true, "the blanks are dropped, so developing every live frame empties the film");
});

test("an all-blank film offers only [Discard the film]; a Visitor only views negatives", () => {
    const f = film([3, 7], "p1p1p1p1p1p1p1p1");
    const p = planDarkroom({ film: f, filmSlot: 4, hasFrame: () => false, slots: inv({ 4: [EXPOSED_FILM, 1] }) });
    assert.equal(p.allBlank, true);
    assert.deepEqual(p.buttons, ["discard"]);
    assert.deepEqual(p.needs, []);
    assert.deepEqual(p.develop, []);
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 9], 2: [YELLOW, 9], 3: [BLUE, 9], 4: [NIGHT, 9] });
    assert.deepEqual(planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots, visitor: true }).buttons, ["negatives"]);
    assert.deepEqual(planDarkroom({ film: f, filmSlot: 4, hasFrame: () => false, slots, visitor: true }).buttons, ["negatives"]);
});

test("creative mode develops for free (capacity still applies)", () => {
    const p = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots: inv({ 0: [EXPOSED_FILM, 1] }), creative: true });
    assert.equal(p.affordable, true);
    assert.deepEqual(p.needs, []);
    assert.deepEqual(p.take, []);
    assert.equal(p.develop.length, 9);
    assert.deepEqual(p.buttons, ["develop", "change", "negatives"]);
    const full = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots: inv({ 0: [EXPOSED_FILM, 1] }, { full: true }), creative: true });
    assert.deepEqual(full.develop.map((f) => f.i), [], "a full inventory: 8 frames can't fit into the film's one slot");
    assert.equal(full.room, 0);
});

// ── capacity ───────────────────────────────────────────────────────────────────

test("capacity: empty slots + slots emptied by the ingredients + the film's slot when the film empties", () => {
    // full inventory; ink sac ×1 (slot 1) and black dye ×5 (slot 2): B/W for 5 frames
    const f5 = film([0, 1, 2, 3, 4], "p1p1p1p1p1");
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 1], 2: [BLACK, 5] }, { full: true });
    const p = planDarkroom({ film: f5, filmSlot: 0, hasFrame: stored(f5.fr), slots, choice: { process: "bw" } });
    // 5 frames: 2 portions free the ink slot (1) + the film empties (1) = 2 < 5; 1–4 frames: 1 portion frees 1 → 1 frame
    assert.deepEqual(p.develop.map((f) => f.i), [0]);
    assert.equal(p.room, 1, "'Room for snapshots: 1'");
    assert.equal(p.filmEmpties, false);
    assert.deepEqual(p.buttons, ["develop", "change", "negatives"], "[Develop snapshots: 1]");
    // the film's own slot: one live frame, a full inventory, ingredients in big stacks → still develops
    const f1 = film([5], "----------n1");
    const p1 = planDarkroom({ film: f1, filmSlot: 0, hasFrame: stored([5]), slots: inv({ 0: [EXPOSED_FILM, 1], 1: [NIGHT, 16] }, { full: true }) });
    assert.deepEqual(p1.develop.map((f) => [f.i, f.process]), [[5, "night"]]);
    assert.equal(p1.filmEmpties, true);
    assert.equal(p1.room, null);
    // deselecting a frame means the film doesn't empty → no film slot → nothing fits
    const f2 = film([0, 1], "n1n1");
    const p2 = planDarkroom({ film: f2, filmSlot: 0, hasFrame: stored([0, 1]), slots: inv({ 0: [EXPOSED_FILM, 1], 1: [NIGHT, 16] }, { full: true }), choice: { frames: [1] } });
    assert.deepEqual(p2.develop, []);
    assert.equal(p2.room, 0);
    assert.deepEqual(p2.buttons, ["change", "negatives"]);
});

test("fitPlan keeps the first frames in film order and an emptied stack of ingredients frees its slot", () => {
    // 3 empty slots; colour stacks of exactly 3 each (3 portions empty all three slots)
    const spec = /** @type {Record<number, [string, number]>} */ ({ 0: [EXPOSED_FILM, 1], 1: [RED, 3], 2: [YELLOW, 3], 3: [BLUE, 3] });
    const slots = inv(spec, { full: true });
    slots[33] = slots[34] = slots[35] = undefined;
    const planned = Array.from({ length: 12 }, (_, i) => ({ i, process: /** @type {const} */ ("color"), mode: "plain", code: "p1" }));
    const live = planned.map((f) => f.i);
    // k = 12: 3 portions free 3 slots, film empties: 3 + 3 + 1 = 7 < 12; k = 9..11: 3 + 3 = 6 < 9; k = 5..8: 2 portions free
    // nothing: 3 < 5; k = 4: 3 < 4; k = 3: 1 portion, 3 ≥ 3
    const fit = fitPlan(planned, { live, slots, creative: false });
    assert.deepEqual(fit.develop.map((f) => f.i), [0, 1, 2]);
    // with 6 empty slots, 9 frames … k = 9: 3 portions free 3 → 6 + 3 = 9 ✓
    slots[30] = slots[31] = slots[32] = undefined;
    assert.deepEqual(fitPlan(planned, { live, slots, creative: false }).develop.length, 9);
});

// ── [Change process or frames] ─────────────────────────────────────────────────

test("the change form: one dropdown and a toggle per remaining frame; stale or forged answers are refused", () => {
    const f = film([0, 1, 2, 3], "p1n2t4ph");
    const slots = inv({ 0: [EXPOSED_FILM, 1] });
    const page = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([0, 2, 3]), slots });
    const form = changeForm(page);
    assert.deepEqual(form.choices, CHOICES);
    assert.equal(form.choice, 0);
    assert.deepEqual(form.frames, [
        { i: 0, number: 1, code: "p1", mode: "plain", on: true },
        { i: 2, number: 3, code: "t4", mode: "thermal", on: true },
        { i: 3, number: 4, code: "ph", mode: "plain", on: true },
    ], "no toggle for the blank frame 1; 'Frame 3 ∙ Thermal view ∙ 4×'");
    const ans = parseChangeAnswer(form, [3, true, false, true]);
    assert.deepEqual(ans, { ok: true, choice: { process: "night", frames: [0, 3] } });
    for (const bad of [[3, true, false], [3, true, false, true, true], [5, true, true, true], [-1, true, true, true], [NaN, true, true, true],
        [1.5, true, true, true], ["1", true, true, true], [1, 1, true, true], [1, true, undefined, true], undefined, "x", {}]) {
        assert.deepEqual(parseChangeAnswer(form, bad), { ok: false }, JSON.stringify(bad));
    }
    // back to D1 with the choice: Night enhancement for frames 0 and 3; frame 2 stays on the film
    const p2 = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([0, 2, 3]), slots: inv({ 0: [EXPOSED_FILM, 1], 1: [NIGHT, 1] }), choice: ans.ok ? ans.choice : undefined });
    assert.deepEqual(p2.develop.map((f) => [f.i, f.process]), [[0, "night"], [3, "night"]]);
    assert.equal(p2.filmEmpties, false);
    assert.deepEqual(changeForm(p2).frames.map((x) => x.on), [true, false, true]);
    assert.equal(changeForm(p2).choice, 3);
});

// ── develop, then commit ───────────────────────────────────────────────────────

/** A standard setup: 5 plain frames, B/W chosen, ink 1 + black dye 5, everything else empty. */
function bwSetup() {
    const f = film([0, 1, 2, 3, 4], "p1p1p1p1p1");
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 1], 2: [BLACK, 5] }, { filmData: JSON.stringify(film([0, 1, 2, 3, 4], "p1p1p1p1p1")) });
    const page = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored(f.fr), slots, choice: { process: "bw" } });
    return { f, slots, page };
}

test("pressDevelop: the page rebuilt from fresh reads must offer the same job, else 'Something changed'", () => {
    const { f, page } = bwSetup();
    const job = developJob(page, "develop");
    assert.deepEqual(job, { roll: ROLL, filmSlot: 0, frames: [0, 1, 2, 3, 4].map((i) => ({ i, process: "bw" })) });
    assert.equal(developJob(page, "bw"), null, "the shortcut isn't offered here");
    assert.deepEqual(pressDevelop(page, page, "develop"), { ok: true, job });
    const poorer = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored(f.fr), slots: inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 1] }), choice: { process: "bw" } });
    assert.deepEqual(pressDevelop(page, poorer, "develop"), { ok: false, msg: MSG.changed });
    const pruned = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([0, 1, 2, 3]), slots: inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 1], 2: [BLACK, 5] }), choice: { process: "bw" } });
    assert.deepEqual(pressDevelop(page, pruned, "develop"), { ok: false, msg: MSG.changed }, "a frame went blank before the job started");
    assert.deepEqual(pressDevelop(page, null, "develop"), { ok: false, msg: MSG.changed });
    assert.equal(samePlan(job, null), false);
});

test("planCommit: consume, then one snapshot per frame; the last replaces the emptied film", () => {
    const { slots, page } = bwSetup();
    const job = developJob(page, "develop");
    assert.ok(job);
    const fresh = { film: parseFilm(slots[0]?.film), filmSlot: findFilm(slots, 0, ROLL), hasFrame: stored([0, 1, 2, 3, 4]), slots };
    const c = planCommit(job, fresh);
    assert.equal(c.ok, true);
    if (!c.ok) return;
    assert.deepEqual(c.consume, [{ slot: 1, typeId: INK, amount: 1 }, { slot: 2, typeId: BLACK, amount: 1 }], "2 portions, ink sac first");
    assert.deepEqual(c.deliver.map((d) => [d.i, d.typeId, d.to]), [
        [0, SNAPSHOT_IDS.bw, "add"], [1, SNAPSHOT_IDS.bw, "add"], [2, SNAPSHOT_IDS.bw, "add"], [3, SNAPSHOT_IDS.bw, "add"], [4, SNAPSHOT_IDS.bw, "film"],
    ]);
    assert.equal(c.filmEmpties, true);
    assert.equal(c.filmSlot, 0);
});

test("planCommit: a frame pruned during the job is blank now — skipped, costs recomputed for the rest", () => {
    const { slots, page } = bwSetup();
    const job = /** @type {import("../../src/behavior_pack/scripts/core/darkroom.js").DevelopJob} */ (developJob(page, "develop"));
    const c = planCommit(job, { film: parseFilm(slots[0]?.film), filmSlot: 0, hasFrame: stored([0, 1, 3, 4]), slots });
    assert.equal(c.ok, true);
    if (!c.ok) return;
    assert.deepEqual(c.frames.map((f) => f.i), [0, 1, 3, 4]);
    assert.deepEqual(c.consume, [{ slot: 1, typeId: INK, amount: 1 }], "4 frames = 1 portion");
    assert.deepEqual(c.blank, [2]);
    assert.equal(c.deliver[3].to, "film", "the blank is dropped, so the film still empties");
});

test("planCommit: the film moved to another slot is found by its roll id", () => {
    const { page } = bwSetup();
    const job = /** @type {import("../../src/behavior_pack/scripts/core/darkroom.js").DevelopJob} */ (developJob(page, "develop"));
    const data = JSON.stringify(film([0, 1, 2, 3, 4], "p1p1p1p1p1"));
    const moved = inv({ 0: [JUNK, 1], 1: [INK, 1], 2: [BLACK, 5], 20: [EXPOSED_FILM, 1] }, { filmData: data });
    assert.equal(findFilm(moved, 0, ROLL), 20);
    const other = inv({ 5: [EXPOSED_FILM, 1] }, { filmData: JSON.stringify(film([0], "p1", "bbbbbbbb")) });
    assert.equal(findFilm(other, 5, ROLL), -1, "another roll is not this film");
    const c = planCommit(job, { film: parseFilm(moved[20]?.film), filmSlot: 20, hasFrame: stored([0, 1, 2, 3, 4]), slots: moved });
    assert.equal(c.ok && c.filmSlot, 20);
});

test("planCommit refuses on any change: film gone or another roll, frames no longer listed, all blank, rights, ingredients, room", () => {
    const { slots, page } = bwSetup();
    const job = /** @type {import("../../src/behavior_pack/scripts/core/darkroom.js").DevelopJob} */ (developJob(page, "develop"));
    const filmNow = /** @type {any} */ (parseFilm(slots[0]?.film));
    const base = { film: filmNow, filmSlot: 0, hasFrame: stored([0, 1, 2, 3, 4]), slots };
    /** @param {any} over */
    const reason = (over) => {
        const c = planCommit(job, { ...base, ...over });
        if (c.ok) return "ok";
        assert.equal(c.msg, MSG.changed, "'Something changed: nothing was developed'");
        assert.equal("consume" in c, false, "nothing is consumed");
        return c.reason;
    };
    assert.equal(reason({}), "ok");
    assert.equal(reason({ film: null, filmSlot: -1 }), "film");
    assert.equal(reason({ film: film([0, 1, 2, 3, 4], "p1p1p1p1p1", "bbbbbbbb") }), "film");
    assert.equal(reason({ film: film([0, 1, 3, 4], "p1p1p1p1p1") }), "frames", "the film no longer lists frame 2");
    assert.equal(reason({ hasFrame: () => false }), "blank");
    assert.equal(reason({ visitor: true }), "rights");
    assert.equal(reason({ spectator: true }), "rights");
    assert.equal(reason({ slots: inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 1] }) }), "ingredients", "a black dye was used elsewhere");
    assert.equal(reason({ slots: inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 1] }), creative: true }), "ok", "switched to creative: free");
    const full = inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 5], 2: [BLACK, 5] }, { full: true });
    assert.equal(reason({ slots: full }), "capacity", "the inventory filled up meanwhile");
    assert.equal(reason({ slots: inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 1] }, { full: true }) }), "ingredients", "missing ingredients win over room");
});

test("commitTail: snapshots first, then the film loses the developed and blank indices, then the developed records go", () => {
    const f = film([0, 1, 2, 3, 4, 5], "p1p1n2p1t4p1");
    const plan = { roll: ROLL, filmSlot: 3, deliver: [{ i: 1, to: /** @type {const} */ ("add") }, { i: 2, to: /** @type {const} */ ("add") }], blank: [4] };
    const t = commitTail(f, plan, [1, 2]);
    assert.deepEqual(t.film, { fr: [0, 3, 5], m: "p1----p1--p1" }, "m stays indexed by frame index");
    assert.deepEqual(t.deleteFrames, [1, 2]);
    assert.equal(t.deleteRoll, false);
    assert.equal(t.developed, 2);
    assert.deepEqual(t.effects, [
        { type: "film", slot: 3, fr: [0, 3, 5], m: "p1----p1--p1" },
        { type: "deleteFrames", roll: ROLL, frames: [1, 2] },
        { type: "sound", id: DONE_SOUND },
        { type: "chat", key: MSG.done, args: ["2"] },
    ]);
});

test("commitTail: an emptied film is replaced by its last snapshot and its roll is deleted", () => {
    const f = film([0, 1, 2], "p1p1p1");
    const plan = { roll: ROLL, filmSlot: 0, deliver: [{ i: 0, to: /** @type {const} */ ("add") }, { i: 2, to: /** @type {const} */ ("film") }], blank: [1] };
    const t = commitTail(f, plan, [0, 2]);
    assert.equal(t.film, null);
    assert.equal(t.removeFilm, false, "its slot already holds the last snapshot");
    assert.equal(t.deleteRoll, true);
    assert.deepEqual(t.effects.map((e) => e.type), ["deleteRoll", "sound", "chat"]);
});

test("commitTail: a leftover keeps its frame on the film and its record in the store", () => {
    const f = film([0, 1, 2], "p1p1p1");
    const plan = { roll: ROLL, filmSlot: 0, deliver: [{ i: 0, to: /** @type {const} */ ("add") }, { i: 1, to: /** @type {const} */ ("add") }, { i: 2, to: /** @type {const} */ ("film") }], blank: [] };
    const t = commitTail(f, plan, [0]); // frame 1's addItem left a leftover, so the 'film' entry was skipped too
    assert.deepEqual(t.film, { fr: [1, 2], m: "--p1p1" });
    assert.deepEqual(t.deleteFrames, [0]);
    assert.equal(t.deleteRoll, false);
    const none = commitTail(f, plan, [7]);
    assert.equal(none.developed, 0, "indices that weren't planned are ignored");
    assert.deepEqual(none.effects, [{ type: "film", slot: 0, fr: [0, 1, 2], m: "p1p1p1" }]);
});

test("[Discard the film] is re-validated: the same roll, still all blank, a player who may develop", () => {
    const f = film([0, 1], "p1p1");
    const fresh = { film: f, filmSlot: 2, hasFrame: () => false, slots: [] };
    assert.deepEqual(planDiscard(ROLL, fresh), { ok: true, removeFilm: 2, deleteRoll: ROLL });
    assert.deepEqual(planDiscard(ROLL, { ...fresh, hasFrame: stored([1]) }), { ok: false, msg: MSG.changed });
    assert.deepEqual(planDiscard(ROLL, { ...fresh, film: null, filmSlot: -1 }), { ok: false, msg: MSG.changed });
    assert.deepEqual(planDiscard("bbbbbbbb", fresh), { ok: false, msg: MSG.changed });
    assert.deepEqual(planDiscard(ROLL, { ...fresh, visitor: true }), { ok: false, msg: MSG.changed });
});

test("chooseFilm: the held exposed film, else the only one, else a list", () => {
    assert.deepEqual(chooseFilm(inv({ 3: [EXPOSED_FILM, 1], 20: [EXPOSED_FILM, 1] }), 3), { kind: "held", slot: 3 });
    assert.deepEqual(chooseFilm(inv({ 20: [EXPOSED_FILM, 1] }), 3), { kind: "only", slot: 20 });
    assert.deepEqual(chooseFilm(inv({ 9: [EXPOSED_FILM, 1], 20: [EXPOSED_FILM, 1] }), 0), { kind: "list", slots: [9, 20] });
    assert.deepEqual(chooseFilm(inv({ 0: [JUNK, 1] }), 0), { kind: "none" });
});

test("snapshotSnap builds the filmcam:snap object that codec.encodeSnapshot accepts", () => {
    const header = { v: 1, w: 80, h: 60, mode: "plain", zoom: 1 };
    const snap = snapshotSnap({ process: "bw", roll: ROLL, i: 4, header, by: "Alex", byId: "P1", day: 12 });
    assert.deepEqual(snap, { v: 1, p: "bw", roll: ROLL, fr: 4, dev: { by: "Alex", byId: "P1", day: 12 }, h: header });
    const enc = encodeSnapshot(snap, new Uint8Array(80 * 60).fill(140));
    const dec = decodeSnapshot(enc.snap, enc.pic);
    assert.equal(dec.ok, true);
});

// ── damaged records, a job still queued, the cursor (review fixes) ───────────────────────────────────────────────

test("damaged frames (isDamaged: a record known not to decode) are never planned or charged, keep the film from emptying, and a film with nothing else left KEEPS them: [View negatives] alone, never [Discard the film]", () => {
    const f = film([0, 1, 2, 3, 4], "p1p1p1p1p1");
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 1], 2: [YELLOW, 1], 3: [BLUE, 1] });
    const p = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([1, 2, 3, 4]), isDamaged: (i) => i === 2, slots });
    assert.deepEqual(p.blank, [0]);
    assert.deepEqual(p.damaged, [2]);
    assert.deepEqual(p.live, [1, 3, 4], "live = the frames that can be developed");
    assert.deepEqual(p.develop.map((x) => x.i), [1, 3, 4]);
    assert.deepEqual(p.counts, [{ process: "color", count: 3, portions: 1 }], "the damaged frame is not charged");
    assert.equal(p.filmEmpties, false, "the damaged frame stays on the film: the last snapshot never replaces it");
    assert.deepEqual(p.buttons, ["develop", "change", "negatives"]);
    assert.deepEqual(changeForm(p).frames.map((x) => x.i), [1, 3, 4], "no toggle for a damaged frame");
    // the capacity: without the film's slot, a full inventory has no room
    const full = planDarkroom({ film: film([0, 1], "n1n1"), filmSlot: 0, hasFrame: stored([0, 1]), isDamaged: (i) => i === 1,
        slots: inv({ 0: [EXPOSED_FILM, 1], 1: [NIGHT, 16] }, { full: true }) });
    assert.deepEqual(full.develop, [], "frame 1 develops only into the film's slot, which the damaged frame keeps");
    assert.equal(full.room, 0);
    assert.equal(p.kept, false, "there is something to develop");
    // nothing but blank and damaged frames left: the damaged record EXISTS, so the film is kept — the page offers the
    // negatives alone (v0.1.2 offered [Discard the film] as the only button here, and it deleted a newer version's frames)
    const left = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([2]), isDamaged: (i) => i === 2, slots });
    assert.equal(left.allBlank, false, "not all blank: one frame has a (damaged) record");
    assert.deepEqual(left.live, []);
    assert.deepEqual(left.blank, [0, 1, 3, 4], "a frame whose record exists is never counted as blank");
    assert.deepEqual(left.damaged, [2]);
    assert.equal(left.kept, true);
    assert.deepEqual(left.buttons, ["negatives"]);
    assert.equal(developJob(left, "develop"), null, "nothing to develop");
    assert.deepEqual(planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([2]), isDamaged: (i) => i === 2, slots, visitor: true }).buttons, ["negatives"]);
    // every frame damaged, in creative, with every ingredient: the same
    const all = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored(f.fr), isDamaged: () => true, slots, creative: true });
    assert.deepEqual([all.live, all.blank, all.damaged, all.kept, all.buttons], [[], [], f.fr, true, ["negatives"]]);
    // without isDamaged nothing changes
    assert.deepEqual(planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([2]), slots }).live, [2]);
    assert.deepEqual(planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([2]), slots }).damaged, []);
    assert.equal(planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([2]), slots }).kept, false);
    // an all-blank film (no record at all) is the one that may be discarded
    const blank = planDarkroom({ film: f, filmSlot: 0, hasFrame: () => false, isDamaged: () => true, slots });
    assert.deepEqual([blank.allBlank, blank.kept, blank.buttons], [true, false, ["discard"]]);
});

test("[Discard the film] is allowed only when NO listed frame has a store record — a record that exists refuses it, developable or damaged (it may be a newer version's, and the discard deletes the roll)", () => {
    const f = film([0, 1, 2], "p1p1p1");
    const fresh = { film: f, filmSlot: 2, hasFrame: stored([1, 2]), slots: [] };
    assert.deepEqual(planDiscard(ROLL, fresh), { ok: false, msg: MSG.changed }, "two frames can be developed");
    assert.deepEqual(planDiscard(ROLL, { ...fresh, isDamaged: (i) => i === 1 }), { ok: false, msg: MSG.changed }, "frame 3 can still be developed");
    assert.deepEqual(planDiscard(ROLL, { ...fresh, isDamaged: () => true }), { ok: false, msg: MSG.changed }, "every stored frame damaged: their records exist — kept");
    assert.deepEqual(planDiscard(ROLL, { ...fresh, hasFrame: stored([2]), isDamaged: () => true }), { ok: false, msg: MSG.changed }, "one damaged record among blanks");
    // a forged or stale press of the button on a film whose frames turned out stored is refused the same way
    assert.deepEqual(planDiscard(ROLL, { ...fresh, hasFrame: () => true }), { ok: false, msg: MSG.changed });
    const blank = { ...fresh, hasFrame: () => false };
    assert.deepEqual(planDiscard(ROLL, blank), { ok: true, removeFilm: 2, deleteRoll: ROLL }, "every frame blank");
    assert.deepEqual(planDiscard(ROLL, { ...blank, isDamaged: () => true }), { ok: true, removeFilm: 2, deleteRoll: ROLL }, "isDamaged is not asked");
    assert.deepEqual(planDiscard(ROLL, { ...blank, visitor: true }), { ok: false, msg: MSG.changed });
    assert.deepEqual(planDiscard(ROLL, { ...blank, spectator: true }), { ok: false, msg: MSG.changed });
    assert.deepEqual(planDiscard("bbbbbbbb", blank), { ok: false, msg: MSG.changed }, "another roll");
});

test("a development never drops a frame whose record exists but does not decode: it is not in the commit's blank list, the film does not empty, only the delivered frames are deleted — the roll stays", () => {
    // frames 0 and 2 develop, frame 1's record exists but was skipped by the job as damaged, frame 3 is blank (no record)
    const f = film([0, 1, 2, 3], "p1p1p1p1");
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 1], 2: [YELLOW, 1], 3: [BLUE, 1] });
    const plan = planCommit({ roll: ROLL, filmSlot: 0, frames: [{ i: 0, process: "color" }, { i: 2, process: "color" }] },
        { film: f, filmSlot: 0, hasFrame: stored([0, 1, 2]), slots });
    assert.equal(plan.ok, true);
    if (plan.ok !== true) return;
    assert.deepEqual(plan.blank, [3], "only the frame without a record is blank");
    assert.equal(plan.filmEmpties, false, "frame 1 keeps the film");
    assert.ok(plan.deliver.every((d) => d.to === "add"), "no snapshot replaces the film");
    const tail = commitTail(f, plan, [0, 2]);
    assert.deepEqual(tail.film, { fr: [1], m: "--p1----" }, "the undecodable frame stays on the film with its code");
    assert.deepEqual([tail.removeFilm, tail.deleteRoll, tail.deleteFrames], [false, false, [0, 2]]);
    assert.ok(!tail.effects.some((e) => e.type === "deleteRoll" || e.type === "removeFilm"));
    assert.deepEqual(tail.effects.filter((e) => e.type === "deleteFrames"), [{ type: "deleteFrames", roll: ROLL, frames: [0, 2] }]);
    // the same in a camera: the marks cover the delivered frames alone
    const cam = camCommitTail({ roll: ROLL, filmSlot: 0, deliver: [{ i: 0 }, { i: 2 }] }, [0, 2]);
    assert.deepEqual(cam.dev, [0, 2]);
    assert.deepEqual(cam.effects.filter((e) => e.type === "deleteFrames"), [{ type: "deleteFrames", roll: ROLL, frames: [0, 2] }]);
});

test("a player whose own develop job is still queued (developing): no develop buttons, only [View negatives]; the press re-validation refuses a stale [Develop]", () => {
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 9], 2: [YELLOW, 9], 3: [BLUE, 9], 4: [NIGHT, 9] });
    const free = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots });
    const busy = planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots, developing: true });
    assert.deepEqual(free.buttons, ["develop", "change", "negatives"]);
    assert.equal(busy.developing, true);
    assert.deepEqual(busy.buttons, ["negatives"]);
    assert.equal(busy.bw, null);
    assert.deepEqual(pressDevelop(free, busy, "develop"), { ok: false, msg: MSG.changed });
    const poor = inv({ 0: [EXPOSED_FILM, 1], 1: [INK, 3] });
    assert.deepEqual(planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots: poor, developing: true }).buttons, ["negatives"], "no B/W shortcut either");
    assert.equal(planDarkroom({ film: NINE, filmSlot: 0, hasFrame: stored(NINE.fr), slots, developing: true, visitor: true }).developing, false, "a Visitor never develops");
});

test("the cursor: fitPlan keeps `reserved` slots free off the total (a slot the ingredients free counts); planCommit refuses with 'capacity' when the carried item would have no room", () => {
    const planned = [0, 1].map((i) => ({ i, process: /** @type {const} */ ("color"), mode: "plain", code: "p1" }));
    // full inventory, one free slot, colour stacks of 1 (one portion frees three slots), the film empties (+1)
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 1], 2: [YELLOW, 1], 3: [BLUE, 1] }, { full: true });
    slots[35] = undefined;
    const live = [0, 1];
    assert.equal(fitPlan(planned, { live, slots, creative: false }).develop.length, 2, "1 + 3 + 1 = 5 slots for 2");
    assert.equal(fitPlan(planned, { live, slots, creative: false, reserved: 1 }).develop.length, 2, "4 for 2");
    // no free slot at all: the reservation still comes off the freed slots
    const tight = inv({ 0: [EXPOSED_FILM, 1], 1: [NIGHT, 1] }, { full: true }); // one portion empties the stack
    const night = [0, 1].map((i) => ({ i, process: /** @type {const} */ ("night"), mode: "night", code: "n1" }));
    assert.equal(fitPlan(night, { live, slots: tight, creative: false }).develop.length, 2, "the developers' slot + the film's slot");
    // reserved 1: two frames need both slots (2 − 1 = 1 < 2); one frame doesn't empty the film, and the freed slot is
    // the cursor item's (1 − 1 = 0 < 1) — nothing fits, so the commit would be refused rather than drop that item
    assert.equal(fitPlan(night, { live, slots: tight, creative: false, reserved: 1 }).develop.length, 0, "the freed slot is kept for the cursor's item");
    assert.equal(fitPlan(night, { live, slots: tight, creative: false, reserved: 5 }).develop.length, 0, "k = 0 always fits");
    for (const junk of [-1, 1.5, NaN, undefined]) assert.equal(fitPlan(night, { live, slots: tight, creative: false, reserved: junk }).develop.length, 2, String(junk));
    // planCommit
    const f2 = film([0, 1], "n1n1");
    const job = { roll: ROLL, filmSlot: 0, frames: [{ i: 0, process: /** @type {const} */ ("night") }, { i: 1, process: /** @type {const} */ ("night") }] };
    const fresh = { film: f2, filmSlot: 0, hasFrame: stored([0, 1]), slots: tight };
    assert.equal(planCommit(job, fresh).ok, true);
    assert.deepEqual(planCommit(job, { ...fresh, carried: 1 }), { ok: false, reason: "capacity", msg: MSG.changed });
    assert.equal(planCommit(job, { ...fresh, carried: 0 }).ok, true);
});

// ── v0.2: dev marks and a film in the camera ──────────────────────────────────

test("parseFilm (v0.2): dev = the frames developed in the camera — sorted, each once, below cap; never in fr; absent when empty", () => {
    const f = parseFilm(JSON.stringify({ ...film([0, 1, 2, 3], "p1p1p1p1"), dev: [2, 0, 0, 77, "1"] }));
    assert.deepEqual(f?.dev, [0, 2]);
    assert.deepEqual(f?.fr, [1, 3], "a dev frame never stays in fr (whatever the rewind wrote)");
    const plain = parseFilm(JSON.stringify(film([0, 1], "p1p1")));
    assert.ok(plain && !("dev" in plain), "a v0.1 film reads exactly as before");
    // the plan never sees a dev frame: it is not in fr
    const page = planDarkroom({ film: /** @type {any} */ (f), filmSlot: 0, hasFrame: () => true, slots: inv({ 1: [RED, 1], 2: [YELLOW, 1], 3: [BLUE, 1] }) });
    assert.deepEqual(page.live, [1, 3]);
    assert.deepEqual(page.planned.map((x) => x.i), [1, 3]);
});

test("a camera's film (camera: true): never empties, no [Discard the film]; a frame still being exposed (isPending) is planned and charged like a stored one, one with neither a record nor a capture is blank (counted, never planned); nothing to develop → nothing + [View negatives]", () => {
    // frames 0–3 shot, 0 developed (not in fr), 3 without a record
    const camFilm = film([1, 2, 3], "p1p1p1n2");
    const slots = inv({ 4: [RED, 1], 5: [YELLOW, 1], 6: [BLUE, 1], 7: [NIGHT, 1] });
    // …because its capture is still in the work queue (v0.2: the engine says so): planned with the others
    const page = planDarkroom({ film: camFilm, filmSlot: 0, hasFrame: stored([1, 2]), slots, camera: true, isPending: (i) => i === 3 });
    assert.equal(page.camera, true);
    assert.equal(page.nothing, false);
    assert.deepEqual(page.blank, [], "no 'Blank frames' for a frame being exposed");
    assert.deepEqual(page.live, [1, 2, 3], "the frame being exposed is planned: it is stored before a develop job queued now starts (FIFO)");
    assert.deepEqual(page.develop.map((f) => [f.i, f.process]), [[1, "color"], [2, "color"], [3, "night"]]);
    assert.deepEqual(page.needs.map((n) => [n.ids[0], n.count]), [[RED, 1], [YELLOW, 1], [BLUE, 1], [NIGHT, 1]], "…and charged: the Night Developer of the frame still exposing");
    assert.equal(page.filmEmpties, false, "the camera keeps its film");
    assert.equal(page.allBlank, false);
    assert.deepEqual(page.buttons, ["develop", "change", "negatives"]);
    // …or because it was lost (no capture either): blank, counted on the page, not planned
    const lost = planDarkroom({ film: camFilm, filmSlot: 0, hasFrame: stored([1, 2]), slots, camera: true });
    assert.deepEqual(lost.blank, [3], "the old page counted this frame in 'frames: 3' and said nothing about it");
    assert.deepEqual(lost.live, [1, 2]);
    assert.equal(lost.frames, 3);
    assert.equal(lost.filmEmpties, false);
    assert.deepEqual(lost.buttons, ["develop", "change", "negatives"]);
    // the same frames as an Exposed Film: frame 3 is blank and the film would empty into the last snapshot
    const exposed = planDarkroom({ film: camFilm, filmSlot: 0, hasFrame: stored([1, 2]), slots });
    assert.deepEqual(exposed.blank, [3]);
    assert.equal(exposed.filmEmpties, true);
    // an Exposed Film whose roll a copy of the camera still shoots on: a frame being exposed is planned there too
    const exposedPending = planDarkroom({ film: camFilm, filmSlot: 0, hasFrame: stored([1, 2]), slots, isPending: (i) => i === 3 });
    assert.deepEqual([exposedPending.blank, exposedPending.live], [[], [1, 2, 3]]);
    // nothing with a record: 'nothing', only [View negatives] (never [Discard the film] for a film in a camera)
    const none = planDarkroom({ film: film([3], "p1p1p1n2"), filmSlot: 0, hasFrame: stored([]), slots, camera: true });
    assert.equal(none.nothing, true);
    assert.deepEqual(none.blank, [3]);
    assert.deepEqual(none.buttons, ["negatives"]);
    const damagedOnly = planDarkroom({ film: film([2], "p1p1p1"), filmSlot: 0, hasFrame: stored([2]), isDamaged: (i) => i === 2, slots, camera: true });
    assert.equal(damagedOnly.nothing, true);
    assert.equal(damagedOnly.kept, true, "its record exists: the page says the frame stays on the film");
    assert.deepEqual(damagedOnly.buttons, ["negatives"]);
    assert.equal(none.kept, false);
    // capacity: no film slot to free — 2 frames, 1 free slot → room for 1
    const tight = planDarkroom({ film: film([0, 1], "p1p1"), filmSlot: 0, hasFrame: stored([0, 1]), slots: inv({ 0: [JUNK, 1] }, { full: true }).map((x, k) => (k === 5 ? undefined : x)), creative: true, camera: true });
    assert.equal(tight.develop.length, 1);
    assert.equal(tight.room, 1);
});

test("planCommit for a camera's film: every snapshot is added (none replaces the film); blank frames are not dropped", () => {
    const camFilm = film([0, 1, 2], "p1p1p1");
    const slots = inv({ 3: [RED, 1], 4: [YELLOW, 1], 5: [BLUE, 1] });
    const page = planDarkroom({ film: camFilm, filmSlot: 0, hasFrame: stored([0, 1, 2]), slots, camera: true });
    const job = developJob(page, "develop");
    assert.ok(job);
    const c = planCommit(/** @type {any} */ (job), { film: camFilm, filmSlot: 9, hasFrame: stored([0, 1, 2]), slots, camera: true });
    assert.equal(c.ok, true);
    if (!c.ok) return;
    assert.deepEqual(c.deliver.map((d) => d.to), ["add", "add", "add"]);
    assert.equal(c.filmEmpties, false);
    assert.deepEqual(c.blank, []);
    assert.equal(c.filmSlot, 9, "the camera's slot as found at the commit");
    // a planned frame whose record vanished (a copy developed it) is skipped, not dropped from any fr
    const c2 = planCommit(/** @type {any} */ (job), { film: camFilm, filmSlot: 0, hasFrame: stored([0, 2]), slots, camera: true });
    assert.equal(c2.ok, true);
    if (c2.ok) assert.deepEqual([c2.deliver.map((d) => d.i), c2.blank], [[0, 2], []]);
});

test("camCommitTail: the delivered frames marked developed on the camera and their records deleted — never the roll", () => {
    const plan = { roll: ROLL, filmSlot: 4, deliver: [{ i: 1 }, { i: 2 }, { i: 5 }] };
    const t = camCommitTail(plan, [5, 1, 99]);
    assert.equal(t.developed, 2);
    assert.deepEqual(t.dev, [1, 5]);
    assert.deepEqual(t.effects, [
        { type: "camDev", slot: 4, roll: ROLL, dev: [1, 5] },
        { type: "deleteFrames", roll: ROLL, frames: [1, 5] },
        { type: "sound", id: DONE_SOUND },
        { type: "chat", key: MSG.done, args: ["2"] },
    ]);
    assert.ok(!t.effects.some((e) => e.type === "deleteRoll" || e.type === "removeFilm" || e.type === "film"));
    assert.deepEqual(camCommitTail(plan, []), { developed: 0, dev: [], effects: [] }, "nothing delivered: nothing changes");
});

// ── what the pages show for frames whose record exists but cannot be read (engine/darkroom_pages.js) ─────────────────

/** The lang keys of a page body, line by line, with their arguments. @param {any} body */
const bodyKeys = (body) => body.rawtext.filter((/** @type {any} */ x) => x.translate).map((/** @type {any} */ x) => [x.translate, ...(x.with?.rawtext ?? []).map((/** @type {any} */ a) => a.text ?? a.translate)]);

test("page D1 of a film with nothing but damaged (and blank) frames: their counts, 'They stay on the film: a newer Film Camera version may develop them', and [View negatives] alone — never [Discard the film], never 'All frames … are blank'", () => {
    const f = film([0, 1, 2, 3], "p1p1p1p1");
    const slots = inv({ 0: [EXPOSED_FILM, 1], 1: [RED, 9], 2: [YELLOW, 9], 3: [BLUE, 9] });
    const nameOf = (/** @type {string} */ id) => id;
    // two records exist and do not decode, two frames have no record
    const mixed = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([1, 3]), isDamaged: () => true, slots });
    assert.deepEqual(bodyKeys(d1Body(mixed, nameOf)), [[PAGE_KEYS.film, "4", "Alex"], [PAGE_KEYS.blank, "2"], [PAGE_KEYS.damaged, "2"], [PAGE_KEYS.kept]]);
    assert.deepEqual(d1Buttons(mixed).map((b) => b.id), ["negatives"]);
    // every frame's record exists and none decodes (a film shot with a later version): v0.1.2 showed one button here, [Discard the film]
    const all = planDarkroom({ film: f, filmSlot: 0, hasFrame: () => true, isDamaged: () => true, slots });
    assert.deepEqual(bodyKeys(d1Body(all, nameOf)), [[PAGE_KEYS.film, "4", "Alex"], [PAGE_KEYS.damaged, "4"], [PAGE_KEYS.kept]]);
    assert.deepEqual(d1Buttons(all).map((b) => b.text.translate), [PAGE_KEYS.btnNegatives]);
    // a camera's film: 'Nothing to develop yet', the counts, the same line
    const cam = planDarkroom({ film: f, filmSlot: 0, hasFrame: stored([1]), isDamaged: () => true, slots, camera: true });
    assert.deepEqual(bodyKeys(d1Body(cam, nameOf)), [[PAGE_KEYS.camFilm, "4", "Alex"], [PAGE_KEYS.nothing], [PAGE_KEYS.blank, "3"], [PAGE_KEYS.damaged, "1"], [PAGE_KEYS.kept]]);
    assert.deepEqual(d1Buttons(cam).map((b) => b.id), ["negatives"]);
    // while something can still be developed the page is the usual one: the damaged count, no extra line
    const some = planDarkroom({ film: f, filmSlot: 0, hasFrame: () => true, isDamaged: (i) => i === 2, slots });
    const keys = bodyKeys(d1Body(some, nameOf)).map((l) => l[0]);
    assert.ok(keys.includes(PAGE_KEYS.damaged) && !keys.includes(PAGE_KEYS.kept), keys.join(" "));
    assert.deepEqual(d1Buttons(some).map((b) => b.id), ["develop", "change", "negatives"]);
    // the all-blank film (no record anywhere) keeps its own page and its discard
    const blank = planDarkroom({ film: f, filmSlot: 0, hasFrame: () => false, slots });
    assert.deepEqual(bodyKeys(d1Body(blank, nameOf)), [[PAGE_KEYS.film, "4", "Alex"], [PAGE_KEYS.allBlank]]);
    assert.deepEqual(d1Buttons(blank).map((b) => b.id), ["discard"]);
    assert.equal(PAGE_KEYS.kept, "filmcam.dark.kept");
});
