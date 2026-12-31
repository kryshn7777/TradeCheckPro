"""THE LANTERN (ABYSSAL TETHER 3D) - the statues and windows, sculpted (numpy signed distance fields -> marching cubes).

Used by build_heroes.py. A statue is a volume: every form (a robe, a finger, a crocket) is a distance function blended into the grid with a
smooth union, so cloth runs into cloth and a hand grows out of its cuff the way one block of stone does; folds, cracks, chips and tool marks are
displacements of the field. The result is a mesh of several hundred thousand triangles that only the baker sees.

Axes: x along the wall, y up, z out of the wall (three.js space, metres, the kit part's own envelope and pivot).
"""

import math

import numpy as np

F = np.float32


# ---------------------------------------------------------------------------------------------------------------------
# noise (deterministic value noise on the grid)
# ---------------------------------------------------------------------------------------------------------------------
def _hash(ix, iy, iz, seed):
    n = (ix * 374761393 + iy * 668265263 + iz * 1440662683 + seed * 1274126177) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF).astype(F) / 65535.0


def vnoise(x, y, z, freq, seed=1):
    """Value noise 0..1 at `freq` cells per metre."""
    x, y, z = np.broadcast_arrays(x * freq, y * freq, z * freq)
    ix, iy, iz = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64), np.floor(z).astype(np.int64)
    fx, fy, fz = (x - ix).astype(F), (y - iy).astype(F), (z - iz).astype(F)
    fx, fy, fz = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)
    out = 0
    for dx in (0, 1):
        wx = fx if dx else 1 - fx
        for dy in (0, 1):
            wy = fy if dy else 1 - fy
            for dz in (0, 1):
                wz = fz if dz else 1 - fz
                out = out + wx * wy * wz * _hash(ix + dx, iy + dy, iz + dz, seed)
    return out


def fbm(x, y, z, freq, seed=1, octaves=3):
    s, a, n = 0, 1.0, 0.0
    for o in range(octaves):
        s = s + a * vnoise(x, y, z, freq * (2.03**o), seed + 17 * o)
        n += a
        a *= 0.5
    return s / n


def cells(x, y, z, freq, seed=1):
    """Distance (in cells) to the nearest of the jittered points of the 8 cells round the sample: round pits, never a grid."""
    x, y, z = np.broadcast_arrays(x * freq - 0.5, y * freq - 0.5, z * freq - 0.5)
    ix, iy, iz = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64), np.floor(z).astype(np.int64)
    best = None
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                a, b, c = ix + dx, iy + dy, iz + dz
                px = a + 0.1 + 0.8 * _hash(a, b, c, seed) - x - 0.5 + 0.5
                py = b + 0.1 + 0.8 * _hash(a, b, c, seed + 7) - y
                pz = c + 0.1 + 0.8 * _hash(a, b, c, seed + 13) - z
                d = px * px + py * py + pz * pz
                best = d if best is None else np.minimum(best, d)
    return np.sqrt(best).astype(F)


def profile(xs, ys):
    """A smooth (monotone cubic) curve through the points: a turned profile without a crease at every control point."""
    from scipy.interpolate import PchipInterpolator

    f = PchipInterpolator(xs, ys)
    lo, hi = float(xs[0]), float(xs[-1])
    return lambda v: f(np.clip(v, lo, hi)).astype(F)


# ---------------------------------------------------------------------------------------------------------------------
# distance functions (x, y, z broadcastable arrays)
# ---------------------------------------------------------------------------------------------------------------------
def length(*c):
    s = 0
    for v in c:
        s = s + v * v
    return np.sqrt(s)


def ellipsoid(x, y, z, c, r):
    px, py, pz = (x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]
    k0 = length(px, py, pz)
    k1 = length(px / r[0], py / r[1], pz / r[2])
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-6)


def cone(x, y, z, a, b, ra, rb):
    """A capsule whose radius runs from ra (at a) to rb (at b)."""
    a, b = np.asarray(a, F), np.asarray(b, F)
    d = b - a
    L2 = float(d @ d) or 1e-9
    t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / L2, 0, 1)
    return length(x - a[0] - d[0] * t, y - a[1] - d[1] * t, z - a[2] - d[2] * t) - (ra + (rb - ra) * t)


def box(x, y, z, c, h, r=0.0):
    qx, qy, qz = np.abs(x - c[0]) - h[0] + r, np.abs(y - c[1]) - h[1] + r, np.abs(z - c[2]) - h[2] + r
    return length(np.maximum(qx, 0), np.maximum(qy, 0), np.maximum(qz, 0)) + np.minimum(np.maximum(qx, np.maximum(qy, qz)), 0) - r


def smin(a, b, k):
    if k <= 0:
        return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def sstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------------------------------------------------------------
# the block of stone
# ---------------------------------------------------------------------------------------------------------------------
class Block:
    """A grid of distances over [lo, hi] at step h. Forms are blended in inside their own bounding box only."""

    def __init__(self, lo, hi, h):
        self.h = h
        self.lo = np.asarray(lo, float)
        self.n = [int(math.ceil((hi[i] - lo[i]) / h)) + 1 for i in range(3)]
        self.ax = [(self.lo[i] + np.arange(self.n[i]) * h).astype(F) for i in range(3)]
        self.d = np.full(self.n, 0.2, F)

    def region(self, lo, hi):
        s = []
        for i in range(3):
            a = max(0, int(math.floor((lo[i] - self.lo[i]) / self.h)))
            b = min(self.n[i], int(math.ceil((hi[i] - self.lo[i]) / self.h)) + 1)
            if b <= a:
                return None, None
            s.append(slice(a, b))
        g = (self.ax[0][s[0]][:, None, None], self.ax[1][s[1]][None, :, None], self.ax[2][s[2]][None, None, :])
        return tuple(s), g

    def add(self, fn, lo, hi, k=0.0):
        s, g = self.region([v - k - 0.004 for v in lo], [v + k + 0.004 for v in hi])
        if s is not None:
            self.d[s] = smin(self.d[s], fn(*g), k)

    def cut(self, fn, lo, hi, k=0.0):
        s, g = self.region([v - k - 0.004 for v in lo], [v + k + 0.004 for v in hi])
        if s is not None:
            self.d[s] = smax(self.d[s], -fn(*g), k)

    def displace(self, fn, lo=None, hi=None, band=0.03):
        """d += fn(x, y, z) where the surface is near (fn > 0 carves, < 0 swells)."""
        s, g = self.region(lo if lo is not None else self.lo, hi if hi is not None else self.lo + (np.array(self.n) - 1) * self.h)
        if s is None:
            return
        # slabs along y keep the memory flat
        y0, y1 = s[1].start, s[1].stop
        for a in range(y0, y1, 48):
            t = (s[0], slice(a, min(y1, a + 48)), s[2])
            d = self.d[t]
            m = np.abs(d) < band
            if not m.any():
                continue
            i, j, k = np.nonzero(m)
            v = fn(g[0][:, 0, 0][i], self.ax[1][t[1]][j], g[2][0, 0, :][k])  # just the points in the band
            d[i, j, k] += v.astype(F)

    # -- shorthand forms --
    def cone(self, a, b, ra, rb, k=0.0):
        r = max(ra, rb)
        self.add(lambda x, y, z: cone(x, y, z, a, b, ra, rb), [min(a[i], b[i]) - r for i in range(3)], [max(a[i], b[i]) + r for i in range(3)], k)

    def chain(self, pts, rad, k=0.0, kin=0.01):
        """A bent limb: cones through the points, blended together, then into the block."""
        r = max(rad)
        lo = [min(p[i] for p in pts) - r for i in range(3)]
        hi = [max(p[i] for p in pts) + r for i in range(3)]

        def fn(x, y, z):
            d = None
            for i in range(len(pts) - 1):
                c = cone(x, y, z, pts[i], pts[i + 1], rad[i], rad[i + 1])
                d = c if d is None else smin(d, c, kin)
            return d

        self.add(fn, lo, hi, k)

    def ell(self, c, r, k=0.0):
        self.add(lambda x, y, z: ellipsoid(x, y, z, c, r), [c[i] - r[i] for i in range(3)], [c[i] + r[i] for i in range(3)], k)

    def dig(self, c, r, k=0.0):
        self.cut(lambda x, y, z: ellipsoid(x, y, z, c, r), [c[i] - r[i] for i in range(3)], [c[i] + r[i] for i in range(3)], k)

    def box(self, c, h, r=0.0, k=0.0):
        self.add(lambda x, y, z: box(x, y, z, c, h, r), [c[i] - h[i] for i in range(3)], [c[i] + h[i] for i in range(3)], k)

    def mesh(self):
        from skimage.measure import marching_cubes

        d = np.pad(self.d, 1, constant_values=0.05)  # closed at the wall
        v, f, _, _ = marching_cubes(d, 0.0, spacing=(self.h,) * 3)
        return v + self.lo - self.h, f  # wound outward (positive volume)


