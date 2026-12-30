// Camera Handbook page model — pure (no Minecraft imports), unit-tested in tests/unit/guide_content.test.mjs.
// Spec §11 (Camera Handbook), §13 (texts), §3 (controls); the Prank Chest guide_content.js pattern.
//
// Pages are data: a title, at most MAX_LINES body lines and buttons, all RawMessages built from lang keys
// (the texts live in the RP lang files). engine/book.js turns a page into an ActionForm (title + body +
// buttons only) and follows each button's `go`.
//
// Nothing the code decides is written into a lang text: the zoom ladder, the modes, the frames per roll, each
// photographer's room in the film store, the darkroom's costs and 'As shot' mapping, the picture tiers and — v0.2 —
// how many frames may be finishing at once, the thermal view's range through walls and whether a creative flyer may
// raise the camera come in through GuideRules from the tables and rules the code itself uses (engine/book_flow.js
// passes zoomLadder(), the darkroom cost table, core/queue.js PLAYER_CAPTURES_MAX, core/thermal.js XRAY_*, …), and
// the control lines come from CONTROLS, so the handbook can't drift from the game.
//
// v0.2 (owner wishes 2026-12-13; docs/v0.2-PLAN.md): the camera chapter tells the instant shutter (the frame finishes in
// the background), the raise while flying in Creative, the camera menu's [View frames] and the thermal view through
// walls; the film chapter the negatives of a film still in the camera; the darkroom chapter the table with the camera
// in hand (the film stays in the camera); the Simple picture tier is retired (Fine and Text).
//
// Lang keys are written out in full below (lower case, so tests/unit/lang.test.mjs finds every one);
// KEY_ARGS gives the number of %s each takes. English drafts are in the comments, for the lang files.

import { tr, cat, lines, BULLET, ARROW, NBSP } from "../text.js";
import { FEATURES, listedOptions, optionLine, settingsLangKeys, validValue } from "./settings.js";

/** A page body has at most this many lines (spec §11). */
export const MAX_LINES = 6;

/** Vanilla keys the handbook uses (in the game's own lang files, not ours). */
export const VANILLA_KEYS = Object.freeze({
    sneak: "hudScreen.tooltip.basic.sneak", // Sneak / «Красться» (1.26.30.5, 1.26.70.3)
    jump: "hudScreen.tooltip.basic.jump",   // Jump / «Прыжок»
    cancel: "gui.cancel",                   // Cancel / «Отмена»
});

/** The handbook's item name key (spec §1) doubles as the main page's title. */
export const HANDBOOK_NAME_KEY = "CameraHandbook";

/**
 * Every lang key of ours the handbook can produce → the number of %s it takes.
 * @type {Readonly<Record<string, number>>}
 */
