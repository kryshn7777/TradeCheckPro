#!/usr/bin/env python3
"""PITCH - sight.py: what can be seen from where.   python3 tools/pitch/sight.py WORK seen|write [room ...]   (after cover.py)
The cave never changes, so nobody need ask in every picture which of its ten thousand rocks stand behind others. The air of each room is cut into cells of two metres and more; from forty-eight
places in each, as far from one another as there is room, one looks in four thousand directions.
seen:   WORK/seen_<room>.bin, every spot of the skin that was seen from anywhere: light.mjs --seen leaves out the rest
write:  behind the rocks of public/pitch/data/kit/<room>.bin.gz: for every cell, which rocks and which pieces of the skin there are to be seen, of this room, the one before and the next (src/kit.js)"""
import gzip, os, sys, time
import numpy as np
from embreex import rtcore_scene as rt
from embreex.mesh_construction import TriangleMesh
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree
import faults as F

W, MODE = sys.argv[1:3]
RAYS, SPOTS, HF = 4096, 48, .4
clock = time.time(); rng = np.random.default_rng(3)
K = F.shapes(1)


def air(room, P):
    """how far these places are from that room's rock: below nought in it, or not in that room at all"""
    z = np.load(f'{W}/field_{room}.npz'); d, lo = z['d'], z['lo']; q = (P - lo) / HF
    return np.where(((q < 0) | (q > np.array(d.shape) - 1)).any(1), -1, map_coordinates(d, q.T, order=1, mode='nearest'))


def cells(i):
    """the cells of a room's air: size, which, and places in each"""
    near = [F.ROOMS[j] for j in (i - 1, i, i + 1) if 0 <= j < len(F.ROOMS)]
    z = np.load(f'{W}/field_{F.ROOMS[i]}.npz'); d = z['d']; w = np.argwhere(d > .1); lo, hi = z['lo'] + w.min(0) * HF - .4, z['lo'] + w.max(0) * HF + .4
    size = max(2., ((d > .1).sum() * HF ** 3 / 340) ** (1 / 3)); more = .2  # (a little past the cell's sides too: an eye is not a point)
    P = rng.uniform(lo, hi, (int(np.prod(hi - lo) / size ** 3 * 420), 3)); P = P[np.max([air(r, P) for r in near], 0) > .13]
    c = np.floor(P / size).astype(int); u, k = np.unique(c, axis=0, return_inverse=True); k = k.ravel(); spots = []
    t = cKDTree(P)
    for n in range(len(u)):
        mid = (u[n] + .5) * size; q = P[t.query_ball_point(mid, size / 2 + more, p=np.inf)]; far = np.full(len(q), 1e9); j = int(np.argmax(np.abs(q - mid).max(1))); o = []
        for _ in range(min(SPOTS if MODE == 'write' else SPOTS // 2, len(q))):  # (the next one where it is furthest from those there are)
            o.append(j); far = np.minimum(far, ((q - q[j]) ** 2).sum(1)); j = int(far.argmax())
        spots.append(q[o])
    return size, u, spots


skins = {}
def skin(r):
    if r not in skins and MODE == 'seen' and os.path.exists(f'{W}/sink_{r}.bin'):  # (every corner of it: light.mjs, sink.py)
        from sink import plain
        P, _, T, kind = plain(r, W); P = P + np.fromfile(f'{W}/sink_{r}.bin', '<f4').reshape(-1, 3); skins[r] = kind[T[:, 0]] & 3, P[T], None, np.zeros(len(T), int), None
    elif r not in skins:
        skins[r] = F.skin(r)
    return skins[r]


def one(room):
    global rng
    i = F.ROOMS.index(room); rng = np.random.default_rng(i); seen = {r: [] for r in F.ROOMS}; near = [F.ROOMS[j] if 0 <= j < len(F.ROOMS) else None for j in (i - 1, i, i + 1)]
    for r in list(skins):
        if r not in near:
            del skins[r]
    tri, of, own, parts = [], [], [], []  # the triangles; which bit each is (its rock, or its cell of the skin); and of the skin: which room
    bits = 0
    for j, r in enumerate(near):
        if r is None:
            parts += [0, 0]; continue
        O, P, T, who = F.rocks(r, K); kind, Q, _, cell, _ = skin(r); m = int(cell.max()) + 1
        tri += [P[T], Q]; of += [who + bits, cell + bits + len(O)]; own += [np.full(len(T), -1), np.where(kind == 0, j, -1)]; bits += len(O) + m; parts += [len(O), m]
    tri, of, own = np.concatenate(tri).astype(np.float32), np.concatenate(of), np.concatenate(own)
    s = rt.EmbreeScene(); TriangleMesh(s, tri); n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    size, u, spots = cells(i); D = F.ball(RAYS); see = np.zeros((len(u), bits), bool)
    for c, P in enumerate(spots):
        a = rng.normal(size=(3, 3)); R = np.linalg.qr(a)[0]; d = np.tile((D @ R).astype(np.float32), (len(P), 1)); o = np.repeat(P, RAYS, 0).astype(np.float32)
        for again in range(3):  # (what is seen from behind is not drawn: one looks through it)
            h = s.run(o, d, output=True); f = h['primID']; ok = f >= 0; back = ok & (np.einsum('ij,ij->i', n[f], d) > 0); ok &= ~back
            see[c, of[f[ok]]] = True
            if MODE == 'seen':
                w = np.flatnonzero(ok & (own[f] >= 0)); q = o[w] + d[w] * h['tfar'][w][:, None]
                for j, r in enumerate(near):
                    if r:
                        x = q[own[f[w]] == j]
                        if len(x):
                            seen[r].append(np.unique(np.round(x / .08).astype(np.int16), axis=0))
            o, d = o[back] + d[back] * (h['tfar'][back][:, None] + .002), d[back]
            if len(o) == 0:
                break
    k = np.array(parts).reshape(3, 2)
    print(f'[{time.time() - clock:5.1f}] {room}: {len(u)} cells of {size:.1f} m, from one of them one sees {see.sum(1).mean():.0f} of {bits} things', flush=True)
    if MODE == 'write':
        f = f'{F.DATA}/kit/{room}.bin.gz'; b = gzip.open(f).read(); a, w = np.frombuffer(b[:8], '<u4'); b = b[:16 + 48 * a + 20 * w]
        b = np.array([a, w, len(u)], '<u4').tobytes() + np.array([size], '<f4').tobytes() + b[16:] + np.array(parts, '<u4').tobytes() + u.astype('<i2').tobytes() + np.packbits(see, axis=1, bitorder='little').tobytes()
        open(f + '.new', 'wb').write(gzip.compress(b, 9, mtime=0)); os.replace(f + '.new', f); print(f'        {os.path.getsize(f) / 1e3:.0f} kB')
    return {r: np.unique(np.concatenate(x), axis=0) for r, x in seen.items() if x}


if __name__ == '__main__':
    from multiprocessing import Pool
    with Pool(4) as pool:
        all_ = list(pool.imap_unordered(one, sys.argv[3:] or F.ROOMS))
    for r in F.ROOMS if MODE == 'seen' else []:
        x = [a[r] for a in all_ if r in a]
        if x:
            x = np.unique(np.concatenate(x), axis=0); (x * .08).astype('<f4').tofile(f'{W}/seen_{r}.bin'); print(r, len(x), 'spots of skin')
