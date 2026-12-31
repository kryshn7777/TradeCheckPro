"""THE LANTERN (ABYSSAL TETHER 3D) - THE MASON, sculpted (v3): numpy signed distance fields, one closed volume per moving part.

Used by build_mason_sculpt.py, which cuts the game's triangles from these volumes and bakes the PBR maps straight out of the fields.
The creature: a skull with its own dried skin stretched over it, split down the middle and held together by strings of flesh, under a hood of hide
with wet hair hanging out of it; the halves are doors, a throat full of hooked fangs behind them, a broken jaw hung on sinew under them, one eye
without a lid and one blind, two tusks grown out through the cheeks, five flayed arms. The column is one ribcage after another, the spine out through
the skin, the faces and hands of those it took pressing out from inside, and it walks on what its feet grew into: long spikes of nail. White and red,
and nothing made by hand anywhere on it.

Axes of a volume (sculpt space): x to the creature's LEFT, y up (dorsal), z forward, out of its face; metres at kit scale, the origin on the part's own
module origin. glTF space (what the rig uses: +x right, face to -z) is this turned half round about y: (x, y, z) -> (-x, y, -z), see `gltf()`.
"""

import math

import numpy as np

from statue_sculpt import Block, F, Frame, box, cells, cone, ellipsoid, fbm, length, smax, smin, sstep, vnoise

STONE, FLESH, BONE, IRON, SKIN, TOOTH, WAX, HAIR = range(8)
TAU = 2 * math.pi


def gltf(p):
    """sculpt space <-> glTF space (its own inverse)."""
    return np.asarray(p, float) * [-1.0, 1.0, -1.0]


class Vol(Block):
    """A Block that remembers what every form is made of (the material of the nearest one)."""

    def __init__(self, lo, hi, h):
        super().__init__(lo, hi, h)
        self.d[:] = 0.4
        self.m = np.zeros(self.n, np.uint8)
        self.mat = STONE

    def add(self, fn, lo, hi, k=0.0, only=None):
        s, g = self.region([v - k - 0.01 for v in lo], [v + k + 0.01 for v in hi])
        if s is None:
            return
        n = np.broadcast_to(fn(*g), self.d[s].shape)
        old = self.d[s]
        self.m[s] = np.where(n < old, self.mat, self.m[s])
        self.d[s] = smin(old, n, k)

    def paint(self, fn, mat, lo=None, hi=None):
        """Everything where fn < 0 is made of `mat` (a stain, a lining)."""
        s, g = self.region(lo if lo is not None else self.lo, hi if hi is not None else self.lo + (np.array(self.n) - 1) * self.h)
        if s is not None:
            self.m[s] = np.where(np.broadcast_to(fn(*g), self.d[s].shape) < 0, mat, self.m[s])

    def cutm(self, fn, lo, hi, k=0.0, mat=None):
        """A cut whose walls are `mat` (flesh under broken stone)."""
        s, g = self.region([v - k - 0.01 for v in lo], [v + k + 0.01 for v in hi])
        if s is None:
            return
        n = -np.broadcast_to(fn(*g), self.d[s].shape)
        if mat is not None:
            self.m[s] = np.where(n > self.d[s] - 0.03, mat, self.m[s])
        self.d[s] = smax(self.d[s], n, k)

    def chain(self, pts, rad, k=0.0, kin=0.0):
        """Cones through the points, joined without the swelling a smooth union leaves at every joint."""
        r = max(rad)
        P = np.asarray(pts, float)

        def fn(x, y, z):
            d = None
            for i in range(len(P) - 1):
                c = cone(x, y, z, P[i], P[i + 1], rad[i], rad[i + 1])
                d = c if d is None else np.minimum(d, c)
            return d

        self.add(fn, P.min(0) - r, P.max(0) + r, k)

    def tube(self, pts, rad, k=0.0, kin=0.05, n=None):
        """A chain through a smooth curve: the control points are interpolated (Catmull-Rom) so a limb bends instead of breaking."""
        n = max(n or 0, 6 * (len(pts) - 1))
        P, R = curve(pts, n), np.interp(np.linspace(0, 1, n + 1), np.linspace(0, 1, len(rad)), rad)
        self.chain([tuple(p) for p in P], [float(r) for r in R], k, kin)
        return P

    def displace(self, fn, lo=None, hi=None, band=0.03, only=None):
        """As Block.displace, on the forms made of `only` (one material or several) alone."""
        if only is None:
            return super().displace(fn, lo, hi, band)
        only = (only,) if np.isscalar(only) else tuple(only)
        s, g = self.region(lo if lo is not None else self.lo, hi if hi is not None else self.lo + (np.array(self.n) - 1) * self.h)
        for a in range(s[1].start, s[1].stop, 48):
            t = (s[0], slice(a, min(s[1].stop, a + 48)), s[2])
            m = (np.abs(self.d[t]) < band) & np.isin(self.m[t], only)
            if m.any():
                i, j, k = np.nonzero(m)
                self.d[t][i, j, k] += fn(self.ax[0][s[0]][i], self.ax[1][t[1]][j], self.ax[2][s[2]][k]).astype(F)

    def splat(self, seed, amp, freq, lo=None, hi=None, band=0.1, mats=None):
        """Swells and hollows the surface with a soft noise."""
        self.displace(lambda x, y, z: (fbm(x, y, z, freq, seed, 3) - 0.5) * 2 * amp, lo, hi, band, mats)


def curve(pts, n):
    p = np.asarray(pts, float)
    m = len(p)
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for t in np.linspace(0, m - 1, n + 1):
        i = min(int(t), m - 2)
        u = t - i
        a, b, c, d = q[i], q[i + 1], q[i + 2], q[i + 3]
        out.append(0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u**3))
    return np.array(out)


def rot_between(a, b):
    a, b = np.asarray(a, float) / np.linalg.norm(a), np.asarray(b, float) / np.linalg.norm(b)
    v, c = np.cross(a, b), float(a @ b)
    if c < -0.9999:
        return np.diag([1.0, -1.0, -1.0])
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)


# ---------------------------------------------------------------------------------------------------------------------
# forms the parts share
# ---------------------------------------------------------------------------------------------------------------------
def tooth(B, root, tip, r, flat=0.8, hook=0.0, k=0.02, gum=True):
    """One tooth: a tapering, slightly flattened cone with a worn point; `hook` bends it (toward -z of its own bend)."""
    a, b = np.asarray(root, float), np.asarray(tip, float)
    mid = (a + b) / 2 + np.array([0, 0, hook]) * np.linalg.norm(b - a)
    B.mat = TOOTH
    B.tube([a, mid, b], [r, r * 0.8, r * 0.12], k, 0.01, 6)
    if gum:
        B.mat = FLESH
        d = (b - a) / np.linalg.norm(b - a)
        B.ell(tuple(a + d * r * 0.1), (r * 1.35, r * 1.2, r * 1.35), 0.05)


def crack(x, y, z, seed, freq=1.0, width=0.012):
    """0..1 along thin wandering lines (cracks of a stone)."""
    c = np.abs(fbm(x, y, z, freq, seed, 3) - 0.5)
    return 1 - sstep(0.0, width, c)


def weathered(B, seed, amount=1.0, keep=None, band=0.09):
    """What the dark did to the stone: broken flakes, cracks, pits, a soft unevenness. Metres at kit scale."""

    def fn(x, y, z):
        big = fbm(x, y, z, 1.1, seed + 1, 3)
        ck = crack(x, y, z, seed + 2, 0.95, 0.011) * sstep(0.44, 0.6, big) * 0.055
        ck2 = crack(x, y, z, seed + 3, 2.3, 0.013) * sstep(0.5, 0.62, fbm(x, y, z, 1.7, seed + 4, 2)) * 0.026
        fl = sstep(0.53, 0.56, fbm(x, y, z, 2.4, seed + 5, 3)) * 0.02  # shallow flakes with an edge
        pit = sstep(0.45, 0.1, cells(x, y, z, 7.0, seed + 6)) * 0.02 * sstep(0.45, 0.65, fbm(x, y, z, 1.9, seed + 7, 2))
        out = (ck + ck2 + fl + pit + (big - 0.5) * 0.05) * amount
        return out if keep is None else out * keep(x, y, z)

    B.displace(fn, band=band, only=STONE)


def tear(x, y, z, scale, seed):
    """> 0 inside a split in the skin: long, thin, ragged, all running the same way, in a few places only."""
    w = fbm(x, y, z, 2.2 * scale, seed + 6, 2) - 0.5
    line = 0.035 - np.abs(fbm(x * 1.5 + w * 0.5, y * 0.45, z * 1.5 + w * 0.5, 2.6 * scale, seed + 3, 3) - 0.5)
    return np.minimum(line, (fbm(x, y, z, 1.15 * scale, seed + 7, 2) - 0.57) * 0.6)


def hide(B, seed, amount=1.0, band=0.09, scale=1.0):
    """Dead skin over what is under it: deep folds, fine wrinkles across them, sunken pores, sores that have opened. Metres at kit scale."""

    def fn(x, y, z):
        w = fbm(x, y, z, 1.3 * scale, seed, 2)
        big = np.clip(1 - np.abs(fbm(x + w, y * 0.8, z + w, 2.1 * scale, seed + 1, 3) - 0.5) * 7, 0, 1)
        fine = np.clip(1 - np.abs(fbm(x * 0.8, y * 1.7 + w, z, 6.5 * scale, seed + 2, 3) - 0.5) * 6, 0, 1)
        sore = sstep(0.0, 0.05, tear(x, y, z, scale, seed))
        lump = sstep(0.55, 0.2, cells(x, y, z, 4.2 * scale, seed + 4)) * sstep(0.5, 0.62, fbm(x, y, z, 1.5 * scale, seed + 5, 2))
        return (0.03 * big + 0.013 * fine + 0.03 * sore - 0.026 * lump + (w - 0.5) * 0.05) * amount

    B.displace(fn, band=band, only=SKIN)
    # an open sore shows the meat
    s, g = B.region(B.lo, B.lo + (np.array(B.n) - 1) * B.h)
    for a in range(0, B.n[1], 40):
        t = (slice(None), slice(a, a + 40), slice(None))
        m = (np.abs(B.d[t]) < 0.07) & (B.m[t] == SKIN)
        i, j, k = np.nonzero(m)
        o = tear(B.ax[0][i], B.ax[1][t[1]][j], B.ax[2][k], scale, seed) > 0.015
        B.m[t][i[o], j[o], k[o]] = FLESH


def flay(B, seed, freq=1.6, cover=0.5, thick=0.028, mats=(FLESH,), lo=None, hi=None):
    """Skin left in sheets over the meat: a layer with a torn, curling edge. cover 0..1: how much of it is left."""
    s, g = B.region(B.lo if lo is None else lo, (B.lo + (np.array(B.n) - 1) * B.h) if hi is None else hi)
    for a in range(s[1].start, s[1].stop, 40):
        t = (s[0], slice(a, min(s[1].stop, a + 40)), s[2])
        m = (np.abs(B.d[t]) < thick * 2.5) & np.isin(B.m[t], mats)
        i, j, k = np.nonzero(m)
        if not len(i):
            continue
        x, y, z = B.ax[0][s[0]][i], B.ax[1][t[1]][j], B.ax[2][s[2]][k]
        n = fbm(x, y * 0.7, z, freq, seed, 4) - (0.5 + (0.5 - cover) * 0.42)
        on = sstep(0.0, 0.012, n)
        curl = np.exp(-(((n - 0.01) / 0.012) ** 2)) * thick * 0.7
        B.d[t][i, j, k] -= (on * thick + curl).astype(F)
        o = n > 0.003
        B.m[t][i[o], j[o], k[o]] = SKIN


