#!/usr/bin/env node
// Turns the forms recorded by the scripted-player E2E tests and the bots (`FILMCAM_E2E {"form":…}` lines in
// the server log) into readable pages, in Russian and English, using the add-on's lang files plus
// the game's own (BDS ships them: resource_packs/vanilla/texts), so item names are the real ones.
//
//   node tests/e2e/render_forms.mjs <e2e log> <BDS vanilla texts dir> <out dir>
//
// Writes <out dir>/forms-ru_RU.md and forms-en_US.md (each different page once, in the order it
// was first shown) and exits 1 if any lang key on any page has no text in either language, if a button
// label carries a colour code, or if a page uses a character the game's pixel font lacks.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const [logPath, vanillaDir, outDir] = process.argv.slice(2);
if (!logPath || !vanillaDir || !outDir) {
    console.error("usage: render_forms.mjs <e2e log> <vanilla texts dir> <out dir>");
    process.exit(2);
}
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function readLang(path) {
    const out = new Map();
    if (!existsSync(path)) return out;
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
        if (!raw || raw.startsWith("##")) continue;
        const i = raw.indexOf("=");
        if (i <= 0) continue;
        let v = raw.slice(i + 1);
        const c = v.indexOf("\t#"); // inline comment
        if (c >= 0) v = v.slice(0, c);
        out.set(raw.slice(0, i), v.trimEnd());
    }
    return out;
}

const forms = [];
let playerTests = 0, unparsable = 0;
for (const line of readFileSync(logPath, "utf8").split("\n")) {
    if (!line.includes("FILMCAM_E2E {")) continue;
    const m = /FILMCAM_E2E (\{.*\})\s*$/.exec(line);
    let o;
    try {
        o = m && JSON.parse(m[1]);
    } catch { /* below */ }
    if (!o) {
        if (line.includes('"form"')) unparsable++;
        continue;
    }
    if (o.start && /^player V/.test(o.test ?? "")) playerTests++;
    if (o.form) forms.push({ test: o.test, ...o.form });
}
if (unparsable) {
    console.log(`render_forms: ${unparsable} form line(s) could not be parsed`);
}
if (!forms.length) {
    console.log(playerTests ? "render_forms: the scripted-player tests ran but recorded no forms" : "render_forms: no forms in the log (smoke run or no scripted-player tests)");
    process.exit(playerTests || unparsable ? 1 : 0);
}

