// Film Camera — engine/viewer_pages.js: area C, the pages of the photo viewers (spec §7 Negatives, §9 Tiers) — pure:
// no @minecraft/server import, node:test loads it (tests/unit/engine_viewer.test.mjs). viewer_flow.js reads the
// world, renders the pictures and shows these pages; this module only decides what a page says.
//
// One page model for the four viewers — negatives (an exposed film, one frame per page), the frames of the film in a
// camera (v0.2, the camera menu's [View frames]: ENGINE.viewer.openCameraFrames), a snapshot (an item) and a Photo
// Frame's snapshot (area D's FrameView):
//   main page    the picture in the player's tier: fine (title = the picture width's marker + '§r' + caption, body = the
//                picture's glyphs and nothing else — the RP draws the whole body with two labels at the scale of its
//                width: core/glyphs.js PICTURE_SCALES, ui_codes.js PICTURE_MARKERS; a true-colour picture (a P2 or P3
//                snapshot, a developed negative) on pages E2–F4 and F6–F8, a v0.1 P1 snapshot on page F5), or text (the caption
//                card); a blank frame says 'This frame is blank', a damaged picture 'This snapshot is damaged' (a
//                negative whose store record does not decode: 'This frame is damaged') and under it 'A newer Film
//                Camera version may show it: keep it' (data this version cannot read is most likely a later version's —
//                the line keeps a child from throwing the item away), with whatever caption is
//                readable; a frame developed while the film was in the camera (CamFilm.dev, carried to the Exposed
//                Film) 'Developed'; a camera frame whose capture is still running 'Being exposed…' with [Look again]
//                (a form can't refresh itself: the button builds the page anew — the negative once it is stored).
//   details      the caption card (photographer, day, where, coordinates only while captionCoords is on, process ∙
//                mode ∙ zoom, in the picture) + [Back].
// Buttons, the ones the reader needs most first (spec §9; retail R3: on a phone no button shows under a fine
// picture without scrolling — only the top edge of the first one): negatives and camera frames [Next] [Previous]
// [Details] [Picture: …] (+ [Darkroom Table] when opened from the table, last); a frame [Take the snapshot]
// [Details] [Picture: …]; a snapshot [Details] [Picture: …]. [Details] only where the card is not the body already
// (not in the text tier, not on a blank, damaged, developed or exposing page); an exposing page has [Look again] in
// its place (with one frame the page's only other button was [Picture: …], which rebuilt the page but switched the
// tier); [Next] / [Previous] only with more than one frame (they wrap around, so their places never move). No [Close]
// (the form's X), no colour codes on buttons.
// Titles: a snapshot (an item's or a Photo Frame's) 'Snapshot' («Снимок», the item's name), or its anvil name when it
// has one, cut to TITLE_NAME_MAX visible characters ('Frame 5/12' read like a 12-picture album, integration battery);
// a negative 'Frame 3/12 ∙ 2×' (frame ∙ zoom, with filmcam.viewer.title); a blank frame 'Frame 3/12'. The mode and the
// process are in Details (and on the snapshot's lore). Why so short: 'Frame 3/12 ∙ Full color ∙ Plain view'
// (≈ 175 GUI px) ended ≈ 7 GUI px left of the form's close X on a phone (retail R3, FINDINGS cosmetics 3 / fix 8;
// measured on shots/r3-simple-text.jpg), and the longest title with the process alone, 'Frame 12/12 ∙ Night
// enhancement' (≈ 167 GUI px), would be only ≈ 4 GUI px further from it — too close to trust unchecked on the iPad.
// 'Frame 12/12 ∙ 1.5×' is ≈ 95 GUI px; a name keeps to the same 18 characters (≈ 110 GUI px, 126 at the widest glyphs).
// Tiers: the player property filmcam:pref.tier (unset | fine | text; v0.1's simple is retired and reads as fine, like
// unset: DEFAULT_TIER, 'fine' since the retail probe R3 passed, 2026-12-13). [Picture: …] cycles fine → text → fine.

import { tr, lines } from "../text.js";
import { fineTitle } from "../core/ui_codes.js";
import { fineText, tcText, pictureScale } from "../core/glyphs.js";
import { captionLines, zoomText } from "../core/caption.js";
import { zoomFromCode } from "../core/zoom.js";