export const KEY_ARGS = Object.freeze({
    // main page and navigation
    "filmcam.book.intro": 0,            // How the Film Camera works. Pick a chapter.
    "filmcam.book.camera": 0,           // The camera
    "filmcam.book.film": 0,             // Film and negatives
    "filmcam.book.darkroom": 0,         // Darkroom
    "filmcam.book.snapshots": 0,        // Snapshots and frames
    "filmcam.book.settings": 0,         // Film Camera settings
    "filmcam.book.page": 3,             // %s ∙ %s/%s   (chapter, page, pages: the form title)
    "filmcam.book.next": 0,             // Next
    "filmcam.book.back": 0,             // Back
    "filmcam.book.other_controls": 0,   // Other controls
    // controls (spec §3); the reader's input kind comes first
    "filmcam.guide.ctl.header": 1,      // Controls: %s
    "filmcam.guide.kind.touch": 0,      // Touch
    "filmcam.guide.kind.keyboard": 0,   // Keyboard and mouse
    "filmcam.guide.kind.controller": 0, // Controller
    "filmcam.guide.act.shoot": 1,       // Raise and take a picture: %s
    "filmcam.guide.act.zoom": 1,        // Zoom in and out: %s
    "filmcam.guide.act.mode": 1,        // Change the mode: %s
    "filmcam.guide.act.lower": 1,       // Lower: %s
    "filmcam.guide.act.menu": 1,        // Camera menu (camera lowered): %s
    "filmcam.guide.ctl.either": 2,      // %s or %s   (vanilla Jump, Sneak on touch; Sneak, Jump on a controller)
    "filmcam.guide.ctl.touch.shoot": 0, // the Aim / Shoot button
    "filmcam.guide.ctl.touch.zoom": 0,  // joystick forward / back
    "filmcam.guide.ctl.touch.mode": 0,  // joystick left / right
    "filmcam.guide.ctl.touch.menu": 1,  // %s, then Aim / Shoot
    "filmcam.guide.ctl.touch.look": 0,  // the Look button, or a tap on a block   (the film and snapshots have only Look)
    "filmcam.guide.ctl.keyboard.shoot": 0, // right click
    "filmcam.guide.ctl.keyboard.zoom": 0,  // W / S
    "filmcam.guide.ctl.keyboard.mode": 0,  // A / D
    "filmcam.guide.ctl.keyboard.lower": 0, // Shift or Space
    "filmcam.guide.ctl.keyboard.menu": 0,  // Shift + right click
    "filmcam.guide.ctl.keyboard.look": 0,  // right click
    "filmcam.guide.ctl.controller.shoot": 0, // Use
    "filmcam.guide.ctl.controller.zoom": 0,  // left stick up / down
    "filmcam.guide.ctl.controller.mode": 0,  // left stick left / right
    "filmcam.guide.ctl.controller.menu": 1,  // %s + Use
    "filmcam.guide.ctl.controller.look": 0,  // Use
    // the camera
    "filmcam.guide.camera.craft": 0,    // Craft it from iron ingots, redstone and a glass pane
    "filmcam.guide.camera.still": 0,    // Stand still to raise it: moving lowers it again
    "filmcam.guide.camera.fly": 0,      // Creative mode: you can raise it while flying too ∙ stop in the air first
    "filmcam.guide.camera.zoom": 1,     // Zoom: %s
    "filmcam.guide.camera.modes": 1,    // Modes: %s
    "filmcam.guide.camera.nofilm": 0,   // Without film it is binoculars, night vision and a thermal viewer
    "filmcam.guide.camera.lowered": 0,  // Getting hurt or switching items lowers it too
    "filmcam.guide.camera.menu": 0,     // The camera menu: view frames, eject the film, the mode, the picture, help
    "filmcam.guide.camera.instant": 0,  // The shutter is instant: the frame finishes by itself while you keep shooting
    "filmcam.guide.camera.pending": 1,  // Frames finishing at a time: up to %s ∙ with more the camera is busy for a moment
    "filmcam.guide.camera.far": 0,      // Far land depends on the render distance and on what has loaded: stand still for a moment first
    "filmcam.guide.camera.shutter": 0,  // After a click the film winds on ∙ players nearby hear the shutter
    // the thermal view (GuideRules.thermal: core/thermal.js XRAY_SPAN, XRAY_RANGE, XRAY_PLAYERS)
    "filmcam.guide.camera.thermal": 0,  // Thermal view: mobs and players glow, far ones as one spot
    "filmcam.guide.camera.xray": 2,     // It sees them through walls: thickness up to %s, distance up to %s (in blocks)
    "filmcam.guide.camera.xray_sneak": 0, // While sneaking you do not show through walls
    "filmcam.guide.camera.xray_never": 0, // Players do not show through walls
    "filmcam.guide.camera.water": 0,    // Water counts as a wall: deep water hides them   (the same limits: a mob under a little water still shows)
    // the camera's build fallbacks (GuideRules.menuZoom = the R5 menu zoom, GuideRules.sneakShoots = the R1 Sneak shutter)
    "filmcam.book.menu_zoom": 0,        // The camera menu: view frames, eject the film, the mode, the zoom, the picture, help
    "filmcam.book.menu_keeps": 0,       // The mode and zoom chosen in the menu are used at the next raise
    "filmcam.book.ctl.or_menu": 1,      // %s, or the camera menu   (the mode line always; the zoom line with menuZoom)
    "filmcam.book.ctl.touch.shoot_sneak": 1,      // the Aim / Shoot button raises, %s takes the picture and lowers
    "filmcam.book.ctl.keyboard.shoot_sneak": 0,   // right click; Shift takes the picture and lowers
    "filmcam.book.ctl.controller.shoot_sneak": 1, // Use; %s takes the picture and lowers
    "filmcam.book.ctl.keyboard.space": 0,         // Space
    // film and negatives
    "filmcam.guide.film.load": 0,       // Keep a Film Roll in your inventory: the first shot loads it
    "filmcam.guide.film.frames": 1,     // Frames per roll: %s
    "filmcam.guide.film.finished": 0,   // A finished roll comes out as an Exposed Film
    "filmcam.guide.film.eject": 0,      // Camera menu: Eject film (unshot frames are lost)
    "filmcam.guide.film.full": 0,       // Inventory full: the camera keeps the roll until there is room
    "filmcam.guide.film.creative": 0,   // Creative mode: film is never used up
    "filmcam.guide.film.negatives": 1,  // Negatives: %s while holding the Exposed Film
    "filmcam.guide.film.cam_frames": 1, // Film still in the camera: %s in the camera menu   (the menu's own button label)
    "filmcam.guide.film.anyone": 0,     // Anyone holding the film can view and develop it
    "filmcam.guide.film.store": 1,      // Undeveloped film is kept in the world ∙ room for rolls per player: %s
    "filmcam.guide.film.free": 0,       // When it is full, develop film to free room for new shots
    "filmcam.guide.film.blank": 0,      // A blank frame has no picture any more (lost or already developed): it costs nothing
    // darkroom
    "filmcam.guide.dark.table": 0,      // Tap a Darkroom Table while you carry an Exposed Film
    "filmcam.guide.dark.camera": 0,     // Or with the camera in hand: its frames are developed, the film stays in it — keep shooting
    "filmcam.guide.dark.as_shot": 0,    // As shot: every frame gets the process of its mode
    "filmcam.guide.dark.change": 0,     // Change process or frames: another process, or skip frames
    "filmcam.guide.dark.portion": 1,    // Frames per portion: %s ∙ one portion costs:   (the cost lines follow it)
    "filmcam.guide.dark.cost": 2,       // %s: %s   (process, ingredients)
    "filmcam.guide.dark.creative": 0,   // Creative mode: developing is free
    "filmcam.guide.dark.night_dev": 0,  // Night Developer ×3: glass bottle, glow ink sac, golden carrot
    "filmcam.guide.dark.ir_dev": 0,     // Infrared Developer ×3: glass bottle, blaze powder, redstone
    "filmcam.guide.dark.room": 0,       // Snapshots don't stack: you develop as many as you have free slots
    "filmcam.guide.dark.rest": 0,       // The other frames stay on the film
    "filmcam.guide.dark.blank": 0,      // Blank frames are never charged
    "filmcam.msg.dark.or": 2,           // %s or %s   (the darkroom page's own key, spec §13)
    // snapshots and frames
    "filmcam.guide.snap.view": 1,       // See a snapshot: %s while holding it
    "filmcam.guide.snap.tiers": 1,      // Picture: %s — switch it in any viewer   (not ∙: it joins the tier names)
    "filmcam.guide.snap.give": 0,       // Snapshots can be given away and kept in chests
    "filmcam.guide.snap.final": 0,      // A snapshot never fades
    "filmcam.guide.snap.hang": 0,       // Tap an empty Photo Frame with a snapshot in hand to hang it
    "filmcam.guide.snap.take": 0,       // Tap a full frame to see the picture or take the snapshot
    "filmcam.guide.snap.anyone": 0,     // Anyone may take a snapshot down
    "filmcam.guide.snap.adventure": 0,  // Adventure mode: frames are view-only
    "filmcam.guide.snap.wall": 0,       // A frame whose wall is gone drops with its snapshot
    "filmcam.guide.snap.vframe_icon": 0,    // Item frames show only a snapshot's icon
    "filmcam.guide.snap.vframe_refused": 0, // Item frames don't take exposed film or a camera with frames
    "filmcam.guide.snap.store_refused": 0,  // Decorated pots, shelves, armor stands and allays don't take them either
    // settings page (option labels and value words: settings.js)
    "filmcam.settings.only_ops": 0,     // Only operators can change these.
    "filmcam.settings.capture_load_hint": 0, // Light: frames and snapshots are ready later and photos have no far land, the game stays smoother   (after the value)
    "filmcam.settings.reset": 0,        // Reset to defaults
    "filmcam.settings.reset_body": 0,   // Reset every Film Camera setting of this world?
    "filmcam.settings.reset_done": 0,   // Film Camera settings reset to defaults
    // labels shared with the rest of the add-on (spec §13)
    "filmcam.mode.plain": 0,            // Plain view
    "filmcam.mode.night": 0,            // Night view
    "filmcam.mode.thermal": 0,          // Thermal view
    "filmcam.process.bw": 0,            // Black & White
    "filmcam.process.color": 0,         // Full color (en_GB: Full colour)
    "filmcam.process.night": 0,         // Night enhancement
    "filmcam.process.ir": 0,            // Infrared
    "filmcam.tier.fine": 0,             // Fine
    "filmcam.tier.text": 0,             // Text
    "filmcam.vf.menu_frames": 0,        // View frames (the camera menu's button, area T: named in the film chapter)
    CameraHandbook: 0,                  // Camera Handbook (the item name)
});

