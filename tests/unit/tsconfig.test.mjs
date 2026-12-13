// tsconfig.json — `npm run typecheck` must check every behavior-pack script, including a NEW module nothing imports yet
// (the battery found 18 engine modules missing from "files", checked only because something imported them).
// Uses TypeScript's own config parser (the matcher tsc uses): the real tree, and a scratch tree with a probe module in
// every scripts folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPTS = "src/behavior_pack/scripts";
const CONFIG = JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8"));

/** The root files tsc would check for this config placed in `dir` (paths relative to dir, "/" separators). */
function rootFiles(dir) {
    const base = realpathSync(dir); // the temp dir is behind a symlink on macOS
    const parsed = ts.parseJsonConfigFileContent(CONFIG, ts.sys, base);
    return new Set(parsed.fileNames.map((f) => relative(base, f).split("\\").join("/")));
}
/** Every .js under a directory, relative to ROOT. */
function jsUnder(rel) {
    const out = [];
    for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
        if (e.isDirectory()) out.push(...jsUnder(`${rel}/${e.name}`));
        else if (e.name.endsWith(".js")) out.push(`${rel}/${e.name}`);
    }
    return out;
}

test("typecheck: every behavior-pack script in the tree is a root file of the program", () => {
    const files = rootFiles(ROOT);
    const scripts = jsUnder(SCRIPTS);
    assert.ok(scripts.length >= 60, `the scripts are found (${scripts.length})`);
    assert.deepEqual(scripts.filter((f) => !files.has(f)), [], "scripts tsc would not check");
});

test("typecheck: a new module in any scripts folder is checked without editing tsconfig.json (nothing imports it yet)", () => {
    const dir = mkdtempSync(join(tmpdir(), "filmcam-tsconfig-"));
    try {
        const folders = ["", ...readdirSync(join(ROOT, SCRIPTS), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)];
        assert.ok(["core", "data", "engine"].every((f) => folders.includes(f)), String(folders));
        const probes = folders.map((f) => [SCRIPTS, f, "zz_new_module.js"].filter(Boolean).join("/"));
        for (const p of probes) {
            mkdirSync(dirname(join(dir, p)), { recursive: true });
            writeFileSync(join(dir, p), "export const x = 1;\n");
        }
        const files = rootFiles(dir);
        assert.deepEqual(probes.filter((p) => !files.has(p)), [], "new modules tsc would skip");
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
