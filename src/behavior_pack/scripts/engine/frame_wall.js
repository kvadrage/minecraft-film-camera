// Film Camera — engine/frame_wall.js: area D, the WallRenderer hook of the Photo Frames (spec §10).
// No @minecraft/server import (node:test loads it).
//
// A WallRenderer would draw a frame record's picture on the wall itself. v0.1 ships the NullWallRenderer: the frame
// block's pic state shows a process-styled generic picture and a tap opens the snapshot. Later (probe R6) a
// TextPrimitiveWallRenderer plugs in here with setWallRenderer() and needs no change to the frame engine:
//   show(key, record, pos)  a record now hangs at pos (a hang; an adoption: a frame placed where a record outlived its
//                           block, or the poll repairing a frame's picture; a frame replaced by itself)
//   hide(key)               the record at key is gone (a take, a break, a pop, the poll's removal)
// show/hide are immediate hints, not the whole truth: records that already exist when the world loads get no show(),
// so a renderer walks ctx.frames (core frameList) at load and keeps its own refresh (spec §10: add within 32 blocks of a
// player, remove beyond 40). The frame engine calls the current renderer in a try/catch: a renderer bug never breaks a
// frame commit.

/**
 * @typedef {import("../core/frames.js").FrameRecord} FrameRecord
 * @typedef {import("../core/frames.js").FramePos} FramePos
 * @typedef {{ show(key: string, record: FrameRecord, pos: FramePos): void, hide(key: string): void }} WallRenderer
 */

/** v0.1: draws nothing. @type {WallRenderer} */
export const NullWallRenderer = Object.freeze({
    show() {},
    hide() {},
});

/** @type {WallRenderer} */
let current = NullWallRenderer;

/** The renderer in use (the frame engine reads it at call time). */
export function wallRenderer() {
    return current;
}

/**
 * Install a renderer (undefined restores the NullWallRenderer). Not used in v0.1.
 * @param {WallRenderer | undefined} r
 */
export function setWallRenderer(r) {
    current = r ?? NullWallRenderer;
}