export const MODE_KEYS = Object.freeze({ plain: "filmcam.mode.plain", night: "filmcam.mode.night", thermal: "filmcam.mode.thermal" });
export const PROCESS_KEYS = Object.freeze({ bw: "filmcam.process.bw", color: "filmcam.process.color", night: "filmcam.process.night", ir: "filmcam.process.ir" });
/**
 * The picture tiers the viewers offer (engine/viewer_pages.js TIERS). v0.2: v0.1's Simple tier is retired — a stored
 * 'simple' preference reads as Fine — so the handbook never lists it (its lang line is gone too).
 */
export const TIER_KEYS = Object.freeze({ fine: "filmcam.tier.fine", text: "filmcam.tier.text" });
/** The camera menu's [View frames] button (engine/vf_engine.js): the film chapter names it by its own label. */
export const MENU_FRAMES_KEY = "filmcam.vf.menu_frames";

/**
 * Button icons. Vanilla paths are the ones Prank Chest verified on retail; the filmcam ones must match the
 * item textures P2 generates (a missing icon only loses the picture).
 */
export const ICON = Object.freeze({
    camera: "textures/items/filmcam/camera",
    film: "textures/items/filmcam/film",
    darkroom: "textures/items/filmcam/exposed_film",
    snapshots: "textures/items/filmcam/snapshot_color",
    settings: "textures/ui/settings_glyph_color_2x",
    controls: "textures/items/book_writable",
    next: "textures/ui/arrow_right",
    back: "textures/ui/arrow_left",
    reset: "textures/ui/refresh_light",
});

// ── Input kinds and the controls table (spec §3) ──────────────────────────────

/** @typedef {"touch" | "keyboard" | "controller"} InputKind */
/** @type {readonly InputKind[]} */
export const INPUT_KINDS = Object.freeze(["touch", "keyboard", "controller"]);

/**
 * The reader's input kind from inputInfo.lastInputModeUsed (Touch | KeyboardAndMouse | Gamepad |
 * MotionController); unknown → touch (the iPad first).
 * @param {unknown} mode
 * @returns {InputKind}
 */
export function inputKindOf(mode) {
    if (mode === "KeyboardAndMouse") return "keyboard";
    if (mode === "Gamepad" || mode === "MotionController") return "controller";
    return "touch";
}

/** [Other controls]: touch → keyboard and mouse → controller → touch. @param {InputKind} kind @returns {InputKind} */
export function nextInputKind(kind) {
    const i = INPUT_KINDS.indexOf(kind);
    return INPUT_KINDS[(i + 1) % INPUT_KINDS.length];
}

/** Lang key of an input kind's name. @type {Readonly<Record<InputKind, string>>} */
export const KIND_KEYS = Object.freeze({
    touch: "filmcam.guide.kind.touch",
    keyboard: "filmcam.guide.kind.keyboard",
    controller: "filmcam.guide.kind.controller",
});

/**
 * @typedef {"sneak" | "jump"} VanillaWord
 * @typedef {{ key: string, args?: readonly VanillaWord[] }} ControlCell a lang key with vanilla words as its %s (or a
 *   VANILLA_KEYS value alone: the game's own word, e.g. Jump)
 * @typedef {"shoot" | "zoom" | "mode" | "lower" | "menu" | "look"} Action
 * @typedef {{ action: Action, touch: ControlCell, keyboard: ControlCell, controller: ControlCell }} Control
 */

