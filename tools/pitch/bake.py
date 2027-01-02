#!/usr/bin/env python3
"""PITCH - bake.py: the cave as files the game loads.   python3 tools/pitch/bake.py WORK [room ids | sdf | nav ...]   (WORK/rocks.npz from rocks.py)
Writes tools/pitch/raw/<room>.bin.gz (what one room looks like: one vertex buffer, index lists by cells of 7 m, baked light and occlusion, things in it),
raw/field.bin.gz (distance to the rock, all rooms: solid.py puts the scanned rocks into it, for collision, rope, the Mason, sound) and public/pitch/data/nav.bin.gz (where the Mason can
crawl; after solid.py)."""
import gzip, json, os, sys, time
import numpy as np
import pyfqmr
from numba import njit, prange
from scipy.ndimage import distance_transform_edt
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes
import field as F
from PIL import Image
from cave import ROOMS, SUN, SPAWN, GOAL

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '../../public/pitch/data')
os.makedirs(OUT, exist_ok=True)
W = sys.argv[1]
H = .2  # m: the lattice the rock is cut from; all rooms share it, so they meet without a seam
HF = .4  # m: the lattice of the distance field
HUG = 1.12  # m: how far the Mason's head rides above the rock (see src/mason.js)
C, A = F.prims(ROOMS, 'carve'), F.prims(ROOMS, 'add')
SKY = 5.6
SKIN = .23  # of the triangles of the fine lattice, the ones that matter
sun = np.array(SUN) / np.linalg.norm(SUN)
clock = time.time()


def say(*a):
    print(f'[{time.time() - clock:5.1f}]', *a, flush=True)


def box(i):
    r = ROOMS[i]
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    for p in r['carve']:
        if p[0] == 'cap':
            a, b, q = np.array(p[1]), np.array(p[2]), max(p[3], p[4])
            lo = np.minimum(lo, np.minimum(a, b) - q); hi = np.maximum(hi, np.maximum(a, b) + q)
        else:
            lo = np.minimum(lo, np.array(p[1]) - p[2]); hi = np.maximum(hi, np.array(p[1]) + p[2])
    m = np.array([2.8, 2.6, 2.8])
    lo = np.floor((lo - m) / HF) * HF; hi = np.ceil((hi + m) / HF) * HF
    return lo, np.round((hi - lo) / H).astype(int) + 1


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(P, q, o=0.0):
    return _noise(np.asarray(P, np.float64) * q + o)


@njit(parallel=True)
def _noise(P):
    o = np.empty(len(P))
    for i in prange(len(P)):
        o[i] = F.noise(P[i, 0], P[i, 1], P[i, 2])
    return o


def normals(P, T):
    n = np.zeros((len(P), 3))
    c = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    for k in range(3):
        np.add.at(n, T[:, k], c)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def compact(P, T, *more):
    u, inv = np.unique(T, return_inverse=True)
    return (P[u], inv.reshape(-1, 3)) + tuple(m[u] for m in more)


def seg(P, a, b):
    a, b = np.array(a, float), np.array(b, float)
    d = b - a
    t = np.clip(((P - a) @ d) / max(d @ d, 1e-9), 0, 1)
    return np.linalg.norm(P - a - t[:, None] * d, axis=1)


CLIFFS = ['marble_cliff_05', 'marble_cliff_06', 'dark_rock_02', 'marble_cliff_04']


def reliefs():
    """the heights of the scanned cliffs, in standard deviations"""
    o = []
    for n in CLIFFS:
        h = np.asarray(Image.open(f'{W}/tex/{n}_disp.png')).astype(np.float64)
        h = h if h.ndim == 2 else h[..., 0]
        k = h.shape[0] // 1024
        h = h.reshape(1024, k, 1024, k).mean((1, 3))
        o.append(np.clip((h - h.mean()) / h.std(), -2.6, 2.4))
    return np.array(o, np.float32)


def looks(i):
    """second stone, shared stones at the two ends, flowstone: what field.skin() wants to know"""
    k = ROOMS[i]['look']
    return np.array([k['a'], k['b'], ROOMS[max(0, i - 1)]['look']['b'], k['b'], k['flow']], np.float64)


def way(i, P):
    """distance to the ways through this room and its neighbours"""
    d = np.full(len(P), 1e9)
    for r in ROOMS[max(0, i - 1):i + 2]:
        for g in (r['guide'], r.get('side', [])):
            for a, b in zip(g, g[1:]):
                d = np.minimum(d, seg(P, a, b))
    a = ROOMS[i]['guide'][-1]
    if i + 1 < len(ROOMS):
        d = np.minimum(d, seg(P, a, ROOMS[i + 1]['guide'][0]))
    return d


def turn(n, up, rng):
    """a rotation that brings `n` (or a random side) onto `up`, with a random turn round it"""
    def basis(v, t):
        v = v / np.linalg.norm(v)
        t = t - v * (t @ v)
        if np.linalg.norm(t) < 1e-3:
            t = np.array([1.0, 0, 0]) - v * v[0]
        t /= np.linalg.norm(t)
        return np.stack([t, v, np.cross(t, v)], 1)
    return basis(up, rng.normal(size=3)) @ basis(n, rng.normal(size=3)).T


@njit(parallel=True, fastmath=True)
def cones(g, lo, h, Q):
    """solid cones / capsules [ax ay az bx by bz ra rb] into the field"""
    for i in prange(g.shape[0]):
        x = lo[0] + i * h
        for q in range(len(Q)):
            v = Q[q]
            m = max(v[6], v[7]) + .8
            if x < min(v[0], v[3]) - m or x > max(v[0], v[3]) + m:
                continue
            j0 = max(0, int((min(v[1], v[4]) - m - lo[1]) / h)); j1 = min(g.shape[1], int((max(v[1], v[4]) + m - lo[1]) / h) + 2)
            k0 = max(0, int((min(v[2], v[5]) - m - lo[2]) / h)); k1 = min(g.shape[2], int((max(v[2], v[5]) + m - lo[2]) / h) + 2)
            bx, by, bz = v[3] - v[0], v[4] - v[1], v[5] - v[2]
            bb = bx * bx + by * by + bz * bz
            for j in range(j0, j1):
                for k in range(k0, k1):
                    ax, ay, az = x - v[0], lo[1] + j * h - v[1], lo[2] + k * h - v[2]
                    t = min(1.0, max(0.0, (ax * bx + ay * by + az * bz) / bb))
                    d = np.sqrt((ax - bx * t) ** 2 + (ay - by * t) ** 2 + (az - bz * t) ** 2) - (v[6] + (v[7] - v[6]) * t)
                    if d < g[i, j, k]:
                        g[i, j, k] = d


