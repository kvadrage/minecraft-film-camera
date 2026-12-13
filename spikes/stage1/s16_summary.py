#!/usr/bin/env python3
"""S16: print the summary tables of logs/s16-summary.txt from the raw answers (logs/ops-1.26.66.1-s16.jsonl,
logs/ops-1.26.66.1-s16-debug.jsonl, logs/bots-1.26.66.1-s16.jsonl). The last good answer of each op wins.

  python3 -I spikes/stage1/s16_summary.py > spikes/stage1/logs/s16-summary.txt
"""
import json
import pathlib

LOGS = pathlib.Path(__file__).resolve().parent / "logs"


def load(name):
    p = LOGS / name
    return [json.loads(line) for line in p.read_text().splitlines() if line.strip()] if p.exists() else []


OPS = load("ops-1.26.66.1-s16.jsonl")
DEBUG = load("ops-1.26.66.1-s16-debug.jsonl")
BOTS = load("bots-1.26.66.1-s16.jsonl")


def good(op, pred=lambda r: True):
    return [a for a in OPS if a.get("op") == op and "result" in a and pred(a["result"])]


def trio(t):
    if not isinstance(t, dict):
        return str(t)
    if t.get("all"):
        return f"byte-exact ({t['bytes']} B: snapshot 7000 + film 250 + camera 200)"
    if "error" in t:
        return "not readable: " + t["error"]
    parts = []
    for k in ("snap", "film", "cam"):
        v = t.get(k, {})
        parts.append(f"{k} " + (f"ok {v.get('bytes')} B" if v.get("ok") else v.get("why", "DIFF " + json.dumps(v.get("diffs"))[:120])))
    return ", ".join(parts)


out = []
w = out.append
w("S16 Storage paths and what the roll sweep can see — BDS 1.26.66.1 (Docker, emulated), world filmcam-s16 (a copy of")
w("filmcam-s1, deleted afterwards), simulated players + one real-client bot (bedrock-protocol 1.26.60 → 1.26.66.1, cheats off).")
w("Raw answers: logs/ops-1.26.66.1-s16.jsonl (op ids below), logs/bots-1.26.66.1-s16.jsonl, logs/ops-1.26.66.1-s16-debug.jsonl.")
w("")

it = good("s16_items")[-1]
w(f"== Test items (op {it['id']})")
for k, v in it["result"]["kinds"].items():
    w(f"  {v['typeId']:24} props {v['props']} total {v['totalByteCount']} B, stackable {v['stackable']}, self-check {v['self']['ok']}, clone {v['clone']['ok']}")
w("")

w("== Storage paths (each compares typeId, amount, every property id and value, getRawLore, getLore, nameTag)")
rows = []
for a in good("s16_shulker"):
    r = a["result"]
    rows.append((f"shulker box, {r['mode']} ({r.get('ticksToBreak')} ticks), item entity → pickup ({r['pickup']['ticks']} t) → placed by the sim", a["id"], trio(r["final"])))
b = good("s16_bundle")[-1]
rb = b["result"]
rows.append((f"bundle (ItemInventoryComponent; add: {rb['add']})", b["id"], "snapshot in the bundle: object " + trio(rb["onObject"]).split(",")[0] + "; inventory, item entity, after pickup, in a chest: " + ", ".join("ok" if rb[k]["snap"]["ok"] else "DIFF" for k in ("inInventory", "entity", "afterPickup", "inChest"))))
for a in good("s16_hopper"):
    r = a["result"]
    rows.append((f"hopper → chest ({r['variant']}, {r.get('ticks')} ticks)", a["id"], trio(r["final"])))
for a in good("s16_dropper", lambda r: r.get("final", {}).get("all")):
    r = a["result"]
    rows.append((f"dropper ({r['variant']}, 3 /setblock pulses, left {r['left']})", a["id"], trio(r["final"])))
for a in good("s16_death", lambda r: r.get("final", {}).get("all")):
    r = a["result"]
    rows.append((f"death drop (kill) → picked up by another sim ({r['pickup']['ticks']} t)", a["id"], trio(r["final"])))
    rows.append(("  keepOnDeath film stays with the victim through death + respawn", a["id"], "ok" if r["keepOnDeathItem"]["ok"] else json.dumps(r["keepOnDeathItem"])))
c = good("s16_clone")[-1]["result"]
rows.append(("/clone chest (copy) — copy / original", good("s16_clone")[-1]["id"], trio(c["copy"]) + " / " + trio(c["original"])))
rows.append(("/clone … replace move", good("s16_clone")[-1]["id"], trio(c["moved"]) + f", source now {c['sourceAfterMove']}"))
s = good("s16_structure")[-1]
for m in ("memory", "disk", "api"):
    rows.append((f"/structure {m if m != 'api' else '(StructureManager createFromWorld + place)'}: chest / item entities", s["id"], trio(s["result"][m]["chest"]) + " / " + trio(s["result"][m]["entities"])))
