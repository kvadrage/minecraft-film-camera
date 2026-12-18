#!/usr/bin/env node
// Film Camera — set the add-on's version everywhere at once (CLAUDE.md, Release step 1): the BP header and modules, the
// RP header and module, the BP → RP dependency, both packs' descriptions ('Film Camera 0.2.1 — …'), main.js VERSION,
// package.json and package-lock.json's own version fields — every place tools/build-mcaddon.sh checks. Node only, no
// dependencies.
//
//   node tools/bump-version.mjs <x.y.z>                 # the repository this script lives in
//   node tools/bump-version.mjs <x.y.z> --root <dir>    # another tree with the same files (tests: a temp copy)
//
// Refuses, before it writes anything: a malformed version (three whole numbers, no leading zeros, nothing else), a
// version lower than the current one (the BP header's — a device keeps the pack it has unless the new one is higher),
// and a file it cannot read as expected (a description that names no version, main.js without its VERSION line, no BP →
// RP dependency). The same version again changes only the places that do not say it yet. The JSON files keep their
// layout: the manifests 4-space indented with non-ASCII escaped (as before), package.json and its lock as npm writes them.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The files that carry the version, from the root of the tree. */
export const FILES = Object.freeze({
    bp: "src/behavior_pack/manifest.json",
    rp: "src/resource_pack/manifest.json",
    main: "src/behavior_pack/scripts/main.js",
    pkg: "package.json",
    lock: "package-lock.json",
});
const USAGE = "usage: node tools/bump-version.mjs <x.y.z> [--root <dir>]   (e.g. 0.2.1; --root: another tree with the same files)";
/** A version: three whole numbers without leading zeros (up to nine digits each: the manifests hold them as integers). */
const VERSION_RE = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const MAIN_VERSION_RE = /export const VERSION = "([^"]*)";/g;

class Refusal extends Error {}

/** @param {string} v @returns {number[] | null} */
export function parseVersion(v) {
    const m = VERSION_RE.exec(v);
    return m ? m.slice(1, 4).map(Number) : null;
}
/** @param {number[]} a @param {number[]} b */
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
/** A version as a whole word in a text: not inside 10.2.0, 0.2.01 or 0.2.0.1 (tools/build-mcaddon.sh's rule). @param {string} v */
const wholeVersion = (v) => new RegExp(`(?<![\\d.])${v.replace(/\./g, "\\.")}(?!\\.?\\d)`, "g");

