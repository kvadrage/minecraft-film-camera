// The report of `run.sh --endurance`: node endurance_report.mjs <log>. Joins the test's lines (scripts/e2e_endurance.js: "photos" every
// 25 photos, "film" after every film) with the memory lines run.sh wrote beside them (FILMCAM_MEM) by their times, prints the table, the
// slopes in MB per 100 photos and the same film 28 films later, and exits 1 when the server stopped, the run has no end, the server
// logged an error or a watchdog line, or something climbs past LIMITS.
import { readFileSync } from "node:fs";

/**
 * What may grow. process: MB per 100 photos of the server's anonymous memory (its file pages come and go), the smaller slope of the two
 * halves of the last 250 photos: BDS takes steps of 12 to 24 MB by itself, without a photo too, and one step can't lift both halves (healthy
 * runs and an idle server on 2026-12-25: 6.3 at most, 10 MB per 100 photos added to the worst of them: 10.0);
 * heap (MB), strings, objects: per 100 photos between the "clean" lines (after ROUND films and at the end), so without the palette's
 * table and after the others have filled; times: the same film later on, in ms and in ticks; tps: the middle 25-photo line at least;
 * queue: jobs waiting at any such line at most.
 */
const LIMITS = { process: 8, heap: 0.5, strings: 50, objects: 500, times: 1.2, tps: 18, queue: 6 };
/** Scene and process of a film come again after this many (7 scenes, 4 processes). */
const ROUND = 28;

const text = readFileSync(process.argv[2], "utf8").split("\n");
const mem = [], photos = [], films = [], cleans = [], bad = [];
let server = null, end = null;
for (const l of text) {
    const at = /^\[(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d):(\d{3}) (\w+)\]/.exec(l), t = at ? Date.parse(`${at[1]}T${at[2]}.${at[3]}Z`) : 0;
    const json = (/** @type {string} */ tag) => { try { return JSON.parse(l.slice(l.indexOf(tag) + tag.length)); } catch { return null; } };
    if (l.startsWith("FILMCAM_MEM ")) { const o = json("FILMCAM_MEM "); if (o) mem.push({ ...o, t: Date.parse(o.t) }); }
    else if (l.startsWith("FILMCAM_SERVER ")) server = json("FILMCAM_SERVER ");
    else if (l.includes("FILMCAM_E2E {")) {
        const o = json("FILMCAM_E2E ");
        if (o?.done) end = o;
        if (o?.info === "photos" || o?.info === "start") photos.push({ t, photos: 0, ...(o.info === "photos" ? o.detail : { heap: o.detail.heap }) });
        if (o?.info === "film") films.push({ t, ...o.detail });
        if (o?.info === "clean") cleans.push(o.detail);
    } else if (at?.[4] === "ERROR" || /watchdog|\]\[error\]|-error\]/i.test(l)) bad.push(l.slice(0, 300));
}

/** Least squares over [x, y] pairs: y per 100 x. */
function slope(p) {
    if (p.length < 3) return null;
    const mx = p.reduce((s, q) => s + q[0], 0) / p.length, my = p.reduce((s, q) => s + q[1], 0) / p.length;
    const xx = p.reduce((s, q) => s + (q[0] - mx) ** 2, 0);
    return xx ? 100 * p.reduce((s, q) => s + (q[0] - mx) * (q[1] - my), 0) / xx : null;
}
const median = (/** @type {number[]} */ v) => (v.length ? v.slice().sort((a, b) => a - b)[v.length >> 1] : null);
const f1 = (/** @type {number | null | undefined} */ x) => (x === null || x === undefined ? "–" : x.toFixed(1));
const f2 = (/** @type {number | null | undefined} */ x) => (x === null || x === undefined ? "–" : x.toFixed(2));
/** How many photos had been taken at a time, between two lines in proportion. */
const marks = [...photos, ...films].sort((a, b) => a.t - b.t);
function photosAt(t) {
    const k = marks.findIndex((m) => m.t >= t);
    if (k <= 0) return null;
    const a = marks[k - 1], b = marks[k];
    return a.photos + (b.photos - a.photos) * (t - a.t) / Math.max(1, b.t - a.t);
}
const seen = mem.map((m) => ({ ...m, n: photosAt(m.t) })).filter((m) => m.n !== null);