def weather(B, seed, chips, crack=1.0, tool=1.0, size=1.0, keep=None):
    """What time does to a statue. chips: [(x, y, z, r)] broken edges. size: the statue's own scale (the detail follows it)."""
    for i, (x, y, z, r) in enumerate(chips):
        B.cut(lambda X, Y, Z, x=x, y=y, z=z, r=r, i=i: length(X - x, Y - y, Z - z) - r * (0.7 + 0.6 * fbm(X, Y, Z, 60 / size, seed + i, 2)), [x - r * 1.3, y - r * 1.3, z - r * 1.3], [x + r * 1.3, y + r * 1.3, z + r * 1.3], 0.0015 * size)

    def fn(x, y, z):
        big = fbm(x, y, z, 9 / size, seed + 40, 3)
        # cracks: the thin iso-lines of a noise, only in some places
        c = np.abs(fbm(x, y, z, 7 / size, seed + 50, 3) - 0.5)
        cr = (1 - sstep(0.0, 0.012, c)) * sstep(0.52, 0.66, big) * 0.0042 * crack * size
        # pits and flaking on what faces the drip, tooth-chisel strokes left on the rest
        rot = sstep(0.46, 0.66, fbm(x, y, z, 16 / size, seed + 65, 2))  # rotten patches; sound stone between them
        pit = (sstep(0.42, 0.12, cells(x, y, z, 150 / size, seed + 60)) * 0.0011 + sstep(0.46, 0.1, cells(x, y, z, 62 / size, seed + 61)) * 0.0024) * size * rot
        w = 210 / size * (y * 0.86 + x * 0.42 + z * 0.3) + 5 * fbm(x, y, z, 14 / size, seed + 70, 2)
        st = (0.5 + 0.5 * np.sin(w)) * 0.00055 * tool * size * sstep(0.35, 0.6, fbm(x, y, z, 22 / size, seed + 80, 2))
        out = cr + pit + st + (big - 0.5) * 0.003 * size
        return out if keep is None else out * keep(x, y, z)

    B.displace(fn, band=0.02 * size)


# ---------------------------------------------------------------------------------------------------------------------
# anatomy
# ---------------------------------------------------------------------------------------------------------------------
class Frame:
    """A local frame: origin, uniform scale, rotation about x (pitch), y (yaw), z (roll). Maps local points to the block."""

    def __init__(self, o, s=1.0, pitch=0.0, yaw=0.0, roll=0.0, mirror=1):
        cp, sp, cy, sy, cr, sr = math.cos(pitch), math.sin(pitch), math.cos(yaw), math.sin(yaw), math.cos(roll), math.sin(roll)
        X = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
        Y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
        Z = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
        self.R = Y @ X @ Z
        self.o = np.asarray(o, float)
        self.s = s
        self.m = mirror

    def p(self, x, y, z):
        return tuple(self.o + self.R @ (np.array([x * self.m, y, z]) * self.s))

    def inv(self, x, y, z):
        px, py, pz = x - self.o[0], y - self.o[1], z - self.o[2]
        R = self.R
        return ((R[0, 0] * px + R[1, 0] * py + R[2, 0] * pz) / self.s * self.m, (R[0, 1] * px + R[1, 1] * py + R[2, 1] * pz) / self.s, (R[0, 2] * px + R[1, 2] * py + R[2, 2] * pz) / self.s)

    def fn(self, f):
        return lambda x, y, z: f(*self.inv(x, y, z)) * self.s

    def ball(self, r):
        return [self.o[i] - r * self.s for i in range(3)], [self.o[i] + r * self.s for i in range(3)]


def face(B, f):
    """A gaunt sleeping face, unit = half the head's height; +z out of the face."""
    s = f.s
    E = lambda c, r, k: B.add(f.fn(lambda x, y, z: ellipsoid(x, y, z, c, r)), *f_box(f, c, r), k * s)
    C = lambda c, r, k: B.cut(f.fn(lambda x, y, z: ellipsoid(x, y, z, c, r)), *f_box(f, c, r), k * s)
    K = lambda a, b, ra, rb, k: B.cone(f.p(*a), f.p(*b), ra * s, rb * s, k * s)
    E((0, 0.12, -0.12), (0.72, 0.88, 0.8), 0.0)  # the skull
    E((0, -0.42, 0.12), (0.5, 0.52, 0.56), 0.25)  # the face's lower half
    E((0, -0.86, 0.36), (0.2, 0.17, 0.19), 0.16)  # chin
    for m in (-1, 1):
        K((m * 0.5, -0.32, 0.02), (m * 0.22, -0.84, 0.3), 0.13, 0.1, 0.16)  # the jaw's edge
        E((m * 0.42, -0.14, 0.42), (0.17, 0.12, 0.17), 0.14)  # cheekbone
        C((m * 0.42, -0.5, 0.52), (0.15, 0.24, 0.12), 0.16)  # the hollow cheek under it
        C((m * 0.27, 0.08, 0.66), (0.2, 0.14, 0.19), 0.1)  # the socket
        E((m * 0.27, 0.05, 0.53), (0.145, 0.1, 0.12), 0.03)  # the closed eye in it
        K((m * 0.14, -0.005, 0.64), (m * 0.27, -0.035, 0.665), 0.022, 0.026, 0.015)  # the lid's lower edge
        K((m * 0.27, -0.035, 0.665), (m * 0.4, 0.0, 0.6), 0.026, 0.018, 0.015)
        K((m * 0.07, 0.24, 0.72), (m * 0.3, 0.28, 0.66), 0.075, 0.08, 0.09)  # the brow, drawn down to the nose
        K((m * 0.3, 0.28, 0.66), (m * 0.52, 0.18, 0.42), 0.08, 0.06, 0.09)
        E((m * 0.1, -0.29, 0.79), (0.066, 0.052, 0.07), 0.04)  # nostril
        K((m * 0.13, -0.3, 0.74), (m * 0.3, -0.56, 0.58), 0.03, 0.03, 0.07)  # the fold from the nose to the mouth's corner
        # the tear worn into the stone
        a, b = f.p(m * 0.26, -0.07, 0.68), f.p(m * 0.31, -0.66, 0.56)
        B.cut(lambda x, y, z, a=a, b=b: cone(x, y, z, a, b, 0.028 * s, 0.016 * s), [min(a[i], b[i]) - 0.03 * s for i in range(3)], [max(a[i], b[i]) + 0.03 * s for i in range(3)], 0.03 * s)
    K((0, 0.24, 0.7), (0, -0.02, 0.8), 0.07, 0.062, 0.07)  # nose
    K((0, -0.02, 0.8), (0, -0.25, 0.92), 0.062, 0.078, 0.05)
    K((-0.19, -0.5, 0.63), (0, -0.475, 0.745), 0.03, 0.05, 0.04)  # upper lip
    K((0.19, -0.5, 0.63), (0, -0.475, 0.745), 0.03, 0.05, 0.04)
    K((-0.15, -0.6, 0.64), (0, -0.605, 0.72), 0.03, 0.056, 0.04)  # lower lip
    K((0.15, -0.6, 0.64), (0, -0.605, 0.72), 0.03, 0.056, 0.04)
    a, b, c = f.p(-0.21, -0.55, 0.66), f.p(0, -0.54, 0.79), f.p(0.21, -0.55, 0.66)
    for p, q in ((a, b), (b, c)):
        B.cut(lambda x, y, z, p=p, q=q: cone(x, y, z, p, q, 0.014 * s, 0.014 * s), [min(p[i], q[i]) - 0.02 * s for i in range(3)], [max(p[i], q[i]) + 0.02 * s for i in range(3)], 0.012 * s)