/** @typedef {"fine" | "text"} Tier */

/** The tier of a player who never chose one (spec §9 "Default tier": R3 passed on retail → fine). ONE constant. */
export const DEFAULT_TIER = /** @type {Tier} */ ("fine");
/** The [Picture: …] cycle order (v0.2: the simple tier is retired; a stored 'simple' reads as DEFAULT_TIER). */
export const TIERS = Object.freeze(/** @type {Tier[]} */ (["fine", "text"]));
/** The tier preference (ctx.prefs "tier" → player property filmcam:pref.tier). */
export const TIER_PREF = "tier";
/** At most one new render (a decode, an opening or a development) per this many ticks per player (spec §9). */
export const RENDER_GAP_TICKS = 10;
/**
 * A snapshot title's anvil name, in visible characters ('§' + the next character is a formatting code, not drawn): a
 * longer name is cut to TITLE_NAME_MAX − 1 characters + '…', as long as the longest negative title (see the header).
 */
export const TITLE_NAME_MAX = 18;
/** Render cache entries (spec §9: ≥ 12 + 2 per open viewer). */
export const CACHE_SIZE = 32;
/**
 * …and their pixels: eight 240×180 pictures (or eighteen 160×120 negatives). An entry keeps its glyph text only — 86 KB
 * of string at 240×180 —, never the codes it was built from (as much again), so the cache stays under 0.7 MB.
 */
export const CACHE_PIXELS = 8 * 240 * 180;

/** Lang keys of the viewers. */
export const KEYS = Object.freeze({
    title: "filmcam.viewer.title",                 // Frame %s/%s ∙ %s (a negative: the zoom)
    titleBlank: "filmcam.msg.viewer.title_blank",  // Frame %s/%s (a blank frame, a negative of unknown zoom)
    blank: "filmcam.msg.viewer.blank",             // This frame is blank
    damaged: "filmcam.msg.viewer.damaged",         // This snapshot is damaged
    frameDamaged: "filmcam.viewer.frame_damaged",  // This frame is damaged (a negative)
    newer: "filmcam.viewer.newer",                 // A newer Film Camera version may show it: keep it (under both 'damaged' lines)
    developed: "filmcam.viewer.developed",         // Developed (a frame developed while the film was in the camera)
    exposing: "filmcam.viewer.exposing",           // Being exposed… (a camera frame whose capture still runs)
    preparing: "filmcam.viewer.preparing",         // Preparing the negative… %s (the actionbar, after LANE_LINE_TICKS)
    opening: "filmcam.viewer.opening",             // Opening the snapshot… %s (the same for a snapshot's picture)
    allBlank: "filmcam.msg.dark.all_blank",        // All frames on this film are blank
    next: "filmcam.msg.viewer.btn.next",           // Next
    prev: "filmcam.msg.viewer.btn.prev",           // Previous
    details: "filmcam.msg.viewer.btn.details",     // Details
    take: "filmcam.msg.viewer.btn.take",           // Take the snapshot
    back: "filmcam.viewer.back",                   // Back
    again: "filmcam.viewer.again",                 // Look again (a frame still being exposed: build the page anew)
    picture: "filmcam.msg.menu.btn.picture",       // Picture: %s
    snapshot: "Snapshot",                          // the item name: the title of a snapshot without an anvil name
    exposed: "ExposedFilm",                        // the item name (the title of a film with no frames left)
    table: "DarkroomTable",                        // the item name: [Darkroom Table] back to page D1
});
/** The tier names (filmcam.tier.fine | text). */
export const TIER_KEYS = Object.freeze({ fine: "filmcam.tier.fine", text: "filmcam.tier.text" });

