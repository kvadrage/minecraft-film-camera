#!/usr/bin/env python3
"""S14: watch a world folder from the HOST (the bind mount; nothing runs inside the container) and print every change
of its db/ files and level.dat with a UTC millisecond timestamp, plus a size heartbeat every 60 s.
    python3 -I spikes/stage1/s14_dbwatch.py <world dir> [interval-s]     (stop with Ctrl-C / kill)
"""
import os, sys, time
from datetime import datetime, timezone

world = sys.argv[1]
step = float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
iso = lambda: datetime.now(timezone.utc).strftime("%H:%M:%S.%f")[:-3]


def snap():
    out = {}
    for base, sub in ((world, "db"), (world, "")):
        d = os.path.join(base, sub)
        try:
            for e in os.scandir(d):
                if e.is_file() and (sub == "db" or e.name.startswith("level.dat")):
                    st = e.stat()
                    out[os.path.join(sub, e.name)] = (st.st_size, st.st_mtime)
        except FileNotFoundError:
            pass
    return out


prev = snap()
print(f"{iso()} start {len(prev)} files, db {sum(v[0] for k, v in prev.items() if k.startswith('db'))} B", flush=True)
last_beat = time.time()
while True:
    time.sleep(step)
    cur = snap()
    ch = []
    for k in sorted(set(prev) | set(cur)):
        a, b = prev.get(k), cur.get(k)
        if a != b:
            ch.append(f"{k}:{'-' if a is None else a[0]}→{'gone' if b is None else b[0]}")
    if ch:
        print(f"{iso()} " + "  ".join(ch), flush=True)
    if time.time() - last_beat >= 60:
        print(f"{iso()} beat db {sum(v[0] for k, v in cur.items() if k.startswith('db'))} B in {sum(1 for k in cur if k.startswith('db'))} files", flush=True)
        last_beat = time.time()
    prev = cur