/**
 * The camera chapter's first page lists these actions, each with its label key ('Lower: %s'). The Look control
 * has no line of its own: the film and snapshot chapters name it inside their sentences.
 * @type {Readonly<Partial<Record<Action, string>>>}
 */
export const ACTION_KEYS = Object.freeze({
    shoot: "filmcam.guide.act.shoot",
    zoom: "filmcam.guide.act.zoom",
    mode: "filmcam.guide.act.mode",
    lower: "filmcam.guide.act.lower",
    menu: "filmcam.guide.act.menu",
});

/**
 * One row per action, one cell per input kind (spec §3). Hints name actions, not face buttons; keys appear only
 * for the keyboard; Sneak and Jump are the game's own words. Touch lowers with 'Jump or Sneak', Jump first: the touch
 * Sneak button is a toggle a script can't clear (retail walk 2026-12-13), so a Sneak-lower leaves the reader crouched
 * and the next Aim / Shoot opens the camera menu — the in-game touch hint names Jump too. The build's fallbacks change
 * them through GuideRules (engine/book_flow.js fills them from area A's build constants): sneakShoots →
 * SNEAK_SHOOT_CONTROLS (R1), menuZoom → 'or the camera menu' on the zoom line (R5; the mode line has it in every
 * build, controlLine); GuideRules.controls replaces the table outright.
 * @type {readonly Control[]}
 */
export const CONTROLS = Object.freeze(/** @type {Control[]} */ ([
    {
        action: "shoot",
        touch: { key: "filmcam.guide.ctl.touch.shoot" },
        keyboard: { key: "filmcam.guide.ctl.keyboard.shoot" },
        controller: { key: "filmcam.guide.ctl.controller.shoot" },
    },
    {
        action: "zoom",
        touch: { key: "filmcam.guide.ctl.touch.zoom" },
        keyboard: { key: "filmcam.guide.ctl.keyboard.zoom" },
        controller: { key: "filmcam.guide.ctl.controller.zoom" },
    },
    {
        action: "mode",
        touch: { key: "filmcam.guide.ctl.touch.mode" },
        keyboard: { key: "filmcam.guide.ctl.keyboard.mode" },
        controller: { key: "filmcam.guide.ctl.controller.mode" },
    },
    {
        action: "lower",
        touch: { key: "filmcam.guide.ctl.either", args: ["jump", "sneak"] },
        keyboard: { key: "filmcam.guide.ctl.keyboard.lower" },
        controller: { key: "filmcam.guide.ctl.either", args: ["sneak", "jump"] },
    },
    {
        action: "menu",
        touch: { key: "filmcam.guide.ctl.touch.menu", args: ["sneak"] },
        keyboard: { key: "filmcam.guide.ctl.keyboard.menu" },
        controller: { key: "filmcam.guide.ctl.controller.menu", args: ["sneak"] },
    },
    {
        action: "look",
        touch: { key: "filmcam.guide.ctl.touch.look" },
        keyboard: { key: "filmcam.guide.ctl.keyboard.look" },
        controller: { key: "filmcam.guide.ctl.controller.look" },
    },
]).map((c) => Object.freeze(c)));

/**
 * The controls with the R1 fallback built in (GuideRules.sneakShoots; area A's build constant SNEAK_SHOOTS, owner
 * 2026-12-12: only if the touch Aim button hides while raised): Sneak takes the picture at the pose of that tick and
 * lowers the camera, Jump only lowers. The right click and Use still take a picture while raised.
 * @type {readonly Control[]}
 */
export const SNEAK_SHOOT_CONTROLS = Object.freeze(CONTROLS.map((c) => {
    if (c.action === "shoot") {
        return Object.freeze({
            ...c,
            touch: { key: "filmcam.book.ctl.touch.shoot_sneak", args: /** @type {const} */ (["sneak"]) },
            keyboard: { key: "filmcam.book.ctl.keyboard.shoot_sneak" },
            controller: { key: "filmcam.book.ctl.controller.shoot_sneak", args: /** @type {const} */ (["sneak"]) },
        });
    }
    if (c.action === "lower") {
        return Object.freeze({ ...c, touch: { key: VANILLA_KEYS.jump }, keyboard: { key: "filmcam.book.ctl.keyboard.space" }, controller: { key: VANILLA_KEYS.jump } });
    }
    return c;
}));

/** The camera chapter's first page lists these actions, in this order. */
export const CAMERA_PAGE_ACTIONS = Object.freeze(/** @type {Action[]} */ (["shoot", "zoom", "mode", "lower", "menu"]));

// ── Rules and context ──────────────────────────────────────────────────────────