def sinew(B, a, b, r, sag=0.0, seed=1, strands=3, k=0.03):
    """A few cords of flesh between two points, thinner in the middle."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    rng = np.random.RandomState(seed)
    L = np.linalg.norm(b - a)
    B.mat = FLESH
    for i in range(strands):
        o = rng.normal(0, 1.0, 3) * r * 1.5
        o2 = rng.normal(0, 1.0, 3) * r * 1.3
        m = (a + b) / 2 + (o + o2) * 0.3 + np.array([0, -sag * L * (0.6 + 0.8 * rng.rand()), 0])
        q = r * (0.35 + 0.45 * rng.rand())
        B.tube([a + o, a * 0.8 + b * 0.2 + o * 0.6, m, a * 0.2 + b * 0.8 + o2 * 0.6, b + o2], [q * 0.7, q * 1.15, q * 0.55, q * 0.9, q * 1.9], max(k, 0.05), 0.0, 14)


# ---------------------------------------------------------------------------------------------------------------------
# THE HEAD (the crown bone's origin; the face's centre is about (0, 1.2, 1.4))
# ---------------------------------------------------------------------------------------------------------------------
EYE = (0.66, 1.42, 1.17)  # the left big eye's centre (the right one is its mirror, a little lower: the mask slipped)
EYE_R = 0.3  # the socket's measure
EYE_RS = {1: 0.29, -1: 0.235}  # the balls: the left one bulges, the right one is blind and has shrunk
SOCKET_DROP = 0.05
TUSK_ROOT = (1.74, 0.02, 0.5)
JAW_JOINT = (1.42, 0.62, -0.1)


def split_line(y, z):
    """Where the crack that splits the face runs (x of it)."""
    return 0.10 * (fbm(np.zeros_like(y), y, np.zeros_like(y), 1.15, 21, 3) - 0.5) * 2 + 0.035 * (vnoise(np.zeros_like(y), y, np.zeros_like(y), 6.0, 22) - 0.5) * 2


def mask(h):
    """The whole face (door() cuts it into the halves): a skull with what is left of its skin dried on it."""
    B = Vol((-1.75, -0.45, -0.15), (1.75, 3.2, 2.4), h)
    B.mat = SKIN
    B.ell((0, 1.62, 0.32), (1.4, 1.46, 1.28), 0.0)  # the skull
    B.ell((0, 0.78, 0.8), (0.9, 0.86, 0.82), 0.35)  # the lower half of the face
    B.ell((0, 0.3, 1.24), (0.72, 0.36, 0.58), 0.3)  # the upper jaw, pushed forward like a muzzle
    for m in (-1, 1):
        dy = 0 if m > 0 else -SOCKET_DROP
        B.tube([(m * 0.1, 1.72, 1.6), (m * 0.48, 1.93, 1.53), (m * 0.98, 2.0, 1.18), (m * 1.3, 1.72, 0.64)], [0.17, 0.2, 0.18, 0.12], 0.3)  # the brow, dragged down to the nose
        B.tube([(m * 0.14, 1.66, 1.74), (m * 0.5, 1.8, 1.69), (m * 0.96, 1.84, 1.36)], [0.06, 0.08, 0.05], 0.12)  # its sharp lower edge
        B.tube([(m * 0.36, 0.86, 1.52), (m * 0.78, 0.98, 1.44), (m * 1.14, 1.16, 1.0), (m * 1.34, 1.24, 0.42)], [0.13, 0.18, 0.17, 0.12], 0.16)  # the cheekbone
        B.dig((m * 0.92, 0.46, 1.3), (0.34, 0.42, 0.34), 0.2)  # the starved cheek
        B.dig((m * 1.3, 1.95, 1.1), (0.3, 0.42, 0.32), 0.25)  # the temple
        B.dig((m * EYE[0], EYE[1] + dy, 1.52), (0.42, 0.33, 0.52), 0.1)  # the socket
        B.dig((m * (EYE[0] - 0.02), EYE[1] - 0.08 + dy, 1.7), (0.36, 0.26, 0.4), 0.12)
        # folds of the skin from the socket's corner, down the muzzle and round the mouth
        for a, b, c, r in (((0.36, 1.06, 1.62), (0.52, 0.62, 1.56), (0.72, 0.22, 1.3), 0.05), ((0.26, 0.94, 1.76), (0.36, 0.5, 1.74), (0.5, 0.14, 1.58), 0.045), ((0.52, 1.02, 1.55), (0.76, 0.66, 1.38), (0.94, 0.3, 1.06), 0.045)):
            B.tube([(m * a[0], a[1], a[2]), (m * b[0], b[1], b[2]), (m * c[0], c[1], c[2])], [r * 0.6, r, r * 0.7], 0.06)
        # lines cut into the forehead: a frown that will not let go
        for i in range(3):
            y = 2.12 + 0.17 * i
            p = curve([(m * 0.1, y + 0.04, 1.72 - 0.1 * i), (m * 0.42, y + 0.13, 1.62 - 0.12 * i), (m * 0.86, y + 0.02, 1.3 - 0.12 * i)], 8)
            for a, b in zip(p[:-1], p[1:]):
                B.cut(lambda x, y, z, a=a, b=b: cone(x, y, z, a, b, 0.032, 0.032), np.minimum(a, b) - 0.04, np.maximum(a, b) + 0.04, 0.05)
    B.tube([(0, 1.86, 1.6), (0, 1.5, 1.74), (0, 1.14, 1.96)], [0.13, 0.12, 0.13], 0.12)  # the bridge of the nose
    # the nose was broken off: the pear-shaped hole of a skull, a septum left standing in it
    for m in (-1, 1):
        B.cutm(lambda x, y, z, m=m: ellipsoid(x, y, z, (m * 0.115, 0.9, 1.86), (0.105, 0.2, 0.34)), (m * 0.115 - 0.11, 0.68, 1.5), (m * 0.115 + 0.11, 1.12, 2.2), 0.03, FLESH)
    B.dig((0, 1.02, 2.12), (0.2, 0.24, 0.2), 0.06)
    # the lipless upper jaw: the teeth's sockets stand out as ridges
    T = upper_teeth()
    for r, t, q in T:
        up = np.array(r) + (np.array(r) - np.array(t)) * 0.55
        up[2] -= 0.05
        B.cone(tuple(r), tuple(up), q * 1.05, q * 0.5, 0.07)
    # hollow: a mask, open at the back; what lines it is meat
    B.cutm(lambda x, y, z: smin(ellipsoid(x, y, z, (0, 1.55, -0.3), (1.16, 1.26, 1.16)), ellipsoid(x, y, z, (0, 0.55, 0.5), (0.62, 0.7, 0.72)), 0.25), (-1.3, -0.4, -0.15), (1.3, 3.0, 1.45), 0.05, FLESH)
    B.cutm(lambda x, y, z: z - 0.12 - 0.12 * fbm(x, y, z, 2.0, 5, 2), (-1.75, -0.45, -0.15), (1.75, 3.2, 0.3), 0.0, FLESH)
    # the right half (x < 0) lost a plate of stone from the brow to the ear: raw meat under it, where the small eyes grew
    plate = lambda x, y, z: length((x + 1.02) / 0.52, (y - 2.02) / 0.62, (z - 1.15) / 0.8) - 1 - 0.55 * (fbm(x, y, z, 2.2, 77, 3) - 0.5)
    s, g = B.region((-1.75, 1.2, 0.2), (-0.35, 2.9, 2.0))
    w = np.broadcast_to(plate(*g), B.d[s].shape)
    inn = B.d[s] + 0.1 + 0.02 * np.sin(26 * g[1] + 7 * fbm(*g, 3.0, 78, 2))  # muscle fibres lie under the stone
    B.m[s] = np.where(w < 0.0, FLESH, B.m[s])
    B.d[s] = np.where(w < 0.06, smax(B.d[s], np.minimum(-w * 0.45, inn), 0.015), B.d[s])
    for m, a, b, r in SMALL_EYES:
        c, n = small_eye(B, m, a, b, r)
        u = np.cross([0, 1, 0], n)
        u /= np.linalg.norm(u)
        v = np.cross(n, u)
        B.mat = FLESH
        B.ell(tuple(c - n * r * 0.55), (r * 1.55,) * 3, r * 0.8)  # the swelling it sits in
        B.cutm(lambda x, y, z, c=c, r=r: length(x - c[0], y - c[1], z - c[2]) - r * 1.02, c - r * 1.1, c + r * 1.1, 0.01, FLESH)
        for sg in (-1, 1):  # lids
            B.tube([c - u * r * 1.25, c - u * r * 0.7 + v * sg * r * 0.55 + n * r * 0.72, c + v * sg * r * 0.68 + n * r * 0.92, c + u * r * 0.7 + v * sg * r * 0.55 + n * r * 0.72, c + u * r * 1.25], [r * 0.2, r * 0.24, r * 0.26, r * 0.24, r * 0.2], 0.03, 0.0, 12)
    # the big eyes: a pocket of flesh in the socket, heavy lids that cut the eye into a slit, the outer corner dragged up
    for m in (-1, 1):
        c = np.array(big_eye(m))
        B.mat = FLESH
        B.add(lambda x, y, z, c=c: np.maximum(length(x - c[0], y - c[1], z - c[2]) - EYE_R * 1.28, z - c[2] - 0.13), c - EYE_R * 1.4, c + EYE_R * 1.4, 0.12)
        B.cutm(lambda x, y, z, c=c: length(x - c[0], y - c[1], z - c[2]) - EYE_RS[m] * 1.03, c - EYE_R * 1.1, c + EYE_R * 1.1, 0.015, FLESH)
        B.mat = SKIN
        e = EYE_R
        # the left one has no lid left: it cannot look away. Rags of the rim stand round it; over the blind one the brow has slid down
        rag = np.random.RandomState(24)
        if m > 0:
            for k in range(15):
                t = TAU * (k + 0.5 * rag.rand()) / 15
                o = lambda q, zz: tuple(c + [math.cos(t) * e * q, math.sin(t) * e * q * 0.94, e * zz])
                B.mat = SKIN if k % 3 else FLESH
                B.tube([o(1.5, 0.35), o(1.12, 0.62), o(1.0 - 0.2 * rag.rand(), 0.78 + 0.1 * rag.rand())], [0.07, 0.05, 0.012], 0.05, 0.0, 8)
        else:
            for q in (0.0, 1.0):
                B.tube([c + [e * 1.3, -e * 0.1, e * 0.4], c + [e * 0.7, e * (0.22 + 0.3 * q), e * 0.86], c + [0, e * (0.18 + 0.36 * q), e * 0.98], c + [-e * 0.7, e * (0.02 + 0.36 * q), e * 0.82], c + [-e * 1.35, -e * 0.3, e * 0.1]], [0.05, 0.08, 0.095, 0.085, 0.05], 0.06, 0.0, 16)
            B.tube([c + [e * 1.3, -e * 0.3, e * 0.4], c + [e * 0.6, -e * 0.62, e * 0.74], c + [0, -e * 0.7, e * 0.78], c + [-e * 0.75, -e * 0.62, e * 0.66], c + [-e * 1.35, -e * 0.4, e * 0.1]], [0.035, 0.05, 0.06, 0.055, 0.035], 0.06, 0.0, 16)
    B.mat = SKIN
    # what wept out of the sockets for centuries has worn a channel
    for m, x0 in ((1, 0.62), (1, 0.8), (-1, 0.58), (-1, 0.74)):
        p = curve([(m * x0, 1.12, 1.66), (m * (x0 + 0.05), 0.8, 1.6), (m * (x0 + 0.02), 0.42, 1.44)], 8)
        for a, b in zip(p[:-1], p[1:]):
            B.cut(lambda x, y, z, a=a, b=b: cone(x, y, z, a, b, 0.03, 0.03), np.minimum(a, b) - 0.05, np.maximum(a, b) + 0.05, 0.05)
    hide(B, 31, 0.85, scale=1.25)
    # the skin has shrunk: it is pulled in cords from the cheekbone to the lip, and torn between them
    rng = np.random.RandomState(9)
    for m in (-1, 1):
        for i in range(9):
            u = (i + 0.3 * rng.rand()) / 9
            a = np.array([m * (0.42 + 0.78 * u), 1.02 + 0.16 * u, 1.6 - 0.62 * u])
            b = np.array([m * (0.2 + 0.62 * u), 0.2 + 0.08 * u + 0.1 * rng.rand(), 1.76 - 0.5 * u])
            c = (a + b) / 2 + [m * 0.03, 0.0, 0.03 + 0.05 * rng.rand()]
            r = rng.uniform(0.022, 0.05)
            B.mat = SKIN if i % 3 else FLESH
            B.tube([a, c, b], [r * 1.7, r * 0.75, r * 1.5], 0.05, 0.0, 10)
    # the teeth last: nothing wears them
    for r, t, q in T:
        tooth(B, r, t, q, gum=False)
        B.mat = FLESH
        c = np.array(r) + rng.normal(0, 0.02, 3)
        B.ell(tuple(c), (q * rng.uniform(1.0, 1.35), q * rng.uniform(0.7, 1.9), q * 1.15), 0.05)
    for i in range(17):
        a = -1.25 + 2.5 * (i + 0.6 * rng.rand()) / 17
        c = np.array([0.7 * math.sin(a), 0.26 + 0.04 * a * a, 1.16 + 0.68 * math.cos(a)])
        L = float(np.clip(rng.lognormal(-1.5, 0.55), 0.08, 0.5))
        B.mat = SKIN if rng.rand() < 0.65 else FLESH
        w = rng.uniform(0.03, 0.06)
        B.tube([c + [0, 0.1, -0.03], c + [0, -0.03, 0.03], c + [rng.normal(0, 0.03), -L * 0.6, 0.05], c + [rng.normal(0, 0.05), -L, 0.03]], [w * 1.7, w * 1.3, w * 0.7, w * 0.12], 0.05, 0.0, 10)
    B.splat(97, 0.03, 5.0, (-0.95, -0.2, 0.7), (0.95, 0.35, 2.1), 0.08, FLESH)
    # the split's lips are torn, and swollen
    B.displace(lambda x, y, z: 0.075 * (0.55 - 1.1 * fbm(x, y, z, 3.5, 91, 3)) * sstep(0.2, 0.0, np.abs(x - split_line(y, z))) * sstep(0.9, 1.4, z), band=0.12)
    return B


# the small eyes: side (+1 left), the direction from the skull's centre (yaw out, pitch up; degrees), radius. The right side has the raw patch
SMALL_EYES = [(1, 38, 38, 0.1), (1, 66, -12, 0.09), (1, 14, 44, 0.075), (-1, 42, 24, 0.15), (-1, 30, 42, 0.11)]
SKULL_C = np.array([0.0, 1.5, 0.3])


def big_eye(m):
    return (m * EYE[0], EYE[1] - (0 if m > 0 else SOCKET_DROP), EYE[2])


def small_eye(B, m, yaw, pitch, r):
    """Where a small eye sits: on the surface along its direction from the skull's centre. Returns (centre, outward)."""
    a, b = math.radians(yaw), math.radians(pitch)
    n = np.array([m * math.sin(a) * math.cos(b), math.sin(b), math.cos(a) * math.cos(b)])
    for t in np.arange(1.9, 0.6, -B.h * 0.7):
        i = np.round((SKULL_C + n * t - B.lo) / B.h).astype(int)
        if (i < 0).any() or (i >= B.n).any():
            continue
        if B.d[tuple(i)] < 0:
            c = SKULL_C + n * (t - r * 0.35)
            EYES_AT[(m, yaw)] = (c, n, r)
            return c, n
    raise RuntimeError("no stone under the small eye")


