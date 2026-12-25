// The E2E form report (tests/e2e/render_forms.mjs) and the picture digest it shares with the harness
// (tests/e2e/scripts/e2e_picture.js): viewer pictures (spec §9) must pass as placeholders, in the right place only.
// True-colour pictures (v0.2's pages E2–F2, v0.3's F3, F4, F6–F8) under their width's marker; v0.1 pictures (page F5)
// at 80 wide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { collapsePictureText, digestPictures, hash32, isPictureChar, PLACEHOLDER } from "../e2e/scripts/e2e_picture.js";
import { fineText, tcText } from "../../src/behavior_pack/scripts/core/glyphs.js";
import { fineTitle, FINE_MARKER, PICTURE_MARKERS } from "../../src/behavior_pack/scripts/core/ui_codes.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const RENDER = join(ROOT, "tests/e2e/render_forms.mjs");
const fine = () => fineText(Array.from({ length: 80 * 60 }, (_, i) => (i * 7) % 256), 80, 60);
const tc = (w = 160, h = 120) => tcText(Array.from({ length: w * h }, (_, i) => (i * 13) % 4352), w, h);

test("collapsePictureText: a true-colour 160×120 and a v0.1 80×60 picture become one placeholder line each; other lines stay", () => {
    const f = collapsePictureText(fine());
    const [line, trailing] = f.split("\n");
    const m = PLACEHOLDER.exec(line);
    assert.ok(m, line);
    assert.deepEqual(m.slice(1, 4), ["fine", "80", "60"]);
    assert.equal(trailing, " ", "the picture's trailing line (core/glyphs.js TRAILING_LINE) is kept");
    assert.equal(m[4], hash32(fine().split("\n").slice(0, 60).join("\n")));
    const s = collapsePictureText(`Caption\n${tc()}`);
    assert.match(s, /^Caption\n\[picture tc 160x120 #[0-9a-f]{8}\]\n $/);
    assert.equal(collapsePictureText("plain text ∙ 1×"), "plain text ∙ 1×", "no picture: the same string");
    const mixedLine = "Frame ";
    assert.equal(collapsePictureText(mixedLine), mixedLine, "a glyph on a text line is not a picture row (render_forms reports it)");
    assert.match(collapsePictureText(""), /^\[picture mixed 2x1 /);
    assert.match(collapsePictureText("\ue200\uf300\uf4ff\uf600\uf8ff"), /^\[picture tc 5x1 /, "v0.3's added colours are true colour too, on both sides of v0.1's page");
    assert.match(collapsePictureText("\uf500\uf5ff"), /^\[picture fine 2x1 /);
    assert.ok(["\ue200", "\uf2ff", "\uf300", "\uf4ff", "\uf500", "\uf5ff", "\uf600", "\uf8ff"].every(isPictureChar));
    assert.ok(!["\ue1ff", "\uf900", "A", " "].some(isPictureChar));
});

test("digestPictures: a deep copy with pictures collapsed; engine objects untouched; cycles stay cycles; ~57 KB → a short line", () => {
    const body = tc();
    const rec = { kind: "action", title: fineTitle("Frame 1/3", false, 160), body: { rawtext: [{ text: body }] }, buttons: [{ text: { translate: "x" }, icon: undefined }] };
    const d = digestPictures(rec);
    assert.notEqual(d, rec);
    assert.equal(rec.body.rawtext[0].text, body, "the original keeps the real body");
    assert.match(d.body.rawtext[0].text, /^\[picture tc 160x120 #[0-9a-f]{8}\]\n $/);
    assert.deepEqual(d.title, rec.title);
    assert.ok(Buffer.byteLength(JSON.stringify(rec)) > 57000 && JSON.stringify(d).length < 300, JSON.stringify(d).length);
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

test("render_forms: true-colour pictures at every width and a v0.1 picture pass under their markers, as placeholders; a suffix names the files", () => {
    const forms = [
        { kind: "action", player: "sim", title: fineTitle(viewerTitle), body: { rawtext: [{ text: fine() }] }, buttons },
        ...[[80, 60], [120, 90], [160, 120]].map(([w, h]) => ({ kind: "action", player: "sim", title: fineTitle(viewerTitle, false, w), body: tc(w, h), buttons })),
    ];
    const r = render(forms, "-nocheats");
    try {
        assert.equal(r.status, 0, r.out);
        const md = readFileSync(join(r.dir, "forms-en_US-nocheats.md"), "utf8");
        assert.match(md, /> \[picture fine 80x60 #[0-9a-f]{8}\]/);
        assert.match(md, /> \[picture tc 160x120 #[0-9a-f]{8}\]/);
        assert.match(md, /> \[picture tc 120x90 #[0-9a-f]{8}\]/);
        assert.ok(!/[--]/.test(md), "no glyph reaches the report");
        assert.ok(existsSync(join(r.dir, "forms-ru_RU-nocheats.md")) && !existsSync(join(r.dir, "forms-en_US.md")));
    } finally {
        rmSync(r.dir, { recursive: true, force: true });
    }
});

test("render_forms: picture glyphs in the wrong place fail the run", () => {
    const cases = [
        ["a picture without a title marker", { kind: "action", title: viewerTitle, body: tc(), buttons }, /under no picture marker/],
        ["a 160-wide picture under the 80-wide marker", { kind: "action", title: fineTitle(viewerTitle), body: tc(), buttons }, /160 wide under the 80-wide marker/],
        ["text next to the picture", { kind: "action", title: fineTitle(viewerTitle, false, 160), body: `Caption\n${tc()}`, buttons }, /text next to the picture/],
        ["the marker on a page without a picture", { kind: "action", title: PICTURE_MARKERS[160], body: { translate: "filmcam.msg.viewer.damaged" }, buttons }, /without a picture/],
        ["the bare FINE_MARKER on a page without a picture", { kind: "action", title: FINE_MARKER, body: { translate: "filmcam.msg.viewer.damaged" }, buttons }, /without a picture/],
        ["a glyph in a button", { kind: "action", title: viewerTitle, body: "Caption", buttons: [{ text: "" }] }, /outside a form body/],
        ["a glyph on a text line", { kind: "action", title: viewerTitle, body: "Frame ", buttons }, /on a line with other text/],
        ["a picture width without a label pair", { kind: "action", title: viewerTitle, body: tcText(Array(100 * 2).fill(1), 100, 2), buttons }, /100 glyphs wide has no label pair/],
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
