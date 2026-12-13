// The E2E form report (tests/e2e/render_forms.mjs) and the picture digest it shares with the harness
// (tests/e2e/scripts/e2e_picture.js): viewer pictures (spec §9) must pass as placeholders, in the right place only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { collapsePictureText, digestPictures, hash32, isPictureChar, PLACEHOLDER } from "../e2e/scripts/e2e_picture.js";
import { fineText, simpleText } from "../../src/behavior_pack/scripts/core/glyphs.js";
import { fineTitle, FINE_MARKER } from "../../src/behavior_pack/scripts/core/ui_codes.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RENDER = join(ROOT, "tests/e2e/render_forms.mjs");
const fine = () => fineText(Array.from({ length: 80 * 60 }, (_, i) => (i * 7) % 256), 80, 60);
const simple = () => simpleText(Array.from({ length: 36 * 14 }, (_, i) => (i * 13) % 256), 36);

test("collapsePictureText: a fine 80×60 and a simple 36×14 picture become one placeholder line each; other lines stay", () => {
    const f = collapsePictureText(fine());
    const [line, trailing] = f.split("\n");
    const m = PLACEHOLDER.exec(line);
    assert.ok(m, line);
    assert.deepEqual(m.slice(1, 4), ["fine", "80", "60"]);
    assert.equal(trailing, " ", "the picture's trailing line (core/glyphs.js TRAILING_LINE) is kept");
    assert.equal(m[4], hash32(fine().split("\n").slice(0, 60).join("\n")));
    const s = collapsePictureText(`Caption\n${simple()}`);
    assert.match(s, /^Caption\n\[picture simple 36x14 #[0-9a-f]{8}\]\n $/);
    assert.equal(collapsePictureText("plain text ∙ 1×"), "plain text ∙ 1×", "no picture: the same string");
    const mixedLine = `Frame `;
    assert.equal(collapsePictureText(mixedLine), mixedLine, "a glyph on a text line is not a picture row (render_forms reports it)");
    assert.match(collapsePictureText(""), /^\[picture mixed 2x1 /);
    assert.ok(isPictureChar("") && isPictureChar("") && !isPictureChar("") && !isPictureChar(""));
});

test("digestPictures: a deep copy with pictures collapsed; engine objects untouched; cycles stay cycles; ~15 KB → a short line", () => {
    const body = fine();
    const rec = { kind: "action", title: fineTitle("Frame 1/3"), body: { rawtext: [{ text: body }] }, buttons: [{ text: { translate: "x" }, icon: undefined }] };
    const d = digestPictures(rec);
    assert.notEqual(d, rec);
    assert.equal(rec.body.rawtext[0].text, body, "the original keeps the real body");
    assert.match(d.body.rawtext[0].text, /^\[picture fine 80x60 #[0-9a-f]{8}\]\n $/);
    assert.deepEqual(d.title, rec.title);
    assert.ok(Buffer.byteLength(JSON.stringify(rec)) > 14000 && JSON.stringify(d).length < 300, JSON.stringify(d).length);
    class Thing { constructor() { this.text = body; } }
    const t = new Thing();
    assert.equal(digestPictures({ t }).t, t, "non-plain objects are returned as they are");
    const cyc = { a: 1 };
    cyc.self = cyc;
    const dc = digestPictures(cyc);
    assert.equal(dc.self, dc);
    assert.equal(digestPictures(5), 5);
    assert.equal(digestPictures(null), null);
    // BDS hands out arrays that pass Array.isArray but are not iterable (BlockStateType.validValues, E2E 2026-12-13)
    const native = [0, 1, 2, 3, 4];
    native[Symbol.iterator] = undefined;
    assert.throws(() => { for (const _ of native) { /* */ } }, TypeError);
    assert.deepEqual(digestPictures({ v: native }), { v: [0, 1, 2, 3, 4] });
});

/** Run render_forms over FILMCAM_E2E form lines; returns { status, out, dir }. */
function render(forms, suffix) {
    const dir = mkdtempSync(join(tmpdir(), "filmcam-forms-"));
    const vanilla = join(dir, "vanilla");
    const log = forms.map((f) => `[2026-12-13 01:00:00:000 WARN] [Scripting] FILMCAM_E2E ${JSON.stringify({ test: "unit: forms", form: f })}`).join("\n");
    writeFileSync(join(dir, "e2e.log"), log + "\n");
    const args = [RENDER, join(dir, "e2e.log"), vanilla, dir];
    if (suffix !== undefined) args.push(suffix);
    const r = spawnSync(process.execPath, args, { encoding: "utf8" });
    return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? ""), dir };
}
const viewerTitle = { translate: "filmcam.msg.viewer.title", with: { rawtext: [{ text: "1" }, { text: "3" }, { translate: "filmcam.mode.plain" }, { text: "1×" }] } };
const buttons = [{ text: { translate: "filmcam.msg.viewer.btn.next" } }, { text: { translate: "filmcam.msg.viewer.btn.details" } }];

test("render_forms: the fine and the simple viewer pass, with their pictures as placeholders in the report; a suffix names the files", () => {
    const fineForm = { kind: "action", player: "sim", title: fineTitle(viewerTitle), body: { rawtext: [{ text: fine() }] }, buttons };
    const simpleForm = { kind: "action", player: "sim", title: viewerTitle, body: simple(), buttons };
    const r = render([fineForm, simpleForm], "-nocheats");
    try {
        assert.equal(r.status, 0, r.out);
        const md = readFileSync(join(r.dir, "forms-en_US-nocheats.md"), "utf8");
        assert.match(md, /> \[picture fine 80x60 #[0-9a-f]{8}\]/);
        assert.match(md, /> \[picture simple 36x14 #[0-9a-f]{8}\]/);
        assert.ok(!/[-]/.test(md), "no glyph reaches the report");
        assert.ok(existsSync(join(r.dir, "forms-ru_RU-nocheats.md")) && !existsSync(join(r.dir, "forms-en_US.md")));
    } finally {
        rmSync(r.dir, { recursive: true, force: true });
    }
});

test("render_forms: picture glyphs in the wrong place fail the run", () => {
    const cases = [
        ["a fine picture without the fine title marker", { kind: "action", title: viewerTitle, body: fine(), buttons }, /without the title marker/],
        ["text next to the fine picture", { kind: "action", title: fineTitle(viewerTitle), body: `Caption\n${fine()}`, buttons }, /text next to the fine picture/],
        ["the marker on a page without a picture", { kind: "action", title: FINE_MARKER, body: { translate: "filmcam.msg.viewer.damaged" }, buttons }, /without a fine picture/],
        ["a glyph in a button", { kind: "action", title: viewerTitle, body: simple(), buttons: [{ text: "" }] }, /outside a form body/],
        ["a glyph on a text line", { kind: "action", title: viewerTitle, body: "Frame ", buttons }, /on a line with other text/],
        ["simple rows wider than the body", { kind: "action", title: viewerTitle, body: simpleText(Array(41 * 2).fill(1), 41), buttons }, /wrap in the form body/],
        ["an ordinary non-pixel glyph still fails", { kind: "action", title: viewerTitle, body: "→ next", buttons }, /outside the pixel font/],
    ];
    for (const [name, form, re] of cases) {
        const r = render([form]);
        try {
            assert.equal(r.status, 1, `${name}: ${r.out}`);
            assert.match(r.out, re, name);
        } finally {
            rmSync(r.dir, { recursive: true, force: true });
        }
    }
});