EYES_AT = {}


def upper_teeth():
    """(root, tip, radius) along the upper jaw's arc: long broken pegs, the canines like tusks of a boar."""
    out = []
    rng = np.random.RandomState(8)
    for m in (-1, 1):
        for i, (a, L, q) in enumerate(((0.1, 0.4, 0.085), (0.27, 0.36, 0.08), (0.45, 0.6, 0.1), (0.64, 0.36, 0.085), (0.84, 0.32, 0.085), (1.04, 0.26, 0.08), (1.24, 0.22, 0.075))):
            x, z = 0.66 * math.sin(a), 1.16 + 0.62 * math.cos(a)
            y = 0.06 + 0.05 * a
            j = rng.uniform(-1, 1, 3) * 0.03
            L = L * rng.uniform(0.55, 1.25)
            j[0] *= 2.4
            if rng.rand() < 0.12:
                L *= 0.4  # broken off
            out.append(((m * x, y, z), (m * (x * 0.97) + j[0], y - L, z + 0.03 - 0.05 * a + j[2]), q))
    return out


def door(side, h):
    """One half of the mask. side +1: the creature's left (sculpt x > 0)."""
    B = mask(h)
    gap = 0.022
    s, g = B.region(B.lo, B.lo + (np.array(B.n) - 1) * B.h)
    x, y, z = g
    l = split_line(y, z)
    d = (l + gap - x) if side > 0 else (x - l + gap)
    d = np.broadcast_to(d + 0.02 * (fbm(x, y, z, 5.0, 92, 2) - 0.5), B.d.shape)
    B.m = np.where((d > B.d - 0.02) & (np.abs(d) < 0.2), FLESH, B.m).astype(np.uint8)
    B.d = smax(B.d, d, 0.02)
    # keep this side's half of the grid
    i0 = int((0.0 - 0.35 - B.lo[0]) / B.h)
    i1 = int((0.35 - B.lo[0]) / B.h)
    sl = slice(i0, None) if side > 0 else slice(None, i1)
    B.d, B.m = B.d[sl].copy(), B.m[sl].copy()
    if side > 0:
        B.lo = B.lo + [i0 * B.h, 0, 0]
    B.n = list(B.d.shape)
    B.ax[0] = (B.lo[0] + np.arange(B.n[0]) * B.h).astype(F)
    return B


def row(side, h):
    """The teeth along the torn edge of one half: grown, not set: crowded, crossed, some snapped, some long as a hand."""
    B = Vol((-0.62, -0.2, 0.7), (0.62, 2.85, 1.95), h)
    rng = np.random.RandomState(46 + side)
    front = lambda y: 1.52 - 0.32 * max(0.0, (y - 1.55)) ** 1.5 - 0.12 * max(0.0, 0.7 - y)
    ys = np.linspace(0.12, 2.62, 26)
    pts = [(side * (0.2 + 0.05 * math.sin(3.1 * y + side)), y, front(y) - 0.1 + 0.03 * math.sin(7 * y)) for y in ys]
    B.mat = FLESH
    B.tube(pts, [0.1 + 0.035 * math.sin(4.3 * y + 2) for y in ys], 0.0, 0.05, 50)
    y = 0.16
    while y < 2.58:
        for back in (0, 1):
            if rng.rand() < (0.1, 0.5)[back]:
                continue
            L = float(np.clip(rng.lognormal(-1.5, 0.45), 0.09, 0.44)) * (1, 0.62)[back]
            r = np.clip(0.035 + 0.13 * L, 0.035, 0.085)
            z = front(y) - 0.02 - 0.17 * back + rng.uniform(-0.03, 0.03)
            x = side * (0.17 + 0.05 * math.sin(3.1 * y + side))
            root = np.array([x, y + rng.uniform(-0.04, 0.04), z])
            d = np.array([-side, rng.normal(0, 0.42), rng.normal(0.18, 0.3)])
            d /= np.linalg.norm(d)
            hook = np.array([0, -0.25 + 0.5 * rng.rand(), 0.3 * rng.rand()])
            tip = root + d * L
            B.mat = TOOTH
            if rng.rand() < 0.16:
                B.tube([root, root + d * L * 0.45], [r, r * 0.72], 0.012, 0.0, 6)
            else:
                B.tube([root, root + d * L * 0.5 + hook * L * 0.35, tip], [r, r * 0.74, r * 0.08], 0.012, 0.0, 8)
            B.mat = FLESH
            B.ell(tuple(root), (r * 1.6, r * 1.35, r * 1.5), 0.05)
        y += rng.uniform(0.09, 0.2)
    B.splat(41, 0.03, 4.0)
    return B


