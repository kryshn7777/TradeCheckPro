"""THE LANTERN - set pieces, stage 3: the pieces themselves (Blender 5.x / the `bpy` module).

Takes the baked models of build_props_sculpt.py and build_props_library.py and
  1. packs all their maps into one atlas (props_albedo: colour x a part of the occlusion, alpha = metal; props_nr: normal x, y, roughness),
  2. composes every kind of set piece from them (PIECES below: a dinner somebody left, an altar with its cloth, a tomb with the lid pushed aside ...),
     in three levels of detail, with the occlusion between the things of a piece (and the floor and the wall it stands at) ray-cast into its vertices,
  3. writes assets/models/set_pieces.bin (geometry), src/sim/setPieceKinds.js (sizes, what is solid, what stops light: GENERATED from the same placement).

  python3 tools/abyssal-tether-3d/build_props.py --work DIR [--only altar,...] [--no-atlas]
  python3 tools/abyssal-tether-3d/build_props.py --work DIR --loose      the single things that have a weight (LOOSE below): assets/models/loose.bin,
                                                                          src/sim/looseKinds.js; same atlas, same format, two levels of detail
Piece space (metres): back at z = 0, front toward +z, y = 0 the floor. Docs: docs/abyssal-tether-3d/plans/SET_PIECES.md
"""
import argparse
import json
import math
import os
import sys

ap = argparse.ArgumentParser()
ap.add_argument('--work', default='/opt/props/work')
ap.add_argument('--only', default='')
ap.add_argument('--no-atlas', action='store_true')
ap.add_argument('--loose', action='store_true')
ap.add_argument('--out', default='')
args = ap.parse_args()
sys.argv = sys.argv[:1]
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

here = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.join(here, '..', '..', 'public', 'abyssal-tether-3d')
OUT = args.out or args.work
ATLAS = 4096
D = math.pi / 180

# ------------------------------------------------------------------------------------------------------------- the atlas
# source: (tile size, colour multiplier, saturation): the scans come from clean studios; nothing down here is clean
TILES = {
    'tomb': (1024, 0.92, 0.9), 'column': (1024, 0.9, 0.9), 'ossuary': (512, 0.95, 0.9), 'statue': (1024, 0.62, 0.8), 'growth': (512, 0.9, 1.0), 'iron': (1024, 1.0, 1.0),
    'timber': (1024, 1.0, 1.0), 'shroud': (1024, 0.85, 0.9), 'cabinet': (512, 0.8, 0.8), 'door': (1024, 0.75, 0.75), 'banner': (512, 1.0, 1.0),
    'graves': (512, 0.9, 0.8), 'blocks': (512, 0.92, 0.9), 'bonepile': (512, 0.95, 0.9), 'skull': (512, 0.95, 0.9), 'altarcloth': (512, 1.0, 1.0), 'bell': (512, 1.0, 1.0), 'tarp': (512, 1.0, 1.0),
    'barrel': (512, 0.75, 0.7), 'crateA': (512, 0.62, 0.65), 'crateB': (512, 0.62, 0.65), 'crateC': (512, 0.75, 0.75), 'chest': (512, 0.85, 0.8), 'commode': (512, 0.8, 0.75), 'bookshelf': (512, 0.42, 0.7),
    'books': (512, 0.75, 0.7), 'gbed': (512, 0.55, 0.7), 'chair': (512, 0.8, 0.75), 'pewbench': (512, 0.42, 0.5), 'table': (512, 0.5, 0.6), 'wheelchair': (512, 0.55, 0.6), 'candelabra': (512, 0.6, 0.7),
    'chandelier': (512, 0.6, 0.7), 'boulder': (256, 0.42, 0.3), 'stove': (256, 0.5, 0.6), 'clock': (512, 0.75, 0.75), 'ctable': (512, 0.7, 0.7), 'pipes': (512, 0.5, 0.45), 'suitcase': (512, 0.6, 0.7),
    'bust': (256, 0.6, 0.7), 'ladder': (256, 0.5, 0.6), 'lion': (256, 0.8, 0.8), 'bucket': (256, 0.6, 0.65), 'pick': (256, 0.6, 0.6), 'spade': (256, 0.6, 0.7), 'vice': (256, 0.7, 0.7), 'axe': (256, 0.6, 0.6), 'lamp': (256, 0.7, 0.7),
    'basket': (256, 0.6, 0.65), 'goblets': (256, 0.6, 0.7), 'medbox': (256, 0.55, 0.6), 'stool': (256, 0.55, 0.6), 'gasmask': (256, 0.7, 0.7), 'saw': (256, 0.6, 0.7), 'crutch': (256, 0.6, 0.6), 'pot': (256, 0.6, 0.7), 'sack': (256, 0.8, 0.8), 'hammer': (256, 0.6, 0.6),
}


def folder(src):
    for q in ('sculpt', 'lib'):
        d = os.path.join(args.work, q, src)
        if os.path.exists(os.path.join(d, 'mesh.npz')):
            return d
    return None


def pack():
    """Squares of powers of two, large first, along a Z curve: they always fit."""
    pos = {}
    cur = 0  # in cells of 256
    n = ATLAS // 256
    for s in sorted(TILES, key=lambda k: (-TILES[k][0], k)):
        c = TILES[s][0] // 256
        x = y = 0
        for b in range(8):
            x |= ((cur >> (2 * b)) & 1) << b
            y |= ((cur >> (2 * b + 1)) & 1) << b
        assert x + c <= n and y + c <= n, f'the atlas is full at {s}'
        pos[s] = (x * 256, y * 256, TILES[s][0])
        cur += c * c
    print(f'atlas: {cur} of {n * n} cells used')
    return pos


POS = pack()


def write_atlas():
    from PIL import Image
    A = np.zeros((ATLAS, ATLAS, 4), np.uint8)
    B = np.zeros((ATLAS, ATLAS, 3), np.uint8)
    A[..., :3] = 60
    B[...] = (128, 128, 200)
    for s, (x, y, n) in POS.items():
        d = folder(s)
        if not d:
            print('  no map yet:', s)
            continue
        im = {k: np.asarray(Image.open(os.path.join(d, k + '.png')).convert('RGB').resize((n, n), Image.LANCZOS), np.float32) / 255 for k in ('diff', 'nor', 'arm')}
        _, mul, sat = TILES[s]
        lin = im['diff'] ** 2.2
        g = lin.mean(-1, keepdims=True)
        lin = (g + (lin - g) * sat) * mul
        ao = im['arm'][..., :1]
        lin = lin * (0.38 + 0.62 * ao) * np.array([1.0, 0.985, 0.95])
        A[y:y + n, x:x + n, :3] = np.clip(lin, 0, 1) ** (1 / 2.2) * 255 + 0.5
        A[y:y + n, x:x + n, 3] = im['arm'][..., 2] * 255
        N = im['nor'] * 2 - 1
        N /= np.maximum(np.linalg.norm(N, axis=-1, keepdims=True), 1e-4)
        B[y:y + n, x:x + n, 0] = (N[..., 0] * 0.5 + 0.5) * 255 + 0.5
        B[y:y + n, x:x + n, 1] = (N[..., 1] * 0.5 + 0.5) * 255 + 0.5
        # what is metal is duller than in the studio, and nothing is a mirror
        r = im['arm'][..., 1]
        B[y:y + n, x:x + n, 2] = np.clip(np.maximum(r, 0.24) + 0.08 * im['arm'][..., 2], 0, 1) * 255 + 0.5
    os.makedirs(OUT, exist_ok=True)
    Image.fromarray(A).save(os.path.join(OUT, 'props_albedo.png'))
    Image.fromarray(B).save(os.path.join(OUT, 'props_nr.png'))
    print('atlas written')


# ------------------------------------------------------------------------------------------------------------ the models
_SRC, _LOD = {}, {}


def source(src, part):
    """Triangles of one baked part in piece space (x, y up, z front): pos, nor, uv (atlas)."""
    k = (src, part)
    if k not in _SRC:
        z = np.load(os.path.join(folder(src), 'mesh.npz'))
        parts = sorted({q.split('|')[0] for q in z.files})
        p = part or parts[0]
        P, N, U = z[f'{p}|pos'], z[f'{p}|nor'], z[f'{p}|uv']
        x, y, n = POS[src]
        U = np.stack([(U[:, 0] * n + x) / ATLAS, ((1 - U[:, 1]) * n + y) / ATLAS], 1)
        sw = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1).astype(np.float64)
        P, N = sw(P), sw(N)
        if src == 'growth':  # what lies inside the wall and the floor is nobody's to see
            T = P.reshape(-1, 3, 3)
            ok = np.repeat(~((T[:, :, 2].max(1) < 0.012) | (T[:, :, 1].max(1) < 0.012)), 3)
            P, N, U = P[ok], N[ok], U[ok]
        _SRC[k] = (P, N, U.astype(np.float64))
    return _SRC[k]


