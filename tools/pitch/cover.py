#!/usr/bin/env python3
"""PITCH - cover.py: the cave built of real rocks.   python3 tools/pitch/cover.py WORK [room ...]   (after kit.py and "bake.py WORK where:room")
A skin bent to look like rock looks like cloth wherever it folds. So whole scanned rocks stand in front of it: the boulders that lie in the cave, each where bake.py had put its bare shape,
and over walls and roof as many more as it takes, the large ones first. For every place that is still bare thirty-two rocks are tried, turned some way; each is pushed into the wall until only
so much of it stands out, and the one that hides the most skin stays. Then it looks about as one who walks and climbs there does: wherever skin can still be seen, more rocks; what nobody
ever sees goes, and what would be seen from behind, and what is no more than a sticker on a larger one. What is left of the skin is the dark between them.
->  public/pitch/data/kit/<room>.bin.gz: how many rocks and glow-worms, 48 bytes a rock, 20 a worm (src/kit.js reads them; sight.py writes more behind them). After light.mjs: it is the headset's skin that must not be seen."""
import json, os, subprocess, sys, time, zlib, gzip
import numpy as np
import numba as nb

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
W = sys.argv[1]
DATA = os.path.join(HERE, '../../public/pitch/data')
HF = .4  # metres: the lattice of bake.py's distances
FINE = .1  # and of the ones made here, from the skin itself
G = 56  # a shape's own little lattice of distances, this many a side, over -.62 .. .62
clock = time.time()


def say(*a):
    print(f'[{time.time() - clock:5.1f}]', *a, flush=True)


def unit(v):
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


# ---- the kit
LAYERS = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'm1', 'm2', 'sm', 'f1', 'f2', 'c1', 'c2', 'ms']
SHAPES = []
for l in LAYERS:
    if not os.path.exists(f'{W}/kit/{l}.npz'):
        print('no', l); continue
    z = np.load(f'{W}/kit/{l}.npz', allow_pickle=True)
    for n in z['names']:
        p, f, w = z[f'{n}/p'].astype(float), z[f'{n}/f'], z[f'{n}/w']
        q = np.zeros((w.max() + 1, 3)); q[w] = p; t = w[f]
        cr = np.cross(q[t[:, 1]] - q[t[:, 0]], q[t[:, 2]] - q[t[:, 0]]); a = np.linalg.norm(cr, axis=1) / 2
        e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [0, 2]]]), 1); u, c = np.unique(e, axis=0, return_counts=True)
        rim = np.unique(u[c == 1])
        front = cr.sum(0) / (2 * a.sum())
        SHAPES.append(dict(name=str(n), layer=LAYERS.index(l), q=q, t=t, n=unit(cr), a=a, rim=q[rim], front=front, open=len(rim) > 40, r=np.linalg.norm(q, axis=1).max()))
NO = {s['name']: i for i, s in enumerate(SHAPES)}
M = 420
rng0 = np.random.default_rng(4)
SP, SA, SR, SG = np.zeros((len(SHAPES), M, 3)), np.zeros(len(SHAPES)), np.zeros((len(SHAPES), 60, 3)), np.ones((len(SHAPES), G, G, G), np.float32)
RN = np.zeros(len(SHAPES), int)


def grid(s):
    """how far every point of the lattice is from the shape: below nought in it. Past the rim of an open scan there is no inside"""
    x = np.linspace(-.62, .62, G); X = np.stack(np.meshgrid(x, x, x, indexing='ij'), -1).reshape(-1, 3)
    q, t = s['q'], s['t']
    mid = q[t].mean(1); m = np.r_[mid, (q[t[:, 0]] + mid) / 2, (q[t[:, 1]] + mid) / 2, (q[t[:, 2]] + mid) / 2]; n = np.r_[s['n'], s['n'], s['n'], s['n']]
    d, j = cKDTree(m).query(X, k=5)
    side = np.einsum('ijk,ijk->ij', X[:, None] - m[j], n[j]).mean(1)
    out = np.where(side < 0, -d[:, 0], d[:, 0])
    if s['open'] and len(s['rim']):
        r = cKDTree(s['rim']).query(X)[0]
        out = np.where((out < 0) & (r < d[:, 0] * 1.25 + .01), .05, out)
    return out.reshape(G, G, G).astype(np.float32)