/**
 * The tables the code uses, passed in by book.js (never copied here).
 * @typedef {{ ids: readonly string[], count: number }} CostSlot  alternatives (first preferred) × count per portion
 * @typedef {{ process: string, slots: readonly CostSlot[] }} ProcessCost
 * @typedef {{
 *   zoomSteps: readonly number[],
 *   modes: readonly string[],
 *   filmFrames: number,
 *   shareFrames: number,
 *   framesPerPortion: number,
 *   costs: readonly ProcessCost[],
 *   asShot: Readonly<Record<string, string>>,
 *   tiers: readonly string[],
 *   controls?: readonly Control[],
 *   menuZoom?: boolean,
 *   sneakShoots?: boolean,
 *   captures?: number,
 *   creativeFlight?: boolean,
 *   thermal?: ThermalRules,
 * }} GuideRules
 *   zoomSteps: the ladder the running game offers (core/zoom.js zoomLadder(telephoto on and shipped));
 *   modes: the live modes in order; filmFrames: frames per roll (12); shareFrames: FILM_SHARE_MAX (96), the
 *   undeveloped frames one photographer may keep (the shutter refuses beyond it) — the film chapter shows it as rolls
 *   (8), never the world's FILM_STORE_MAX (192 = 16 rolls, more than any one player gets);
 *   framesPerPortion / costs / asShot: the darkroom's tables; tiers: the viewer's picture tiers;
 *   controls: a controls table that replaces the built-in ones (default CONTROLS, or SNEAK_SHOOT_CONTROLS);
 *   menuZoom: the camera menu has [Zoom: …] and a raise keeps the zoom stored on the camera (the R5 fallback: area A's
 *   build constant MENU_ZOOM) — the zoom control line adds 'or the camera menu' (as the mode line always does: the
 *   menu's [Mode: …] is in every build) and the menu line names the zoom;
 *   sneakShoots: Sneak takes the picture and lowers, Jump lowers (the R1 fallback: area A's SNEAK_SHOOTS);
 *   captures (v0.2): how many frames of one player may be finishing in the background at once (core/queue.js
 *   PLAYER_CAPTURES_MAX; the next shutter answers 'Camera busy'); creativeFlight (v0.2): a player flying in Creative
 *   may raise the camera (what core/standing.js supported() answers for one); thermal (v0.2): the thermal view's rules.
 * @typedef {{ span: number, range: number, players?: "always" | "notSneaking" | "never" }} ThermalRules
 *   core/thermal.js: span = XRAY_SPAN (an obstacle at most this many blocks thick is seen through), range = XRAY_RANGE
 *   (only targets at most this far), players = XRAY_PLAYERS (players through walls: always, only when not sneaking,
 *   never; mobs always).
 * @typedef {import("./settings.js").Features} Features
 * @typedef {{
 *   rules: GuideRules,
 *   kind?: InputKind,
 *   nameOf?: (id: string) => any,
 *   values?: Record<string, any>,
 *   isAdmin?: boolean,
 *   features?: Readonly<Features>,
 * }} GuideContext
 *   kind: the controls shown first (inputKindOf(player.inputInfo.lastInputModeUsed));
 *   nameOf: item id → RawMessage of its name (book.js: {translate: ItemStack.localizationKey});
 *   values / isAdmin / features: the settings page.
 */

/**
 * @typedef {"camera" | "film" | "darkroom" | "snapshots" | "settings"} ChapterId
 * @typedef {{ to: "main" }
 *   | { to: "chapter", chapter: ChapterId, page: number, kind?: InputKind }
 *   | { to: "option", option: string }
 *   | { to: "reset" }} Go
 *   option: book.js re-checks isAdmin, then settings.stepOption(values, option); reset: a MessageForm (resetConfirm).
 * @typedef {{ id: string, label: any, icon?: string, go: Go }} PageButton
 * @typedef {{ id: string, title: any, lines: any[], buttons: PageButton[] }} Page
 */

/** The chapters in main-page order. @type {readonly { id: ChapterId, title: string, icon: string }[]} */
export const CHAPTERS = Object.freeze([
    { id: "camera", title: "filmcam.book.camera", icon: ICON.camera },
    { id: "film", title: "filmcam.book.film", icon: ICON.film },
    { id: "darkroom", title: "filmcam.book.darkroom", icon: ICON.darkroom },
    { id: "snapshots", title: "filmcam.book.snapshots", icon: ICON.snapshots },
    { id: "settings", title: "filmcam.book.settings", icon: ICON.settings },
].map((c) => Object.freeze(/** @type {{ id: ChapterId, title: string, icon: string }} */ (c))));

// ── Small builders ─────────────────────────────────────────────────────────────

/** The inline separator: U+00A0 before "∙", so a wrapped line never starts with it (it reads as a bullet; the retail walk). */
const SEP = `${NBSP}∙ `;

/** @param {readonly any[]} parts @param {string} [sep] */
function joinRaw(parts, sep = SEP) {
    /** @type {any[]} */
    const out = [];
    parts.forEach((p, i) => {
        if (i) out.push(sep);
        out.push(p);
    });
    return cat(...out);
}

/** A bulleted body line. @param {any} raw */
const item = (raw) => cat(BULLET, raw);

/** The key table's entry for an id (own properties only). @param {Record<string, string>} table @param {string} id */
const own = (table, id) => (Object.prototype.hasOwnProperty.call(table, id) ? table[id] : undefined);

/** A live mode's name. @param {string} id */
export const modeLabel = (id) => tr(own(MODE_KEYS, id) ?? `filmcam.mode.${id}`);
/** A process's name. @param {string} id */
export const processLabel = (id) => tr(own(PROCESS_KEYS, id) ?? `filmcam.process.${id}`);
/** A picture tier's name. @param {string} id */
export const tierLabel = (id) => tr(own(TIER_KEYS, id) ?? `filmcam.tier.${id}`);

/**
 * '1.5×' — the zoom factor as the viewfinder shows it (language-neutral text).
 * @param {number} z
 */
export function zoomText(z) {
    const r = Math.round(z * 100) / 100;
    return `${r}×`;
}

/** @param {(id: string) => any} [nameOf] */
const namer = (nameOf) => nameOf ?? ((id) => ({ text: id.replace(/^minecraft:/, "") }));

/**
 * 'Blue Dye or Lapis Lazuli ×1' — one cost slot (alternatives with the darkroom's own 'or' key).
 * @param {CostSlot} slot
 * @param {(id: string) => any} nameOf
 */