/**
 * @typedef {"next" | "prev" | "details" | "picture" | "take" | "back" | "table" | "again"} ButtonId
 * @typedef {{ id: ButtonId, text: any }} Button
 * @typedef {{ title: any, body: any, buttons: Button[] }} Page
 * @typedef {Object} Picture  what a viewer page shows (viewer_flow.js renders and caches it)
 * @property {string} process the process of the picture: bw | color | night | ir | negative
 * @property {Record<string, any>} [header] the frame header (captions); absent when unreadable
 * @property {Record<string, any>} [snap] a snapshot's filmcam:snap object (no title reads it any more)
 * @property {Uint16Array} [codes] w·h TC codes: only until the text is built (textOnly) — a cached picture has none
 * @property {Uint8Array} [indices] w·h DISPLAY256 indices of a v0.1 P1 snapshot (page F5): the same
 * @property {number} [w] the picture's own width: a P3 snapshot's and a new film's negative's differ from the header's
 * @property {number} [h]
 * @property {boolean} [blank] a negative whose store record is missing (spec §7)
 * @property {boolean} [damaged] the data does not decode (spec §9: the text tier + 'This snapshot is damaged')
 * @property {boolean} [developed] a frame developed while its film was in the camera (CamFilm.dev / FilmData.dev)
 * @property {boolean} [exposing] a camera frame without a store record while a capture of its roll still runs
 * @property {{ fine?: string }} [texts] the glyph body, built once per picture
 */

/** @param {unknown} t @returns {t is Tier} */
export function isTier(t) {
    return typeof t === "string" && /** @type {readonly string[]} */ (TIERS).includes(t);
}

/** The tier a stored preference stands for (unset or junk → DEFAULT_TIER). @param {unknown} raw @returns {Tier} */
export function effectiveTier(raw) {
    return isTier(raw) ? raw : DEFAULT_TIER;
}

/** The next tier of the [Picture: …] cycle. @param {unknown} t @returns {Tier} */
export function nextTier(t) {
    return TIERS[(TIERS.indexOf(effectiveTier(t)) + 1) % TIERS.length];
}

/** [Picture: Fine] (the current tier; pressing it cycles). @param {Tier} tier @returns {Button} */
export function pictureButton(tier) {
    return { id: "picture", text: tr(KEYS.picture, tr(TIER_KEYS[effectiveTier(tier)])) };
}

/** @param {"next" | "prev" | "details" | "take" | "back" | "again"} id @returns {Button} */
function button(id) {
    return { id, text: tr(KEYS[id]) };
}

/**
 * The zoom a per-frame code names ('n2' → 2), else the header's zoom, else undefined.
 * @param {string | undefined} code
 * @param {Record<string, any> | undefined} [header]
 */
export function zoomOf(code, header) {
    const z = typeof code === "string" && code.length === 2 ? zoomFromCode(code[1]) : undefined;
    if (z !== undefined) return z;
    return header && typeof header.zoom === "number" && Number.isFinite(header.zoom) ? header.zoom : undefined;
}

/**
 * An anvil name as a title: at most `max` visible characters (formatting codes kept, not counted), a longer one cut
 * to max − 1 + '…'; "" when nothing visible is left (blank, or codes only).
 * @param {string} name
 * @param {number} [max]
 */
export function shortName(name, max = TITLE_NAME_MAX) {
    const chars = Array.from(typeof name === "string" ? name.trim() : "");
    let visible = 0;
    for (let i = 0; i < chars.length; i++) {
        if (chars[i] === "§") i += 1;
        else visible += 1;
    }
    if (!visible) return "";
    if (visible <= max) return chars.join("");
    let out = "";
    for (let i = 0, n = 0; i < chars.length && n < max - 1; i++) {
        if (chars[i] === "§") {
            out += chars[i] + (chars[i + 1] ?? "");
            i += 1;
        } else {
            out += chars[i];
            n += 1;
        }
    }
    return `${out.trimEnd()}…`;
}

/**
 * A snapshot's title (an item's or a Photo Frame's): its anvil name, short (shortName), else 'Snapshot' — the item's
 * own name. Never 'Frame 3/12': that read like an album of 12 pictures. The mode and the process are in Details and on
 * the lore; a snapshot's frame number is shown nowhere now (Details and the lore never had it).
 * @param {string | undefined} [name] the item's name tag (a frame record's name)
 */
export function snapshotCaption(name) {
    const short = typeof name === "string" ? shortName(name) : "";
    return short ? { text: short } : tr(KEYS.snapshot);
}

