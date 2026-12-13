// tests/unit/lang_args.mjs — the %s-count check that the engine_*.test.mjs fakes run on every message, status line,
// progress line and form they record (review R8). Run: node --test tests/unit/lang_args.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRaw, checkKeyArgs, checkForm, assertLangArgs, argc } from "./lang_args.mjs";

test("argc counts the placeholders of a lang value", () => {
    assert.equal(argc("%s: look through the viewfinder"), 1);
    assert.equal(argc("Frame %s ∙ %s ∙ %s"), 3);
    assert.equal(argc("no placeholder, 40% done"), 0);
});

test("messages of ours with their %s count pass: nested arguments, string `with` lists, forms; vanilla keys are skipped", () => {
    checkKeyArgs("filmcam.msg.item.camera", [{ translate: "FilmCamera" }]);
    checkKeyArgs("filmcam.msg.film.none");
    checkRaw({
        rawtext: [{ text: "x" }, {
            translate: "filmcam.msg.vf.status",
            with: { rawtext: [{ text: "3" }, { text: "12" }, { translate: "filmcam.mode.night" }, { text: "2×" }] },
        }],
    });
    checkRaw({ translate: "filmcam.msg.film.loaded", with: ["12"] });
    checkRaw({ translate: "action.interact.read" }); // vanilla: not in our lang, skipped
    checkRaw("plain text");
    checkForm({
        title: { translate: "filmcam.msg.menu.title" }, body: "a body",
        buttons: [{ text: { translate: "filmcam.msg.menu.btn.mode", with: { rawtext: [{ translate: "filmcam.mode.plain" }] } } }],
        fields: [{ label: { translate: "filmcam.msg.dark.choice" }, items: [{ translate: "filmcam.process.bw" }] }],
    });
    assertLangArgs();
});

test("wrong counts (also nested and in forms), unknown filmcam keys and a malformed `with` are reported, then cleared", () => {
    checkKeyArgs("filmcam.msg.item.camera", []); // 1 %s, no argument
    checkRaw({ translate: "filmcam.msg.shot.done", with: { rawtext: [{ text: "1" }, { text: "2" }] } }); // 1 %s, two
    checkRaw({ translate: "filmcam.msg.vf.status", with: { rawtext: [{ translate: "filmcam.msg.film.loaded" }] } }); // 4 %s, one; the nested one lacks its own
    checkRaw({ translate: "filmcam.msg.no_such_key" });
    checkRaw({ translate: "filmcam.msg.shot.done", with: { text: "1" } });
    checkForm({ buttons: [{ text: { translate: "filmcam.msg.menu.btn.zoom" } }], fields: [{ label: { translate: "filmcam.msg.dark.frame", with: ["1"] } }] }, "test form");
    /** @type {string[]} */
    let reported = [];
    assert.throws(() => assertLangArgs(), (e) => {
        reported = /** @type {any} */ (e).actual;
        return Array.isArray(reported);
    });
    assert.equal(reported.length, 8, reported.join("\n"));
    for (const k of ["filmcam.msg.item.camera takes 1", "filmcam.msg.shot.done takes 1", "filmcam.msg.vf.status takes 4", "filmcam.msg.film.loaded takes 1",
        "filmcam.msg.no_such_key is not in en_US.lang", "'with' is neither", "test form.button: filmcam.msg.menu.btn.zoom takes 1", "test form.field: filmcam.msg.dark.frame takes 3"]) {
        assert.ok(reported.some((r) => r.includes(k)), `${k} reported`);
    }
    assertLangArgs(); // the list was cleared
});
