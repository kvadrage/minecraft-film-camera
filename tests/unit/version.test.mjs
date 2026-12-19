// The add-on's version in every place that carries it — run: npm test. tools/build-mcaddon.sh refuses a build when they
// disagree: the manifests' headers and modules, the BP → RP dependency, main.js VERSION, package.json and its lock, and
// (0.2.1 polish) both packs' descriptions. After importing a newer version a world's pack list shows the world's old pack
// and the new one as two identical «Film Camera» entries — name, icon, no version anywhere (the 0.2.0 gate's beta-flow
// rehearsal on retail Android 26.70). The description in their drop-downs is EXPECTED to tell them apart — not seen yet:
// 0.1.2 and 0.2.0 had the same description, and the pack screen's «Технические данные» showed one stale record for both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, existsSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The files that carry the version, from the repository root. */
const FILES = Object.freeze({
    bp: "src/behavior_pack/manifest.json",
    rp: "src/resource_pack/manifest.json",
    main: "src/behavior_pack/scripts/main.js",
    pkg: "package.json",
    lock: "package-lock.json",
});
/** @param {string} root @param {string} rel */
const readJson = (root, rel) => JSON.parse(readFileSync(join(root, rel), "utf8"));
/** The descriptions, with the version in them (tools/build-mcaddon.sh checks that they name it). @param {string} v */
const DESCRIPTIONS = (v) => ({ bp: `Film Camera ${v} — Minecraft Bedrock add-on`, rp: `Film Camera Resources ${v} — texts and textures for Film Camera` });
/**
 * Does `text` name version `v` as a whole — not inside 10.2.0, 0.2.01 or 0.2.0.1 (tools/build-mcaddon.sh's own rule)?
 * @param {string} text @param {string} v
 */
const namesVersion = (text, v) => new RegExp(`(?<![\\d.])${v.replace(/\./g, "\\.")}(?!\\.?\\d)`).test(text);

/** Every place's version as a string, by place. @param {string} root @returns {Record<string, string | undefined>} */
function versions(root) {
    const bp = readJson(root, FILES.bp), rp = readJson(root, FILES.rp), pkg = readJson(root, FILES.pkg), lock = readJson(root, FILES.lock);
    const s = (/** @type {any} */ a) => (Array.isArray(a) ? a.join(".") : a === undefined ? undefined : String(a));
    return {
        "BP header": s(bp.header.version),
        ...Object.fromEntries(bp.modules.map((/** @type {any} */ m) => [`BP module ${m.type}`, s(m.version)])),
        "BP → RP dependency": s(bp.dependencies.find((/** @type {any} */ d) => d.uuid === rp.header.uuid)?.version),
        "RP header": s(rp.header.version),
        ...Object.fromEntries(rp.modules.map((/** @type {any} */ m) => [`RP module ${m.type}`, s(m.version)])),
        "main.js VERSION": /export const VERSION = "([^"]+)";/.exec(readFileSync(join(root, FILES.main), "utf8"))?.[1],
        "package.json": pkg.version,
        "package-lock.json": lock.version,
        'package-lock.json packages[""]': lock.packages?.[""]?.version,
    };
}

test("the version is the same in every place that carries it, and both packs' descriptions name it ('Film Camera <x.y.z> — …')", () => {
    const all = versions(ROOT);
    const v = /** @type {string} */ (all["BP header"]);
    assert.match(v, /^\d+\.\d+\.\d+$/);
    assert.equal(Object.keys(all).length, 10, `the headers, the three modules, the dependency, main.js, package.json, the lock's two: ${JSON.stringify(all)}`);
    for (const [where, got] of Object.entries(all)) assert.equal(got, v, `${where} says ${got}, the BP header ${v}`);
    const bp = readJson(ROOT, FILES.bp), rp = readJson(ROOT, FILES.rp);
    assert.deepEqual({ bp: bp.header.description, rp: rp.header.description }, DESCRIPTIONS(v));
    for (const d of [bp.header.description, rp.header.description]) assert.ok(namesVersion(d, v), d);
    // the names stay the packs' names: the description carries the version, never the name (the world list shows both)
    assert.deepEqual([bp.header.name, rp.header.name], ["Film Camera", "Film Camera Resources"]);
    // a version is named as a whole
    assert.ok(namesVersion("Film Camera 0.2.0 — x", "0.2.0") && namesVersion("v0.2.0.", "0.2.0") && namesVersion("0.2.0", "0.2.0"));
    for (const not of ["Film Camera — x", "Film Camera 10.2.0", "0.2.01", "0.2.0.1", "0.2", "1.0.2.0"]) assert.ok(!namesVersion(not, "0.2.0"), not);
});

