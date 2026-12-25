#!/usr/bin/env node
// Turns the forms recorded by the scripted-player E2E tests and the bots (`FILMCAM_E2E {"form":…}` lines in
// the server log) into readable pages, in Russian and English, using the add-on's lang files plus
// the game's own (BDS ships them: resource_packs/vanilla/texts), so item names are the real ones.
//
//   node tests/e2e/render_forms.mjs <e2e log> <BDS vanilla texts dir> <out dir> [file suffix]
//
// Writes <out dir>/forms-ru_RU<suffix>.md and forms-en_US<suffix>.md (each different page once, in the order it
// was first shown; run.sh passes "-nocheats", "-bots" … so one mode never overwrites another's pages) and exits 1 if
// any lang key on any page has no text in either language, if a button label carries a colour code, or if a page uses
// a character the game's pixel font lacks.
// Viewer pictures (spec §9, v0.2; v0.3's added colours): rows of glyphs U+E200–U+F4FF and U+F600–U+F8FF (true colour)
// or U+F500–U+F5FF (v0.1 pictures) are
// rendered as one placeholder line per picture, '[picture tc 160x120 #hash]' (tests/e2e/scripts/e2e_picture.js; the
// harness already logs them that way), and are exempt from the pixel-font check — but only as whole picture rows in a
// form body. Checked instead: no picture glyph in a title, button or field; a picture only under the picture title
// marker of ITS width (core/ui_codes.js PICTURE_MARKERS: the RP draws that body with the label pair of that width's
// scale, 192 GUI px wide — a picture under another width's marker would wrap or shrink), and nothing but the picture in
// such a body; no picture of a width without a label pair; one page family per picture.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { collapsePictureText, isPictureChar, PLACEHOLDER } from "./scripts/e2e_picture.js";
import { PICTURE_MARKERS } from "../../src/behavior_pack/scripts/core/ui_codes.js";