export function slotRaw(slot, nameOf) {
    const names = slot.ids.map((id) => nameOf(id));
    let alt = names[names.length - 1];
    for (let i = names.length - 2; i >= 0; i--) alt = tr("filmcam.msg.dark.or", names[i], alt);
    return cat(alt, `${NBSP}×${slot.count}`);
}

/**
 * 'Full color: Red Dye ×1 + Yellow Dye ×1 + Blue Dye or Lapis Lazuli ×1'.
 * @param {ProcessCost} cost
 * @param {(id: string) => any} nameOf
 */
export function costLine(cost, nameOf) {
    return tr("filmcam.guide.dark.cost", processLabel(cost.process), joinRaw(cost.slots.map((s) => slotRaw(s, nameOf)), " + "));
}

/**
 * The control for an action and input kind, with the vanilla Sneak / Jump words.
 * @param {Action} action
 * @param {InputKind} kind
 * @param {readonly Control[]} [controls]
 */
export function controlCell(action, kind, controls = CONTROLS) {
    const row = controls.find((c) => c.action === action);
    if (!row) return undefined;
    const cell = row[kind];
    return tr(cell.key, ...(cell.args ?? []).map((w) => tr(VANILLA_KEYS[w])));
}

/**
 * 'Lower: Jump or Sneak' — an action with its control for the input kind (undefined for Look, which has no line).
 * The camera menu has [Mode: …] in every build (spec §3; the next raise uses the camera's stored mode), so the mode line
 * always reads 'Change the mode: joystick left / right, or the camera menu'; the zoom line does with o.menuZoom (the R5
 * fallback: [Zoom: …] in the menu, the zoom kept for the next raise): 'Zoom in and out: …, or the camera menu'.
 * @param {Action} action
 * @param {InputKind} kind
 * @param {readonly Control[]} [controls]
 * @param {{ menuZoom?: boolean }} [o]
 */
export function controlLine(action, kind, controls = CONTROLS, o = {}) {
    const label = ACTION_KEYS[action];
    let cell = controlCell(action, kind, controls);
    if (cell && (action === "mode" || (action === "zoom" && o.menuZoom === true))) cell = tr("filmcam.book.ctl.or_menu", cell);
    return label && cell ? tr(label, cell) : undefined;
}

/**
 * Split lines into pages of at most MAX_LINES.
 * @param {any[]} ls
 * @returns {any[][]}
 */
function chunk(ls) {
    const out = [];
    for (let i = 0; i < ls.length; i += MAX_LINES) out.push(ls.slice(i, i + MAX_LINES));
    return out;
}

// ── Chapters ───────────────────────────────────────────────────────────────────

/** A count a line may show: a finite number above zero (anything else leaves the line out). @param {unknown} n @returns {n is number} */
const positive = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;

/**
 * The thermal view's lines (v0.2, owner wish 6): what glows, how far it shows through walls (both numbers from the
 * code: a wall up to XRAY_SPAN thick — core/thermal.js occluderThickness measures a wall's own thickness on every line
 * within 60° of square on to it), the players' rule, water — to core/thermal.js a wall like any other (the v0.2 walk:
 * the line-of-sight ray passes through water, so a mob in water walks the water back to its surface, waterWalk): a mob
 * under a little water still shows, under more than XRAY_SPAN blocks it is hidden. Without the rules only the two lines
 * that carry no number or rule.
 * @param {ThermalRules | undefined} t
 * @returns {any[]}
 */
export function thermalLines(t) {
    const out = [item(tr("filmcam.guide.camera.thermal"))];
    if (t && positive(t.span) && positive(t.range)) out.push(item(tr("filmcam.guide.camera.xray", String(t.span), String(t.range))));
    if (t && t.players === "notSneaking") out.push(item(tr("filmcam.guide.camera.xray_sneak")));
    else if (t && t.players === "never") out.push(item(tr("filmcam.guide.camera.xray_never")));
    out.push(item(tr("filmcam.guide.camera.water")));
    return out;
}

/** @param {GuideContext} ctx @returns {InputKind} */
const kindOf = (ctx) => (ctx.kind && INPUT_KINDS.includes(ctx.kind) ? ctx.kind : "touch");
/** @param {GuideContext} ctx */
const controlsOf = (ctx) => ctx.rules.controls ?? (ctx.rules.sneakShoots === true ? SNEAK_SHOOT_CONTROLS : CONTROLS);

/**
 * The body lines of a chapter, page by page (each ≤ MAX_LINES). The settings chapter is one page (settingsPage).
 * @param {ChapterId} chapter
 * @param {GuideContext} ctx
 * @returns {any[][]}
 */
