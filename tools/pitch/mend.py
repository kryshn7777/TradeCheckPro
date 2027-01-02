#!/usr/bin/env python3
"""PITCH - mend.py: what bake.py leaves undone, mended in the finished rooms.   python3 tools/pitch/mend.py [room ...]   (after bake.py, before light.mjs; again does no harm)
- islands: the noise the cave is cut with leaves bits of rock that hang in the air, held by nothing. They go, out of the rooms and out of the field (data/field.bin.gz); none of the Mason's ways went by one.
- scanned boulders are shells: where one stands on uneven ground or hangs from a wall, its open rim shows, and one looks through it from below. The rim is drawn on into the rock.
- a boulder, a dripstone or a crystal that touches no rock is set back into it.
- curtains are two sheets side by side, sewn together at the edge; crystals are pipes, and get a face at the tip."""
import gzip, json, os, sys
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

D = os.environ.get('DATA') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/pitch/data')
at = lambda name: f'{D}/{name}.bin.gz' if name == 'nav' else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'raw', f'{name}.bin.gz')  # (the rooms as bake.py made them lie beside the tools)
ROOMS = ['mouth', 'choke', 'dripstone', 'pitch', 'glow', 'crawl', 'crystal', 'camp', 'throat', 'sump', 'river', 'hall']
ISLAND = 3.0  # metres: what is larger is no crumb (one is: the block in the choke, wedged between the walls)
SHOWS = -.05  # a rim less deep in the rock than this can be seen
DEEP = .14  # and is drawn on to this


def read(name):
    b = gzip.open(at(name)).read()
    n = int(np.frombuffer(b[:4], '<u4')[0])
    h = json.loads(b[4:4 + n])
    return h, {k: bytearray(b[4 + n + a:4 + n + a + l]) for k, (a, l) in h['at'].items()}


def write(name, head, blobs):
    o, off = [], 0
    head['at'] = {}
    for k, b in blobs.items():
        head['at'][k] = [off, len(b)]
        o.append(bytes(b)); off += len(b)
        pad = -off % 4
        o.append(b'\0' * pad); off += pad
    h = json.dumps(head, separators=(',', ':')).encode()
    h += b' ' * (-len(h) % 4)
    with open(at(name), 'wb') as f:
        f.write(gzip.compress(np.uint32(len(h)).tobytes() + h + b''.join(o), 9, mtime=0))


def pieces(P, I):
    """which piece every triangle belongs to (corners in one place are one), and the corners as such"""
    _, one = np.unique(np.round(P * 4000).astype(np.int64), axis=0, return_inverse=True)
    one = one.reshape(-1)
    J = one[I]
    n = one.max() + 1
    c, lab = connected_components(coo_matrix((np.ones(len(J) * 2, np.int8), (np.r_[J[:, 0], J[:, 1]], np.r_[J[:, 1], J[:, 2]])), shape=(n, n)), directed=False)
    return J, lab[J[:, 0]], c


def rims(J):
    """edges only one triangle has, as (triangle, its first corner 0..2)"""
    e = np.concatenate([J[:, [0, 1]], J[:, [1, 2]], J[:, [2, 0]]])
    s = np.sort(e, 1)
    _, inv, ct = np.unique(s[:, 0] * (J.max() + 1) + s[:, 1], return_inverse=True, return_counts=True)
    k = np.flatnonzero((ct[inv.reshape(-1)] == 1) & (s[:, 0] != s[:, 1]))
    return k % len(J), k // len(J)