def lod(src, part, tris):
    P, N, U = source(src, part)
    n = len(P) // 3
    if tris >= n * 0.92:
        return P, N, U
    tris = max(4, int(round(tris / 4) * 4))
    k = (src, part, tris)
    if k in _LOD:
        return _LOD[k]
    key = np.round(P, 5)
    V, inv = np.unique(key, axis=0, return_inverse=True)
    F = inv.reshape(-1, 3)
    ok = (F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])
    me = bpy.data.meshes.new('l')
    me.from_pydata(V.tolist(), [], F[ok].tolist())
    uv = me.uv_layers.new(name='uv')
    uv.data.foreach_set('uv', U.reshape(-1, 3, 2)[ok].astype(np.float32).ravel())
    me.validate()
    ob = bpy.data.objects.new('l', me)
    bpy.context.scene.collection.objects.link(ob)
    m = ob.modifiers.new('d', 'DECIMATE')
    m.ratio = tris / max(1, len(me.polygons))
    m.use_collapse_triangulate = True
    m2 = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    # a mesh whose edges are not clean resists the decimator: weld it coarser until it gives way
    ext = float((V.max(0) - V.min(0)).max())
    for e in (0.004, 0.01, 0.02, 0.035, 0.05):
        if len(m2.polygons) <= tris * 1.25:
            break
        ob.modifiers.clear()
        ob.modifiers.new('w', 'WELD').merge_threshold = ext * e
        bpy.data.meshes.remove(m2)
        m2 = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        m = ob.modifiers.new('d', 'DECIMATE')
        m.ratio = min(1.0, tris / max(1, len(m2.polygons)))
        m.use_collapse_triangulate = True
        bpy.data.meshes.remove(m2)
        m2 = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    for p in m2.polygons:
        p.use_smooth = True
    m2.set_sharp_from_angle(angle=60 * D)
    m2.calc_loop_triangles()
    T = np.empty(len(m2.loop_triangles) * 3, np.int32)
    m2.loop_triangles.foreach_get('loops', T)
    L = np.empty(len(m2.loops), np.int32)
    m2.loops.foreach_get('vertex_index', L)
    Q = np.empty(len(m2.vertices) * 3, np.float32)
    m2.vertices.foreach_get('co', Q)
    C = np.empty(len(m2.loops) * 3, np.float32)
    m2.corner_normals.foreach_get('vector', C)
    W = np.empty(len(m2.loops) * 2, np.float32)
    m2.uv_layers[0].data.foreach_get('uv', W)
    r = (Q.reshape(-1, 3)[L][T].astype(np.float64), C.reshape(-1, 3)[T].astype(np.float64), W.reshape(-1, 2)[T].astype(np.float64))
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
    bpy.data.meshes.remove(m2)
    _LOD[k] = r
    return r


def rotm(rx, ry, rz):
    a, b, c = rx * D, ry * D, rz * D
    X = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])
    Y = np.array([[math.cos(b), 0, math.sin(b)], [0, 1, 0], [-math.sin(b), 0, math.cos(b)]])
    Z = np.array([[math.cos(c), -math.sin(c), 0], [math.sin(c), math.cos(c), 0], [0, 0, 1]])
    return Y @ Z @ X


# a flame / a bed of embers: little closed shapes that only shine (their corner of the atlas does not matter)
def flame_mesh(h):
    r = h * 0.2
    V = np.array([(0, 0, 0), (r, h * 0.3, 0), (0, h * 0.3, r), (-r, h * 0.3, 0), (0, h * 0.3, -r), (0, h, 0)], float)
    F = np.array([(0, 1, 2), (0, 2, 3), (0, 3, 4), (0, 4, 1), (5, 2, 1), (5, 3, 2), (5, 4, 3), (5, 1, 4)])
    P = V[F].reshape(-1, 3)
    N = np.repeat(np.cross(P[1::3] - P[::3], P[2::3] - P[::3]), 3, 0)
    return P, N / np.linalg.norm(N, axis=1, keepdims=True), np.full((len(P), 2), 0.001)