def jaw(side, h):
    """Half of the broken jaw: the ramus up to the joint, the body to the chin, its teeth, the sinews it hangs on (side +1: left)."""
    lo, hi = (-0.25, -1.75, -0.6), (1.95, 1.05, 2.15)
    B = Vol(lo, hi, h) if side > 0 else Vol((-hi[0], lo[1], lo[2]), (-lo[0], hi[1], hi[2]), h)
    m = side
    low = 0.0 if side > 0 else -0.06
    B.mat = BONE
    B.ell((m * JAW_JOINT[0], JAW_JOINT[1], JAW_JOINT[2]), (0.17, 0.15, 0.13), 0.0)
    B.tube([(m * 1.42, 0.58, -0.1), (m * 1.36, 0.1, 0.06), (m * 1.2, -0.42 + low, 0.3)], [0.13, 0.17, 0.2], 0.05)
    B.tube([(m * 1.26, 0.3, 0.1), (m * 1.22, 0.02, 0.3), (m * 1.14, -0.3 + low, 0.42)], [0.06, 0.1, 0.13], 0.1)  # the coronoid blade
    B.mat = SKIN
    # the skin of the chin, shrunk on the bone
    B.tube([(m * 1.22, -0.44 + low, 0.3), (m * 0.98, -0.62 + low, 0.86), (m * 0.6, -0.76 + low, 1.38), (m * 0.13, -0.82 + low, 1.62)], [0.17, 0.2, 0.23, 0.25], 0.12, 0.08)
    B.ell((m * 0.2, -1.0 + low, 1.62), (0.24, 0.24, 0.26), 0.18)
    B.tube([(m * 1.04, -0.36 + low, 0.6), (m * 0.86, -0.42 + low, 1.12), (m * 0.52, -0.44 + low, 1.5), (m * 0.16, -0.44 + low, 1.7)], [0.1, 0.12, 0.13, 0.12], 0.1, 0.06)  # the gum's shelf
    # what has come away and hangs: rags of skin, strings
    rag = np.random.RandomState(80 + side)
    for x, z, L in ((0.12, 1.66, 0.34), (0.3, 1.58, 0.62 if side > 0 else 0.3), (0.5, 1.44, 0.42), (0.74, 1.2, 0.6 if side < 0 else 0.35), (0.98, 0.86, 0.45)):
        B.mat = SKIN if rag.rand() < 0.6 else FLESH
        q = rag.uniform(0.045, 0.085)
        B.tube([(m * x, -0.9 + low, z), (m * (x + 0.04 * rag.normal()), -1.0 - L * 0.5 + low, z + 0.03 * rag.normal()), (m * (x + 0.06 * rag.normal()), -1.02 - L + low, z + 0.05 * rag.normal())], [q * 2.2, q, q * 0.2], 0.1)
    # cut where the jaw broke in two
    s, g = B.region(B.lo, B.lo + (np.array(B.n) - 1) * B.h)
    c = m * 0.03 + 0.05 * (fbm(g[0], g[1], g[2], 3.0, 61, 2) - 0.5)
    e = np.broadcast_to((c - g[0]) if m > 0 else (g[0] - c), B.d.shape)
    B.m = np.where((e > B.d - 0.03), BONE, B.m).astype(np.uint8)
    B.d = smax(B.d, e, 0.02)
    hide(B, 60 + side, 0.8, scale=1.25)
    flay(B, 64 + side, 1.7, 0.4, 0.025, (BONE,))
    # the lower teeth
    rng = np.random.RandomState(50 + side)
    for a, L, q in ((0.12, 0.34, 0.08), (0.3, 0.32, 0.075), (0.5, 0.5, 0.095), (0.7, 0.34, 0.085), (0.9, 0.3, 0.085), (1.1, 0.26, 0.08)):
        x, z = 0.72 * math.sin(a) + 0.03, 1.08 + 0.62 * math.cos(a)
        y = -0.36 + low + 0.03 * a
        L *= rng.uniform(0.5, 1.3)
        tooth(B, (m * x, y, z), (m * (x + 0.03 + rng.uniform(-0.1, 0.1)), y + L, z + 0.06 * math.cos(a) + rng.uniform(-0.05, 0.08)), q * rng.uniform(0.8, 1.15))
    # what still holds it: cords from the cheek (these stretch: build_mason_sculpt weights them to the head at the top)
    for i, (a, b) in enumerate((((1.2, 1.0, 0.55), (1.18, -0.3, 0.5)), ((1.02, 0.78, 0.82), (1.02, -0.36, 0.78)), ((0.82, 0.42, 1.02), (0.86, -0.42, 1.02)), ((1.3, 1.0, 0.2), (1.26, -0.2, 0.2)))):
        sinew(B, (m * (a[0] - 0.12), a[1] + 0.08, a[2] - 0.06), (m * b[0], b[1] + low, b[2]), 0.05, 0.0, 70 + i + side, 6)
    B.mat = FLESH
    B.tube([(m * 1.2, -0.3 + low, 0.24), (m * 0.9, -0.52 + low, 0.7), (m * 0.3, -0.6 + low, 1.25)], [0.12, 0.13, 0.12], 0.08)  # the floor of the mouth
    return B


def cowl(h):
    """The hood: a hide that was never its own, grown to the skull, its torn mantle over the neck; spines; the sockets the tusks sit in."""
    B = Vol((-2.75, -2.35, -3.15), (2.75, 4.35, 2.35), h)
    f = Frame((0, 1.2, -0.22), 1.86)

    def hood(x, y, z):
        a = np.arctan2(x, y + 0.2)
        w = fbm(x, y, z, 1.6, 11, 2)
        zr = 0.98 + 0.16 * y - 0.5 * np.abs(x) - 0.3 * np.maximum(-y - 0.1, 0)
        zr = zr + 0.05 * (fbm(x, y, z, 2.6, 12, 2) - 0.5) - 0.16 * sstep(0.55, 0.62, fbm(x, y, z, 1.5, 13, 2))  # the broken hem
        rim = np.exp(-(((z - zr + 0.07) / 0.07) ** 2)) + 0.6 * np.exp(-(((z - zr + 0.24) / 0.05) ** 2))
        # folds that hang from the point of the hood: deep valleys, soft ridges
        fold = 0.2 * (1 - np.abs(np.cos(a * 3.2 + 2.2 * w + z * 1.5)) ** 0.6) * sstep(0.8, 0.0, z) + 0.05 * (1 - np.abs(np.cos(a * 8 + 5 * w + y * 2)) ** 0.7) * sstep(0.7, -0.3, z)
        grow = 0.055 * rim - fold
        out = smax(ellipsoid(x, y, z, (0.34, 0.08, -0.1), (1.42, 1.44, 1.5)), ellipsoid(x, y, z, (-0.34, 0.08, -0.1), (1.42, 1.44, 1.5)), 0.08) - grow
        out = smin(out, cone(x, y, z, (0, 1.12, -0.3), (0, 1.22, -1.2), 0.5, 0.06), 0.45) + 0.03 * np.sin(z * 14 + a * 3) * sstep(-0.5, -0.9, z)
        inn = smax(ellipsoid(x, y, z, (0.33, 0.02, 0.15), (1.23, 1.28, 1.62)), ellipsoid(x, y, z, (-0.33, 0.02, 0.15), (1.23, 1.28, 1.62)), 0.08)
        return smax(smax(out, -inn, 0.05), z - zr, 0.05) * 0.8

    B.mat = SKIN
    B.add(lambda x, y, z: hood(*f.inv(x, y, z)) * f.s, (-2.75, -1.9, -3.1), (2.75, 4.3, 2.3))

    def mantle(x, y, z):
        a = np.arctan2(x, y + 0.1)
        w = fbm(x, y, z, 0.8, 14, 2)
        fold = 0.3 * (1 - np.abs(np.cos(a * 4.5 + 3.0 * w + z * 0.7)) ** 0.6) * sstep(0.6, -1.0, z) + 0.06 * (1 - np.abs(np.cos(a * 12 + 6 * w)) ** 0.7)
        out = ellipsoid(x, y, z, (0, 0.15, -1.0), (2.05, 2.0, 2.25)) + fold
        inn = ellipsoid(x, y, z, (0, 0.05, -1.05), (1.62, 1.66, 2.5))
        hem = z + 2.35 + 0.55 * fbm(x, y, z, 1.3, 15, 3) + 0.25 * np.sin(a * 6)  # torn at the back
        d = smax(smax(out, -inn, 0.06), smax(z + 0.9 * np.maximum(0.3 - y, 0) - 0.1, -hem, 0.04), 0.06)
        return smax(d, -(y + 1.25 + 0.4 * (fbm(x, y, z, 1.4, 16, 2) - 0.5)) - 0.25 * np.abs(x), 0.05) * 0.75

    B.add(mantle, (-2.3, -2.3, -3.1), (2.3, 2.4, 0.4), 0.12)
    hide(B, 17, 1.25, band=0.1, scale=0.8)
    # spines: they came up through the hide, no two alike, most of them on one side
    rng = np.random.RandomState(21)
    for i in range(13):
        a = rng.normal(0.25, 0.85)
        zz = rng.uniform(-0.75, 0.42)
        n = np.array([math.sin(a), math.cos(a) * 1.12, 0])
        c = np.array(f.p(n[0] * 1.0, 0.08 + n[1] * 1.0, zz))
        d = np.array([n[0], n[1], -0.5 + 0.5 * rng.rand()]) + rng.normal(0, 0.16, 3)
        d /= np.linalg.norm(d)
        L = float(np.clip(rng.lognormal(-0.75, 0.5), 0.2, 1.25))
        w = rng.normal(0, 0.3, 3) * L
        q = 0.05 + 0.055 * L
        B.mat = BONE
        B.tube([c - d * 0.3, c + d * L * 0.4 + w * 0.25, c + d * L * 0.75 + w * 0.6, c + d * L + w], [q * 1.3, q, q * 0.6, q * 0.1], 0.02, 0.01, 12)
        B.mat = FLESH
        B.ell(tuple(c + d * 0.02), (q * 2.1, q * 2.1, q * 2.1), 0.12)
    # the sockets of the tusks: a ring of bone pushed out of the cheek through the stone, gum round the root
    for m in (-1, 1):
        r = np.array([m * TUSK_ROOT[0], TUSK_ROOT[1], TUSK_ROOT[2]])
        B.mat = BONE
        B.tube([(m * 1.5, 0.75, -0.55), (m * 1.56, 0.3, 0.02), tuple(r + [m * 0.02, 0.0, -0.1])], [0.2, 0.3, 0.44], 0.12, 0.1)
        B.tube([(m * 1.3, -0.35, -0.7), (m * 1.46, -0.2, -0.1), tuple(r + [0, -0.03, -0.08])], [0.16, 0.24, 0.4], 0.14, 0.1)
        B.mat = FLESH
        ax = np.array([m * 0.86, 0.02, 0.5])
        ax /= np.linalg.norm(ax)
        u = np.cross(ax, [0, 1, 0])
        u /= np.linalg.norm(u)
        v = np.cross(u, ax)
        rg = np.random.RandomState(26 + m)
        for k in range(22):  # swollen flesh, pushed out by the root in lumps and rags
            a = TAU * (k + 0.6 * rg.rand()) / 22
            o = lambda q, t: r + (u * math.cos(a) + v * math.sin(a)) * q + ax * t
            t1 = rg.uniform(0.12, 0.42)
            rg.rand()
            B.tube([o(0.5, -0.32), o(0.5 + 0.05 * rg.rand(), -0.02), o(0.45, t1 * 0.7), o(0.4, t1)], [0.08, rg.uniform(0.08, 0.14), 0.08, 0.02], 0.09, 0.0, 10)
        B.mat = FLESH
        B.cutm(lambda x, y, z, r=r, ax=ax: cone(x, y, z, r - ax * 0.05, r + ax * 0.6, 0.37, 0.4), np.minimum(r, r + ax * 0.6) - 0.42, np.maximum(r, r + ax * 0.6) + 0.42, 0.03, FLESH)
    # the neck: a rope of muscle from the skull's base back into the column (weighted to the first blocks by the builder)
    B.mat = FLESH
    B.tube([(0, 0.9, -0.2), (0, 0.4, -1.0), (0, 0.05, -1.55), (0, 0.0, -1.85)], [0.95, 0.86, 0.78, 0.76], 0.12, 0.15)
    for i in range(11):
        a = TAU * (i + 0.3) / 11
        c, q = math.cos(a), math.sin(a)
        B.tube([(c * 0.95, 0.75 + q * 0.95, -0.25), (c * 0.86 + 0.1 * q, 0.35 + q * 0.84, -1.05), (c * 0.74, q * 0.76, -1.85)], [0.1, 0.17, 0.12], 0.06, 0.05, 8)
    B.cutm(lambda x, y, z: length(x, y - 0.55 - 0.3 * z) - 0.72 + 0.1 * np.maximum(-z, 0), (-0.8, -0.6, -1.4), (0.8, 1.7, 0.6), 0.05, FLESH)  # the mouth of the throat
    s, g = B.region((-1.6, -1.6, -0.9), (1.6, 2.6, 0.9))
    lining = np.broadcast_to(ellipsoid(*g, (0, 1.25, 0.2), (1.62, 2.0, 1.4)), B.d[s].shape)  # inside it is raw
    B.m[s] = np.where((lining < 0) & (B.m[s] == SKIN), FLESH, B.m[s])
    return B