def f_box(f, c, r):
    o = f.p(*c)
    m = max(r) * f.s
    return [v - m for v in o], [v + m for v in o]


def hood(B, f, seed, grim=1.0):
    """A deep pointed cowl: two leaves meeting in a seam over the crown, a rolled rim that overhangs the brow and sweeps back at the cheeks."""
    s = f.s

    def shell(x, y, z):
        a = np.arctan2(x, y + 0.2)
        w = fbm(x, y, z, 1.7, seed, 2)
        zr = 0.86 + 0.2 * y - 0.42 * np.abs(x) - 0.12 * np.maximum(-y, 0)  # where the cloth ends, in front
        rim = np.exp(-(((z - zr + 0.05) / 0.085) ** 2))
        fold = 0.075 * np.abs(np.sin(a * 3.6 + 2.6 * w + z * 1.5)) ** 0.8 * sstep(0.75, -0.35, z) + 0.03 * np.abs(np.sin(a * 8 + 5 * w)) * sstep(0.2, -0.7, y)
        grow = 0.05 * rim - fold
        q = (1.36 * grim, 1.42, 1.5)
        out = smax(ellipsoid(x, y, z, (0.34, 0.08, -0.1), q), ellipsoid(x, y, z, (-0.34, 0.08, -0.1), q), 0.08) - grow
        out = smin(out, cone(x, y, z, (0, 1.12, -0.5), (0, 0.86, -1.42), 0.42, 0.09), 0.4)
        i = (1.17 * grim, 1.26, 1.6)
        inn = smax(ellipsoid(x, y, z, (0.33, 0.0, 0.12), i), ellipsoid(x, y, z, (-0.33, 0.0, 0.12), i), 0.08)
        return smax(smax(out, -inn, 0.05), z - zr, 0.07) * 0.85

    B.add(shell_fn(f, shell), *f.ball(1.95), 0.03 * s)


def shell_fn(f, g):
    return lambda x, y, z: g(*f.inv(x, y, z)) * f.s


def hand(B, f, curl=1.0, spread=0.0, k=0.03):
    """A thin old hand, unit = the palm's width; origin the wrist, fingers +z, the back of the hand +y, the thumb +x (mirror: -x)."""
    s = f.s
    B.add(f.fn(lambda x, y, z: box(x, y - 0.03 * np.cos(x * 3), z, (0, 0, 0.52), (0.4, 0.12, 0.46), 0.11)), *f.ball(1.4), 0.1 * s)
    B.cone(f.p(0, 0, -0.35), f.p(0, 0, 0.2), 0.24 * s, 0.27 * s, 0.12 * s)
    L = (0.82, 0.96, 0.9, 0.7)
    for i in range(4):
        x = (i - 1.5) * 0.235
        sp = (i - 1.5) * spread
        p = [(x, 0.03, 0.9)]
        ang = 0.0
        for j, (l, c) in enumerate(((0.42, 0.55), (0.33, 0.85), (0.25, 0.6))):
            ang += c * curl
            q = p[-1]
            p.append((q[0] + sp * l, q[1] - math.sin(ang) * l * L[i] * 1.1, q[2] + math.cos(ang) * l * L[i] * 1.1))
        # tendon on the back of the hand, knuckles that stand out
        B.cone(f.p(x * 0.55, 0.1, 0.12), f.p(x, 0.12, 0.88), 0.035 * s, 0.055 * s, 0.05 * s)
        B.chain([f.p(*q) for q in p], [0.112 * s, 0.1 * s, 0.09 * s, 0.07 * s], k * s, 0.02 * s)
        for q, r in ((p[0], 0.128), (p[1], 0.112), (p[2], 0.1)):
            B.ell(f.p(q[0], q[1] + 0.015, q[2]), (r * s,) * 3, 0.05 * s)
    B.chain([f.p(0.3, -0.04, 0.2), f.p(0.52, -0.12, 0.52), f.p(0.5, -0.24, 0.82), f.p(0.4, -0.32, 1.0)], [0.15 * s, 0.12 * s, 0.1 * s, 0.075 * s], 0.08 * s, 0.03 * s)


def lantern(B, o, r, h):
    """The dead lamp: ring, cap, six ribs, two hoops, a base with a boss, the burnt wick. o = the top of the cage's centre."""
    x0, y0, z0 = o
    n = 12
    ring = [(x0 + r * 0.5 * math.cos(2 * math.pi * i / n), y0 + r * 1.35 + r * 0.5 * math.sin(2 * math.pi * i / n), z0) for i in range(n + 1)]
    B.chain(ring, [r * 0.11] * (n + 1), 0.002, 0.002)
    B.cone((x0, y0 + r * 0.55, z0), (x0, y0 + r * 0.95, z0), r * 0.3, r * 0.12, r * 0.1)

    def cap(x, y, z):
        q = length(x - x0, z - z0)
        t = np.clip((y - y0) / (r * 0.75), 0, 1)
        a = np.arctan2(x - x0, z - z0)
        lim = r * (1.22 - 0.95 * t**0.8) + 0.02 * r * np.cos(a * 6)
        return np.maximum(np.maximum(q - lim, y0 - y), y - y0 - r * 0.75) * 0.75

    B.add(cap, [x0 - r * 1.3, y0, z0 - r * 1.3], [x0 + r * 1.3, y0 + r * 0.8, z0 + r * 1.3], 0.002)
    for i in range(6):
        a = 2 * math.pi * (i + 0.5) / 6
        c, q = math.cos(a), math.sin(a)
        B.chain([(x0 + c * r * 0.98, y0, z0 + q * r * 0.98), (x0 + c * r * 1.06, y0 - h * 0.5, z0 + q * r * 1.06), (x0 + c * r * 0.9, y0 - h, z0 + q * r * 0.9)], [r * 0.085, r * 0.075, r * 0.085], 0.002, 0.002)
    for yy, rr in ((y0 - 0.005, 1.08), (y0 - h * 0.98, 1.0)):
        B.add(lambda x, y, z, yy=yy, rr=rr: length(length(x - x0, z - z0) - r * rr, y - yy) - r * 0.12, [x0 - r * 1.4, yy - r * 0.2, z0 - r * 1.4], [x0 + r * 1.4, yy + r * 0.2, z0 + r * 1.4], 0.002)
    B.add(lambda x, y, z: np.maximum(length(x - x0, z - z0) - r * 1.0, np.abs(y - (y0 - h - r * 0.1)) - r * 0.12), [x0 - r, y0 - h - r * 0.3, z0 - r], [x0 + r, y0 - h, z0 + r], 0.002)
    B.ell((x0, y0 - h - r * 0.3, z0), (r * 0.3, r * 0.3, r * 0.3), 0.003)
    B.ell((x0, y0 - h * 0.62, z0), (r * 0.42, h * 0.3, r * 0.42), 0.0)


def pleats(a, y, n, warp, sharp=0.75):
    """0..1: round pipes of cloth with sharp valleys between them."""
    return np.abs(np.cos(0.5 * n * a + warp)) ** sharp


def arch_dist(x, y, half, rise, ys):
    """Signed distance in the wall plane to a pointed arch line (half span, rise, spring height ys): > 0 outside the opening. Jambs below ys."""
    c = (rise * rise - half * half) / (2 * half)  # the arc's centre sits c beyond the axis, on the other side
    R = half + c
    ax = np.abs(x)
    up = length(ax + c, np.maximum(y - ys, 0)) - R
    return np.where(y > ys, up, ax - half)


def roll(B, half, rise, ys, y0, z0, r, off=0.0, k=0.002):
    """A roll moulding that follows the arch and its jambs from y0 up."""
    H = ys + rise + abs(off) + r

    def fn(x, y, z):
        d = arch_dist(x, y, half, rise, ys) - off
        return np.maximum(length(d, z - z0) - r, y0 - y)

    B.add(fn, [-half - off - r, y0, z0 - r], [half + off + r, H + r, z0 + r], k)