for i, s in enumerate(SHAPES):
    k = rng0.choice(len(s['a']), M, p=s['a'] / s['a'].sum()); u, v = rng0.random((2, M)); fl = u + v > 1; u[fl], v[fl] = 1 - u[fl], 1 - v[fl]
    a, b, c = (s['q'][s['t'][k, j]] for j in range(3))
    SP[i] = a + (b - a) * u[:, None] + (c - a) * v[:, None]; SA[i] = s['a'].sum()
    if s['open']:
        RN[i] = 60; SR[i] = s['rim'][rng0.integers(len(s['rim']), size=60)]
    c = f"{W}/kit/sdf56_{s['name']}.npy"
    if not os.path.exists(c) or os.path.getmtime(c) < os.path.getmtime(f"{W}/kit/{LAYERS[s['layer']]}.npz"):
        np.save(c, grid(s))
    SG[i] = np.load(c)


@nb.njit(fastmath=True, cache=True)
def dist(d, lo, h, x, y, z):
    fx, fy, fz = (x - lo[0]) / h, (y - lo[1]) / h, (z - lo[2]) / h
    i, j, k = int(np.floor(fx)), int(np.floor(fy)), int(np.floor(fz))
    if i < 0 or j < 0 or k < 0 or i > d.shape[0] - 2 or j > d.shape[1] - 2 or k > d.shape[2] - 2:
        return -1.
    u, v, w = fx - i, fy - j, fz - k
    a = d[i, j, k] * (1 - w) + d[i, j, k + 1] * w; b = d[i, j + 1, k] * (1 - w) + d[i, j + 1, k + 1] * w
    c = d[i + 1, j, k] * (1 - w) + d[i + 1, j, k + 1] * w; e = d[i + 1, j + 1, k] * (1 - w) + d[i + 1, j + 1, k + 1] * w
    return (a * (1 - v) + b * v) * (1 - u) + (c * (1 - v) + e * v) * u


@nb.njit(fastmath=True, cache=True)
def dists(d, lo, h, Q):
    o = np.empty(len(Q))
    for i in range(len(Q)):
        o[i] = dist(d, lo, h, Q[i, 0], Q[i, 1], Q[i, 2])
    return o


@nb.njit(fastmath=True, cache=True)
def inside(g, x, y, z):
    """a shape's own distance at a place in its own frame"""
    q = (G - 1) / 1.24
    fx, fy, fz = (x + .62) * q, (y + .62) * q, (z + .62) * q
    if fx < 0 or fy < 0 or fz < 0 or fx >= G - 1 or fy >= G - 1 or fz >= G - 1:
        return 1.
    i, j, k = int(fx), int(fy), int(fz); u, v, w = fx - i, fy - j, fz - k
    a = g[i, j, k] * (1 - w) + g[i, j, k + 1] * w; b = g[i, j + 1, k] * (1 - w) + g[i, j + 1, k + 1] * w
    c = g[i + 1, j, k] * (1 - w) + g[i + 1, j, k + 1] * w; e = g[i + 1, j + 1, k] * (1 - w) + g[i + 1, j + 1, k + 1] * w
    return (a * (1 - v) + b * v) * (1 - u) + (c * (1 - v) + e * v) * u