def hair_paths():
    """The strands: (points, root radius) in sculpt space. They lie on the hood, then hang; some fall over the face."""
    rng = np.random.RandomState(33)
    C, R = np.array([0, 1.25, -0.2]), np.array([1.98, 2.02, 2.05])
    out = []
    # azimuth (0 = over the face, + = the creature's left), how high up the scalp it grows, its length
    spec = [(-0.36, 0.5, 3.0), (-0.52, 0.6, 3.5), (-0.2, 0.42, 2.3), (-0.7, 0.5, 2.9), (0.08, 0.4, 1.5), (0.26, 0.45, 2.5), (0.62, 0.55, 3.1), (0.84, 0.6, 3.6)]
    spec += [(s * a, e, L) for s in (-1, 1) for a, e, L in ((1.05, 0.62, 3.5), (1.3, 0.75, 3.0), (1.55, 0.6, 3.8), (1.85, 0.7, 3.2), (2.2, 0.62, 3.6), (2.6, 0.7, 3.0))]
    for az, e, L in spec:
        az += rng.normal(0, 0.07)
        L *= rng.uniform(0.85, 1.12)
        p = np.array([math.sin(az) * e * 0.8, math.sqrt(max(0.0, 1 - (e * 0.8) ** 2)), math.cos(az) * e * 0.8])
        q = C + p * (R + 0.02)
        pts, step = [q.copy()], 0.13
        v = np.array([math.sin(az), 0.0, math.cos(az)]) * 0.5
        for _ in range(int(L / step)):
            v = v * 0.8 + np.array([0, -0.45, 0]) + rng.normal(0, 0.035, 3)
            n = pts[-1] + v / np.linalg.norm(v) * step
            u = (n - C) / (R + 0.05)
            l = np.linalg.norm(u)
            if l < 1:
                n = C + u / l * (R + 0.05)
            pts.append(n)
        out.append((np.array(pts), rng.uniform(0.065, 0.12)))
    return out


def nimbus(h):
    """Hair, long and wet, matted into ropes (the part keeps the bone the old halo had: it swings on it)."""
    paths = hair_paths()
    lo = np.min([p.min(0) for p, _ in paths], 0) - 0.3
    hi = np.max([p.max(0) for p, _ in paths], 0) + 0.3
    B = Vol(tuple(lo), tuple(hi), h)
    B.mat = HAIR
    rng = np.random.RandomState(34)
    for P, r in paths:
        n = len(P) * 2
        C = curve(P, n)
        t = np.linspace(0, 1, n + 1)
        T = np.gradient(C, axis=0)
        T /= np.linalg.norm(T, axis=1, keepdims=True)
        A = np.cross(T, [0.3, 0.1, 1.0])
        A /= np.linalg.norm(A, axis=1, keepdims=True)
        D = np.cross(T, A)
        ph = rng.uniform(0, TAU)
        for k in range(2 + (r > 0.09)):  # tresses wound loosely, parting at the end
            a = ph + TAU * k / (2 + (r > 0.09)) + t * rng.uniform(3, 6)
            o = r * (0.55 + 1.1 * t**2.5)
            q = C + (A * np.cos(a)[:, None] + D * np.sin(a)[:, None]) * o[:, None]
            w = r * 0.86 * np.interp(t, [0, 0.12, 0.6, 1], [0.6, 1.0, 0.72, 0.1]) * rng.uniform(0.8, 1.1)
            B.chain([tuple(v) for v in q], [float(v) for v in w], 0.03)
    B.displace(lambda x, y, z: 0.012 * np.sin(38 * x + 30 * z + 7 * fbm(x, y * 0.5, z, 2.0, 35, 2)), band=0.04)
    return B


def strings_spec():
    """What still ties the two halves of the face together: (left end, right end, radius)."""
    rng = np.random.RandomState(61)
    out = []
    for i in range(15):
        y = 0.18 + 2.25 * (i + 0.6 * rng.rand()) / 15
        z = 1.34 - 0.3 * max(0.0, y - 1.5) ** 1.5 - 0.35 * rng.rand()
        out.append((np.array([0.33, y + rng.normal(0, 0.12), z]), np.array([-0.33, y + rng.normal(0, 0.12), z + rng.normal(0, 0.06)]), float(np.clip(rng.lognormal(-3.35, 0.45), 0.018, 0.075))))
    return out


def strings(h):
    """Strings of flesh and slime across the split: skinned to both halves, they draw out thin when the face opens (build_mason_sculpt.py)."""
    B = Vol((-0.5, -0.15, 0.55), (0.5, 2.9, 1.6), h)
    B.mat = FLESH
    for a, b, r in strings_spec():
        m = (a + b) / 2 + [0, -0.05 - r, 0]
        B.tube([a, a * 0.7 + b * 0.3 + [0, -0.03, 0], m, a * 0.3 + b * 0.7 + [0, -0.03, 0], b], [r * 2.6, r * 1.0, r * 0.6, r * 1.0, r * 2.6], 0.02, 0.0, 14)
    return B


def fangs(h):
    """A ring of hooked fangs on a collar of gum (three of these, one behind the other, are the throat's jaws). Radius 1 at the gum."""
    B = Vol((-1.2, -1.2, -0.45), (1.2, 1.2, 0.75), h)
    rng = np.random.RandomState(12)
    B.mat = FLESH
    n = 40
    pts = [(math.cos(TAU * i / n) * (0.93 + 0.03 * math.sin(5 * TAU * i / n)), math.sin(TAU * i / n) * 0.93, -0.12 + 0.04 * math.sin(3 * TAU * i / n)) for i in range(n + 1)]
    B.chain(pts, [0.16] * (n + 1), 0.0, 0.04)
    for i in range(17):
        a = TAU * (i + 0.8 * rng.uniform(-1, 1)) / 17
        c, s = math.cos(a), math.sin(a)
        L = float(np.clip(rng.lognormal(-0.78, 0.4), 0.16, 0.85))
        r0 = 0.9
        p = [(c * r0, s * r0, -0.05), (c * (r0 - 0.08), s * (r0 - 0.08), L * 0.55), (c * (r0 - 0.08 - L * 0.55), s * (r0 - 0.08 - L * 0.55), L * 0.95)]
        B.mat = TOOTH
        B.tube(p, [0.085, 0.066, 0.008], 0.02, 0.01, 8)
        B.mat = FLESH
        B.ell((c * r0, s * r0, -0.02), (0.13, 0.13, 0.13), 0.06)
    B.displace(lambda x, y, z: 0.02 * np.sin(np.arctan2(y, x) * 34 + 6 * fbm(x, y, z, 3, 13, 2)) * sstep(0.1, -0.05, z), band=0.06)
    return B


def gullet(h):
    """The throat: a tube of ribbed meat, open at both ends, its inside is what shows. Runs from z = 0 back to -2.6."""
    B = Vol((-1.25, -1.25, -2.7), (1.25, 1.25, 0.15), h)
    B.mat = FLESH

    def fn(x, y, z):
        t = np.clip(-z / 2.6, 0, 1)
        a = np.arctan2(y, x)
        rib = 0.07 * np.abs(np.sin(z * 9 + 0.6 * np.sin(a * 2))) ** 0.6 + 0.05 * np.abs(np.sin(a * 6 + 1.5 * np.sin(z * 3))) ** 0.6
        r = 1.0 - 0.42 * t
        q = length(x, y)
        return np.maximum(np.maximum(q - r - 0.1, (r - 0.14 + 0.0 * q) - q - rib * -1.0), np.maximum(z - 0.02, -2.6 - z)) * 0.8

    B.add(fn, (-1.2, -1.2, -2.65), (1.2, 1.2, 0.1))
    B.splat(14, 0.03, 3.0, band=0.1)
    return B


def arm(h):
    """A flayed arm, longer than a man's: shoulder at the origin, wrist at (0, 0, 2.45), the elbow bowed out along +y."""
    B = Vol((-0.5, -0.5, -0.35), (0.5, 0.8, 2.72), h)
    E = (0.02, 0.36, 1.18)
    B.mat = BONE
    B.tube([(0, 0, -0.1), (0, 0.16, 0.5), E], [0.12, 0.075, 0.12], 0.0, 0.04)
    B.tube([E, (0.05, 0.22, 1.8), (0.045, 0.0, 2.45)], [0.1, 0.055, 0.075], 0.04, 0.03)  # ulna, radius
    B.tube([(0.0, 0.3, 1.25), (-0.06, 0.16, 1.85), (-0.045, 0.0, 2.45)], [0.085, 0.05, 0.075], 0.03, 0.03)
    B.ell((0.02, 0.42, 1.17), (0.12, 0.11, 0.13), 0.06)  # the elbow's knob
    B.mat = FLESH
    # the muscles that are left: strips from joint to joint
    for pts, r in (
        ([(0.03, 0.02, -0.12), (0.1, 0.05, 0.45), (0.06, 0.3, 1.05)], [0.19, 0.16, 0.05]),
        ([(-0.05, 0.05, -0.1), (-0.11, 0.2, 0.5), (-0.05, 0.42, 1.08)], [0.18, 0.12, 0.045]),
        ([(0.0, -0.08, -0.05), (0.0, 0.0, 0.6), (0.02, 0.24, 1.2)], [0.17, 0.15, 0.05]),
        ([(0.05, 0.38, 1.24), (0.1, 0.24, 1.58), (0.06, 0.03, 2.35)], [0.07, 0.13, 0.045]),
        ([(-0.03, 0.34, 1.24), (-0.1, 0.24, 1.65), (-0.05, 0.02, 2.35)], [0.065, 0.11, 0.04]),
        ([(0.02, 0.2, 1.28), (0.02, 0.1, 1.7), (0.0, -0.05, 2.36)], [0.06, 0.1, 0.036]),
    ):
        B.tube(pts, r, 0.03, 0.02, 10)
    B.displace(lambda x, y, z: 0.014 * np.sin(length(x, y - 0.3) * 0 + np.arctan2(x, y - 0.2) * 16 + 5 * fbm(x, y, z, 1.6, 4, 2)) * sstep(0.02, 0.1, 0.2 + 0 * x), band=0.05)  # fibres
    # the skin is still on most of it, split along the muscles, hanging off the elbow in strips
    B.mat = SKIN
    for pts, r in (
        ([(0.1, 0.3, 1.2), (0.2, 0.05, 1.32), (0.17, -0.3, 1.4)], [0.05, 0.05, 0.008]),
        ([(-0.08, 0.1, 0.62), (-0.18, -0.12, 0.72), (-0.15, -0.42, 0.7)], [0.05, 0.045, 0.008]),
        ([(0.02, -0.02, 1.9), (0.05, -0.2, 1.96), (0.02, -0.46, 1.9)], [0.045, 0.035, 0.008]),
    ):
        B.tube(pts, r, 0.05, 0.01, 10)
    flay(B, 71, 2.2, 0.62, 0.022, (FLESH, BONE))
    hide(B, 73, 0.4, band=0.05, scale=2.4)
    B.splat(9, 0.012, 6.0, band=0.05)
    return B


def finger_chains():
    """The joints of a hand (part space): four fingers (wrist, knuckle, two joints, tip), then the thumb (wrist, its root, joint, tip). The rig's too."""
    out = []
    L = (0.86, 1.0, 0.94, 0.76)
    for i in range(4):
        x = (i - 1.5) * 0.14
        s = (i - 1.5) * 0.13
        pts = [np.array([x * 0.45, 0.02, 0.1]), np.array([x, 0.06, 0.52])]
        ang = 0.1
        for l, bend in ((0.36, 0.42), (0.3, 0.7), (0.24, 0.5)):
            ang += bend
            q = pts[-1]
            pts.append(q + np.array([s * l, -math.sin(ang) * l, math.cos(ang) * l]) * L[i] * 1.12)
        out.append(pts)
    out.append([np.array(p) for p in ((0.06, -0.02, 0.08), (0.24, -0.06, 0.3), (0.42, -0.16, 0.56), (0.46, -0.32, 0.8))])
    return out