def revolve(p, d, L, R, rng, thin=False, column=False):
    """a stalactite (d -1) or a stalagmite (d +1), grown drop by drop: knuckles, ribs, a tip or a round head; from .2 m inside the rock at p"""
    sides = 6 if thin else int(np.clip(9 + R * 52, 10, 38))
    rings = 4 if thin else int(np.clip(L / max(.07, R * .32), 10, 54))
    t = np.linspace(0, 1, rings)
    t = t ** .9 if d < 0 else 1 - (1 - t) ** 1.7
    if column:
        t = np.linspace(0, 1, rings)
        prof = .56 + .62 * np.abs(2 * t - 1) ** 2.6 + .5 * np.exp(-(1 - t) * 11) + .35 * np.exp(-t * 12)
    elif d < 0:
        prof = (1 - t) ** .8 * .78 + .34 * np.exp(-t * 8)
    else:
        prof = np.sqrt(np.clip(1 - t ** 7, 0, 1)) * (.84 - .40 * t) + .5 * np.exp(-t * 7)
    a = np.linspace(0, 2 * np.pi, sides, endpoint=False) + rng.random() * 6
    if not thin:  # knuckles where it grew faster for a while
        k = np.cumsum(rng.uniform(.5, 1.5, rings)); k = k / k[-1] * max(2, L / max(.16, R * 1.1))
        prof = prof * (1 + .11 * np.sin(k * 6.283) + rng.normal(0, .012, rings))
    if not column:
        prof[-1] = .05 if d < 0 else 0
    bend = np.cumsum(rng.normal(0, (.012 * L + .05 * R) * (9 / rings) ** .5, (rings, 2)), 0)
    bend = np.stack([np.convolve(np.pad(bend[:, a], 4, 'edge'), np.ones(9) / 9, 'valid') for a in (0, 1)], 1) * t[:, None]
    r = R * np.repeat(prof[:, None], sides, 1) * (1 + .14 * np.cos(a * 2 + rng.random() * 6))[None]
    y = np.repeat(-d * .2 + d * t[:, None] * (L + .2), sides, 1)
    P = np.stack([p[0] + bend[:, :1] + np.cos(a) * r, p[1] + y, p[2] + bend[:, 1:] + np.sin(a) * r], -1).reshape(-1, 3)
    if not thin:  # ribs of flowstone down its sides, lumps
        out = np.stack([np.tile(np.cos(a), rings), np.zeros(rings * sides), np.tile(np.sin(a), rings)], 1)
        f = np.minimum(1, r.reshape(-1) / (R * .3))
        q = P / max(R, .1)
        o_ = rng.random() * 50
        m = .26 * noise(q * [1.5, .2, 1.5], 1.0, o_) + .17 * (.4 - np.abs(noise(q * [2.7, .17, 2.7], 1.0, o_ + 9)) * 2.2) + .07 * noise(q * [6, .9, 6], 1.0) + .035 * noise(P, 9.0)
        P = P + out * (m * R * f)[:, None]
    i = np.arange((rings - 1) * sides).reshape(rings - 1, sides)
    j = np.roll(i, -1, 1)
    T = np.concatenate([np.stack([i, i + sides, j], -1).reshape(-1, 3), np.stack([j, i + sides, j + sides], -1).reshape(-1, 3)])
    if d < 0:
        T = T[:, ::-1]
    th = np.repeat(np.clip(1.1 - r.mean(1) / .3, .12, 1), sides)
    tip = (p[0] + bend[-1, 0], p[1] + d * L, p[2] + bend[-1, 1])
    if len(T) > 260:  # many corners where it is ribbed, few where it is plain
        s = pyfqmr.Simplify()
        s.setMesh(P, T.astype(np.int32))
        s.simplify_mesh(target_count=int(len(T) * (.3 if R < .14 else .4)), aggressiveness=6, preserve_border=True, verbose=False)
        q, T, _ = s.getMesh()
        q, T = np.asarray(q, np.float64), np.asarray(T, np.int64)
        th = th[cKDTree(P).query(q)[1]]; P = q
    if column:
        th = th * .35
    return P, T, th, tip


def curtain(p, dr, L, D, rng):
    """a drapery: a thin folded sheet under a sloping ceiling"""
    n = max(6, int(L / .09)); m = 7
    s = np.linspace(0, L, n)
    ph = rng.random() * 6
    side = np.array([-dr[2], 0, dr[0]])
    c = p + dr * s[:, None] + side * (.11 * np.sin(s * 5.1 + ph) + .06 * np.sin(s * 11.7 + ph * 2))[:, None]
    drop = D * (np.sin(np.pi * np.clip(s / L, 0, 1)) ** .55) * (1 + .1 * np.sin(s * 9 + ph)) + .02
    P, T = [], []
    for q, off in enumerate((.014, -.014)):
        for k in range(m):
            v = k / (m - 1)
            fold = side * (.05 * v * np.sin(s * 14 + ph + v * 2))[:, None]
            P.append(c + fold + side * off * (1 - .6 * v) + np.array([0, 1, 0]) * (.35 * (1 - v) - drop * v)[:, None])
        o = q * m * n
        i = (np.arange(m - 1)[:, None] * n + np.arange(n - 1)[None]).reshape(-1) + o
        t = np.concatenate([np.stack([i, i + 1, i + n], 1), np.stack([i + 1, i + n + 1, i + n], 1)])
        T.append(t[:, ::-1] if q == 0 else t)
    P, T = np.concatenate(P), np.concatenate(T)
    return P, T


