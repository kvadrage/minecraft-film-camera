// Test helper (review R8): every {translate} of ours that the engine builds must carry exactly as many `with` arguments
// as its en_US value has %s — the game leaves a missing argument blank and drops extra ones without a word, and
// tests/unit/keys.test.mjs only sees keys written as literals. The engine_*.test.mjs fakes call checkKeyArgs (ctx.msg /
// ctx.chat recorders: the real ctx sends tr(key, ...args)) and checkRaw / checkForm (status and progress lines, shown
// forms); `afterEach(assertLangArgs)` then fails the test that built a wrong message. Violations are collected, not
// thrown, because the engine wraps many sends in try/catch (a throw inside a recorder could be swallowed and logged).
// "Ours" = a key in en_US.lang; a "filmcam." key missing from it is a violation; other keys (vanilla, fakes) are skipped.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const TEXTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src/resource_pack/texts");

/** key → value of en_US.lang (comments and blank lines skipped). */
function readLang(code) {
    const out = new Map();
    for (const line of readFileSync(join(TEXTS, `${code}.lang`), "utf8").split("\n")) {
        if (!line.trim() || line.startsWith("##")) continue;
        const i = line.indexOf("=");
        if (i > 0) out.set(line.slice(0, i), line.slice(i + 1));
    }
    return out;
}
const EN = readLang("en_US");
/** Number of placeholders in a lang value (the same count as keys.test.mjs). @param {string} v */
export const argc = (v) => (v.match(/%(\d+\$)?[sd]/g) ?? []).length;

/** @type {string[]} */
const violations = [];

/**
 * Walk a RawMessage (objects, arrays; strings are plain text): each {translate} of ours must have as many `with`
 * arguments as its en_US %s; arguments are walked too.
 * @param {any} m @param {string} [where] what built it (shown in the failure)
 */
export function checkRaw(m, where = "?") {
    if (m === null || m === undefined || typeof m !== "object") return;
    if (Array.isArray(m)) {
        for (const x of m) checkRaw(x, where);
        return;
    }
    if (typeof m.translate === "string") {
        const w = m.with;
        const args = w === undefined ? [] : Array.isArray(w) ? w : Array.isArray(w?.rawtext) ? w.rawtext : null;
        const v = EN.get(m.translate);
        if (args === null) violations.push(`${where}: ${m.translate}: 'with' is neither a string list nor {rawtext: [...]}: ${JSON.stringify(w)}`);
        else if (v === undefined) {
            if (m.translate.startsWith("filmcam.")) violations.push(`${where}: ${m.translate} is not in en_US.lang`);
        } else if (argc(v) !== args.length) {
            violations.push(`${where}: ${m.translate} takes ${argc(v)} argument(s) ("${v}"), got ${args.length}: ${JSON.stringify(args).slice(0, 160)}`);
        }
        for (const a of args ?? []) checkRaw(a, where);
    }
    if (Array.isArray(m.rawtext)) for (const x of m.rawtext) checkRaw(x, where);
}

/**
 * A ctx.msg / ctx.chat call: the real ctx sends tr(key, ...args) (text.js: strings become {text}).
 * @param {string} key @param {any[]} [args] @param {string} [where]
 */
export function checkKeyArgs(key, args = [], where = "msg") {
    checkRaw(args.length ? { translate: key, with: { rawtext: args.map((a) => (typeof a === "string" ? { text: a } : a)) } } : { translate: key }, where);
}

/**
 * A recorded form (the fakes' actionForm / messageForm / modalForm objects): title, body, buttons, b1/b2, fields.
 * @param {any} f @param {string} [where]
 */
export function checkForm(f, where = "form") {
    if (!f || typeof f !== "object") return;
    for (const k of ["title", "body", "b1", "b2", "button1", "button2", "submit"]) checkRaw(f[k], `${where}.${k}`);
    for (const b of f.buttons ?? []) checkRaw(b && typeof b === "object" && "text" in b ? b.text : b, `${where}.button`);
    for (const x of f.fields ?? []) {
        checkRaw(x?.label, `${where}.field`);
        for (const it of x?.items ?? []) checkRaw(it, `${where}.item`);
    }
}

/** Fail (and forget) the violations recorded since the last call: `afterEach(assertLangArgs)` in each engine test file. */
export function assertLangArgs() {
    const v = violations.splice(0);
    assert.deepEqual(v, [], "engine-built {translate} messages with the wrong number of arguments");
}
