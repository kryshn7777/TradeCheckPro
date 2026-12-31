#!/usr/bin/env python3
"""THE LANTERN: the atlas of marks on the stone (docs/abyssal-tether-3d/plans/DECALS.md).

    python build_decals.py --work DIR [--out ../../public/abyssal-tether-3d/assets/textures] [--sheet FILE]
    KTX2_TOOLS=... node encode_ktx2.mjs --work DIR --sets decals

1536 x 1536, 4 x 4 cells of 384 (painted at 1024). Each cell is a height field first (metres; what is broken is broken INTO the stone) and
the colour follows from it: black in the depth, pale where the stone is freshly broken, dust and damp around it. The first eight cells keep
the meaning of the old atlas (render/levelView.js DECAL_TYPES, sceneDetailKit.js). Needs numpy, scipy, Pillow.
"""
import argparse
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

N = 1024
CELL = 384
GRID = 4
NAMES = ["crack", "shatter", "leak", "moss", "blood", "soot", "claws", "crater",
         "spall", "joints", "craze", "salt", "tally", "drag", "damp", "slab"]

Y, X = np.mgrid[0:N, 0:N].astype(np.float32)
U = X / N * 2 - 1
V = Y / N * 2 - 1  # down


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(rng, beta=2.0, lo=2, hi=200, sx=1.0, sy=1.0):
    """Band-limited noise, zero mean, unit variance; sx / sy stretch it along x / y."""
    f = np.fft.fftfreq(N) * N
    k = np.hypot(f[None, :] * sx, f[:, None] * sy)
    a = np.where((k >= lo) & (k <= hi), np.maximum(k, 1e-6) ** (-beta / 2), 0)
    n = np.fft.ifft2(np.fft.fft2(rng.standard_normal((N, N))) * a).real
    return ((n - n.mean()) / (n.std() + 1e-9)).astype(np.float32)


def fade(a=0.72, b=0.97, rng=None):
    r = np.maximum(np.abs(U), np.abs(V))
    if rng is not None:
        r = r + 0.05 * noise(rng, 2.4, 2, 30)
    return 1 - ss(a, b, r)


def jag(rng, p, q, rough=0.16, depth=7):
    """A broken line from p to q: midpoint displacement, sharp corners."""
    pts = [np.array(p, float), np.array(q, float)]
    amp = rough * np.linalg.norm(pts[1] - pts[0])
    for _ in range(depth):
        out = [pts[0]]
        for a, b in zip(pts[:-1], pts[1:]):
            d = b - a
            n = np.array([-d[1], d[0]]) / (np.linalg.norm(d) + 1e-9)
            out += [a + d * rng.uniform(0.38, 0.62) + n * rng.normal(0, 1) * amp, b]
        pts = out
        amp *= 0.52
    return pts


def lines(items):
    """items: (points, w0, w1) in pixels -> (distance to the nearest line, its half width there)."""
    P = []
    W = []
    for pts, w0, w1 in items:
        pts = np.asarray(pts)
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        s = np.concatenate([[0], np.cumsum(seg)])
        t = np.arange(0, s[-1], 1.0)
        P.append(np.stack([np.interp(t, s, pts[:, 0]), np.interp(t, s, pts[:, 1])], 1))
        W.append(w0 + (w1 - w0) * (t / max(1, s[-1])) ** 0.8)
    P = np.concatenate(P)
    W = np.concatenate(W)
    d, i = cKDTree(P).query(np.stack([X.ravel(), Y.ravel()], 1), k=1, workers=2)
    return d.reshape(N, N).astype(np.float32), W[i].reshape(N, N).astype(np.float32)


def tree(rng, start, ang, length, w, level=0, out=None, split=0.75, spread=(0.45, 1.15)):
    """A fracture that runs, forks and thins out."""
    out = [] if out is None else out
    end = (start[0] + math.cos(ang) * length, start[1] + math.sin(ang) * length)
    pts = jag(rng, start, end, 0.13 if level == 0 else 0.17, 7 if level == 0 else 6)
    out.append((pts, w, 0.6))
    if level < 3:
        n = len(pts)
        k = rng.integers(2, 5) if level == 0 else rng.integers(0, 3)
        for _ in range(k):
            i = int(n * rng.uniform(0.18, 0.85))
            side = rng.choice([-1, 1])
            tree(rng, pts[i], ang + side * rng.uniform(*spread), length * rng.uniform(0.25, 0.55) * (1.1 - i / n), w * (1 - 0.6 * i / n) * 0.6, level + 1, out)
    return out