@nb.njit(parallel=True, fastmath=True, cache=True)
def fit(x, n, sh, R, s, out_, d, lo, h, SP, SR, RN, SG, X, free):
    """each of these rocks at x, pushed into the wall until out_ of it stands in the air: where its middle is then, and how much bare skin it hides"""
    K = len(sh); score = np.full(K, -1.); C = np.zeros((K, 3))
    for k in nb.prange(K):
        m = SP.shape[1]; q = np.zeros((m, 3)); top = -1e9
        for i in range(m):
            for a in range(3):
                q[i, a] = (R[k, a, 0] * SP[sh[k], i, 0] + R[k, a, 1] * SP[sh[k], i, 1] + R[k, a, 2] * SP[sh[k], i, 2]) * s[k]
            top = max(top, q[i, 0] * n[0] + q[i, 1] * n[1] + q[i, 2] * n[2])
        up = out_[k] - top; most = 0.
        for it in range(5):
            most = -1.
            for i in range(m):
                most = max(most, dist(d, lo, h, x[0] + n[0] * up + q[i, 0], x[1] + n[1] * up + q[i, 1], x[2] + n[2] * up + q[i, 2]))
            if abs(most - out_[k]) < .012:
                break
            up += (out_[k] - most) * .9
        if most > out_[k] * 1.2 + .01 or most < out_[k] * .5:
            continue
        for a in range(3):
            C[k, a] = x[a] + n[a] * up
        bad = 0
        for i in range(RN[sh[k]]):
            p0 = C[k, 0] + (R[k, 0, 0] * SR[sh[k], i, 0] + R[k, 0, 1] * SR[sh[k], i, 1] + R[k, 0, 2] * SR[sh[k], i, 2]) * s[k]
            p1 = C[k, 1] + (R[k, 1, 0] * SR[sh[k], i, 0] + R[k, 1, 1] * SR[sh[k], i, 1] + R[k, 1, 2] * SR[sh[k], i, 2]) * s[k]
            p2 = C[k, 2] + (R[k, 2, 0] * SR[sh[k], i, 0] + R[k, 2, 1] * SR[sh[k], i, 1] + R[k, 2, 2] * SR[sh[k], i, 2]) * s[k]
            bad += dist(d, lo, h, p0, p1, p2) > .0
        if bad > 1:
            continue
        g = 0.
        for i in range(len(X)):
            if free[i] == 0:
                continue
            a, b, c = (X[i, 0] - C[k, 0]) / s[k], (X[i, 1] - C[k, 1]) / s[k], (X[i, 2] - C[k, 2]) / s[k]
            if a * a + b * b + c * c > .8:
                continue
            e = inside(SG[sh[k]], R[k, 0, 0] * a + R[k, 1, 0] * b + R[k, 2, 0] * c, R[k, 0, 1] * a + R[k, 1, 1] * b + R[k, 2, 1] * c, R[k, 0, 2] * a + R[k, 1, 2] * b + R[k, 2, 2] * c)
            if e * s[k] < -.01:
                g += free[i]
        score[k] = g
    return score, C


@nb.njit(fastmath=True, cache=True)
def hides(X, R, s, c, g):
    o = np.zeros(len(X), np.bool_)
    for i in range(len(X)):
        a, b, e = (X[i, 0] - c[0]) / s, (X[i, 1] - c[1]) / s, (X[i, 2] - c[2]) / s
        if a * a + b * b + e * e < .8:
            o[i] = inside(g, R[0, 0] * a + R[1, 0] * b + R[2, 0] * e, R[0, 1] * a + R[1, 1] * b + R[2, 1] * e, R[0, 2] * a + R[1, 2] * b + R[2, 2] * e) * s < -.01
    return o


def turn(n, up, rng, lean=None):
    """a rotation that brings n onto up; lean: what then shall point as far up as it can (else any way round)"""
    def basis(v, t):
        v = unit(v); t = t - v * (t @ v)
        if np.linalg.norm(t) < 1e-3:
            t = np.array([1., 0, 0]) - v * v[0]
        t = unit(t)
        return np.stack([t, v, np.cross(t, v)], 1)
    if lean is not None and abs(unit(up)[1]) < .8:
        return basis(up, np.array([0, 1., 0]) + rng.normal(0, .18, 3)) @ basis(n, lean).T
    return basis(up, rng.normal(size=3)) @ basis(n, rng.normal(size=3)).T


def quat(R):
    """x y z w"""
    w = np.sqrt(np.maximum(0, 1 + R[0, 0] + R[1, 1] + R[2, 2])) / 2; x = np.sqrt(np.maximum(0, 1 + R[0, 0] - R[1, 1] - R[2, 2])) / 2
    y = np.sqrt(np.maximum(0, 1 - R[0, 0] + R[1, 1] - R[2, 2])) / 2; z = np.sqrt(np.maximum(0, 1 - R[0, 0] - R[1, 1] + R[2, 2])) / 2
    q = np.array([np.copysign(x, R[2, 1] - R[1, 2]), np.copysign(y, R[0, 2] - R[2, 0]), np.copysign(z, R[1, 0] - R[0, 1]), w])
    return q / np.linalg.norm(q)


def read(name):
    b = gzip.open(f'{HERE}/raw/{name}.bin.gz').read(); n = int.from_bytes(b[:4], 'little'); h = json.loads(b[4:4 + n])
    return h, {k: b[4 + n + o:4 + n + o + l] for k, (o, l) in h['at'].items()}


def among(names):
    return [i for i, s in enumerate(SHAPES) if any(s['name'].startswith(n) for n in names)]