def beam(p, d, L, R, rng):
    """a crystal of selenite: a flat six-sided bar, its long edges broken off a hair, a slanted chisel of a tip; every face has its own corners"""
    t = np.cross(d, rng.normal(size=3)); t /= np.linalg.norm(t); b = np.cross(d, t)
    a = np.linspace(0, 2 * np.pi, 6, endpoint=False) + rng.random() * .3
    flat = rng.uniform(.55, .95)
    w = 1 + rng.normal(0, .12, 6)
    c = (np.cos(a) * w)[:, None] * t + (np.sin(a) * w * flat)[:, None] * b
    e = min(.12, .012 / R + .04)
    ring = np.stack([c + (np.roll(c, 1, 0) - c) * e, c + (np.roll(c, -1, 0) - c) * e], 1).reshape(-1, 3) * R  # twelve corners: wide faces and thin bevels
    n = len(ring)
    slope = rng.normal(0, .55, 2)
    up = (ring @ t) * slope[0] + (ring @ b) * slope[1]
    lo_, hi_ = p - d * (.3 + 1.7 * R) + ring, p + ring * .97 + d * (L + up)[:, None]
    k = rng.uniform(.25, .7)
    ridge = p + d * (L + R * rng.uniform(.5, 1.1)) + t * R * slope[0] * .3
    top = ridge + (ring @ t)[:, None] * t * k + d * (up * .4)[:, None]
    P, T = [], []

    def face(*q):
        o = len(P)
        P.extend(q)
        T.extend([[o, o + j, o + j + 1] for j in range(1, len(q) - 1)])
    for i in range(n):
        j = (i + 1) % n
        face(lo_[i], lo_[j], hi_[j], hi_[i])
        face(hi_[i], hi_[j], top[j], top[i])
    P, T = np.array(P), np.array(T)
    c = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    mid = P[T].mean(1) - (p + d * np.minimum((P[T].mean(1) - p) @ d, L * .9)[:, None])
    flip = (c * mid).sum(1) < 0
    T[flip] = T[flip][:, ::-1]
    return P, T


SCANS = {}


def scan(R, nm, lod):
    """a scanned rock at a level of detail; the fourth is for pebbles"""
    if (nm, lod) not in SCANS:
        q, f = R[f'{nm}/p{min(lod, 2)}'].astype(np.float64), R[f'{nm}/f{min(lod, 2)}'].astype(np.int64)
        if lod == 3:
            s = pyfqmr.Simplify()
            s.setMesh(q, f.astype(np.int32))
            s.simplify_mesh(target_count=64, aggressiveness=4, preserve_border=False, verbose=False)
            q, f, _ = s.getMesh()
            q, f = np.asarray(q, np.float64), np.asarray(f, np.int64)
        SCANS[nm, lod] = q, f
    return SCANS[nm, lod]


