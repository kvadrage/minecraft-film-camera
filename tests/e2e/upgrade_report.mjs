// Reads what run-upgrade.sh left (<out>/<step>.log, <step>-bot.log) and judges it: node upgrade_report.mjs <out>
//   * every check of the walk and of the real client; every script or content-log error of the loads and the steps;
//   * between two steps nothing was rewritten: the dump at a step's end = the dump at the next one's start;
//   * each picture made of an old frame (P2) = the released version's own development and text of that frame's record, and
//     the pages shown (negatives, snapshots, hung frames) = its own glyphs — computed with the old sources' core modules;
//   * each picture of this version (P3) = its own development of the dumped record, before and after the way back.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const OUT = resolve(process.argv[2]);
const BEFORE = { forward: "make", back: "forward", again: "back", lost: "back" };
const STEPS = ["make", "forward", "back", "again", "lost"].filter((s) => existsSync(join(OUT, `${s}.log`)));
const old = (m) => import(pathToFileURL(join(OUT, "old/src/behavior_pack/scripts/core", m)));
const { decodeStoreFrame, decodeSnapshot, decodePhotoFrameRecord, encodeSnapshotP2 } = await old("codec.js");
const { develop, PROCESSES } = await old("develop.js");
const { tcText } = await old("glyphs.js");
const { collapsePictureText } = await import("./scripts/e2e_picture.js");
const now = (m) => import(`../../src/behavior_pack/scripts/core/${m}`);
const { decodeStoreFrame: decodeNow, P3_ROOM, utf8Bytes } = await now("codec.js");
const { developSteps } = await now("photo/draw.js");
const { packSteps, openPictureSteps } = await now("photo/picture_text.js");
const { tcText: textNow } = await now("glyphs.js");
const runSteps = (g) => { for (;;) { const r = g.next(); if (r.done) return r.value; } };

let failed = 0, passed = 0;
const say = (ok, name, detail) => { if (ok) passed++; else failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined || ok ? "" : `: ${JSON.stringify(detail).slice(0, 1500)}`}`); };
const note = (name, detail) => console.log(`     ${name}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);

// ── the logs ───────────────────────────────────────────────────────────────────
const pages = [], dumps = {};
for (const step of STEPS) {
    const lines = readFileSync(join(OUT, `${step}.log`), "utf8").split("\n"), parts = {};
    const bot = existsSync(join(OUT, `${step}-bot.log`)) ? readFileSync(join(OUT, `${step}-bot.log`), "utf8").split("\n") : [];
    let own = 0, botChecks = 0, done = false;
    for (const l of [...lines, ...bot]) {
        const d = /FILMCAM_DUMP (\S+) (\d+)\/(\d+) \|(.*)\|\s*$/.exec(l);
        if (d) { (parts[d[1]] ??= { n: Number(d[3]), t: [] }).t[Number(d[2]) - 1] = d[4]; continue; }
        const at = l.indexOf("FILMCAM_E2E {");
        if (at < 0) continue;
        let r;
        try { r = JSON.parse(l.slice(at + 12)); } catch { say(false, `${step}: a result line that does not parse`, l.slice(0, 200)); continue; }
        if (r.page !== undefined) pages.push({ step, ...r });
        else if (r.check !== undefined) { say(r.pass, `${step}: ${r.check}`, r.detail ?? null); if (bot.includes(l)) botChecks++; else own++; }
        else if (r.info !== undefined && !r.form) note(`${step}: ${r.info}`, r.detail);
        if (r.done) done = true;
    }
    for (const [name, p] of Object.entries(parts)) {
        const whole = p.t.filter((x) => x !== undefined).length === p.n;
        if (!whole) say(false, `${step}: the dump ${name} is whole`, { of: p.n, got: p.t.filter((x) => x !== undefined).length });
        else dumps[name] = JSON.parse(p.t.join(""));
    }
    say(done && own > 0, `${step}: the walk came to its end (${own} checks${botChecks ? `, ${botChecks} of the real client` : ""})`);
    // BDS writes "[<date> <time> ERROR] [Blocks] …"; its own banner about the NetherNet transport is not ours
    const errors = lines.filter((l) => /\bERROR\]|\]\[error\]|-error|Error/.test(l) && !/FILMCAM_(E2E|DUMP|BOT|WALK)/.test(l) && !/ERROR\]\s*(=|$)|NetherNet|transport=nethernet|bedrock_server_how_to/.test(l));
    say(errors.length === 0, `${step}: no script or content-log error in the whole log`, errors.slice(0, 5));
}