for label, a in (("decorated pot (sim useItemInSlotOnBlock), then /setblock destroy", [x for x in good("s16_pot") if x["result"]["target"] == "pot"]),
                 ("oak shelf, front toward the sim, then /setblock destroy", [x for x in good("s16_pot") if x["result"]["target"] == "shelf" and x["result"].get("handAfter") is None])):
    for x in a:
        r = x["result"]
        rows.append((f"{label}: {r['kind']}", x["id"], f"hand empty {r['handAfter'] is None}, block inventory {r['inventoryComponent']}, drop {'ok %s B' % r['dropCheck']['bytes'] if isinstance(r.get('dropCheck'), dict) and r['dropCheck'].get('ok') else r.get('dropCheck')}"))
arm = good("s16_armorstand")[-1]["result"]
rows.append(("armor stand (sim interactWithEntity with the camera), then killed", good("s16_armorstand")[-1]["id"], f"hand empty {arm['handAfter'] is None}, equippable {arm['standEquippable']}, hasitem mainhand {arm.get('hasitemMainhand')}, drop {'ok %s B' % arm['dropCheck']['bytes'] if arm.get('dropCheck', {}).get('ok') else arm.get('dropCheck')}"))
for label, ref, res in rows:
    w(f"  [{ref}] {label}: {res}")
w("")

w("== Real client (bot) paths (logs/bots-1.26.66.1-s16.jsonl)")
for e in BOTS:
    wt = e["what"]
    d = e["data"]
    if wt.startswith("ender: final") or wt.startswith("anvil (control): final"):
        w(f"  {wt}: {trio(d['trio'])}")
    elif wt.startswith("ender: script view"):
        w(f"  {wt}: ender_inventory {trio(d['ender']['trio']).split(',')[0]}")
    elif wt.startswith("cursor: script view"):
        w(f"  {wt}: cursor_inventory.item {d['cursor']['item']} check {d['cursor'].get('check')}")
    elif wt.startswith("cursor: after closing"):
        w(f"  {wt}: cursor still holds {d['cursor']['item']} (check {d['cursor'].get('check')}), nothing dropped ({len(d['near'])} item entities near)")
    elif wt.startswith("pot:"):
        k = "cam" if "cam" in wt else "film"
        w(f"  {wt}: left the hand {d['inv']['trio'][k].get('why') == 'missing'}, block container items {d['block']['items']}, drop {d['drops']['trio'][k]}")
    elif wt.startswith("anvil: rename") or wt.startswith("anvil: place hotbar") or wt.startswith("anvil (control): place"):
        w(f"  {wt}: status {d.get('status')}{' — no response, BDS dropped the connection' if d.get('timeout') else ''}")
    elif wt.startswith("ender: place") or wt.startswith("cursor: take") or wt.startswith("cursor: place"):
        w(f"  {wt}: status {d.get('status')}")
w("")

w("== Visibility: placed blocks (s16_vis: getComponent('minecraft:inventory') → write the trio → read)")
v = good("s16_vis")[-1]
for r in v["result"]:
    c = r.get("container")
    w(f"  [{v['id']}] {r['id']:20} component {r['component']:9} " + (f"size {c['size']:2} read {trio(r['read']) if 'read' in r else '-'}" if isinstance(c, dict) else ""))
iv = good("s16_itemvis")[-1]
w(f"== Visibility: item stacks (s16_itemvis, op {iv['id']}: ItemStack.getComponent('minecraft:inventory'))")
for r in iv["result"]:
    extra = f" container {r['container']} add {r.get('add')}" if r["inventory"] == "yes" else ""
    w(f"  {r['id']:20} ItemInventoryComponent {r['inventory']}{extra}")
for a in good("s16_shulker"):
    r = a["result"]
    w(f"  [{a['id']}] a real filled shulker box item ({r['mode']}): as an entity: {r['entityItemContents']}; in the inventory: {r['inventoryItemContents']}; in a chest: {r['inChestItemContents']}")
ev = good("s16_entvis")[-1]
w(f"== Visibility: entity containers (s16_entvis, op {ev['id']})")
for r in ev["result"]:
    w(f"  {r['id']:26} container {r['container']['size']} read {trio(r['read'])}")