BLOCK = among(['boulder_01', 'namaqualand_boulder_0', 'rock_moss_set', 'rock_07', 'rock_09'])
SLAB = among(['rock_face', 'namaqualand_cliff', 'mountainside'])
SMALL = among(['rock_moss_set', 'namaqualand_rocks', 'rock_07', 'rock_09', 'stone_01', 'namaqualand_boulder_0'])
# what is tried, in this order: shapes, size in metres, how far it may stand out, how much bare skin it must hide (of its size squared), how many vain tries before the next
STEPS = [(SLAB, (2.6, 6.0), (.16, .34), .14, 90), (SLAB + BLOCK, (1.5, 3.2), (.14, .30), .12, 260), (BLOCK, (.8, 1.7), (.10, .24), .12, 500), (SMALL, (.38, .9), (.06, .15), .14, 700)]


def finer(d, lo, X, XN, tree):
    """the distances again at a tenth of a metre, near the rock from the skin one sees: bake.py's know nothing of its relief"""
    from scipy.ndimage import map_coordinates
    a, b = np.maximum(lo, X.min(0) - .8), np.minimum(lo + (np.array(d.shape) - 1) * HF, X.max(0) + .8)
    n = np.ceil((b - a) / FINE).astype(int) + 1
    o = np.empty(n, np.float32)
    jj, kk = np.meshgrid(a[1] + np.arange(n[1]) * FINE, a[2] + np.arange(n[2]) * FINE, indexing='ij')
    for i in range(0, n[0], 24):
        x = a[0] + np.arange(i, min(n[0], i + 24)) * FINE
        Q = np.stack([np.broadcast_to(x[:, None, None], (len(x), *jj.shape)), np.broadcast_to(jj, (len(x), *jj.shape)), np.broadcast_to(kk, (len(x), *jj.shape))], -1).reshape(-1, 3)
        v = map_coordinates(d, ((Q - lo) / HF).T, order=1, mode='nearest')
        m = np.flatnonzero(np.abs(v) < .7)
        t, j = tree.query(Q[m], k=5, workers=4)
        side = np.einsum('ijk,ijk->ij', Q[m][:, None] - X[j], XN[j]).mean(1)
        v[m] = np.where(side < 0, -1, 1) * np.maximum(np.abs(side), t[:, 0] * .7)
        o[i:i + len(x)] = v.reshape(len(x), *jj.shape)
    return o.astype(np.float64), a


def looks(name):
    way_(name, np.zeros((1, 3)))
    return next(r['look'] for r in _way if r['id'] == name)


