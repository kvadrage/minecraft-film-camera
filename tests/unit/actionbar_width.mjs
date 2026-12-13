// Test helper (polish round 2026-12-13, the re-walk on the iPad: a 4:3 screen, touch): an actionbar line as a player
// reads it — a RawMessage rendered with the add-on's own lang files and the game's words for the vanilla keys our lines
// use — and the widest line that stays clear of the touch joystick there.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** The widest actionbar line (characters) that fits the iPad without crossing the touch controls. */
export const ACTIONBAR_MAX = 48;

const TEXTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src/resource_pack/texts");
/** The game's own words for the vanilla keys our actionbar lines take (vanilla lang of BDS 1.26.66.1 / 1.26.70.3). */
const VANILLA = Object.freeze({
    en_US: { "hudScreen.tooltip.basic.jump": "Jump", "hudScreen.tooltip.basic.sneak": "Sneak" },
    ru_RU: { "hudScreen.tooltip.basic.jump": "Прыжок", "hudScreen.tooltip.basic.sneak": "Красться" },
});

/** @param {string} code */
function readLang(code) {
    const out = new Map(Object.entries(VANILLA[code] ?? {}));
    for (const line of readFileSync(join(TEXTS, `${code}.lang`), "utf8").split("\n")) {
        if (!line.trim() || line.startsWith("##")) continue;
        const i = line.indexOf("=");
        if (i > 0) out.set(line.slice(0, i), line.slice(i + 1));
    }
    return out;
}
const LANG = { en_US: readLang("en_US"), ru_RU: readLang("ru_RU") };

/**
 * The text of a RawMessage (strings, {text}, {translate, with}, {rawtext}) in one language; a key with no text throws.
 * @param {any} m @param {"en_US" | "ru_RU"} code @returns {string}
 */
export function renderLine(m, code) {
    if (m === null || m === undefined) return "";
    if (typeof m === "string") return m;
    if (Array.isArray(m)) return m.map((x) => renderLine(x, code)).join("");
    if (m.text !== undefined) return String(m.text);
    if (m.translate !== undefined) {
        const tpl = LANG[code].get(m.translate);
        if (tpl === undefined) throw new Error(`${code}: no text for ${m.translate}`);
        const w = m.with;
        const args = (Array.isArray(w) ? w : w?.rawtext ?? []).map((/** @type {any} */ a) => renderLine(a, code));
        let i = 0;
        return tpl.replace(/%(\d+\$)?s/g, () => args[i++] ?? "");
    }
    return (m.rawtext ?? []).map((/** @type {any} */ x) => renderLine(x, code)).join("");
}

/** Characters (code points) of the line in one language. @param {any} m @param {"en_US" | "ru_RU"} code */
export const lineWidth = (m, code) => [...renderLine(m, code)].length;
