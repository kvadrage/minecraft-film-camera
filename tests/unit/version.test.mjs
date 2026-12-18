// The add-on's version in every place that carries it — run: npm test. tools/build-mcaddon.sh refuses a build when they
// disagree: the manifests' headers and modules, the BP → RP dependency, main.js VERSION, package.json and its lock, and
// (0.2.1 polish) both packs' descriptions. After importing a newer version a world's pack list shows the world's old pack
// and the new one as two identical «Film Camera» entries — name, icon, no version anywhere (the 0.2.0 gate's beta-flow
// rehearsal on retail Android 26.70) — and the description in their drop-downs is the one place that tells them apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync, existsSync } from "node:fs";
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

test("the version is the same in every place that carries it, and both packs' descriptions name it ('Film Camera 0.2.0 — …')", () => {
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
        // the lock's own version fields are checked too (tools/bump-version.mjs sets them with the rest)
        const lockBefore = readFileSync(join(dir, FILES.lock));
        editJson(dir, FILES.lock, (o) => { o.packages[""].version = "9.9.9"; });
        const lock = build(dir);
        assert.ok(lock.status !== 0 && lock.out.includes('package-lock.json packages[""]: 9.9.9'), lock.out);
        writeFileSync(join(dir, FILES.lock), lockBefore);
        assert.equal(build(dir).status, 0, "every file back as it was: the build passes again");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
