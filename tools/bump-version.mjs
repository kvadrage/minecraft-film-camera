#!/usr/bin/env node
// Film Camera — set the add-on's version everywhere at once (CLAUDE.md, Release step 1): the BP header and modules, the
// RP header and module, the BP → RP dependency, both packs' descriptions (the version right after the pack's name:
// 'Film Camera 0.2.1 — …'), main.js VERSION, package.json and package-lock.json's own version fields — every place
// tools/build-mcaddon.sh checks. Node only, no dependencies.
//
//   node tools/bump-version.mjs <x.y.z>                 # the repository this script lives in
//   node tools/bump-version.mjs <x.y.z> --root <dir>    # another tree with the same files (tests: a temp copy)
//
// Refuses, before it writes anything: a malformed version (three whole numbers, no leading zeros, nothing else), a
// version lower than the current one (the BP header's — a device keeps the pack it has unless the new one is higher),
// and a file it cannot read as expected (a description without a whole x.y.z right after the pack's name, main.js
// without its VERSION line, no BP → RP dependency). The same version again changes only the places that do not say it
// yet — a description left behind by a bump by hand too. The JSON files keep their layout: the manifests 4-space
// indented with non-ASCII escaped (as before), package.json and its lock as npm writes them.
import { readFileSync, writeFileSync, existsSync, realpathSync } from "node:fs";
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
/** @param {string} s */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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

    /**
     * The description carries the pack's version right after the pack's name, '<name> <x.y.z> — …': that one number is
     * set, whatever it says now (a description left behind by a bump by hand, too) — no other number in the text is
     * touched, and a description without it is refused (a whole x.y.z: not 1.26.66.1).
     * @param {any} man @param {string} name @param {string[]} changes
     */
    const describe = (man, name, changes) => {
        const desc = man?.header?.description, packName = man?.header?.name;
        if (typeof desc !== "string") throw new Refusal(`the ${name} manifest has no header.description to carry the version`);
        if (typeof packName !== "string" || !packName) throw new Refusal(`the ${name} manifest has no header.name`);
        const m = new RegExp(`^${escapeRe(packName)} (\\d+\\.\\d+\\.\\d+)(?!\\.?\\d)`).exec(desc);
        if (!m) {
            throw new Refusal(`the ${name} description names no version after the pack's name ("${desc}"): write it as '${packName} ${from} — …' first`);
        }
        if (m[1] !== version) {
            man.header.description = `${packName} ${version}${desc.slice(m[0].length)}`;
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

/**
 * Run as a script, not imported? Node gives the module its real path, while argv[1] keeps a symlinked one as typed
 * (macOS: /tmp → /private/tmp, /var → /private/var) — compare the real paths, or the tool would do nothing and exit 0.
 */
function runAsScript() {
    if (!process.argv[1]) return false;
    try {
        return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
        return false;
    }
}
if (runAsScript()) process.exitCode = main(process.argv.slice(2));
