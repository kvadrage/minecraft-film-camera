// core/codec.js as v0.3's engine needs it (docs/v0.3-PLAN.md section 2, "core/codec.js"). The film and picture functions are area D's work: as long
// as codec.js has none, this stands in with the plan's signatures, so that the engine's tests can shoot and develop the new films. Once it has
// them, `filmCodec` IS codec.js, and the stand-in below can go (engine/capture_area.js and engine/darkroom_job.js look them up the same way).
import * as codec from "../../src/behavior_pack/scripts/core/codec.js";
import { checkSnapshotItem } from "../../src/behavior_pack/scripts/core/item_data.js";

const { utf8Bytes } = codec;
/** What a new snapshot may take: the snap's JSON and its picture, in bytes. */
const P3_ROOM = 12000;
/** The picture sizes by their sign (core/photo/picture_text.js), and the signs a picture is written with. */
const SIZES = ["1", "2", "3"], SIGNS = /^[!#$%&(-[\]-~]*$/;

/** @param {Record<string, any>} header @param {string} px */
const encodeFilmRecord = (header, px) => codec.storeRecordJson(codec.encodeHeader(codec.fitHeader(header)), px);

/** @param {any} input */
function decodeStoreFrame(input) {
    const json = Array.isArray(input) ? input.join("") : input;
    let rec;
    try {
        rec = JSON.parse(json);
    } catch {
        return codec.decodeStoreFrame(input);
    }
    if (typeof rec?.px !== "string" || !rec.px.startsWith("F1:")) return codec.decodeStoreFrame(input);
    const h = codec.decodeHeader(rec.h);
    if (rec.v !== 1 || h.ok !== true) return { ok: false, reason: h.ok === true ? "frame: version" : h.reason };
    if ((rec.n ?? 1) !== codec.storeRecordParts(json).length) return { ok: false, reason: "frame: parts" };
    return { ok: true, header: h.header, film: rec.px };
}

const isP3 = (/** @type {unknown} */ pic) => typeof pic === "string" && pic.startsWith("P3:");

/** @param {any} snap @param {string} pic */
function encodeSnapshotP3(snap, pic) {
    if (!isP3(pic) || !SIZES.includes(pic.charAt(3)) || !SIGNS.test(pic.slice(4))) throw new RangeError("snapshot: no P3 picture");
    const json = JSON.stringify(snap);
    if (codec.decodePictureHeader(snap.h).ok !== true) throw new RangeError("snapshot: header");
    if (utf8Bytes(json) + pic.length > 12000) throw new RangeError("snapshot: too long");
    return { snap: json, pic };
}

/** @param {any} json @param {any} pic */
function decodeSnapshot(json, pic) {
    if (!isP3(pic)) return codec.decodeSnapshot(json, pic);
    return SIZES.includes(pic.charAt(3)) ? { ok: true, snap: JSON.parse(json), format: "P3", pic } : { ok: false, reason: "picture: size" };
}

const standIn = {
    ...codec, P3_ROOM, encodeFilmRecord, decodeStoreFrame, encodeSnapshotP3, decodeSnapshot,
    pictureFormat: (/** @type {any} */ pic) => (isP3(pic) ? "P3" : codec.pictureFormat(pic)),
    snapshotMax: (/** @type {any} */ pic) => (isP3(pic) ? 12000 : codec.snapshotMax(pic)),
    photoFrameRecordMax: (/** @type {any} */ pic) => (isP3(pic) ? 12288 : codec.photoFrameRecordMax(pic)),
};
/** @type {typeof standIn} */
export const filmCodec = "encodeFilmRecord" in codec ? /** @type {any} */ (codec) : standIn;

/** item_data.js checkSnapshotItem, which gives a P3 picture its 12,000 bytes once codec.js snapshotMax does; until then with a P2's prefix for the size.
 * @param {any} item */
export const checkItem = (item) => checkSnapshotItem(filmCodec === standIn && isP3(item.pic) ? { ...item, pic: `P2${item.pic.slice(2)}` } : item);