# ---------------------------------------------------------------------------------------------------------------------
# the saint in its niche: 1.28 high, 0.42 wide, 0.26 deep; back on the wall (z = 0), bottom at y = 0
# ---------------------------------------------------------------------------------------------------------------------
def saint(h=0.0022, seed=5):
    B = Block((-0.232, -0.006, -0.006), (0.232, 1.345, 0.285), h)
    TAU = 2 * math.pi
    # -- the niche: a recessed back, colonettes, three orders of moulding, a crocketed gable, pinnacles -------------------
    half, rise, ys = 0.152, 0.235, 0.80
    B.add(lambda x, y, z: smax(np.maximum(np.maximum(np.abs(x) - 0.196, z - 0.034), np.maximum(0.13 - y, y - (1.2 - 1.25 * np.abs(x)))), -np.maximum(arch_dist(x, y, half - 0.006, rise, ys), 0.012 - z), 0.004), [-0.2, 0.1, -0.01], [0.2, 1.25, 0.04])
    roll(B, half, rise, ys, 0.17, 0.034, 0.0095, 0.004)
    roll(B, half, rise, ys, 0.80, 0.043, 0.0115, 0.022)
    roll(B, half, rise, ys, 0.80, 0.03, 0.007, 0.0385)
    roll(B, half - 0.02, rise * 0.93, ys, 0.17, 0.02, 0.006, 0.0)
    # cusps under the arch: a trefoil head
    for m in (-1, 1):
        for cx, cy, r in ((0.075, 0.905, 0.052), (0.0, 0.985, 0.045)):
            B.add(lambda x, y, z, m=m, cx=cx, cy=cy, r=r: np.maximum(length(length(x - m * cx, y - cy) - r, z - 0.03) - 0.0065, arch_dist(x, y, half, rise, ys)), [m * cx - r - 0.01, cy - r - 0.01, 0.02], [m * cx + r + 0.01, cy + r + 0.01, 0.04], 0.002)
        # colonette: base mouldings, shaft with a spiral fillet, a leafy capital, a pinnacle above
        cx, cz = m * 0.178, 0.04
        for yy, rr in ((0.15, 0.024), (0.165, 0.0205), (0.178, 0.022)):
            B.add(lambda x, y, z, yy=yy, rr=rr, cx=cx: length(np.maximum(length(x - cx, z - cz) - rr + 0.005, 0), y - yy) - 0.007, [cx - 0.035, yy - 0.01, 0], [cx + 0.035, yy + 0.01, 0.08], 0.003)
        B.add(lambda x, y, z, cx=cx, m=m: (np.maximum(length(x - cx, z - cz) - 0.0135 - 0.002 * np.cos(2 * np.arctan2(x - cx, z - cz) - m * y * 70), np.maximum(0.16 - y, y - 0.79))) * 0.85, [cx - 0.02, 0.15, 0], [cx + 0.02, 0.8, 0.07], 0.003)
        for ring in range(2):
            for i in range(7):
                a = TAU * (i + 0.5 * ring) / 7
                y1 = 0.765 + 0.022 * ring
                p0 = (cx + 0.012 * math.sin(a), y1 - 0.024, cz + 0.012 * math.cos(a))
                p1 = (cx + 0.02 * math.sin(a), y1, cz + 0.02 * math.cos(a))
                p2 = (cx + 0.029 * math.sin(a), y1 + 0.004, cz + 0.029 * math.cos(a))
                B.chain([p0, p1, p2], [0.006, 0.0075, 0.005], 0.003, 0.003)
        B.box((cx, 0.812, 0.036), (0.03, 0.009, 0.036), 0.004, 0.002)
        B.box((cx, 0.826, 0.036), (0.025, 0.007, 0.032), 0.003, 0.002)
        # pinnacle: a square turret, gablets, a crocketed spirelet
        B.box((cx, 0.9, 0.03), (0.0165, 0.075, 0.022), 0.003, 0.002)
        B.cut(lambda x, y, z, cx=cx: np.maximum(np.abs(x - cx) - 0.007, np.maximum(np.abs(y - 0.9) - 0.052, 0.045 - z)), [cx - 0.01, 0.84, 0.04], [cx + 0.01, 0.96, 0.06])
        B.cone((cx, 0.975, 0.03), (cx, 1.1, 0.03), 0.021, 0.003, 0.004)
        for i in range(4):
            for sd in (-1, 1):
                B.ell((cx + sd * (0.021 - 0.0042 * i), 0.99 + 0.026 * i, 0.036), (0.0065, 0.0075, 0.0065), 0.004)
        B.ell((cx, 1.108, 0.03), (0.0085, 0.0085, 0.0085), 0.003)
    # the gable over the arch: two raking slabs with crockets, a finial cross-flower, an eye
    for m in (-1, 1):
        a, b = (m * 0.2, 0.93, 0.036), (0.0, 1.205, 0.036)

        def rake(x, y, z, a=a, b=b):
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = math.hypot(dx, dy)
            u = ((x - a[0]) * dx + (y - a[1]) * dy) / L
            v = (-(x - a[0]) * dy + (y - a[1]) * dx) / L
            return box(u, v, z, (L / 2, 0, 0.028), (L / 2 + 0.004, 0.0115, 0.034), 0.004)

        B.add(rake, [min(a[0], b[0]) - 0.02, 0.91, -0.006], [max(a[0], b[0]) + 0.02, 1.225, 0.07], 0.003)
        for i in range(6):
            t = (i + 0.6) / 6.4
            px, py = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            nx, ny = m * 0.81, 0.587
            B.chain([(px, py, 0.045), (px + nx * 0.016, py + ny * 0.016, 0.052), (px + nx * 0.024 , py + ny * 0.024 + 0.007, 0.047)], [0.0075, 0.0085, 0.006], 0.004, 0.003)
    B.add(lambda x, y, z: length(length(x, y - 1.105) - 0.028, z - 0.036) - 0.0075, [-0.04, 1.06, 0.025], [0.04, 1.15, 0.05], 0.002)
    B.cone((0, 1.2, 0.036), (0, 1.27, 0.036), 0.013, 0.008, 0.004)
    for a in range(4):
        t = TAU * a / 4 + 0.785
        B.chain([(0, 1.25, 0.036), (0.02 * math.cos(t), 1.262, 0.036 + 0.02 * math.sin(t)), (0.028 * math.cos(t), 1.276, 0.036 + 0.026 * math.sin(t))], [0.008, 0.0085, 0.006], 0.004, 0.003)
    B.ell((0, 1.288, 0.036), (0.011, 0.015, 0.011), 0.004)
    # -- the bracket: a moulded corbel table with a leaf boss ---------------------------------------------------------------
    for yy, w, dep, r in ((0.128, 0.172, 0.215, 0.006), (0.112, 0.158, 0.198, 0.005), (0.09, 0.148, 0.186, 0.008)):
        B.add(lambda x, y, z, yy=yy, w=w, dep=dep, r=r: np.maximum(length(np.maximum(length(x / w, np.maximum(z, 0) / dep) - 1, 0) * 0.16, np.maximum(np.abs(y - yy) - 0.008, 0)) - r, -z - 0.004), [-w - 0.02, yy - 0.02, -0.006], [w + 0.02, yy + 0.02, dep + 0.02], 0.003)

    def corbel(x, y, z):
        t = np.clip((y - 0.0) / 0.095, 0, 1)
        lim = 0.025 + 0.115 * t**0.62
        a = np.arctan2(x, np.maximum(z, 0) * 0.85 + 1e-4)
        return (np.maximum(length(x, np.maximum(z, 0) * 0.82) - lim - 0.006 * np.abs(np.cos(a * 4.5)) * t, np.maximum(-y + 0.004, y - 0.1))) * 0.6

    B.add(corbel, [-0.16, 0, -0.006], [0.16, 0.1, 0.19], 0.006)
    for i in range(7):
        a = -1.32 + 2.64 * i / 6
        sx, cz = math.sin(a), math.cos(a)
        B.chain([(0.045 * sx, 0.018, 0.045 * cz), (0.085 * sx, 0.04, 0.095 * cz), (0.118 * sx, 0.072, 0.135 * cz), (0.137 * sx, 0.07, 0.158 * cz)], [0.011, 0.014, 0.0125, 0.008], 0.007, 0.006)
    # -- the figure ----------------------------------------------------------------------------------------------------------
    cz = 0.062
    prof_y = np.array([0.13, 0.16, 0.24, 0.34, 0.44, 0.5, 0.56, 0.62, 0.665, 0.70, 0.73], F)
    prof_r = np.array([0.122, 0.115, 0.1, 0.09, 0.081, 0.078, 0.082, 0.086, 0.08, 0.058, 0.035], F)
    rob = profile(prof_y, prof_r)

    def robe(x, y, z):
        a = np.arctan2(x, z - cz)
        r = rob(y)
        w = 2.4 * fbm(x, y * 0.45, z, 11, seed, 2) + 0.5 * np.sin(y * 13) + (y - 0.5) * 1.6
        low = sstep(0.52, 0.2, y)
        p1 = pleats(a, y, 13, w)
        p2 = pleats(a, y, 23, 1.7 * w + 1.0, 1.0)
        amp = 0.004 + 0.021 * low
        q = length(x, (z - cz) * 1.05)
        d = q - r - amp * (0.72 * p1 + 0.28 * p2 - 0.55)
        # the hem breaks on the stone in folds
        brk = 0.007 * np.sin(a * 6 + w) * sstep(0.2, 0.13, y)
        return np.maximum(d - brk, np.maximum(0.128 - y, y - 0.735)) * 0.72

    B.add(robe, [-0.165, 0.125, -0.006], [0.165, 0.74, 0.235], 0.003)
    # the feet, just out of the hem
    for m in (-1, 1):
        f = Frame((m * 0.04, 0.142, cz + 0.085), 0.03, 0.0, m * 0.25)
        B.add(f.fn(lambda x, y, z: ellipsoid(x, y, z, (0, 0, 0.6), (0.42, 0.34, 1.2))), *f.ball(2.0), 0.004)
        for i in range(5):
            B.ell(f.p((i - 2) * 0.17, -0.08, 1.62 - 0.07 * abs(i - 1.2)), (0.0036, 0.0034, 0.0052), 0.002)

    # the cope: a heavy mantle from the shoulders, open in front, its edge an embroidered band; catenary folds across the chest side
    def cope(x, y, z):
        a = np.arctan2(x, z - cz)
        t = np.clip((0.71 - y) / 0.5, 0, 1)
        r = 0.046 + 0.087 * (1 - np.exp(-np.maximum(0.728 - y, 0) / 0.028)) + 0.02 * t
        w = 2.0 * fbm(x, y * 0.5, z, 9, seed + 3, 2) + 2.2 * t
        r = r + (0.003 + 0.014 * t) * (pleats(a, y, 15, w) - 0.5) + 0.0022 * np.sin((y + 1.6 * x * x) * 120 + 4 * w) * sstep(0.5, 0.62, y)
        q = length(x, (z - cz) * 1.06)
        shell = np.abs(q - r + 0.004) - 0.0075
        open_ = 0.62 + 0.5 * t - 0.14 * sstep(0.62, 0.7, y) * 2
        front = (open_ - np.abs(a)) * r  # > 0 inside the opening
        return smax(np.maximum(shell, np.maximum(0.225 + 0.02 * np.sin(a * 5 + w) - y, y - 0.722)), front, 0.006) * 0.75

    B.add(cope, [-0.175, 0.19, -0.006], [0.175, 0.73, 0.235], 0.005)
    # shoulders under it
    for m in (-1, 1):
        B.ell((m * 0.085, 0.652, cz - 0.006), (0.042, 0.032, 0.04), 0.024)
    # the cope's border: a band along both edges with bosses, and the clasp
    for m in (-1, 1):
        pts, bos = [], []
        for i in range(12):
            t = i / 11
            y = 0.69 - 0.44 * t
            tt = max(0, min(1, (0.71 - y) / 0.5))
            a = m * (0.6 + 0.5 * tt)
            r = 0.046 + 0.087 * (1 - math.exp(-max(0.728 - y, 0) / 0.028)) + 0.02 * tt + 0.004
            p = (r * math.sin(a), y, cz + r / 1.06 * math.cos(a))
            pts.append(p)
        B.chain(pts, [0.0075] * 12, 0.003, 0.004)
        for i in range(0, 11):
            q = [(pts[i][k] + pts[i + 1][k]) / 2 for k in range(3)]
            B.ell((q[0], q[1], q[2] + 0.004), (0.0052, 0.0052, 0.0052), 0.001)
    B.ell((0, 0.668, cz + 0.083), (0.02, 0.02, 0.011), 0.004)
    B.add(lambda x, y, z: length(length(x, y - 0.668) - 0.0145, z - cz - 0.093) - 0.0028, [-0.02, 0.645, 0.145], [0.02, 0.69, 0.162], 0.001)
    # rope girdle with a knot and three hanging tails
    def girdle(x, y, z):
        a = np.arctan2(x, z - cz)
        q = length(x, (z - cz) * 1.05)
        tw = 0.0022 * np.cos(3 * np.arctan2(y - 0.485, q - 0.083) + a * 46)
        return (length(q - 0.084, y - 0.485 - 0.004 * np.cos(a * 2)) - 0.0082 - tw) * 0.8

    B.add(girdle, [-0.1, 0.465, 0], [0.1, 0.505, 0.16], 0.002)
    B.ell((0.012, 0.48, cz + 0.088), (0.013, 0.013, 0.01), 0.003)
    for x0, y1 in ((0.006, 0.255), (0.018, 0.29), (0.012, 0.225)):
        pts = [(x0, 0.478, cz + 0.092), (x0 * 1.3, 0.42, cz + 0.096), (x0 * 0.9 + 0.003, 0.34, cz + 0.102), (x0 * 1.2, y1, cz + 0.112)]
        B.chain(pts, [0.0045] * 4, 0.002, 0.004)
        for yy in (0.36, 0.31, y1 + 0.004):
            if yy > y1:
                B.ell((x0 * 1.1, yy, cz + 0.1 + (0.36 - yy) * 0.08), (0.0068, 0.0075, 0.0068), 0.002)
    # -- arms: sleeves that hang open from the wrists, folded at the elbow -----------------------------------------------------
    for m in (-1, 1):
        sh, el, wr = (m * 0.092, 0.638, cz + 0.012), (m * 0.112, 0.515, cz + 0.055), (m * 0.036, 0.508, cz + 0.122)

        def sleeve(x, y, z, sh=sh, el=el, wr=wr, m=m):
            w = fbm(x, y, z, 24, seed + 9 + m, 2)
            d = smin(cone(x, y, z, sh, el, 0.034, 0.037), cone(x, y, z, el, wr, 0.037, 0.031), 0.022)
            # the hanging bag of the sleeve: under the forearm, wide at the cuff
            low = (m * 0.05, 0.448, cz + 0.105)
            mid = (m * 0.09, 0.47, cz + 0.06)
            d = smin(d, cone(x, y, z, mid, low, 0.028, 0.026), 0.03)
            # folds: rings of cloth pushed up the forearm, long drags from the shoulder to the elbow
            fx, fz = wr[0] - el[0], wr[2] - el[2]
            u = ((x - el[0]) * fx + (z - el[2]) * fz) / math.hypot(fx, fz)
            f1 = 0.0062 * np.abs(np.sin(u * 118 + y * 34 + 4.5 * w)) ** 0.8
            f2 = 0.004 * np.abs(np.sin((y - 0.62) * 78 + x * m * 40 + 3 * w)) * sstep(0.5, 0.56, y)
            return (d - f1 * sstep(0.6, 0.53, y) - f2 + 0.004) * 0.72

        B.add(sleeve, [min(sh[0], wr[0], m * 0.15) - 0.01, 0.41, cz - 0.03], [max(sh[0], wr[0], m * 0.15) + 0.01, 0.69, cz + 0.165], 0.007)
        # the mouth of the sleeve is hollow
        B.cut(lambda x, y, z, m=m: cone(x, y, z, (m * 0.052, 0.49, cz + 0.115), (m * 0.03, 0.478, cz + 0.152), 0.016, 0.0255), [m * 0.04 - 0.04, 0.44, cz + 0.09], [m * 0.04 + 0.04, 0.53, cz + 0.18], 0.003)
        # the inner cuff and the forearm in it
        B.cone((m * 0.06, 0.505, cz + 0.105), (m * 0.027, 0.505, cz + 0.142), 0.0125, 0.0095, 0.002)
        f = Frame((m * 0.03, 0.5055, cz + 0.139), 0.0235, 0.32, -m * 0.62, m * 0.3, mirror=-m)
        hand(B, f, curl=1.02)
    # the lantern hanging from their fingers
    lantern(B, (0, 0.437, cz + 0.158), 0.0285, 0.066)
    # -- head and cowl, bowed over it --------------------------------------------------------------------------------------------
    f = Frame((0, 0.765, cz + 0.028), 0.058, 0.36)
    B.cone((0, 0.69, cz + 0.004), f.p(0, -0.3, -0.1), 0.028, 0.03, 0.01)
    face(B, f)
    hood(B, f, seed + 21)

    # the cowl's cape on the shoulders: rolls of cloth under the chin
    def cape(x, y, z):
        a = np.arctan2(x, z - cz)
        w = fbm(x, y, z, 14, seed + 31, 2)
        q = length(x * 0.9, (z - cz) * 1.0)
        yy = y - 0.695 + 0.022 * np.cos(a) * 1.0
        d1 = length(q - 0.05, yy * 1.15) - 0.0125
        d2 = length(q - 0.066, yy * 1.15 + 0.02) - 0.0095
        return (smin(d1, d2, 0.014) - 0.0045 * np.abs(np.sin(a * 4 + 6 * w))) * 0.8

    B.add(cape, [-0.11, 0.63, -0.006], [0.11, 0.75, 0.17], 0.012)
    B.cut(lambda x, y, z: z + 0.0, [-0.24, -0.01, -0.02], [0.24, 1.36, 0.0])  # flush with the wall
    chips = [(0.196, 0.945, 0.06, 0.016), (-0.17, 0.128, 0.13, 0.018), (0.09, 0.13, 0.225, 0.02), (-0.178, 0.42, 0.05, 0.013), (0.028, 1.285, 0.04, 0.012), (-0.11, 1.085, 0.065, 0.014), (0.13, 0.235, 0.17, 0.014), (-0.12, 0.236, 0.16, 0.012)]
    weather(B, seed, chips)
    return B


