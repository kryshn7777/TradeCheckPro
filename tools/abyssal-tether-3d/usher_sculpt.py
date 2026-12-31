"""THE LANTERN (ABYSSAL TETHER 3D) - THE USHER, sculpted (v2): numpy signed distance fields, one closed volume per moving part.

Used by build_usher_sculpt.py, which cuts the game's triangles from these volumes and bakes the PBR maps straight out of the fields.
The creature: a house usher who has shown people to their places for longer than the house has stood. A double-breasted coat with brass buttons and
cord, its skirts in rags; a wing collar burst open from inside; no head. What came up through the collar is a throat of cartilage rings, tendons and
thorns, nearly four metres of it, and it ends in a round mouth that holds the only light he has.

Frame: glTF's, metres: y up, he faces +z, his left is +x. `arm` and `leg` are the LEFT ones (the right ones are their mirror). `throat` is sculpted
straight, along +y from the collar (y = the distance along it), and bent onto the skeleton's own curve when it is packed; `mouth` likewise, y = 0 at
the end of the throat.
"""

import math

import numpy as np
from scipy.interpolate import PchipInterpolator

from mason_sculpt import Vol, curve
from statue_sculpt import cone, ellipsoid, fbm, length, smax, smin, sstep

CLOTH, FLESH, BONE, BRASS, SKIN, TOOTH, SHIRT, LEATHER, SILK, VEIN = range(10)
TAU = 2 * math.pi

# the skeleton's joints (build_usher.py, bone_table) in this frame
SHOULDER, ELBOW, WRIST = (0.245, 1.5, 0.07), (0.31, 1.18, 0.04), (0.33, 0.86, 0.1)
HIP, KNEE, ANKLE = (0.095, 0.92, 0.0), (0.1, 0.5, 0.03), (0.1, 0.085, -0.005)
COLLAR = (0.0, 1.62, 0.08)
THROAT_L = 3.745  # replaced by the skeleton's own length (build_usher_sculpt.py)


def pchip(xs, ys):
    f = PchipInterpolator(xs, ys)
    return lambda v: f(np.clip(v, xs[0], xs[-1])).astype(np.float32)


# ---------------------------------------------------------------------------------------------------------------------
# the coat
# ---------------------------------------------------------------------------------------------------------------------
_Y = [0.40, 0.55, 0.72, 0.90, 1.03, 1.13, 1.30, 1.43, 1.52, 1.575, 1.61, 1.65]
WIDTH = pchip(_Y, [0.292, 0.262, 0.228, 0.192, 0.17, 0.166, 0.197, 0.224, 0.219, 0.16, 0.105, 0.05])
DEPTH = pchip(_Y, [0.225, 0.202, 0.168, 0.136, 0.116, 0.11, 0.124, 0.134, 0.122, 0.1, 0.08, 0.04])
MID = pchip(_Y, [-0.03, -0.025, -0.015, -0.002, 0.008, 0.016, 0.04, 0.062, 0.078, 0.084, 0.084, 0.08])


def trunk(x, y, z):
    a, b, c = WIDTH(y), DEPTH(y), MID(y)
    n = 2.35
    q = (np.abs(x / a) ** n + np.abs((z - c) / b) ** n) ** (1 / n)
    return (q - 1) * np.minimum(a, b) * 0.92


def folds(x, y, z):
    """How the cloth hangs (metres out of the plain form)."""
    th = np.arctan2(x, z - MID(y))
    w = (fbm(x, y * 0.55, z, 4.0, 31, 3) - 0.5) * 2
    skirt = sstep(1.0, 0.56, y)
    a = np.cos(10 * th + 3.4 * w)
    deep = np.sign(a) * np.abs(a) ** 0.75
    out = 0.0165 * skirt * deep + 0.006 * skirt * np.cos(23 * th + 5 * w + 6 * y)
    pull = sstep(0.86, 1.0, y) * sstep(1.34, 1.16, y)  # creases that run to the buttons
    r = 1 - np.abs(fbm(x * 0.55, y * 2.6 - np.abs(x) * 1.1, z * 0.55, 11.0, 33, 3) - 0.5) * 6
    out = out + 0.0052 * pull * np.clip(r, 0, 1)
    r2 = 1 - np.abs(fbm(x * 1.3 + y * 0.7, y * 0.9, z, 7.5, 34, 3) - 0.5) * 6
    return out + 0.006 * np.clip(r2, 0, 1) * (1 - 0.5 * pull) + 0.004 * w