def claw(h):
    """The hand at the end of an arm: a skeleton hand with too long fingers. Wrist at the origin, fingers to +z, palm down (-y), thumb to +x."""
    B = Vol((-0.75, -1.05, -0.2), (0.8, 0.35, 1.5), h)
    B.mat = BONE
    for i in range(7):  # the wrist's pebbles
        a = i * 2.4
        B.ell((0.085 * math.cos(a) * (i % 3 + 1) / 2, 0.03 * math.sin(a), 0.02 + 0.045 * (i % 4)), (0.07, 0.055, 0.06), 0.03)
    chains = finger_chains()
    for i in range(4):
        x = (i - 1.5) * 0.14
        pts = chains[i]
        B.mat = BONE
        for j in range(4):
            B.cone(tuple(pts[j]), tuple(pts[j + 1]), 0.045 if j else 0.05, 0.04 if j < 3 else 0.03, 0.02)
            B.ell(tuple(pts[j + 1]), (0.056 - 0.006 * j, 0.05 - 0.005 * j, 0.062 - 0.006 * j), 0.05)
        B.mat = TOOTH  # a nail like a chisel
        d = pts[4] - pts[3]
        d /= np.linalg.norm(d)
        B.tube([pts[4] - d * 0.06, pts[4] + d * 0.12, pts[4] + d * 0.26 + [0, -0.07, -0.03]], [0.045, 0.036, 0.006], 0.02, 0.01, 6)
        B.mat = FLESH  # tendons along the back, webbing at the roots
        B.tube([(x * 0.35, 0.07, 0.0), (x * 0.8, 0.11, 0.35), tuple(pts[1] + [0, 0.05, 0.04]), tuple(pts[2] + [0, 0.045, 0])], [0.028, 0.022, 0.026, 0.012], 0.03, 0.01, 10)
        if i < 3:
            B.ell((x + 0.07, -0.0, 0.42), (0.06, 0.035, 0.12), 0.05)
    pts = chains[4]
    B.mat = BONE
    for j in range(3):
        B.cone(tuple(pts[j]), tuple(pts[j + 1]), 0.055, 0.044, 0.02)
        B.ell(tuple(pts[j + 1]), (0.058 - 0.006 * j,) * 3, 0.05)
    B.mat = TOOTH
    B.tube([pts[3], pts[3] + [0.0, -0.12, 0.09], pts[3] + [-0.03, -0.24, 0.13]], [0.048, 0.036, 0.006], 0.02, 0.01, 6)
    B.mat = FLESH
    B.ell((0.02, -0.03, 0.3), (0.2, 0.06, 0.24), 0.06)
    B.ell((0.18, -0.06, 0.25), (0.09, 0.07, 0.14), 0.06)
    flay(B, 75, 2.6, 0.7, 0.02, (FLESH, BONE))
    hide(B, 77, 0.4, band=0.05, scale=2.6)
    return B


TUSK_L = 5.4


def tusk_curve(n):
    """The tusk's centre line from its root (sculpt space, the left one): out of the cheek, round the face, forward, the point turned in."""
    L = TUSK_L
    return curve([(-0.28, -0.02, -0.16), (0.0, 0, 0), (0.17 * L, -0.02 * L, 0.13 * L), (0.255 * L, -0.1 * L, 0.36 * L), (0.24 * L, -0.19 * L, 0.6 * L), (0.13 * L, -0.225 * L, 0.84 * L)], n)


def tusk(h):
    P = tusk_curve(30)
    lo, hi = P.min(0) - 0.62, P.max(0) + 0.45
    B = Vol(tuple(lo), tuple(hi), h)
    t = np.linspace(0, 1, len(P))
    r = 0.36 * (1 - t) ** 0.8 * (1 + 0.16 * np.exp(-(((t - 0.13) / 0.09) ** 2))) + 0.012
    B.mat = BONE
    B.chain([tuple(p) for p in P], [float(v) for v in r], 0.0, 0.06)
    # growth rings and long drying cracks: along the tusk's own axis
    from scipy.spatial import cKDTree

    fine = tusk_curve(400)
    tree = cKDTree(fine)
    T = np.gradient(fine, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)

    def grain(x, y, z):
        q = np.stack([x, y, z], 1)
        _, i = tree.query(q)
        u = i / 400.0
        v = q - fine[i]
        up = np.cross(T[i], np.array([[1.0, 0, 0]]))
        up /= np.maximum(np.linalg.norm(up, axis=1, keepdims=True), 1e-6)
        si = np.cross(T[i], up)
        a = np.arctan2((v * up).sum(1), (v * si).sum(1))
        rings = 0.02 * (fbm(u * 26, a * 0.35, 0 * u, 1.0, 3, 3) - 0.5) * sstep(0.95, 0.4, u) + 0.03 * sstep(0.56, 0.62, fbm(x, y, z, 2.2, 4, 3)) * sstep(0.7, 0.2, u)
        split = (1 - sstep(0.0, 0.07, np.abs(np.sin(a * 2.0 + 1.3 * fbm(u * 9, 0 * u, 0 * u, 1.0, 5, 2) + 0.4)))) * 0.05 * sstep(0.5, 0.58, fbm(u * 7, a, 0 * u, 1.0, 6, 2)) * sstep(0.9, 0.6, u)
        groove = 0.01 * np.sin(a * 9 + 3 * fbm(x, y, z, 1.0, 7, 2))
        return rings + split + groove

    B.displace(grain, band=0.09)
    # gum and hide have crept up the root
    B.mat = FLESH
    for k in range(9):
        a = TAU * k / 9
        c = [fine[int(400 * u)] + (np.array([0, math.cos(a), 0]) + np.cross(T[int(400 * u)], [0, 1, 0]) * math.sin(a)) * (float(np.interp(u, t, r)) - 0.01) for u in (0.04, 0.1, 0.13 + 0.09 * abs(math.sin(k * 2.3)))]
        B.tube(c, [0.13, 0.09, 0.012], 0.06, 0.0, 10)
    B.displace(lambda x, y, z: sstep(0.56, 0.6, fbm(x, y, z, 3.0, 8, 3)) * 0.014, band=0.05)
    return B


# ---------------------------------------------------------------------------------------------------------------------
# THE COLUMN: a block (three kinds), the tail and its sting, a leg. Origin: the vertebra's bone; the pitch to the next block is 1.24 toward -z
# ---------------------------------------------------------------------------------------------------------------------
PITCH = 1.24


def dead_face(B, o, s, yaw, pitch=0.0, roll=0.0, jaw_open=0.3, k=0.05):
    """A skull walled into the block, unit = half its height."""
    f = Frame(o, s, pitch, yaw, roll)
    q = f.s
    E = lambda c, r, kk: B.add(f.fn(lambda x, y, z: ellipsoid(x, y, z, c, r)), *_bx(f, c, r), kk * q)
    C = lambda c, r, kk: B.cut(f.fn(lambda x, y, z: ellipsoid(x, y, z, c, r)), *_bx(f, c, r), kk * q)
    B.mat = BONE
    E((0, 0.25, -0.2), (0.74, 0.76, 0.86), k / s)
    E((0, -0.3, 0.2), (0.44, 0.42, 0.46), 0.2)
    for m in (-1, 1):
        B.cone(f.p(m * 0.28, -0.12, 0.5), f.p(m * 0.66, -0.02, 0.02), 0.09 * q, 0.07 * q, 0.1 * q)
        B.cone(f.p(m * 0.08, 0.24, 0.62), f.p(m * 0.5, 0.26, 0.45), 0.08 * q, 0.09 * q, 0.12 * q)
        C((m * 0.29, 0.04, 0.58), (0.2, 0.18, 0.3), 0.06)
        B.chain([f.p(m * 0.6, -0.2, 0.0), f.p(m * 0.5, -0.66 - 0.5 * jaw_open, 0.12), f.p(m * 0.1, -0.86 - jaw_open, 0.46)], [0.07 * q, 0.1 * q, 0.12 * q], 0.05 * q, 0.03 * q)
    C((0, -0.2, 0.68), (0.1, 0.13, 0.18), 0.04)
    B.mat = TOOTH
    for i in range(6):
        a = (i - 2.5) * 0.26
        x, z = 0.36 * math.sin(a), 0.2 + 0.42 * math.cos(a)
        B.cone(f.p(x, -0.56, z), f.p(x, -0.74, z), 0.055 * q, 0.04 * q, 0.01 * q)
        B.cone(f.p(x * 0.9, -0.72 - jaw_open, z - 0.04), f.p(x * 0.9, -0.6 - jaw_open, z - 0.02), 0.05 * q, 0.04 * q, 0.01 * q)


def _bx(f, c, r):
    o = f.p(*c)
    m = max(r) * f.s
    return [v - m for v in o], [v + m for v in o]


def dead_hand(B, o, s, yaw, pitch, roll=0.0):
    f = Frame(o, s, pitch, yaw, roll)
    B.mat = BONE
    B.cone(f.p(0, 0, -1.4), f.p(0, 0, 0.0), 0.16 * s, 0.13 * s, 0.03)
    for i in range(4):
        x = (i - 1.5) * 0.22
        p = [(x * 0.4, 0, 0.0), (x, 0.03, 0.75), (x * 1.25, -0.04, 1.2), (x * 1.35, -0.22, 1.52)]
        B.chain([f.p(*q) for q in p], [0.08 * s, 0.075 * s, 0.065 * s, 0.045 * s], 0.02 * s, 0.02 * s)
        for q in p[1:3]:
            B.ell(f.p(*q), (0.1 * s,) * 3, 0.03 * s)
    B.chain([f.p(0.12, 0, 0.1), f.p(0.45, -0.05, 0.5), f.p(0.6, -0.12, 0.9)], [0.08 * s, 0.07 * s, 0.05 * s], 0.02 * s, 0.02 * s)