def facets(rng, count, tilt):
    """Stone broken by blows: flat faces meeting in ridges, each tipped its own way. (height, a tone per face -1..1)"""
    P = rng.uniform(-60, N + 60, (count, 2))
    wx = X + 10 * noise(rng, 2.6, 3, 24)
    wy = Y + 10 * noise(rng, 2.6, 3, 24)
    _, i = cKDTree(P).query(np.stack([wx.ravel(), wy.ravel()], 1), k=1, workers=2)
    i = i.reshape(N, N)
    gx, gy, h0 = rng.normal(0, tilt, count), rng.normal(0, tilt, count), rng.normal(0, 0.0016, count)
    h = h0[i] + gx[i] * (X - P[i, 0]) / N * 1.6 + gy[i] * (Y - P[i, 1]) / N * 1.6
    return ndi.gaussian_filter(h, 1.6).astype(np.float32), rng.uniform(-1, 1, count)[i].astype(np.float32)


STONE = np.array([112, 98, 82], float) / 255
DARK = np.array([9, 8, 7], float) / 255


def mix(a, b, k):
    return a + (b - a) * k[..., None]


def flat(rgb, n=None, k=0.12):
    c = np.ones((N, N, 1)) * (np.array(rgb, float) / 255)
    return c if n is None else c * (1 + k * n)[..., None]


def cut(rng, d, w, depth=0.02, lip=16, dust=0.42, chips=0.5):
    """The fracture along a distance field: a dark cleft, its arrises chipped pale, dust and damp beside it. (rgb, alpha, height)"""
    n1 = noise(rng, 1.6, 20, 300)
    n2 = noise(rng, 2.0, 4, 60)
    wide = np.maximum(0.7, w * (1 + 0.35 * n2) + 0.5 * n1)
    cleft = 1 - ss(wide * 0.55, wide + 1.6, d)
    # the arris: chips broken off beside the cleft, more where it is wide
    reach = lip * (0.35 + 0.65 * np.clip(w / 7, 0, 1.4)) * np.clip(1 + chips * 1.5 * n2, 0.05, 3)
    chip = (1 - ss(reach * 0.35, reach, d + 2.2 * n1)) * (1 - cleft)
    stain = np.exp(-d / (lip * 2.6)) * (0.55 + 0.3 * np.tanh(n2))
    pale = STONE * 1.12
    rgb = np.ones((N, N, 1)) * (np.array([30, 25, 21]) / 255)
    rgb = mix(rgb, pale * (1 + 0.22 * n1)[..., None], np.clip(chip * 1.4, 0, 1))
    rgb = mix(rgb, DARK, np.clip(cleft * 1.15, 0, 1))
    a = np.clip(np.maximum(np.maximum(cleft, chip * dust * (0.8 + 0.4 * np.tanh(n1))), stain * 0.32), 0, 1)
    h = -depth * cleft * np.clip(w / 5, 0.25, 1.3) - 0.0042 * chip * (0.8 + 0.4 * n1)
    return rgb, a, h