def poly(x, y, pts):
    """Signed distance to a polygon in the plane of the chest."""
    p = np.asarray(pts, float)
    d, s = None, None
    for i in range(len(p)):
        a, b = p[i], p[i - 1]
        ex, ey = b[0] - a[0], b[1] - a[1]
        wx, wy = x - a[0], y - a[1]
        t = np.clip((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1)
        q = (wx - ex * t) ** 2 + (wy - ey * t) ** 2
        d = q if d is None else np.minimum(d, q)
        c1, c2, c3 = y >= a[1], y < b[1], ex * wy > ey * wx
        flip = (c1 & c2 & c3) | (~c1 & ~c2 & ~c3)
        s = np.where(flip, -1.0, 1.0) * (1.0 if s is None else s)
    return s * np.sqrt(d)


def coat(h):
    B = Vol((-0.35, 0.4, -0.29), (0.35, 1.76, 0.3), h)
    X, Y, Z = B.ax[0][:, None, None], B.ax[1][None, :, None], B.ax[2][None, None, :]
    base = np.empty(B.n, np.float32)
    for a in range(0, B.n[1], 40):
        s = slice(a, min(B.n[1], a + 40))
        y = Y[:, s]
        f = trunk(X, y, Z)
        near = np.abs(f) < 0.07
        i, j, k = np.nonzero(near)
        f = np.broadcast_to(f, (B.n[0], y.shape[1], B.n[2])).copy()
        f[i, j, k] -= folds(X[:, 0, 0][i], y[0, :, 0][j], Z[0, 0, :][k])
        base[:, s] = f
    base = np.maximum(base, np.broadcast_to(Y - 1.6, base.shape))  # nothing of him goes on above the collar but the throat
    # shoulders a tailor built, one a little lower than the other
    B.d = base.copy()
    B.m[:] = CLOTH
    B.mat = CLOTH
    for m, dy in ((1, 0.0), (-1, -0.012)):
        B.ell((m * 0.205, 1.507 + dy, 0.072), (0.074, 0.062, 0.088), 0.06)
    base = B.d.copy()
    # the skirts are a shell: open below, over the front, up the back
    shell = 0.0105
    y0 = 0.9
    inner = smax(base + shell, np.broadcast_to(Y - y0, base.shape), 0.03)
    B.m = np.where(-inner > base - 0.002, CLOTH, B.m).astype(np.uint8)
    B.d = np.maximum(B.d, -inner)
    front = sstep(1.0, 0.44, Y)
    gap = np.where(Z > 0, np.abs(X - 0.012) - (0.006 + 0.125 * front**1.25), 1.0)
    vent = np.where(Z < 0, np.abs(X + 0.01) - (0.004 + 0.02 * sstep(0.78, 0.44, Y)) + 1.0 * np.maximum(Y - 0.78, 0), 1.0)
    B.d = smax(B.d, -np.maximum(gap, Y - 0.985), 0.004)
    B.d = np.maximum(B.d, -vent)
    # the hem: worn to rags
    th = np.arctan2(X, Z)
    hem = 0.475 + 0.06 * (fbm(X, Y * 0.0, Z, 8.0, 41, 2) - 0.5) + 0.05 * sstep(0.5, 0.72, fbm(X, Y * 0.0, Z, 26.0, 42, 2))
    B.d = np.maximum(B.d, np.broadcast_to(hem - Y, B.d.shape))
    rng = np.random.RandomState(7)
    for i in range(17):  # rips
        t0, top, wd = -math.pi + TAU * (i + 0.7 * rng.rand()) / 17, 0.55 + 0.17 * rng.rand() ** 1.6, 0.006 + 0.014 * rng.rand()
        lean = 0.5 * (rng.rand() - 0.5)
        dt = (th - t0 - lean * (Y - 0.5) + math.pi) % TAU - math.pi
        rip = np.abs(dt) * 0.23 - wd * np.clip((top - Y) / (top - 0.45), 0, 1) ** 0.8 + 0.004 * (fbm(X, Y, Z, 40, 50 + i, 2) - 0.5)
        B.d = np.maximum(B.d, -np.maximum(rip, Y - top))

    def layer(pts, t, mat=CLOTH, front=True, edge=0.003, press=False, mirror=True):
        """A piece of cloth lying on the chest (or sunk in it), its outline a polygon seen from the front."""
        lo, hi = np.min(pts, 0) - 0.01, np.max(pts, 0) + 0.01
        for m in (1, -1) if mirror else (1,):
            x0, x1 = (lo[0], hi[0]) if m > 0 else (-hi[0], -lo[0])
            s, g = B.region((x0, lo[1], 0.02 if front else -0.3), (x1, hi[1], 0.3 if front else 0.0))
            p = poly(g[0] * m, g[1], pts)
            if press:
                n = np.broadcast_to(p, B.d[s].shape)
                B.m[s] = np.where((n < 0) & (base[s] > -0.02), mat, B.m[s])
                B.d[s] = np.where(n < 0, np.maximum(B.d[s], base[s] + np.minimum(t, -n * 1.2)), B.d[s])
            else:
                n = smax(base[s] - t, np.broadcast_to(p, B.d[s].shape), edge)
                n = np.maximum(n, -(base[s] + 0.012))
                B.m[s] = np.where(n < B.d[s], mat, B.m[s])
                B.d[s] = np.minimum(B.d[s], n)

    def at(x, y, sign=1):
        """The surface over a point of the chest (or back)."""
        i, j = int(round((x - B.lo[0]) / h)), int(round((y - B.lo[1]) / h))
        k = np.nonzero(B.d[i, j] < 0)[0]
        return float(B.ax[2][k[-1] if sign > 0 else k[0]])

    layer([(0.0, 1.15), (0.074, 1.6), (-0.074, 1.6)], 0.007, SHIRT, press=True, mirror=False)
    layer([(-0.17, 0.985), (0.05, 0.985), (0.058, 1.13), (0.03, 1.2), (-0.17, 1.2)], 0.0055, mirror=False)  # one front laps over the other
    layer([(0.004, 1.125), (0.05, 1.18), (0.1, 1.3), (0.142, 1.425), (0.108, 1.44), (0.13, 1.475), (0.1, 1.6), (0.062, 1.605), (0.034, 1.4)], 0.0115)  # lapels
    layer([(0.088, 0.955), (0.17, 0.985), (0.176, 0.945), (0.094, 0.912)], 0.0075)  # pocket flaps
    layer([(-0.2, 1.035), (0.2, 1.035), (0.2, 1.05), (-0.2, 1.05)], 0.004, front=False, mirror=False)  # the half belt at the back
    # the shirt: a frilled front, a black tie pulled loose
    B.displace(lambda x, y, z: 0.0035 * np.sin(150 * y + 9 * np.abs(x) * 20 + 4 * fbm(x, y, z, 16, 61, 2)), (-0.09, 1.12, 0.05), (0.09, 1.6, 0.3), 0.012, SHIRT)
    B.mat = SILK
    zt = at(0.0, 1.5)
    B.ell((0.004, 1.545, zt + 0.004), (0.026, 0.02, 0.015), 0.006)
    B.ell((0.034, 1.55, zt - 0.001), (0.03, 0.017, 0.011), 0.006)
    B.ell((-0.03, 1.542, zt - 0.001), (0.03, 0.019, 0.011), 0.006)
    for x0, x1, y1, r in ((0.004, 0.018, 1.27, 0.014), (-0.004, -0.02, 1.34, 0.012)):
        p = [(x0, 1.535, zt + 0.004)] + [(x0 + (x1 - x0) * t, 1.535 + (y1 - 1.535) * t, at(x0 + (x1 - x0) * t, 1.535 + (y1 - 1.535) * t) + 0.004) for t in (0.35, 0.7, 1.0)]
        P = curve(p, 14)
        for a, b in zip(P[:-1], P[1:]):
            B.add(lambda x, y, z, a=a, b=b, r=r: smax(cone(x, y, z, a, b, r, r * 1.04), np.abs((z - a[2]) - (b[2] - a[2]) * np.clip((y - a[1]) / (b[1] - a[1]), 0, 1)) - 0.0045, 0.004), np.minimum(a, b) - r, np.maximum(a, b) + r, 0.002)
    # brass: two columns of buttons, cord from the right shoulder, epaulettes
    B.mat = BRASS
    for m in (1, -1):
        for i, y in enumerate((1.005, 1.075, 1.145, 1.215)):
            if m < 0 and i == 1:
                continue  # one is gone (a thread still hangs there)
            x = m * (0.066 + 0.009 * i)
            zb = at(x, y)
            B.ell((x, y, zb + 0.003), (0.0135, 0.0135, 0.0075), 0.0015)
            B.cut(lambda X, Y, Z, x=x, y=y, zb=zb: np.maximum(np.abs(length(X - x, Y - y) - 0.0095) - 0.0012, zb + 0.0078 - Z), (x - 0.013, y - 0.013, zb), (x + 0.013, y + 0.013, zb + 0.02), 0.001)
    x = -0.075
    B.mat = CLOTH
    B.tube([(x, 1.075, at(x, 1.075)), (x - 0.004, 1.066, at(x, 1.075) + 0.007), (x + 0.003, 1.045, at(x, 1.05) + 0.004)], [0.0022, 0.0016, 0.0012], 0.001)
    B.mat = BRASS
    for m, dy in ((1, 0.0), (-1, -0.012)):
        for t in np.linspace(0, 1, 9):
            c = (m * (0.13 + 0.095 * t), 1.586 - 0.036 * t * t + dy, 0.078)
            B.ell(c, (0.015, 0.0075, 0.036 + 0.008 * t), 0.004)
        for a in np.linspace(-1.35, 1.35, 13):
            p = (m * (0.234 + 0.044 * math.cos(a)), 1.546 + dy, 0.078 + 0.06 * math.sin(a))
            d = 0.012 * math.cos(a)
            B.tube([p, (p[0] + m * (0.008 + d * 0.4), p[1] - 0.022, p[2] * 1.0), (p[0] + m * (0.006 + d * 0.4), p[1] - 0.05 - 0.008 * math.sin(a * 7), p[2])], [0.0052, 0.0046, 0.0034], 0.002)
    for sag, r, x1, y1 in ((0.1, 0.0052, -0.083, 1.215), (0.165, 0.0052, -0.075, 1.15)):
        P = []
        for t in np.linspace(0, 1, 15):
            x, y = -0.2 + (x1 + 0.2) * t, 1.52 + (y1 - 1.52) * t - sag * 4 * t * (1 - t) * 0.62
            P.append((x, y, at(x, y) + 0.005))
        P = curve(P, 90)
        for q in (0, 1):  # two strands laid round each other
            w = [(p[0] + r * 0.62 * math.cos(i * 0.62 + math.pi * q), p[1] + r * 0.62 * math.sin(i * 0.62 + math.pi * q), p[2] + r * 0.5 * math.sin(i * 0.62 + math.pi * q)) for i, p in enumerate(P)]
            B.chain(w, [r * 0.68] * len(w), 0.0005)
    # the coat's collar stands up round the throat, torn; inside it the wing collar, burst
    cx, cz = 0.0, 0.08
    for mat, r0, r1, y1, t, seed, open_ in ((CLOTH, 0.094, 0.122, 1.705, 0.0052, 71, 0.62), (SHIRT, 0.083, 0.098, 1.685, 0.0036, 72, 0.25)):
        def ring(x, y, z, r0=r0, r1=r1, y1=y1, t=t, seed=seed, open_=open_):
            a = np.arctan2(x - cx, z - cz)
            u = np.clip((y - 1.575) / (y1 - 1.575), 0, 1)
            r = r0 + (r1 - r0) * u**1.6 + 0.006 * np.cos(3 * a + 1) * u
            top = y1 - 0.02 * sstep(0.45, 0.7, fbm(np.sin(a), np.cos(a), a * 0, 5.0, seed, 2)) - 0.045 * sstep(0.56, 0.6, fbm(np.sin(a), np.cos(a), a * 0, 3.1, seed + 5, 2)) - 0.03 * sstep(0.9, 0.3, np.abs(a) / 1.0) * (open_ < 0.5)
            d = np.abs(length(x - cx, (z - cz) * 1.1) - r) - t
            return np.maximum(np.maximum(d, np.maximum(y - top, 1.555 - y)), (open_ - 0.35 * u * (open_ > 0.5) + 0.25 * u - np.abs(a)) * 0.09)

        B.mat = mat
        B.add(ring, (-0.15, 1.55, -0.07), (0.15, 1.72, 0.23), 0.003)
    # his left side has rotted through: the cloth hangs open over the ribs
    hole = lambda x, y, z: length((x - 0.14) * 0.9 + (y - 1.27) * 0.16, (y - 1.265) * 0.8) - 0.062 - 0.03 * (fbm(x, y, z, 17, 91, 3) - 0.5) * 2
    s, g = B.region((0.04, 1.14, 0.02), (0.29, 1.4, 0.2))
    q = hole(*np.broadcast_arrays(*g))
    skin = base[s]
    cut = np.maximum(q, -(skin + 0.02))  # two centimetres deep: the cloth's own thickness and what shrank away behind it
    B.d[s] = smax(B.d[s], -cut, 0.003)
    B.m[s] = np.where((q < 0.004) & (skin < -0.013), FLESH, B.m[s])
    B.mat = BONE
    for i in range(5):
        y = 1.2 + 0.034 * i
        P = []
        for t in np.linspace(0, 1, 9):
            x = 0.05 + 0.15 * t
            yy = y + 0.02 * math.sin(t * 2.4) - 0.012 * i * t * 0.3
            c = float(WIDTH(np.float32(yy)))
            n = max(0.0, 1 - min(1.0, abs(x) / c) ** 2.35) ** (1 / 2.35)
            P.append((min(x, c * 0.985) - 0.013, yy, float(MID(np.float32(yy))) + float(DEPTH(np.float32(yy))) * n - 0.013))
        B.tube(P, [0.0072, 0.0082, 0.0078], 0.004, n=16)
    B.mat = CLOTH
    for a, l in ((0.5, 0.05), (1.5, 0.036), (2.3, 0.06), (2.9, 0.034), (5.2, 0.045)):  # shreds left across it
        x, y = min(0.165, 0.14 + 0.07 * math.cos(a)), 1.265 + 0.075 * math.sin(a)
        z = at(x, y)
        B.tube([(x, y, z), (x - 0.4 * l * math.cos(a), y - l * 0.5, z + 0.007), (x - 0.5 * l * math.cos(a), y - l * 1.2, z + 0.004)], [0.0062, 0.0046, 0.0012], 0.003, n=10)
    # what tore it open
    B.mat = FLESH
    B.ell((0, 1.6, 0.08), (0.086, 0.06, 0.08), 0.01)
    rng = np.random.RandomState(3)
    for i in range(16):
        a = TAU * (i + 0.6 * rng.rand()) / 16
        r = 0.062 + 0.012 * rng.rand()
        c = lambda q, yy: (q * math.sin(a), yy, 0.08 + q * math.cos(a) * 0.94)
        B.tube([c(0.098, 1.565 + 0.02 * rng.rand()), c(0.086, 1.62), c(r, 1.69), c(0.07, 1.74)], [0.008, 0.0095, 0.007, 0.004], 0.008)
    # a toll bell on his hip, on three links and a rag of cord
    B.mat = BRASS
    bx, by = 0.193, 0.8
    bz = 0.085
    for i in range(4):
        y = 0.93 - 0.022 * i
        c = np.array([bx - 0.004, y, bz + 0.012])
        e = np.array([0.007, 0, 0.0]) if i % 2 else np.array([0, 0, 0.007])
        q = [c + e * math.cos(a) + np.array([0, 0.0145 * math.sin(a), 0]) for a in np.linspace(0, TAU, 11)]
        B.chain([tuple(p) for p in q], [0.0026] * 11)
    prof = pchip([-0.062, -0.054, -0.04, -0.012, 0.02, 0.034, 0.042], [0.0445, 0.0405, 0.0325, 0.0255, 0.0225, 0.016, 0.002])
    B.add(lambda x, y, z: (length(x - bx, z - bz - 0.012) - prof(y - by)) * 0.8, (bx - 0.05, by - 0.062, bz - 0.04), (bx + 0.05, by + 0.045, bz + 0.065), 0.002)
    B.cut(lambda x, y, z: (length(x - bx, z - bz - 0.012) - prof(y - by - 0.004) + 0.005) * 0.8, (bx - 0.05, by - 0.066, bz - 0.04), (bx + 0.05, by + 0.02, bz + 0.065), 0.002)
    B.ell((bx, by - 0.055, bz + 0.012), (0.011, 0.012, 0.011), 0.0)
    B.cone((bx, by + 0.01, bz + 0.012), (bx, by - 0.055, bz + 0.012), 0.003, 0.003)
    # creases of a cloth that has been wet and dry a hundred times
    B.displace(lambda x, y, z: 0.0045 * sstep(0, 1, 1 - np.abs(fbm(x * 1.2, y * 0.75, z * 1.2, 11, 83, 2) - 0.5) * 4) - 0.0016, None, None, 0.02, CLOTH)
    # wear: moth holes and threadbare patches
    B.displace(lambda x, y, z: 0.0016 * (fbm(x, y, z, 46, 81, 3) - 0.5) * 2, None, None, 0.012, (CLOTH, SHIRT))
    return B


# ---------------------------------------------------------------------------------------------------------------------
# the left arm and hand
# ---------------------------------------------------------------------------------------------------------------------
KNUCKLES = ((0.335, 0.72, 0.146), (0.338, 0.712, 0.121), (0.336, 0.717, 0.097), (0.331, 0.73, 0.076))
THUMB = ((0.33, 0.795, 0.134), (0.318, 0.752, 0.168), (0.301, 0.7, 0.188), (0.284, 0.656, 0.19))


def finger_chains():
    """The joints of the left hand, root to tip: four fingers [knuckle, joint, joint, joint, tip], then the thumb [root, knuckle, joint, tip]."""
    out = []
    for i, (k, l) in enumerate(zip(KNUCKLES, (0.066, 0.075, 0.07, 0.054))):
        splay, ang, p = (k[2] - 0.11) * 2.6, 0.12 + 0.05 * i, np.array(k)
        pts = [p]
        for j, q in enumerate((1.0, 0.72, 0.55)):
            d = np.array([-math.sin(ang), -math.cos(ang), splay * (1 - 0.25 * j)])
            p = p + d / np.linalg.norm(d) * l * q
            pts.append(p)
            ang += 0.2 + 0.07 * j + 0.05 * i
        d = np.array([-math.sin(ang - 0.1), -math.cos(ang - 0.1), splay * 0.3])
        out.append(pts + [p + d * 0.036])
    return out + [[np.array(p) for p in THUMB]]


def arm(h):
    B = Vol((0.16, 0.42, -0.06), (0.44, 1.6, 0.26), h)
    s, e, w = (np.array(v) for v in (SHOULDER, ELBOW, WRIST))
    B.mat = CLOTH
    B.ell(tuple(s + [-0.004, 0.004, 0]), (0.07, 0.068, 0.08), 0.0)
    B.tube([s, (s + e) / 2 + [0.014, 0, -0.004], e, (e + w) / 2 + [0.004, 0, 0.0], w + [0, 0.05, -0.006]], [0.07, 0.062, 0.056, 0.05, 0.047], 0.03, n=26)

    def crumple(x, y, z):
        el = np.exp(-(((y - 1.18) / 0.075) ** 2))
        wr = sstep(1.03, 0.93, y)
        up = sstep(1.32, 1.5, y)
        q = fbm(x * 0.8, y * 2.0 + z * 0.8 * el, z * 0.8, 10, 101, 2)
        r = sstep(0, 1, 1 - np.abs(q - 0.5) * 4.2)
        long_ = np.clip(1 - np.abs(fbm(x * 1.6, y * 0.35, z * 1.6, 11, 102, 3) - 0.5) * 6, 0, 1)
        t = np.clip(1 - np.abs(fbm(x * 0.9 + y * 0.5, y * 1.2, z * 0.9 - y * 0.4, 8, 103, 3) - 0.5) * 5, 0, 1)
        return -(0.018 * el * r + 0.015 * wr * r + 0.011 * up * long_ + 0.004 * r + 0.006 * long_ + 0.0105 * t) + 0.007

    B.displace(crumple, None, None, 0.03, CLOTH)
    # the cuff turned back, its braid and buttons; a shirt cuff in shreds
    top, low = w + [0.0, 0.105, -0.01], w + [0.0, 0.012, 0.0]
    ax = (low - top) / np.linalg.norm(low - top)

    def cyl(p0, p1, r0, r1, t):
        p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
        d = p1 - p0
        L = np.linalg.norm(d)
        d = d / L

        def fn(x, y, z):
            u = (x - p0[0]) * d[0] + (y - p0[1]) * d[1] + (z - p0[2]) * d[2]
            r = length(x - p0[0] - d[0] * u, y - p0[1] - d[1] * u, z - p0[2] - d[2] * u)
            q = r - (r0 + (r1 - r0) * np.clip(u / L, 0, 1))
            q = np.abs(q) - t if t else q
            return np.maximum(q, np.maximum(-u, u - L))

        return fn

    lo, hi = np.minimum(top, low) - 0.075, np.maximum(top, low) + 0.075
    B.add(cyl(top, low, 0.0585, 0.0625, 0.0052), lo, hi, 0.004)
    B.add(cyl(top + ax * 0.004, low - ax * 0.01, 0.05, 0.05, 0), lo, hi, 0.0)
    B.mat = BRASS
    for u in (0.014, 0.022):
        c = top + ax * u
        B.add(cyl(c, c + ax * 0.0035, 0.0648, 0.0648, 0.002), lo, hi, 0.001)
    for i in range(3):
        c = top + ax * (0.036 + 0.021 * i) + np.array([0.0565, 0, -0.024])
        B.ell(tuple(c), (0.0065, 0.0082, 0.0082), 0.001)
    B.mat = SHIRT

    def rag(x, y, z):
        a = np.arctan2(x - w[0], z - w[2])
        bottom = 0.838 + 0.02 * sstep(0.45, 0.65, fbm(np.sin(a), np.cos(a), a * 0, 6.0, 111, 2))
        r = 0.044 + 0.0045 * np.cos(9 * a + 3 * np.sin(2 * a))
        return np.maximum(np.abs(length(x - w[0], z - w[2]) - r) - 0.0026, np.maximum(bottom - y, y - 0.9))

    B.add(rag, (w[0] - 0.06, 0.83, w[2] - 0.06), (w[0] + 0.06, 0.9, w[2] + 0.06), 0.0)
    # the hand: long, starved, the back of it out, the thumb forward; the fingers a joint too long
    B.mat = SKIN
    B.tube([w + [0, 0.04, 0], w + [0.001, -0.015, 0.004]], [0.027, 0.0235], 0.0)
    palm = np.array([0.332, 0.772, 0.11])
    B.ell(tuple(palm + [-0.002, 0.012, 0]), (0.0165, 0.056, 0.036), 0.02)
    for k, pts in zip(KNUCKLES, finger_chains()):
        k = np.array(k)
        B.tube([w + [0.006, -0.012, (k[2] - 0.11) * 0.35 + 0.006], (w + k) / 2 + [0.012, 0, 0.004], k + [0.004, 0.006, 0]], [0.0055, 0.0052, 0.0075], 0.01)  # the bones of the back
        B.ell(tuple(k + [0.003, 0, 0]), (0.0112, 0.0118, 0.0106), 0.008)
        for p, n, r in zip(pts[:3], pts[1:4], (0.0084, 0.0074, 0.0066)):
            B.tube([p, (p + n) / 2, n], [r * 1.12, r * 0.78, r * 1.02], 0.004)
            B.ell(tuple(n), (r * 1.22,) * 3, 0.004)
        p, d = pts[3], (pts[4] - pts[3]) / 0.036
        B.tube([p, p + d * 0.013], [0.0068, 0.0052], 0.003)
        B.mat = TOOTH  # the nail
        B.tube([p + d * 0.006 + [0.0035, 0, 0], p + d * 0.022 + [0.002, 0, 0], p + d * 0.036], [0.0046, 0.0036, 0.0008], 0.001)
        B.mat = SKIN
    t0 = np.array([0.33, 0.795, 0.134])
    B.tube([w + [0, -0.03, 0.014], t0, (0.318, 0.752, 0.168)], [0.012, 0.0125, 0.0094], 0.012)
    B.ell((0.318, 0.752, 0.168), (0.0108,) * 3, 0.004)
    B.tube([(0.318, 0.752, 0.168), (0.31, 0.725, 0.181), (0.301, 0.7, 0.188)], [0.0092, 0.0068, 0.0084], 0.004)
    B.tube([(0.301, 0.7, 0.188), (0.294, 0.678, 0.189)], [0.0082, 0.0058], 0.004)
    B.mat = TOOTH
    B.tube([(0.297, 0.69, 0.191), (0.291, 0.672, 0.193), (0.284, 0.656, 0.19)], [0.0052, 0.004, 0.0008], 0.001)
    # tendons, slack skin
    B.displace(lambda x, y, z: 0.0024 * (fbm(x * 1.2, y * 0.5, z * 1.2, 60, 121, 3) - 0.5) + 0.0012 * np.clip(1 - np.abs(fbm(x, y * 2.2, z, 70, 122, 2) - 0.5) * 7, 0, 1), None, None, 0.01, SKIN)
    return B


# ---------------------------------------------------------------------------------------------------------------------
# the left leg and shoe
# ---------------------------------------------------------------------------------------------------------------------
def leg(h):
    B = Vol((-0.02, -0.004, -0.14), (0.22, 1.02, 0.31), h)
    hp, k, a = (np.array(v) for v in (HIP, KNEE, ANKLE))
    B.mat = CLOTH
    B.tube([hp + [0, 0.05, 0], (hp + k) / 2 + [0.004, 0, 0.012], k, (k + a) / 2 + [0, 0, -0.012], a + [0, 0.0, 0.002]], [0.098, 0.09, 0.074, 0.07, 0.066], 0.0, n=26)
    B.cut(lambda x, y, z: y - 0.052 - 0.012 * np.cos(np.arctan2(x - 0.1, z)) - 0.006 * fbm(x, y * 0, z, 20, 201, 2), (-0.02, -0.01, -0.14), (0.22, 0.1, 0.31), 0.004)

    def crumple(x, y, z):
        kn = np.exp(-(((y - 0.5) / 0.07) ** 2)) * sstep(0.03, -0.05, z)
        br = sstep(0.24, 0.1, y)
        q = sstep(0, 1, 1 - np.abs(fbm(x * 0.7, y * 2.1, z * 0.7, 9, 202, 2) - 0.5) * 4)
        v = np.clip(1 - np.abs(fbm(x * 1.5, y * 0.3, z * 1.5, 9, 203, 3) - 0.5) * 6, 0, 1)
        crease = np.exp(-(((x - 0.1) / 0.008) ** 2)) * sstep(0.02, 0.05, z) * (1 - br)
        t = np.clip(1 - np.abs(fbm(x * 0.8 + y * 0.35, y * 0.9, z * 0.8, 6.5, 205, 3) - 0.5) * 5, 0, 1)
        return -(0.02 * br * q + 0.018 * kn * q + 0.0085 * v + 0.003 * q + 0.0055 * crease + 0.0105 * t) + 0.007

    B.displace(crumple, None, None, 0.03, CLOTH)
    # the shoe: narrow, too long, cracked across the ball
    B.mat = LEATHER

    def width(z):
        return np.interp(z, [-0.075, -0.05, -0.01, 0.05, 0.12, 0.19, 0.25, 0.278], [0.012, 0.031, 0.036, 0.034, 0.043, 0.036, 0.021, 0.004]).astype(np.float32)

    height = pchip([-0.08, -0.05, 0.0, 0.05, 0.1, 0.16, 0.22, 0.28], [0.07, 0.092, 0.098, 0.088, 0.066, 0.05, 0.04, 0.026])
    lift = pchip([-0.08, 0.02, 0.13, 0.2, 0.28], [0.03, 0.03, 0.012, 0.013, 0.024])

    def last(x, y, z):
        w, t, b = width(z), height(z), lift(z)
        u = np.clip((y - b) / (t - b), 0, 1)
        q = np.sqrt((np.abs(x - 0.1 + 0.006 * sstep(0.05, 0.25, z)) / np.maximum(w * (1 - 0.42 * u**2), 0.003)) ** 2 + (np.maximum(y - (b + 0.4 * (t - b)), 0) / (0.6 * (t - b))) ** 2)
        return smax((q - 1) * 0.026, b - y, 0.004)

    B.add(last, (0.05, 0.0, -0.085), (0.15, 0.11, 0.285), 0.0)
    B.displace(lambda x, y, z: 0.0032 * np.exp(-(((z - 0.105 - 0.5 * (0.05 - y)) / 0.022) ** 2)) * np.sin(z * 520 + 6 * fbm(x, y, z, 30, 204, 2)) * sstep(0.02, 0.035, y), (0.04, 0, 0), (0.16, 0.1, 0.2), 0.012, LEATHER)
    B.add(lambda x, y, z: np.maximum((np.abs(x - 0.1 + 0.006 * sstep(0.05, 0.25, z)) / (width(z) + 0.0045) - 1) * 0.03, np.abs(y - lift(z) + 0.004) - 0.0055), (0.05, 0, -0.085), (0.15, 0.04, 0.288), 0.0)  # the welt and the sole
    B.add(lambda x, y, z: np.maximum(np.maximum((np.abs(x - 0.1) / (width(z) + 0.004) - 1) * 0.03, z - 0.012), np.maximum(y - 0.03, 0.001 - y)), (0.05, 0, -0.085), (0.15, 0.032, 0.02), 0.0)  # the heel
    B.mat = SILK
    for i in range(4):
        z = 0.052 + 0.014 * i
        y = float(height(np.array(z))) + 0.0005
        B.tube([(0.1 - 0.02, y - 0.012, z - 0.004), (0.1, y + 0.002, z + 0.002 * (-1) ** i), (0.1 + 0.02, y - 0.012, z + 0.004)], [0.002, 0.0024, 0.002], 0.001)
    return B


# ---------------------------------------------------------------------------------------------------------------------
# the throat, straight along +y
# ---------------------------------------------------------------------------------------------------------------------
_U = [0, 0.05, 0.12, 0.45, 0.8, 1.0]
_R = pchip(_U, [0.078, 0.084, 0.086, 0.066, 0.059, 0.066])


def throat_radius(s):
    return _R(np.asarray(s) / THROAT_L)


def ring_wave(x, y, z):
    """The cartilage: 0..1, a hoop every five to seven centimetres, never quite level, open at the back like a windpipe's."""
    a = np.arctan2(x, z)
    w = y + 0.014 * np.cos(a + y * 3.1) + 0.008 * np.cos(2 * a - y * 5.3) + 0.03 * (fbm(x * 1.6, y * 0.6, z * 1.6, 6, 301, 2) - 0.5)
    ph = w / 0.066 + 0.9 * np.sin(y * 2.3) + 0.5 * np.sin(y * 5.9 + 1)
    c = 0.5 + 0.5 * np.cos(TAU * ph)
    k = np.floor(ph + 0.5)  # which hoop: each is as broad, as whole and as high as it likes
    r1, r2, r3 = (np.mod(np.sin(k * q) * 43758.5453, 1.0) for q in (12.9898, 78.233, 37.719))
    hoop = sstep(0.42 - 0.3 * r1, 0.8 - 0.22 * r1, c) * (0.6 + 0.55 * r2)
    gap = np.abs(np.mod(a - TAU * r3 + math.pi, TAU) - math.pi)  # some have snapped
    hoop = hoop * np.where(r1 > 0.55, sstep(0.1, 0.3, gap), 1.0)
    return hoop * sstep(2.75, 2.2, np.abs(a)) * sstep(0.72, 0.6, fbm(x, y * 0.7, z, 7.5, 307, 2))


def skin_patch(x, y, z):
    """0..1: where a skin still covers it (more of it near the collar and at the mouth)."""
    n = fbm(x * 1.3, y * 0.55, z * 1.3, 5.5, 302, 3)
    u = np.asarray(y) / THROAT_L
    return sstep(0.465, 0.5, n + 0.1 * sstep(0.14, 0.0, u) + 0.05 * sstep(0.85, 1.0, u) - 0.03 * sstep(0.2, 0.5, u))


def throat(h):
    L = THROAT_L
    B = Vol((-0.2, -0.06, -0.2), (0.2, L + 0.015, 0.2), h)

    def tube_fn(x, y, z):
        r = throat_radius(y)
        a = np.arctan2(x, z)
        r = r * (1 + 0.075 * np.cos(2 * a + 1.7 * y) + 0.05 * np.cos(3 * a - 2.9 * y) + 0.06 * np.sin(y * 4.1 + 0.7) + 0.045 * np.sin(y * 9.7))  # never quite round, never twice as thick
        d = length(x, z) - r
        near = np.abs(d) < 0.045
        i = np.nonzero(near)
        g = [np.broadcast_to(v, d.shape)[i] for v in (x, y, z)]
        p = skin_patch(*g)
        d = d.copy()
        d[i] -= 0.0165 * ring_wave(*g) * (1 - 0.45 * p) + 0.0046 * p + 0.005 * (fbm(*g, 9, 303, 2) - 0.5)
        return d

    X, Z = B.ax[0][:, None, None], B.ax[2][None, None, :]
    for a in range(0, B.n[1], 40):
        s = slice(a, min(B.n[1], a + 40))
        Y = B.ax[1][None, s, None]
        B.d[:, s] = tube_fn(X, Y, Z)
        x, y, z = np.broadcast_arrays(X, Y, Z)
        near = np.abs(B.d[:, s]) < 0.02
        m = np.full(near.shape, FLESH, np.uint8)
        g = (x[near], y[near], z[near])
        p, w = skin_patch(*g), ring_wave(*g)
        m[near] = np.where(p > 0.5, SKIN, np.where(w > 0.45, BONE, FLESH))
        B.m[:, s] = m
    B.d = np.maximum(B.d, np.broadcast_to(np.maximum(-0.055 - B.ax[1], B.ax[1] - L - 0.01)[None, :, None], B.d.shape))
    rng = np.random.RandomState(1313)

    def wind(s0, s1, a0, turns, r, lift, mat, n, seed, taper=0.35, k=0.006):
        """A cord that winds up the throat, sinking between the rings and riding over them."""
        t = np.linspace(0, 1, n)
        s = s0 + (s1 - s0) * t
        a = a0 + TAU * turns * t + 0.5 * np.sin(5 * t * (s1 - s0) + seed)
        R = throat_radius(s) + lift
        R = R + 0.006 * ring_wave(np.sin(a) * R, s, np.cos(a) * R)
        P = np.stack([np.sin(a) * R, s, np.cos(a) * R], 1)
        q = r * np.minimum(1, np.minimum(t, 1 - t) * 8 * (1 - taper) + taper)
        B.mat = mat
        B.chain([tuple(v) for v in P], [float(v) for v in q], k)
        return P

    # the muscles that move it: long straps, slowly turning
    for i in range(6):
        wind(-0.05, L, TAU * i / 6 + 0.3, 1.1 * (1 if i % 2 else -0.7), 0.0105 + 0.0045 * (i % 3), 0.001, FLESH, 170, i, 0.7, 0.014)
    # the vessels
    for i in range(16):
        s0 = rng.uniform(0.0, L * 0.72)
        ln = rng.uniform(0.7, 1.7)
        wind(s0, min(L - 0.03, s0 + ln), rng.uniform(0, TAU), rng.uniform(0.7, 2.2) * (1 if rng.rand() < 0.5 else -1), rng.uniform(0.0034, 0.0062), 0.0035, VEIN, int(60 * ln), 10 + i)
    # thorns: they grow out of the hoops, longest behind the collar, all of them leaning on toward the mouth
    for i in range(54):
        u = (i / 53) ** 1.25
        s = 0.1 + u * (L - 0.25) + rng.uniform(-0.02, 0.02)

        a = math.pi + rng.normal(0, 0.75) if i % 3 else rng.uniform(0, TAU)
        l = (0.115 - 0.07 * u) * rng.uniform(0.6, 1.1)
        o = np.array([math.sin(a), 0, math.cos(a)])
        R = float(throat_radius(s))
        p = o * (R - 0.004) + [0, s, 0]
        B.mat = FLESH
        B.ell(tuple(o * (R + 0.004) + [0, s, 0]), (0.017, 0.016, 0.017), 0.014)
        B.mat = BONE
        r = 0.0062 + 0.05 * l
        P = curve([p, p + o * l * 0.4 + [0, l * 0.1, 0], p + o * l * 0.78 + [0, l * 0.38, 0], p + o * l * 0.98 + [0, l * 0.75, 0]], 10)
        B.chain([tuple(v) for v in P], [float(v) for v in np.interp(np.linspace(0, 1, 11), [0, 0.35, 1], [r, r * 0.66, r * 0.07])], 0.004)
    # what hangs off it: the skin's torn edges, dried strings
    B.mat = SKIN
    for i in range(22):
        s, a = rng.uniform(0.15, L - 0.2), rng.uniform(0, TAU)
        o = np.array([math.sin(a), 0, math.cos(a)])
        R = float(throat_radius(s))
        l = rng.uniform(0.03, 0.1)
        p = o * (R + 0.004) + [0, s, 0]
        B.tube([p, p + o * l * 0.35 + [0, -l * 0.35, 0], p + o * l * 0.4 + [0, -l, 0]], [0.0052, 0.0034, 0.001], 0.003)
    B.displace(lambda x, y, z: 0.0022 * (fbm(x * 1.4, y * 0.5, z * 1.4, 40, 305, 3) - 0.5) * 2, None, None, 0.012, FLESH)
    B.displace(lambda x, y, z: 0.0016 * np.clip(1 - np.abs(fbm(x, y * 1.8, z, 42, 306, 3) - 0.5) * 7, 0, 1), None, None, 0.012, SKIN)
    return B


# ---------------------------------------------------------------------------------------------------------------------
# the mouth, y = 0 at the end of the throat; the membrane that glows hangs in it at y = 0.055 (build_usher_sculpt.py)
# ---------------------------------------------------------------------------------------------------------------------
BELL_AT = (0.189, 0.945, 0.097)  # what the toll bell swings from
BELL = pchip([-0.04, -0.01, 0.02, 0.05, 0.08, 0.108], [0.071, 0.073, 0.078, 0.092, 0.112, 0.131])


def mouth(h):
    B = Vol((-0.235, -0.045, -0.235), (0.235, 0.215, 0.235), h)
    lobes = lambda a: 0.0045 * np.cos(24 * a + 1.5 * np.sin(3 * a)) + 0.004 * np.cos(5 * a + 0.7)
    B.mat = FLESH
    B.add(lambda x, y, z: np.maximum((length(x, z) - BELL(y) - 0.45 * lobes(np.arctan2(x, z)) * sstep(0, 0.08, y)) * 0.85, np.maximum(-0.036 - y, y - 0.108)), (-0.15, -0.036, -0.15), (0.15, 0.11, 0.15))
    # the lips: a thick puckered ring, a second softer one inside it
    B.mat = SKIN
    B.add(lambda x, y, z: length(length(x, z) - 0.132 - 0.35 * lobes(np.arctan2(x, z)), y - 0.108 - 0.004 * np.cos(3 * np.arctan2(x, z) + 1)) - 0.021 - lobes(np.arctan2(x, z)) * 0.8, (-0.17, 0.075, -0.17), (0.17, 0.142, 0.17), 0.012)
    B.cutm(lambda x, y, z: np.maximum(length(x, z) - np.interp(y, [0.02, 0.035, 0.06, 0.09, 0.125], [0.03, 0.066, 0.08, 0.1, 0.114]).astype(np.float32), 0.02 - y), (-0.13, 0.02, -0.13), (0.13, 0.16, 0.13), 0.006, FLESH)
    # ribs of gristle carry the bell; where they reach the lip they come through it as hooks
    rng = np.random.RandomState(5)
    for i in range(13):
        a = TAU * (i + 0.35 * rng.rand()) / 13
        o = np.array([math.sin(a), 0, math.cos(a)])
        B.mat = BONE
        P = curve([o * 0.073 + [0, -0.032, 0], o * 0.082 + [0, 0.02, 0], o * 0.115 + [0, 0.076, 0], o * 0.152 + [0, 0.1, 0]], 9)
        B.chain([tuple(p) for p in P], [float(r) for r in np.interp(np.linspace(0, 1, 10), [0, 0.6, 1], [0.005, 0.0075, 0.0085])], 0.007)
        l = rng.uniform(0.034, 0.07)
        P = curve([o * 0.148 + [0, 0.1, 0], o * (0.152 + l * 0.55) + [0, 0.112 + l * 0.18, 0], o * (0.152 + l * 0.72) + [0, 0.112 + l * 0.62, 0], o * (0.15 + l * 0.6) + [0, 0.112 + l * 1.05, 0]], 9)
        B.chain([tuple(p) for p in P], [float(r) for r in np.interp(np.linspace(0, 1, 10), [0, 0.4, 1], [0.0088, 0.0055, 0.0007])], 0.004)
    # teeth: two rows, leaning in over the light
    for n, r, y, l, w, lean in ((19, 0.121, 0.112, 0.05, 0.0066, 0.42), (15, 0.111, 0.09, 0.036, 0.0054, 0.12)):
        for i in range(n):
            a = TAU * (i + 0.45 * (rng.rand() - 0.5) + (0.5 if n == 15 else 0)) / n
            if rng.rand() < 0.07:
                continue
            o = np.array([math.sin(a), 0, math.cos(a)])
            q = l * rng.uniform(0.62, 1.12)
            p = o * r + [0, y, 0]
            B.mat = FLESH
            B.ell(tuple(p + o * 0.001), (0.0098, 0.0082, 0.0098), 0.006)
            B.mat = TOOTH
            P = curve([p + o * 0.004, p - o * q * 0.45 + [0, q * lean * 0.75, 0], p - o * q * 0.94 + [0, q * lean * 0.55, 0]], 7)
            B.chain([tuple(v) for v in P], [float(v) for v in np.interp(np.linspace(0, 1, 8), [0, 0.45, 1], [w, w * 0.7, w * 0.09])], 0.002)
    # feelers
    B.mat = SKIN
    for a, l in ((0.4, 0.06), (1.9, 0.045), (3.3, 0.066), (4.4, 0.04), (5.5, 0.056)):
        o = np.array([math.sin(a), 0, math.cos(a)])
        t = np.array([math.cos(a), 0, -math.sin(a)])
        B.tube([o * 0.14 + [0, 0.118, 0], o * 0.158 + t * 0.01 + [0, 0.13 + l * 0.3, 0], o * 0.15 + t * 0.026 + [0, 0.13 + l * 0.8, 0], o * 0.166 + t * 0.036 + [0, 0.125 + l * 1.15, 0]], [0.007, 0.0052, 0.0036, 0.0012], 0.005, n=14)
    B.displace(lambda x, y, z: 0.0024 * np.clip(1 - np.abs(fbm(x, y, z, 48, 401, 3) - 0.5) * 7, 0, 1) + 0.002 * (fbm(x, y, z, 30, 402, 2) - 0.5), None, None, 0.012, (SKIN, FLESH))
    return B


PARTS = {"coat": (coat, 0.0036), "arm": (arm, 0.0021), "leg": (leg, 0.0028), "throat": (throat, 0.0036), "mouth": (mouth, 0.0019)}
