// The E2E shell scripts' log readers (tests/e2e/run.sh, tests/e2e/run-filter.sh): a BDS log can hold a NUL byte, and
// /usr/bin/grep then prints "Binary file (standard input) matches" instead of the lines (the integration battery saw
// it). The scripts strip NULs where they read `docker logs` and grep every log with -a. Checked statically (every grep
// of a log has -a) and by running the scripts' own lines against a fake `docker` whose log holds a NUL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RUN = readFileSync(join(ROOT, "tests/e2e/run.sh"), "utf8");
const FILTER = readFileSync(join(ROOT, "tests/e2e/run-filter.sh"), "utf8");

/** Every grep command in a line that reads a server log (docker logs, since, logs, the run's log file). */
function logGreps(script) {
    const out = [];
    for (const line of script.split("\n")) {
        if (line.trimStart().startsWith("#") || !/\bgrep\b/.test(line)) continue;
        if (!/docker logs|\bsince\b|^\s*logs \||\blogs \||LOG_OUT/.test(line)) continue;
        for (const m of line.matchAll(/\bgrep((?:\s+-[A-Za-z]+)*)/g)) out.push({ line: line.trim(), flags: m[1].trim() });
    }
    return out;
}

test("every grep of a server log in run.sh and run-filter.sh reads it as text (-a)", () => {
    for (const [name, script, min] of [["run.sh", RUN, 4], ["run-filter.sh", FILTER, 4]]) {
        const greps = logGreps(script);
        assert.ok(greps.length >= min, `${name}: the log greps are found (${greps.length})`);
        for (const g of greps) assert.match(g.flags, /-[A-Za-z]*a/, `${name}: grep without -a on a log: ${g.line}`);
    }
});

/** A temp dir with a fake `docker`: `docker logs` prints the log file, `docker ps` the container name. */
function fakeDocker(log) {
    const dir = mkdtempSync(join(tmpdir(), "filmcam-e2e-sh-"));
    writeFileSync(join(dir, "server.log"), log);
    const docker = join(dir, "docker");
    writeFileSync(docker, `#!/bin/sh\ncase "$1" in\n  logs) cat "${join(dir, "server.log")}";;\n  ps) echo fake;;\n  *) exit 1;;\nesac\n`);
    chmodSync(docker, 0o755);
    return dir;
}
/** Run bash lines with the fake docker first on PATH; stdout as a Buffer. */
function bash(dir, script) {
    const r = spawnSync("bash", ["-c", script], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    assert.equal(r.status, 0, `bash failed: ${r.stderr}`);
    return r.stdout;
}
const LOG = Buffer.concat([
    Buffer.from("[2026-12-13 05:00:00:000 INFO] Server started.\n[2026-12-13 05:00:01:000 INFO] a line with a NUL "),
    Buffer.from([0]),
    Buffer.from(" inside\n[2026-12-13 05:00:02:000 ERROR] [Scripting] TypeError: a load error\n" +
        '[2026-12-13 05:00:03:000 WARN] [Scripting] FILMCAM_E2E {"test":"t","check":"an Error in a check name","pass":true}\n' +
        "[2026-12-13 05:00:04:000 INFO] [FilmCamera] v0.1.1 loaded\n"),
]);
/** One line of a script (must exist exactly once). */
function lineOf(script, re, what) {
    const m = script.match(re);
    assert.ok(m, `${what} not found`);
    return m[0];
}

test("run.sh: since() strips the NUL; the LOAD_ERRORS line lists the error line, not 'Binary file … matches'", () => {
    const dir = fakeDocker(LOG);
    try {
        const since = lineOf(RUN, /^since\(\) \{.*\}$/m, "since()");
        const loadErrors = lineOf(RUN, /^LOAD_ERRORS=.*$/m, "LOAD_ERRORS");
        const raw = bash(dir, `set -euo pipefail\nC=fake\n${since}\nsince 1`);
        assert.ok(raw.length > 100 && !raw.includes(0), "since() output has no NUL byte");
        const out = bash(dir, `set -euo pipefail\nC=fake\n${since}\nS=1\n${loadErrors}\nprintf '%s' "$LOAD_ERRORS"`).toString();
        assert.equal(out, "[2026-12-13 05:00:02:000 ERROR] [Scripting] TypeError: a load error");
        // a block that fails to load says no "Error"; BDS's own banner about the transport is no error of ours
        const real = "[2026-12-25 07:21:15:018 ERROR] [Blocks] block_definitions | development_behavior_packs/filmcam_bp | blocks/x.json | Block definition parsing failed";
        writeFileSync(join(dir, "load.log"), [
            "[2026-12-25 07:21:14:100 INFO] Server started.", real,
            "[2026-12-25 07:21:17:773 ERROR] ================ TRANSPORT TYPE ERROR  ===================",
            "[2026-12-25 07:21:17:773 ERROR] Your current connection type is not set to NetherNet. In this release, NetherNet is the only supported transport type.",
            "[2026-12-25 07:21:17:773 ERROR] ", "[2026-12-25 07:21:17:773 ERROR]",
            "[2026-12-25 07:21:17:773 ERROR] To switch, set 'transport=nethernet' in server.properties.", "",
        ].join("\n"));
        assert.equal(bash(dir, `set -euo pipefail\nsince() { cat '${join(dir, "load.log")}'; }\nS=1\n${loadErrors}\nprintf '%s' "$LOAD_ERRORS"`).toString(), real);
        const done = lineOf(RUN, /^\s*grep -[A-Za-z]* 'FILMCAM_E2E \\\{"done"' "\$LOG_OUT".*$/m, "the --bots done line");
        writeFileSync(join(dir, "bots.log"), Buffer.concat([Buffer.from("x"), Buffer.from([0]), Buffer.from('\nFILMCAM_E2E {"done":true,"passed":7,"failed":0}\n')]));
        const botsDone = bash(dir, `set -euo pipefail\nLOG_OUT='${join(dir, "bots.log")}'\n${done}`).toString();
        assert.equal(botsDone.trim(), 'FILMCAM_E2E {"done":true,"passed":7,"failed":0}');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("run-filter.sh: the report pipeline prints the log's lines, not 'Binary file … matches'", () => {
    const dir = fakeDocker(LOG);
    try {
        const logs = lineOf(FILTER, /^logs\(\) \{.*\}.*$/m, "logs()");
        const report = lineOf(FILTER, /^logs \| grep -[A-Za-z]*E "FILMCAM_E2E\|FilmCamera\|ERROR" \\\n.*$/m, "the report pipeline");
        const out = bash(dir, `set -euo pipefail\nC=fake\nSTART=1\n${logs}\n${report}`).toString();
        assert.ok(!/Binary file/.test(out), out);
        assert.deepEqual(out.trim().split("\n"), [
            "ERROR] TypeError: a load error",
            'WARN] FILMCAM_E2E {"test":"t","check":"an Error in a check name","pass":true}',
            "INFO] [FilmCamera] v0.1.1 loaded",
        ]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