/**
 * A negative's title: 'Frame 3/12 ∙ 2×' (the zoom from the film's per-frame code, else the record's header).
 * @param {number} i the frame index
 * @param {number} cap the film's frames
 * @param {string | undefined} code the film's per-frame code (spec §1 m: 'n2' = Night view 2×; '--' = unknown)
 * @param {Record<string, any> | undefined} [header]
 */
export function negativeCaption(i, cap, code, header) {
    const z = zoomOf(code, header);
    return z === undefined ? blankCaption(i, cap) : tr(KEYS.title, String(i + 1), String(cap), zoomText(z));
}

/** A blank frame's title: 'Frame 3/12'. @param {number} i @param {number} cap */
export function blankCaption(i, cap) {
    return tr(KEYS.titleBlank, String(i + 1), String(cap));
}

/**
 * The glyph body of a picture in the fine tier (h lines of w glyphs: TC codes on pages E2–F4 and F6–F8, v0.1 indices
 * on page F5), built once and kept on the picture. "" in the text tier, without a picture, or for a width the RP has no
 * label pair for (core/glyphs.js PICTURE_SCALES: the page then shows the caption card).
 * @param {Picture} pic
 * @param {Tier} tier
 * @returns {string}
 */
export function pictureText(pic, tier) {
    if (tier === "text" || !pic.w || !pic.h || pictureScale(pic.w) === undefined) return "";
    if (pic.texts?.fine !== undefined) return pic.texts.fine;
    if (!pic.codes && !pic.indices) return "";
    const fine = pic.codes ? tcText(pic.codes, pic.w, pic.h) : fineText(/** @type {Uint8Array} */ (pic.indices), pic.w, pic.h);
    pic.texts = { fine };
    return fine;
}

/** The picture with its glyph text built and what the text was built from let go (what the render cache keeps). @param {Picture} pic */
export function textOnly(pic) {
    pictureText(pic, "fine");
    delete pic.codes;
    delete pic.indices;
    return pic;
}

/** What a picture weighs in the render cache: its pixels, once its text is built (a header alone weighs nothing). @param {Picture} pic */
export function pixelsOf(pic) {
    return pic.texts?.fine ? (pic.w ?? 0) * (pic.h ?? 0) : 0;
}

/** @param {Picture | undefined} pic */
const readable = (pic) => !!pic && !pic.blank && !pic.damaged && !pic.developed && !pic.exposing && !!pic.header;

/**
 * The caption card's lines (spec §9 text tier / Details): an anvil name first when the snapshot has one.
 * @param {Picture} pic @param {unknown} settings the world settings at viewing time (captionCoords) @param {string} [name]
 * @returns {any[]}
 */
function cardLines(pic, settings, name) {
    const out = [];
    if (typeof name === "string" && name.length) out.push({ text: name });
    if (pic.header) out.push(...captionLines(pic.header, { process: pic.process, settings }));
    return out;
}

/**
 * The main page of a viewer.
 * @param {{
 *   kind: "negative" | "camera" | "snapshot" | "frame", tier: Tier, caption: any, pic: Picture | undefined,
 *   settings?: unknown, count?: number, canTake?: boolean, table?: boolean, name?: string,
 * }} m caption: the title without the picture marker (snapshotCaption / negativeCaption / blankCaption); count: the
 *   frames a negatives or camera viewer pages through; canTake: a frame viewer's [Take the snapshot]; table: opened
 *   from the darkroom
 * @returns {Page}
 */