export function chapterLines(chapter, ctx) {
    const r = ctx.rules;
    const kind = kindOf(ctx);
    const controls = controlsOf(ctx);
    const nameOf = namer(ctx.nameOf);
    const look = controlCell("look", kind, controls);
    const menuZoom = r.menuZoom === true;
    /** @type {any[][]} */
    const sections = [];
    if (chapter === "camera") {
        sections.push([
            tr("filmcam.guide.ctl.header", tr(KIND_KEYS[kind])),
            ...CAMERA_PAGE_ACTIONS.map((a) => controlLine(a, kind, controls, { menuZoom })).filter(Boolean).map(item),
        ]);
        // raising it: standing still, or (v0.2, only while the code's own rule allows it) hovering in Creative flight
        sections.push([
            item(tr("filmcam.guide.camera.craft")),
            item(tr("filmcam.guide.camera.still")),
            r.creativeFlight === true ? item(tr("filmcam.guide.camera.fly")) : undefined,
            item(tr("filmcam.guide.camera.lowered")),
            r.zoomSteps?.length ? item(tr("filmcam.guide.camera.zoom", joinRaw(r.zoomSteps.map(zoomText)))) : undefined,
            r.modes?.length ? item(tr("filmcam.guide.camera.modes", joinRaw(r.modes.map(modeLabel)))) : undefined,
        ]);
        // the shot (v0.2: instant — the frame finishes in the background, up to r.captures of them at once) and the
        // camera menu as the build has it: [Zoom: …] only with the R5 fallback (area A's MENU_ZOOM)
        sections.push([
            item(tr("filmcam.guide.camera.instant")),
            positive(r.captures) ? item(tr("filmcam.guide.camera.pending", String(r.captures))) : undefined,
            item(tr("filmcam.guide.camera.shutter")),
            item(tr("filmcam.guide.camera.far")), // v0.3
            item(tr(menuZoom ? "filmcam.book.menu_zoom" : "filmcam.guide.camera.menu")),
            menuZoom ? item(tr("filmcam.book.menu_keeps")) : undefined,
        ]);
        // without film, and the thermal view (v0.2): only while the camera has that mode
        sections.push([
            item(tr("filmcam.guide.camera.nofilm")),
            ...((r.modes ?? []).includes("thermal") ? thermalLines(r.thermal) : []),
        ]);
    } else if (chapter === "film") {
        sections.push([
            item(tr("filmcam.guide.film.load")),
            r.filmFrames > 0 ? item(tr("filmcam.guide.film.frames", String(r.filmFrames))) : undefined,
            item(tr("filmcam.guide.film.finished")),
            item(tr("filmcam.guide.film.eject")),
            item(tr("filmcam.guide.film.full")),
            item(tr("filmcam.guide.film.creative")),
        ]);
        // each photographer's room (FILM_SHARE_MAX in rolls): the shutter refuses the reader's next shot beyond it
        const rolls = r.filmFrames > 0 && r.shareFrames > 0 ? Math.floor(r.shareFrames / r.filmFrames) : 0;
        sections.push([
            look ? item(tr("filmcam.guide.film.negatives", look)) : undefined,
            item(tr("filmcam.guide.film.cam_frames", tr(MENU_FRAMES_KEY))), // v0.2: the camera menu's [View frames]
            item(tr("filmcam.guide.film.anyone")),
            rolls > 0 ? item(tr("filmcam.guide.film.store", String(rolls))) : undefined,
            item(tr("filmcam.guide.film.free")),
            item(tr("filmcam.guide.film.blank")),
        ]);
    } else if (chapter === "darkroom") {
        const asShot = r.asShot ?? {};
        // the table takes an Exposed Film or (v0.2) the camera in hand, whose film stays in it
        sections.push([
            item(tr("filmcam.guide.dark.table")),
            item(tr("filmcam.guide.dark.camera")),
            item(tr("filmcam.guide.dark.as_shot")),
            ...(r.modes ?? []).filter((m) => Object.prototype.hasOwnProperty.call(asShot, m))
                .map((m) => item(cat(modeLabel(m), ` ${ARROW} `, processLabel(asShot[m])))),
        ]);
        // costs: the header ('Frames per portion: 4 ∙ one portion costs:', only above cost lines) and the creative
        // line stay with the first and last cost page
        const costLines = (r.costs ?? []).map((c) => item(costLine(c, nameOf)));
        const all = [
            r.framesPerPortion > 0 && costLines.length ? tr("filmcam.guide.dark.portion", String(r.framesPerPortion)) : undefined,
            ...costLines,
            item(tr("filmcam.guide.dark.creative")),
        ].filter(Boolean);
        sections.push(...chunk(all));
        sections.push([
            item(tr("filmcam.guide.dark.night_dev")),
            item(tr("filmcam.guide.dark.ir_dev")),
            item(tr("filmcam.guide.dark.change")),
            item(tr("filmcam.guide.dark.room")),
            item(tr("filmcam.guide.dark.rest")),
            item(tr("filmcam.guide.dark.blank")),
        ]);
    } else if (chapter === "snapshots") {
        sections.push([
            look ? item(tr("filmcam.guide.snap.view", look)) : undefined,
            r.tiers?.length ? item(tr("filmcam.guide.snap.tiers", joinRaw(r.tiers.map(tierLabel)))) : undefined,
            item(tr("filmcam.guide.snap.give")),
            item(tr("filmcam.guide.snap.final")),
        ]);
        sections.push([
            item(tr("filmcam.guide.snap.hang")),
            item(tr("filmcam.guide.snap.take")),
            item(tr("filmcam.guide.snap.anyone")),
            item(tr("filmcam.guide.snap.adventure")),
            item(tr("filmcam.guide.snap.wall")),
        ]);
        // vanilla holders: item frames (decision 16), then the hidden stores core/press.js refuses the same way
        // (integration 2026-12-13: the sweep can't see inside them, F41/F42)
        sections.push([
            item(tr("filmcam.guide.snap.vframe_icon")),
            item(tr("filmcam.guide.snap.vframe_refused")),
            item(tr("filmcam.guide.snap.store_refused")),
        ]);
    }
    return sections.map((s) => s.filter((l) => l !== undefined)).flatMap((s) => chunk(s)).filter((s) => s.length > 0);
}

/**
 * Pages in a chapter (the settings chapter has one).
 * @param {ChapterId} chapter
 * @param {GuideContext} ctx
 */
export function pageCount(chapter, ctx) {
    return chapter === "settings" ? 1 : chapterLines(chapter, ctx).length;
}

/** @param {ChapterId} chapter */
function chapterOf(chapter) {
    return CHAPTERS.find((c) => c.id === chapter);
}

