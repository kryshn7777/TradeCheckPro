#!/usr/bin/env python3
"""PITCH - solid.py: what one sees can be touched.   python3 tools/pitch/solid.py WORK   (after cover.py)
The cave as its walls know it (raw/field.bin.gz: bake.py, mend.py) and every rock that stands in front of them (data/kit, cover.py), as one distance: feet, hands, hook, light and the Mason
all ask that.  ->  public/pitch/data/field.bin.gz. Then once more: python3 tools/pitch/bake.py WORK nav"""
import gzip, json, os, sys
import numba as nb
import numpy as np
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree
import cover as C
import faults as F

RAW = os.path.join(C.HERE, 'raw/field.bin.gz')
b = gzip.open(RAW).read(); n = int.from_bytes(b[:4], 'little'); head = json.loads(b[4:4 + n]); o, l = head['at']['d']; h = head['h']
Q = np.frombuffer(b[4 + n + o:4 + n + o + l], np.int8).copy()
K = F.shapes(); rng = np.random.default_rng(1)
REACH = 1.3  # metres: further off it is the walls that count


@nb.njit
def true(d, h):
    """no place is further from the rock than the one beside it and the way there, and none is deeper in it: where the lists disagree, the nearer one is right"""
    a, b, c = d.shape
    for turn in range(4):
        r = (range(a), range(b), range(c)) if turn % 2 == 0 else (range(a - 1, -1, -1), range(b - 1, -1, -1), range(c - 1, -1, -1))
        for x in r[0]:
            for y in r[1]:
                for z in r[2]:
                    v = d[x, y, z]
                    for i in range(max(0, x - 1), min(a, x + 2)):
                        for j in range(max(0, y - 1), min(b, y + 2)):
                            for k in range(max(0, z - 1), min(c, z + 2)):
                                w = h * ((i - x) ** 2 + (j - y) ** 2 + (k - z) ** 2) ** .5; u = d[i, j, k]
                                if v > 0:
                                    v = min(v, max(u, 0.) + w)
                                else:
                                    v = max(v, min(u, 0.) - w)
                    d[x, y, z] = v


@nb.njit(parallel=True, fastmath=True)
def turns(X, T):
    """how much of all that one sees from each place is the inside of the shape: one in it, nought outside. It asks the whole shape, so a hole in a scan does no harm"""
    o = np.zeros(len(X))
    for i in nb.prange(len(X)):
        for k in range(len(T)):
            a, b, c = T[k, 0] - X[i], T[k, 1] - X[i], T[k, 2] - X[i]; l, m, n = np.sqrt((a * a).sum()), np.sqrt((b * b).sum()), np.sqrt((c * c).sum())
            v = a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])
            o[i] += np.arctan2(v, l * m * n + (a * b).sum() * n + (b * c).sum() * l + (c * a).sum() * m)
    return o / (2 * np.pi)


def shape(i):
    """of a scan: places all over it, close together; and how far every point of a lattice round it is from it, below nought inside (behind an open scan there is as much rock as one would think there was)"""
    f = f'{C.W}/kit/solid_{i}.npz'; p, t, name = K[i]
    a = np.linalg.norm(np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), axis=1); k = rng.choice(len(t), 9000, p=a / a.sum()); u, v = rng.random((2, 9000)); m = u + v > 1; u[m], v[m] = 1 - u[m], 1 - v[m]
    q = p[t[k, 0]] + (p[t[k, 1]] - p[t[k, 0]]) * u[:, None] + (p[t[k, 2]] - p[t[k, 0]]) * v[:, None]; tree = cKDTree(q)
    if not os.path.exists(f):
        x = np.linspace(-.62, .62, C.G); X = np.stack(np.meshgrid(x, x, x, indexing='ij'), -1).reshape(-1, 3); far = tree.query(X)[0]; p1, t1, _ = K1[i]
        g = np.where(turns(X, p1[t1].astype(np.float64)) > (.3 if C.SHAPES[i]['open'] else .5), -far, far).reshape(C.G, C.G, C.G); true(g, 1.24 / (C.G - 1)); np.savez_compressed(f, g=g.astype(np.float32))
    return tree, np.load(f)['g'].astype(float)


K1 = F.shapes(1)
SHAPE = [shape(i) for i in range(len(K))]
print('32 shapes', [round(float((g < 0).mean() * 1.24 ** 3), 2) for _, g in SHAPE], flush=True)
all_rocks = {r: F.rocks(r, K)[0] for r in F.ROOMS}


def solid(i):
    r = head['rooms'][i]; N, lo = np.array(r['n']), np.array(r['lo']); q = Q[r['at']:r['at'] + N.prod()]; d = (np.sign(q) * (q.astype(float) / 127) ** 2 * 8).reshape(N); was = d; d = np.full(N, 99.)
    for near in F.ROOMS[max(0, i - 1):i + 2]:
        for k in all_rocks[near]:
            s, c, sh = float(k['s']), k['c'].astype(float), int(k['k'][0]); w = C.SHAPES[sh]['r'] * s + REACH
            a, e = np.maximum(np.ceil((c - w - lo) / h), 0).astype(int), np.minimum(np.floor((c + w - lo) / h), N - 1).astype(int) + 1
            if (e <= a).any():
                continue
            g = np.stack(np.meshgrid(*[np.arange(a[j], e[j]) for j in range(3)], indexing='ij'), -1).reshape(-1, 3); x = (g * h + lo - c) / s
            t = k['q'] / np.linalg.norm(k['q']); v, z = -t[:3], t[3]; x = x + 2 * np.cross(v, np.cross(v, x) + z * x)  # (turned back)
            box = (np.abs(x) < .6199).all(1); m = np.zeros(len(x))
            m[box] = map_coordinates(SHAPE[sh][1], ((x[box] + .62) * (C.G - 1) / 1.24).T, order=1)
            m[~box] = SHAPE[sh][0].query(x[~box])[0]
            g = tuple(g.T); d[g] = np.minimum(d[g], m * s)
    true(d, h); d = np.minimum(d, was)  # (the walls' own numbers stay as they are: where two rooms meet, those are not distances)
    air = was > 0; print(r['id'].ljust(10), f'{((d < was - .02) & air).sum() * h ** 3:.0f} m3 of air nearer to rock than before, {((d < 0) & air).sum() * h ** 3:.0f} of them now rock', flush=True)
    return np.clip(np.sign(d) * np.sqrt(np.minimum(np.abs(d), 8) / 8) * 127, -127, 127).round().astype(np.int8).ravel()


if __name__ == '__main__':
    from multiprocessing import Pool
    with Pool(4) as pool:
        for r, q in zip(head['rooms'], pool.map(solid, range(len(head['rooms'])), 1)):
            Q[r['at']:r['at'] + len(q)] = q
    z = gzip.compress(b[:4 + n + o] + Q.tobytes() + b[4 + n + o + l:], 9, mtime=0)
    open(f'{C.DATA}/field.bin.gz', 'wb').write(z); print(f'field.bin.gz {len(z) / 1e6:.2f} MB')