def crest(B, kind, seed):
    """The back: the spine has grown out through the skin. Long crooked processes that lean to the tail, torn skin still hung between them."""
    rng = np.random.RandomState(seed)
    # (z at the root, x at the root, height, lean back, lean sideways)
    spec = {
        0: ((0.3, 0.02, 1.15, 0.55, 0.12), (-0.05, -0.03, 1.75, 0.75, -0.1), (-0.4, 0.03, 0.85, 0.5, 0.2)),
        1: ((0.28, -0.04, 0.75, 0.4, -0.28), (-0.08, 0.02, 1.3, 0.7, 0.16), (-0.42, 0.0, 1.55, 0.65, -0.05)),
        2: ((0.26, 0.0, 1.5, 0.8, -0.16), (-0.12, 0.05, 0.6, 0.35, 0.35), (-0.44, -0.02, 1.2, 0.5, 0.1)),
    }[kind]
    tips = []
    for i, (z, x, H, back, sidew) in enumerate(spec):
        a = np.array([x, 0.72, z])
        b = a + [sidew * 0.15, H * 0.45, -back * 0.16]
        c = a + [sidew * 0.6 + rng.normal(0, 0.03), H * 0.82, -back * 0.62]
        d = a + [sidew + rng.normal(0, 0.05), H * 1.02, -back * 1.15]
        q = 0.1 + 0.035 * H
        B.mat = BONE
        snapped = (kind, i) in ((0, 2), (2, 1))
        B.tube([a, b, c, d], [q * 1.35, q * 0.9, q * 0.62, q * (0.4 if snapped else 0.06)], 0.06, 0.03, 16)
        for m in (-1, 1):  # the vertebra's wings, breaking the skin on either side
            B.tube([a + [0, 0.05, 0], a + [m * 0.28, 0.16, -0.04], a + [m * (0.46 + 0.08 * rng.rand()), 0.1 + 0.16 * rng.rand(), -0.16]], [q, q * 0.72, q * 0.25], 0.06, 0.02, 8)
        B.mat = FLESH
        B.ell(tuple(a + [0, 0.06, 0]), (q * 1.9, q * 1.4, q * 1.7), 0.14)
        tips.append((a, c))
    # the web between them, rotted through
    (a0, c0), (a1, c1), (a2, c2) = tips

    def web(x, y, z):
        d = np.full(np.broadcast(x, y, z).shape, 1.0, F)
        for (a, c), (b, e) in ((tips[0], tips[1]), (tips[1], tips[2])):
            u = np.clip((a[2] - z - (y - 0.72) * 0.35) / max(a[2] - b[2], 0.05), -0.2, 1.2)
            top = (c[1] + (e[1] - c[1]) * u) - 0.62 * np.sin(np.clip(u, 0, 1) * math.pi) ** 0.7 * (0.55 * (min(c[1], e[1]) - 0.7) + 0.2)
            bx = a[0] + (b[0] - a[0]) * u + 0.05 * np.sin(z * 9 + y * 5) + (c[0] - a[0]) * np.clip((y - 0.72) / max(c[1] - 0.72, 0.1), 0, 1)
            hole = 0.12 * sstep(0.53, 0.6, fbm(x * 0.3, y, z, 2.6, seed + 7, 3))
            q = np.maximum(np.abs(x - bx) - 0.02 + hole, np.maximum(y - top, np.maximum(-u, u - 1) * 0.3))
            d = np.minimum(d, q)
        return d * 0.7

    B.mat = SKIN
    B.add(web, (-0.45, 0.66, -1.35), (0.45, 2.4, 0.5), 0.05)


def segment(kind, h):
    """A length of the body: a man's ribcage grown too wide, its spine through the skin, the ones it has taken still pressed into its sides."""
    B = Vol((-1.42, -1.42, -1.3), (1.42, 2.75, 0.82), h)
    seed = 100 + 20 * kind
    rng = np.random.RandomState(seed)
    # the meat: a barrel that sags, not the same on both sides
    B.mat = FLESH
    sag = (0.06, -0.05, 0.03)[kind]

    def core(x, y, z):
        w = fbm(x, y, z, 1.1, seed + 1, 2) - 0.5
        a = np.arctan2(x, y)
        d = ellipsoid(x - sag, y, z, (0, 0.04, 0.0), (0.92, 0.83, 0.66))
        belly = ellipsoid(x + sag, y, z, (0, -0.42, 0.05), (0.62, 0.5, 0.5))
        d = smin(d, belly, 0.2)
        return d + 0.16 * w + 0.02 * np.sin(a * 13 + 5 * w) * sstep(0.2, -0.5, z)

    B.add(core, (-1.15, -1.1, -0.85), (1.15, 1.05, 0.8))
    # ribs: uneven, some of them snapped, their ends loose under the belly
    snap = {0: ((1, 1), (-1, 3)), 1: ((-1, 0), (-1, 1), (1, 3)), 2: ((1, 2), (-1, 0))}[kind]
    B.mat = BONE
    for m in (-1, 1):
        for i in range(5):
            z = 0.47 - 0.245 * i + rng.uniform(-0.03, 0.03)
            f = 1 - 0.09 * (i - 1.5) ** 2 / 2
            dz = 0.12 + 0.05 * i
            p = [(m * 0.12, 0.86, z), (m * 0.62 * f, 0.88 * f, z + 0.03), (m * 1.04 * f, 0.46, z - dz * 0.3), (m * 1.12 * f, -0.1, z - dz * 0.6), (m * 0.96 * f, -0.64, z - dz * 0.75), (m * (0.5 + 0.1 * rng.rand()), -0.98 - 0.06 * rng.rand(), z - dz * 0.5)]
            p = [tuple(np.array(v) + rng.normal(0, 0.018, 3) + [sag * 0.6, 0, 0]) for v in p]
            q = rng.uniform(0.9, 1.15)
            r = [0.075 * q, 0.088 * q, 0.08 * q, 0.074 * q, 0.062 * q, 0.03]
            if (m, i) in snap:
                e = np.array(p[2]) * 0.55 + np.array(p[3]) * 0.45 + [m * 0.2, 0.03, 0.03]
                B.tube(p[:3] + [tuple(e)], r[:3] + [0.03], 0.03, 0.0, 18)
                B.tube([tuple(np.array(p[3]) + [m * 0.05, -0.05, 0]), p[4], p[5]], [0.045, r[4], r[5]], 0.03, 0.0, 14)
            else:
                B.tube(p, r, 0.03, 0.0, 26)
    # the ones it has taken: faces and hands that press out from inside
    if kind == 0:
        dead_face(B, (0.74, 0.44, 0.14), 0.45, 1.15, -0.35, 0.15, 0.55)
        dead_face(B, (-0.8, -0.4, 0.08), 0.42, -1.35, 0.3, -0.35, 0.35)
        dead_hand(B, (-0.94, 0.42, 0.16), 0.3, -1.35, 0.35, 0.3)
    elif kind == 1:
        dead_face(B, (-0.72, 0.46, 0.06), 0.47, -1.1, -0.35, -0.2, 0.7)
        dead_face(B, (0.82, -0.42, 0.12), 0.4, 1.4, 0.35, 0.4, 0.4)
        dead_hand(B, (0.98, 0.3, -0.06), 0.28, 1.5, 0.5, -0.4)
    else:
        dead_face(B, (0.74, 0.46, 0.14), 0.42, 1.0, -0.4, -0.25, 0.6)
        dead_face(B, (-0.82, -0.3, 0.16), 0.38, -1.3, 0.2, 0.2, 0.5)
        dead_face(B, (-0.68, -0.7, -0.14), 0.31, -1.55, 0.6, -0.4, 0.3)
        dead_hand(B, (-0.9, 0.5, 0.0), 0.27, -1.2, 0.6, 0.0)
    # what ties it to the next length: a waist of muscle, cords along the flanks and under the belly
    B.mat = FLESH
    B.add(lambda x, y, z: smax(ellipsoid(x, y, z, (0, -0.02, -0.62), (0.8, 0.76, 0.5)), -0.42 - (z + 0.62), 0.05) + 0.05 * np.sin(np.arctan2(x, y) * 13 + 3 * fbm(x, y, z, 1.5, seed + 9, 2)), (-0.95, -0.95, -1.15), (0.95, 0.95, -0.05), 0.14)
    for i, (x, y, r) in enumerate(((0.6, 0.6, 0.11), (-0.64, 0.53, 0.12), (0.8, -0.02, 0.1), (-0.78, -0.1, 0.11), (0.42, -0.8, 0.14), (-0.38, -0.82, 0.15), (0.05, -0.9, 0.13), (0.2, 0.78, 0.1), (-0.26, 0.76, 0.09))):
        B.tube([(x * 0.9, y * 0.9, 0.38), (x * 1.04, y * 1.04, -0.15), (x * 0.95, y * 0.95, -0.62), (x, y, -1.2)], [r * 0.5, r, r * 0.8, r * 0.55], 0.08, 0.03, 12)
    # hips: a swelling the leg comes out of
    for m in (-1, 1):
        B.ell((m * 0.92, 0.15, 0.0), (0.3, 0.34, 0.36), 0.16)
        for a in range(5):
            t = a * TAU / 5 + 0.4
            B.tube([(m * 0.72, 0.15 + 0.5 * math.cos(t), 0.5 * math.sin(t)), (m * 1.0, 0.15 + 0.28 * math.cos(t), 0.28 * math.sin(t)), (m * 1.14, 0.15 + 0.12 * math.cos(t), 0.12 * math.sin(t))], [0.05, 0.1, 0.05], 0.06, 0.0, 8)
    # the skin, what is left of it: drawn tight over ribs and faces, gone in places
    flay(B, seed + 21, 1.25, (0.62, 0.5, 0.56)[kind], 0.034, (FLESH, BONE))
    hide(B, seed + 23, 0.75, band=0.08, scale=1.3)
    B.displace(lambda x, y, z: 0.012 * np.sin(np.arctan2(x, y) * 60 + 8 * fbm(x, y, z, 1.6, seed + 12, 2)), (-1.4, -1.4, -1.3), (1.4, 1.1, 0.8), 0.05, FLESH)
    crest(B, kind, seed + 11)
    # rags of it hang under the belly
    B.mat = SKIN
    for i in range(5):
        x, z = rng.uniform(-0.7, 0.7), rng.uniform(-0.5, 0.4)
        L = rng.uniform(0.12, 0.34)
        y = -0.85 + 0.35 * x * x
        B.tube([(x, y, z), (x + rng.normal(0, 0.04), max(y - L * 0.6, -1.36), z + 0.03), (x + rng.normal(0, 0.06), max(y - L, -1.4), z)], [0.1, 0.05, 0.01], 0.08, 0.0, 8)
    return B


def sting_curve(n):
    L = 9.0
    return curve([(0, 0, 0.5), (0, 0, 0.0), (0, 0.05 * L, -0.25 * L), (0, 0.13 * L, -0.5 * L), (0, 0.28 * L, -0.72 * L), (0, 0.52 * L, -0.84 * L)], n)


def sting(h):
    """The tail's end: a last knot of meat, vertebrae that shrink, a venom bulb and a needle of bone (origin: the tail bone)."""
    P = sting_curve(60)
    B = Vol((-1.1, -1.05, float(P[:, 2].min()) - 0.4), (1.1, float(P[:, 1].max()) + 0.4, 1.35), h)
    t = np.linspace(0, 1, 61)
    r = np.interp(t, [0, 0.12, 0.3, 0.5, 0.6, 0.68, 0.76, 0.86, 1], [0.74, 0.68, 0.46, 0.36, 0.4, 0.42, 0.26, 0.12, 0.01])
    B.mat = FLESH
    B.ell((0.0, 0.0, 0.66), (0.84, 0.78, 0.6), 0.0)
    B.chain([tuple(p) for p in P[:47]], [float(v) * 0.82 for v in r[:47]], 0.1, 0.06)
    for i in range(6):
        a = TAU * i / 6
        c = [tuple(P[j] + np.array([math.cos(a) * r[j] * 0.8, math.sin(a) * r[j] * 0.8, 0])) for j in range(0, 40, 4)]
        B.chain(c, [0.09 - 0.005 * j for j in range(len(c))], 0.05, 0.04)
    B.mat = BONE
    # vertebrae: a collar, a spine that points back over the needle, two stubs
    for j in range(5, 40, 5):
        p, q = P[j], r[j]
        d = P[j + 1] - P[j - 1]
        d /= np.linalg.norm(d)
        u = np.array([1.0, 0, 0])
        v = np.cross(d, u)
        if v[1] < 0:
            v = -v
        ring = [tuple(p + (u * math.cos(k * TAU / 16) + v * math.sin(k * TAU / 16)) * q * 1.0) for k in range(17)]
        B.chain(ring, [0.16 * q + 0.05] * 17, 0.04, 0.03)
        B.tube([p + v * q * 0.9, p + v * q * 1.7 + d * 0.12, p + v * q * 2.3 + d * 0.42], [0.13 * q + 0.05, 0.1 * q + 0.03, 0.012], 0.06, 0.02, 6)
        for m in (-1, 1):
            B.tube([p + u * m * q * 0.9, p + u * m * q * 1.35 + d * 0.12, p + u * m * q * 1.6 + d * 0.3], [0.11 * q + 0.04, 0.08 * q + 0.03, 0.012], 0.06, 0.02, 6)
    B.mat = TOOTH
    B.chain([tuple(p) for p in P[44:]], [float(v) for v in r[44:]], 0.06, 0.02)
    flay(B, 215, 1.1, 0.55, 0.05, (FLESH, BONE))
    hide(B, 217, 0.9, band=0.1, scale=1.0)
    B.displace(lambda x, y, z: 0.018 * (fbm(x, y, z, 3, 211, 3) - 0.5), band=0.08)
    return B


