// tests/e2e/run-locked.sh — tests/e2e/run.sh under the Mac's shared E2E locks (docs/agents/PROTOCOL.md): the slot's
// lock at once, then one of the three run tokens, both released when it ends. Run against a temp lock dir
// (E2E_LOCK_DIR) and a stub in place of run.sh (E2E_RUN_SH), so no lock of a real run is touched — run: npm test.
// Each test has a 30-s timeout and each synchronous run a 20-s one: a wrapper that waits forever fails instead of
// hanging the run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WRAPPER = join(ROOT, "tests", "e2e", "run-locked.sh");

/** A temp dir with an empty lock dir and a stub run.sh that records its args, env and the locks held while it ran. */
function sandbox() {
    const dir = mkdtempSync(join(tmpdir(), "filmcam-run-locked-"));
    const locks = join(dir, "locks");
    const stub = join(dir, "run.sh");
    const record = join(dir, "record.json");
    writeFileSync(
        stub,
        `#!/usr/bin/env bash
held=$(cd "$E2E_LOCK_DIR" && for d in filmcam-*; do [[ -d "$d" ]] && printf '%s=%s;' "$d" "$(cat "$d/owner" 2>/dev/null)"; done)
node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({args: process.argv.slice(3), bds: process.env.BDS_VERSION ?? null, held: process.argv[2]}))' "${record}" "$held" "$@"
sleep "\${STUB_SLEEP:-0}"
echo done >> "${record}.done"
exit "\${STUB_RC:-0}"
`,
    );
    chmodSync(stub, 0o755);
    return { dir, locks, stub, record, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
/** @param {ReturnType<typeof sandbox>} sb @param {Record<string, string>} env */
const envOf = (sb, env) => ({ ...process.env, E2E_LOCK_DIR: sb.locks, E2E_RUN_SH: sb.stub, E2E_LOCK_POLL: "0.1", E2E_OWNER: "unit test", ...env });
/** Lock dirs left in the sandbox, with their owner lines. @param {ReturnType<typeof sandbox>} sb */
const leftLocks = (sb) =>
    existsSync(sb.locks)
        ? Object.fromEntries(readdirSync(sb.locks).sort().map((d) => [d, existsSync(join(sb.locks, d, "owner")) ? readFileSync(join(sb.locks, d, "owner"), "utf8").trim() : ""]))
        : {};
/** A lock held by someone else. @param {ReturnType<typeof sandbox>} sb @param {string} name @param {string} owner */
function hold(sb, name, owner) {
    mkdirSync(join(sb.locks, name), { recursive: true });
    writeFileSync(join(sb.locks, name, "owner"), owner + "\n");
}
/** Runs the wrapper to its end, asynchronously; `during` runs after `afterMs`. */
function runAsync(/** @type {string[]} */ args, /** @type {NodeJS.ProcessEnv} */ env, afterMs = 0, /** @type {(p: import("node:child_process").ChildProcess) => void} */ during = () => {}) {
    return new Promise((resolve) => {
        const p = spawn(WRAPPER, args, { env });
        let stderr = "";
        p.stderr.on("data", (b) => (stderr += b));
        const t = setTimeout(() => during(p), afterMs);
        p.on("exit", (code, signal) => {
            clearTimeout(t);
            resolve({ code, signal, stderr });
        });
    });
}

test("run-locked: takes the slot's lock and a run token, runs run.sh with every flag and the environment, returns its exit code, releases both", { timeout: 30_000 }, () => {
    const sb = sandbox();
    try {
        const r = spawnSync(WRAPPER, ["--nocheats", "two words"], { env: envOf(sb, { E2E_SLOT: "9", BDS_VERSION: "1.26.70.3", STUB_RC: "7" }), encoding: "utf8", timeout: 20_000 });
        assert.equal(r.status, 7, r.stderr);
        const rec = JSON.parse(readFileSync(sb.record, "utf8"));
        assert.deepEqual(rec.args, ["--nocheats", "two words"]);
        assert.equal(rec.bds, "1.26.70.3");
        const held = Object.fromEntries(rec.held.split(";").filter(Boolean).map((/** @type {string} */ s) => s.split(/=(.*)/s).slice(0, 2)));
        assert.deepEqual(Object.keys(held).sort(), ["filmcam-e2e-s9", "filmcam-run-1"], rec.held);
        for (const owner of Object.values(held)) assert.match(owner, /^unit test pid \d+ \d{4}-\d\d-\d\dT[\d:]+Z E2E_SLOT=9 BDS_VERSION=1\.26\.70\.3 --nocheats two words$/);
        assert.deepEqual(leftLocks(sb), {}, "both locks released");
    } finally {
        sb.cleanup();
    }
});

test("run-locked: without E2E_SLOT the lock is the classic filmcam-e2e; the lock dir is made when missing", { timeout: 30_000 }, () => {
    const sb = sandbox();
    try {
        const env = envOf(sb, {});
        delete env.E2E_SLOT;
        const r = spawnSync(WRAPPER, [], { env, encoding: "utf8", timeout: 20_000 });
        assert.equal(r.status, 0, r.stderr);
        const rec = JSON.parse(readFileSync(sb.record, "utf8"));
        assert.match(rec.held, /^filmcam-e2e=unit test pid \d+ \S+ E2E_SLOT=classic /);
        assert.match(rec.held, /;filmcam-run-1=/);
        assert.deepEqual(leftLocks(sb), {});
    } finally {
        sb.cleanup();
    }
});

test("run-locked: a held slot lock → exit 3, its owner named, nothing run, no token taken, the other's lock untouched", { timeout: 30_000 }, () => {
    const sb = sandbox();
    try {
        hold(sb, "filmcam-e2e-s9", "sky builder 2026-12-18T05:00:00Z");
        const r = spawnSync(WRAPPER, [], { env: envOf(sb, { E2E_SLOT: "9" }), encoding: "utf8", timeout: 20_000 });
        assert.equal(r.status, 3);
        assert.match(r.stderr, /filmcam-e2e-s9 is held: sky builder 2026-12-18T05:00:00Z/);
        assert.equal(existsSync(sb.record), false, "run.sh never ran");
        assert.deepEqual(leftLocks(sb), { "filmcam-e2e-s9": "sky builder 2026-12-18T05:00:00Z" });
    } finally {
        sb.cleanup();
    }
});

test("run-locked: with all three tokens held it waits, takes the first one freed, and leaves the others' tokens alone", { timeout: 30_000 }, async () => {
    const sb = sandbox();
    try {
        for (const n of [1, 2, 3]) hold(sb, `filmcam-run-${n}`, `agent ${n}`);
        const r = /** @type {any} */ (await runAsync([], envOf(sb, { E2E_SLOT: "9", E2E_LOCK_WAIT: "60" }), 700, () => rmSync(join(sb.locks, "filmcam-run-2"), { recursive: true })));
        assert.equal(r.code, 0, r.stderr);
        assert.match(r.stderr, /all three run tokens are held, waiting/);
        assert.match(r.stderr, /filmcam-run-1: agent 1/);
        const rec = JSON.parse(readFileSync(sb.record, "utf8"));
        assert.match(rec.held, /filmcam-run-2=unit test pid /, rec.held);
        assert.deepEqual(leftLocks(sb), { "filmcam-run-1": "agent 1", "filmcam-run-3": "agent 3" });
    } finally {
        sb.cleanup();
    }
});

test("run-locked: no token within E2E_LOCK_WAIT → exit 4, nothing run, the slot lock released, the tokens untouched", { timeout: 30_000 }, () => {
    const sb = sandbox();
    try {
        for (const n of [1, 2, 3]) hold(sb, `filmcam-run-${n}`, `agent ${n}`);
        const r = spawnSync(WRAPPER, [], { env: envOf(sb, { E2E_SLOT: "9", E2E_LOCK_WAIT: "0.3" }), encoding: "utf8", timeout: 20_000 });
        assert.equal(r.status, 4, r.stderr);
        assert.match(r.stderr, /no run token within 0\.3 s/);
        assert.equal(existsSync(sb.record), false);
        assert.deepEqual(leftLocks(sb), { "filmcam-run-1": "agent 1", "filmcam-run-2": "agent 2", "filmcam-run-3": "agent 3" });
    } finally {
        sb.cleanup();
    }
});

test("run-locked: a kill while waiting for a token releases the slot lock (exit 143)", { timeout: 30_000 }, async () => {
    const sb = sandbox();
    try {
        for (const n of [1, 2, 3]) hold(sb, `filmcam-run-${n}`, `agent ${n}`);
        const r = /** @type {any} */ (await runAsync([], envOf(sb, { E2E_SLOT: "9", E2E_LOCK_WAIT: "60" }), 500, (p) => p.kill("SIGTERM")));
        assert.equal(r.code, 143, r.stderr);
        assert.equal(existsSync(sb.record), false);
        assert.deepEqual(leftLocks(sb), { "filmcam-run-1": "agent 1", "filmcam-run-2": "agent 2", "filmcam-run-3": "agent 3" });
    } finally {
        sb.cleanup();
    }
});

test("run-locked: a kill during the run keeps both locks until run.sh has ended (a token stands for a running BDS), then releases them", { timeout: 30_000 }, async () => {
    const sb = sandbox();
    try {
        let heldAtKill = {};
        const r = /** @type {any} */ (
            await runAsync([], envOf(sb, { E2E_SLOT: "9", STUB_SLEEP: "1.5" }), 600, (p) => {
                heldAtKill = leftLocks(sb);
                p.kill("SIGTERM");
            })
        );
        assert.deepEqual(Object.keys(heldAtKill), ["filmcam-e2e-s9", "filmcam-run-1"]);
        assert.equal(r.code, 143, r.stderr);
        assert.equal(readFileSync(sb.record + ".done", "utf8"), "done\n", "run.sh ran to its end");
        assert.deepEqual(leftLocks(sb), {});
    } finally {
        sb.cleanup();
    }
});