console.log("photos  time      process MB (of it anonymous, swapped)  container MB  script MB: at the line  shot ms  ticks  development ms  ticks  longest tick  TPS  queue lane (most)  store B  errors");
for (const [i, p] of photos.entries()) {
    if (!i) continue;
    const m = seen.filter((x) => x.t > photos[i - 1].t && x.t <= p.t), mb = (/** @type {string} */ k) => (m.length ? f1(/** @type {number} */ (median(m.map((x) => x[k]))) / 1024) : "–");
    const two = (/** @type {(number | null)[]} */ v) => `${v[0] ?? "–"} (${v[1] ?? "–"})`;
    console.log([`${p.photos}/${p.developed}`.padEnd(8), new Date(p.t).toISOString().slice(11, 19), `${mb("rssKB")} (${mb("anonKB")}, ${mb("swapKB")})`.padStart(24), mb("containerKB").padStart(8),
        f2(p.heap.usedKB / 1024).padStart(7), two(p.shotMs).padStart(12), two(p.shotTicks).padStart(9), two(p.devMs).padStart(12), two(p.devTicks).padStart(9), String(p.longestTick).padStart(5), f1(p.tps).padStart(5),
        `${p.queue} ${p.lane} (${p.queueMost} ${p.laneMost})`, String(p.storeBytes).padStart(7), p.errors].join("  "));
}
const total = photos.at(-1)?.photos ?? 0, parts = [["photos 100 to 250", 100, 250], ["the last 250 photos", Math.max(100, total - 250), total]];
console.log("\nMB per 100 photos (least squares)");
for (const [name, from, to] of parts) {
    const over = seen.filter((m) => m.n >= from && m.n <= to), end100 = films.filter((f) => f.photos >= from && f.photos <= to);
    const s = {
        process: slope(over.map((m) => [m.n, (m.rssKB + m.swapKB) / 1024])), anonymous: slope(over.map((m) => [m.n, (m.anonKB + m.swapKB) / 1024])),
        container: slope(over.map((m) => [m.n, m.containerKB / 1024])), heap: slope(end100.map((f) => [f.photos, f.heap.usedKB / 1024])),
    };
    console.log(`  ${name}: process ${f1(s.process)} (anonymous ${f1(s.anonymous)}), container ${f1(s.container)}, script after each film ${f2(s.heap)}   [${over.length} samples, ${end100.length} films]`);
}
const half = (/** @type {number} */ from, /** @type {number} */ to) => slope(seen.filter((m) => m.n >= from && m.n <= to).map((m) => [m.n, (m.anonKB + m.swapKB) / 1024]));
const from = Math.max(100, total - 250), mid = (from + total) / 2, halves = [half(from, mid), half(mid, total)];
const climbs = halves[0] === null || halves[1] === null ? null : Math.min(halves[0], halves[1]);
console.log(`  its two halves, anonymous: ${f1(halves[0])} and ${f1(halves[1])}`);
const KEYS = ["usedKB", "heldKB", "objects", "strings", "arrays", "functions"];
for (const c of cleans) console.log(`  the script at ${c.photos} photos, before and after its table of colours is emptied: ${KEYS.map((k) => `${k} ${c.before[k]} → ${c.heap[k]}`).join(", ")}`);
const [c0, c1] = [cleans[0], cleans.at(-1)], span = c1 ? (c1.photos - c0.photos) / 100 : 0;
const grows = (/** @type {string} */ k) => (span ? (c1.heap[k] - c0.heap[k]) / span : null);
const kept = { heap: span ? /** @type {number} */ (grows("usedKB")) / 1024 : null, strings: grows("strings"), objects: grows("objects") };
console.log(`  without that table, per 100 photos: ${f2(kept.heap)} MB, ${f1(kept.strings)} strings, ${f1(kept.objects)} objects`);
const pairs = films.map((f, i) => [f, films[i + ROUND]]).filter(([, b]) => b);
const ratio = (/** @type {string} */ k) => median(pairs.filter(([a, b]) => a[k][0] && b[k][0]).map(([a, b]) => b[k][0] / a[k][0]));
const times = { shotMs: ratio("shotMs"), shotTicks: ratio("shotTicks"), devMs: ratio("devMs"), devTicks: ratio("devTicks") };
console.log(`\nThe same scene and process ${12 * ROUND} photos later, median ratio of ${pairs.length} pairs of films: ${Object.entries(times).map(([k, v]) => `${k} ${f2(v)}`).join(", ")}`);

const wrong = [];
if (!end) wrong.push("the run has no end");
if (!server?.running || server.oom) wrong.push(`the server stopped: ${JSON.stringify(server)}`);
if (bad.length) wrong.push(`${bad.length} error or watchdog lines, the first: ${bad.slice(0, 5).join("\n    ")}`);
const till = seen.at(-1)?.n ?? 0; // the logger ends for good when one `docker exec` fails: no slope is no proof
if (till < total - 50 || !seen.length) wrong.push(`the memory lines end at photo ${Math.round(till)} of ${total}`);
if ((climbs ?? 0) > LIMITS.process) wrong.push(`the server's memory climbs ${f1(climbs)} MB per 100 photos (limit ${LIMITS.process})`);
for (const k of /** @type {const} */ (["heap", "strings", "objects"])) if ((kept[k] ?? 0) > LIMITS[k]) wrong.push(`the script keeps ${f2(kept[k])} ${k === "heap" ? "MB" : k} more per 100 photos (limit ${LIMITS[k]})`);
const lines = photos.slice(1), tps = median(lines.map((p) => p.tps)), queue = Math.max(0, ...lines.map((p) => p.queue));
if (tps !== null && tps < LIMITS.tps) wrong.push(`the server runs at ${f1(tps)} TPS (at least ${LIMITS.tps})`);
if (queue > LIMITS.queue) wrong.push(`${queue} jobs wait in the queue (at most ${LIMITS.queue})`);
for (const k of ["shotMs", "shotTicks", "devMs", "devTicks"]) if ((times[/** @type {"shotMs"} */ (k)] ?? 0) > LIMITS.times) wrong.push(`${k}: the same film takes ${f2(times[/** @type {"shotMs"} */ (k)])} times as long`);
console.log(wrong.length ? `ENDURANCE FAILED: ${wrong.join("; ")}`
    : `ENDURANCE: no error, the server ran to the end; ${span ? "nothing climbs" : "too few photos to judge the script's memory"}`);
process.exit(wrong.length ? 1 : 0);