/** The main page: one intro line and a button per chapter (everyone; settings included). @returns {Page} */
export function mainPage() {
    return {
        id: "main",
        title: tr(HANDBOOK_NAME_KEY),
        lines: [tr("filmcam.book.intro")],
        buttons: CHAPTERS.map((c) => ({ id: c.id, label: tr(c.title), icon: c.icon, go: /** @type {Go} */ ({ to: "chapter", chapter: c.id, page: 0 }) })),
    };
}

/**
 * One page of a chapter: title 'The camera ∙ 1/3', the body lines, then [Next] (if any), [Other controls] (the
 * camera's controls page) and [Back] (the previous page, or the main page). The index is clamped.
 * @param {ChapterId} chapter
 * @param {number} index
 * @param {GuideContext} ctx
 * @returns {Page}
 */
export function chapterPage(chapter, index, ctx) {
    if (chapter === "settings") return settingsPage(ctx);
    const c = chapterOf(chapter);
    if (!c) return mainPage();
    const pages = chapterLines(chapter, ctx);
    const n = Math.max(1, pages.length);
    const i = Number.isInteger(index) ? Math.min(Math.max(0, index), n - 1) : 0;
    const kind = kindOf(ctx);
    /** @param {number} p @param {InputKind} [k] @returns {Go} */
    const to = (p, k) => (chapter === "camera" ? { to: "chapter", chapter, page: p, kind: k ?? kind } : { to: "chapter", chapter, page: p });
    /** @type {PageButton[]} */
    const buttons = [];
    if (i + 1 < n) buttons.push({ id: "next", label: tr("filmcam.book.next"), icon: ICON.next, go: to(i + 1) });
    if (chapter === "camera" && i === 0) buttons.push({ id: "other_controls", label: tr("filmcam.book.other_controls"), icon: ICON.controls, go: to(0, nextInputKind(kind)) });
    buttons.push({ id: "back", label: tr("filmcam.book.back"), icon: ICON.back, go: i > 0 ? to(i - 1) : { to: "main" } });
    return {
        id: `${chapter}.${i + 1}`,
        title: tr("filmcam.book.page", tr(c.title), String(i + 1), String(n)),
        lines: pages[i] ?? [],
        buttons,
    };
}

/**
 * The settings page: everyone sees the current values, what Light means in parentheses after the capture load value
 * ('Capture load: Normal (Light: frames and snapshots are ready later and photos have no far land, the game stays
 * smoother)': on a line of its own under the bulleted values it read like another setting, re-walk 2026-12-13);
 * operators also get a button per listed option (toggle / cycle; the bare 'Capture load: Normal'), [Reset to defaults]
 * and [Back]; everyone else reads 'Only operators can change these.' and gets [Back]. book.js re-checks isAdmin before
 * every write.
 * @param {GuideContext} ctx
 * @returns {Page}
 */
export function settingsPage(ctx) {
    const features = ctx.features ?? FEATURES;
    const values = ctx.values ?? {};
    const opts = listedOptions(features);
    /** @param {import("./settings.js").Option} o */
    const valueOf = (o) => validValue(o, values[o.id]) ?? o.def;
    /** @type {any[]} */
    const ls = opts.map((o) => item(o.id === "captureLoad"
        ? cat(optionLine(o, valueOf(o)), " (", tr("filmcam.settings.capture_load_hint"), ")")
        : optionLine(o, valueOf(o))));
    /** @type {PageButton[]} */
    const buttons = [];
    if (ctx.isAdmin) {
        for (const o of opts) buttons.push({ id: `opt.${o.id}`, label: optionLine(o, valueOf(o)), icon: o.icon, go: { to: "option", option: o.id } });
        buttons.push({ id: "reset", label: tr("filmcam.settings.reset"), icon: ICON.reset, go: { to: "reset" } });
    } else {
        ls.push(tr("filmcam.settings.only_ops"));
    }
    buttons.push({ id: "back", label: tr("filmcam.book.back"), icon: ICON.back, go: { to: "main" } });
    return { id: "settings", title: tr("filmcam.book.settings"), lines: ls, buttons };
}

/** The [Reset to defaults] MessageForm: button1 = Cancel, button2 = Reset; the chat line after a reset. */
export function resetConfirm() {
    return {
        title: tr("filmcam.book.settings"),
        body: tr("filmcam.settings.reset_body"),
        no: tr(VANILLA_KEYS.cancel),
        yes: tr("filmcam.settings.reset"),
        done: tr("filmcam.settings.reset_done"),
    };
}

/** The form body of a page ("§r\n" between lines, text.js lines()). @param {Page} page */
export function pageBody(page) {
    return lines(...page.lines);
}

/**
 * Every lang key of ours the handbook can produce (for the lang test), plus the label keys of any extra ids in
 * `rules` (modes, processes, tiers the spec doesn't name).
 * @param {GuideRules} [rules]
 * @returns {Set<string>}
 */
export function langKeys(rules) {
    const keys = new Set(Object.keys(KEY_ARGS));
    for (const k of settingsLangKeys()) keys.add(k);
    if (rules) {
        for (const m of rules.modes ?? []) keys.add(/** @type {any} */ (modeLabel(m)).translate);
        for (const c of rules.costs ?? []) keys.add(/** @type {any} */ (processLabel(c.process)).translate);
        for (const p of Object.values(rules.asShot ?? {})) keys.add(/** @type {any} */ (processLabel(p)).translate);
        for (const t of rules.tiers ?? []) keys.add(/** @type {any} */ (tierLabel(t)).translate);
        const vanilla = new Set(/** @type {string[]} */ (Object.values(VANILLA_KEYS)));
        for (const c of rules.controls ?? []) for (const k of INPUT_KINDS) if (!vanilla.has(c[k].key)) keys.add(c[k].key);
    }
    return keys;
}