en = good("s16_ender", lambda r: "enderInventory" in r)[-1]
r = en["result"]
w(f"== Visibility: ender chest (s16_ender, op {en['id']})")
w(f"  block ender_chest inventory component: {r['blockComponent']}; player component minecraft:ender_inventory: {r['probe']['minecraft:ender_inventory']} {r['enderInventory']}")
w(f"  /replaceitem slot.enderchest → seen in ender_inventory: {r['enderAfterReplace']}; script-written trio: {trio(r['scriptTrio'])}")
w(f"  hasitem selector (location=slot.enderchest): before {r['hasitemBefore']}, after replaceitem {r['hasitemAfterReplace']}, after script write {r['hasitemAfterScript']}")
w("")

w("== Container-open events")
for a in good("s16_open_sim"):
    for x in a["result"]:
        w(f"  [{a['id']}{' sim reused' if a['id'] == 5160653 else ''}] sim interactWithBlock {x['block']}: " + (", ".join(f"{e['ev']}" + (f" (source {e['source']}, same-tick scan {e['same'].get('items', e['same'].get('container'))})" if e['ev'] == 'blockContainerOpened' else "") for e in x["log"]) or "nothing"))
for e in BOTS:
    if e["what"].startswith("open ") or e["what"].startswith("close "):
        d = e["data"]
        evs = [x["ev"] for x in d.get("script") or []]
        same = next((x.get("same") for x in d.get("script") or [] if x["ev"] == "blockContainerOpened"), None)
        w(f"  bot {e['what']}: client container_open {d.get('containerOpen', '-')}; script: {', '.join(evs)}" + (f"; same-tick scan {same.get('items', same.get('container'))}" if same else ""))
w("")

w("== Costs (Date.now, BDS emulated on this Mac: ratios, not iPad numbers)")
sc = good("s16_scan_cost", lambda r: "ender27_full" in r)[-1]
w(f"  36-slot scan per player, µs per scan (median of 7 × 300; op {sc['id']}):")
for lay in ("empty", "trioOnly", "full36", "full36ours12"):
    w("    " + lay.ljust(13) + "  ".join(f"{k} {v['us']}" for k, v in sc["result"][lay].items()))
for lay in ("ender27_empty", "ender27_full"):
    w("    " + lay.ljust(14) + "  ".join(f"{k} {v['us']}" for k, v in sc["result"][lay].items()) + f"  (ContainerSlot throws on every ender slot: {sc['result'][lay + '_probe']['hasItemError']})")
for a in good("s16_entity_cost"):
    r = a["result"]
    w(f"  [{a['id']}] item entities within 64 blocks: spawned {r['spawned']}, found {r['found']}: getEntities {r['getEntities']['us']} µs; + itemStack.typeId each {r['getEntities_typeIds']['us']} µs; + DP read + JSON.parse for ours (1 in 5) {r['getEntities_typeIds_DP']['us']} µs")
w("")

w("== Death drop timing (item entities within 16 blocks of the death location)")
for a in good("s16_death", lambda r: r.get("final", {}).get("all")):
    for x in a["result"]["scans"]:
        w(f"  [{a['id']}] {x['label']:26} dt {x['dt']:2}  n {x['n']}  {x['items']}")
w("")

w("== Kit note: chunks a simulated player has just entered may not tick yet (logs/ops-1.26.66.1-s16-debug.jsonl, logs/s16-ticking-probe.txt)")
w("  08:36-08:41 UTC: a dropper 3 blocks from a sim at (99,56) never fired (3 + 3 pulses, ops 5098885-5102093); a redstone lamp next to a")
w("  /setblock redstone_block stayed unlit at (99,60), (99,62), (96,40), (96,47), (96,49), (94,56), (80,56), (64,56), (70,66) while one at")
w("  (20,14) and (37..93,33) lit; 08:42: a death-drop film froze mid-flight at (112.2,-59.93,61.0), velocity (0.11,-0.3,0.3), and could not")
w("  be picked up (op 5130526, s16_near); 09:05: setBlockType at (134,-60,54) threw 'not in a chunk currently loaded and ticking' with the")
w("  sim 9 blocks away and isChunkLoaded() true (op 5143413), /setblock at x 134-150 failed 5 s after the sim arrived. 09:08-09:16: the same")
w("  lamp spots all lit and /setblock at x 120-160 worked 3 s after each teleport (s16-ticking-probe.txt). The E2E ticking area 'e2e_area'")
w("  (x 0..95, z 0..31, preload) ticked every time. Paths that need redstone or item physics ran there: dropper (26..32, 18), death")
w("  (42..50, 24), structure (55..60, 0..30), pot/shelf (46, 18), sim opens (33..39, 28), bot scene (62..80, 29).")
print("\n".join(out))