// ── what stayed ────────────────────────────────────────────────────────────────
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function differences(a, b) {
    const out = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[k], b[k])) out.push(`${k} ${a[k] === undefined ? "new" : b[k] === undefined ? "gone" : "changed"}`);
    return out;
}
/** Block 5 was placed again under the older version, on a record that one cannot read: its picture comes back. */
const REPAIRED = { again: ["frames 5 changed"], lost: ["frames 5 changed"] };
for (const step of STEPS.filter((s) => BEFORE[s])) {
    const from = BEFORE[step], a = dumps[`${from}.end`], b = dumps[`${step}.start`];
    if (!a || !b) { say(false, `${from} → ${step}: both dumps are there`); continue; }
    const all = ["world", "chests", "frames", "ground"].flatMap((k) => (k === "chests" ? Object.keys(a.chests).flatMap((c) => differences(a.chests[c], b.chests[c]).map((d) => `${c} ${d}`)) : differences(a[k], b[k]).map((d) => `${k} ${d}`)));
    const diff = all.filter((d) => !(REPAIRED[step] ?? []).includes(d));
    if (all.length > diff.length) note(`${a.version} → ${b.version}: rightly changed`, all.filter((d) => !diff.includes(d)));
    const n = Object.keys(a.world).length, items = Object.values(a.chests).reduce((s, c) => s + Object.keys(c).length, 0);
    say(diff.length === 0, `${a.version} → ${b.version}: ${n} world properties, ${items} items in chests and ${Object.keys(a.frames).length} Photo Frames are byte for byte the same after the load`, diff);
    const p = dumps[`${from}.bot`]?.players.BetaKid, q = dumps[`${step}.join.bot`]?.players.BetaKid;
    if (p && q) say(same(p, q), `${a.version} → ${b.version}: the real client's ${Object.keys(p.items).length} items and ${Object.keys(p.props).length} properties are the same when it joins`, [...differences(p.items, q.items), ...differences(p.props, q.props)]);
}