# a leg, in the template vertebra's frame. The rig's joints (glTF): the left leg's hip, knee, ankle, toe, tip
CHAIN = {"hip": (1.0588, 0.1547, -0.0046), "knee": (2.279, 2.8826, -0.2604), "ankle": (4.5695, 1.2969, -0.1883), "toe": (4.3896, -2.5111, -0.1026), "tip": (4.2963, -3.6842, -0.0768)}
J = {k: gltf(v) for k, v in CHAIN.items()}


def _leg_box(a, b, pad):
    return tuple(np.minimum(a, b) - pad), tuple(np.maximum(a, b) + pad)


def thigh(h):
    a, b = J["hip"], J["knee"]
    lo, hi = _leg_box(a, b, 0.62)
    B = Vol(lo, hi, h)
    d = (b - a) / np.linalg.norm(b - a)
    out = np.array([-1.0, 0, 0]) - d * -d[0]
    out /= np.linalg.norm(out)
    z = np.cross(d, out)
    at = lambda t, u=0.0, w=0.0: tuple(a + (b - a) * t + out * u + z * w)
    B.mat = BONE
    B.ell(tuple(a), (0.25, 0.25, 0.25), 0.0)
    B.tube([at(0.03), at(0.45, 0.07), at(0.95)], [0.17, 0.115, 0.17], 0.06, 0.05)
    B.ell(at(1.0, 0.0, 0.1), (0.2, 0.2, 0.18), 0.1)
    B.ell(at(1.0, 0.0, -0.1), (0.2, 0.2, 0.18), 0.1)
    B.mat = FLESH
    for u, w, r, e in ((0.12, 0.08, 0.17, 0.72), (0.02, -0.15, 0.16, 0.8), (-0.12, 0.02, 0.17, 0.68), (0.13, -0.1, 0.12, 0.9), (-0.06, 0.15, 0.13, 0.86)):
        B.tube([at(0.04, u * 0.6, w * 0.6), at(0.3, u, w), at(e, u * 0.55, w * 0.55)], [r * 0.7, r, r * 0.22], 0.04, 0.03, 12)
    B.displace(lambda x, y, zz: 0.014 * np.sin(np.arctan2((x - a[0]) * out[0] + (y - a[1]) * out[1], zz - a[2]) * 14 + 6 * fbm(x, y, zz, 1.4, 41, 2)), band=0.05)
    # the kneecap has come through the skin and grown to a hook
    B.mat = BONE
    B.ell(at(1.0, 0.12), (0.2, 0.2, 0.19), 0.08)
    B.tube([at(0.98, 0.16), at(1.08, 0.25), at(1.2, 0.27)], [0.13, 0.075, 0.01], 0.06, 0.02, 8)
    B.mat = FLESH
    for k in range(6):
        t = k * TAU / 6
        B.tube([at(0.8, 0.14 * math.cos(t), 0.14 * math.sin(t)), at(0.95, 0.2 * math.cos(t), 0.2 * math.sin(t)), at(1.04, 0.16 * math.cos(t), 0.16 * math.sin(t))], [0.03, 0.055, 0.04], 0.05, 0.0, 8)
    flay(B, 142, 1.5, 0.62, 0.026, (FLESH, BONE))
    hide(B, 143, 0.6, band=0.06, scale=1.9)
    B.splat(42, 0.015, 4.0, band=0.05)
    return B


def shin(h):
    k, a, t = J["knee"], J["ankle"], J["toe"]
    lo, hi = np.minimum(np.minimum(k, a), t) - 0.5, np.maximum(np.maximum(k, a), t) + 0.5
    B = Vol(tuple(lo), tuple(hi), h)
    zz = np.array([0, 0, 1.0])
    B.mat = BONE
    # knee -> ankle: two bones with a gap between them
    B.ell(tuple(k), (0.19, 0.19, 0.22), 0.0)
    for w, r in ((0.09, 0.1), (-0.1, 0.075)):
        B.tube([k + zz * w, (k + a) / 2 + zz * w * 1.35 + [0, 0.1, 0], a + zz * w * 0.8], [r * 1.3, r, r * 1.25], 0.05, 0.03, 10)
    B.ell(tuple(a), (0.2, 0.2, 0.2), 0.08)
    # ankle -> toe: a long shank that thins to the iron
    m = (a + t) / 2 + np.array([-0.14, 0, 0])
    B.tube([a, a * 0.75 + t * 0.25 + [-0.1, 0, 0], m, t + [0, 0.35, 0]], [0.17, 0.13, 0.105, 0.12], 0.06, 0.04, 14)
    B.mat = FLESH
    for p, r in (
        ([k + zz * 0.02, (k + a) / 2 + [0.06, -0.12, 0.0], a + [0.05, -0.05, 0]], [0.13, 0.12, 0.04]),
        ([k + [0, 0.05, -0.05], (k * 0.6 + a * 0.4) + [0, 0.14, -0.02], a + [-0.06, 0.1, 0]], [0.1, 0.09, 0.035]),
        ([a + [0.1, 0.0, 0.05], (a * 0.7 + t * 0.3) + [0.05, 0, 0.06], (a * 0.35 + t * 0.65) + [-0.04, 0, 0.05]], [0.07, 0.09, 0.02]),
        ([a + [0.1, 0.0, -0.06], (a * 0.72 + t * 0.28) + [0.04, 0, -0.08], (a * 0.4 + t * 0.6) + [-0.04, 0, -0.05]], [0.06, 0.08, 0.02]),
        ([a + [-0.14, 0.05, 0], (a * 0.7 + t * 0.3) + [-0.2, 0, 0], (a * 0.3 + t * 0.7) + [-0.14, 0, 0]], [0.06, 0.05, 0.025]),
    ):
        B.tube(p, r, 0.035, 0.02, 12)
    # the ankle, the foot drawn out to a shank, the skin on it split down the front
    B.mat = FLESH
    B.tube([a * 0.3 + t * 0.7 + [-0.1, 0, 0], t + [-0.03, 0.62, 0], t + [0, 0.25, 0], t + [0, 0.02, 0]], [0.12, 0.16, 0.2, 0.17], 0.08, 0.03, 12)
    B.mat = BONE
    for q in (-1, 1):  # the ankle's knobs, a spur
        B.ell(tuple(a + zz * 0.17 * q), (0.12, 0.13, 0.09), 0.06)
    B.tube([a + [-0.1, 0.05, 0], a + [-0.3, 0.16, 0.03], a + [-0.46, 0.34, 0.02]], [0.11, 0.065, 0.01], 0.06, 0.02, 8)
    flay(B, 144, 1.5, 0.6, 0.026, (FLESH, BONE))
    hide(B, 145, 0.6, band=0.06, scale=1.9)
    B.mat = SKIN
    for u, dx, L in ((0.35, 0.1, 0.34), (0.62, -0.12, 0.26), (0.8, 0.08, 0.4)):
        p = a * (1 - u) + t * u + [dx - 0.1 * (1 - u), 0, 0.09]
        B.tube([p, p + [0.03, -L * 0.5, 0.05], p + [0.0, -L, 0.03]], [0.05, 0.04, 0.008], 0.05, 0.01, 8)
    B.splat(43, 0.015, 4.0, band=0.05)
    return B


def pick(h):
    """The foot: the toes have grown together into one long spike of nail and bone; two that did not are bent back beside it."""
    t, e = J["toe"], J["tip"]
    B = Vol(tuple(np.minimum(t, e) - 0.62), tuple(np.maximum(t, e) + 0.62), h)
    B.mat = FLESH
    B.ell(tuple(t + [0, 0.02, 0]), (0.2, 0.18, 0.2), 0.0)
    B.mat = BONE
    B.tube([t + [0, 0.05, 0], t + [-0.13, -0.4, 0], t * 0.25 + e * 0.75 + [-0.06, 0, 0], e], [0.17, 0.145, 0.085, 0.01], 0.05, 0.03, 18)
    for q, L in ((-1, 0.62), (1, 0.44)):
        B.tube([t + [0.05, 0.0, 0.1 * q], t + [0.2, -0.16, 0.18 * q], t + [0.27, -0.16 - L * 0.5, 0.24 * q], t + [0.16, -0.16 - L, 0.22 * q]], [0.1, 0.075, 0.05, 0.006], 0.05, 0.02, 12)
    B.mat = FLESH
    for k in range(7):  # the quick, where the nail grows out of the meat
        a = k * TAU / 7
        B.tube([t + [0.15 * math.cos(a), 0.08, 0.15 * math.sin(a)], t + [0.15 * math.cos(a) - 0.05, -0.16, 0.14 * math.sin(a)], t + [0.1 * math.cos(a) - 0.1, -0.3 - 0.12 * (k % 3), 0.1 * math.sin(a)]], [0.07, 0.05, 0.01], 0.05, 0.0, 8)
    flay(B, 146, 2.0, 0.45, 0.022, (FLESH,))

    def grain(x, y, z):  # a nail's long ridges, split near the point
        a = np.arctan2(z - t[2], x - t[0] + 0.08)
        n = fbm(np.cos(a) * 1.5, y * 0.35, np.sin(a) * 1.5, 4.0, 44, 3)
        return 0.05 * (n - 0.5) + 0.035 * np.clip(1 - np.abs(n - 0.5) * 14, 0, 1)

    B.displace(grain, band=0.06, only=BONE)
    return B


# name -> (function of the grid step, the step in metres)
PARTS = {
    "cowl": (cowl, 0.018),
    "doorL": (lambda h: door(1, h), 0.0115),
    "doorR": (lambda h: door(-1, h), 0.0115),
    "rowL": (lambda h: row(1, h), 0.01),
    "rowR": (lambda h: row(-1, h), 0.01),
    "jawL": (lambda h: jaw(1, h), 0.0115),
    "jawR": (lambda h: jaw(-1, h), 0.0115),
    "nimbus": (nimbus, 0.018),
    "strings": (strings, 0.009),
    "fangs": (fangs, 0.011),
    "gullet": (gullet, 0.016),
    "arm": (arm, 0.01),
    "claw": (claw, 0.0095),
    "tusk": (tusk, 0.014),
    "seg0": (lambda h: segment(0, h), 0.0125),
    "seg1": (lambda h: segment(1, h), 0.0125),
    "seg2": (lambda h: segment(2, h), 0.0125),
    "sting": (sting, 0.024),
    "thigh": (thigh, 0.0125),
    "shin": (shin, 0.0135),
    "pick": (pick, 0.01),
}