/** The manifests' layout: JSON with a 4-space indent, every non-ASCII character escaped (\u2014), a final newline. @param {any} o */
const manifestText = (o) => `${JSON.stringify(o, null, 4).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
/** npm's layout for package.json and its lock: a 2-space indent, a final newline. @param {any} o */
const npmText = (o) => `${JSON.stringify(o, null, 2)}\n`;

/**
 * Plans the bump of the tree at `root` to `version`: reads and checks every file, writes nothing.
 * @param {string} root @param {string} version
 * @returns {{ from: string, to: string, files: { rel: string, text: string, changes: string[], relaid: boolean }[] }}
 */
export function planBump(root, version) {
    const parts = parseVersion(version);
    if (!parts) {
        const hint = /^v\d/.test(version) ? " (without the 'v')" : "";
        throw new Refusal(`'${version}' is not a version${hint}: three whole numbers such as 0.2.1, no leading zeros, nothing after them`);
    }
    /** @type {Record<string, string>} */
    const text = {};
    for (const [key, rel] of Object.entries(FILES)) {
        const p = join(root, rel);
        if (!existsSync(p)) throw new Refusal(`${rel} not found under ${root}`);
        text[key] = readFileSync(p, "utf8");
    }
    /** @param {string} key */
    const json = (key) => {
        try {
            return JSON.parse(text[key]);
        } catch (e) {
            throw new Refusal(`${FILES[/** @type {keyof typeof FILES} */ (key)]} is not valid JSON: ${/** @type {Error} */ (e).message}`);
        }
    };
    const bp = json("bp"), rp = json("rp"), pkg = json("pkg"), lock = json("lock");
    const current = bp?.header?.version;
    if (!Array.isArray(current) || current.length !== 3 || !current.every((n) => Number.isInteger(n) && n >= 0)) {
        throw new Refusal(`${FILES.bp}: header.version is not [x, y, z] (${JSON.stringify(current)})`);
    }
    const from = current.join(".");
    if (compare(parts, current) < 0) {
        throw new Refusal(`${version} is lower than the current ${from}: a device keeps the pack it has unless the new version is higher`);
    }
    const same = (/** @type {any} */ a) => Array.isArray(a) && compare(a, parts) === 0 && a.length === 3;
    /** @type {{ rel: string, text: string, changes: string[], relaid: boolean }[]} */
    const files = [];

    // the versions the tree carries now, anywhere: a description names one of them (a half-done bump by hand included)
    const carried = new Set([from]);
    for (const a of [rp?.header?.version, ...(bp.modules ?? []).map((/** @type {any} */ m) => m.version), ...(rp.modules ?? []).map((/** @type {any} */ m) => m.version)]) {
        if (Array.isArray(a)) carried.add(a.join("."));
    }
    for (const s of [pkg.version, lock.version]) if (typeof s === "string") carried.add(s);
    for (const m of text.main.matchAll(MAIN_VERSION_RE)) carried.add(m[1]);
    carried.delete(version);

    /** @param {any} man @param {string} name @param {string[]} changes */
    const describe = (man, name, changes) => {
        const desc = man?.header?.description;
        if (typeof desc !== "string") throw new Refusal(`the ${name} manifest has no header.description to carry the version`);
        let out = desc;
        for (const v of carried) out = out.replace(wholeVersion(v), version);
        if (!wholeVersion(version).test(out)) {
            throw new Refusal(`the ${name} description names no version to replace ("${desc}"): write it as '<name> ${from} — …' first`);
        }
        if (out !== desc) {
            man.header.description = out;
            changes.push("description");
        }
    };
    /** @param {any} man @param {string} label @param {string[]} changes */
    const header = (man, label, changes) => {
        if (!same(man.header.version)) {
            man.header.version = [...parts];
            changes.push(`${label} header`);
        }
        for (const m of man.modules ?? []) {
            if (!same(m.version)) {
                m.version = [...parts];
                changes.push(`module ${m.type}`);
            }
        }
    };

    // the behavior pack: header, modules, the dependency on the resource pack (by its uuid), the description
    {
        const changes = /** @type {string[]} */ ([]);
        header(bp, "BP", changes);
        const dep = (bp.dependencies ?? []).find((/** @type {any} */ d) => d && d.uuid === rp?.header?.uuid);
        if (!dep) throw new Refusal(`${FILES.bp}: no dependency on the resource pack (uuid ${rp?.header?.uuid})`);
        if (!same(dep.version)) {
            dep.version = [...parts];
            changes.push("the RP dependency");
        }
        describe(bp, "BP", changes);
        files.push({ rel: FILES.bp, text: manifestText(bp), changes, relaid: manifestText(JSON.parse(text.bp)) !== text.bp });
    }
    // the resource pack: header, module, the description
    {
        const changes = /** @type {string[]} */ ([]);
        header(rp, "RP", changes);
        describe(rp, "RP", changes);
        files.push({ rel: FILES.rp, text: manifestText(rp), changes, relaid: manifestText(JSON.parse(text.rp)) !== text.rp });
    }
    // main.js: its one VERSION line
    {
        const found = [...text.main.matchAll(MAIN_VERSION_RE)];
        if (found.length !== 1) throw new Refusal(`${FILES.main}: expected one line 'export const VERSION = "x.y.z";', found ${found.length}`);
        const out = text.main.replace(MAIN_VERSION_RE, `export const VERSION = "${version}";`);
        files.push({ rel: FILES.main, text: out, changes: out === text.main ? [] : ["VERSION"], relaid: false });
    }
    // package.json and its lock: their own version fields only (never a dependency's)
    {
        const changes = pkg.version === version ? [] : ["version"];
        pkg.version = version;
        files.push({ rel: FILES.pkg, text: npmText(pkg), changes, relaid: npmText(JSON.parse(text.pkg)) !== text.pkg });
    }
    {
        const changes = /** @type {string[]} */ ([]);
        if (lock.version !== version) changes.push("version");
        lock.version = version;
        const own = lock.packages?.[""];
        if (own && typeof own === "object") {
            if (own.version !== version) changes.push('packages[""].version');
            own.version = version;
        }
        files.push({ rel: FILES.lock, text: npmText(lock), changes, relaid: npmText(JSON.parse(text.lock)) !== text.lock });
    }
    return { from, to: version, files };
}

/** @param {string[]} argv @returns {number} the exit code */
export function main(argv) {
    /** @type {string | undefined} */
    let version;
    let root = join(dirname(fileURLToPath(import.meta.url)), "..");
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--help" || a === "-h") {
            console.log(USAGE);
            return 0;
        }
        if (a === "--root") {
            const dir = argv[++i];
            if (!dir) {
                console.error(`error: --root needs a directory\n${USAGE}`);
                return 2;
            }
            root = resolve(dir);
        } else if (a.startsWith("--")) {
            console.error(`error: unknown option ${a}\n${USAGE}`);
            return 2;
        } else if (version === undefined) version = a;
        else {
            console.error(`error: one version only (got '${version}' and '${a}')\n${USAGE}`);
            return 2;
        }
    }
    if (version === undefined) {
        console.error(USAGE);
        return 2;
    }
    let plan;
    try {
        plan = planBump(root, version);
    } catch (e) {
        if (e instanceof Refusal) {
            console.error(`error: ${e.message} — nothing was changed`);
            return 1;
        }
        throw e;
    }
    // a file is written only when one of its versions changes (then in its usual layout, said if it had another)
    const changed = plan.files.filter((f) => f.changes.length);
    for (const f of changed) writeFileSync(join(root, f.rel), f.text);
    console.log(plan.from === plan.to ? `Film Camera ${plan.to}${changed.length ? "" : ": every place says it already"}` : `Film Camera ${plan.from} → ${plan.to}`);
    for (const f of changed) console.log(`  ${f.rel}: ${[...f.changes, ...(f.relaid ? ["(laid out again)"] : [])].join(", ")}`);
    if (changed.length) console.log(`next: docs/v${plan.to}-RN.md, then tools/build-mcaddon.sh (it checks every place again)`);
    return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