# ---------------------------------------------------------------------------------------------------------------------
# the atlas: a hooded figure bent under a slab; 1.04 wide, 2.1 high, 0.88 deep; top at y = 0, back on the wall
# ---------------------------------------------------------------------------------------------------------------------
def atlas(h=0.0052, seed=11):
    B = Block((-0.55, -2.13, -0.015), (0.55, 0.012, 0.93), h)
    TAU = 2 * math.pi
    # the slab: three mouldings, dentils, a cracked lip
    for yy, w, dep, hh, r in ((-0.045, 0.52, 0.88, 0.043, 0.014), (-0.115, 0.49, 0.845, 0.032, 0.022), (-0.165, 0.455, 0.8, 0.02, 0.012)):
        B.box((0, yy, dep / 2 - 0.02), (w, hh, dep / 2 + 0.02), r, 0.006)
    for i in range(11):
        B.box((-0.42 + 0.084 * i, -0.2, 0.775), (0.026, 0.022, 0.022), 0.005, 0.004)
    for m in (-1, 1):
        for i in range(8):
            B.box((m * 0.435, -0.2, 0.1 + 0.084 * i), (0.022, 0.022, 0.026), 0.005, 0.004)
    # the bent body: a hanging robe, broad at the shoulders, ending in a torn hem over a carved boss
    ys = np.array([-2.12, -2.0, -1.8, -1.5, -1.25, -1.1, -0.95, -0.8, -0.65, -0.5, -0.38], F)
    rad = profile(ys, np.array([0.13, 0.19, 0.245, 0.28, 0.275, 0.26, 0.28, 0.31, 0.32, 0.26, 0.12], F))
    mid = profile(ys, np.array([0.05, 0.07, 0.1, 0.13, 0.145, 0.15, 0.165, 0.185, 0.2, 0.2, 0.18], F))

    def robe(x, y, z):
        r, c = rad(y), mid(y)
        a = np.arctan2(x, z - c)
        w = 2.6 * fbm(x, y * 0.45, z, 3.4, seed, 2) + 0.6 * np.sin(y * 4.2)
        low = sstep(-1.05, -1.7, y)
        wide = 1.0 - 0.14 * sstep(-1.0, -0.7, y)  # broader than deep across the shoulders
        d = length(x * wide, (z - c) * (1.06 + 0.1 * (1 - wide) / 0.14)) - r - (0.016 + 0.07 * low) * (0.7 * pleats(a, y, 11, w) + 0.3 * pleats(a, y, 21, 1.6 * w + 1, 1.0) - 0.55) * np.clip(r / 0.2, 0.2, 1)
        # the cloth dragged from the shoulders down to the girdle
        d = d - 0.016 * np.abs(np.sin((y * 0.7 - 0.9 * np.abs(x)) * 21 + 4 * w)) * sstep(-1.1, -0.9, y)
        hem = -2.05 + 0.05 * np.sin(a * 5 + 3 * w) + 0.03 * np.sin(a * 13)
        return smax(d, np.maximum(hem - y, y + 0.38), 0.012) * 0.62

    B.add(robe, [-0.46, -2.13, -0.015], [0.46, -0.37, 0.65], 0.012)
    B.ell((0, -2.03, 0.07), (0.115, 0.085, 0.11), 0.02)
    for i in range(5):
        a = -1.2 + 0.6 * i
        B.chain([(0.03 * math.sin(a), -2.11, 0.07 + 0.03 * math.cos(a)), (0.1 * math.sin(a), -2.07, 0.07 + 0.1 * math.cos(a)), (0.135 * math.sin(a), -1.99, 0.07 + 0.13 * math.cos(a))], [0.022, 0.028, 0.018], 0.012, 0.012)

    def girdle(x, y, z):
        a = np.arctan2(x, z - 0.147)
        q = length(x, (z - 0.147) * 1.08)
        yy = y + 1.12 - 0.02 * np.cos(a * 2)
        return (length(q - 0.285, yy) - 0.03 - 0.008 * np.cos(3 * np.arctan2(yy, q - 0.285) + a * 40)) * 0.8

    B.add(girdle, [-0.36, -1.18, 0], [0.36, -1.05, 0.5], 0.008)
    B.ell((0.07, -1.13, 0.43), (0.05, 0.05, 0.04), 0.012)
    for x0, y1 in ((0.05, -1.62), (0.095, -1.5)):
        B.chain([(x0, -1.14, 0.45), (x0 * 1.3, -1.28, 0.46), (x0, y1, 0.455)], [0.017] * 3, 0.006, 0.012)
        B.ell((x0, y1, 0.455), (0.026, 0.034, 0.026), 0.006)
    # arms: the slab lies on the open hands; the sleeves have slid down to the elbows and hang from them
    for m in (-1, 1):
        sh, el, wr = (m * 0.28, -0.62, 0.22), (m * 0.395, -0.53, 0.5), (m * 0.345, -0.275, 0.56)
        B.ell((m * 0.27, -0.6, 0.19), (0.15, 0.14, 0.16), 0.09)

        def sleeve(x, y, z, sh=sh, el=el, m=m):
            w = fbm(x, y, z, 6, seed + m + 4, 2)
            d = cone(x, y, z, sh, el, 0.13, 0.095)
            d = smin(d, cone(x, y, z, el, (m * 0.385, -0.43, 0.525), 0.095, 0.088), 0.05)
            d = smin(d, cone(x, y, z, (m * 0.34, -0.62, 0.38), (m * 0.375, -0.93, 0.45), 0.085, 0.035), 0.1)  # the bag of the sleeve
            u = (x - sh[0]) * m * 0.38 + (z - sh[2]) * 0.92
            f1 = 0.017 * np.abs(np.sin(u * 27 + y * 9 + 5 * w)) ** 0.8 * sstep(-0.74, -0.6, y)
            f2 = 0.017 * np.abs(np.sin(np.arctan2(x - m * 0.36, z - 0.42) * 2.5 + 4 * w)) * sstep(-0.56, -0.72, y)
            return (d - f1 - f2 + 0.012) * 0.68

        B.add(sleeve, [min(m * 0.1, m * 0.52), -1.0, 0.05], [max(m * 0.1, m * 0.52), -0.33, 0.64], 0.05)
        # the mouth of the sleeve, dark round the forearm
        B.cut(lambda x, y, z, m=m: cone(x, y, z, (m * 0.385, -0.4, 0.53), (m * 0.38, -0.32, 0.54), 0.066, 0.085), [m * 0.38 - 0.1, -0.48, 0.42], [m * 0.38 + 0.1, -0.3, 0.64], 0.012)
        # the bare forearm: two bones, a tendon, the wrist, the palm laid flat under the stone
        B.chain([(m * 0.39, -0.5, 0.515), (m * 0.372, -0.38, 0.54), wr], [0.056, 0.053, 0.038], 0.004, 0.03)
        B.chain([(m * 0.38, -0.46, 0.565), (wr[0], wr[1] - 0.01, wr[2] + 0.03)], [0.02, 0.012], 0.02, 0.01)
        f = Frame((wr[0], wr[1] + 0.028, wr[2] - 0.03), 0.125, -0.06, -m * 0.3, math.pi, mirror=m)
        hand(B, f, curl=0.2, spread=0.2)
    # head and cowl, pressed forward and down
    f = Frame((0, -0.53, 0.45), 0.172, 0.5)
    B.cone((0, -0.6, 0.22), f.p(0, -0.2, -0.2), 0.12, 0.11, 0.05)
    face(B, f)
    hood(B, f, seed + 9, grim=1.02)

    def mantle(x, y, z):
        a = np.arctan2(x, z - 0.19)
        w = fbm(x, y, z, 4, seed + 31, 2)
        t = np.clip((-0.5 - y) / 0.36, 0, 1)
        r = 0.17 + 0.2 * t**0.6
        q = length(x * 0.86, (z - 0.19))
        fold = 0.02 * np.abs(np.sin(a * 5 + 5 * w)) ** 0.8 * (0.3 + 0.7 * t) + 0.011 * np.abs(np.sin((y + 0.5 * x * x) * 40 + 6 * w)) * (1 - t)
        hem = -0.87 + 0.075 * np.abs(np.sin(a * 4)) + 0.02 * np.sin(a * 11 + 4 * w)
        return smax(np.abs(q - r - fold) - 0.02, np.maximum(hem - y, y + 0.5), 0.014) * 0.7

    B.add(mantle, [-0.47, -0.92, -0.015], [0.47, -0.48, 0.62], 0.03)
    # a dead lamp chained to the girdle, on the breast
    lantern(B, (-0.05, -1.24, 0.505), 0.082, 0.19)
    B.chain([(-0.05, -1.24 + 0.135, 0.505), (-0.03, -0.98, 0.52), (0.0, -0.8, 0.56)], [0.011, 0.011, 0.011], 0.004, 0.004)
    # what grows and what has fallen: a broken corner, claw marks across the robe
    for i in range(3):
        a, b = (-0.2 + 0.075 * i, -1.5 - 0.02 * i, 0.455), (0.04 + 0.07 * i, -1.86 - 0.02 * i, 0.4)
        B.cut(lambda x, y, z, a=a, b=b: cone(x, y, z, a, b, 0.032, 0.01), [a[0] - 0.04, b[1] - 0.04, 0.3], [b[0] + 0.04, a[1] + 0.04, 0.55], 0.008)
    chips = [(0.52, -0.02, 0.86, 0.075), (-0.51, -0.09, 0.6, 0.05), (-0.2, -0.06, 0.89, 0.045), (0.3, -0.17, 0.82, 0.04), (0.1, -1.95, 0.14, 0.05)]
    weather(B, seed, chips, size=2.4)
    B.cut(lambda x, y, z: z + 0.0, [-0.6, -2.2, -0.03], [0.6, 0.1, 0.0])
    return B