export function mainPage(m) {
    const pic = m.pic;
    const tier = effectiveTier(m.tier);
    const film = m.kind === "negative" || m.kind === "camera";
    /** @type {Button[]} */
    const buttons = [];
    if (m.kind === "frame" && m.canTake) buttons.push(button("take"));
    if (film && (m.count ?? 0) > 1) buttons.push(button("next"), button("prev"));
    const ok = readable(pic);
    if (ok && tier !== "text") buttons.push(button("details"));
    if (film && pic?.exposing) buttons.push(button("again")); // the way forward: the negative once the frame is stored
    buttons.push(pictureButton(tier));
    if (m.table) buttons.push({ id: "table", text: tr(KEYS.table) });

    if (!pic || pic.blank) return { title: m.caption, body: tr(KEYS.blank), buttons };
    if (pic.developed) return { title: m.caption, body: tr(KEYS.developed), buttons };
    if (pic.exposing) return { title: m.caption, body: tr(KEYS.exposing), buttons };
    if (pic.damaged || !pic.header) {
        const what = tr(film ? KEYS.frameDamaged : KEYS.damaged);
        return { title: m.caption, body: lines(what, tr(KEYS.newer), ...cardLines(pic, m.settings)), buttons };
    }
    const glyphs = pictureText(pic, tier);
    if (glyphs) return { title: fineTitle(m.caption, false, /** @type {number} */ (pic.w)), body: glyphs, buttons };
    return { title: m.caption, body: lines(...cardLines(pic, m.settings, m.name)), buttons };
}

/**
 * The Details page: the caption card and [Back].
 * @param {{ caption: any, pic: Picture, settings?: unknown, name?: string }} m
 * @returns {Page}
 */
export function detailsPage(m) {
    return { title: m.caption, body: lines(...cardLines(m.pic, m.settings, m.name)), buttons: [button("back")] };
}

/**
 * The page of a film with no frames left to show (fr empty: every frame was developed from a copy).
 * @param {boolean} table opened from the darkroom
 * @returns {Page}
 */
export function emptyFilmPage(table) {
    return { title: tr(KEYS.exposed), body: tr(KEYS.allBlank), buttons: table ? [{ id: "table", text: tr(KEYS.table) }] : [] };
}

/** FNV-1a over UTF-16 code units (a cache key part, not a security hash). @param {string} s */
export function hash32(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
}

/**
 * The render-cache key of a snapshot picture: its data's own digest (two snapshots with one identity — copies of a
 * roll developed the same day in different processes — never share an entry).
 * @param {string} snapJson @param {string} pic
 */
export function snapshotKey(snapJson, pic) {
    return `s|${hash32(snapJson)}|${pic.length}|${hash32(pic)}`;
}

/** The render-cache key of a negative (a store record never changes; it is only deleted). @param {string} roll @param {number} i */
export function negativeKey(roll, i) {
    return `n|${roll}|${i}`;
}

/**
 * The frames a film viewer pages through: the frames still to develop and the ones developed in the camera (marked
 * 'Developed'), in frame order, each once.
 * @param {readonly number[]} fr frames still to develop (an Exposed Film's fr, or a camera's shot frames)
 * @param {readonly number[]} [dev] developed in the camera (CamFilm.dev / FilmData.dev)
 * @returns {number[]}
 */
export function filmPages(fr, dev = []) {
    return [...new Set([...fr, ...dev])].filter((i) => Number.isInteger(i) && i >= 0).sort((a, b) => a - b);
}

/**
 * A small LRU map (the render cache): at most `cap` entries that weigh at most `room` together — the entry just set
 * always stays, even one heavier than the room.
 * @template V
 * @param {number} cap
 * @param {number} [room]
 * @param {(v: V) => number} [weigh] an entry's weight, read once when it is set
 */
export function createLru(cap, room = Infinity, weigh = () => 0) {
    /** @type {Map<string, { v: V, weight: number }>} */
    const m = new Map();
    let sum = 0;
    /** @param {string} k */
    const drop = (k) => {
        const e = m.get(k);
        if (e === undefined) return;
        sum -= e.weight;
        m.delete(k);
    };
    return {
        /** @param {string} k @returns {V | undefined} */
        get(k) {
            const e = m.get(k);
            if (e === undefined) return undefined;
            m.delete(k);
            m.set(k, e);
            return e.v;
        },
        /** @param {string} k @param {V} v */
        set(k, v) {
            drop(k);
            const weight = weigh(v);
            m.set(k, { v, weight });
            sum += weight;
            while (m.size > 1 && (m.size > cap || sum > room)) drop(/** @type {string} */ (m.keys().next().value));
        },
        /** @param {string} k */
        delete(k) {
            drop(k);
        },
        get size() {
            return m.size;
        },
        get weight() {
            return sum;
        },
        clear() {
            m.clear();
            sum = 0;
        },
    };
}