class Rock:
    """how deep a place lies in a surface made of triangles (below nought: in it)"""

    def __init__(s, P, I):
        a, b, c = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
        n = np.cross(b - a, c - a)
        l = np.linalg.norm(n, axis=1)
        ok = l > 1e-9
        a, b, c, n, l = a[ok], b[ok], c[ok], n[ok] / l[ok, None], l[ok] / 2
        p, m = [(a + b + c) / 3], [n]
        big = l > .004
        for u, v in ((.66, .17), (.17, .66), (.17, .17), (.45, .1), (.1, .45), (.45, .45), (.02, .02), (.96, .02), (.02, .96)):
            p.append(a[big] * (1 - u - v) + b[big] * u + c[big] * v); m.append(n[big])
        s.p, s.n = np.concatenate(p), np.concatenate(m)
        s.t = cKDTree(s.p)

    def at(s, x):
        d, j = s.t.query(x, k=4)
        w = 1 / (d + 1e-3)
        n = (s.n[j] * w[..., None]).sum(1)
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
        q = s.p[j[:, 0]]
        side = ((x - q) * s.n[j[:, 0]]).sum(1)
        return np.where(side < 0, -1, 1) * np.minimum(d[:, 0], np.maximum(np.abs(side), d[:, 0] * .5)), q, n


