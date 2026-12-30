// The v0.1 capture core for the bit-exactness tests (tests/unit/capture_exact.test.mjs): tests/e2e/scripts/
// e2e_capture_plan_v01.js — core/capture_plan.js of v0.1.2 kept verbatim, its imports written for the E2E pack
// (scripts/core/…, scripts/data/…) — loaded in node with those imports pointed at src/behavior_pack/scripts.
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPTS = pathToFileURL(join(ROOT, "src/behavior_pack/scripts")).href;
export const V01_FILE = join(ROOT, "tests/e2e/scripts/e2e_capture_plan_v01.js");

const text = readFileSync(V01_FILE, "utf8").replace(/from "\.\/(core|data)\//g, (_, dir) => `from "${SCRIPTS}/${dir}/`);
/** @type {typeof import("../../src/behavior_pack/scripts/core/capture_plan.js")} */
export const V01 = await import("data:text/javascript;base64," + Buffer.from(text).toString("base64"));