/** A copy of what the build's version guard reads (the build script, the manifests, main.js, package.json, the lock) in a temp dir. */
function sandbox() {
    const dir = mkdtempSync(join(tmpdir(), "filmcam-version-"));
    for (const rel of ["tools/build-mcaddon.sh", ...Object.values(FILES)]) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        copyFileSync(join(ROOT, rel), join(dir, rel));
    }
    return dir;
}
/**
 * The copied build script with --force: no git, no tags, no pack icons there — the version guard still runs first.
 * @param {string} dir
 */
function build(dir) {
    const r = spawnSync("bash", [join(dir, "tools/build-mcaddon.sh"), "--force"], { cwd: dir, encoding: "utf8", timeout: 60000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
/** @param {string} dir @param {string} rel @param {(o: any) => void} edit */
function editJson(dir, rel, edit) {
    const o = readJson(dir, rel);
    edit(o);
    writeFileSync(join(dir, rel), `${JSON.stringify(o, null, 4)}\n`);
}

test("tools/build-mcaddon.sh refuses a build whose BP or RP description does not name the header version, beside the other version checks (also with --force)", () => {
    const v = readJson(ROOT, FILES.bp).header.version.join(".");
    const dir = sandbox();
    try {
        const ok = build(dir);
        assert.equal(ok.status, 0, ok.out);
        assert.ok(ok.out.includes(`dist/FilmCamera-v${v}.mcaddon`) && existsSync(join(dir, `dist/FilmCamera-v${v}.mcaddon`)), ok.out);
        /** [the file, its description, what the refusal names] */
        const CASES = [
            [FILES.bp, "Film Camera — Minecraft Bedrock add-on", "BP description"], // 0.2.0's own text
            [FILES.rp, "Texts and textures for Film Camera. Comes with the Film Camera behavior pack.", "RP description"], // 0.2.0's own text
            [FILES.bp, `Film Camera 1${v} — Minecraft Bedrock add-on`, "BP description"], // 10.2.0 is not 0.2.0
            [FILES.rp, `Film Camera Resources ${v}1 — texts and textures for Film Camera`, "RP description"], // nor is 0.2.01
            [FILES.rp, undefined, "RP description"], // no description at all
        ];
        for (const [rel, desc, what] of CASES) {
            const before = readFileSync(join(dir, rel));
            editJson(dir, rel, (o) => { o.header.description = desc; });
            rmSync(join(dir, "dist"), { recursive: true, force: true });
            const r = build(dir);
            assert.notEqual(r.status, 0, `${what} ${JSON.stringify(desc)}: the build must be refused`);
            assert.ok(r.out.includes(`${what} does not name ${v}`) && r.out.includes("version mismatch"), r.out);
            assert.ok(!existsSync(join(dir, "dist")), "refused before anything is built");
            writeFileSync(join(dir, rel), before);
        }
        // the lock's own version fields are checked too, each by itself (tools/bump-version.mjs sets them with the rest)
        const lockBefore = readFileSync(join(dir, FILES.lock));
        for (const [edit, named] of /** @type {[(o: any) => void, string][]} */ ([
            [(o) => { o.packages[""].version = "9.9.9"; }, 'package-lock.json packages[""]: 9.9.9'],
            [(o) => { o.version = "9.9.9"; }, "package-lock.json: 9.9.9"], // its top-level "version"
        ])) {
            editJson(dir, FILES.lock, edit);
            const lock = build(dir);
            assert.ok(lock.status !== 0 && lock.out.includes(named), `${named}: ${lock.out}`);
            assert.equal(lock.out.split("\n").filter((l) => l.includes("package-lock.json")).length, 1, `only the edited field: ${lock.out}`);
            writeFileSync(join(dir, FILES.lock), lockBefore);
        }
        assert.equal(build(dir).status, 0, "every file back as it was: the build passes again");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ── tools/bump-version.mjs <x.y.z> [--root <dir>]: the version everywhere at once (CLAUDE.md, Release step 1) ─────────
const BUMP = join(ROOT, "tools/bump-version.mjs");
/** @param {string[]} args */
function bump(...args) {
    const r = spawnSync(process.execPath, [BUMP, ...args], { encoding: "utf8", timeout: 60000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
/** Every file of a tree that the tool may write, as bytes. @param {string} root */
const snapshot = (root) => Object.fromEntries(Object.values(FILES).map((rel) => [rel, readFileSync(join(root, rel), "utf8")]));

test("tools/bump-version.mjs sets the version in every place at once — headers, modules, the BP → RP dependency, both descriptions, main.js VERSION, package.json and its lock — and nothing else (on a temp copy; the repository is never bumped by a test)", () => {
    const repoBefore = snapshot(ROOT);
    const from = readJson(ROOT, FILES.bp).header.version.join(".");
    const dir = sandbox();
    try {
        const before = snapshot(dir);
        const r = bump("9.8.7", "--root", dir);
        assert.equal(r.status, 0, r.out);
        assert.ok(r.out.includes(`Film Camera ${from} → 9.8.7`), r.out);
        // every place says it
        for (const [where, got] of Object.entries(versions(dir))) assert.equal(got, "9.8.7", where);
        const bp = readJson(dir, FILES.bp), rp = readJson(dir, FILES.rp);
        assert.deepEqual({ bp: bp.header.description, rp: rp.header.description }, DESCRIPTIONS("9.8.7"));
        // and nothing else changed: each file is the old one with only its version spots rewritten, in the same layout
        const old = (/** @type {string} */ rel) => JSON.parse(before[rel]);
        const v987 = [9, 8, 7];
        const wantBp = old(FILES.bp), wantRp = old(FILES.rp), wantPkg = old(FILES.pkg), wantLock = old(FILES.lock);
        for (const man of [wantBp, wantRp]) {
            man.header.version = v987;
            for (const m of man.modules) m.version = v987;
        }
        wantBp.dependencies.find((/** @type {any} */ d) => d.uuid === wantRp.header.uuid).version = v987;
        wantBp.header.description = DESCRIPTIONS("9.8.7").bp;
        wantRp.header.description = DESCRIPTIONS("9.8.7").rp;
        wantPkg.version = "9.8.7";
        wantLock.version = "9.8.7";
        wantLock.packages[""].version = "9.8.7";
        assert.deepEqual([bp, rp, readJson(dir, FILES.pkg), readJson(dir, FILES.lock)], [wantBp, wantRp, wantPkg, wantLock]);
        // the layout: the manifests' lines differ only where a version is; main.js only in its VERSION line
        const after = snapshot(dir);
        for (const rel of [FILES.bp, FILES.rp, FILES.pkg, FILES.lock, FILES.main]) {
            const a = before[rel].split("\n"), b = after[rel].split("\n");
            assert.equal(b.length, a.length, `${rel}: the same lines`);
            const differ = a.map((line, i) => [line, b[i]]).filter(([x, y]) => x !== y);
            assert.ok(differ.length > 0, `${rel} changed`);
            for (const [x, y] of differ) assert.ok(/version|VERSION|description|^\s*\d+,?$/.test(x) && x.replace(/\d+(\.\d+\.\d+)?/g, "#") === y.replace(/\d+(\.\d+\.\d+)?/g, "#"), `${rel}: "${x}" → "${y}"`);
        }
        assert.ok(after[FILES.bp].includes("Film Camera 9.8.7 \\u2014 Minecraft Bedrock add-on"), "non-ASCII stays escaped, as before");
        // the build's guard agrees with what the tool wrote
        const b = build(dir);
        assert.ok(b.status === 0 && b.out.includes("dist/FilmCamera-v9.8.7.mcaddon"), b.out);
        // the same version again: nothing to write
        const again = bump("9.8.7", "--root", dir);
        assert.ok(again.status === 0 && again.out.includes("every place says it already"), again.out);
        assert.deepEqual(snapshot(dir), after);
        // a place left behind by hand is set again by the same version, the rest untouched
        writeFileSync(join(dir, FILES.main), after[FILES.main].replace('VERSION = "9.8.7"', `VERSION = "${from}"`));
        const fix = bump("9.8.7", "--root", dir);
        assert.ok(fix.status === 0 && fix.out.includes(`${FILES.main}: VERSION`) && !fix.out.includes(FILES.bp), fix.out);
        assert.deepEqual(snapshot(dir), after);
        // a bump by hand that set every number but left both descriptions at the old version (the build refuses that
        // tree): the descriptions are set, whatever version they still name — and only they
        writeFileSync(join(dir, FILES.bp), after[FILES.bp].replace("Film Camera 9.8.7 \\u2014", `Film Camera ${from} \\u2014`));
        writeFileSync(join(dir, FILES.rp), after[FILES.rp].replace("Film Camera Resources 9.8.7 \\u2014", `Film Camera Resources ${from} \\u2014`));
        assert.notDeepEqual(snapshot(dir), after, "both descriptions left behind");
        const refusedBuild = build(dir);
        assert.ok(refusedBuild.status !== 0 && refusedBuild.out.includes("BP description does not name 9.8.7"), refusedBuild.out);
        const descs = bump("9.8.7", "--root", dir);
        assert.ok(descs.status === 0 && descs.out.includes(`${FILES.bp}: description`) && descs.out.includes(`${FILES.rp}: description`), descs.out);
        assert.ok(!descs.out.includes(FILES.main) && !descs.out.includes(FILES.pkg), descs.out);
        assert.deepEqual(snapshot(dir), after);
        // an EMPTY version string left in main.js and package.json is a place left behind like any: set — and the
        // descriptions keep their text (an empty value once put the version between every character of them)
        writeFileSync(join(dir, FILES.main), after[FILES.main].replace('VERSION = "9.8.7"', 'VERSION = ""'));
        writeFileSync(join(dir, FILES.pkg), after[FILES.pkg].replace('"version": "9.8.7"', '"version": ""'));
        const empty = bump("9.8.7", "--root", dir);
        assert.ok(empty.status === 0 && empty.out.includes(`${FILES.main}: VERSION`) && empty.out.includes(`${FILES.pkg}: version`), empty.out);
        assert.ok(!empty.out.includes(FILES.bp) && !empty.out.includes(FILES.rp), empty.out);
        assert.deepEqual(snapshot(dir), after);
        assert.equal(build(dir).status, 0, "the guard agrees again");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    assert.deepEqual(snapshot(ROOT), repoBefore, "the repository's own files are untouched");
});

test("tools/bump-version.mjs refuses a malformed version, a lower one and a tree it cannot read as expected — and then writes nothing", () => {
    const dir = sandbox();
    try {
        assert.equal(bump("9.8.7", "--root", dir).status, 0);
        const before = snapshot(dir);
        const refused = (/** @type {string[]} */ args, /** @type {RegExp} */ why, code = 1) => {
            const r = bump(...args);
            assert.equal(r.status, code, `${JSON.stringify(args)}: ${r.out}`);
            assert.match(r.out, why, JSON.stringify(args));
            assert.deepEqual(snapshot(dir), before, `${JSON.stringify(args)}: nothing written`);
        };
        for (const bad of ["9.8", "9.8.7.1", "v9.8.8", "09.8.8", "9.08.8", "9.8.8-beta", "9.8.8 ", " 9.8.8", "9..8", "a.b.c", "", "1e3.0.0", "1234567890.0.0"]) {
            refused([bad, "--root", dir], /is not a version/);
        }
        refused(["v9.9.0", "--root", dir], /without the 'v'/);
        refused(["9.8.6", "--root", dir], /9\.8\.6 is lower than the current 9\.8\.7/);
        refused(["9.7.99", "--root", dir], /lower than the current/);
        // usage
        refused([], /usage:/, 2);
        refused(["9.9.0", "--root"], /--root needs a directory/, 2);
        refused(["9.9.0", "--root", dir, "--force"], /unknown option --force/, 2);
        refused(["9.9.0", "9.9.1", "--root", dir], /one version only/, 2);
        refused(["9.9.0", "--root", join(dir, "nowhere")], /src\/behavior_pack\/manifest\.json not found/);
        // a tree the tool cannot read as expected: each refused before any file is written
        /** @type {[string, (t: string) => string, RegExp][]} */
        const BROKEN = [
            [FILES.bp, (t) => t.replace(/"Film Camera 9\.8\.7 /, '"Film Camera '), /the BP description names no version/],
            [FILES.rp, (t) => t.replace(/"Film Camera Resources 9\.8\.7 /, '"Film Camera Resources '), /the RP description names no version/],
            // the version is the number right after the pack's name, a whole x.y.z: a game version is never taken for it
            [FILES.bp, (t) => t.replace(/"Film Camera 9\.8\.7 /, '"Film Camera 1.26.66.1 '), /the BP description names no version after the pack's name/],
            [FILES.rp, (t) => t.replace(/"Film Camera Resources 9\.8\.7 \\u2014 texts/, '"Film Camera Resources \\u2014 for Minecraft 1.26.30, texts'), /the RP description names no version after the pack's name/],
            [FILES.bp, (t) => t.replace(/"Film Camera 9\.8\.7 \\u2014 Minecraft Bedrock add-on"/, '"Minecraft Bedrock add-on \\u2014 Film Camera 9.8.7"'), /write it as 'Film Camera 9\.8\.7 — …' first/],
            [FILES.main, (t) => t.replace(/export const VERSION = "9\.8\.7";/, ""), /expected one line 'export const VERSION/],
            [FILES.bp, (t) => t.replace(/"f4e9991c-0edd-4194-9a69-e5c9ba2044fd"/, '"00000000-0000-0000-0000-000000000000"'), /no dependency on the resource pack/],
            [FILES.lock, (t) => `${t.slice(0, -2)}`, /package-lock\.json is not valid JSON/],
        ];
        for (const [rel, edit, why] of BROKEN) {
            const good = readFileSync(join(dir, rel), "utf8");
            const broken = edit(good);
            assert.notEqual(broken, good, `${rel}: the edit applies`);
            writeFileSync(join(dir, rel), broken);
            before[rel] = broken;
            refused(["9.9.0", "--root", dir], why);
            writeFileSync(join(dir, rel), good);
            before[rel] = good;
        }
        assert.equal(bump("9.9.0", "--root", dir).status, 0, "repaired: the bump goes through");
        assert.equal(bump("--help").status, 0);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("tools/bump-version.mjs works when started through a symlinked path (macOS: /tmp → /private/tmp): Node gives the module its real path while argv[1] keeps the link — it once did nothing there and exited 0, leaving every place at the old version", () => {
    const links = mkdtempSync(join(tmpdir(), "filmcam-link-"));
    const dir = sandbox();
    try {
        const tool = join(links, "bump-version.mjs");
        symlinkSync(BUMP, tool); // a link to the file itself: removing the temp dir removes the link, never the tool
        assert.notEqual(tool, realpathSync(tool));
        const run = (/** @type {string[]} */ ...args) => {
            const r = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", timeout: 60000 });
            return { status: r.status, out: `${r.stdout}${r.stderr}` };
        };
        const help = run("--help");
        assert.ok(help.status === 0 && help.out.startsWith("usage: node tools/bump-version.mjs"), help.out);
        const r = run("9.8.7", "--root", dir);
        assert.ok(r.status === 0 && r.out.includes("→ 9.8.7"), r.out);
        for (const [where, got] of Object.entries(versions(dir))) assert.equal(got, "9.8.7", where);
        const low = run("0.0.1", "--root", dir);
        assert.ok(low.status === 1 && low.out.includes("lower than the current 9.8.7"), low.out);
    } finally {
        rmSync(links, { recursive: true, force: true });
        rmSync(dir, { recursive: true, force: true });
    }
    assert.ok(existsSync(BUMP), "the tool itself is still there");
});