def mend(name, field, split):
    h, B = read(name)
    V = np.frombuffer(B['v'], np.uint8).reshape(-1, 20).copy()
    I = np.frombuffer(B['i'], '<u4').reshape(-1, 3).astype(np.int64)
    lo, hi = np.array(h['min']), np.array(h['max'])
    P = lo + V[:, :6].copy().view('<u2').astype(np.float64) / 65535 * (hi - lo)
    kind = V[:, 6] >> 6
    of = np.concatenate([np.full(c[1] // 3, k) for k, c in enumerate(h['chunks'])])  # (a triangle's cell)
    J, lab, c = pieces(P, I)
    kt = kind[I[:, 0]]
    # curtains are two sheets, a finger apart and open all round: sewn together at the edge
    rt, rk = rims(J)
    m = kt[rt] == 2
    v = np.r_[I[rt[m], rk[m]], I[rt[m], (rk[m] + 1) % 3]]
    v, first = np.unique(v, return_index=True)
    sheets = 0
    if len(v):
        own, n_ = np.r_[lab[rt[m]], lab[rt[m]]][first], V[v, 8:11].view(np.int8) / 127.
        d, j = cKDTree(P[v]).query(P[v], k=8)
        ok = (d < .045) & (own[j] != own[:, None]) & ((n_[j] * n_[:, None]).sum(2) < -.3)
        k = ok.argmax(1)
        mate = np.where(ok.any(1), j[np.arange(len(v)), k], -1)
        both = (mate >= 0) & (mate[mate] == np.arange(len(v)))
        share = np.bincount(own, both, c) / np.maximum(1, np.bincount(own, minlength=c))
        both &= share[own] > .6
        P[v[both]] = (P[v[both]] + P[v[mate[both]]]) / 2
        sheets = int((share > .6).sum())
        J, lab, c = pieces(P, I)
    rt, rk = rims(J)
    open_ = np.bincount(lab[rt], minlength=c)
    cnt = np.bincount(lab, minlength=c)
    kc = np.zeros(c, int); kc[lab] = kt
    a, b, d = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    vol = np.bincount(lab, np.einsum('ij,ij->i', a, np.cross(b, d)) / 6, c)
    l, u = np.full((c, 3), 1e9), np.full((c, 3), -1e9)
    for k in range(3):
        np.minimum.at(l, lab, P[I[:, k]]); np.maximum.at(u, lab, P[I[:, k]])
    size = (u - l).max(1)
    gone = (kc == 0) & (cnt > 0) & (open_ == 0) & (size < ISLAND)
    for q in split:
        gone |= (kc == 0) & (cnt > 0) & (size < ISLAND) & (np.abs((l + u) / 2 - q).max(1) < .002)
    half = gone & (open_ > 0)
    gone |= (kc == 1) & (cnt > 0) & (cnt < 12)  # (splinters of a scan: a few faces, no stone)
    out = gone[lab]
    skin = (kt == 0) & ~out
    # ---- the field without them
    f = field['rooms'][ROOMS.index(name)]
    g = field['d'][f['at']:f['at'] + int(np.prod(f['n']))].reshape(f['n'])
    n_cells = 0
    solid = np.flatnonzero(gone & (kc == 0) & ((vol > 0) | half))
    if len(solid):
        rest = cKDTree(np.r_[P[I[~out]].mean(1), P[np.unique(I[~out])]])
        for i in solid:
            mine = P[I[lab == i]]
            tr = cKDTree(np.r_[mine.reshape(-1, 3), mine.mean(1)])
            a = np.maximum(0, np.floor((l[i] - 1.6 - f['lo']) / field['h']).astype(int))
            b = np.minimum(f['n'], np.ceil((u[i] + 1.6 - f['lo']) / field['h']).astype(int) + 1)
            if (b <= a).any():
                continue
            X = np.stack(np.meshgrid(*[np.arange(a[k], b[k]) for k in range(3)], indexing='ij'), -1).reshape(-1, 3)
            x = np.array(f['lo']) + X * field['h']
            di, dr = tr.query(x)[0], rest.query(x)[0]
            was = g[tuple(X.T)].astype(np.float64) / 127
            was = np.sign(was) * was * was * 8
            near = (np.abs(was) >= di - .12) & (di < dr)  # (the island is what the field tells of here, and there is nothing else)
            new = np.where(near, np.maximum(was, dr), was)
            g[tuple(X.T)] = np.clip(np.sign(new) * np.sqrt(np.minimum(np.abs(new), 8) / 8) * 127, -127, 127).round().astype(np.int8)
            n_cells += int(near.sum())
    # ---- pieces that touch nothing go back into the rock; open rims that show are drawn on into it
    rock = Rock(P, I[skin])
    moved = 0
    newV, newI, newC = [], [], []
    base = len(V)
    at = [[] for _ in range(c)]
    for t, k in zip(rt, rk):
        if kt[t]:
            at[lab[t]].append((t, k))
    tri = np.argsort(lab, kind='stable'); start = np.r_[0, np.cumsum(cnt)]
    sewn = loose = tips = 0
    for i in np.flatnonzero((kc > 0) & (cnt > 0)):
        t = tri[start[i]:start[i + 1]]
        v = np.unique(I[t])
        s, q, n = rock.at(P[v])
        j = s.argmin()
        hold = min(.08, .25 * size[i])  # (the headset's walls lie up to five centimetres further back: what only touches here hangs there)
        if s[j] > -hold:
            P[v] += -n[j] * (s[j] + hold + .02)
            moved += 1
        if not at[i]:
            continue
        e = np.array(at[i])
        x, y = I[e[:, 0], e[:, 1]], I[e[:, 0], (e[:, 1] + 1) % 3]
        if kc[i] == 3:  # (a crystal is a pipe of twelve faces: its tip, the narrower of the two ends, gets a face of its own)
            jx, jy = J[e[:, 0], e[:, 1]], J[e[:, 0], (e[:, 1] + 1) % 3]
            jr = np.unique(np.r_[jx, jy])
            k, ring = connected_components(coo_matrix((np.ones(len(x), np.int8), (np.searchsorted(jr, jx), np.searchsorted(jr, jy))), shape=(len(jr), len(jr))), directed=False)
            if k != 2:
                continue
            ring = ring[np.searchsorted(jr, jx)]
            long = np.bincount(ring, np.linalg.norm(P[x] - P[y], axis=1))
            m = ring == long.argmin()
            x, y = x[m], y[m]
            w = V[np.r_[x, y, x[:1]]].copy()
            w[-1, 11:16] = V[x, 11:16].mean(0)
            P = np.r_[P, P[x], P[y], P[x].mean(0)[None]]
            V = np.r_[V, w]
            for k in range(len(x)):
                newI.append([base + len(x) + k, base + k, base + 2 * len(x)]); newC.append(of[e[0, 0]])
            base = len(V)
            tips += 1
            continue
        r = np.unique(np.r_[x, y])
        where = np.searchsorted(r, np.r_[x, y])
        _, ring = connected_components(coo_matrix((np.ones(len(x), np.int8), (where[:len(x)], where[len(x):])), shape=(len(r), len(r))), directed=False)
        small = np.zeros(len(r), bool)
        wide = [np.ptp(P[r[ring == k]], axis=0).max() for k in range(ring.max() + 1)]
        for k in range(ring.max() + 1):  # (the tip of a dripstone: closed to a point)
            m = ring == k
            if wide[k] < (max(.06, .3 * max(wide), .2 * size[i]) if kc[i] == 2 and len(wide) > 1 and wide[k] < .5 * max(wide) else .06):
                P[r[m]] = P[r[m]].mean(0); small |= m
        s, q, n = rock.at(P[r])
        bad = (s > SHOWS) & ~small
        if not bad.any():
            continue
        # each ring of it goes one way, all of it: a dripstone's on along the stone, a boulder's to where the rock is nearest
        go = np.zeros((len(r), 3))
        mid = P[v].mean(0)
        for k in np.unique(ring[bad]):
            m = bad & (ring == k)
            near = (q[m] - n[m] * DEEP - P[r[m]])
            ways = [near.mean(0), -n[m].mean(0)]
            if kc[i] == 2:
                ways.insert(0, P[r[ring == k]].mean(0) - mid)
            best = None
            for w in ways:
                w = w / (np.linalg.norm(w) + 1e-9)
                far = np.full(m.sum(), 9.0)
                for d in np.arange(.06, max(.5, min(1.4, size[i] * 1.2)), .06):
                    z = (far > 8) & (rock.at(P[r[m]] + w * d)[0] < -DEEP * .6)
                    far[z] = d
                held = (far < 8).mean()
                if best is None or held > best[0] + .1:
                    best = (held, w, far)
            held, w, far = best
            far = np.where(far < 8, far, far[far < 8].max() if held else .2)
            go[m] = w * far[:, None]
            worst = held < .99
            loose += int(worst)
        id_ = {int(w): (base + sum(len(z) for z in newV) + k if bad[m] else int(w)) for m, (w, k) in enumerate(zip(r, np.cumsum(bad) - 1))}
        w = V[r[bad]].copy()
        newP = P[r[bad]] + go[bad]
        P = np.r_[P, newP]
        V = np.r_[V, w]
        base = len(V)
        newV = []
        for a, b, tt in zip(x, y, e[:, 0]):
            A, Bb = id_[int(a)], id_[int(b)]
            if A == a and Bb == b:
                continue
            if A != a:
                newI.append([b, a, A]); newC.append(of[tt])
            if Bb != b:
                newI.append([b, A, Bb]); newC.append(of[tt])
        sewn += 1
    k0 = len(kind)
    lo2, hi2 = np.minimum(lo, P.min(0)), np.maximum(hi, P.max(0))
    V[:, :6] = np.round((P - lo2) / (hi2 - lo2) * 65535).astype('<u2').view(np.uint8).reshape(-1, 6)
    I2 = np.r_[I[~out], np.array(newI, np.int64).reshape(-1, 3)]
    of2 = np.r_[of[~out], np.array(newC, int)]
    if len(newI):  # the new faces look outwards, and lie in the shade
        q = np.array(newI)
        m = np.zeros((len(V), 3)); w = np.cross(P[q[:, 1]] - P[q[:, 0]], P[q[:, 2]] - P[q[:, 0]])
        for k in range(3):
            np.add.at(m, q[:, k], w)
        m = m[k0:]; m /= np.linalg.norm(m, axis=1, keepdims=True) + 1e-12
        V[k0:, 8:11] = np.round(m * 127).astype(np.int8).view(np.uint8)
        rock_ = np.r_[np.zeros(k0, bool), V[k0:, 6] >> 6 < 3]
        V[rock_, 15] = (V[rock_, 15] * .6).astype(np.uint8)
    o = np.argsort(of2, kind='stable')
    I2, of2 = I2[o], of2[o]
    used, inv = np.unique(I2, return_inverse=True)
    I2 = inv.reshape(-1, 3)
    V = V[used]
    P = P[used]
    chunks, at_ = [], 0
    for k, ch in enumerate(h['chunks']):
        m = int((of2 == k).sum())
        if not m:
            continue
        p = P[np.unique(I2[at_:at_ + m])]
        mid = (p.min(0) + p.max(0)) / 2
        chunks.append([at_ * 3, m * 3, *[round(float(x), 2) for x in mid], round(float(np.linalg.norm(p - mid, axis=1).max()), 2), ch[6]])
        at_ += m
    h.update(verts=len(V), tris=len(I2), min=[float(x) for x in lo2], max=[float(x) for x in hi2], chunks=chunks)
    B['v'], B['i'] = V.tobytes(), I2.astype('<u4').tobytes()
    write(name, h, B)
    say = (f'{name:10} {sheets // 2} curtains sewn, {tips} crystals closed, islands {int(gone.sum())} ({len(solid)} of rock, {int(half.sum())} of them half in the next room, the largest {size[solid].max() if len(solid) else 0:.2f} m; {n_cells} places of the field), {moved} pieces set back, {sewn} rims closed with {len(newI)} triangles ({loose} of them not all the way)')
    return name, g, say


def halves():
    """islands that lie across the border of two rooms, half in each: for every room the middles of its parts"""
    out, ends, mids = {n: [] for n in ROOMS}, [], []
    large = []
    for name in ROOMS:
        h, B = read(name)
        V = np.frombuffer(B['v'], np.uint8).reshape(-1, 20)
        I = np.frombuffer(B['i'], '<u4').reshape(-1, 3).astype(np.int64)
        P = np.array(h['min']) + V[:, :6].copy().view('<u2').astype(np.float64) / 65535 * (np.array(h['max']) - h['min'])
        I = I[(V[:, 6] >> 6)[I[:, 0]] == 0]
        J, lab, c = pieces(P, I)
        rt, rk = rims(J)
        l, u = np.full((c, 3), 1e9), np.full((c, 3), -1e9)
        for k in range(3):
            np.minimum.at(l, lab, P[I[:, k]]); np.maximum.at(u, lab, P[I[:, k]])
        small = (u - l).max(1) < 1
        at, of = np.r_[P[I[rt, rk]], P[I[rt, (rk + 1) % 3]]], np.r_[lab[rt], lab[rt]]
        large.append(at[~small[of]])
        for i in np.unique(of[small[of]]):
            ends.append(at[of == i]); mids.append((name, (l[i] + u[i]) / 2))
    if not ends:
        return out
    # (held: a third of its rim runs along the rest. A corner that touches holds nothing)
    big = cKDTree(np.concatenate(large))
    held = np.array([(big.query(e)[0] < .004).mean() > .3 for e in ends])
    for _ in range(4):  # (what hangs on something that is held is held)
        t = cKDTree(np.concatenate([e for e, k in zip(ends, held) if k] or [np.full((1, 3), 1e9)]))
        held |= np.array([(np.minimum(t.query(e)[0], big.query(e)[0]) < .004).mean() > .3 for e in ends])
    for (name, m), k in zip(mids, held):
        if not k:
            out[name].append(m)
    return out


if __name__ == '__main__':
    from multiprocessing import Pool
    fh, fb = read('field')
    field = dict(rooms=fh['rooms'], h=fh['h'], d=np.frombuffer(fb['d'], np.int8).copy())
    split = halves()
    with Pool(3) as pool:
        for name, g, say in pool.starmap(mend, [(r, field, split[r]) for r in sys.argv[1:] or ROOMS], 1):
            f = fh['rooms'][ROOMS.index(name)]
            field['d'][f['at']:f['at'] + g.size] = g.ravel()
            print(say, flush=True)
    fb['d'] = field['d'].tobytes()
    write('field', fh, fb)