def room(name):
    rng = np.random.default_rng(zlib.crc32(name.encode()))
    f = np.load(f'{W}/field_{name}.npz'); d, lo = f['d'].astype(np.float64), f['lo'].astype(np.float64)
    h, B = read(name)
    V = np.frombuffer(B['v'], np.uint8).reshape(-1, 20); I = np.frombuffer(B['i'], '<u4').reshape(-1, 3).astype(np.int64)
    a, b = np.array(h['min']), np.array(h['max']); P = a + V[:, :6].copy().view('<u2').astype(np.float64) / 65535 * (b - a)
    N = V[:, 8:11].view(np.int8) / 127.; L = V[:, 12:16] / 255.; X4 = V[:, 16:20] / 255.; kind = V[:, 6] >> 6
    sk = I[(kind[I] == 0).all(1)]
    cr = np.cross(P[sk[:, 1]] - P[sk[:, 0]], P[sk[:, 2]] - P[sk[:, 0]]); ar = np.linalg.norm(cr, axis=1) / 2
    many = int(min(150000, ar.sum() * 70)); k = rng.choice(len(sk), many, p=ar / ar.sum()); u, v = rng.random((2, many)); o = u + v > 1; u[o], v[o] = 1 - u[o], 1 - v[o]
    w3 = np.c_[1 - u - v, u, v]
    at = lambda A: (A[sk[k]] * w3[..., None]).sum(1)
    X, XN, XL, XM = at(P), unit(at(N)), at(L), at(X4)
    seam = at((V[:, 7:8].astype(float) - 128) / 127)[:, 0]
    each = ar.sum() / many
    want = np.full(many, each)
    want[XN[:, 1] > .72] = 0  # the ground is walked on
    if looks(name)['flow'] > 0:
        want[XM[:, 2] > .45] = 0  # what water has laid over the rock stays
    tree = cKDTree(X)
    d, lo = finer(d, lo, X, XN, tree)
    calm = np.ones(many, bool)  # (where what people left lies, nothing is laid)
    for c in clear(name, h, B):
        calm[tree.query_ball_point(c[:3], c[3])] = False
    want[~calm] = 0
    free = want.copy()
    rocks = []  # shape, R, size, middle, 1 if it was there before
    z = np.load(f'{W}/where_{name}.npz')
    for n, lod, M_, c in zip(z['name'], z['lod'], z['M'], z['c']):
        if str(n) not in NO:
            continue
        U, S_, Vt = np.linalg.svd(M_); R, s_, sh, c = U @ Vt, float(S_.mean()), NO[str(n)], c.copy()
        # it lies in the ground, not over it, and where a scan is open below one does not see that
        for _ in range(10):
            q = c + np.r_[SP[sh], SR[sh]] @ R.T * s_; e = dists(d, lo, FINE, q); rim = (e[M:] > 0).sum() if RN[sh] else 0
            if e.min() < -.02 * s_ - .004 and rim < 4:
                break
            near = tree.query(q[:M][np.argsort(e[:M])[:12]])[1]; c -= unit(XN[near].mean(0)) * max(.05 * s_, e.min() + .02 * s_ + .005)
        rocks.append((sh, R, s_, c, 1))
    for r in rocks:
        j = np.array(tree.query_ball_point(r[3], r[2] * .9), int)
        if len(j):
            free[j[hides(X[j], r[1], r[2], r[3], SG[r[0]])]] = 0
    say(name, f'{ar.sum():.0f} m2, to cover {want.sum():.0f}, bare {free.sum():.0f},', len(rocks), 'rocks there')
    if AGAIN:  # (those of last time, but for what stands in the way)
        b = gzip.open(f'{DATA}/kit/{name}.bin.gz').read(); O = np.frombuffer(b[16:16 + 48 * int.from_bytes(b[:4], 'little')], np.dtype([('c', '<f4', 3), ('s', '<f4'), ('q', '<i2', 4), ('k', 'u1', 4), ('r', 'u1', 20)])); rocks = []
        for o in O:
            x, y, z_, w = o['q'] / np.linalg.norm(o['q']); R = np.array([[1 - 2 * (y * y + z_ * z_), 2 * (x * y - z_ * w), 2 * (x * z_ + y * w)], [2 * (x * y + z_ * w), 1 - 2 * (x * x + z_ * z_), 2 * (y * z_ - x * w)], [2 * (x * z_ - y * w), 2 * (y * z_ + x * w), 1 - 2 * (x * x + y * y)]])
            c, sh = o['c'].astype(float), int(o['k'][0]); q = c + SP[sh] @ R.T * float(o['s']); e = dists(d, lo, FINE, q) > .17
            if not (e.any() and way_(name, q[e]).min() < .92):
                rocks.append((sh, R, float(o['s']), c, int(o['k'][3])))
        say(f'   {len(O) - len(rocks)} of {len(O)} stood in the way')
    for ids, size, out_, need, vain in [] if AGAIN else STEPS:
        miss = got = 0
        while miss < vain:
            bare = np.flatnonzero(free > 0)
            if len(bare) < 50:
                break
            i = bare[rng.integers(len(bare))]
            near = np.array(tree.query_ball_point(X[i], .5), int); n = unit(XN[near].mean(0) + XN[i] * .3)
            K = 32
            sh = rng.choice(ids, K); s = size[0] * (size[1] / size[0]) ** rng.random(K); o_ = rng.uniform(*out_, K) * (1 if n[1] > -.5 else 1.15)
            R = np.stack([turn(SHAPES[q]['front'] + rng.normal(0, .12, 3) if SHAPES[q]['open'] else rng.normal(size=3), n + rng.normal(0, .1, 3), rng, np.array([0, 1., 0]) if q in SLAB else None) for q in sh])
            j = np.array(tree.query_ball_point(X[i], s.max() * 1.1), int)
            g, C = fit(X[i], n, sh, R, s, o_, d, lo, FINE, SP, SR, RN, SG, X[j], free[j])
            g = g / s ** 1.6
            b_ = int(g.argmax())
            if g[b_] * s[b_] ** 1.6 < need * s[b_] ** 2:
                miss += 1; continue
            q = C[b_] + SP[sh[b_]] @ R[b_].T * s[b_]
            e = dists(d, lo, FINE, q) > .03
            if e.any() and way_(name, q[e]).min() < .95:
                miss += 1; continue
            rocks.append((int(sh[b_]), R[b_], float(s[b_]), C[b_], 0)); got += 1
            free[j[hides(X[j], R[b_], s[b_], C[b_], SG[sh[b_]])]] = 0
        say(f'   {size[0]}-{size[1]} m: {got}, bare {free.sum():.0f} m2 = {100 * free.sum() / want.sum():.0f} %')
    rocks = seen(name, rocks, tree, X, XN, want, calm, d, lo, rng)
    write(name, h, rocks, tree, X, XN, XL, XM, seam, d, lo, FINE, worms(h, B, rocks, tree, X, XN))