# ---------------------------------------------------------------------------------------------------------------------
# a gothic window: 3.0 between the jambs' centres, spring line at 4.55, apex at 7.1, 0.27 deep; back on the wall, sill at y = 0.
# Below the spring line everything is upright, so the game stretches the jambs (not the arch) to fit a bay.
# ---------------------------------------------------------------------------------------------------------------------
WIN = {"w": 3.0, "ys": 4.55, "rise": 2.55}


def window(h=0.0095, seed=23):
    B = Block((-1.86, -0.32, -0.02), (1.86, 7.48, 0.31), h)
    TAU = 2 * math.pi
    half, rise, ys = 1.5, 2.55, 4.55
    ins = half - 0.17  # the clear opening
    ri = rise * ins / half
    A = lambda x, y, off=0.0: arch_dist(x, y, ins, ri, ys) - off
    # -- the leaded glass: diamond quarries, each set a little crooked, some cracked, some gone --------------------------------
    qx, qy = 0.2, 0.3

    def quarry(x, y):
        u, v = x / qx + y / qy, x / qx - y / qy
        iu, iv = np.floor(u), np.floor(v)
        return u - iu - 0.5, v - iv - 0.5, iu.astype(np.int64), iv.astype(np.int64)

    def glass(x, y, z):
        fu, fv, iu, iv = quarry(x, y)
        k = np.zeros_like(iu)
        r1, r2, r3 = _hash(iu, iv, k, seed), _hash(iu, iv, k, seed + 3), _hash(iu, iv, k, seed + 5)
        lvl = 0.021 + (fu * (r1 - 0.5) + fv * (r2 - 0.5)) * 0.02 + 0.004 * (0.25 - fu * fu) + 0.0012 * np.sin(x * 60 + 40 * r1) * np.sin(y * 45 + 40 * r2)
        lvl = np.where(r3 < 0.13, 0.002, lvl)  # a hole
        # a cracked quarry: a step along a line through it
        lvl = lvl - np.where((r3 > 0.86) & (fu * (r1 - 0.5) + fv * (r2 - 0.3) > 0.03), 0.006, 0.0)
        return np.maximum(z - lvl, A(x, y, 0.03)) * 0.7

    B.add(glass, [-ins - 0.05, 0.02, -0.02], [ins + 0.05, ys + ri + 0.05, 0.05])

    def leads(x, y, z):
        fu, fv, iu, iv = quarry(x, y)
        L = 1.0 / math.hypot(1 / qx, 1 / qy)
        e = (0.5 - np.maximum(np.abs(fu), np.abs(fv))) * L
        bend = 0.006 * np.sin(x * 7 + y * 5)
        return np.maximum(length(np.maximum(e - 0.004, 0), (z - 0.026 - bend) * 0.9) - 0.0095, A(x, y, 0.03)) * 0.8

    B.add(leads, [-ins - 0.05, 0.02, 0.0], [ins + 0.05, ys + ri + 0.05, 0.06], 0.004)
    # saddle bars and stanchions: iron, bent, one of them sprung out of its socket
    for i in range(7):
        y0 = 0.5 + 0.62 * i
        sag = 0.012 if i != 3 else 0.05
        B.chain([(-ins - 0.02, y0, 0.052), (-0.5, y0 - sag, 0.056), (0.4, y0 - sag * 0.6, 0.055), (ins + 0.02, y0 + (0.05 if i == 3 else 0), 0.052)], [0.0135] * 4, 0.003, 0.01)
    for m in (-1, 1):
        for x0 in (0.34, 1.0):
            B.chain([(m * x0, 0.05, 0.066), (m * (x0 + 0.012), 2.2, 0.07), (m * x0, 4.7, 0.066)], [0.0115] * 3, 0.003, 0.01)

    # -- the stone frame: three orders stepping out, rolls between hollows -------------------------------------------------------
    def orders(x, y, z):
        d = A(x, y)
        o = np.minimum(np.maximum(z - 0.115, -d), np.maximum(z - 0.185, 0.085 - d))
        o = np.minimum(o, np.maximum(z - 0.235, 0.17 - d))
        o = np.maximum(o, d - 0.3)
        # the hollows
        o = smax(o, -(length(d - 0.078, z - 0.135) - 0.034), 0.01)
        o = smax(o, -(length(d - 0.163, z - 0.2) - 0.03), 0.01)
        # the splay
        o = np.minimum(o, np.maximum(np.maximum(z - 0.075 + 0.8 * (-d - 0.045), -d - 0.06), d))
        return np.maximum(o, 0.0 - y) * 0.85

    B.add(orders, [-1.85, 0, -0.02], [1.85, 7.45, 0.25])
    for off, z0, r in ((0.02, 0.118, 0.03), (0.112, 0.19, 0.034), (0.205, 0.236, 0.036)):
        roll(B, ins, ri, ys, 0.32, z0, r, off, 0.004)
    roll(B, ins, ri, ys, ys, 0.215, 0.034, 0.315, 0.01)  # the drip mould
    B.add(lambda x, y, z: np.maximum(np.maximum(np.abs(A(x, y, 0.3)) - 0.03, z - 0.2), ys - y), [-1.85, ys, -0.02], [1.85, 7.45, 0.22], 0.008)
    # crockets along the drip, a finial
    for m in (-1, 1):
        c = (ri * ri - ins * ins) / (2 * ins)
        R = ins + c + 0.33
        for i in range(6):
            a = 0.16 + 0.152 * i
            px, py = m * (R * math.cos(a) - c), ys + R * math.sin(a)
            nx, ny = m * math.cos(a), math.sin(a)
            if abs(px) < 0.12:
                continue
            B.chain([(px, py, 0.17), (px + nx * 0.05, py + ny * 0.05, 0.2), (px + nx * 0.075 , py + ny * 0.075 + 0.03, 0.18)], [0.026, 0.032, 0.02], 0.016, 0.012)
            B.ell((px + nx * 0.07, py + ny * 0.07 + 0.03, 0.2), (0.028, 0.024, 0.026), 0.01)
    # the label stops: two worn faces looking down at who comes
    for m in (-1, 1):
        f = Frame((m * 1.655, 4.42, 0.155), 0.115, 0.35, -m * 0.35)
        face(B, f)
        hood(B, f, seed + 3 + m, grim=1.0)

    # -- shafts in the jambs: base, a banded drum, a leaf capital ------------------------------------------------------------------
    for m in (-1, 1):
        cx, cz = m * (ins + 0.112), 0.2
        for yy, rr, r in ((0.2, 0.082, 0.028), (0.255, 0.066, 0.018), (0.3, 0.074, 0.02), (2.3, 0.05, 0.02), (4.18, 0.052, 0.014)):
            B.add(lambda x, y, z, yy=yy, rr=rr, r=r, cx=cx: length(np.maximum(length(x - cx, z - cz) - rr, 0), y - yy) - r, [cx - rr - r, yy - r, 0], [cx + rr + r, yy + r, 0.31], 0.008)
        B.box((cx, 0.1, 0.12), (0.11, 0.1, 0.17), 0.012, 0.004)
        for ring in range(2):
            for i in range(7):
                a = TAU * (i + 0.5 * ring) / 7
                y1 = 4.3 + 0.085 * ring
                s, q = math.sin(a), math.cos(a)
                B.chain([(cx + 0.04 * s, y1 - 0.09, cz + 0.03 * q), (cx + 0.07 * s, y1, cz + 0.055 * q), (cx + 0.1 * s, y1 + 0.02, cz + 0.08 * q)], [0.022, 0.028, 0.018], 0.01, 0.01)
        B.box((cx, 4.475, 0.13), (0.115, 0.032, 0.165), 0.012, 0.006)
        B.box((cx, 4.525, 0.13), (0.1, 0.022, 0.15), 0.008, 0.004)

    # -- the tracery: a mullion, two cusped lights, a rose over them ----------------------------------------------------------------
    lh, lr, ls = 0.615, 0.86, 3.98  # each light: half width, rise, spring
    lx = 0.675
    oy, oR = 5.62, 0.6  # the rose

    def bars(x, y, z):
        sx = np.abs(x) - lx
        d1 = np.abs(arch_dist(sx, y, lh, lr, ls))
        d1 = np.where(y > ls, d1, np.where(np.abs(x) < lx, np.abs(np.abs(x)) , 9))
        d1 = np.where((y <= ls) & (np.abs(x) < 0.3), np.abs(x), d1)
        d2 = np.abs(length(x, y - oy) - oR)
        d = np.minimum(d1, d2)
        # the web: a chamfered bar with a roll on its nose
        web = np.maximum(d + 0.55 * np.maximum(z - 0.06, 0) - 0.062, z - 0.132)
        nose = length(d, z - 0.135) - 0.021
        return np.maximum(smin(web, nose, 0.012), A(x, y, 0.02)) * 0.85

    B.add(bars, [-ins - 0.02, 0.05, -0.02], [ins + 0.02, ys + ri + 0.02, 0.18], 0.012)
    # cusps: a trefoil in the head of each light, six foils in the rose with a boss at each point
    for m in (-1, 1):
        for cx, cy, r in ((-0.27, 4.16, 0.27), (0.27, 4.16, 0.27), (0.0, 4.5, 0.25)):
            B.add(lambda x, y, z, m=m, cx=cx, cy=cy, r=r: np.maximum(np.maximum(np.maximum(np.abs(length(x - m * lx - cx, y - cy) - r) + 0.5 * np.maximum(z - 0.055, 0) - 0.034, z - 0.1), arch_dist(np.abs(x) - lx, y, lh, lr, ls)), np.where(length(x - m * lx, y - 4.25) < 0.225, 1.0, -1.0)) * 0.8, [m * lx + cx - r - 0.05, cy - r * 0.35, -0.02], [m * lx + cx + r + 0.05, cy + r + 0.05, 0.11], 0.01)
    for i in range(6):
        a = TAU * (i + 0.5) / 6
        cx, cy = 0.33 * math.cos(a), oy + 0.33 * math.sin(a)

        def foil(x, y, z, cx=cx, cy=cy, a=a):
            out = (x * math.cos(a) + (y - oy) * math.sin(a)) - 0.255  # only the outer part of each foil's ring
            return np.maximum(np.maximum(np.abs(length(x - cx, y - cy) - 0.2) + 0.5 * np.maximum(z - 0.055, 0) - 0.03, z - 0.1), -out) * 0.8

        B.add(foil, [cx - 0.26, cy - 0.26, -0.02], [cx + 0.26, cy + 0.26, 0.11], 0.01)
        b = TAU * i / 6
        B.ell((0.265 * math.cos(b), oy + 0.265 * math.sin(b), 0.08), (0.042, 0.042, 0.034), 0.02)

    # a capital band and base on the mullion
    for yy, w in ((3.94, 0.1), (0.42, 0.095)):
        B.box((0, yy, 0.075), (w, 0.03, 0.085), 0.012, 0.01)
    # -- the sill: a weathered slope over a moulded table, broken at one end ------------------------------------------------------------
    B.add(lambda x, y, z: np.maximum(np.maximum(np.abs(x) - ins, z - 0.2 + 0.62 * np.maximum(y - 0.02, 0)), np.maximum(-y - 0.02, y - 0.24)) * 0.85, [-ins, -0.03, -0.02], [ins, 0.25, 0.21], 0.01)
    for yy, hh, w, dep, r in ((-0.045, 0.05, 1.8, 0.29, 0.02), (-0.13, 0.035, 1.73, 0.245, 0.03), (-0.2, 0.035, 1.66, 0.19, 0.014)):
        B.box((0, yy, dep / 2 - 0.02), (w, hh, dep / 2 + 0.02), r, 0.006)
    for m in (-1, 1):
        B.box((m * 1.3, -0.26, 0.07), (0.09, 0.045, 0.09), 0.03, 0.02)
    # rubble and dirt gathered on the sill
    rng = np.random.default_rng(seed)
    for i in range(16):
        x, r = rng.uniform(-1.25, 1.25), rng.uniform(0.02, 0.055)
        B.ell((x, 0.09 + r * 0.3, 0.14 + rng.uniform(-0.02, 0.03)), (r * 1.3, r * 0.7, r), 0.012)
    B.cut(lambda x, y, z: z + 0.0, [-1.9, -0.4, -0.05], [1.9, 7.6, 0.0])
    chips = [(-1.78, -0.03, 0.27, 0.11), (0.62, -0.05, 0.3, 0.07), (1.7, 2.9, 0.24, 0.07), (-1.52, 1.35, 0.22, 0.06), (0.03, 2.35, 0.15, 0.055), (-1.42, 5.6, 0.25, 0.08), (1.05, 6.35, 0.25, 0.07), (0.36, 5.17, 0.14, 0.05), (1.62, 0.35, 0.28, 0.06)]
    weather(B, seed, chips, crack=1.3, size=3.2, keep=lambda x, y, z: sstep(0.045, 0.075, z) + sstep(-0.05, 0.0, A(x, y)) * (1 - sstep(0.045, 0.075, z)))
    return B


STATUES = {"saint": saint, "atlas": atlas, "window": window}