// ── every record that ever was, under its key ────────────────────────────────────
const records = new Map();
for (const d of Object.values(dumps)) {
    for (const [k, v] of Object.entries(d.world ?? {})) {
        const m = /^filmcam:fr\|([^|]+)\|(\d+)$/.exec(k);
        if (!m) continue;
        const text = [v, ...[1, 2, 3].map((n) => d.world[`${k}|${n}`]).filter((x) => x !== undefined)];
        records.set(`${m[1]}|${m[2]}`, text.length === 1 ? text[0] : text);
    }
}
/** The picture's line of a page, without the text round it. */
const digest = (body) => (typeof body === "string" ? /\[picture tc \d+x\d+ #[0-9a-f]{8}\]/.exec(body)?.[0] : undefined);
const drawn = new Map(), shown = new Set(), shownNew = new Set();
for (const [k, raw] of records) {
    const rec = decodeStoreFrame(raw);
    if (rec.ok !== true) {
        const film = decodeNow(raw), d = film.ok && film.film !== undefined ? runSteps(developSteps(film.film, film.header, "negative")) : null;
        if (d) shownNew.add(digest(collapsePictureText(textNow(d.codes, d.w, d.h))));
        continue;
    }
    const by = {};
    for (const p of PROCESSES) by[p] = develop(rec.words, rec.header, p);
    drawn.set(k, { header: rec.header, by });
    shown.add(digest(collapsePictureText(tcText(by.negative, rec.header.w, rec.header.h))));
}
note("frames the released version reads, of all that were stored", `${drawn.size} of ${records.size}`);

// ── the snapshots ──────────────────────────────────────────────────────────────
const count = { P2: 0, P3: 0 }, seen = new Set(), wrong = [], wrongNew = [], byStep = {};
const firstOf = {};
function snapshot(where, version, snapJson, pic) {
    const id = `${snapJson}|${pic}`;
    if (seen.has(id)) return;
    seen.add(id);
    const kind = String(pic).slice(0, 2), snap = JSON.parse(snapJson);
    count[kind] = (count[kind] ?? 0) + 1;
    (byStep[where] ??= {})[`${kind} ${snap.p}`] = ((byStep[where] ??= {})[`${kind} ${snap.p}`] ?? 0) + 1;
    if (kind === "P3") {
        const raw = records.get(`${snap.roll}|${snap.fr}`), rec = raw === undefined ? null : decodeNow(raw);
        const d = rec?.ok && rec.film !== undefined ? runSteps(developSteps(rec.film, rec.header, snap.p)) : null;
        const text = d && runSteps(packSteps(d.codes, d.w, d.h, P3_ROOM - utf8Bytes(snapJson))).pic;
        const o = runSteps(openPictureSteps(pic));
        if (o) shownNew.add(digest(collapsePictureText(textNow(o.codes, o.w, o.h))));
        if (text !== pic) wrongNew.push({ where, roll: snap.roll, fr: snap.fr, p: snap.p, record: raw !== undefined });
    }
    if (kind !== "P2") return;
    const d = decodeSnapshot(snapJson, pic), src = drawn.get(`${snap.roll}|${snap.fr}`);
    const codes = src?.by[snap.p];
    const exact = d.ok === true && !!codes && d.codes.length === codes.length && d.codes.every((c, i) => c === codes[i]);
    const text = !!codes && encodeSnapshotP2(snap, codes).pic === pic;
    if (!exact || !text) wrong.push({ where, version, roll: snap.roll, fr: snap.fr, p: snap.p, record: !!src, exact, text });
    if (d.ok === true) shown.add(digest(collapsePictureText(tcText(d.codes, d.snap.h.w, d.snap.h.h))));
}
for (const [name, d] of Object.entries(dumps)) {
    const all = [...Object.values(d.chests ?? {}).flatMap((c) => Object.values(c)), ...Object.values(d.players ?? {}).flatMap((p) => Object.values(p.items)), ...(d.ground ?? [])];
    for (const it of all) if (it.props?.["filmcam:snap"]) snapshot(name, d.version, it.props["filmcam:snap"], it.props["filmcam:pic"]);
    for (const [k, v] of Object.entries(d.world ?? {})) {
        if (!k.startsWith("filmcam:pf|")) continue;
        const r = JSON.parse(v);
        snapshot(name, d.version, JSON.stringify(r.snap), r.pic);
        firstOf[k] ??= decodePhotoFrameRecord(v).ok === true;
    }
}
say(wrong.length === 0 && count.P2 > 0, `${count.P2} snapshots of old frames, whichever version developed them: every pixel and the text itself are the released version's own`, wrong);
say(wrongNew.length === 0, `${count.P3} snapshots of new films are this version's own development of their records, those that went through the way back too`, wrongNew);
note("where each was first seen", byStep);

// ── the pages ──────────────────────────────────────────────────────────────────
const seenPages = pages.map((p) => ({ name: `${p.step} ${p.page} ${p.i}`, body: digest(p.body) })).filter((p) => p.body);
const strange = seenPages.filter((p) => !shown.has(p.body) && !shownNew.has(p.body));
const ofOld = seenPages.filter((p) => shown.has(p.body)).length;
say(strange.length === 0 && ofOld > 0, `${ofOld} pages of old frames and snapshots show the released version's own picture, ${seenPages.length - ofOld - strange.length} pages of new ones this version's`, strange);

writeFileSync(join(OUT, "dumps.json"), JSON.stringify(dumps));
console.log(`== ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