K0 = None


def scene(rocks, more):
    """all there is to see: the triangles of every rock, then those of the headset's own skin. And whose each one is"""
    from embreex import rtcore_scene as rt
    from embreex.mesh_construction import TriangleMesh
    global K0
    if K0 is None:
        import faults
        K0 = faults.shapes()
    t = [K0[r[0]][0][K0[r[0]][1]] @ r[1].T * r[2] + r[3] for r in rocks]
    who = np.repeat(np.arange(len(t)), [len(x) for x in t]); T = np.concatenate([*t, more]).astype(np.float32)
    s = rt.EmbreeScene(); TriangleMesh(s, T)
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); return s, T, unit(n), who


def seen(name, rocks, tree, X, XN, want, calm, d, lo, rng):
    import faults
    want = np.where(want > 0, 1, (XN[:, 1] > .72) & (XN[:, 1] < .84) & calm); kind, Q, *_ = faults.skin(name); D = faults.ball(2600).astype(np.float32)
    # where one may be: on the way, and hanging somewhere in the air near rock
    w = faults.stands(name); a = np.array(d.shape) * FINE + lo
    air = rng.uniform(np.maximum(lo, X.min(0)), np.minimum(a, X.max(0)), (40000, 3)); e = dists(d, lo, FINE, air); air = air[(e > .45) & (e < 2.5)]
    E = np.concatenate([w + rng.normal(0, .25, w.shape), air[:max(40, len(w))]]); E = E[dists(d, lo, FINE, E) > .2]
    o = np.repeat(E, len(D), 0).astype(np.float32); dr = np.tile(D, (len(E), 1))
    for turn_ in range(5):
        s, T, n, who = scene(rocks, Q); m = len(who); r = s.run(o, dr, output=True); f = r['primID']; t = r['tfar']; ok = (f >= 0) & (t < 16)
        rk = ok & (f < m); back = rk & (np.einsum('ij,ij->i', n[f], dr) > 0)
        hits, behind = np.bincount(who[f[rk]], minlength=len(rocks)), np.bincount(who[f[back]], minlength=len(rocks))
        # how thick is what one sees of a rock, before the next thing behind it?
        p = o + dr * t[:, None]; i = np.flatnonzero(rk & ~back); q = p[i] + dr[i] * .004; thick = np.zeros(len(i)); go = np.arange(len(i)); own = who[f[i]]
        for _ in range(3):
            r2 = s.run(q[go].astype(np.float32), dr[i[go]], output=True); f2 = r2['primID']; w2 = np.where((f2 >= 0) & (f2 < m), who[np.minimum(f2, m - 1)], -1)
            thick[go] += np.where(f2 >= 0, r2['tfar'], 9); q[go] += dr[i[go]] * (np.minimum(r2['tfar'], 9)[:, None] + .004); go = go[w2 == own[go]]
        k = np.lexsort((thick, own)); first = np.searchsorted(own[k], np.arange(len(rocks))); c = np.bincount(own, minlength=len(rocks))
        flat = np.array([c[j] > 0 and thick[k[first[j] + int(c[j] * .8)]] < .05 for j in range(len(rocks))])
        bad = (hits == 0) | (behind > np.maximum(2, hits * .04)) | flat
        sk = ok & ~rk & (kind[np.maximum(f - m, 0)] == 0) & (n[f][:, 1] < .84)
        bare = np.flatnonzero(sk); j = tree.query(p[bare])[1]; bare, j = bare[want[j] > 0], j[want[j] > 0]
        say(f'   look {turn_}: {len(E)} places, rocks {len(rocks)}, of them {(hits == 0).sum()} unseen, {((behind > np.maximum(2, hits * .04))).sum()} seen from behind, {flat.sum()} stickers; skin {100 * len(bare) / ok.sum():.1f} % of what one sees (and {100 * (sk.sum() - len(bare)) / ok.sum():.1f} % that is to stay)')
        if turn_ == 4:
            return [r_ for r_, b in zip(rocks, hits == 0) if not b]
        rocks = [r_ for r_, b in zip(rocks, bad) if not b]
        P = p[bare].astype(float); at = cKDTree(P); free = np.ones(len(P)); miss = 0; got = 0
        while miss < (700 if turn_ else 160) and free.sum() > len(P) * .02:
            k_ = np.flatnonzero(free); i = k_[rng.integers(len(k_))]; x = X[j[i]]; near = tree.query_ball_point(x, .4); nn = unit(XN[near].mean(0) + XN[j[i]] * .4); tight = way_(name, x[None])[0] < 1.3; many = at.query_ball_point(x, .6, return_length=True)
            ids = (BLOCK + SMALL if turn_ else SLAB + BLOCK + BLOCK) if not tight else SMALL + BLOCK
            K = 32; sh = rng.choice(ids, K); sz = np.exp(rng.uniform(np.log(.35 if turn_ or tight else .6), np.log(1.3 if tight else 1.8 if turn_ else 2.6), K)); o_ = rng.uniform(.05, .15, K) if tight else rng.uniform(.10, .30, K) * np.clip(sz, .5, 1.1)
            R = np.stack([turn(SHAPES[q_]['front'] + rng.normal(0, .12, 3) if SHAPES[q_]['open'] else rng.normal(size=3), nn + rng.normal(0, .15, 3), rng, np.array([0, 1., 0]) if q_ in SLAB else None) for q_ in sh])
            jj = np.array(at.query_ball_point(x, sz.max() * .8), int)
            if len(jj) == 0:
                free[i] = 0; continue
            g, C = fit(x, nn, sh, R, sz, o_, d, lo, FINE, SP, SR, RN, SG, P[jj], free[jj]); g /= sz ** .5; b = int(g.argmax())
            q = C[b] + SP[sh[b]] @ R[b].T * sz[b]; e = dists(d, lo, FINE, q) > .17
            if g[b] * sz[b] ** .5 < 5 or (e.any() and way_(name, q[e]).min() < .95):
                miss += 1; free[i] = 0 if miss % 4 == 0 else free[i]; continue
            rocks.append((int(sh[b]), R[b], float(sz[b]), C[b], 0)); got += 1; free[jj[hides(P[jj], R[b], sz[b], C[b], SG[sh[b]])]] = 0


