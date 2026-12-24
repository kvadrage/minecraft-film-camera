// engine/registry.js — the ENGINE contract between the five engine areas (docs/engine-plan.md §4) — and the press
// engine's routing table that calls into it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE, PLAN, implement, isStub, planStatus, setStubLogger } from "../../src/behavior_pack/scripts/engine/registry.js";
import { ROUTES } from "../../src/behavior_pack/scripts/engine/press_engine.js";
import { route, debounceInit } from "../../src/behavior_pack/scripts/core/press.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPTS = join(ROOT, "src/behavior_pack/scripts");
const AREAS = ["A", "B", "C", "D", "E"];
const CALLERS = new Set([...AREAS, "press", "main"]);

/** The safe value every stub returns until its owner installs it (callers rely on these shapes). */
const SAFE = {
    "viewfinder.isRaised": false,
    "viewfinder.release": false,
    "viewfinder.fix": "title",
    "viewfinder.status": { raised: 0, names: [], particlesPerSecond: 0 },
    "film.prune": { ok: true, dryRun: true, minAge: 0, rolls: [], frames: 0 },
    "viewer.tierOf": "text",
    "viewer.cycleTier": "text",
    "viewer.openCameraFrames": false,
    "frames.take": false,
    "frames.adminTake": { ok: false, outcome: "gone" },
    "capture.farStatus": null,
    "capture.status": { last: null },
    "darkroom.status": { last: null },
};

test("every planned function is in ENGINE, and ENGINE holds nothing the plan doesn't list", () => {
    assert.deepEqual(Object.keys(ENGINE).sort(), Object.keys(PLAN).sort());
    for (const [area, fns] of Object.entries(PLAN)) {
        assert.deepEqual(Object.keys(ENGINE[area]).sort(), Object.keys(fns).sort(), area);
        for (const name of Object.keys(fns)) assert.equal(typeof ENGINE[area][name], "function", `${area}.${name}`);
    }
    assert.equal(planStatus().length, 28, "the plan covers the cross-area calls (28 functions)");
});

test("every plan entry names an owner A–E, an existing file of that area, and known callers", () => {
    for (const [area, fns] of Object.entries(PLAN)) {
        for (const [name, p] of Object.entries(fns)) {
            assert.ok(AREAS.includes(p.owner), `${area}.${name}: owner ${p.owner}`);
            assert.ok(existsSync(join(SCRIPTS, p.file)), `${area}.${name}: ${p.file} exists`);
            assert.ok(p.callers.length > 0 && p.callers.every((c) => CALLERS.has(c)), `${area}.${name}: callers ${p.callers}`);
            assert.ok(!p.callers.includes(p.owner), `${area}.${name}: a cross-area function (the owner calls its own code directly)`);
        }
    }
});

test("the sub-objects are sealed: an unknown name can't be added (interface drift is a TypeError)", () => {
    assert.throws(() => { /** @type {any} */ (ENGINE.viewfinder).zoomIn = () => {}; }, TypeError);
    assert.throws(() => { /** @type {any} */ (ENGINE.settings).anything = () => {}; }, TypeError);
    assert.ok(Object.isFrozen(PLAN) && Object.isFrozen(PLAN.viewfinder) && Object.isFrozen(PLAN.viewfinder.raise));
});

test("stubs log once per function and return their safe value (a fresh copy each call)", () => {
    const logs = [];
    setStubLogger((m) => logs.push(m));
    for (const [area, fns] of Object.entries(PLAN)) {
        for (const name of Object.keys(fns)) {
            assert.ok(isStub(area, name), `${area}.${name} is a stub before any install`);
            const path = `${area}.${name}`;
            const a = ENGINE[area][name]({}, {}, {});
            const b = ENGINE[area][name]({}, {}, {});
            assert.deepEqual(a, Object.hasOwn(SAFE, path) ? SAFE[path] : undefined, path);
            if (a && typeof a === "object") assert.notEqual(a, b, `${path}: a fresh copy`);
        }
    }
    const paths = planStatus().map((s) => s.path);
    assert.equal(logs.length, paths.length, "one log line per stub, however often it is called");
    for (const p of paths) assert.ok(logs.some((m) => m === `${p} is not implemented yet`), p);
    setStubLogger(() => {});
});

test("implement() replaces stubs, refuses unknown areas, unplanned names and non-functions", () => {
    const saved = { open: ENGINE.book.open, openChapter: ENGINE.book.openChapter };
    try {
        const calls = [];
        implement("book", { open: (p, press) => calls.push([p, press.action]) });
        assert.equal(isStub("book", "open"), false);
        assert.equal(isStub("book", "openChapter"), true);
        ENGINE.book.open(/** @type {any} */ ("P"), /** @type {any} */ ({ action: "book" }));
        assert.deepEqual(calls, [["P", "book"]]);
        assert.equal(planStatus().find((s) => s.path === "book.open")?.implemented, true);
        assert.throws(() => implement(/** @type {any} */ ("nope"), {}), /unknown area/);
        assert.throws(() => implement("book", /** @type {any} */ ({ close: () => {} })), /not in the plan/);
        assert.throws(() => implement("book", /** @type {any} */ ({ open: 5 })), /must be a function/);
    } finally {
        implement("book", saved);
    }
    assert.equal(isStub("book", "open"), true, "restored");
});

test("the press engine's ROUTES cover every action core/press.js can route, each to a planned ENGINE function", () => {
    const expected = ["raise", "menu", "shutter", "negatives", "viewer", "book", "table", "frame"];
    assert.deepEqual(Object.keys(ROUTES).sort(), [...expected].sort());
    for (const [action, [area, name]] of Object.entries(ROUTES)) {
        assert.ok(PLAN[area] && Object.hasOwn(PLAN[area], name), `${action} → ${area}.${name} is planned`);
        assert.ok(PLAN[area][name].callers.includes("press"), `${area}.${name} lists the press engine as a caller`);
    }
    // every action route() produces over a matrix of inputs has a route
    const seen = new Set();
    const items = ["filmcam:camera", "filmcam:exposed_film", "filmcam:snapshot_bw", "filmcam:handbook"];
    const blocks = [undefined, { typeId: "filmcam:darkroom_table" }, { typeId: "filmcam:photo_frame" }, { typeId: "minecraft:stone" }];
    for (const item of items) for (const raised of [false, true]) for (const sneaking of [false, true]) for (const source of ["use", "block", "entity"]) for (const block of blocks) {
        const r = route(debounceInit(), { source: /** @type {any} */ (source), tick: 100, item, raised, sneaking, inputMode: "KeyboardAndMouse", block: source === "block" ? block : undefined });
        if (r.action) seen.add(r.action);
    }
    for (const a of seen) assert.ok(Object.hasOwn(ROUTES, a), `route() produced ${a}`);
    assert.deepEqual([...seen].sort(), [...expected].sort(), "the matrix reaches every action");
});

test("docs/engine-plan.md documents every planned function (area.name) and every route", () => {
    const doc = readFileSync(join(ROOT, "docs/engine-plan.md"), "utf8");
    for (const { path } of planStatus()) assert.ok(doc.includes(`${path}(`), `${path}( is documented`);
    for (const action of Object.keys(ROUTES)) assert.ok(doc.includes(`\`${action}\``), `route ${action} is documented`);
});