let failed = false;
for (const lang of ["ru_RU", "en_US"]) {
    const L = new Map([...readLang(join(vanillaDir, `${lang}.lang`)), ...readLang(join(ROOT, "src/resource_pack/texts", `${lang}.lang`))]);
    const missing = new Set();
    const render = (m) => {
        if (m === undefined || m === null) return "";
        if (typeof m === "string") return m;
        if (m.text !== undefined) return m.text;
        if (m.translate !== undefined) {
            let v = L.get(m.translate);
            if (v === undefined) {
                missing.add(m.translate);
                return `⟦${m.translate}⟧`;
            }
            const args = Array.isArray(m.with) ? m.with.map(String) : (m.with?.rawtext ?? []).map(render);
            let n = 0;
            v = v.replace(/%(\d+)\$s|%s|%%/g, (all, pos) => (all === "%%" ? "%" : pos ? (args[Number(pos) - 1] ?? "") : (args[n++] ?? "")));
            return v;
        }
        if (Array.isArray(m.rawtext)) return m.rawtext.map(render).join("");
        return "";
    };
    const plain = (m) => render(m).replace(/§./g, "");
    const icon = (p) => (p ? `\`${p.replace(/^textures\//, "")}\` ` : "");
    const seen = new Map();
    const pages = [];
    for (const f of forms) {
        const lines = [];
        lines.push(`**${plain(f.title)}**`);
        if (f.kind === "action" || f.kind === "message") {
            const body = plain(f.body);
            if (body) lines.push("", ...body.split("\n").map((l) => `> ${l}`));
        }
        if (f.kind === "action") {
            lines.push("");
            for (const b of f.buttons ?? []) lines.push(`- ${icon(b.icon)}[ ${plain(b.text)} ]`);
        } else if (f.kind === "modal") {
            for (const fl of f.fields ?? []) {
                lines.push("", ...plain(fl.label).split("\n").map((l) => `> ${l}`));
                lines.push(`- поле ввода: «${fl.def ?? ""}» (подсказка «${plain(fl.placeholder)}»)`);
            }
        } else if (f.kind === "message") {
            lines.push("", `- [ ${plain(f.b1)} ]   [ ${plain(f.b2)} ]`);
        }
        const text = lines.join("\n");
        const who = f.player ?? "?";
        if (seen.has(text)) {
            seen.get(text).shown.add(who);
            continue;
        }
        const page = { test: f.test, text, shown: new Set([who]) };
        seen.set(text, page);
        pages.push(page);
    }
    // Buttons are light grey and turn green while pressed: a coloured label is unreadable on one of them
    // (retail 1.26.70.3: §7 grey on a button was 1.4:1). Only §r/§l/§o may appear in a button label.
    const coloured = new Set();
    for (const f of forms) {
        const labels = f.kind === "action" ? (f.buttons ?? []).map((b) => b.text) : f.kind === "message" ? [f.b1, f.b2] : [];
        for (const t of labels) if (/§[0-9a-jmnpqstuv]/i.test(render(t))) coloured.add(render(t));
    }
    if (coloured.size) {
        console.log(`render_forms: coloured button labels in ${lang}: ${[...coloured].join(" | ")}`);
        failed = true;
    }
    // A text element with one character the pixel font lacks is drawn entirely in a thin fallback font
    // (retail 1.26.70.3, tested in chat: "•", "→", "✔", "✓", "▪", "►" switch it). Allowed: ASCII, Latin-1,
    // Cyrillic and the extra glyphs seen staying pixel. Anything else: check it in the real game first.
    const PIXEL_EXTRA = new Set(["—", "…", "×", "≤", "∙", "■", "«", "»", "·"]);
    const pixelOk = (ch) => { const c = ch.codePointAt(0); return c < 0x7f || (c >= 0xa0 && c <= 0xff) || (c >= 0x400 && c <= 0x4ff) || PIXEL_EXTRA.has(ch); };
    const glyphs = new Set();
    for (const f of forms) {
        const texts = [f.title, f.body, f.b1, f.b2, ...(f.buttons ?? []).map((b) => b.text), ...(f.fields ?? []).flatMap((fl) => [fl.label, fl.placeholder])];
        for (const t of texts) for (const ch of plain(t)) if (ch !== "\n" && !pixelOk(ch)) glyphs.add(`${ch} U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
    }
    if (glyphs.size) {
        console.log(`render_forms: characters outside the pixel font in ${lang}: ${[...glyphs].join(", ")}`);
        failed = true;
    }
    const longest = Math.max(...forms.flatMap((f) => (f.buttons ?? []).map((b) => plain(b.text).length)));
    const head = [
        `# Form pages as the scripted players and the bots saw them (${lang})`,
        "",
        `Generated by tests/e2e/render_forms.mjs from ${forms.length} recorded forms (${pages.length} different pages).`,
        "Formatting codes are removed; icons are vanilla texture paths. Each page lists the players it was shown to.",
        `Longest button label: ${longest} characters.` + (missing.size ? `  **Missing lang keys: ${[...missing].join(", ")}**` : ""),
        "",
    ];
    const body = pages.map((p) => `---\n_${p.test} · ${[...p.shown].join(", ")}_\n\n${p.text}\n`);
    const file = join(outDir, `forms-${lang}.md`);
    writeFileSync(file, head.join("\n") + body.join("\n"));
    console.log(`render_forms: ${file} — ${pages.length} pages, ${missing.size} missing keys`);
    if (missing.size) {
        console.log(`render_forms: missing in ${lang}: ${[...missing].join(", ")}`);
        failed = true;
    }
}
process.exit(failed || unparsable ? 1 : 0);