def worms(h, B, rocks, tree, X, XN):
    """the glow-worms hang from what is there now"""
    if 'w' not in h['at']:
        return np.zeros((0, 5), '<f4')
    w = np.frombuffer(B['w'], '<f4').reshape(-1, 5).copy(); s, *_ = scene(rocks, np.zeros((1, 3, 3)))
    n = unit(XN[tree.query(w[:, :3].astype(float))[1]]); o = w[:, :3] + n * .5; r = s.run(o.astype(np.float32), (-n).astype(np.float32), output=True); ok = (r['primID'] >= 0) & (r['tfar'] < .6)
    w[ok, :3] = (o - n * (r['tfar'][:, None] - .01))[ok]; say(f'   {ok.sum()} of {len(w)} glow-worms moved'); return w


_way = None


def way_(name, P):
    global _way, _open
    if _way is None:
        sys.path.insert(0, HERE)
        import cave
        _way = cave.ROOMS
        # (and the way as it is, through the middle of the open: that line by hand runs through a rock here and there. bake.py nav, from before there were any more of them)
        b = gzip.open(f'{HERE}/raw/nav.bin.gz').read(); n = int.from_bytes(b[:4], 'little'); o, l = json.loads(b[4:4 + n])['at']['w']; w = np.frombuffer(b[4 + n + o:4 + n + o + l], '<f4').reshape(-1, 3).astype(float)
        _open = cKDTree(np.concatenate([w[:-1] + (w[1:] - w[:-1]) * t for t in np.linspace(0, 1, 9)]))
    i = [r['id'] for r in _way].index(name); d = np.full(len(P), 1e9)
    for r in _way[max(0, i - 1):i + 2]:
        for g in (r['guide'], r.get('side', [])):
            for a, b in zip(g, g[1:]):
                a, b = np.array(a, float)[:3], np.array(b, float)[:3]; t = np.clip(((P - a) @ (b - a)) / max((b - a) @ (b - a), 1e-9), 0, 1); d = np.minimum(d, np.linalg.norm(P - a - t[:, None] * (b - a), axis=1))
    return np.minimum(d, _open.query(P)[0])