def cells(seed=4177):
    C = {}
    r = np.random.default_rng(seed)

    def lay(name, rgb, a, h, f=None):
        f = fade(rng=r) if f is None else f
        C[name] = (np.clip(rgb, 0, 1), np.clip(a * f, 0, 1), h * f)

    # 0: one deep fracture across, forking
    it = tree(r, (N * 0.12, N * 0.1), 0.86, N * 1.08, 9.5)
    it += tree(r, (N * 0.44, N * 0.47), -0.55, N * 0.5, 5.5, 1)
    d, w = lines(it)
    lay("crack", *cut(r, d, w, 0.03, 20))

    # 1: struck: shards round a point, the rings between the rays
    c = np.array([N * 0.5, N * 0.5])
    it = []
    rays = 13
    at = [[] for _ in range(rays)]
    ang = np.sort((np.arange(rays) + r.uniform(-0.33, 0.33, rays)) / rays * 2 * math.pi)
    ln = r.uniform(0.3, 0.49, rays) * N
    for k in range(rays):
        p = jag(r, c, c + ln[k] * np.array([math.cos(ang[k]), math.sin(ang[k])]), 0.05, 6)
        it.append((p, 5.2, 0.6))
        at[k] = p
    for ring in (0.09, 0.19, 0.31):
        for k in range(rays):
            a0, a1 = at[k], at[(k + 1) % rays]
            if r.random() < 0.92 - ring * 1.7 and min(ln[k], ln[(k + 1) % rays]) > ring * N * 1.05:
                i0 = min(len(a0) - 1, int(len(a0) * ring * N / ln[k] * r.uniform(0.85, 1.15)))
                i1 = min(len(a1) - 1, int(len(a1) * ring * N / ln[(k + 1) % rays] * r.uniform(0.85, 1.15)))
                it.append((jag(r, a0[i0], a1[i1], 0.06, 5), 3.4 - 5 * ring, 2.6 - 5 * ring))
    d, w = lines(it)
    rgb, a, h = cut(r, d, w, 0.018, 13, 0.5)
    rr = np.hypot(U, V)
    n2 = noise(r, 2.0, 3, 90)
    core = 1 - ss(0.05, 0.15, rr + 0.03 * n2)
    rgb = mix(rgb, STONE * 0.75 * (1 + 0.3 * noise(r, 1.4, 20, 300))[..., None], core * (1 - (1 - ss(1, 5, d))))
    lay("shatter", rgb, np.maximum(a, core * 0.9), h - 0.014 * core * (1 + 0.4 * n2))

    # 2: water has run from a joint for a hundred years
    fil = noise(r, 1.5, 6, 220, 1.0, 14.0)
    fil2 = noise(r, 1.8, 3, 60, 1.0, 9.0)
    v = Y / N
    a = np.zeros((N, N), np.float32)
    for _ in range(9):
        x0 = r.uniform(-0.45, 0.45)
        wd = r.uniform(0.03, 0.13)
        L = r.uniform(0.35, 0.98)
        wob = 0.035 * noise(r, 3.0, 1, 7, 6.0, 1.0)
        a = np.maximum(a, np.exp(-(((U - x0 + wob) / (wd * (1 - 0.45 * v))) ** 2)) * (1 - ss(L * 0.55, L, v)) * r.uniform(0.55, 1))
    run = np.clip(a * (0.74 + 0.3 * np.tanh(fil) + 0.16 * np.tanh(fil2)), 0, 1)
    edge = np.clip(ndi.gaussian_gradient_magnitude(ndi.gaussian_filter(a, 5), 3) * 26, 0, 1) * (0.5 + 0.5 * np.tanh(fil))
    rgb = mix(flat((20, 17, 13), fil, 0.14), np.array([104, 92, 70]) / 255, np.clip(edge * 0.8, 0, 1))
    top = 1 - ss(0.0, 0.06, v)
    lay("leak", rgb, run * 0.95 * (1 - 0.4 * top), 0.0016 * run + 0.0024 * edge, (1 - ss(0.8, 0.98, np.abs(U))) * ss(0.0, 0.035, v) * (1 - ss(0.9, 0.99, v)))

    # 3: moss: cushions, thick in the middle, crawling out along the joints
    b = noise(r, 2.8, 2, 14) + 0.55 * noise(r, 2.0, 12, 60)
    fuzz = noise(r, 0.9, 90, 480)
    m = ss(0.15, 0.95, b + 0.65 - 1.5 * rr ** 1.6 + 0.12 * fuzz)
    cush = ndi.gaussian_filter(m, 7) * m
    tip = np.clip(0.5 + 0.5 * np.tanh(0.8 * fuzz + 0.5 * noise(r, 1.8, 20, 120)), 0, 1)
    rgb = mix(flat((15, 21, 9)), np.array([62, 80, 34]) / 255, np.clip(cush * tip, 0, 1))
    rgb = mix(rgb, np.array([94, 88, 44]) / 255, np.clip(ss(0.7, 1.6, noise(r, 2.4, 3, 20)) * tip * 0.6, 0, 1))
    lay("moss", rgb, np.clip(m * (0.78 + 0.3 * tip), 0, 1), 0.016 * cush * (0.55 + 0.6 * tip))

    # 4: dried blood, dragged
    an = 0.3
    al = U * math.cos(an) + V * math.sin(an)
    ac = -U * math.sin(an) + V * math.cos(an)
    st = ndi.rotate(noise(r, 1.3, 8, 260, 16.0, 1.0), -math.degrees(an), reshape=False, order=1, mode="wrap")
    body = np.zeros((N, N), np.float32)
    for k in range(6):
        o = (k - 2.5) * 0.085 + r.normal(0, 0.015)
        body = np.maximum(body, np.exp(-(((ac - o - 0.12 * al * al) / 0.05) ** 2)) * ss(-0.78, -0.6, al) * (1 - ss(r.uniform(-0.1, 0.3), r.uniform(0.45, 0.8), al)))
    pool = 1 - ss(0.17, 0.24, np.hypot((al + 0.55) * 0.8, ac) + 0.035 * noise(r, 2.4, 3, 26))
    b = np.clip(np.maximum(body * (0.62 + 0.55 * np.tanh(st)), pool), 0, 1)
    rgb = mix(flat((74, 9, 6), st, 0.12), np.array([26, 4, 3]) / 255, np.clip(pool * 0.7 + 0.3 * body, 0, 1))
    lay("blood", rgb, b * 0.96, 0.0012 * ndi.gaussian_filter(b, 2) + 0.0016 * pool)

    # 5: soot over a flame
    n3 = noise(r, 2.6, 2, 24, 1.0, 1.6)
    cone = np.exp(-(((U + 0.07 * n3) / (0.2 + 0.36 * (1 - v))) ** 2)) * (1 - ss(0.72, 0.95, v)) * ss(-0.05, 0.35, v)
    s = np.clip(cone * (0.92 + 0.14 * n3) + 0.06 * noise(r, 1.2, 30, 300) * cone, 0, 1)
    lay("soot", flat((7, 6, 6), n3, 0.2), s ** 1.25 * 0.97, 0 * s)

    # 6: five claws, dragged down the stone: deep where they took hold, torn out at the end
    it = []
    for k in range(5):
        o = (k - 2) * 0.115
        q0 = np.array([0.5 + o + r.normal(0, 0.01), 0.13 + 0.05 * abs(k - 2) + r.uniform(0, 0.04)]) * N
        q1 = np.array([0.5 + o * 0.62 + 0.1, 0.8 + r.uniform(-0.12, 0.1)]) * N
        mid = (q0 + q1) / 2 + np.array([-0.045 * N, 0])
        t = np.linspace(0, 1, 60)[:, None]
        p = (1 - t) ** 2 * q0 + 2 * t * (1 - t) * mid + t * t * q1 + r.normal(0, 0.9, (60, 2))
        it.append((p, 13.5 if k in (1, 2, 3) else 9.5, 1.6))
    d, w = lines(it)
    grain = noise(r, 1.2, 12, 320, 1.0, 8.0)
    wide = np.maximum(1, w * (1 + 0.12 * grain))
    gouge = np.clip(1 - (d / wide) ** 2, 0, 1)
    burr = np.exp(-(((d - wide - 2) / 4.5) ** 2)) * (0.6 + 0.5 * np.tanh(grain))
    rgb = mix(np.ones((N, N, 1)) * STONE * 1.18 * (1 + 0.16 * grain)[..., None], np.array([24, 20, 17]) / 255, np.clip(gouge ** 1.4 * 0.95, 0, 1))
    lay("claws", rgb, np.maximum(ss(0, 0.25, gouge), burr * 0.6), -0.021 * gouge ** 0.7 + 0.005 * burr)

    # 7: a crater: something heavy hit here
    n4 = noise(r, 2.0, 3, 50)
    rad = 0.27 + 0.055 * n4
    bowl = np.clip(1 - (rr / np.maximum(rad, 0.05)) ** 2, 0, 1)
    it = []
    for k in range(9):
        a0 = (k + r.uniform(-0.3, 0.3)) / 9 * 2 * math.pi
        l0, l1 = 0.09 * N, r.uniform(0.24, 0.46) * N
        it.append((jag(r, c + l0 * np.array([math.cos(a0), math.sin(a0)]), c + l1 * np.array([math.cos(a0 + 0.1), math.sin(a0 + 0.1)]), 0.07, 6), 5.0, 0.6))
    d, w = lines(it)
    rgb, a, h = cut(r, d, w, 0.018, 12, 0.45)
    fh, ft = facets(r, 420, 0.11)
    grit = noise(r, 1.5, 30, 400)
    rough = STONE * 0.92
    rgb = mix(rgb, rough * (1 + 0.14 * ft + 0.07 * grit)[..., None], ss(0, 0.12, bowl))
    rgb = mix(rgb, DARK * 2.2, np.clip(ss(0.55, 1.0, bowl) * 0.75, 0, 1))
    ring = np.exp(-(((rr - rad - 0.03) / 0.045) ** 2)) * (0.5 + 0.4 * np.tanh(n4))
    lay("crater", rgb, np.maximum(np.maximum(a, ss(0, 0.1, bowl)), ring * 0.35), h - 0.045 * bowl + (fh - 0.0004 * grit) * ss(0, 0.2, bowl) + 0.004 * ring)

    # 8: the face of the block has come away: rough stone behind it, a broken rim, a shadow under the upper edge
    q = noise(r, 2.6, 2, 9) * 0.17 + noise(r, 1.7, 9, 90) * 0.035
    reg = rr * (1 + 0.16 * np.cos(np.arctan2(V, U) * 3 + 1.1)) + q
    sd = (0.62 - reg) * N * 0.5  # px inside the rim, roughly
    inside = ss(-1.5, 1.5, sd)
    k1 = noise(r, 2.4, 2, 18)
    k2 = noise(r, 1.5, 40, 420)
    fh, ft = facets(r, 170, 0.075)
    bed = -0.024 - 0.0035 * k1 + fh - 0.00045 * k2
    h = np.where(sd > 0, bed * ss(0, 11, sd), 0)
    sh = np.clip(ndi.shift(inside, (15, 4), order=1) * -1 + inside, 0, 1)  # the upper rim's shadow
    rgb = np.ones((N, N, 1)) * STONE * (0.74 + 0.07 * k1 + 0.05 * k2 + 0.1 * ft)[..., None]
    rgb = mix(rgb, np.array([92, 62, 40]) / 255, np.clip(ss(0.6, 1.8, noise(r, 2.6, 2, 14)) * 0.5, 0, 1))
    rgb = mix(rgb, DARK * 1.6, np.clip(ndi.gaussian_filter(sh, 5) * 1.5, 0, 0.9))
    rgb = mix(rgb, STONE * 1.35, np.exp(-((sd / 2.6) ** 2)) * 0.6)
    lay("spall", rgb, inside * 0.97, h)

    # 9: it has settled: the crack goes along the joints like a stair
    it = []
    course = N / 5
    x, y = N * 0.08, N * 0.1
    pts = [(x, y)]
    side = 0
    while y < N * 0.9 and x < N * 0.95:
        x2 = x + course * (0.95 if side else 1.0) * r.uniform(0.8, 1.1) * 0.92
        it.append((jag(r, (x, y), (x2, y + r.normal(0, 4)), 0.025, 5), 6.5, 5.5))
        x = x2
        it.append((jag(r, (x, y), (x + r.normal(0, 5), y + course), 0.03, 5), 7.5, 6))
        y += course
        side ^= 1
        if r.random() < 0.6:
            it.append((jag(r, (x, y), (x - course * r.uniform(0.5, 1.2), y + r.normal(0, 5)), 0.03, 5), 4, 0.6))
        if r.random() < 0.5:
            it += tree(r, (x, y), r.uniform(-0.6, 0.4), course * 0.8, 2.6, 2)
    d, w = lines(it)
    lay("joints", *cut(r, d, w, 0.03, 17, 0.45), fade(0.86, 0.98))

    # 10: crazed: a skin of hairlines, plates between them, some lifted
    P = r.uniform(0, N, (150, 2))
    for _ in range(2):  # (a little relaxed)
        _, ii = cKDTree(P).query(np.stack([X[::8, ::8].ravel(), Y[::8, ::8].ravel()], 1))
        q = np.stack([X[::8, ::8].ravel(), Y[::8, ::8].ravel()], 1)
        P = np.stack([np.bincount(ii, q[:, j], len(P)) / np.maximum(1, np.bincount(ii, minlength=len(P))) for j in (0, 1)], 1)
    wx = X + 11 * noise(r, 3.0, 2, 16) + 0.9 * noise(r, 1.2, 60, 260)
    wy = Y + 11 * noise(r, 3.0, 2, 16) + 0.9 * noise(r, 1.2, 60, 260)
    dd, ii = cKDTree(P).query(np.stack([wx.ravel(), wy.ravel()], 1), k=2, workers=2)
    e = (dd[:, 1] - dd[:, 0]).reshape(N, N)
    lo = np.minimum(ii[:, 0], ii[:, 1]).reshape(N, N)
    hi = np.maximum(ii[:, 0], ii[:, 1]).reshape(N, N)
    keep = ((np.sin(lo * 12.9898 + hi * 78.233) * 43758.5453) % 1.0) < 0.86 - 0.62 * rr
    plate = ((np.sin(ii[:, 0] * 91.7) * 9341.7) % 1.0).reshape(N, N)
    d = np.where(keep, e * 0.5, 40.0)
    rgb, a, h = cut(r, d.astype(np.float32), np.full((N, N), 2.1, np.float32) * (1.3 - 0.7 * rr), 0.012, 7, 0.4)
    lift = (plate > 0.7) * ss(0, 14, e * 0.5) * (1 - ss(0.3, 0.8, rr))
    rgb = mix(rgb, STONE * 0.62, np.clip(lift * 0.8, 0, 1) * (1 - ss(0.5, 1, a)))
    lay("craze", rgb, np.maximum(a, lift * 0.34), h + 0.003 * lift)

    # 11: salt and lime: a pale crust that has run
    a = np.zeros((N, N), np.float32)
    for _ in range(13):
        x0, wd, L = r.uniform(-0.6, 0.6), r.uniform(0.02, 0.075), r.uniform(0.25, 0.95)
        a = np.maximum(a, np.exp(-(((U - x0 + 0.03 * noise(r, 3.0, 1, 6, 6.0, 1.0)) / wd) ** 2)) * (1 - ss(L * 0.5, L, v)) * r.uniform(0.5, 1))
    band = np.exp(-(((v - 0.1 - 0.02 * noise(r, 2.6, 2, 20, 1.0, 5.0)) / 0.045) ** 2)) * (1 - ss(0.55, 0.85, np.abs(U)))
    cr = np.clip(np.maximum(a, band) * (0.75 + 0.35 * np.tanh(noise(r, 1.4, 20, 260, 1.0, 3.0))), 0, 1)
    lay("salt", flat((150, 142, 122), noise(r, 1.6, 10, 200), 0.1), cr * 0.72, 0.004 * ndi.gaussian_filter(cr, 2) * (1 + 0.3 * noise(r, 1.2, 40, 300)), (1 - ss(0.82, 0.98, np.abs(U))) * ss(0.0, 0.05, v) * (1 - ss(0.9, 0.99, v)))

    # 12: someone counted
    it = []
    for row in range(3):
        x = 0.13 + r.uniform(0, 0.05)
        for g in range(4 if row < 2 else 2):
            n = 4 if (row, g) != (2, 1) else 3
            y0 = 0.16 + row * 0.26
            for k in range(n):
                xx = x + k * 0.037 + r.normal(0, 0.003)
                it.append((jag(r, (xx * N, (y0 + r.normal(0, 0.008)) * N), ((xx + r.normal(0, 0.008)) * N, (y0 + 0.165 + r.normal(0, 0.014)) * N), 0.01, 4), r.uniform(2.8, 4.4), 1.2))
            if n == 4:
                it.append((jag(r, ((x - 0.02) * N, (y0 + 0.13 + r.normal(0, 0.01)) * N), ((x + 0.135) * N, (y0 + 0.035) * N), 0.01, 4), 4.2, 1.2))
            x += 0.2 + r.uniform(-0.008, 0.012)
    d, w = lines(it)
    grain = noise(r, 1.0, 40, 400)
    g = 1 - ss(w * 0.4, w + 1.4, d + 0.7 * grain)
    burr = np.exp(-(((d - w - 2.5) / 3) ** 2)) * (0.45 + 0.4 * np.tanh(grain))
    lay("tally", mix(np.ones((N, N, 1)) * STONE * 1.55, STONE * 0.95, np.clip(1 - ss(0, 1, d / np.maximum(w, 1)), 0, 1)), np.maximum(g * 0.92, burr * 0.5), -0.007 * g + 0.002 * burr, fade(0.9, 0.99))

    # 13: something heavy was dragged over the floor
    sc = noise(r, 1.1, 6, 420, 26.0, 1.0)
    sc2 = noise(r, 1.6, 3, 60, 18.0, 1.0)
    bandy = np.zeros((N, N), np.float32)
    for o, wd in ((-0.33, 0.13), (0.3, 0.11), (-0.02, 0.07)):
        bandy = np.maximum(bandy, np.exp(-(((V - o - 0.05 * np.sin(U * 2.2 + o * 5)) / wd) ** 4)))
    m = np.clip(bandy * ss(-0.1, 1.5, sc + 0.6 * sc2), 0, 1) * (1 - ss(0.62, 0.97, np.abs(U)))
    lay("drag", mix(flat((34, 28, 23)), STONE * 1.25, np.clip(ss(0.4, 1.6, sc), 0, 1)), m * 0.75, -0.0035 * m * np.clip(sc, 0, 2), np.ones((N, N)))

    # 14: damp: a dark patch, its old edges in rings
    q = rr + 0.13 * noise(r, 2.8, 2, 12) + 0.02 * noise(r, 1.6, 12, 90)
    wet = 1 - ss(0.44, 0.62, q)
    ring = sum(k * np.exp(-(((q - p) / wd) ** 2)) for p, wd, k in ((0.63, 0.013, 1.0), (0.55, 0.011, 0.6), (0.71, 0.01, 0.45), (0.42, 0.012, 0.35)))
    ring = ring * (0.6 + 0.4 * np.tanh(noise(r, 2.0, 3, 40)))
    rgb = mix(flat((22, 19, 16), noise(r, 2.2, 3, 80), 0.18), np.array([118, 104, 78]) / 255, np.clip(ring * 0.9, 0, 1))
    lay("damp", rgb, np.maximum(wet * 0.6, ring * 0.45), 0.0012 * ring)

    # 15: the slab is broken through: big plates, each sunk or tipped a little
    P = np.array([[0.2, 0.18], [0.62, 0.12], [0.9, 0.4], [0.42, 0.44], [0.7, 0.62], [0.12, 0.58], [0.36, 0.8], [0.8, 0.92], [0.55, 1.05], [0.05, 0.95]]) * N + r.normal(0, 22, (10, 2))
    wx = X + 15 * noise(r, 3.0, 2, 14) + 1.6 * noise(r, 1.4, 40, 200)
    wy = Y + 15 * noise(r, 3.0, 2, 14) + 1.6 * noise(r, 1.4, 40, 200)
    dd, ii = cKDTree(P).query(np.stack([wx.ravel(), wy.ravel()], 1), k=2, workers=2)
    e = ((dd[:, 1] - dd[:, 0]) * 0.5).reshape(N, N).astype(np.float32)
    pid = ii[:, 0].reshape(N, N)
    lo = np.minimum(ii[:, 0], ii[:, 1]).reshape(N, N)
    hi = np.maximum(ii[:, 0], ii[:, 1]).reshape(N, N)
    wedge = 2.5 + 7 * ((np.sin(lo * 7.1 + hi * 3.7) * 811.3) % 1.0)
    rgb, a, h = cut(r, e, (wedge * (1.25 - 0.6 * rr)).astype(np.float32), 0.034, 24, 0.5)
    tx = r.normal(0, 0.011, len(P))
    ty = r.normal(0, 0.011, len(P))
    tone = r.uniform(0, 0.3, len(P))
    tilt = tx[pid] * (X / N - 0.5) + ty[pid] * (Y / N - 0.5)
    a = np.maximum(a, tone[pid] * (1 - ss(0.4, 0.85, rr)))
    lay("slab", rgb, a, h + tilt)
    return C


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/abyssal-tether-3d/assets/textures"))
    ap.add_argument("--sheet")
    ap.add_argument("--dry", action="store_true", help="the sheet only")
    A = ap.parse_args()
    C = cells()
    W = CELL * GRID
    alb = np.zeros((W, W, 4))
    nrm = np.zeros((W, W, 3))
    layout = {}
    for i, nm in enumerate(NAMES):
        x, y = (i % GRID) * CELL, (i // GRID) * CELL
        rgb, a, h = C[nm]
        # the normal, from the heights at full size (the cell is about 1.6 m across)
        px = 1.6 / N
        gx = -ndi.sobel(h, axis=1) / 8 / px
        gy = ndi.sobel(h, axis=0) / 8 / px
        inv = 1 / np.sqrt(gx * gx + gy * gy + 1)
        n = np.stack([gx * inv, gy * inv, inv], -1)

        def small(q):
            q = np.asarray(q, np.float32)
            return np.stack([np.asarray(Image.fromarray(q[..., k]).resize((CELL, CELL), Image.LANCZOS)) for k in range(q.shape[-1])], -1)

        pre = small(rgb * a[..., None])
        al = np.clip(small(a[..., None]), 0, 1)
        # the colour runs on where nothing is painted (no dark rim in the smaller mips)
        col = np.where(al > 0.02, pre / np.maximum(al, 0.02), 0)
        m = al[..., 0] > 0.02
        ix = ndi.distance_transform_edt(~m, return_distances=False, return_indices=True)
        col = col[ix[0], ix[1]]
        alb[y:y + CELL, x:x + CELL, :3] = np.clip(col, 0, 1)
        alb[y:y + CELL, x:x + CELL, 3] = al[..., 0]
        s = small(n)
        nrm[y:y + CELL, x:x + CELL] = s / np.maximum(1e-6, np.linalg.norm(s, axis=-1, keepdims=True))
        layout[nm] = [x / W, 1 - (y + CELL) / W, CELL / W, CELL / W]
    u8 = lambda q: np.clip(q * 255 + 0.5, 0, 255).astype(np.uint8)
    os.makedirs(A.work, exist_ok=True)
    im = Image.fromarray(u8(alb), "RGBA")
    nm = Image.fromarray(u8(nrm * 0.5 + 0.5), "RGB")
    im.save(os.path.join(A.work, "decals_albedo.png"), compress_level=4)
    nm.save(os.path.join(A.work, "decals_normal.png"), compress_level=4)
    if A.sheet:
        # how it reads: on stone, lit from the upper left
        yy, xx = np.mgrid[0:W, 0:W]
        base = np.ones((W, W, 3)) * 0.33 * (1 + 0.05 * np.random.default_rng(1).standard_normal((W, W, 1)))
        L = np.array([-0.55, 0.5, 0.67])
        sh = np.clip((nrm * L).sum(-1), 0, 1)[..., None] / 0.67
        out = base * (1 - alb[..., 3:]) + alb[..., :3] * 1.25 * alb[..., 3:]
        Image.fromarray(u8(np.clip(out * sh, 0, 1) ** 0.85)).save(A.sheet)
    if A.dry:
        return
    im.resize((W // 2, W // 2), Image.LANCZOS).save(os.path.join(A.out, "decals_albedo.png"), optimize=True)
    nm.resize((W // 2, W // 2), Image.LANCZOS).save(os.path.join(A.out, "decals_normal.png"), optimize=True)
    p = os.path.join(A.out, "manifest.json")
    man = json.load(open(p))
    e = man.get("decals", {})
    e.update({"albedo": "decals_albedo.png", "normal": "decals_normal.png", "tileMeters": 1.0, "size": W, "layout": layout, "names": NAMES,
              "source": "baked:build_decals.py", "description": "decal atlas 4x4: cracks, spalls, runs, moss, soot, claw marks, tallies (RGBA + normal)"})
    man["decals"] = e
    open(p, "w").write(json.dumps(man, indent=2) + "\n")
    print("decals", W, NAMES)


if __name__ == "__main__":
    main()