const [logPath, vanillaDir, outDir, suffix = ""] = process.argv.slice(2);
if (!logPath || !vanillaDir || !outDir) {
    console.error("usage: render_forms.mjs <e2e log> <vanilla texts dir> <out dir> [file suffix]");
    process.exit(2);
}
/** The prefix of every picture title marker (core/ui_codes.js FINE_MARKER: the body label hides under it). */
const FINE_MARKER = "§f§c§p";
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
            const body = collapsePictureText(plain(f.body));
            if (body) lines.push("", ...body.split("\n").map((l) => `> ${l}`));
        }
        if (f.kind === "action") {
            lines.push("");
            for (const b of f.buttons ?? []) lines.push(`- ${icon(b.icon)}[ ${plain(b.text)} ]`);
        } else if (f.kind === "modal") {
            for (const fl of f.fields ?? []) {
                lines.push("", ...plain(fl.label).split("\n").map((l) => `> ${l}`));
                if (fl.type === "dropdown") {
                    lines.push(`- список: ${(fl.items ?? []).map((it, i) => (i === (fl.def ?? 0) ? `**«${plain(it)}»**` : `«${plain(it)}»`)).join(" | ")}`);
                } else if (fl.type === "toggle") lines.push(`- переключатель: ${fl.def ? "вкл." : "выкл."}`);
                else if (fl.type === "slider") lines.push(`- ползунок: ${fl.min}…${fl.max}`);
                else lines.push(`- поле ввода: «${fl.def ?? ""}» (подсказка «${plain(fl.placeholder)}»)`);
            }
            if (f.submit !== undefined) lines.push("", `- [ ${plain(f.submit)} ]`);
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
    const pictureProblems = new Set();
    const u = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
    for (const f of forms) {
        const where = `${f.test ?? "?"} / ${plain(f.title).slice(0, 48)}`;
        const hasBody = f.kind === "action" || f.kind === "message";
        // the body with its picture rows collapsed: a picture glyph left over sits on a line with other text
        const body = hasBody ? collapsePictureText(plain(f.body)) : "";
        for (const ch of body) {
            if (ch === "\n" || pixelOk(ch)) continue;
            if (isPictureChar(ch)) pictureProblems.add(`${where}: picture glyphs (${u(ch)}) on a line with other text`);
            else glyphs.add(`${ch} ${u(ch)}`);
        }
        const others = [f.title, f.b1, f.b2, f.submit, ...(f.buttons ?? []).map((b) => b.text), ...(f.fields ?? []).flatMap((fl) => [fl.label, fl.placeholder, ...(fl.items ?? [])])];
        for (const t of others) {
            for (const ch of plain(t)) {
                if (ch === "\n" || pixelOk(ch)) continue;
                if (isPictureChar(ch)) pictureProblems.add(`${where}: picture glyphs (${u(ch)}) outside a form body`);
                else glyphs.add(`${ch} ${u(ch)}`);
            }
        }
        // a picture page: its width's marker title and nothing but the picture in its body (spec §9, RP ui/server_form.json)
        const title = render(f.title);
        const fineTitle = title.startsWith(FINE_MARKER);
        const titleWidth = Object.entries(PICTURE_MARKERS).find(([, mk]) => title.startsWith(mk))?.[0];
        let pics = 0, text = 0;
        for (const l of body.split("\n")) {
            const m = PLACEHOLDER.exec(l);
            if (!m) {
                if (l.trim()) text += 1;
                continue;
            }
            const kind = m[1], w = m[2];
            pics += 1;
            if (kind === "mixed") pictureProblems.add(`${where}: one picture mixes the true-colour and the v0.1 pages`);
            if (!(w in PICTURE_MARKERS)) pictureProblems.add(`${where}: a picture ${w} glyphs wide has no label pair (it would wrap in the form body)`);
            else if (titleWidth !== w) pictureProblems.add(`${where}: a picture ${w} wide under ${titleWidth ? `the ${titleWidth}-wide marker` : "no picture marker"} (${PICTURE_MARKERS[w]} draws it at its scale)`);
        }
        if (fineTitle && f.kind === "action" && text) pictureProblems.add(`${where}: text next to the picture (the marker draws the whole body at the picture's scale)`);
        if (fineTitle && f.kind === "action" && !pics) pictureProblems.add(`${where}: the picture title marker on a page without a picture`);
    }
    if (glyphs.size) {
        console.log(`render_forms: characters outside the pixel font in ${lang}: ${[...glyphs].join(", ")}`);
        failed = true;
    }
    if (pictureProblems.size) {
        console.log(`render_forms: viewer pictures in ${lang}:\n  ${[...pictureProblems].join("\n  ")}`);
        failed = true;
    }
    const longest = Math.max(...forms.flatMap((f) => (f.buttons ?? []).map((b) => plain(b.text).length)));
    const head = [
        `# Form pages as the scripted players and the bots saw them (${lang})`,
        "",
        `Generated by tests/e2e/render_forms.mjs from ${forms.length} recorded forms (${pages.length} different pages).`,
        "Formatting codes are removed; icons are vanilla texture paths; a viewer picture is one line '[picture <page> <w>x<h> #<hash>]'.",
        "Each page lists the players it was shown to.",
        `Longest button label: ${longest} characters.` + (missing.size ? `  **Missing lang keys: ${[...missing].join(", ")}**` : ""),
        "",
    ];
    const body = pages.map((p) => `---\n_${p.test} · ${[...p.shown].join(", ")}_\n\n${p.text}\n`);
    const file = join(outDir, `forms-${lang}${suffix}.md`);
    writeFileSync(file, head.join("\n") + body.join("\n"));
    console.log(`render_forms: ${file} — ${pages.length} pages, ${missing.size} missing keys`);
    if (missing.size) {
        console.log(`render_forms: missing in ${lang}: ${[...missing].join(", ")}`);
        failed = true;
    }
}
process.exit(failed || unparsable ? 1 : 0);