def clear(name, h, B):
    """where nothing may be covered: what people left, batteries"""
    o = []
    js = os.path.join(HERE, '../../public/pitch/src/places.js')
    t = subprocess.run(['node', '--input-type=module', '-e', f"import * as P from 'file://{os.path.abspath(js)}'; console.log(JSON.stringify(P))"], capture_output=True, text=True).stdout
    P = json.loads(t)

    def dig(v):
        if isinstance(v, list) and len(v) >= 3 and all(isinstance(x, (int, float)) for x in v[:3]):
            o.append((*v[:3], .45))
        elif isinstance(v, (list, dict)):
            for x in (v.values() if isinstance(v, dict) else v):
                dig(x)
    dig(P)
    for q in h.get('things', []):
        for x in q.values() if isinstance(q, dict) else [q]:
            dig(x)
    return [c for c in o if all(h['min'][k] - 1 < c[k] < h['max'][k] + 1 for k in range(3))]


def write(name, h, rocks, tree, X, XN, XL, XM, seam, d, lo, hf, worm):
    """48 bytes each: middle 3 x f32, size f32; turn 4 x i16; shape, tone, seam, 1 if it lies there by itself; the light there (root) and how closed in it is; where the light comes from and how wet;
    which way the wall behind looks, and how deep the rock sits in it (1/64 of its size)"""
    T = np.dtype([('c', '<f4', 3), ('s', '<f4'), ('q', '<i2', 4), ('k', 'u1', 4), ('l', 'u1', 4), ('d', 'i1', 4), ('n', 'i1', 4), ('m', 'u1', 4), ('x', 'u1', 4)])
    O = np.zeros(len(rocks), T); rng = np.random.default_rng(9)
    for i, (sh, R, s, c, old) in enumerate(rocks):
        q = c + SP[sh] @ R.T * s; e = dists(d, lo, hf, q)
        vis = q[e > 0] if (e > 0).sum() > 8 else q[np.argsort(-e)[:12]]
        j = tree.query(vis, k=3)[1].ravel(); n = unit(XN[j].mean(0)); l = (XL[j, :3] ** 2).mean(0); lum = (XL[j, :3] ** 2).sum(1)
        g = (XN[j] * lum[:, None]).sum(0) / (lum.sum() + 1e-9); mid = X[j].mean(0)
        O[i] = (c, s, np.round(quat(R) * 32767), (sh, 1 + rng.integers(250), np.clip(round(128 + 127 * float(seam[j].mean())), 0, 255), old), np.r_[np.round(np.sqrt(l) * 255), np.round(XL[j, 3].max() * 255)],
                np.r_[np.round(g * 127), np.round(XM[j, 3].mean() * 127)], np.r_[np.round(n * 127), np.clip(np.round((mid - c) @ n / s * 64), -127, 127)], np.round(XM[j].mean(0) * 255), (0, 0, 0, 0))
    os.makedirs(f'{DATA}/kit', exist_ok=True)
    o = np.argsort(-O['s'], kind='stable'); O = O[o]
    b = np.array([len(O), len(worm), 0, 0], '<u4').tobytes() + O.tobytes() + worm.astype('<f4').tobytes()
    with open(f'{DATA}/kit/{name}.bin.gz', 'wb') as f_:
        f_.write(gzip.compress(b, 9, mtime=0))
    np.savez_compressed(f'{W}/cover_{name}.npz', o=O)
    say(name, len(O), 'rocks', f'{os.path.getsize(f"{DATA}/kit/{name}.bin.gz") / 1e3:.0f} kB')


AGAIN = '--again' in sys.argv
for r in ([a for a in sys.argv[2:] if a[0] != '-'] if __name__ == '__main__' else []) or ([] if __name__ != '__main__' else ['mouth', 'choke', 'dripstone', 'pitch', 'glow', 'crawl', 'crystal', 'camp', 'throat', 'sump', 'river', 'hall']):
    room(r)
