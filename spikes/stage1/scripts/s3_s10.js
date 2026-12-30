// S3 item data on the wire (script side: put data on a real player's camera) and S10 form body size (a real form).
import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { OPS, dim, err, mustPlayer, tryIt, sleep, vec, inv, mainhand, fnv, utf8len, payload } from "./s1_core.js";
import { frameProps } from "./s2_itemdata.js";

Object.assign(OPS, {
    /** a camera into slot `slot` (selected) with `frames` full frames of data (0 = none) */
    s3_give(o) {
        const p = mustPlayer(o.name);
        const it = new ItemStack("filmcam:camera");
        const props = { "filmcam:cam": JSON.stringify({ v: 1, id: "wire" + (o.frames ?? 0), n: 0 }), ...(o.frames ? frameProps(11, o.frames) : {}) };
        it.setDynamicProperties(props);
        inv(p).setItem(o.slot ?? 0, it);
        if (o.select !== false) p.selectedSlotIndex = o.slot ?? 0;
        return { bytes: it.getDynamicPropertyTotalByteCount(), slot: o.slot ?? 0 };
    },
    /** write frames onto the camera in the selected slot (ContainerSlot.setDynamicProperties) */
    s3_write(o) {
        const p = mustPlayer(o.name);
        const s = mainhand(p);
        if (s.typeId !== "filmcam:camera") return "no camera in hand";
        s.setDynamicProperties(frameProps(12, o.frames ?? 12));
        return { bytes: s.getDynamicPropertyTotalByteCount() };
    },
    /** a tiny change on the held camera (the frame counter) */
    s3_touch(o) {
        const p = mustPlayer(o.name);
        const s = mainhand(p);
        if (s.typeId !== "filmcam:camera") return "no camera in hand";
        const c = JSON.parse(String(s.getDynamicProperty("filmcam:cam") ?? "{}"));
        c.n = (c.n ?? 0) + 1;
        s.setDynamicProperty("filmcam:cam", JSON.stringify(c));
        if (o.lore) s.setLore([{ translate: "filmcam.lore.frames", with: [String(c.n), "12"] }]);
        return { n: c.n, bytes: s.getDynamicPropertyTotalByteCount() };
    },
    s3_select(o) {
        const p = mustPlayer(o.name);
        p.selectedSlotIndex = o.slot;
        return { slot: p.selectedSlotIndex };
    },
    /** a camera item entity with data at the player's feet (picked up by the player) */
    s3_spawn(o) {
        const p = mustPlayer(o.name);
        const it = new ItemStack("filmcam:camera");
        it.setDynamicProperties({ "filmcam:cam": "{\"v\":1}", ...(o.frames ? frameProps(13, o.frames) : {}) });
        const e = dim().spawnItem(it, { x: p.location.x + (o.dx ?? 0), y: p.location.y + 0.2, z: p.location.z + (o.dz ?? 0) });
        return { id: e.id, bytes: it.getDynamicPropertyTotalByteCount() };
    },
    s3_clear(o) {
        const p = mustPlayer(o.name);
        inv(p).clearAll();
        return "ok";
    },
    s3_inv(o) {
        const p = mustPlayer(o.name);
        const c = inv(p);
        const l = [];
        for (let i = 0; i < 36; i++) { const it = c.getItem(i); if (it) l.push({ i, typeId: it.typeId, bytes: it.getDynamicPropertyTotalByteCount?.() }); }
        return { selected: p.selectedSlotIndex, items: l };
    },

    /** S10: an ActionForm with a body of n glyphs (pua: U+F500 + i % 256 in rows of `row` with "\n"; ascii) shown to a real player */
    async s10_form(o) {
        const p = mustPlayer(o.name);
        const n = o.n ?? 4800, row = o.row ?? 80;
        let body = "";
        const parts = [];
        for (let i = 0; i < n; i++) {
            parts.push(o.kind === "ascii" ? String.fromCharCode(65 + (i % 26)) : String.fromCharCode(0xf500 + (i % 256)));
            if (row && (i + 1) % row === 0 && i + 1 < n) parts.push("\n");
        }
        body = parts.join("");
        const info = { chars: body.length, utf8: utf8len(body), hash: fnv(body), glyphs: n };
        console.warn(`FILMCAM_S1_EVENT s10 ${JSON.stringify({ id: o.id, ...info })}`);
        const f = new ActionFormData().title(o.title ?? "S10").body(body).button("OK").button("Second");
        const t0 = Date.now();
        let r;
        try {
            r = await f.show(p);
        } catch (e) {
            return { ...info, error: err(e) };
        }
        return { ...info, ms: Date.now() - t0, canceled: r.canceled, reason: r.cancelationReason, selection: r.selection };
    },
});
