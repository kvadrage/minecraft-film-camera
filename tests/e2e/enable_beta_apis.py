#!/usr/bin/env python3
"""Enable the "Beta APIs" experiment (NBT key `gametest`) in a STOPPED Bedrock world's level.dat.
level.dat = 8-byte header (<u32 storage_version, <u32 body_len) + little-endian uncompressed NBT.
Usage: python3 -I enable_beta_apis.py path/to/worlds/<level>/level.dat [--flat]
"""
import struct, sys, shutil

def rd(b, p, fmt):
    v = struct.unpack_from('<' + fmt, b, p); return (v[0] if len(v) == 1 else v), p + struct.calcsize('<' + fmt)

def rstr(b, p):
    n, p = rd(b, p, 'H'); return b[p:p + n].decode('utf-8'), p + n

def rpay(b, p, t):
    if t == 1: return rd(b, p, 'b')
    if t == 2: return rd(b, p, 'h')
    if t == 3: return rd(b, p, 'i')
    if t == 4: return rd(b, p, 'q')
    if t == 5: return rd(b, p, 'f')
    if t == 6: return rd(b, p, 'd')
    if t == 7:
        n, p = rd(b, p, 'i'); return bytes(b[p:p + n]), p + n
    if t == 8: return rstr(b, p)
    if t == 9:
        et, p = rd(b, p, 'B'); n, p = rd(b, p, 'i'); out = []
        for _ in range(n):
            v, p = rpay(b, p, et); out.append(v)
        return (et, out), p
    if t == 10:
        out = []  # ordered list of (name, type, value)
        while True:
            ct, p = rd(b, p, 'B')
            if ct == 0: return out, p
            name, p = rstr(b, p); v, p = rpay(b, p, ct); out.append([name, ct, v])
    if t == 11:
        n, p = rd(b, p, 'i'); v = list(struct.unpack_from('<%di' % n, b, p)); return v, p + 4 * n
    if t == 12:
        n, p = rd(b, p, 'i'); v = list(struct.unpack_from('<%dq' % n, b, p)); return v, p + 8 * n
    raise ValueError('bad tag %d at %d' % (t, p))

def wstr(s):
    e = s.encode('utf-8'); return struct.pack('<H', len(e)) + e

def wpay(t, v):
    if t in (1, 2, 3, 4, 5, 6): return struct.pack('<' + 'xbhiqfd'[t], v)
    if t == 7: return struct.pack('<i', len(v)) + v
    if t == 8: return wstr(v)
    if t == 9:
        et, items = v; return struct.pack('<Bi', et, len(items)) + b''.join(wpay(et, x) for x in items)
    if t == 10: return b''.join(struct.pack('<B', ct) + wstr(n) + wpay(ct, cv) for n, ct, cv in v) + b'\x00'
    if t == 11: return struct.pack('<i%di' % len(v), len(v), *v)
    if t == 12: return struct.pack('<i%dq' % len(v), len(v), *v)
    raise ValueError(t)

def setkey(comp, name, t, val):
    for e in comp:
        if e[0] == name: e[1], e[2] = t, val; return
    comp.append([name, t, val])

def main(path, flat):
    data = open(path, 'rb').read()
    ver, blen = struct.unpack_from('<II', data, 0)
    if blen != len(data) - 8: raise SystemExit('header length %d != body %d; refusing' % (blen, len(data) - 8))
    rt, p = rd(data, 8, 'B'); assert rt == 10, 'root is not a compound'
    rname, p = rstr(data, p); root, p = rpay(data, p, 10); assert p == len(data), 'trailing bytes'
    exp = next((e for e in root if e[0] == 'experiments' and e[1] == 10), None)
    if exp is None: exp = ['experiments', 10, []]; root.append(exp)
    for k in ('gametest', 'experiments_ever_used', 'saved_with_toggled_experiments'):
        setkey(exp[2], k, 1, 1)
    if flat: setkey(root, 'Generator', 3, 2)  # 2 = flat (as bds-runner does)
    body = struct.pack('<B', 10) + wstr(rname) + wpay(10, root)
    shutil.copyfile(path, path + '.bak')
    open(path, 'wb').write(struct.pack('<II', ver, len(body)) + body)
    # verify
    d2 = open(path, 'rb').read(); _, p2 = rd(d2, 8, 'B'); _, p2 = rstr(d2, p2); r2, _ = rpay(d2, p2, 10)
    e2 = dict((n, v) for n, t, v in next(e for e in r2 if e[0] == 'experiments')[2])
    print('experiments now:', e2)

if __name__ == '__main__':
    main(sys.argv[1], '--flat' in sys.argv)
