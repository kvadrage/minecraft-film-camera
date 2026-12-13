#!/usr/bin/env python3
"""Stage-2 capture spike: the timing table from logs/rows-{core,opt}-<v>.jsonl (battery rows) → stdout (markdown)."""
import json, sys, pathlib
here = pathlib.Path(__file__).resolve().parent.parent / "logs"
v = sys.argv[1] if len(sys.argv) > 1 else "1.26.66.1"
def load(impl):
    p = here / f"rows-{impl}-{v}.jsonl"
    return [json.loads(l)["row"] for l in open(p) if l.strip()] if p.exists() else []
core, opt = load("core"), load("opt")
key = lambda r: (r["scene"], r["w"], str(r["budget"]))
o = {key(r): r for r in opt}
print("| scene | size | RAY_MS | core script ms | core ticks | core shutter→done s | opt script ms | opt ticks | opt shutter→done s | casts | µs/px core→opt | TPS (core/opt) | worst tick ms (core/opt) |")
print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
for r in core:
    q = o.get(key(r))
    if not q: continue
    t, tq = r["tick"], q["tick"]
    print(f"| {r['scene']} | {r['w']}×{r['h']} | {r['budget']} | {r['scriptMs']} | {r['ticks']} | {r['wallMs']/1000:.2f} | {q['scriptMs']} | {q['ticks']} | {q['wallMs']/1000:.2f} | {r['casts']} | {r['usPerPixel']:.0f}→{q['usPerPixel']:.0f} | {t.get('tps','-')}/{tq.get('tps','-')} | {t.get('max','-')}/{tq.get('max','-')} |")
