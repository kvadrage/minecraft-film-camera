// tests/e2e/endurance_report.mjs on made-up logs: a run in which nothing climbs passes, each kind of fault fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPORT = new URL("../e2e/endurance_report.mjs", import.meta.url).pathname;
const T0 = Date.parse("2026-01-01T00:00:00Z"), FILM_MS = 30000;
const iso = (/** @type {number} */ ms) => new Date(T0 + ms).toISOString();

/** 42 films; per 100 photos the server's process grows by `mb` MB, the script by `strings`; `step`: MB taken at once at photo 400; `slow`: a shot's ms, `ticks`: a development's, in the last 14 films; `logged`: films with memory lines. */
function log({ mb = 0, step = 0, strings = 0, slow = 300, ticks = 35, tps = 20, queue = 0, logged = 42, running = true, end = true, extra = "" } = {}) {
    const lines = [], heap = (/** @type {number} */ n) => ({ usedKB: 14000, heldKB: 17000, objects: 30000, strings: 4000 + strings * n / 100, arrays: 9000, functions: 5500 });
    const say = (/** @type {number} */ ms, /** @type {any} */ o) => lines.push(`[${iso(ms).slice(0, 10)} ${iso(ms).slice(11, 19)}:000 WARN] [Scripting] FILMCAM_E2E ${JSON.stringify(o)}`);
    say(0, { info: "start", detail: { heap: heap(0) } });
    for (let k = 1; k <= 42; k++) {
        const photos = 12 * k, ms = FILM_MS * k, shot = k > 28 ? slow : 300;
        const costs = { shotMs: [shot, 400], shotTicks: [20, 30], devMs: [700, 800], devTicks: [k > 28 ? ticks : 35, 40], longestTick: 60, tps, queueMost: 2, laneMost: 1 };
        for (const s of k > logged ? [] : [10000, 20000]) {
            const kb = Math.round(1024 * (600 + mb * (photos - 12 + 12 * s / FILM_MS) / 100 + (photos > 400 ? step : 0)));
            lines.push(`FILMCAM_MEM ${JSON.stringify({ t: iso(ms - FILM_MS + s), rssKB: kb + 9000, anonKB: kb, swapKB: 0, containerKB: kb + 90000 })}`);
        }
        if (k % 2 === 0) say(ms - 1000, { info: "photos", detail: { photos, developed: photos, ...costs, errors: 0, storeBytes: 0, queue, lane: 0, heap: heap(photos) } });
        say(ms, { info: "film", detail: { film: k, photos, developed: photos, ...costs, errors: 0, heap: heap(photos) } });
        if (k === 28 || k === 42) say(ms + 100, { info: "clean", detail: { photos, before: heap(photos), heap: heap(photos) } });
    }
    if (extra) lines.push(extra);
    if (end) say(FILM_MS * 43, { done: true, failed: 0 });
    lines.push(`FILMCAM_SERVER ${JSON.stringify({ running, exit: running ? 0 : 1, oom: false })}`);
    return lines.join("\n");
}
function report(/** @type {Parameters<typeof log>[0]} */ how) {
    const dir = mkdtempSync(join(tmpdir(), "filmcam-endurance-"));
    try {
        writeFileSync(join(dir, "log"), log(how));
        const r = spawnSync(process.execPath, [REPORT, join(dir, "log")], { encoding: "utf8" });
        return { code: r.status, out: r.stdout + r.stderr };
    } finally { rmSync(dir, { recursive: true }); }
}

test("endurance report: a run in which nothing climbs passes, and its slopes are the ones put in", () => {
    const flat = report(), some = report({ mb: 5 });
    assert.equal(flat.code, 0, flat.out);
    assert.match(flat.out, /nothing climbs/);
    assert.equal(some.code, 0, some.out);
    const step = report({ step: 24 });
    assert.equal(step.code, 0, "one step of the server's own is no growth: " + step.out);
    assert.match(some.out, /the last 250 photos: process 5\.0 \(anonymous 5\.0\), container 5\.0/);
});
test("endurance report: each fault fails and is named", () => {
    const faults = /** @type {[Parameters<typeof log>[0], RegExp][]} */ ([
        [{ mb: 20 }, /the server's memory climbs 20\.0 MB/], [{ strings: 100 }, /keeps 100\.00 strings more/], [{ slow: 450 }, /shotMs: the same film takes 1\.50 times/],
        [{ ticks: 105 }, /devTicks: the same film takes 3\.00 times/], [{ tps: 6 }, /runs at 6\.0 TPS/], [{ queue: 40 }, /40 jobs wait/], [{ mb: 12, step: 24 }, /the server's memory climbs/],
        [{ logged: 0 }, /the memory lines end at photo 0 of 504/], [{ logged: 25 }, /the memory lines end at photo 296 of 504/],
        [{ running: false, end: false }, /has no end; the server stopped/], [{ extra: "[2026-01-01 00:20:00:000 ERROR] [Scripting] TypeError: x" }, /1 error or watchdog lines/],
        [{ extra: "[2026-01-01 00:20:00:000 WARN] [Watchdog] 120 ms script spike detected" }, /1 error or watchdog lines/],
    ]);
    for (const [how, says] of faults) {
        const r = report(how);
        assert.equal(r.code, 1, JSON.stringify(how));
        assert.match(r.out, says);
    }
});