class Piece:
    def __init__(self, at='free', lift=0.0):
        self.at, self.lift = at, lift
        self.items, self.solids, self.casts, self.lights = [], [], [], []

    def put(self, src, part=None, x=0, z=0, y=0, ry=0, rx=0, rz=0, s=1.0, solid=False, cast=None, top=None, back=None, tint=1.0, keep=1.0, glow=0.0):
        """y: the height of its lowest point (top: of its highest); back: the z its rear touches; keep: how much of the triangle budget it deserves."""
        if folder(src) is None:
            print(f'  {src} is not baked yet: left out')
            return self
        s = np.array(s if isinstance(s, (tuple, list)) else (s, s, s), float)
        P, N, U = source(src, part)
        R = rotm(rx, ry, rz)
        Q = (P * s) @ R.T
        if rx or rz:  # laid over: x, z are the middle of what it takes up, not the model's own foot
            x -= (Q[:, 0].min() + Q[:, 0].max()) / 2
            z -= (Q[:, 2].min() + Q[:, 2].max()) / 2
        o = np.array([x, (top - Q[:, 1].max()) if top is not None else y - Q[:, 1].min(), z if back is None else back - Q[:, 2].min()])
        self.items.append((src, part, s, R, o, tint, len(P) // 3, keep, float(np.linalg.norm(Q.max(0) - Q.min(0))), glow))
        lo, hi = (Q + o).min(0), (Q + o).max(0)
        b = [lo[0] + 0.02, lo[1], lo[2] + 0.02, hi[0] - 0.02, hi[1] - 0.01, hi[2] - 0.02]
        if solid:
            self.solids.append(list(b))
        if cast or (cast is None and solid):
            self.casts.append(list(b))
        self.last = (lo, hi)
        return self

    def solid(self, *b):
        self.solids.append(list(b))
        self.casts.append(list(b))
        return self

    def cast(self, *b):
        self.casts.append(list(b))
        return self

    def settle(self):
        """Its rear at z = 0 and its middle at x = 0, whatever sticks out where."""
        P = np.concatenate([(source(i[0], i[1])[0] * i[2]) @ i[3].T + i[4] for i in self.items if i[0] != 'flame'])
        dz = -min(0.0, float(P[:, 2].min())) if self.at in ('wall', 'face') else -float(P[:, 2].min())
        dx = -float(P[:, 0].min() + P[:, 0].max()) / 2 if self.at != 'under' else 0.0
        for i in self.items:
            i[4][0] += dx
            i[4][2] += dz
        for L in (self.solids, self.casts):
            for b in {id(b): b for b in L}.values():
                b[0] += dx
                b[3] += dx
                b[2] += dz
                b[5] += dz
        for b in self.lights:
            b[0] += dx
            b[2] += dz

    def flame(self, x, y, z, h=0.05):
        self.items.append(('flame', None, np.array([h, h, h]), np.eye(3), np.array([x, y, z], float), 1.0, 8, 1.0, 9.0, 1.0))
        return self

    def light(self, x, y, z, power=1.0):
        """A place that glows for the baked light (candle flames, embers)."""
        self.lights.append([x, y, z, power])
        return self

    def build(self, target):
        """All triangles at a budget: pos, nor, uv, tint, glow, item."""
        tot = sum(i[6] * i[7] for i in self.items)
        r = min(1.0, target / tot)
        cut = 0.0 if r > 0.6 else 0.13 if r > 0.18 else 0.34
        out = []
        for j, (src, part, s, R, o, tint, n, keep, size, g) in enumerate(self.items):
            if size < cut or (src == 'flame' and r < 0.12):
                continue
            if src == 'flame':
                P, N, U = flame_mesh(1.0)
            else:
                P, N, U = lod(src, part, max(n * r * keep, min(n, 180 if r > 0.45 else 36 if r > 0.13 else 10)))
            P = (P * s) @ R.T + o
            N = (N / s) @ R.T
            N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
            if np.prod(s) < 0:  # mirrored: the triangles turn over
                k = np.arange(len(P)).reshape(-1, 3)[:, [0, 2, 1]].ravel()
                P, N, U = P[k], N[k], U[k]
            out.append((P, N, U, np.full(len(P), tint), np.full(len(P), g), np.full(len(P), j)))
        return [np.concatenate(a) for a in zip(*out)]


# ------------------------------------------------------------------------------------------------------------ the pieces
PIECES = {}


def piece(name, at='free', lift=0.0):
    def deco(f):
        PIECES[name] = (f, at, lift)
        return f
    return deco


def stand(p, x, z, s=1.0, ry=0, lit=(0, 2, 4), y=0.0):
    """The wrought-iron candle stand with its candles."""
    p.put('iron', 'stand', x, z, y, ry=ry, s=s)
    lo = p.last[0]
    p.items.append(('iron', 'standwax', np.array([s] * 3, float), rotm(0, ry, 0), np.array([x, y + 1.41 * s, z]), 1.0, 140, 1.0, 0.8, 0.0))
    W = source('iron', 'standwax')[0]
    p.items[-1][4][1] = y - source('iron', 'stand')[0][:, 1].min() * s  # the wax was modelled in place
    H = [(0, 0, 0.26 + 1.46)] + [(math.cos(k * math.pi / 3 + 0.2) * 0.24, math.sin(k * math.pi / 3 + 0.2) * 0.24, 1.425 + (0.17, 0.1, 0.21, 0.13, 0.06, 0.18)[k]) for k in range(6)]
    R = rotm(0, ry, 0)
    for k in lit:
        a = R @ (np.array([H[k][0], H[k][2] + 0.008, -H[k][1]]) * s)
        p.flame(x + a[0], y + a[1], z + a[2], 0.055)
    if lit:
        p.light(x, y + 1.72 * s, z, 0.5 + 0.17 * len(lit))
    return lo, W


def loose(p, x, z, y=0.0, s=1.0, ry=0, lit=(0, 2)):
    """A clump of candles burnt into their own wax."""
    p.put('iron', 'candles', x, z, y, ry=ry, s=s)
    H = ((0, 0, 0.24), (0.085, 0.02, 0.15), (-0.07, 0.05, 0.18), (0.02, -0.085, 0.09), (-0.09, -0.05, 0.06))
    R = rotm(0, ry, 0)
    for k in lit:
        a = R @ (np.array([H[k][0], H[k][2] + 0.012, -H[k][1]]) * s)
        p.flame(x + a[0], y + a[1], z + a[2], 0.05)
    if lit:
        p.light(x, y + 0.3 * s, z, 0.3 + 0.15 * len(lit))


def silver(p, part, x, z, y, s=1.0, ry=0, lit=0):
    """One of the brass candlesticks; `lit` of its candles still burn."""
    p.put('candelabra', part, x, z, y, ry=ry, s=s, keep=1.2)
    if lit:
        P = source('candelabra', part)[0]
        R = rotm(0, ry, 0)
        top = []
        for i in np.argsort(-P[:, 1]):
            q = P[i]
            if all(np.hypot(q[0] - t[0], q[2] - t[2]) > 0.05 for t in top):
                top.append(q)
            if len(top) >= lit:
                break
        for q in top:
            a = R @ (q * s)
            p.flame(x + a[0], y + a[1] + 0.004, z + a[2], 0.05)
        p.light(x, y + P[:, 1].max() * s + 0.06, z, 0.35 + 0.12 * lit)


def embers(p, x, y, z, r, power=1.2):
    """Coal in a brazier: lumps, some of them still alive."""
    rng = np.random.default_rng(int(abs(x) * 100 + r * 1000))
    for k in range(7):
        a = k * 0.9
        q = r * (0.2 + 0.6 * ((k * 5) % 7) / 7)
        p.put('blocks', 'lump', x + math.cos(a) * q, z + math.sin(a) * q, y - 0.03 + 0.02 * (k % 3), ry=k * 67, rx=k * 31, s=0.42 * r / 0.3, tint=0.16, glow=0.28)
    for k in range(6):
        a = k * 1.1 + 0.4
        q = r * rng.uniform(0.1, 0.7)
        p.flame(x + math.cos(a) * q, y + 0.03, z + math.sin(a) * q, 0.035 + 0.05 * rng.uniform())
    p.light(x, y + 0.18, z, power)


@piece('crates', 'wall')
def _(p):
    p.put('crateC', None, -0.28, back=0.04, solid=True).put('crateC', None, 0.12, z=0.86, ry=4, solid=True)
    p.put('crateB', None, -0.2, y=0.455, back=0.06, ry=92, solid=True).put('crateA', None, -0.3, y=0.915, back=0.1, ry=-6)
    p.put('sack', None, 0.72, 0.42, ry=20, s=1.05).put('sack', None, 0.7, 0.4, y=0.16, ry=74)
    p.put('lamp', None, 0.32, 0.86, y=0.46, ry=30, s=1.25).put('axe', None, -0.42, 0.95, y=0.455, ry=60, rx=90)


@piece('crates2', 'wall')
def _(p):
    p.put('crateB', None, -0.5, back=0.05, ry=90, solid=True).put('crateB', None, -0.42, back=0.07, y=0.455, ry=86).put('crateA', None, 0.52, back=0.05, solid=True).put('crateA', None, 0.48, back=0.06, y=0.35, ry=8)
    p.put('crateA', None, 0.5, 0.78, ry=-24, solid=True).put('bucket', None, -0.75, 0.82).put('sack', None, -0.18, 0.86, ry=100)
    p.put('timber', 'split', 0.1, 0.5, y=0.7, ry=24, rz=-18).put('hammer', None, 0.5, 0.75, y=0.35, rx=90)


@piece('barrels', 'wall')
def _(p):
    p.put('barrel', None, -0.52, 0.42, ry=20, solid=True).put('barrel', None, 0.28, 0.4, ry=130, solid=True).put('barrel', None, -0.12, 1.02, rx=90, ry=78, solid=True)
    p.put('bucket', None, 0.66, 0.98).put('barrel', None, -0.14, 0.4, y=0.86, ry=80, s=0.98).put('blocks', 'lump', -0.66, 1.05, ry=40, s=0.7)


@piece('barrels2', 'wall')
def _(p):
    p.put('stove', None, -0.56, 0.36, solid=True).put('barrel', None, 0.16, 0.42, ry=70, solid=True).put('stove', None, 0.7, 0.88, rx=90, ry=25, solid=True)
    p.put('sack', None, -0.42, 0.95, ry=12).put('bucket', None, 0.16, 0.42, y=0.86, ry=40).put('pipes', 'p1', -0.1, 1.18, rz=90, ry=6)


@piece('tarp', 'wall')
def _(p):
    p.put('tarp', None, 0, back=0.02).solid(-0.85, 0, 0.2, 0.8, 0.8, 1.35)
    p.put('timber', 'board1', 0.1, 1.95, ry=8, s=(0.75, 1, 1)).put('crateA', None, 1.02, 1.72, ry=-30)


def boards(src, least=0.12):
    """The heights of the flat tops of a model (its shelves)."""
    P, _, _ = source(src, None)
    a, b, c = P[::3], P[1::3], P[2::3]
    n = np.cross(b - a, c - a)
    A = np.linalg.norm(n, axis=1) / 2
    up = n[:, 1] / np.maximum(A * 2, 1e-9) > 0.9
    y = (a + b + c)[:, 1] / 3
    out = []
    for h in np.arange(0, P[:, 1].max(), 0.02):
        k = up & (np.abs(y - h) < 0.03)
        if A[k].sum() > least and (not out or h - out[-1] > 0.12):
            out.append(float(np.average(y[k], weights=A[k])))
    return out


@piece('shelf', 'wall')
def _(p):
    p.put('bookshelf', None, 0, back=0.0, solid=True)
    H = boards('bookshelf')
    p.put('books', 'row', -0.36, 0.3, H[1]).put('books', 'row', 0.2, 0.3, H[2], ry=2).put('books', 'one', 0.5, 0.34, H[1], rz=90).put('books', 'row', -0.3, 0.3, H[4]).put('books', 'two', 0.4, 0.3, H[4], rz=90, ry=20)
    p.put('skull', 'skull1', 0.42, 0.34, H[3], ry=-15).put('pot', None, -0.42, 0.3, H[3], s=0.8).put('basket', None, -0.3, 0.32, H[2], s=0.9).put('medbox', None, 0.2, 0.32, H[0]).put('books', 'row', -0.2, 0.32, H[-1], ry=8)


@piece('shelf2', 'wall')
def _(p):
    p.put('bookshelf', None, 0, back=0.0, solid=True)
    H = boards('bookshelf')
    p.put('skull', 'skull2', -0.4, 0.34, H[4], ry=10).put('skull', 'skull1', -0.12, 0.36, H[4], ry=-8).put('skull', 'skull1', 0.2, 0.34, H[4], ry=22).put('skull', 'skull2', 0.45, 0.35, H[4])
    p.put('books', 'row', 0.3, 0.3, H[2]).put('gasmask', None, -0.3, 0.34, H[1], rz=90, s=0.8).put('sack', None, 0.24, 0.32, H[0], ry=90, s=0.8).put('goblets', 'a', -0.3, 0.32, H[3]).put('goblets', 'b', 0.02, 0.3, H[3]).put('bust', None, 0.4, 0.3, H[1], s=0.42)


@piece('trunks', 'wall')
def _(p):
    p.put('chest', None, -0.36, back=0.06, solid=True).put('suitcase', 'a', 0.52, 0.36, ry=12, s=1.1, solid=True).put('suitcase', 'b', -0.34, 0.36, y=0.6, ry=8)
    p.put('gasmask', None, 0.36, 0.78, rz=84, ry=30).put('crutch', 'a', 0.86, 0.12, rx=-6, rz=-6).put('lamp', None, -0.7, 0.72, ry=50, s=1.2)


@piece('trunks2', 'wall')
def _(p):
    p.put('chest', None, 0.3, back=0.06, solid=True).put('crateC', None, -0.42, 0.82, ry=-14, solid=True).put('basket', None, 0.32, 0.36, y=0.6).put('suitcase', 'a', -0.55, 0.3, rx=-10, solid=True)
    p.put('books', 'row', -0.45, 0.8, y=0.455, ry=30).put('skull', 'skull1', -0.12, 0.72, y=0.455, ry=-20)


@piece('rack', 'wall')
def _(p):
    for x in (-0.85, 0.85):
        p.put('timber', 'pole', x, back=0.02, s=(1, 0.86, 1), cast=True)
    p.put('timber', 'board0', 0, back=0.03, y=1.45, rx=90, s=(0.8, 1, 1), cast=True).put('timber', 'board1', 0, back=0.03, y=0.55, rx=90, s=(0.8, 1, 1))
    p.put('pick', None, -0.62, 0.26, rx=-9, ry=6, rz=4).put('spade', None, -0.3, 0.24, rx=-9, s=1.25, rz=-3).put('pick', None, 0.62, 0.26, rx=-9, rz=-5).put('saw', None, 0.18, 0.12, y=1.02, ry=90).put('axe', None, 0.36, 0.2, y=0.9, rx=8, ry=80)
    p.put('hammer', None, 0.0, 0.14, y=1.2).put('bucket', None, 0.15, 0.3).solid(-0.9, 0, 0, 0.9, 2.0, 0.2)


@piece('winch')
def _(p):
    for x in (-0.72, 0.72):
        p.put('timber', 'beam', x, 0.2, rx=20, s=(0.8, 0.46, 0.8)).put('timber', 'beam', x, 1.06, rx=-20, s=(0.8, 0.46, 0.8)).put('timber', 'beam', x, 0.63, y=0.0, rx=90, s=(0.8, 0.42, 0.7))
    p.put('timber', 'beam', 0, 0.63, y=0.98, rz=90, s=(1.5, 0.52, 1.5), cast=True).put('timber', 'pole', 0, 0.63, y=1.08, rz=90, s=(0.6, 0.82, 0.6))
    for k in range(9):
        p.put('iron', 'chain', -0.36 + k * 0.09, 0.63 + (0.17 if k % 2 else -0.17), y=0.86, rx=8 if k % 2 else -8, s=0.62)
    for a in (0, 90):
        p.put('timber', 'pole', 0.93, 0.63, y=1.13 - (0.38 if a == 0 else 0.03), rx=a, s=(0.45, 0.32, 0.45))
    p.put('iron', 'hook', 0.1, 1.1, y=0.0, rx=80, s=1.6).put('sack', None, -0.2, 0.3, ry=30).solid(-0.86, 0, 0.14, 0.86, 1.28, 1.12)


@piece('scaffold', 'wall')
def _(p):
    for x in (-1.36, 1.36):
        for z in (0.12, 1.2):
            p.put('timber', 'pole', x, z, ry=x * 40 + z * 70, s=(1, 1.62, 1), solid=True)
    for z in (0.12, 1.2):
        p.put('timber', 'pole', 0, z, y=1.62, rz=90, s=(0.8, 1.2, 0.8)).put('timber', 'pole', 0, z, y=3.4, rz=90, s=(0.8, 1.2, 0.8))
    p.put('timber', 'pole', 0, 1.27, y=0.1, rz=60, s=(0.7, 1.28, 0.7)).put('timber', 'pole', -0.1, 1.27, y=1.8, rz=-60, s=(0.7, 1.22, 0.7))
    for i, z in enumerate((0.2, 0.46, 0.7, 0.95, 1.16)):
        p.put('timber', f'board{i % 3}', 0.02 * (i % 2), z, y=1.76, s=(1.18, 1, 1), ry=(i % 3) - 1)
    for i, z in enumerate((0.22, 0.5, 0.78)):
        p.put('timber', f'board{(i + 1) % 3}', -0.4, z, y=3.54, s=(0.85, 1, 1), ry=2 - i * 2)
    p.put('timber', 'split', 0.9, 1.0, y=3.54, ry=170).put('bucket', None, -0.7, 0.7, y=1.81).put('blocks', 'block2', 0.5, 0.6, y=1.81, ry=20, s=0.7).put('hammer', None, 0.05, 0.7, y=1.81, rx=90)
    p.put('ladder', None, 0.75, 1.0, ry=90, s=(1, 1.05, 1)).solid(-1.42, 1.72, 0.06, 1.42, 1.84, 1.26).cast(-1.42, 3.5, 0.08, 0.62, 3.6, 0.92)


@piece('shoring', 'wall')
def _(p):
    for x in (-1.28, 0, 1.28):
        p.put('timber', 'beam', x, 0.13, ry=90 * (x > 0), s=(1.2, 1.08, 1.2), solid=True)
    p.put('timber', 'beam', 0, 0.13, y=3.22, rz=90, s=(1.2, 0.98, 1.2), solid=True)
    for x in (-1.28, 1.28):
        p.put('timber', 'beam', x, 0.72, y=0, rx=-30, s=(0.8, 0.72, 0.8), cast=True)
    for i, y in enumerate((0.7, 1.06, 1.5, 2.0, 2.42)):
        p.put('timber', f'board{i % 3}', 0.05 * (i % 3), back=0.0, y=y, rx=90, rz=(i % 3) * 2 - 2, s=(1.16, 1, 1))
    p.put('timber', 'split', 0.4, 0.8, ry=30).put('blocks', 'lump', -0.4, 0.6, s=1.1).put('blocks', 'lump', 0.1, 0.9, ry=80, s=0.7)


@piece('barricade')
def _(p):
    p.put('table', None, -0.35, 0.5, rx=78, ry=4, s=(0.85, 0.85, 0.6), cast=True).put('chair', None, 0.85, 0.75, rx=-64, ry=30).put('commode', None, 0.72, 0.42, ry=-10, rz=4, solid=True)
    p.put('timber', 'board0', 0.1, 0.96, y=0.35, rz=16, rx=82, s=(1.1, 1, 1)).put('timber', 'board2', -0.1, 0.92, y=0.55, rz=-12, rx=84).put('timber', 'split', -0.9, 1.0, y=0.2, rz=52, rx=60)
    p.put('crateC', None, -0.72, 1.0, ry=12, solid=True).put('stool', None, 0.3, 1.02, rx=95, ry=20).solid(-1.2, 0, 0.2, 0.4, 1.1, 0.8)


@piece('pipes', 'wall')
def _(p):
    p.put('pipes', 'p1', 0.78, back=0.05, s=1.55, y=0.0, solid=True).put('pipes', 'p0', 0.2, back=0.06, s=(1.55, 1.8, 1.55), y=0.0)
    p.put('pipes', 'p2', -0.55, back=0.06, s=1.6, y=0.0).put('pipes', 'p5', 0.2, back=0.06, s=1.6, y=1.65).put('pipes', 'p3', 0.52, back=0.06, s=1.5, y=1.9, rz=180)
    p.put('pipes', 'p1', -0.35, back=0.08, s=(1.5, 0.9, 1.5), y=1.9, rz=90).put('pipes', 'p6', 0.2, 0.5, s=2.0, y=1.05).put('stove', None, -0.85, 0.4, ry=70, solid=True)
    p.put('bucket', None, -0.25, 0.52).solid(0.0, 0, 0, 0.98, 1.9, 0.42)


@piece('ladder', 'face', 0.4)
def _(p):
    p.put('timber', 'wallladder', 0, back=0.0, cast=True)


@piece('bench')
def _(p):
    for x in (-0.95, 0.95):
        for z in (0.24, 0.86):
            p.put('timber', 'beam', x, z, s=(0.6, 0.27, 0.6))
        p.put('timber', 'beam', x, 0.55, y=0.62, rx=90, s=(0.6, 0.25, 0.6))
    for i, z in enumerate((0.22, 0.48, 0.75, 0.96)):
        p.put('timber', f'board{(0, 2, 0, 1)[i]}', 0, z, y=0.79, s=(0.93, 1.3, 1.05))
    p.put('timber', 'board1', 0, 0.55, y=0.22, s=(0.8, 1, 1.6)).put('vice', None, 0.86, 0.78, y=0.85, ry=20).put('bust', None, -0.12, 0.5, y=0.85, ry=18, s=1.15).put('blocks', 'block2', -0.62, 0.55, y=0.85, ry=12, s=0.75)
    p.put('hammer', None, 0.32, 0.72, y=0.85, rx=90, ry=40).put('saw', None, 0.42, 0.42, y=0.85, rx=0, rz=90, ry=80).put('lamp', None, 0.62, 0.32, y=0.85, s=1.2).put('blocks', 'lump', 0.2, 0.85, y=0.85, s=0.35)
    p.put('blocks', 'lump', -0.5, 0.6, y=0.26, s=0.8).put('bucket', None, 0.4, 0.55, y=0.26, s=0.8).solid(-1.08, 0, 0.12, 1.08, 0.86, 1.02).cast(-0.9, 0.85, 0.35, 0.05, 1.4, 0.75)


@piece('sled')
def _(p):
    for x in (-0.48, 0.48):
        p.put('timber', 'beam', x, 1.05, rx=90, s=(0.85, 0.68, 0.8))
    for i, z in enumerate((0.25, 0.75, 1.3, 1.85)):
        p.put('timber', f'board{i % 3}', 0, z, y=0.155, s=(0.52, 1.2, 1))
    p.put('blocks', 'block0', 0, 1.12, y=0.21, ry=90, s=(1.15, 1.35, 1.25), solid=True)
    for x, z in ((-0.3, 0.2), (0.3, 0.2)):
        p.put('iron', 'chain', x, z, y=0.0, rx=86, s=1.1)
    p.put('timber', 'pole', 0.62, 1.5, y=0.0, rx=80, ry=6, s=(0.8, 0.6, 0.8)).put('blocks', 'lump', -0.55, 1.95, s=0.7).put('hammer', None, 0.1, 1.2, y=1.04, rx=90, ry=30, s=1.2)


@piece('cart')
def _(p):
    for x in (-0.66, 0.66):
        p.put('timber', 'wheel', x, 1.0, ry=90, y=0.0, s=1.0)
    p.put('timber', 'pole', 0, 1.0, y=0.44, rz=90, s=(0.6, 0.58, 0.6))
    for i, x in enumerate((-0.4, -0.13, 0.13, 0.4)):
        p.put('timber', f'board{i % 3}', x, 0.95, y=0.56, ry=90, s=(0.72, 1, 1.12))
    for x in (-0.52, 0.52):
        p.put('timber', 'board1', x, 0.95, y=0.62, ry=90, rx=0, rz=0, s=(0.72, 1, 0.25)).put('timber', 'board0', x * 1.02, 0.95, y=0.72, ry=90, rx=90, s=(0.72, 1, 1))
        p.put('timber', 'pole', x * 0.8, 1.72, y=0.1, rx=82, s=(0.7, 0.62, 0.7))
    p.put('shroud', None, 0.05, 0.98, y=0.62, s=(0.85, 1, 0.72), keep=0.7).solid(-0.6, 0.0, 0.2, 0.6, 1.0, 1.72)


@piece('rubble', 'wall')
def _(p):
    p.put('blocks', 'block0', -0.45, 0.5, ry=14, rx=6, solid=True).put('blocks', 'block1', 0.42, 0.4, ry=-20, rz=7, solid=True).put('blocks', 'block2', 0.05, 0.5, y=0.5, ry=35, rx=12).put('blocks', 'block1', 0.2, 1.05, ry=50, rx=-8)
    p.put('blocks', 'block2', -0.75, 1.1, ry=70, rz=10).put('blocks', 'lump', 0.85, 0.85, ry=10).put('blocks', 'lump', -0.2, 1.3, ry=100, s=0.8).put('blocks', 'lump', 0.65, 1.3, ry=200, s=0.55).put('blocks', 'lump', 0.95, 0.3, y=0, ry=140, s=1.2).put('timber', 'split', 0.4, 0.75, y=0.4, ry=40, rz=24)


@piece('rubble2', 'wall')
def _(p):
    p.put('boulder', None, -0.25, 0.75, s=(1, 0.95, 0.75), ry=6, solid=True).put('column', 'broken', 0.75, 0.7, rx=78, ry=36, solid=True).put('blocks', 'block2', 0.35, 1.25, ry=25, rx=5).put('blocks', 'lump', -0.8, 1.35, s=1.1).put('blocks', 'lump', 0.05, 1.45, ry=77, s=0.6).put('blocks', 'lump', 0.95, 1.35, ry=150, s=0.7)


def shaft(p, x, z, n, top=True, seed=0):
    p.put('column', 'base', x, z, solid=False)
    y = 0.545
    for k in range(n):
        p.put('column', 'drum', x + 0.008 * ((k * 7 + seed) % 3 - 1), z + 0.008 * ((k * 5 + seed) % 3 - 1), y, ry=k * 63 + seed * 40)
        y += 0.945
    if top:
        p.put('column', 'cap', x, z, y)
        y += 0.65
    return y


@piece('column')
def _(p):
    y = shaft(p, 0, 0.6, 4)
    p.solid(-0.55, 0, 0.05, 0.55, 0.4, 1.15).solid(-0.37, 0.4, 0.23, 0.37, y - 0.3, 0.97).cast(-0.55, y - 0.2, 0.05, 0.55, y, 1.15)


@piece('stump')
def _(p):
    shaft(p, 0, 0.6, 1, False)
    p.put('column', 'broken', 0, 0.6, 1.48, ry=40).put('column', 'drum', 0.32, 1.72, rx=90, ry=64, solid=True).put('column', 'cap', -0.5, 2.0, rz=24, ry=30, s=0.9).put('blocks', 'lump', 0.62, 1.05, s=0.8).put('blocks', 'lump', -0.3, 1.35, ry=99, s=0.6)
    p.solid(-0.55, 0, 0.05, 0.55, 0.4, 1.15).solid(-0.37, 0.4, 0.23, 0.37, 2.0, 0.97)


@piece('idol')
def _(p):
    p.put('statue', None, -0.35, 0.85, rz=82, ry=-14, rx=10, s=1.05, keep=1.1).solid(-1.1, 0, 0.3, 0.6, 0.85, 1.35)
    p.put('blocks', 'block0', 0.95, 0.7, ry=22, rz=-6, solid=True).put('blocks', 'lump', 0.5, 1.55, s=0.8).put('blocks', 'lump', -0.9, 1.6, ry=70, s=0.6).put('blocks', 'block2', 0.35, 0.3, ry=50, rx=14)


@piece('statue')
def _(p):
    p.put('blocks', 'block0', 0, 0.82, ry=0, s=(1.45, 0.75, 1.9), solid=True).put('statue', None, 0, 0.84, y=0.455, s=1.18, keep=1.15).solid(-0.42, 0.45, 0.42, 0.42, 2.45, 1.25)
    loose(p, -0.62, 1.55, lit=(0, 1))
    loose(p, 0.55, 1.6, s=0.8, ry=120, lit=(2,))
    p.put('skull', 'skull1', 0.15, 1.62, ry=-10)


@piece('altar', 'wall')
def _(p):
    for x in (-0.72, 0.72):
        p.put('blocks', 'block0', x, 0.6, ry=90, s=(0.92, 1.32, 0.8))
    p.put('blocks', 'block0', 0, 0.42, s=(0.95, 1.3, 0.7)).put('tomb', 'lid', 0, 0.6, y=0.82, ry=90, s=(0.98, 1.1, 0.96), cast=True)
    P = source('altarcloth', None)[0]
    p.put('altarcloth', None, 0, 0.6, top=1.0, s=(1.08, 0.95, 1.0 * 1.18 / (P[:, 2].max() - P[:, 2].min())))
    p.put('lion', None, 0, back=0.98, y=0.42, s=0.85) if False else None
    silver(p, 'tall', -0.72, 0.5, 0.96, 1.05, 10, 3)
    silver(p, 'tall', 0.72, 0.5, 0.96, 1.05, 70, 2)
    p.put('skull', 'skull1', 0.05, 0.62, y=0.985, ry=-6).put('goblets', 'b', 0.3, 0.7, y=0.985).put('books', 'one', -0.28, 0.7, y=0.985, rz=90, ry=20)
    loose(p, -0.55, 1.4, s=0.9, lit=(0, 3))
    p.solid(-1.15, 0, 0.08, 1.15, 1.0, 1.12)


@piece('pew')
def _(p):
    p.put('pewbench', None, -0.56, 0.36, ry=180, s=(0.98, 1.08, 1.05)).put('pewbench', None, 0.56, 0.36, ry=180, s=(0.98, 1.08, 1.05)).put('books', 'one', 0.3, 0.34, y=0.5, rz=90, ry=30)
    p.solid(-1.12, 0, 0.12, 1.12, 0.52, 0.6).solid(-1.12, 0.5, 0.5, 1.12, 0.94, 0.62)


@piece('lectern')
def _(p):
    p.put('column', 'base', 0, 0.4, s=(0.5, 0.42, 0.5)).put('timber', 'beam', 0, 0.4, y=0.2, s=(0.75, 0.3, 0.75)).put('blocks', 'block2', 0, 0.38, y=1.02, rx=18, s=(1.15, 0.28, 1.1)).put('books', 'one', -0.12, 0.42, y=1.13, rx=18, rz=90, s=1.25)
    silver(p, 'small', 0.2, 0.3, 1.16, 1.0, 0, 1)
    p.solid(-0.26, 0, 0.14, 0.26, 1.2, 0.64)


@piece('candles')
def _(p):
    stand(p, 0, 0.42, 1.0, 20, (0, 1, 3, 6))
    loose(p, 0.3, 0.66, s=0.85, lit=(0,))
    p.solid(-0.14, 0, 0.28, 0.14, 1.5, 0.56).cast(-0.28, 1.38, 0.3, 0.28, 1.46, 0.54)


@piece('candles2')
def _(p):
    p.put('column', 'broken', 0, 0.42, s=(0.85, 0.75, 0.85), solid=True)
    silver(p, 'tall', 0.05, 0.36, 0.42, 1.1, 0, 3)
    loose(p, -0.42, 0.62, lit=(0, 2))
    loose(p, 0.42, 0.68, s=0.8, ry=70, lit=(1,))
    p.put('skull', 'skull2', -0.12, 0.78, ry=12)


@piece('brazier')
def _(p):
    p.put('iron', 'brazier', 0, 0.45, solid=True)
    embers(p, 0, 0.7, 0.45, 0.26)


@piece('brazier2')
def _(p):
    p.put('stove', None, 0, 0.42, solid=True)
    embers(p, 0, 0.72, 0.42, 0.24, 1.1)
    p.put('timber', 'split', 0.42, 0.75, ry=70, s=0.8).put('timber', 'split', -0.35, 0.8, ry=20, s=(0.7, 1, 1))


@piece('banner', 'face', 1.6)
def _(p):
    P = source('banner', None)[0]
    h = P[:, 1].max() - P[:, 1].min()
    p.put('timber', 'pole', 0, 0.14, y=h + 0.02, rz=90, s=(0.5, 0.66, 0.5)).put('banner', None, 0, back=0.04, top=h + 0.07, cast=True)
    for x in (-0.68, 0.68):
        p.put('iron', 'hook', x, 0.08, top=h + 0.14, s=0.8, ry=90)


@piece('bell')
def _(p):
    p.put('bell', None, 0, 0.75, y=0.0, rz=9, rx=5, s=1.0, solid=True).put('timber', 'beam', 0.35, 1.32, y=0, rz=90, ry=16, s=(1, 0.42, 1)).put('iron', 'chain', -0.62, 1.2, y=0, rx=86, ry=50, s=1.4).put('blocks', 'lump', -0.55, 0.35, s=0.7)


@piece('chandelier')
def _(p):
    p.put('chandelier', None, 0, 0.95, y=0.0, rx=62, ry=24, s=1.9, keep=1.0, cast=False).solid(-0.4, 0, 0.5, 0.45, 0.75, 1.5)
    p.put('iron', 'chain', 0.62, 1.4, y=0, rx=86, ry=-30, s=1.5).put('iron', 'chain', 0.75, 1.0, y=0, rx=86, ry=20, s=1.5).put('blocks', 'lump', -0.7, 0.4, s=0.7)
    loose(p, -0.72, 1.45, s=0.7, lit=())


@piece('tomb')
def _(p):
    p.put('tomb', 'chest', 0, 1.3, solid=True).put('tomb', 'lid', 0, 1.3, y=0.795, solid=True)
    loose(p, -0.3, 2.3, y=0.92, s=0.8, lit=(0, 2))
    p.put('skull', 'skull2', 0.25, 0.4, y=0.92, ry=160)


@piece('tomb2')
def _(p):
    p.put('tomb', 'chest', 0, 1.3, solid=True).put('tomb', 'lid', 0, 1.3, y=0.795, solid=True).put('shroud', 'sheet0', 0, 1.3, y=0.9, ry=180, s=(0.78, 1.0, 0.9), keep=0.8, tint=0.95)
    p.put('goblets', 'a', 0.75, 2.4).put('graves', 'graveC', 0, 0.18, y=0.0, s=(1.0, 1.05, 1.0)) if False else None


@piece('opened')
def _(p):
    p.put('tomb', 'chest', 0.22, 1.3, solid=True).put('tomb', 'lid', -0.36, 1.35, y=0.02, rz=58, ry=3, cast=True).put('bonepile', None, 0.22, 1.25, y=0.2, ry=90, s=(0.95, 0.9, 0.8)).put('skull', 'skull1', 0.22, 2.05, y=0.5, ry=10, rx=-20).put('blocks', 'lump', -0.7, 2.35, s=0.7)
    p.solid(-0.95, 0, 0.35, -0.42, 0.62, 2.35)


@piece('bier')
def _(p):
    for z in (0.45, 1.85):
        for x in (-0.32, 0.32):
            p.put('timber', 'pole', x, z, rz=-10 if x > 0 else 10, s=(0.75, 0.27, 0.75))
        p.put('timber', 'beam', 0, z, y=0.6, rz=90, s=(0.55, 0.3, 0.55))
    for i, x in enumerate((-0.27, 0, 0.27)):
        p.put('timber', f'board{i}', x, 1.16, y=0.7, ry=90, s=(0.92, 1, 1.05))
    p.put('shroud', 'sheet1', 0, 1.16, y=0.74, ry=180, s=(0.8, 1, 0.95), keep=0.9).solid(-0.42, 0, 0.1, 0.42, 1.0, 2.22)
    loose(p, 0.36, 2.25, s=0.7, lit=(0,))


@piece('shrouds', 'wall')
def _(p):
    p.put('shroud', 'sheet0', -0.62, 1.2, s=(0.85, 1, 0.95), ry=3, keep=0.75).put('shroud', 'sheet1', 0.42, 1.18, s=(0.85, 1, 0.92), ry=-5, keep=0.75).solid(-1.02, 0, 0.18, 0.86, 0.3, 2.16)
    loose(p, -0.1, 0.24, s=0.8, lit=(0,))


@piece('shrouds2', 'wall')
def _(p):
    p.put('shroud', 'sheet1', -0.7, 1.18, s=(0.8, 1, 0.92), ry=-3, keep=0.7).put('shroud', 'sheet0', 0.05, 1.2, s=(0.8, 1, 0.9), ry=4, keep=0.7).put('shroud', 'sheet1', -0.3, 1.24, y=0.2, s=(0.8, 1.05, 0.92), ry=16, keep=0.7).solid(-1.08, 0, 0.18, 0.5, 0.45, 2.16)
    p.put('spade', None, 0.85, 0.3, rx=-16, s=1.25).put('bucket', None, 0.72, 0.85)


@piece('ossuary', 'wall')
def _(p):
    for i in range(2):
        for j in range(2):
            p.put('ossuary', None, -0.6 + i * 1.2, y=0.24 + j * 1.18, back=0.14, s=(1.0 if (i + j) % 2 else -1.0, 1, 1), keep=0.9)
    for k in range(3):
        p.put('blocks', 'block1', -0.86 + k * 0.86, back=0.0, y=0, s=(1.22, 0.55, 1.05), ry=180 * (k % 2)).put('blocks', 'block1', -0.86 + k * 0.86, back=0.0, y=2.58, s=(1.22, 0.5, 1.05), ry=180 * ((k + 1) % 2))
    for x in (-1.27, 1.27):
        p.put('timber', 'beam', x, back=0.02, y=0.24, s=(0.9, 0.79, 1.5))
    p.put('skull', 'skull1', -0.5, 0.42, y=0.25, ry=8).put('skull', 'skull2', 0.7, 0.42, y=0.25, ry=-14).solid(-1.32, 0, 0, 1.32, 2.8, 0.46)
    loose(p, 0.1, 0.42, y=0.25, s=0.7, lit=(0, 2))


@piece('bones')
def _(p):
    p.put('bonepile', None, 0, 0.62, solid=True, s=1.15).put('bonepile', None, 0.72, 0.8, s=0.6, ry=70).put('skull', 'skull1', -0.72, 1.15, ry=-22).put('skull', 'femur', 0.3, 1.32, ry=30).put('skull', 'femur', -0.5, 1.3, ry=-50)


@piece('graves')
def _(p):
    p.put('graves', 'graveA', -0.82, 0.35, rx=-4, rz=3, solid=True).put('graves', 'graveC', 0.02, 0.34, rx=3, rz=-4, solid=True).put('graves', 'graveB', 0.82, 0.38, rx=-9, rz=-6, ry=8, solid=True)
    loose(p, -0.1, 0.78, s=0.75, lit=(0,))
    p.put('blocks', 'lump', 0.5, 0.75, s=0.45).put('skull', 'skull2', -0.55, 0.78, ry=20)


@piece('gibbet', 'face', 2.4)
def _(p):
    p.put('timber', 'beam', 0, 0.55, y=2.52, rx=90, s=(0.75, 0.4, 0.75), cast=True).put('timber', 'beam', 0, 0.42, y=1.95, rx=44, s=(0.55, 0.3, 0.55))
    p.put('iron', 'chain', 0, 0.95, top=2.6, s=1.15).put('iron', 'cage', 0, 0.95, y=0.2, s=1.02).put('bonepile', None, 0, 0.95, y=0.22, s=(0.42, 0.8, 0.5), keep=0.5).put('skull', 'skull1', 0.05, 1.05, y=0.62, ry=14, rx=12)
    p.solid(-0.33, 0.2, 0.62, 0.33, 1.9, 1.28)
    p.casts.pop()
    p.cast(-0.33, 0.2, 0.62, 0.33, 0.26, 1.28).cast(-0.2, 0.26, 0.75, 0.2, 0.66, 1.15).cast(-0.34, 1.38, 0.62, 0.34, 1.43, 1.28)


@piece('cot')
def _(p):
    p.put('iron', 'bedframe', 0, 1.05).put('iron', 'mattress', 0, 1.05, y=0.38).solid(-0.44, 0, 0.08, 0.44, 0.56, 2.02).cast(-0.42, 0.5, 0.05, 0.42, 1.05, 0.1)


@piece('cot2')
def _(p):
    p.put('iron', 'bedframe', 0, 1.05).put('iron', 'mattress', 0, 1.05, y=0.38, keep=0.6).put('shroud', 'sheet0', 0.02, 1.05, y=0.5, ry=182, s=(0.78, 0.95, 0.86), keep=0.75).solid(-0.44, 0, 0.08, 0.44, 0.72, 2.02).put('stool', None, 0.75, 0.5, ry=20).put('medbox', None, 0.75, 0.5, y=0.43, s=0.8, ry=100)


@piece('gbed')
def _(p):
    p.put('gbed', None, 0, 1.04, ry=0).put('shroud', 'sheet1', 0.18, 1.12, y=0.52, ry=176, s=(0.8, 1.0, 0.8), keep=0.8).solid(-0.72, 0, 0.05, 0.72, 0.68, 2.02).solid(-0.72, 0.6, 0.02, 0.72, 1.3, 0.14)


@piece('table')
def _(p):
    for z in (0.42, 1.82):
        for x in (-0.36, 0.36):
            p.put('timber', 'pole', x, z, rz=-7 if x > 0 else 7, s=(0.8, 0.34, 0.8))
        p.put('timber', 'beam', 0, z, y=0.76, rz=90, s=(0.55, 0.32, 0.55))
    for i, x in enumerate((-0.3, -0.04, 0.24)):
        p.put('timber', f'board{(2, 0, 2)[i]}', x, 1.12, y=0.86, ry=90, s=(0.92, 1, 1.0))
    p.put('shroud', 'sheet0', 0, 1.1, y=0.9, ry=180, s=(0.74, 0.95, 0.88), keep=0.8).put('stool', None, 0.72, 1.3, ry=30).put('medbox', None, 0.72, 1.3, y=0.43, ry=80, s=0.85).put('saw', None, 0.32, 0.4, y=0.91, rz=90, ry=10).put('bucket', None, -0.55, 0.55)
    p.solid(-0.46, 0, 0.1, 0.46, 1.08, 2.18)
    loose(p, -0.3, 2.1, y=0.91, s=0.6, lit=(0,))


@piece('cabinet', 'wall')
def _(p):
    p.put('cabinet', None, 0, back=0.0, solid=True).put('skull', 'skull1', -0.35, 0.4, y=2.24, ry=10).put('pot', None, 0.3, 0.42, y=2.24)


@piece('cabinet2', 'wall')
def _(p):
    p.put('commode', None, 0, back=0.02, solid=True).put('bust', None, -0.32, 0.3, y=1.2, ry=16).put('books', 'row', 0.22, 0.28, y=1.2, ry=-6)
    silver(p, 'mid', 0.0, 0.42, 1.2, 1.0, 10, 1)
    p.put('stool', None, 0.4, 0.95, rx=92, ry=30)


@piece('clock', 'wall')
def _(p):
    p.put('clock', None, 0, back=0.0, solid=True).put('suitcase', 'b', 0.62, 0.34, ry=-12).put('books', 'two', 0.55, 0.4, y=0.55, rz=90)


@piece('dinner')
def _(p):
    for x in (-0.62, 0.62):
        for z in (0.72, 1.24):
            p.put('timber', 'pole', x, z, s=(0.75, 0.31, 0.75))
        p.put('timber', 'beam', x, 0.98, y=0.68, rx=90, s=(0.45, 0.24, 0.45))
    for i, z in enumerate((0.7, 0.98, 1.24)):
        p.put('timber', f'board{(2, 0, 2)[i]}', 0, z, y=0.74, s=(0.74, 1.05, 1))
    P = source('altarcloth', None)[0]
    p.put('altarcloth', None, 0.1, 0.98, top=0.815, ry=90, s=(0.85, 0.7, 0.86), tint=0.9)
    p.put('chair', None, -0.3, 0.3, ry=0, s=0.94).put('chair', None, 0.42, 0.26, ry=8, s=0.94).put('chair', None, -0.35, 1.72, ry=20, rx=-86, s=0.94, keep=0.75)
    p.put('goblets', 'a', -0.42, 0.8, y=0.81).put('goblets', 'b', 0.3, 1.14, y=0.81).put('goblets', 'c', 0.52, 0.78, y=0.81, rx=90, ry=40).put('pot', None, -0.35, 1.2, y=0.81).put('skull', 'skull2', 0.2, 0.68, y=0.81, ry=170)
    silver(p, 'mid', -0.02, 0.98, 0.81, 1.25, 30, 2)
    p.solid(-0.9, 0, 0.56, 0.9, 0.8, 1.4).solid(-0.6, 0, 0.06, 0.72, 0.5, 0.5)


@piece('dinner2')
def _(p):
    p.put('table', None, 0, 1.18, s=(0.92, 1, 0.76), ry=0, cast=True).put('basket', None, -0.3, 1.1, y=0.745, ry=20).put('goblets', 'a', 0.25, 0.8, y=0.745).put('goblets', 'c', 0.1, 1.5, y=0.745, rx=90, ry=60).put('pot', None, 0.1, 1.15, y=0.745)
    silver(p, 'small', -0.1, 0.75, 0.745, 1.1, 0, 1)
    silver(p, 'small', 0.35, 1.5, 0.745, 1.1, 0, 1)
    p.put('lamp', None, -0.35, 1.6, y=0.745, s=1.2).put('axe', None, 0.3, 1.3, y=0.745, rx=90, ry=20).solid(-1.0, 0, 0.1, 1.0, 0.74, 2.26)


@piece('doors', 'wall')
def _(p):
    F = source('door', 'frame')[0]
    w = F[:, 0].max() - F[:, 0].min()
    p.put('door', 'frame', 0, back=0.0, s=(1, 1, 1))
    for part, e in (('left', -1), ('right', 1)):
        P = source('door', part)[0]
        dw = P[:, 0].max() - P[:, 0].min()
        p.put('door', part, e * (w / 2 - 0.1 - dw / 2) if part == 'left' else e * (w / 2 - 0.1 - dw / 2) + 0.03, back=0.06 if part == 'left' else 0.05, y=0.02, ry=0 if part == 'left' else -4)
    for x in (-1.12, 1.12):
        p.put('blocks', 'block1', x, back=0.0, y=0, s=(0.5, 1.6, 0.55)).put('blocks', 'block1', x, back=0.0, y=0.72, s=(0.5, 1.6, 0.55), ry=180).put('blocks', 'block1', x, back=0.0, y=1.44, s=(0.5, 1.6, 0.55))
    p.solid(-1.3, 0, 0, 1.3, 2.85, 0.24)


@piece('growth', 'wall')
def _(p):
    p.put('growth', None, 0, back=0.0).solid(-0.55, 0, 0, 0.55, 0.75, 0.62)


@piece('growth2', 'wall')
def _(p):
    p.put('growth', None, 0.05, back=0.0, s=(-0.9, 1.35, 0.85)).put('bonepile', None, 0.35, 0.85, s=0.5, ry=30).put('skull', 'skull1', -0.45, 0.85, ry=-15).solid(-0.5, 0, 0, 0.5, 0.95, 0.55)


@piece('wheelchair')
def _(p):
    p.put('wheelchair', None, 0, 0.6, ry=0).put('gasmask', None, 0.0, 0.62, y=0.5, ry=10, s=0.75, rx=-20).solid(-0.33, 0, 0.18, 0.33, 0.6, 1.02).solid(-0.33, 0.5, 0.1, 0.33, 1.0, 0.25)


@piece('chains', 'under')
def _(p):
    for x, z, n, hook in ((-0.46, 0.34, 4, True), (0.24, 0.74, 5, False), (0.44, 0.14, 3, True), (-0.12, 1.1, 2, True)):
        for k in range(n):
            p.put('iron', 'chain', x, z, top=-0.6 * k, ry=k * 7)
        if hook:
            p.put('iron', 'hook', x, z, top=-0.6 * n + 0.02, s=1.25, ry=x * 200)
        p.cast(x - 0.04, -0.6 * n, z - 0.04, x + 0.04, 0, z + 0.04)


@piece('chains2', 'under')
def _(p):
    for k in range(3):
        p.put('iron', 'chain', 0, 0.7, top=-0.6 * k, ry=k * 9)
    p.put('iron', 'cage', 0, 0.7, top=-1.72).put('bonepile', None, 0, 0.7, y=-3.4, s=(0.4, 0.7, 0.48), keep=0.5).put('skull', 'skull2', 0.02, 0.78, y=-3.02, ry=20)
    for x, z, n in ((-0.5, 0.25, 3), (0.5, 1.1, 2)):
        for k in range(n):
            p.put('iron', 'chain', x, z, top=-0.6 * k, ry=k * 5)
        p.put('iron', 'hook', x, z, top=-0.6 * n + 0.02, s=1.25)
        p.cast(x - 0.04, -0.6 * n, z - 0.04, x + 0.04, 0, z + 0.04)
    p.cast(-0.33, -3.36, 0.37, 0.33, -3.3, 1.03).cast(-0.22, -3.3, 0.5, 0.22, -2.95, 0.9).cast(-0.34, -2.2, 0.37, 0.34, -2.15, 1.03)


# ----------------------------------------------------------------------------------------------------- occlusion, writing
def occlude(tri, vert, N, item, at, rays=26, far=0.55):
    """How much of its sky each vertex sees past the other things of the piece, the floor and the wall."""
    bvh = BVHTree.FromPolygons([tuple(q) for q in tri.reshape(-1, 3)], [(i, i + 1, i + 2) for i in range(0, len(tri), 3)])
    g = (1 + 5 ** 0.5) / 2
    k = np.arange(rays) + 0.5
    z = np.sqrt(1 - k / rays)
    r = np.sqrt(k / rays)
    a = 2 * math.pi * k / g
    H = np.stack([r * np.cos(a), r * np.sin(a), z], 1)
    out = np.ones(len(vert))
    seen = {}
    for i in range(len(vert)):
        key = (*np.round(vert[i], 3), *np.round(N[i], 1))
        if key in seen:
            out[i] = seen[key]
            continue
        n = N[i]
        t = np.cross(n, [0.0, 1.0, 0.0] if abs(n[1]) < 0.9 else [1.0, 0.0, 0.0])
        t /= np.linalg.norm(t)
        b = np.cross(n, t)
        W = H @ np.array([t, b, n])
        o = vert[i] + n * 0.012
        s = 0.0
        for d in W:
            q = far
            h = bvh.ray_cast(Vector(o), Vector(d), far)
            if h[0] is not None:
                q = h[3]
            if at in ('free', 'wall') and d[1] < -1e-4 and o[1] > 0:
                q = min(q, o[1] / -d[1])
            if at in ('wall', 'face') and d[2] < -1e-4 and o[2] > 0:
                q = min(q, o[2] / -d[2])
            s += 1 - max(0.0, 1 - q / far) ** 1.2
        out[i] = seen[key] = s / rays
    return out


def weld(P, N, U, T, G, A):
    """Shared vertices, 20 bytes each: int16 x 3 position (1/4096 m), int8 x 3 normal, uint16 x 2 uv, uint8 x 4 occlusion, tint, glow, -."""
    v = np.zeros(len(P), np.dtype([('p', '<i2', 4), ('n', 'i1', 4), ('u', '<u2', 2), ('c', 'u1', 4)]))
    v['p'][:, :3] = np.round(P * 4096).clip(-32767, 32767)
    v['n'][:, :3] = np.round(N * 127)
    v['u'] = np.round(U.clip(0, 1) * 65535)
    v['c'][:, 0] = np.round(np.clip(A, 0, 1) * 255)
    v['c'][:, 1] = np.round(np.clip(T, 0, 2) * 127.5)
    v['c'][:, 2] = np.round(G * 255)
    q, inv = np.unique(v, return_inverse=True)
    F = inv.reshape(-1, 3)
    F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
    # vertices in the order the triangles use them (kinder to the GPU's cache)
    order, first = np.unique(F.ravel(), return_index=True)
    order = order[np.argsort(first)]
    m = np.empty(len(q), np.int64)
    m[order] = np.arange(len(order))
    return q[order], m[F]


def write_kinds(kinds):
    """src/sim/setPieceKinds.js: what every kind is for the world."""
    import shutil
    js = lambda b: '[' + ', '.join(('%g' % v) for v in b) + ']'
    L = ["""/* THE LANTERN — sim/setPieceKinds.js   GENERATED by tools/abyssal-tether-3d/build_props.py, do not edit.
 * What every kind of set piece is for the world (no three.js, no DOM): its size, how it stands, what of it is solid, what stops light, what glows.
 *
 *   w, d, h   footprint and height in metres (space of a piece: back at z = 0, front toward +z, y = 0 the floor)
 *   at        'wall'  its back belongs to a wall (or to a ledge's edge)      'free'  it can stand anywhere
 *             'face'  it hangs on a wall face, its foot `lift` metres above the floor      'under'  it hangs from the underside of a slab
 *   solid     boxes [x0, y0, z0, x1, y1, z1] a body cannot walk through (none: you brush past it)
 *   cast      boxes that stop light for the baked light and the glow of the haze (the lantern's shadow map draws the models themselves)
 *   lights    [x, y, z, power]: candle flames and embers, for the baked light and their halos
 * render/setPieces.js draws them (assets/models/set_pieces.bin); sim/setPiecePlan.js says where they are.
 */
const B = (...b) => Object.freeze(b.map((q) => Object.freeze(q)));
const K = (w, d, h, at, lift, solid, cast, lights) => Object.freeze({ w, d, h, at, lift, solid, cast, lights, low: h <= 1.3 });

export const SET_KINDS = Object.freeze({"""]
    for k, v in kinds.items():
        q = lambda n: 'B(' + ', '.join(js(b) for b in v[n]) + ')'
        L.append(f"  {k}: K({v['w']:g}, {v['d']:g}, {v['h']:g}, '{v['at']}', {v['lift']:g}, {q('solid')}, {q('cast')}, {q('lights')}),")
    L.append('});\n')
    open(os.path.join(OUT, 'setPieceKinds.js'), 'w').write('\n'.join(L))
    if not args.only and not args.out:
        shutil.copy(os.path.join(OUT, 'setPieceKinds.js'), os.path.join(GAME, 'src', 'sim', 'setPieceKinds.js'))
        shutil.copy(os.path.join(OUT, 'set_pieces.bin'), os.path.join(GAME, 'assets', 'models', 'set_pieces.bin'))


LODS = (2600, 760, 210)
RICH = {'dinner': 1.5, 'altar': 1.25, 'statue': 1.2, 'dinner2': 1.2, 'cot2': 1.15}  # worth more triangles than the others


# ------------------------------------------------------------------------------------------------------------ what can be thrown
# name: source, part, scale, kg, what it sounds like, how round it is ('box' | 'drum': its axis is y), tint
LOOSE = {
    'crate': ('crateC', None, (0.8, 1.15, 1.05), 34, 'wood', 'box', 1.0), 'case': ('crateA', None, 1.0, 16, 'wood', 'box', 1.0), 'long': ('crateB', None, 1.0, 42, 'wood', 'box', 1.0),
    'barrel': ('barrel', None, 1.0, 60, 'wood', 'drum', 1.0), 'keg': ('barrel', None, 0.62, 22, 'wood', 'drum', 0.95), 'drum': ('stove', None, 1.0, 74, 'iron', 'drum', 1.0),
    'chest': ('chest', None, 0.9, 48, 'wood', 'box', 1.0), 'stool': ('stool', None, 1.0, 6, 'wood', 'box', 1.0), 'bucket': ('bucket', None, 0.95, 5, 'iron', 'drum', 1.0),
    'urn': ('pot', None, (1.55, 1.95, 1.55), 15, 'iron', 'drum', 0.9), 'bust': ('bust', None, 1.25, 52, 'stone', 'drum', 1.0), 'block': ('blocks', 'block2', 1.0, 95, 'stone', 'box', 1.0),
    'bigblock': ('blocks', 'block1', 1.0, 190, 'stone', 'box', 1.0), 'wheelchair': ('wheelchair', None, 0.95, 19, 'iron', 'box', 1.0),
}


def main_loose():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    head, vb, ib, nv, ni, rows = {}, [], [], 0, 0, []
    for name, (src, part, s, kg, snd, shape, tint) in LOOSE.items():
        p = Piece('loose')
        p.put(src, part, s=s, tint=tint)
        L, mid = [], None
        for k, tgt in enumerate((620, 130)):
            P, N, U, T, G, J = p.build(tgt)
            if k == 0:
                mid = (P.min(0) + P.max(0)) / 2
                half = (P.max(0) - P.min(0)) / 2
                whole = P
            A = 0.3 + 0.7 * occlude(whole, P, N, J, 'loose', 26, 0.3)  # only its own folds: it can lie any way round
            v, F = weld(P - mid, N, U, T, G, A)
            L.append([nv, len(v), ni, F.size])
            vb.append(v)
            ib.append(F.astype('<u2'))
            nv += len(v)
            ni += F.size
        head[name] = L
        rows.append(f"  {name}: K({', '.join('%.3g' % h for h in half)}, {kg}, '{snd}', '{shape}'),")
        print(f"{name:12s} {' / '.join(str(q[3] // 3) for q in L):>12s} tris   {' x '.join('%.2f' % (2 * h) for h in half)}   {kg} kg")
    H = json.dumps(dict(v=1, stride=20, verts=nv, indices=ni, kinds=head), separators=(',', ':')).encode()
    H += b' ' * (-(len(H) + 8) % 4)
    with open(os.path.join(GAME, 'assets', 'models', 'loose.bin'), 'wb') as f:
        f.write(b'TLSP' + len(H).to_bytes(4, 'little') + H + np.concatenate(vb).tobytes() + np.concatenate([q.ravel() for q in ib]).tobytes())
    with open(os.path.join(GAME, 'src', 'sim', 'looseKinds.js'), 'w') as f:
        f.write("""/* THE LANTERN — sim/looseKinds.js   GENERATED by tools/abyssal-tether-3d/build_props.py --loose, do not edit.
 * What can be hauled, thrown and knocked over (no three.js, no DOM). hx, hy, hz: half its size (m; its middle is the origin, y its upright axis);
 * kg; what it sounds like; 'box' or 'drum' (round about y). sim/loose3d.js moves them, render/looseView.js draws them (assets/models/loose.bin).
 */
const K = (hx, hy, hz, kg, sound, shape) => Object.freeze({ hx, hy, hz, kg, sound, shape });

export const LOOSE_KINDS = Object.freeze({
""" + '\n'.join(rows) + '\n});\n')
    print(f'{nv} vertices, {ni // 3} triangles')


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if not args.no_atlas:
        write_atlas()
    names = args.only.split(',') if args.only else list(PIECES)
    head, vb, ib, nv, ni = {}, [], [], 0, 0
    kinds = {}
    for name in names:
        f, at, lift = PIECES[name]
        p = Piece(at, lift)
        f(p)
        p.settle()
        L = []
        lo, hi = None, None
        solid_tri = None
        for k, tgt in enumerate(LODS):
            P, N, U, T, G, J = p.build(tgt * RICH.get(name, 1.0))
            if k == 0:
                lo, hi = P.min(0), P.max(0)
                solid_tri = P[G < 0.5]
            A = occlude(solid_tri, P, N, J, at, 26 if k == 0 else 18)
            A = np.where(G > 0.5, 1.0, 0.18 + 0.82 * A)
            v, F = weld(P, N, U, T, G, A)
            L.append([nv, len(v), ni, F.size])
            vb.append(v)
            ib.append(F.astype('<u2'))
            nv += len(v)
            ni += F.size
        r = lambda b: [round(float(q), 2) for q in b]
        w = 2 * max(-lo[0], hi[0])
        kinds[name] = dict(w=round(float(w), 2), d=round(float(max(hi[2], 0.05)), 2), h=round(float((hi[1] - min(lo[1], 0)) if at != 'under' else -lo[1]), 2), at=at, lift=lift, solid=[r(b) for b in p.solids], cast=[r(b) for b in p.casts], lights=[r(b) for b in p.lights])
        head[name] = L
        print(f"{name:12s} {' / '.join(str(q[3] // 3) for q in L):>16s} tris  {' / '.join(str(q[1]) for q in L):>16s} verts   {kinds[name]['w']:.2f} x {kinds[name]['d']:.2f} x {kinds[name]['h']:.2f}   z0 {lo[2]:.2f}  solid {len(p.solids)}  lights {len(p.lights)}", flush=True)
    V = np.concatenate(vb).tobytes()
    I = np.concatenate([q.ravel() for q in ib]).tobytes()
    H = json.dumps(dict(v=1, stride=20, verts=nv, indices=ni, kinds=head), separators=(',', ':')).encode()
    H += b' ' * (-(len(H) + 8) % 4)
    with open(os.path.join(OUT, 'set_pieces.bin'), 'wb') as f:
        f.write(b'TLSP' + len(H).to_bytes(4, 'little') + H + V + I)
    write_kinds(kinds)
    print(f'{nv} vertices, {ni // 3} triangles, {(len(V) + len(I)) / 1e6:.2f} MB')


main_loose() if args.loose else main()