def build(i, only_field=False, only_where=False):
    room = ROOMS[i]
    look = room['look']
    rng = np.random.default_rng(100 + i)
    lo, n = box(i)
    g = F.grid(C, A, lo, n, H)
    lk = looks(i)
    fine = F.carve(reliefs(), C, A, i, lk, g, lo, H)  # the lattice again at half the step, with the relief of the real cliffs
    g = fine[::2, ::2, ::2].copy()
    say(room['id'], 'lattice', n, f'{(g > 0).mean() * g.size * H ** 3:.0f} m3 of air')
    P, T, _, _ = marching_cubes(g, 0.0, spacing=(H, H, H), gradient_direction='ascent')
    P = P + lo
    P, T = P.astype(np.float64), T.astype(np.int64)
    nn = normals(P, T)
    gx = np.array([[H, 0, 0], [0, H, 0], [0, 0, H]])
    probe = F.sample(g, lo, H, P + nn * .15)
    if np.median(probe) < 0:
        T = T[:, ::-1]; nn = -nn
    # only what belongs to this room (and not the lid over the mouth)
    cen = P[T].mean(1)
    own = F.owners(C, cen) == i
    if i == 0:
        own &= cen[:, 1] < SKY + 1.6
    P0, T0, N0 = compact(P, T[own], nn)
    PF, TF, _, _ = marching_cubes(fine, 0.0, spacing=(H / 2, H / 2, H / 2), gradient_direction='ascent')
    PF, TF = PF.astype(np.float64) + lo, TF.astype(np.int64)
    if np.median(F.sample(fine, lo, H / 2, PF + normals(PF, TF) * .1)) < 0:
        TF = TF[:, ::-1]
    cen = PF[TF].mean(1)
    own = F.owners(C, cen) == i
    if i == 0:
        own &= cen[:, 1] < SKY + 1.6
    PF, TF = compact(PF, TF[own])
    say('  fine skin', len(TF))
    area = np.linalg.norm(np.cross(P0[T0[:, 1]] - P0[T0[:, 0]], P0[T0[:, 2]] - P0[T0[:, 0]]), axis=1) / 2
    say('  skin', len(T0), f'{area.sum():.0f} m2')
    axes = []  # which way each crystal grew
    parts = []  # (P, T, kind 0 rock 1 scan 2 dripstone 3 crystal, thin)

    # ---- scanned rocks
    R = np.load(f'{W}/rocks.npz')
    names = [str(s) for s in R['names']]
    panels = [s for s in names if s.split('_')[0] in ('mountainside',) or 'cliff' in s or 'rock_face' in s]
    boulders = [s for s in names if s not in panels and 'moss_set' not in s]
    spires = [s for s in names if 'moss_set' in s]
    cenT = P0[T0].mean(1); nT = np.cross(P0[T0[:, 1]] - P0[T0[:, 0]], P0[T0[:, 2]] - P0[T0[:, 0]]); nT /= np.linalg.norm(nT, axis=1, keepdims=True) + 1e-12
    fl, wl, ce = (nT[:, 1] > .72), (np.abs(nT[:, 1]) < .4), (nT[:, 1] < -.6)
    placed, spots = [], []
    k = room['rocks']

    def put(name, lod, size, mask, want, sink, room_for, gap):
        ids = np.flatnonzero(mask)
        if not len(ids):
            return
        pr = area[ids] / area[ids].sum()
        got = 0
        for t in rng.choice(ids, min(len(ids), want * 14), p=pr):
            if got >= want:
                break
            nm = name[rng.integers(len(name))]
            s = rng.uniform(*size) if size[1] < 1.4 else size[0] * (size[1] / size[0]) ** (rng.random() ** 1.5)
            q, f = scan(R, nm, lod)
            cr = np.cross(q[f[:, 1]] - q[f[:, 0]], q[f[:, 2]] - q[f[:, 0]])
            front = cr.sum(0) / np.linalg.norm(cr, axis=1).sum()
            wall = np.linalg.norm(front) > .15
            up = nT[t] if wall or not fl[t] else np.array([0, 1.0, 0]) + rng.normal(0, .12, 3)
            M = turn(front if wall else np.array([0, 1.0, 0]) + rng.normal(0, .25, 3), up, rng)
            st = s * (1 + rng.normal(0, .07, 3))
            q = q @ M.T * st
            half = (q @ (up / np.linalg.norm(up))).max()
            c = cenT[t] + up / np.linalg.norm(up) * half * (1 - 2 * sink)
            if any(np.linalg.norm(c - e) < (s + z) * gap for e, z in placed):
                continue
            q = q + c
            if way(i, q[::7]).min() < room_for:
                continue
            placed.append((c, s))
            parts.append((q, f, 1, None))
            spots.append((nm, lod, M * st[:, None], c))
            got += 1

    scree = noise(cenT, .42, 5.0) + .5 * noise(cenT, 1.1) > .02  # rubble lies in heaps
    if True:
        put(boulders + spires, 0, (1.0, 2.7), fl, int(round(9 * k)), .34, .85, .34)
        put(boulders, 1, (.35, .95), fl & scree, int(round(40 * k)), .3, .5, .3)
        put(boulders, 2, (.16, .36), fl & scree, int(round(120 * k ** .5)), .25, .2, .12)
        put(boulders, 3, (.05, .17), fl & scree, int(round(330 * k ** .5)), .25, .2, .12)
        put(boulders, 3, (.04, .12), fl, int(round(120 * k ** .5)), .25, .2, .12)
        put(boulders, 1, (.6, 1.7), wl | ce, int(round(16 * k)), .55, 1.2, .4)
    say('  rocks', len(placed))
    if only_where:  # which scan stands where, and how it is turned: kit.mjs puts the whole scan there
        return np.savez_compressed(f'{W}/where_{room["id"]}.npz', name=np.array([s[0] for s in spots]), lod=np.array([s[1] for s in spots]), M=np.array([s[2] for s in spots]).reshape(-1, 3, 3), c=np.array([s[3] for s in spots]).reshape(-1, 3))
    base = g
    g2 = g.copy()
    for q, f, _, _ in parts:
        m = normals(q, f)
        e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [0, 2]]]), 1)
        u, ct = np.unique(e, axis=0, return_counts=True)
        rim = np.zeros(len(q), bool); rim[u[ct == 1]] = True
        openp = rim.sum() > 60
        rim[f[rim[f].any(1)]] = True
        a = np.maximum(0, np.floor((q.min(0) - .5 - lo) / H).astype(int)); b = np.minimum(n, np.ceil((q.max(0) + .5 - lo) / H).astype(int) + 1)
        if (b <= a).any():
            continue
        I = np.stack(np.meshgrid(*[np.arange(a[e], b[e]) for e in range(3)], indexing='ij'), -1)
        X = lo + I.reshape(-1, 3) * H
        mid = q[f].mean(1); mn = np.cross(q[f[:, 1]] - q[f[:, 0]], q[f[:, 2]] - q[f[:, 0]]); mn /= np.linalg.norm(mn, axis=1, keepdims=True) + 1e-12
        tr = cKDTree(np.r_[q, mid]); nr = np.r_[m, mn]; pr = np.r_[q, mid]
        d, j = tr.query(X)
        sg = np.sign(((X - pr[j]) * nr[j]).sum(1))
        if openp:  # past the rim of an open scan there is no inside
            jr = np.r_[rim, rim[f].any(1)][j]
            sg = np.where(jr, 1, sg)
        d = (d * np.where(sg == 0, 1, sg)).reshape(I.shape[:3])
        s = g2[a[0]:b[0], a[1]:b[1], a[2]:b[2]]
        np.minimum(s, d, out=s)

    # ---- dripstone
    solid = []
    drip = room['drip']
    if drip > 0:
        ids = np.flatnonzero(ce & (cenT[:, 1] < SKY - 3))
        w = area[ids] * smooth(noise(cenT[ids], .31, 4.0), -.12, .4)
        cnt = int(drip * area[ids].sum() * .42)
        pick = rng.choice(ids, min(cnt, len(ids)), replace=False, p=w / w.sum())
        O = cenT[pick] + np.array([0, -.25, 0])
        gap = F.rays(g2, lo, H, O, np.tile([0, -1.0, 0], (len(O), 1)), 30.0)
        clear = way(i, cenT[pick] * np.array([1, 1, 1.0]))
        for t, h, cl in zip(pick, gap, clear):
            if h < .3:
                continue
            big = rng.random()
            L = min((.18 + 3.4 * big ** 3.2) * min(1.6, .5 + drip * .35), .8 * h)
            thin = big < .55
            rad = rng.uniform(.012, .03) if thin else .04 + L * rng.uniform(.07, .15)
            p = cenT[t]
            under = p - np.array([0, L, 0])
            if way(i, np.array([under]))[0] < (.9 + rad if L > .5 else .5):
                continue
            q, f, th, tip = revolve(p, -1, L, rad, rng, thin)
            parts.append((q, f, 2, th))
            if rad > .1:
                solid.append([*p, *tip, rad, .03])
            if h < 25 and rad > .07 and rng.random() < .75:
                b = np.array([tip[0], p[1] - .25 - h, tip[2]])
                e = F.sample(g2, lo, H, np.array([b + [.15, .1, 0], b - [.15, -.1, 0], b + [0, .1, .15], b - [0, -.1, .15]]))
                if e.max() - e.min() < .12 and way(i, np.array([b]))[0] > .8 + rad * 2:
                    lm = min(L * rng.uniform(.4, .95), h - L + .1)
                    q, f, th, tp = revolve(b, 1, lm, rad * rng.uniform(1.1, 1.8), rng)
                    parts.append((q, f, 2, th * .8))
                    solid.append([*b, *tp, rad * 1.5, .05])
        if drip > 3:  # where the two have met
            ids = np.flatnonzero(ce & (cenT[:, 1] < SKY - 3)); m = 0
            for t in rng.choice(ids, 400):
                p = cenT[t]
                h = F.rays(g2, lo, H, (p - [0, .3, 0])[None], np.array([[0, -1.0, 0]]), 30.0)[0]
                rad = rng.uniform(.28, .72)
                if h < 2.2 or h > 13 or m >= 9:
                    continue
                b = p - np.array([0, h + .3, 0])
                e = F.sample(g2, lo, H, b + np.array([[.4, .25, 0], [-.4, .25, 0], [0, .25, .4], [0, .25, -.4]]))
                if e.max() - e.min() > .75 or way(i, b + (p - b) * np.linspace(0, 1, 12)[:, None]).min() < rad * 1.5 + .75:
                    continue
                if any(k[6] > .2 and np.hypot(k[0] - b[0], k[2] - b[2]) < 2.2 for k in solid):
                    continue
                q, f, th, tp = revolve(b, 1, h + .5, rad, rng, column=True)
                parts.append((q, f, 2, th)); solid.append([*b, *tp, rad * .8, rad * .8]); m += 1
            say('  columns', m)
        ids = np.flatnonzero((drip >= 1) & (nT[:, 1] < -.35) & (nT[:, 1] > -.93) & (cenT[:, 1] < SKY - 3))
        for t in rng.choice(ids, min(len(ids), int(drip * 9)), replace=False):
            d = np.cross(nT[t], [0, 1.0, 0]); d = np.cross(d, nT[t]); d /= np.linalg.norm(d)
            L, D = rng.uniform(.8, 2.6), rng.uniform(.35, 1.5)
            if way(i, np.array([cenT[t] - [0, D, 0], cenT[t] + d * L - [0, D, 0]])).min() < 1.1:
                continue
            q, f = curtain(cenT[t], np.array([d[0], d[1], d[2]]), L, D, rng)
            parts.append((q, f, 2, np.full(len(q), .62)))
        say('  dripstone', sum(p[2] == 2 for p in parts), 'solid', len(solid))

    # ---- crystals
    if room.get('crystals'):
        ids = np.flatnonzero((nT[:, 1] < .97) & (area > 0))
        m = c = 0

        def grow(p, d, L, rad):
            # it grows into the air and stops short of any other rock; one that lies along the wall does not grow at all
            s = np.linspace(.4 * L, L * 1.1 + rad * 1.3, 24)
            near = F.sample(g2, lo, H, p + d * s[:, None]) < rad * 1.35 + .03
            if near.any():
                return 0
            q, f = beam(p, d, L, rad, rng)
            q0 = p + d * np.linspace(0, L, 24)[:, None]
            if min(way(i, q0).min(), way(i, q0 - [0, 1.2, 0]).min()) < rad + 1.35:
                return 0
            parts.append((q, f, 3, np.full(len(q), .9)))
            axes.append(np.tile(d, (len(q), 1)))
            if rad > .09:
                solid.append([*p, *(p + d * L), rad, rad * .9])
            return 1
        seats = []
        for t in rng.choice(ids, 1500):  # clusters: a few great bars, and round their feet a crust of small ones
            if c >= 46:
                break
            p, n0 = cenT[t], nT[t]
            if any(np.linalg.norm(p - e) < 1.7 for e in seats):
                continue
            size = [1.3, .8, .42, .3][c % 4] * rng.uniform(.8, 1.2)
            got = 0
            for _ in range(16):
                d = n0 + rng.normal(0, .55, 3); d /= np.linalg.norm(d)
                if d @ n0 < .2 or got > 4:
                    continue
                L = size * rng.uniform(1.6, 6.6); rad = np.clip(L * rng.uniform(.055, .095), .05, .55)
                o = rng.normal(0, .16 + rad * .6, 3)
                q0 = p + o - n0 * (o @ n0 + .15)
                got += grow(q0, d, L, rad) or grow(q0, d, L * .7, rad * .85) or grow(q0, d, L * .45, rad * .7)
            if not got:
                continue
            seats.append(p); c += 1; m += got
            for _ in range(int(26 * size) + 10):
                o = rng.normal(0, .55 * size + .15, 3); o -= n0 * (o @ n0)
                q0 = p + o + n0 * .5
                h = F.rays(g2, lo, H, q0[None], -n0[None], 1.4)[0]
                if h < 0:
                    continue
                d = n0 + o * .7 + rng.normal(0, .35, 3); d /= np.linalg.norm(d)
                L = rng.uniform(.10, .55) * (.6 + size * .6)
                m += grow(q0 - n0 * (h + .04), d, L, L * rng.uniform(.09, .16))
        say('  crystals', m)
    if solid:
        cones(g2, lo, H, np.array(solid, np.float64))

    # ---- the distance field: exact far from the rock, the shape's own value close to it
    air = g2 > 0
    far = distance_transform_edt(air) * H - distance_transform_edt(~air) * H
    G = np.gradient(g2, H)
    near = g2 / np.maximum(np.sqrt(sum(e * e for e in G)), .35)
    far = np.where(np.abs(far) < .9, np.clip(near, far - H, far + H), far).astype(np.float32)
    st = int(round(HF / H))
    fd = far[::st, ::st, ::st]
    np.savez_compressed(f'{W}/field_{room["id"]}.npz', d=fd, lo=lo)
    if only_field:
        return

    # ---- the skin: finer where it bends. All of it is kept, behind the boulders too: a cut there is a hole into nothing sooner or later
    s = pyfqmr.Simplify()
    s.setMesh(PF, TF.astype(np.int32))
    s.simplify_mesh(target_count=int(len(TF) * room.get('skin', SKIN)), aggressiveness=room.get('hard', 3), preserve_border=True, verbose=False)
    q, f, _ = s.getMesh()
    q, f = np.asarray(q, np.float64), np.asarray(f, np.int64)
    allP, allT, allK, allH, off = [q], [f], [np.zeros(len(q), np.uint8)], [np.full(len(q), .12)], len(q)
    for q, f, kd, th in parts:
        if kd == 1:
            keep = (F.sample(base, lo, H, q)[f] > -.09).any(1)
            if keep.sum() < 8:
                continue
            q, f = compact(q, f[keep])
        allP.append(q); allT.append(f + off); allK.append(np.full(len(q), kd, np.uint8))
        allH.append(np.full(len(q), .1) if th is None else np.asarray(th)[:len(q)])
        off += len(q)
    P, T, K, TH = np.concatenate(allP), np.concatenate(allT), np.concatenate(allK), np.concatenate(allH)
    if i == 0:
        T = T[P[T].mean(1)[:, 1] < SKY + 1.6]
    N = normals(P, T)
    # the skin's own normals come from the shape, not from its triangles
    sk = K == 0
    e = .09
    D = np.stack([F.sample(fine, lo, H / 2, P[sk] + np.eye(3)[a] * e) - F.sample(fine, lo, H / 2, P[sk] - np.eye(3)[a] * e) for a in range(3)], 1)
    D /= np.linalg.norm(D, axis=1, keepdims=True) + 1e-9
    N[sk] = D * .55 + N[sk] * .45
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
    a = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1)
    T = T[a > 1e-7]
    if not np.isfinite(P).all() or not np.isfinite(N).all():
        raise SystemExit(f'broken numbers: {(~np.isfinite(P)).sum()} {(~np.isfinite(N)).sum()}')
    N[np.linalg.norm(N, axis=1) < .5] = [0, 1, 0]
    say('  mesh', len(P), 'corners', len(T), 'triangles')

    # ---- light
    Ls = [l for r in ROOMS[max(0, i - 1):i + 2] for l in r.get('light', [])]
    worms = None
    for r in ROOMS[max(0, i - 1):i + 2]:
        if 'worms' in r:
            wr = np.random.default_rng(5)
            w = r['worms']
            lo2, n2 = box(ROOMS.index(r))
            g3 = g2 if r is room else F.grid(C, A, lo2, n2, H, False)
            u = wr.normal(size=(w['n'], 3)); u[:, 1] = np.abs(u[:, 1]) * .9 + .1; u /= np.linalg.norm(u, axis=1, keepdims=True)
            c = np.tile(np.array(w['c'], float) - [0, 1.5, 0], (len(u), 1)) + wr.normal(0, 1, (len(u), 3)) * [3.4, .4, 2.8]
            t = F.rays(g3, lo2, H, c, u, 24.0)
            ok = t > .3
            wp = (c + u * t[:, None])[ok]
            wp = wp[noise(wp, .35, 9.0) > -.18]
            wp = wp[wp[:, 1] > w['c'][1] - 4.5]
            for a in wp[::max(1, len(wp) // 16)]:
                Ls.append([a[0], a[1] - .25, a[2], .08, .67, .94, .5])
            if r is room:
                worms = np.c_[wp, wr.uniform(.06, .42, len(wp)), wr.random(len(wp))]
    Ls = np.array(Ls, np.float64).reshape(-1, 7)
    sky = 1.5 if i <= 1 else 0.0
    tint = np.array(look['tint'])
    # traced for one place in every 22 cm (and side), then shared out among the corners round it
    ky = np.floor(P / .22).astype(np.int64)
    side = np.argmax(np.abs(N), 1) * 2 + (N[np.arange(len(N)), np.argmax(np.abs(N), 1)] > 0)
    kk = ((ky[:, 0] + 4096) << 40) | ((ky[:, 1] + 4096) << 24) | ((ky[:, 2] + 4096) << 8) | side
    _, inv = np.unique(kk, return_inverse=True)
    m = inv.max() + 1
    ct = np.bincount(inv, minlength=m)
    Q = np.stack([np.bincount(inv, P[:, a], m) / ct for a in range(3)], 1)
    M = np.stack([np.bincount(inv, N[:, a], m) / ct for a in range(3)], 1)
    M /= np.linalg.norm(M, axis=1, keepdims=True) + 1e-9
    qa, qE = F.light(g2, lo, H, Q, M, Ls, sun, sky, SKY, 72, tint * np.array([.34, .33, .31]), 2)
    d, j = cKDTree(Q).query(P, k=9)
    w = np.exp(-(d / .21) ** 2) * np.maximum((M[j] * N[:, None]).sum(-1), .02) ** 2 + 1e-6
    w /= w.sum(1, keepdims=True)
    E = (qE[j] * w[..., None]).sum(1); ao = (qa[j] * w).sum(1)
    # small hollows and edges, from the shape at hand
    near = np.clip(F.sample(fine, lo, H / 2, P + N * .16) / .16, 0, 1.35)
    near = np.where(sk, near, 1)
    ao = np.clip(ao * (.35 + .65 * near), 0, 1)
    E = E * (.5 + .5 * np.minimum(near, 1.1))[:, None]
    say('  light for', m, 'places')
    say('  light: mean', np.round(E.mean(0), 4), 'max', np.round(E.max(0), 2), 'occlusion', round(float(ao.mean()), 2))

    # ---- what lies on it
    ly = F.lies(C, i, lk, P, N)
    wb = ly[:, 0]
    gr = smooth(N[:, 1] + .3 * noise(P, .9, 1.0) + .1 * noise(P, 3.1), .62, .9) * np.where(K == 0, 1, np.where(K == 1, .55, 0))
    if room.get('water'):
        wy = room['water']['y']
        wetline = smooth(-(P[:, 1] - wy), -.7, .1)
    else:
        wetline = np.zeros(len(P))
    if look['flow'] > 0:
        ex = np.where(K == 0, ly[:, 1], 0)
    elif look['extra'] == 5:
        ex = smooth(np.log2(E.sum(1) + 1e-4) + 1.4 * noise(P, .8, 3.0) + N[:, 1] * 1.4, -1.6, 1.2) * smooth(P[:, 1], -21, -6)
        ex = np.clip(ex, 0, .92)
    else:
        ex = np.maximum(smooth(noise(P, .22, 6.0), .1, .35) * .8, wetline)
    wet = np.clip(look['wet'] * (.55 + .9 * smooth(noise(P * [1, .09, 1], .75, 3.0) + .3 * noise(P, 1.7), -.05, .35)) + wetline, 0, 1)
    wet = np.where(K == 2, np.maximum(wet, .85), wet)
    if look['flow'] > 0:
        wet = np.maximum(wet, ex * .8)

    # ---- packed: position (16 bit, in the room's box), wall B | floor | extra | wet, normal + thin, light (square root) + occlusion + kind
    lo_, hi_ = P.min(0), P.max(0)
    pq = np.round((P - lo_) / (hi_ - lo_) * 65535).astype(np.uint16)
    LS = 4.0
    lt = np.clip(np.sqrt(np.maximum(E, 0) / LS), 0, 1)
    kind = (K.astype(int) * 64).astype(np.uint8)
    V = np.zeros(len(P), np.dtype([('p', '<u2', 3), ('k', '<u2'), ('n', 'i1', 4), ('l', 'u1', 4), ('m', 'u1', 4)]))
    V['p'] = pq
    V['k'] = kind.astype(np.uint16) + (np.round(128 + 127 * np.where(K <= 1, ly[:, 2], 0)).astype(np.uint16) << 8)
    V['n'][:, :3] = np.round(N * 127); V['n'][:, 3] = np.round(TH * 127)
    V['l'][:, :3] = np.round(lt * 255); V['l'][:, 3] = np.round(np.clip(ao, 0, 1) * 255)
    V['m'] = np.round(np.stack([wb, gr, ex, wet], 1) * 255)
    if (K == 3).any():  # a crystal's corners know which way it grew, and which one it is
        ax = np.concatenate(axes)
        q = np.round((ax * .5 + .5) * 255)
        rest = np.round((ax - (q / 255 * 2 - 1)) * 255 * 127).clip(-127, 127)  # (eight bits are too few for lines that run for metres: what is left over goes where a crystal has no use for the numbers)
        V['m'][K == 3, :3] = q
        V['m'][K == 3, 3] = rest[:, 2] + 128
        V['k'][K == 3] = kind[K == 3].astype(np.uint16) + ((rest[:, 0] + 128).astype(np.uint16) << 8)
        V['n'][K == 3, 3] = rest[:, 1]
    # order: crystals apart (their own material), then by cells of 7 m, so what is not looked at is not drawn
    kt = K[T[:, 0]]
    ck = np.floor(P[T].mean(1) / 7).astype(int)
    key = (kt == 3) * 10 ** 7 + (ck[:, 0] + 50) * 10 ** 4 + (ck[:, 1] + 60) * 100 + (ck[:, 2] + 50) % 100
    order = np.argsort(key, kind='stable')
    T, key = T[order], key[order]
    cut = np.r_[0, np.flatnonzero(np.diff(key)) + 1, len(T)]
    chunks = []
    for a, b in zip(cut, cut[1:]):
        pp = P[np.unique(T[a:b])]
        mid = (pp.min(0) + pp.max(0)) / 2
        chunks.append([int(a * 3), int((b - a) * 3), *[round(float(v), 2) for v in mid], round(float(np.linalg.norm(pp - mid, axis=1).max()), 2), int(key[a] >= 10 ** 7)])
    head = dict(id=room['id'], verts=len(P), tris=len(T), min=[float(v) for v in lo_], max=[float(v) for v in hi_], light=LS, chunks=chunks)
    blobs = dict(v=V.tobytes(), i=T.astype(np.uint32).tobytes())
    if worms is not None:
        head['worms'] = len(worms); blobs['w'] = worms.astype(np.float32).tobytes()
    # where drops fall from: tips over open air
    tips = [s for s in solid if s[4] < s[1] and s[7] <= .031][:40]
    head['drips'] = [[round(float(v), 2) for v in s[3:6]] for s in tips]
    head['things'] = things(i, rng, g2, lo, cenT, nT, fl, area)
    write(room['id'], head, blobs)


def things(i, rng, g, lo, cen, nT, fl, area):
    out = []
    r = ROOMS[i]

    def ground(x, y, z):
        t = F.rays(g, lo, H, np.array([[x, y, z]], float), np.array([[0, -1.0, 0]]), 12.0)[0]
        return y - max(t, 0)
    if r['id'] == 'mouth':
        ids = np.flatnonzero(fl & (cen[:, 1] > -21.5) & (np.linalg.norm(cen[:, [0, 2]], axis=1) < 8.5))
        for t in rng.choice(ids, 46, p=area[ids] / area[ids].sum()):
            if way(i, cen[t][None] + [0, .6, 0])[0] > .9:
                out.append(['fern', *[round(float(v), 2) for v in cen[t]], round(float(rng.random() * 6.28), 2), round(float(rng.uniform(.7, 1.5)), 2)])
    if 'camp' in r:
        x, y, z = r['camp']
        for n, dx, dz, a in (('lantern', .8, -.8, .4), ('crate', -.9, .2, .5), ('jerrycan', -.2, 1.0, 2.1), ('radio', -.9, .2, .9), ('boots', .5, .7, -.8)):
            yy = ground(x + dx, y + 1.6, z + dz)
            out.append([n, round(x + dx, 2), round(float(yy), 2), round(z + dz, 2), a, 1])
    if r.get('bones') or 'camp' in r:
        ids = np.flatnonzero(fl)
        for t in rng.choice(ids, 9 if r.get('bones') else 2, p=area[ids] / area[ids].sum()):
            out.append(['bones', *[round(float(v), 2) for v in cen[t]], round(float(rng.random() * 6.28), 2), 1])
    return out


def write(name, head, blobs):
    o, off = [], 0
    head['at'] = {}
    for k, b in blobs.items():
        head['at'][k] = [off, len(b)]
        o.append(b); off += len(b)
        pad = -off % 4
        o.append(b'\0' * pad); off += pad
    h = json.dumps(head, separators=(',', ':')).encode()
    h += b' ' * (-len(h) % 4)
    raw = np.uint32(len(h)).tobytes() + h + b''.join(o)
    z = gzip.compress(raw, 9, mtime=0)
    open(os.path.join(OUT if name == 'nav' else os.path.join(HERE, 'raw'), name + '.bin.gz'), 'wb').write(z)
    say(f'  {name}.bin.gz {len(z) / 1e6:.2f} MB ({len(raw) / 1e6:.2f})')


def fields(only_after=False):
    """all rooms; or (field+) only those nobody walks to, put after what is there: the others were mended since (mend.py)"""
    head, blobs = dict(rooms=[], spawn=SPAWN, goal=GOAL, h=HF), {}
    off = []
    at = 0
    if only_after:
        b = gzip.open(os.path.join(HERE, 'raw/field.bin.gz')).read()
        n = int(np.frombuffer(b[:4], '<u4')[0])
        was = json.loads(b[4:4 + n])
        head['rooms'] = [r for r in was['rooms'] if not r.get('after')]
        last = head['rooms'][-1]
        at = last['at'] + int(np.prod(last['n']))
        off.append(b[4 + n + was['at']['d'][0]:][:at])
    for r in ROOMS:
        if only_after and not r.get('after'):
            continue
        z = np.load(f'{W}/field_{r["id"]}.npz')
        d, lo = z['d'], z['lo']
        q = np.clip(np.sign(d) * np.sqrt(np.minimum(np.abs(d), 8) / 8) * 127, -127, 127).round().astype(np.int8)
        head['rooms'].append(dict(after=r.get('after', 0), id=r['id'], name=r['name'], y=r['y'], guide=r['guide'], side=r.get('side'), look=r['look'], water=r.get('water'), light=r.get('light', []), camp=r.get('camp'),
                                  carve=[list(np.array([*p[1], *p[2], *p[3:]], float).round(2)) if p[0] == 'cap' else [*p[1], *p[1], float(min(p[2])), float(min(p[2]))] for p in r['carve']],
                                  lo=[float(v) for v in lo], n=list(d.shape), at=at))
        off.append(q.tobytes()); at += q.size
    blobs['d'] = b''.join(off)
    write('field', head, blobs)


KEPT = {}


def whole():
    """the cave as the game has it: mended, and with all its rocks (solid.py)"""
    b = gzip.open(os.path.join(OUT, 'field.bin.gz')).read(); n = int(np.frombuffer(b[:4], '<u4')[0]); h = json.loads(b[4:4 + n])
    for r in h['rooms']:
        q = np.frombuffer(b, np.int8, int(np.prod(r['n'])), 4 + n + h['at']['d'][0] + r['at']).reshape(r['n'])
        KEPT[r['id']] = (np.sign(q) * (q / 127.) ** 2 * 8).astype(np.float32), np.array(r['lo'])


def field_at(P):
    """the finished distance (rocks and dripstone in it) at any points: what the game sees (src/cave.js, dist)"""
    o = np.full(len(P), 1e9)
    for r in ROOMS:
        if r['id'] not in KEPT:
            whole()
        d, lo = KEPT[r['id']]
        hi = lo + (np.array(d.shape) - 1) * HF
        m = (np.minimum(P - lo, hi - P).min(1) >= 0)
        if m.any():
            o[m] = np.minimum(o[m], F.sample(d, lo, HF, P[m]))
    return np.where(o > 1e8, -1, o)


WAY = [r for r in ROOMS if not r.get('after')]


def nav():
    """places a head can ride, HUG over the rock, 2 m apart, and the free ways between them"""
    pts, nrm = [], []
    for i, r in enumerate(WAY):
        KEPT or whole()
        d, lo = KEPT[r['id']]
        P, T, _, _ = marching_cubes(d, HUG, spacing=(HF, HF, HF))
        P = P + lo
        keep = F.owners(C, P) == i
        P = P[keep]
        P = P[P[:, 1] < 3.5]
        rng = np.random.default_rng(i)
        P = P[rng.permutation(len(P))]
        # thin out to one every ~2 m
        t = cKDTree(P); alive = np.ones(len(P), bool)
        for a in range(len(P)):
            if alive[a]:
                for b in t.query_ball_point(P[a], 1.75):
                    if b > a:
                        alive[b] = False
        P = P[alive]
        G = np.stack([field_at(P + np.eye(3)[a] * .3) - field_at(P - np.eye(3)[a] * .3) for a in range(3)], 1)
        nrm.append(G / (np.linalg.norm(G, axis=1, keepdims=True) + 1e-9)); pts.append(P)
    # and down the middle of the way itself, so that no narrow place cuts the net
    g = np.array([q for r in WAY for q in r['guide']], float)
    rng = np.random.default_rng(3)
    # (a cloud of roomy places along the way, and the widest path through it from the first to the last)
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import dijkstra
    S = [g + [0, .8, 0]]
    for a, b in zip(g, g[1:]):
        m = max(2, int(np.linalg.norm(b - a) * 60))
        S.append(a + (b - a) * rng.random((m, 1)) + [0, .8, 0] + rng.normal(0, 1.9, (m, 3)))
    S = np.concatenate(S)
    d = field_at(S)
    ok = d > .7
    S, d = S[ok], np.minimum(d[ok], 1.5)
    first, last = (int(cKDTree(S).query(g[k] + [0, 1, 0])[1]) for k in (0, -3))
    q = cKDTree(S).query_pairs(1.5, output_type='ndarray')
    clear = np.minimum(d[q[:, 0]], d[q[:, 1]])
    for s in (.25, .5, .75):
        clear = np.minimum(clear, field_at(S[q[:, 0]] * (1 - s) + S[q[:, 1]] * s))
    q, clear = q[clear > .58], clear[clear > .58]
    w = np.linalg.norm(S[q[:, 0]] - S[q[:, 1]], axis=1) * (1.6 / clear) ** 3
    dist, prev = dijkstra(coo_matrix((w, (q[:, 0], q[:, 1])), shape=(len(S), len(S))).tocsr(), directed=False, indices=first, return_predecessors=True)
    say('  the way down:', 'found' if np.isfinite(dist[last]) else 'BROKEN', len(S), 'places')
    if not np.isfinite(dist[last]):
        far = np.argmax(np.where(np.isfinite(dist), dist, -1))
        raise SystemExit(f'the way ends at {S[far].round(1)}')
    at, S2 = last, []
    while at >= 0:
        S2.append(S[at]); at = prev[at]
    S = S2
    route = np.array(S2[::-1], np.float32)
    S = np.array(S)
    S = S[cKDTree(np.concatenate(pts)).query(S)[0] > .35]
    G = np.stack([field_at(S + np.eye(3)[a] * .3) - field_at(S - np.eye(3)[a] * .3) for a in range(3)], 1)
    pts.append(S); nrm.append(G / (np.linalg.norm(G, axis=1, keepdims=True) + 1e-9))
    P, N = np.concatenate(pts), np.concatenate(nrm)
    t = cKDTree(P)
    E = t.query_pairs(3.6, output_type='ndarray')
    ok = np.ones(len(E), bool)
    for s in np.linspace(0, 1, 9)[1:-1]:
        ok &= field_at(P[E[:, 0]] * (1 - s) + P[E[:, 1]] * s) > .54
    E = E[ok]
    lonely = np.bincount(E.ravel(), minlength=len(P)) < 4  # (a place with hardly a way to it is a place to get stuck in)
    E = E[~lonely[E].any(1)]
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    k, lab = connected_components(coo_matrix((np.ones(len(E)), (E[:, 0], E[:, 1])), shape=(len(P), len(P))), directed=False)
    size = np.bincount(lab)
    big = np.argmax(size)
    say('nav', len(P), 'places', len(E), 'ways; parts', sorted(size)[::-1][:5])
    per = [int((F.owners(C, P[lab == big]) == i).sum()) for i in range(len(ROOMS))]
    say('  in the main part, by room:', dict(zip([r['id'] for r in ROOMS], per)))
    keep = lab == big
    idx = np.cumsum(keep) - 1
    E = idx[E[keep[E[:, 0]] & keep[E[:, 1]]]]
    write('nav', dict(nodes=int(keep.sum()), links=len(E)), dict(p=P[keep].astype(np.float32).tobytes(), n=N[keep].astype(np.float32).tobytes(), w=route.tobytes()))


what = sys.argv[2:] or [r['id'] for r in ROOMS] + ['field', 'nav']
for w in what:
    if w in ('field', 'field+'):
        fields(w == 'field+')
    elif w == 'nav':
        nav()
    elif w.startswith('where:'):
        build([r['id'] for r in ROOMS].index(w[6:]), only_where=True)
    else:
        build([r['id'] for r in ROOMS].index(w))
