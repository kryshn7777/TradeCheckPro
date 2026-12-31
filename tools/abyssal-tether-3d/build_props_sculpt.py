"""THE LANTERN - set pieces, stage 1: the sculpted models (Blender 5.x / the `bpy` module) that no library has: the tomb with its blind arcade, the column,
the gravestones, the dressed blocks, the skull wall, the heap of bones, the shrouded dead, the torn banner, the altar cloth, the growth.

Every one is made the way a character is: a HIGH model (0.2-1.5 M triangles: solids fused into voxels, their edges worn and chipped by noise; signed
distance fields for the bones and the growth; cloth simulated over what it covers), shaded with scanned CC0 surfaces (Poly Haven: stone, linen, velvet,
rust), then a LOW model decimated from it, unwrapped, and BAKED from the high one with Cycles: colour, normal, roughness, ambient occlusion.

  python3 tools/abyssal-tether-3d/build_props_sculpt.py --mat DIR --out DIR [--only tomb,column,...]
Out: <out>/<name>/{diff,nor,arm}.png (arm: R occlusion, G roughness, B metal) and mesh.npz (parts: verts, normals, uv per corner, triangles; Blender axes).
Next: build_props.py (atlas, levels of detail, the pieces themselves).
"""
import argparse
import math
import os
import sys
import time

import bpy  # first: bmesh / mathutils load after it
import bmesh
import numpy as np
from mathutils import Matrix, Vector

ap = argparse.ArgumentParser()
ap.add_argument('--mat', default='/opt/props/mat')
ap.add_argument('--out', default='/opt/props/work/sculpt')
ap.add_argument('--only', default='')
ap.add_argument('--res', type=int, default=1024)
args = ap.parse_args([a for a in sys.argv[1:] if a != '--'])
sys.argv = sys.argv[:1]
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.1f}s]', *a, flush=True)


# ---------------------------------------------------------------------------------------------------------------- noise
def _hash(ix, iy, iz, seed):
    h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 974634511) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = h ^ (h >> 16)
    return (h & 0xFFFFFF) / float(0xFFFFFF)


def vnoise(P, freq, seed):
    Q = np.asarray(P, dtype=np.float64) * freq + 0.37 * seed + 100
    i = np.floor(Q).astype(np.int64)
    f = Q - i
    u = f * f * (3 - 2 * f)
    out = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (u[:, 0] if dx else 1 - u[:, 0]) * (u[:, 1] if dy else 1 - u[:, 1]) * (u[:, 2] if dz else 1 - u[:, 2])
                out = out + w * _hash(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return out


def fbm(P, freq, seed, octaves=3):
    s, a, tot = 0.0, 1.0, 0.0
    for o in range(octaves):
        s = s + a * vnoise(P, freq * (2.03 ** o), seed + 17 * o)
        tot += a
        a *= 0.5
    return s / tot


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------------------------------------------------- the scene
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 16
    sc.cycles.use_denoising = False
    w = bpy.data.worlds.new('w')
    sc.world = w
    return sc


def add(me, name):
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def apply(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    bpy.data.meshes.remove(old)
    return ob


def _unit_ball(us=20, vs=13):
    V = [(0, 0, 1)] + [(math.sin(math.pi * j / vs) * math.cos(2 * math.pi * i / us), math.sin(math.pi * j / vs) * math.sin(2 * math.pi * i / us), math.cos(math.pi * j / vs)) for j in range(1, vs) for i in range(us)] + [(0, 0, -1)]
    F = [(0, 1 + i, 1 + (i + 1) % us) for i in range(us)]
    for j in range(vs - 2):
        F += [(1 + j * us + i, 1 + (j + 1) * us + i, 1 + (j + 1) * us + (i + 1) % us, 1 + j * us + (i + 1) % us) for i in range(us)]
    e = len(V) - 1
    F += [(e, 1 + (vs - 2) * us + (i + 1) % us, 1 + (vs - 2) * us + i) for i in range(us)]
    return np.array(V, np.float64), F


_BALL = _unit_ball()


class Solid:
    """Primitives thrown together; fuse() makes one worn body of them."""

    def __init__(self):
        self.V, self.F, self.n = [], [], 0

    def _add(self, V, F, M=None):
        V = np.asarray(V, np.float64)
        if M is not None:
            m = np.array(M)
            V = V @ m[:3, :3].T + m[:3, 3]
        self.V.append(V)
        self.F += [tuple(i + self.n for i in f) for f in F]
        self.n += len(V)
        return self

    def box(self, c, s, rz=0, rx=0, ry=0, taper=1.0):
        V = [(x * s[0] * (taper if z > 0 else 1), y * s[1] * (taper if z > 0 else 1), z * s[2]) for z in (-0.5, 0.5) for y in (-0.5, 0.5) for x in (-0.5, 0.5)]
        F = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
        return self._add(V, F, Matrix.Translation(c) @ Matrix.Rotation(rz, 4, 'Z') @ Matrix.Rotation(ry, 4, 'Y') @ Matrix.Rotation(rx, 4, 'X'))

    def cyl(self, a, b, r0, r1=None, seg=32):
        a, b = Vector(a), Vector(b)
        d = b - a
        r1 = r0 if r1 is None else r1
        c = [(math.cos(2 * math.pi * i / seg), math.sin(2 * math.pi * i / seg)) for i in range(seg)]
        V = [(x * r0, y * r0, 0) for x, y in c] + [(x * r1, y * r1, d.length) for x, y in c]
        F = [tuple(range(seg))[::-1], tuple(range(seg, 2 * seg))] + [(i, (i + 1) % seg, seg + (i + 1) % seg, seg + i) for i in range(seg)]
        return self._add(V, F, Matrix.Translation(a) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())

    def ball(self, c, r, s=(1, 1, 1)):
        V, F = _BALL
        return self._add(V * [r * s[0], r * s[1], r * s[2]] + np.array(tuple(c)), F)

    def rod(self, pts, r, seg=14):
        for p, q in zip(pts[:-1], pts[1:]):
            self.cyl(p, q, r, r, seg)
        for p in pts:
            self.ball(p, r)
        return self

    def prism(self, poly, z0, z1, frame=None):
        """poly: (x, z) outline, extruded along y from z0 to z1 (its thickness); frame: a matrix over it."""
        n = len(poly)
        A = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n))
        if A < 0:
            poly = poly[::-1]
        V = [(p[0], z0, p[1]) for p in poly] + [(p[0], z1, p[1]) for p in poly]
        F = [tuple(range(n)), tuple(range(n, 2 * n))[::-1]] + [((i + 1) % n, i, n + i, n + (i + 1) % n) for i in range(n)]
        return self._add(V, F, frame)

    def lathe(self, prof, c=(0, 0, 0), seg=48, flute=0, fr=0.0, f0=0, f1=99):
        V = []
        for k, (r, z) in enumerate(prof):
            for i in range(seg):
                a = 2 * math.pi * i / seg
                q = r - fr * abs(math.sin(a * flute / 2)) ** 0.6 if flute and f0 <= k <= f1 else r
                V.append((c[0] + math.cos(a) * q, c[1] + math.sin(a) * q, c[2] + z))
        n = len(prof)
        F = [(k * seg + i, k * seg + (i + 1) % seg, (k + 1) * seg + (i + 1) % seg, (k + 1) * seg + i) for k in range(n - 1) for i in range(seg)]
        F += [tuple(range(seg))[::-1], tuple(range((n - 1) * seg, n * seg))]
        return self._add(V, F)

    def fuse(self, name, voxel=0.007, wear=1.0, chip=0.012, rough=0.0016, seed=1, chips=0.6):
        me = bpy.data.meshes.new(name)
        me.from_pydata(np.concatenate(self.V).tolist(), [], self.F)
        me.update()
        ob = add(me, name)
        m = ob.modifiers.new('r', 'REMESH')
        m.mode = 'VOXEL'
        m.voxel_size = voxel
        m.use_smooth_shade = True
        apply(ob)
        me = ob.data
        n = len(me.vertices)
        P = np.empty(n * 3, np.float32)
        me.vertices.foreach_get('co', P)
        P = P.reshape(-1, 3).astype(np.float64)
        E = np.empty(len(me.edges) * 2, np.int32)
        me.edges.foreach_get('vertices', E)
        E = E.reshape(-1, 2)
        deg = np.bincount(E.ravel(), minlength=n).astype(np.float64)[:, None]

        def smooth(Q, k):
            for _ in range(k):
                S = np.zeros_like(Q)
                np.add.at(S, E[:, 0], Q[E[:, 1]])
                np.add.at(S, E[:, 1], Q[E[:, 0]])
                Q = S / np.maximum(deg, 1)
            return Q

        # the edges wear: everywhere a little, deep where the noise says a corner was knocked off
        a = smooth(P, 3)
        b = smooth(a, 14)
        c = smooth(b, 34)
        k = fbm(P, 5.0, seed, 3)
        k1 = np.clip(0.35 + (k - 0.35) * 2.2, 0, 1)[:, None] * wear
        k2 = sstep(chips, chips + 0.12, fbm(P, 3.1, seed + 9, 3))[:, None] * wear
        Q = a + (b - a) * np.clip(k1, 0, 1)
        Q = Q + (c - Q) * np.clip(k2, 0, 1)
        me.vertices.foreach_set('co', Q.astype(np.float32).ravel())
        me.update()
        N = np.empty(n * 3, np.float32)
        me.vertices.foreach_get('normal', N)
        N = N.reshape(-1, 3)
        # pits and the grain of the tool
        d = -chip * sstep(0.62, 0.86, fbm(Q, 11.0, seed + 3, 3)) - rough * 2 * fbm(Q, 60.0, seed + 5, 2) + chip * 0.35 * (fbm(Q, 2.3, seed + 7, 2) - 0.5)
        Q = Q + N * d[:, None]
        me.vertices.foreach_set('co', Q.astype(np.float32).ravel())
        me.update()
        for p in me.polygons:
            p.use_smooth = True
        log(f'  high {name}: {len(me.polygons)} faces')
        return ob


def np_mesh(name, V, F):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in V], [], [tuple(int(i) for i in f) for f in F]) if len(F) < 2000 else None
    if len(F) >= 2000:
        me.vertices.add(len(V))
        me.vertices.foreach_set('co', np.asarray(V, np.float32).ravel())
        F = np.asarray(F)
        me.loops.add(F.size)
        me.loops.foreach_set('vertex_index', F.astype(np.int32).ravel())
        me.polygons.add(len(F))
        me.polygons.foreach_set('loop_start', np.arange(0, F.size, F.shape[1], dtype=np.int32))
    me.update()
    me.validate()
    for p in me.polygons:
        p.use_smooth = True
    return me


# ------------------------------------------------------------------------------------------------------------ surfaces
def tex(name, kind):
    d = os.path.join(args.mat, name)
    for e in ('jpg', 'png'):
        f = os.path.join(d, f'{kind}.{e}')
        if os.path.exists(f):
            return f
    raise FileNotFoundError(f'{d}/{kind}')


def surface(name, src, scale=1.0, tint=(1, 1, 1), sat=1.0, bump=0.006, rough=(0.0, 1.0), dirt=0.75, edge=0.5, dirtc=(0.03, 0.026, 0.021), soil=0.0, stain=None, mask=None, ao=0.12):
    """A scanned surface projected from three sides, with grime in the hollows, worn edges, soil at the foot; stain: (colour, amount, frequency); mask: an attribute that lays `mask[1]` over it."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    N.clear()
    out = N.new('ShaderNodeOutputMaterial')
    bs = N.new('ShaderNodeBsdfPrincipled')
    L.new(bs.outputs[0], out.inputs[0])
    tc = N.new('ShaderNodeTexCoord')
    mp = N.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (1 / scale,) * 3
    L.new(tc.outputs['Object'], mp.inputs[0])

    def img(kind, data):
        t = N.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(tex(src, kind), check_existing=True)
        if data:
            t.image.colorspace_settings.name = 'Non-Color'
        t.projection = 'BOX'
        t.projection_blend = 0.25
        L.new(mp.outputs[0], t.inputs[0])
        return t

    def math_(op, a, b=None, clamp=False):
        q = N.new('ShaderNodeMath')
        q.operation = op
        q.use_clamp = clamp
        for i, v in enumerate((a, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                q.inputs[i].default_value = v
            else:
                L.new(v, q.inputs[i])
        return q.outputs[0]

    def mix(a, b, f, mode='MIX'):
        q = N.new('ShaderNodeMixRGB')
        q.blend_type = mode
        for i, v in ((0, f), (1, a), (2, b)):
            if isinstance(v, (int, float)):
                q.inputs[i].default_value = v
            elif isinstance(v, tuple):
                q.inputs[i].default_value = (*v[:3], 1)
            else:
                L.new(v, q.inputs[i])
        return q.outputs[0]

    def noise(freq, detail=4, rough_=0.6):
        q = N.new('ShaderNodeTexNoise')
        q.inputs['Scale'].default_value = freq
        q.inputs['Detail'].default_value = detail
        q.inputs['Roughness'].default_value = rough_
        L.new(tc.outputs['Object'], q.inputs['Vector'])
        return q.outputs[0]

    def ramp(v, a, b):
        q = N.new('ShaderNodeMapRange')
        q.inputs[1].default_value = a
        q.inputs[2].default_value = b
        q.clamp = True
        L.new(v, q.inputs[0])
        return q.outputs[0]

    d = img('diff', False)
    h = img('disp', True)
    r = img('rough', True)
    hs = N.new('ShaderNodeHueSaturation')
    hs.inputs['Saturation'].default_value = sat
    L.new(d.outputs[0], hs.inputs['Color'])
    col = mix(hs.outputs[0], tint, 1.0, 'MULTIPLY')
    geo = N.new('ShaderNodeNewGeometry')
    # worn edges are lighter
    pt = ramp(geo.outputs['Pointiness'], 0.52, 0.60)
    col = mix(col, (0.62, 0.58, 0.5), math_('MULTIPLY', pt, edge * 0.45), 'SOFT_LIGHT' if False else 'MIX')
    # grime in the hollows
    a = N.new('ShaderNodeAmbientOcclusion')
    a.samples = 8
    a.inputs['Distance'].default_value = ao
    grime = math_('MULTIPLY', math_('SUBTRACT', 1.0, ramp(a.outputs['AO'], 0.25, 0.9)), math_('ADD', 0.55, noise(9.0)), True)
    col = mix(col, dirtc, math_('MULTIPLY', grime, dirt, True))
    big = ramp(noise(1.6, 5), 0.45, 0.72)
    col = mix(col, (0.42, 0.39, 0.34), math_('MULTIPLY', big, 0.75), 'MULTIPLY')
    if soil:
        sep = N.new('ShaderNodeSeparateXYZ')
        L.new(tc.outputs['Object'], sep.inputs[0])
        q = math_('SUBTRACT', 1.0, ramp(math_('ADD', sep.outputs[2], math_('MULTIPLY', noise(5.0), -0.16)), 0.0, soil))
        col = mix(col, (0.035, 0.03, 0.022), math_('MULTIPLY', q, 0.8, True))
    if stain:
        q = ramp(noise(stain[2], 6, 0.65), stain[3] if len(stain) > 3 else 0.58, (stain[3] if len(stain) > 3 else 0.58) + 0.07)
        col = mix(col, stain[0], math_('MULTIPLY', q, stain[1], True))
    if mask:
        at = N.new('ShaderNodeAttribute')
        at.attribute_name = mask[0]
        col = mix(col, mask[1], math_('MULTIPLY', at.outputs['Fac'], mask[2] if len(mask) > 2 else 0.85, True))
    L.new(col, bs.inputs['Base Color'])
    q = N.new('ShaderNodeMapRange')
    q.inputs[3].default_value = rough[0]
    q.inputs[4].default_value = rough[1]
    L.new(r.outputs[0], q.inputs[0])
    L.new(math_('ADD', q.outputs[0], math_('MULTIPLY', grime, 0.12), True), bs.inputs['Roughness'])
    b = N.new('ShaderNodeBump')
    b.inputs['Strength'].default_value = 1.0
    b.inputs['Distance'].default_value = bump
    L.new(h.outputs[0], b.inputs['Height'])
    L.new(b.outputs[0], bs.inputs['Normal'])
    return m


# -------------------------------------------------------------------------------------------------------- low, uv, bake
def decimate(ob, tris):
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n > tris:
        # a first pass on very heavy meshes keeps the second one accurate
        m = ob.modifiers.new('d', 'DECIMATE')
        m.ratio = tris / n
        m.use_collapse_triangulate = True
        apply(ob)
    return ob


def low_of(high, tris, name=None):
    ob = add(high.data.copy(), name or high.name + '_low')
    ob.matrix_world = high.matrix_world.copy()
    decimate(ob, tris)
    ob.data.materials.clear()
    return ob


def unwrap(obs, margin=0.006, angle=58):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
        while o.data.uv_layers:
            o.data.uv_layers.remove(o.data.uv_layers[0])
        o.data.uv_layers.new(name='uv')
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, area_weight=0.6, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=margin, rotate=True)
    bpy.ops.object.mode_set(mode='OBJECT')


def bake(name, pairs, res=None, cage=0.02, dist=0.05, metal=0.0, ao_dist=0.35, ao_samples=32):
    """pairs: [(low, [high, ...]), ...] sharing one unwrap; writes the maps and the meshes."""
    res = res or args.res
    out = os.path.join(args.out, name)
    os.makedirs(out, exist_ok=True)
    sc = bpy.context.scene
    parts = {}
    for lo, _ in pairs:
        for p in lo.data.polygons:
            p.use_smooth = True
        parts.update(grab(lo))
    log(f"{name}: " + ', '.join(f"{lo.name} {len(lo.data.polygons)}" for lo, _ in pairs))
    # one bake for all the parts: set apart along x
    A_, B_ = [], []
    for i, (lo, his) in enumerate(pairs):
        for o in [lo, *his]:
            o.data = o.data.copy()
            o.data.transform(Matrix.Translation((i * 5.0, 0, 0)) @ o.matrix_world)
            o.matrix_world = Matrix.Identity(4)
        A_.append(lo)
        B_ += his

    def one(obs):
        bpy.ops.object.select_all(action='DESELECT')
        for o in obs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = obs[0]
        if len(obs) > 1:
            bpy.ops.object.join()
        return bpy.context.view_layer.objects.active

    lo = one(A_)
    hi = one(B_)
    ims = {}
    mat = bpy.data.materials.new('bake')
    mat.use_nodes = True
    node = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = node
    lo.data.materials.clear()
    lo.data.materials.append(mat)
    for k in ('diff', 'nor', 'rough', 'ao'):
        im = bpy.data.images.new(f'{name}_{k}', res, res, alpha=True, float_buffer=False)
        im.colorspace_settings.name = 'sRGB' if k == 'diff' else 'Non-Color'
        im.generated_color = (0, 0, 0, 0)
        ims[k] = im
    sc.world.light_settings.distance = ao_dist
    for k, typ, smp in (('diff', 'DIFFUSE', 5), ('nor', 'NORMAL', 5), ('rough', 'ROUGHNESS', 2), ('ao', 'AO', ao_samples)):
        node.image = ims[k]
        sc.cycles.samples = smp
        bpy.ops.object.select_all(action='DESELECT')
        hi.select_set(True)
        lo.select_set(True)
        bpy.context.view_layer.objects.active = lo
        kw = dict(type=typ, use_selected_to_active=True, cage_extrusion=cage, max_ray_distance=dist, use_clear=True, margin=0)
        if typ == 'DIFFUSE':
            kw['pass_filter'] = {'COLOR'}
        bpy.ops.object.bake(**kw)
        log(f'  {k}')
    A = {}
    for k in ims:
        a = np.empty(res * res * 4, np.float32)
        ims[k].pixels.foreach_get(a)
        A[k] = a.reshape(res, res, 4)[::-1]
    save_maps(out, A, metal)
    np.savez(os.path.join(out, 'mesh.npz'), **parts)


def grab(o):
    """verts, corner normals, corner uvs of a triangulated object."""
    me = o.data
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    T = np.empty(n * 3, np.int32)
    me.loop_triangles.foreach_get('loops', T)
    LV = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', LV)
    P = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', P)
    P = P.reshape(-1, 3)
    CN = np.empty(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', CN)
    UV = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers.active.data.foreach_get('uv', UV)
    k = o.name.replace('_low', '')
    return {f'{k}|pos': P[LV][T], f'{k}|nor': CN.reshape(-1, 3)[T], f'{k}|uv': UV.reshape(-1, 2)[T]}


def dilate(a, mask, n=24):
    """Bleeds the islands outward so mip levels do not pick up black."""
    a = a.copy()
    m = mask.copy()
    for _ in range(n):
        if m.all():
            break
        s = np.zeros_like(a)
        w = np.zeros(m.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            mm = np.roll(m, (dy, dx), (0, 1))
            s += np.roll(a, (dy, dx), (0, 1)) * mm[..., None]
            w += mm
        new = (~m) & (w > 0)
        a[new] = s[new] / w[new][:, None]
        m |= new
    if not m.all():
        a[~m] = a[m].mean(0)
    return a


def save_maps(out, A, metal):
    from PIL import Image
    mask = A['nor'][..., 3] > 0.5
    # rays that missed leave black: treated as empty
    mask &= A['diff'][..., :3].sum(-1) > 0.002
    d = dilate(A['diff'][..., :3], mask)
    n = dilate(A['nor'][..., :3], mask)
    r = dilate(A['rough'][..., :1], mask)
    o = dilate(A['ao'][..., :1], mask)
    sv = lambda a, f: Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(out, f))
    sv(d, 'diff.png')
    sv(n, 'nor.png')
    sv(np.concatenate([o, r, np.full_like(r, metal)], -1), 'arm.png')
    log(f'  {os.path.basename(out)}: {mask.mean() * 100:.0f} % of the map used')


# ================================================================================================================ TOMB
def arch(w, h, n=9):
    """The outline of a pointed arch: w wide, h to its point."""
    r = w * 0.95
    pts = [(-w / 2, 0), (w / 2, 0)]
    zc = h - math.sqrt(max(r * r - (r - w / 2) ** 2, 0))
    for i in range(n + 1):
        a = (i / n) * math.acos((r - w / 2) / r)
        pts.append((w / 2 - r + r * math.cos(a), zc + r * math.sin(a)))
    for i in range(n - 1, -1, -1):
        a = (i / n) * math.acos((r - w / 2) / r)
        pts.append((-(w / 2 - r + r * math.cos(a)), zc + r * math.sin(a)))
    return pts, zc


def arcade(S, W, H, bays, M, depth=0.05):
    """A blind arcade over a panel W x H standing at y = 0 (the core's face), built outward to -depth."""
    bw = W / bays
    aw = bw * 0.7
    ah = H * 0.86
    pts, zc = arch(aw, ah)
    fr = lambda x: M @ Matrix.Translation((x, 0, 0))
    # the wall between the arches: spandrels cut as polygons round each opening
    for b in range(bays):
        x = -W / 2 + bw * (b + 0.5)
        top = [p for p in pts[1:]] + [pts[0]]
        half = len(pts)
        # right half
        up = [p for p in pts[2:2 + 10]]  # springing .. apex on the right
        poly = [(aw / 2, 0)] + up + [(0, H), (bw / 2, H), (bw / 2, 0)]
        S.prism(poly, -depth, 0.01, fr(x))
        S.prism([(-px, pz) for px, pz in poly][::-1], -depth, 0.01, fr(x))
        # the roll moulding and a slender shaft on each side
        roll = [(aw / 2, 0)] + up + [(-px, pz) for px, pz in up[::-1]] + [(-aw / 2, 0)]
        q = [M @ Vector((x + px * 0.97, -depth - 0.004, pz)) for px, pz in roll]
        S.rod(q, 0.013, 10)
        for e in (-1, 1):
            p0 = M @ Vector((x + e * bw / 2, -depth - 0.006, 0.0))
            p1 = M @ Vector((x + e * bw / 2, -depth - 0.006, H))
            S.cyl(p0, p1, 0.02, 0.02, 12)
            S.ball(M @ Vector((x + e * bw / 2, -depth - 0.006, zc)), 0.031, (1, 1, 0.8))
        # a trefoil in the head of the arch
        c = M @ Vector((x, -depth * 0.35, zc + (ah - zc) * 0.28))
        for a in range(3):
            t = a * 2 * math.pi / 3 + math.pi / 2
            o = M.to_3x3() @ Vector((math.cos(t) * aw * 0.13, 0, math.sin(t) * aw * 0.13))
            S.ball(c + o, aw * 0.1, (1, 1, 1))


def tomb():
    reset()
    W, L, H = 0.94, 2.2, 0.62
    S = Solid()
    S.box((0, 0, 0.05), (W + 0.26, L + 0.26, 0.10)).box((0, 0, 0.13), (W + 0.16, L + 0.16, 0.07)).box((0, 0, 0.17), (W + 0.08, L + 0.08, 0.05))
    z0 = 0.18
    t = 0.13
    for e in (-1, 1):
        S.box((e * (W / 2 - t / 2), 0, z0 + H / 2), (t, L, H))
        S.box((0, e * (L / 2 - t / 2), z0 + H / 2), (W, t, H))
    S.box((0, 0, 0.16), (W - 0.1, L - 0.1, 0.1))
    I = Matrix.Translation((0, -L / 2, z0))
    arcade(S, W, H, 2, I)
    arcade(S, W, H, 2, Matrix.Rotation(math.pi, 4, 'Z') @ I)
    R = Matrix.Rotation(math.pi / 2, 4, 'Z') @ Matrix.Translation((0, -W / 2, z0))
    arcade(S, L, H, 5, R)
    arcade(S, L, H, 5, Matrix.Rotation(math.pi, 4, 'Z') @ R)
    chest = S.fuse('chest', 0.0078, wear=0.9, chip=0.014, seed=3)
    S = Solid()
    S.box((0, 0, 0.02), (W + 0.10, L + 0.10, 0.04)).box((0, 0, 0.06), (W + 0.2, L + 0.2, 0.05)).box((0, 0, 0.10), (W + 0.16, L + 0.16, 0.04))
    # a long cross on it, and a worn border
    S.box((0, 0.12, 0.125), (0.09, L * 0.72, 0.035)).box((0, 0.52, 0.125), (0.5, 0.09, 0.035))
    for e in (-1, 1):
        S.box((e * (W / 2 + 0.02), 0, 0.122), (0.035, L + 0.06, 0.03)).box((0, e * (L / 2 + 0.02), 0.122), (W + 0.06, 0.035, 0.03))
        for f in (-1, 1):
            S.ball((e * 0.25, 0.52, 0.128), 0.06, (0.5, 1.2, 0.4)).ball((0, 0.12 + f * L * 0.36, 0.128), 0.07, (1.2, 0.5, 0.4))
    lid = S.fuse('lid', 0.0065, wear=0.8, chip=0.012, seed=8)
    m = surface('stone', 'rock_boulder_cracked', 1.6, (0.47, 0.465, 0.445), 0.3, 0.009, (0.25, 1.0), 0.85, 0.55, soil=0.22, stain=((0.05, 0.055, 0.035), 0.6, 2.6, 0.6))
    m2 = surface('stone2', 'rock_boulder_cracked', 1.6, (0.5, 0.49, 0.47), 0.3, 0.009, (0.25, 1.0), 0.8, 0.55, stain=((0.05, 0.055, 0.035), 0.55, 2.2, 0.6))
    chest.data.materials.append(m)
    lid.data.materials.append(m2)
    a = low_of(chest, 2600)
    b = low_of(lid, 520)
    unwrap([a, b], 0.004)
    bake('tomb', [(a, [chest]), (b, [lid])], cage=0.02, dist=0.06)


# ============================================================================================================== COLUMN
def column():
    reset()
    S = Solid()
    S.box((0, 0, 0.09), (1.12, 1.12, 0.18)).box((0, 0, 0.21), (1.0, 1.0, 0.07))
    S.lathe([(0.49, 0.23), (0.52, 0.27), (0.52, 0.31), (0.48, 0.35), (0.44, 0.36), (0.425, 0.40), (0.47, 0.44), (0.47, 0.47), (0.42, 0.5), (0.40, 0.55)], seg=72)
    base = S.fuse('base', 0.0085, 0.9, 0.018, seed=2)
    S = Solid()
    prof = [(0.36, 0.0), (0.385, 0.012), (0.388, 0.05), (0.388, 0.2), (0.386, 0.4), (0.384, 0.6), (0.382, 0.8), (0.382, 0.9), (0.375, 0.94), (0.35, 0.952)]
    S.lathe(prof, seg=160, flute=20, fr=0.03, f0=2, f1=7)
    drum = S.fuse('drum', 0.008, 0.9, 0.02, seed=5, chips=0.56)
    S = Solid()
    S.lathe([(0.375, 0), (0.41, 0.03), (0.41, 0.07), (0.375, 0.1), (0.38, 0.2), (0.43, 0.34), (0.54, 0.46), (0.58, 0.5)], seg=72)
    for ring, (r, z, k, s) in enumerate(((0.40, 0.17, 12, 0.105), (0.45, 0.3, 12, 0.115))):
        for i in range(k):
            a = 2 * math.pi * (i + ring * 0.5) / k
            c = Vector((math.cos(a) * r, math.sin(a) * r, z))
            S.ball(c, s, (0.55, 0.55, 1.25))
            S.ball(c + Vector((math.cos(a) * 0.06, math.sin(a) * 0.06, 0.11)), s * 0.5, (1, 1, 0.7))
    for e in (-1, 1):
        for f in (-1, 1):
            S.ball((e * 0.46, f * 0.46, 0.45), 0.1, (1, 1, 1))
    S.box((0, 0, 0.55), (1.16, 1.16, 0.1)).box((0, 0, 0.62), (1.06, 1.06, 0.06))
    cap = S.fuse('cap', 0.0085, 0.9, 0.018, seed=11)
    # the broken end of a shaft
    S = Solid()
    S.lathe(prof[:7], seg=160, flute=20, fr=0.03, f0=2, f1=6)
    brk = S.fuse('broken', 0.008, 0.9, 0.02, seed=6)
    me = brk.data
    P = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', P)
    P = P.reshape(-1, 3).astype(np.float64)
    flat = P * [1, 1, 0]
    cut = 0.5 + 0.42 * P[:, 0] + 0.16 * (fbm(flat, 5.0, 21, 4) - 0.5) + 0.1 * (vnoise(flat, 13.0, 4) - 0.5)
    P[:, 2] = np.minimum(P[:, 2], cut + 0.02 * vnoise(P, 40, 3))
    me.vertices.foreach_set('co', P.astype(np.float32).ravel())
    me.update()
    m = surface('stone', 'rock_boulder_cracked', 2.1, (0.52, 0.51, 0.485), 0.3, 0.008, (0.25, 1.0), 0.9, 0.55, soil=0.3, stain=((0.06, 0.06, 0.04), 0.5, 2.4, 0.6))
    m2 = surface('stone2', 'rock_boulder_cracked', 2.1, (0.52, 0.51, 0.485), 0.3, 0.008, (0.25, 1.0), 0.9, 0.55, stain=((0.05, 0.05, 0.04), 0.55, 2.0, 0.58))
    base.data.materials.append(m)
    for o in (drum, cap, brk):
        o.data.materials.append(m2)
    L = [low_of(base, 420), low_of(drum, 620), low_of(cap, 900), low_of(brk, 560)]
    unwrap(L, 0.004, 64)
    bake('column', list(zip(L, [[base], [drum], [cap], [brk]])), cage=0.04, dist=0.1)


# ============================================================================================================== GRAVES
def graves():
    reset()
    hs = []
    m = surface('stone', 'mossy_rock', 1.1, (0.62, 0.6, 0.56), 0.55, 0.007, (0.3, 1.0), 0.8, 0.5, soil=0.35, stain=((0.05, 0.06, 0.03), 0.6, 3.0, 0.56))

    def slab(name, w, h, t, kind, seed):
        S = Solid()
        if kind == 'point':
            pts, zc = arch(w, h, 12)
            S.prism([(x, z if z else -0.12) for x, z in pts], -t / 2, t / 2)
            pts2, _ = arch(w * 0.78, h * 0.84, 12)
        elif kind == 'round':
            n = 20
            z1 = h - w / 2
            pts = [(-w / 2, -0.12), (w / 2, -0.12)] + [(math.cos(i / n * math.pi) * w / 2, z1 + math.sin(i / n * math.pi) * w / 2) for i in range(n + 1)]
            S.prism(pts, -t / 2, t / 2)
        # carving: a cross or a skull with wings, and lines that were a name
        y = -t / 2 - 0.004
        if kind == 'point':
            S.box((0, y, h * 0.66), (0.05, 0.03, 0.36)).box((0, y, h * 0.74), (0.24, 0.03, 0.05))
            r = []
            for i in range(25):
                a = 2 * math.pi * i / 24
                r.append((math.cos(a) * 0.088, y, h * 0.74 + math.sin(a) * 0.088))
            S.rod(r, 0.013, 8)
        else:
            S.ball((0, y + 0.01, h * 0.78), 0.075, (1, 0.45, 1.05)).box((0, y + 0.008, h * 0.7), (0.07, 0.03, 0.05))
            for e in (-1, 1):
                for k in range(4):
                    S.ball((e * (0.1 + k * 0.035), y + 0.012, h * 0.79 - k * 0.012), 0.05 - k * 0.006, (0.9, 0.3, 0.45))
        for k in range(5):
            wv = w * (0.62 - 0.07 * ((k * 7) % 3))
            for q in range(7):
                if (q * 5 + k * 3 + seed) % 6:
                    S.box((-wv / 2 + wv * (q + 0.5) / 7, y, h * 0.42 - k * 0.075), (wv / 9.5, 0.016, 0.028))
        return S.fuse(name, 0.0055, 0.9, 0.012, seed=seed, chips=0.55)

    hs.append(slab('graveA', 0.62, 1.22, 0.15, 'point', 3))
    hs.append(slab('graveB', 0.54, 0.98, 0.13, 'round', 12))
    S = Solid()  # a ring cross
    S.box((0, 0, 0.06), (0.52, 0.4, 0.24), taper=0.85).box((0, 0, 0.2), (0.38, 0.3, 0.12), taper=0.85)
    S.box((0, 0, 0.75), (0.17, 0.13, 1.1), taper=0.8).box((0, 0, 1.05), (0.62, 0.12, 0.15)).box((0, 0, 1.42), (0.15, 0.12, 0.26))
    ring = [(math.cos(2 * math.pi * i / 32) * 0.225, 0, 1.05 + math.sin(2 * math.pi * i / 32) * 0.225) for i in range(33)]
    S.rod(ring, 0.034, 12)
    S.ball((0, -0.06, 1.05), 0.065, (1, 0.6, 1))
    for k in range(5):
        S.ball((0, -0.07, 0.4 + k * 0.1), 0.04, (1.1, 0.5, 0.9))
    hs.append(S.fuse('graveC', 0.006, 0.9, 0.013, seed=17))
    for i, h in enumerate(hs):
        h.data.materials.append(m)
    L = [low_of(h, n) for h, n in zip(hs, (420, 420, 760))]
    unwrap(L, 0.004, 62)
    bake('graves', [(a, [b]) for a, b in zip(L, hs)], cage=0.015, dist=0.045)


# ============================================================================================================== BLOCKS
def blocks():
    reset()
    hs = []
    for i, (s, sd) in enumerate((((1.05, 0.72, 0.62), 4), ((0.72, 0.52, 0.46), 9), ((0.5, 0.42, 0.34), 15))):
        S = Solid()
        S.box((0, 0, s[2] / 2), s)
        if i == 0:
            S.box((0, -s[1] / 2, s[2] * 0.52), (0.4, 0.03, 0.3))
            r = [(math.cos(a * math.pi / 8) * 0.09, -s[1] / 2 - 0.016, s[2] * 0.52 + math.sin(a * math.pi / 8) * 0.09) for a in range(17)]
            S.rod(r, 0.01, 8).box((0, -s[1] / 2 - 0.016, s[2] * 0.52), (0.012, 0.02, 0.2))  # the Masons' mark
        hs.append(S.fuse(f'block{i}', 0.0075, 1.0, 0.022, 0.002, seed=sd, chips=0.5 if i else 0.58))
    # a rough lump split off
    S = Solid()
    S.ball((0, 0, 0.1), 0.2, (1.2, 0.9, 0.65)).ball((0.12, 0.05, 0.08), 0.13, (1, 1.1, 0.7)).box((-0.1, 0, 0.08), (0.2, 0.24, 0.16), 0.4, 0.3, 0.2)
    hs.append(S.fuse('lump', 0.006, 0.7, 0.03, 0.003, seed=31, chips=0.45))
    m = surface('stone', 'rock_boulder_cracked', 1.5, (0.5, 0.49, 0.47), 0.3, 0.011, (0.3, 1.0), 0.75, 0.6, stain=((0.05, 0.05, 0.035), 0.45, 2.2, 0.6))
    for h in hs:
        h.data.materials.append(m)
    L = [low_of(h, n) for h, n in zip(hs, (360, 300, 240, 150))]
    unwrap(L, 0.004, 62)
    bake('blocks', [(a, [b]) for a, b in zip(L, hs)], cage=0.025, dist=0.07)


# =============================================================================================================== CLOTH
def simulate(ob, frames, pins=None, quality=5, mass=0.3, bend=0.8, self_col=True, friction=12):
    sc = bpy.context.scene
    sc.frame_start = 1
    sc.frame_end = frames
    m = ob.modifiers.new('cloth', 'CLOTH')
    s = m.settings
    s.quality = quality
    s.mass = mass
    s.tension_stiffness = s.compression_stiffness = 18
    s.shear_stiffness = 6
    s.bending_stiffness = bend
    s.air_damping = 1.5
    if pins:
        s.vertex_group_mass = pins
    c = m.collision_settings
    c.collision_quality = 4
    c.distance_min = 0.008
    c.use_self_collision = self_col
    c.self_distance_min = 0.006
    c.friction = friction
    m.point_cache.frame_start = 1
    m.point_cache.frame_end = frames
    for f in range(1, frames + 1):
        sc.frame_set(f)
    apply(ob)


def grid(name, w, l, nx, ny, z=0.0):
    V = [((i / nx - 0.5) * w, (j / ny - 0.5) * l, z) for j in range(ny + 1) for i in range(nx + 1)]
    F = [(j * (nx + 1) + i, j * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i) for j in range(ny) for i in range(nx)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(V, [], F)
    me.update()
    return add(me, name)


def collider(ob, thick=0.01):
    ob.modifiers.new('col', 'COLLISION')
    ob.collision.thickness_outer = thick
    ob.collision.cloth_friction = 25
    return ob


def thicken(ob, t=0.008, sub=1):
    if sub:
        m = ob.modifiers.new('s', 'SUBSURF')
        m.levels = sub
        m.render_levels = sub
    m = ob.modifiers.new('t', 'SOLIDIFY')
    m.thickness = t
    m.offset = 0
    apply(ob)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def lying_body():
    """What is under the sheet: a lying figure of balls and rods, feet at -y."""
    S = Solid()
    for e in (-1, 1):
        S.rod([(e * 0.1, -0.02, 0.1), (e * 0.11, -0.42, 0.105), (e * 0.1, -0.8, 0.075)], 0.072).ball((e * 0.105, -0.88, 0.13), 0.06, (0.75, 0.6, 1.9))
        S.rod([(e * 0.19, 0.5, 0.1), (e * 0.26, 0.24, 0.09), (e * 0.14, 0.03, 0.19)], 0.045).ball((e * 0.05, 0.0, 0.215), 0.045, (1.3, 1.5, 0.7))
    S.ball((0, 0.08, 0.1), 0.17, (1.0, 0.95, 0.6)).ball((0, 0.36, 0.115), 0.2, (0.95, 1.15, 0.6)).ball((0, 0.74, 0.115), 0.1, (0.82, 1.1, 1.05)).cyl((0, 0.5, 0.09), (0, 0.72, 0.1), 0.055)
    S.ball((0, 0.73, 0.215), 0.02, (0.7, 1, 1.2))
    return S


def shroud():
    reset()
    his = []
    m = surface('linen', 'rough_linen', 0.35, (0.5, 0.455, 0.37), 0.7, 0.0011, (0.55, 1.0), 0.85, 0.25, (0.05, 0.038, 0.026), stain=((0.11, 0.028, 0.016), 0.8, 3.0, 0.6), ao=0.06)
    for k in range(2):
        b = lying_body().fuse(f'body{k}', 0.014, 0.6, 0.0, 0.0, seed=2)
        if k:
            b.rotation_euler = (0, 0, 0.0)
            b.scale = (0.94, 0.95, 1.05)
        collider(b)
        fl = grid('floor', 5, 5, 1, 1)
        collider(fl, 0.004)
        c = grid(f'sheet{k}', 1.12, 2.3, 62, 126, 0.42)
        c.rotation_euler = (0, 0, 0.05 - 0.13 * k)
        bpy.context.view_layer.update()
        c.data.transform(c.matrix_world)
        c.matrix_world = Matrix.Identity(4)
        simulate(c, 46, mass=0.4, bend=0.25, friction=20)
        log('  sheet settled')
        for o in (b, fl):
            bpy.data.objects.remove(o)
        thicken(c, 0.007, 1)
        c.data.materials.append(m)
        his.append(c)
    L = [low_of(h, 1500) for h in his]
    unwrap(L, 0.004, 66)
    bake('shroud', [(a, [b]) for a, b in zip(L, his)], cage=0.014, dist=0.04)


def altarcloth():
    reset()
    bx = Solid().box((0, 0, 0.5), (1.4, 1.1, 1.0)).fuse('block', 0.02, 0.5, 0, 0, seed=1)
    collider(bx, 0.008)
    c = grid('runner', 0.98, 2.02, 70, 144, 1.06)
    simulate(c, 55, mass=0.5, bend=0.5)
    bpy.data.objects.remove(bx)
    # torn hem
    me = c.data
    P = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', P)
    P = P.reshape(-1, 3)
    at = me.attributes.new('gold', 'FLOAT', 'POINT')
    nx = 71
    g = np.array([1.0 if (i % nx in (4, 5, nx - 6, nx - 5)) or (i // nx in (6, 7, 137, 138)) else 0.0 for i in range(len(P))], np.float32)
    # a cross on the part that hangs in front (rows near the front hem)
    for i in range(len(P)):
        x, y = i % nx - 35, i // nx
        if (abs(x) <= 2 and 12 <= y <= 40) or (abs(x) <= 9 and 28 <= y <= 32):
            g[i] = 1.0
    at.data.foreach_set('value', g)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    kill = []
    for v in bm.verts:
        i = v.index
        y = i // nx
        d = min(y, 144 - y) / 144
        if d < 0.11 * vnoise(np.array([[i % nx * 0.13, y * 0.02, 0]]), 1.0, 5)[0] ** 2:
            kill.append(v)
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    bm.to_mesh(me)
    bm.free()
    thicken(c, 0.007, 1)
    m = surface('velvet', 'velour_velvet', 0.5, (0.36, 0.05, 0.045), 0.3, 0.0012, (0.5, 0.95), 0.7, 0.35, (0.02, 0.008, 0.007), mask=('gold', (0.42, 0.27, 0.09), 0.75), stain=((0.09, 0.075, 0.06), 0.55, 4.0, 0.6), ao=0.06)
    c.data.materials.append(m)
    a = low_of(c, 900)
    unwrap([a], 0.004, 66)
    bake('altarcloth', [(a, [c])], cage=0.014, dist=0.04, res=512)


def banner():
    reset()
    nx, ny = 64, 190
    c = grid('banner', 1.36, 4.0, nx, ny)
    me = c.data
    for v in me.vertices:
        v.co = Vector((v.co.x, 0.02 * math.sin(v.co.x * 23 + v.co.y), v.co.y - 2.0 + 0.0))
    vg = c.vertex_groups.new(name='pin')
    top = [i for i in range((nx + 1) * ny, (nx + 1) * (ny + 1))]
    hooks = [top[k] for k in (0, 1, 15, 16, 17, 31, 32, 33, 47, 48, 49, 63, 64)]
    vg.add(hooks, 1.0, 'REPLACE')
    # the hooks sit closer together than the cloth is wide: it hangs in folds
    for i in hooks:
        me.vertices[i].co.x *= 0.86
    at = me.attributes.new('mark', 'FLOAT', 'POINT')
    g = np.zeros(len(me.vertices), np.float32)
    for i in range(len(g)):
        x = (i % (nx + 1)) / nx * 1.36 - 0.68
        z = (i // (nx + 1)) / ny * 4.0 - 4.0
        r = math.hypot(x, z + 1.25)
        if 0.3 < r < 0.38 or (abs(x) < 0.045 and -2.6 < z < -0.88) or (abs(x) < 0.2 and abs(z + 2.25) < 0.04) or (abs(abs(x) - 0.6) < 0.018):
            g[i] = 1
        if r < 0.12 or (r < 0.25 and abs(abs(math.atan2(z + 1.25, x)) % (math.pi / 4) - math.pi / 8) > 0.32):
            g[i] = 1
    at.data.foreach_set('value', g)
    bm = bmesh.new()
    bm.from_mesh(me)
    kill = []
    for v in bm.verts:
        i = v.index
        x = (i % (nx + 1)) / nx
        z = 1 - (i // (nx + 1)) / ny  # 0 top .. 1 bottom
        n = fbm(np.array([[x * 5, z * 3.2, 0]]), 1.0, 7, 4)[0]
        strip = vnoise(np.array([[x * 9, 0, 0]]), 1.0, 3)[0]
        if z > 0.62 + 0.38 * strip + 0.05 * n or (n > 0.76 and z > 0.12) or (min(x, 1 - x) < 0.05 * vnoise(np.array([[0, z * 14, 0]]), 1.0, 9)[0]):
            if i not in hooks:
                kill.append(v)
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    # drop scraps that hang on nothing
    bm.verts.ensure_lookup_table()
    seen = set()
    stack = [v for v in bm.verts if v.co.z > -0.03]
    seen.update(stack)
    while stack:
        v = stack.pop()
        for e in v.link_edges:
            o = e.other_vert(v)
            if o not in seen:
                seen.add(o)
                stack.append(o)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v not in seen], context='VERTS')
    bm.to_mesh(me)
    bm.free()
    simulate(c, 70, pins='pin', mass=0.25, bend=0.15, self_col=False, quality=7)
    thicken(c, 0.008, 1)
    m = surface('cloth', 'hessian_230', 0.28, (0.36, 0.055, 0.045), 0.25, 0.0012, (0.6, 1.0), 0.7, 0.2, (0.018, 0.012, 0.01), mask=('mark', (0.4, 0.33, 0.2), 0.7), stain=((0.055, 0.04, 0.03), 0.7, 1.4, 0.55), ao=0.08)
    c.data.materials.append(m)
    a = low_of(c, 1100)
    unwrap([a], 0.004, 66)
    bake('banner', [(a, [c])], cage=0.014, dist=0.04, res=1024)


# ================================================================================================================ IRON
class Iron:
    """Bars, rings and plates: the low model is laid out by hand from the same list as the high one (a decimator breaks thin bars)."""

    def __init__(self):
        self.H, self.L = Solid(), Solid()

    def bar(self, pts, r, seg=5, hi=12):
        self.H.rod(pts, r, hi)
        for i, (p, q) in enumerate(zip(pts[:-1], pts[1:])):
            p, q = Vector(p), Vector(q)
            d = (q - p).normalized() * r * 0.5
            self.L.cyl(p - (d if i else d * 0), q + (d if i < len(pts) - 2 else d * 0), r * 1.03, None, seg)
        return self

    def ring(self, c, R, r, axis='Z', n=14, hn=40, seg=4, a0=0.0, a1=2 * math.pi):
        def pts(k):
            o = []
            for i in range(k + 1):
                a = a0 + (a1 - a0) * i / k
                x, y = math.cos(a) * R, math.sin(a) * R
                o.append(Vector(c) + (Vector((x, y, 0)) if axis == 'Z' else Vector((x, 0, y)) if axis == 'Y' else Vector((0, x, y))))
            return o
        self.H.rod(pts(hn), r, 10)
        q = pts(n)
        for p, z in zip(q[:-1], q[1:]):
            d = (z - p).normalized() * r * 0.4
            self.L.cyl(p - d, z + d, r * 1.05, None, seg)
        return self

    def band(self, c, R, w, t, n=14):
        self.H.lathe([(R + t, -w / 2), (R + t, w / 2), (R - t, w / 2), (R - t, -w / 2)], c, 48)
        o = np.array([[math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n), 0] for i in range(n)])
        V = np.concatenate([o * (R + t) + [0, 0, -w / 2], o * (R + t) + [0, 0, w / 2], o * (R - t) + [0, 0, w / 2], o * (R - t) + [0, 0, -w / 2]]) + np.array(c)
        F = [(k * n + i, k * n + (i + 1) % n, ((k + 1) % 4) * n + (i + 1) % n, ((k + 1) % 4) * n + i) for k in range(4) for i in range(n)]
        self.L._add(V, F)
        return self

    def box(self, *a, **k):
        self.H.box(*a, **k)
        self.L.box(*a, **k)
        return self

    def lathe(self, prof, c=(0, 0, 0), n=14):
        self.H.lathe(prof, c, 56)
        self.L.lathe([(r * 1.012, z) for r, z in prof], c, n)
        return self

    def ball(self, c, r, s=(1, 1, 1)):
        self.H.ball(c, r, s)
        V = np.array([(0, 0, 1), (1, 0, 0), (0, 1, 0), (-1, 0, 0), (0, -1, 0), (0, 0, -1)], float) * 1.08 * r * np.array(s) + np.array(tuple(c))
        self.L._add(V, [(0, 1, 2), (0, 2, 3), (0, 3, 4), (0, 4, 1), (5, 2, 1), (5, 3, 2), (5, 4, 3), (5, 1, 4)])
        return self

    def done(self, name, mat, voxel=0.004, **k):
        h = self.H.fuse(name + '_high', voxel, wear=0.35, chip=0.002, rough=0.0009, chips=0.7, **k)
        h.data.materials.append(mat)
        me = bpy.data.meshes.new(name)
        me.from_pydata(np.concatenate(self.L.V).tolist(), [], self.L.F)
        me.update()
        lo = add(me, name)
        m = lo.modifiers.new('t', 'TRIANGULATE')
        apply(lo)
        lo.data.set_sharp_from_angle(angle=math.radians(76))
        return lo, h


def candle(I, x, y, z, h, r=0.026, seed=0):
    """A half-burnt candle: the wax ran down one side."""
    rng = np.random.default_rng(seed)
    I.H.lathe([(r * 1.25, 0), (r * 1.05, h * 0.2), (r, h * 0.7), (r * 1.06, h * 0.96), (r * 0.8, h)], (x, y, z), 20)
    for k in range(5):
        a = rng.uniform(0, 6.28)
        l = h * rng.uniform(0.3, 0.9)
        I.H.rod([(x + math.cos(a) * r, y + math.sin(a) * r, z + h * 0.98), (x + math.cos(a) * r * 1.12, y + math.sin(a) * r * 1.12, z + h - l)], r * 0.22, 8)
    I.L.lathe([(r * 1.32, 0), (r * 1.1, h)], (x, y, z), 6)


def iron():
    """The irons of the place: a candle stand, a hanging cage, a brazier, a ward bed, a chain with a hook, a pair of grave rails."""
    reset()
    rust = surface('rust', 'rusty_metal_02', 0.6, (0.42, 0.36, 0.32), 0.7, 0.0016, (0.35, 1.0), 0.8, 0.5, (0.02, 0.014, 0.01), ao=0.05)
    wax = surface('wax', 'marble_cliff_02', 0.8, (0.72, 0.62, 0.45), 0.5, 0.0004, (0.3, 0.7), 0.8, 0.0, (0.05, 0.035, 0.02), ao=0.04)
    sheet = surface('ticking', 'rough_linen', 0.35, (0.42, 0.38, 0.31), 0.6, 0.001, (0.6, 1.0), 0.8, 0.2, (0.04, 0.03, 0.02), stain=((0.10, 0.035, 0.02), 0.75, 2.6, 0.56), ao=0.08)
    P = []
    # a standing candelabrum of wrought iron: a tripod, a twisted stem, a ring of pans
    I = Iron()
    for a in (0.5, 2.594, 4.689):
        c, s = math.cos(a), math.sin(a)
        I.bar([(c * 0.02, s * 0.02, 0.24), (c * 0.13, s * 0.13, 0.16), (c * 0.24, s * 0.24, 0.02)], 0.014)
        I.ball((c * 0.25, s * 0.25, 0.02), 0.024)
    I.bar([(0, 0, 0.16), (0, 0, 1.42)], 0.017, 6)
    for z, r in ((0.24, 0.04), (0.8, 0.036), (1.3, 0.036)):
        I.ball((0, 0, z), r, (1, 1, 0.8))
    I.ring((0, 0, 1.4), 0.24, 0.011, n=12)
    W = Iron()
    spots = [(0, 0, 1.46, 0.26)]
    for k in range(6):
        a = k * math.pi / 3 + 0.2
        c, s = math.cos(a), math.sin(a)
        if k % 2 == 0:
            I.bar([(0, 0, 1.3), (c * 0.13, s * 0.13, 1.33), (c * 0.24, s * 0.24, 1.4)], 0.009, 4)
        I.lathe([(0.012, 0), (0.045, 0.02), (0.05, 0.03)], (c * 0.24, s * 0.24, 1.405), 7)
        spots.append((c * 0.24, s * 0.24, 1.425, (0.17, 0.1, 0.21, 0.13, 0.06, 0.18)[k]))
    I.lathe([(0.015, 0), (0.055, 0.02), (0.06, 0.03)], (0, 0, 1.44), 7)
    for k, (x, y, z, h) in enumerate(spots):
        candle(W, x, y, z, h, seed=k)
    P.append(I.done('stand', rust, 0.004, seed=2))
    P.append(W.done('standwax', wax, 0.0035, seed=3))
    # loose candles in their own run-off
    W = Iron()
    for k, (x, y, h, r) in enumerate(((0, 0, 0.24, 0.036), (0.085, 0.02, 0.15, 0.032), (-0.07, 0.05, 0.18, 0.03), (0.02, -0.085, 0.09, 0.036), (-0.09, -0.05, 0.06, 0.03))):
        candle(W, x, y, 0.004, h, r, seed=20 + k)
        W.H.ball((x, y, 0.0), 0.075, (1.2, 1, 0.16))
    W.L.lathe([(0.17, 0.0), (0.14, 0.012)], (0, 0, 0), 9)
    P.append(W.done('candles', wax, 0.0035, seed=4))
    # the hanging cage
    I = Iron()
    R = 0.33
    for z in (0.02, 0.62, 1.2):
        I.band((0, 0, z), R, 0.045, 0.006, 12)
    for k in range(8):
        a = k * math.pi / 4
        c, s = math.cos(a), math.sin(a)
        I.bar([(c * R, s * R, 0.0), (c * R, s * R, 1.2), (c * R * 0.62, s * R * 0.62, 1.48), (c * 0.03, s * 0.03, 1.6)], 0.011, 4)
        I.bar([(c * R, s * R, 0.02), (0, 0, 0.0)], 0.01, 4)
    I.ring((0, 0, 1.67), 0.06, 0.013, 'Y', 8)
    P.append(I.done('cage', rust, 0.0045, seed=5))
    # the brazier: a basket of bands on three legs, full of dead coal
    I = Iron()
    for a in (0.3, 2.394, 4.489):
        c, s = math.cos(a), math.sin(a)
        I.bar([(c * 0.36, s * 0.36, 0.0), (c * 0.25, s * 0.25, 0.42), (c * 0.33, s * 0.33, 0.9)], 0.017, 5)
    for z, r in ((0.5, 0.25), (0.68, 0.29), (0.88, 0.335)):
        I.band((0, 0, z), r, 0.05, 0.007, 14)
    for k in range(12):
        a = k * math.pi / 6
        c, s = math.cos(a), math.sin(a)
        I.bar([(c * 0.245, s * 0.245, 0.48), (c * 0.335, s * 0.335, 0.9)], 0.009, 4)
    I.lathe([(0.24, 0.46), (0.25, 0.49)], (0, 0, 0), 12)
    P.append(I.done('brazier', rust, 0.005, seed=6))
    # the ward bed
    I = Iron()
    for y, h in ((-0.98, 0.78), (0.98, 1.08)):
        I.bar([(-0.42, y, 0.0), (-0.42, y, h - 0.1), (-0.3, y, h), (0.3, y, h), (0.42, y, h - 0.1), (0.42, y, 0.0)], 0.018, 5)
        I.bar([(-0.42, y, 0.42), (0.42, y, 0.42)], 0.012, 4)
        for x in (-0.24, -0.08, 0.08, 0.24):
            I.bar([(x, y, 0.42), (x, y, h)], 0.009, 4)
        for x in (-0.42, 0.42):
            I.ball((x, y, 0.02), 0.03)
    for x in (-0.42, 0.42):
        I.bar([(x, -0.98, 0.36), (x, 0.98, 0.36)], 0.018, 4)
    P.append(I.done('bedframe', rust, 0.0045, seed=7))
    M = Solid()
    M.box((0, 0, 0.47), (0.82, 1.9, 0.15))
    rng = np.random.default_rng(4)
    for k in range(26):
        M.ball((rng.uniform(-0.3, 0.3), rng.uniform(-0.85, 0.6), 0.535), 0.11, (1.4, 1.3, 0.32))
    M.ball((0, 0.74, 0.57), 0.2, (1.55, 0.8, 0.45))
    m = M.fuse('mattress_high', 0.011, 1.0, 0.0, 0.0006, seed=9, chips=0.2)
    m.data.materials.append(sheet)
    P.append((low_of(m, 300, 'mattress'), m))
    # chain: eight links, and the hook
    I = Iron()
    for k in range(8):
        z = -0.075 * k
        n = 6
        pts = []
        for i in range(17):
            a = 2 * math.pi * i / 16
            x = math.cos(a) * 0.026
            zz = z - 0.05 + math.sin(a) * 0.026 + (0.026 if math.sin(a) > 0 else -0.026)
            pts.append((x, 0, zz) if k % 2 else (0, x, zz))
        I.H.rod(pts, 0.0095, 10)
        w, d = (0.074, 0.022) if k % 2 else (0.022, 0.074)
        I.L.box((0, 0, z - 0.05), (w, d, 0.122))
    P.append(I.done('chain', rust, 0.0028, seed=10))
    I = Iron()
    I.bar([(0, 0, 0.0), (0, 0, -0.16)], 0.017, 5)
    I.ring((0.075, 0, -0.17), 0.075, 0.017, 'Y', 7, 24, 5, math.pi, math.pi * 1.95)
    P.append(I.done('hook', rust, 0.004, seed=11))
    unwrap([p[0] for p in P], 0.0035, 62)
    bake('iron', [(a, [b]) for a, b in P], cage=0.012, dist=0.035, ao_dist=0.12, metal=0.55)


# ============================================================================================================== TIMBER
def timber():
    """Old oak: a beam, a pole, three boards, a split one, a spoked wheel, a wall ladder; low models laid out by hand."""
    reset()
    m = surface('oak', 'medieval_wood', 1.1, (0.36, 0.33, 0.29), 0.55, 0.006, (0.45, 1.0), 0.9, 0.45, (0.02, 0.016, 0.012), stain=((0.03, 0.028, 0.02), 0.6, 1.6, 0.56), ao=0.08)
    rust = surface('rust', 'rusty_metal_02', 0.6, (0.4, 0.34, 0.3), 0.7, 0.0014, (0.4, 1.0), 0.8, 0.4, (0.02, 0.014, 0.01), ao=0.05)
    P = []

    def one(name, I, vox, **k):
        lo, h = I.done(name, m, vox, **k)
        P.append((lo, h))
        return h

    def grain(h, ax, seed, depth):
        """Checks (long cracks) along the grain and a sawn, uneven face."""
        me = h.data
        n = len(me.vertices)
        V = np.empty(n * 3, np.float32)
        N = np.empty(n * 3, np.float32)
        me.vertices.foreach_get('co', V)
        me.vertices.foreach_get('normal', N)
        V, N = V.reshape(-1, 3).astype(np.float64), N.reshape(-1, 3)
        Q = V.copy()
        Q[:, ax] *= 0.07
        a = np.abs(fbm(Q, 26.0, seed, 3) - 0.5)
        d = -depth * (1 - sstep(0.0, 0.05, a)) * sstep(0.45, 0.6, fbm(V, 2.2, seed + 3, 2)) - depth * 0.35 * fbm(Q, 70.0, seed + 5, 2)
        me.vertices.foreach_set('co', (V + N * d[:, None]).astype(np.float32).ravel())
        me.update()

    I = Iron().box((0, 0, 1.5), (0.2, 0.2, 3.0))
    grain(one('beam', I, 0.0075, seed=1), 2, 1, 0.014)
    I = Iron()
    I.H.cyl((0, 0, 0), (0, 0, 2.4), 0.07, 0.058, 24)
    I.L.cyl((0, 0, 0), (0, 0, 2.4), 0.071, 0.059, 7)
    grain(one('pole', I, 0.006, seed=2), 2, 2, 0.008)
    for k, (w, t) in enumerate(((0.24, 0.045), (0.2, 0.04), (0.28, 0.05))):
        I = Iron().box((0, 0, 0), (2.4, w, t))
        grain(one(f'board{k}', I, 0.006, seed=3 + k), 0, 3 + k, 0.007)
    I = Iron()
    I.H.box((-0.2, 0, 0), (1.0, 0.22, 0.045))
    I.L.box((-0.2, 0, 0), (1.0, 0.22, 0.045))
    for k in range(6):
        y = -0.09 + k * 0.036
        l = (0.2, 0.42, 0.1, 0.3, 0.16, 0.36)[k]
        I.H.box((0.3 + l / 2 - 0.02, y, 0), (l, 0.034, 0.04), taper=0.7)
    for y, l in ((-0.055, 0.36), (0.05, 0.32)):
        I.L.prism([(0.28, -0.022), (0.3 + l, -0.01), (0.3 + l, 0.01), (0.28, 0.022)], y - 0.05, y + 0.05)
    grain(one('split', I, 0.005, seed=8), 0, 8, 0.007)
    # the wheel: felloes, spokes, hub, an iron tyre
    I = Iron()
    R = 0.46
    I.ring((0, 0, 0), R, 0.042, 'Y', 14, 48, 5)
    for k in range(10):
        a = k * math.pi / 5
        I.bar([(math.cos(a) * 0.06, 0, math.sin(a) * 0.06), (math.cos(a) * R, 0, math.sin(a) * R)], 0.021, 4)
    I.H.cyl((0, -0.12, 0), (0, 0.12, 0), 0.085, None, 28)
    I.L.cyl((0, -0.12, 0), (0, 0.12, 0), 0.087, None, 8)
    one('wheel', I, 0.0055, seed=9)
    I = Iron()
    for x in (-0.24, 0.24):
        I.box((x, 0, 2.1), (0.075, 0.06, 4.2))
    for k in range(12):
        if k not in (4, 9):
            I.H.cyl((-0.25, 0, 0.25 + k * 0.335), (0.25, 0, 0.25 + k * 0.335), 0.022, None, 14)
            I.L.cyl((-0.25, 0, 0.25 + k * 0.335), (0.25, 0, 0.25 + k * 0.335), 0.024, None, 4)
    I.H.cyl((-0.25, 0, 1.6), (0.12, -0.03, 1.32), 0.022, None, 14)
    I.L.cyl((-0.25, 0, 1.6), (0.12, -0.03, 1.32), 0.024, None, 4)
    grain(one('wallladder', I, 0.007, seed=10), 2, 10, 0.006)
    unwrap([p[0] for p in P], 0.004, 62)
    bake('timber', [(a, [b]) for a, b in P], cage=0.02, dist=0.05, ao_dist=0.12)


def bell():
    reset()
    S = Solid()
    outer = [(0.62, 0.0), (0.605, 0.035), (0.53, 0.1), (0.455, 0.2), (0.39, 0.34), (0.345, 0.5), (0.32, 0.66), (0.305, 0.82), (0.28, 0.94), (0.23, 1.0), (0.12, 1.03), (0.0, 1.03)]
    inner = [(0.0, 0.93), (0.18, 0.92), (0.225, 0.86), (0.25, 0.7), (0.275, 0.5), (0.32, 0.34), (0.385, 0.2), (0.46, 0.1), (0.545, 0.03), (0.56, 0.0)]
    S.lathe(inner + outer, seg=96)
    for z, r in ((0.9, 0.29), (0.87, 0.295), (0.58, 0.329), (0.55, 0.334), (0.2, 0.452), (0.17, 0.47), (0.13, 0.5)):
        S.rod([(math.cos(i / 48 * 2 * math.pi) * r, math.sin(i / 48 * 2 * math.pi) * r, z) for i in range(49)], 0.0085, 6)
    # letters that ran round it, worn past reading
    rng = np.random.default_rng(8)
    for k in range(34):
        a = k / 34 * 2 * math.pi
        if rng.uniform() < 0.85:
            S.box((math.cos(a) * 0.304, math.sin(a) * 0.304, 0.74), (0.016, 0.026 + 0.012 * rng.uniform(), 0.07), rz=a, ry=0.06)
    for a in (0, math.pi / 3, 2 * math.pi / 3):
        S.rod([(math.cos(a) * 0.14, math.sin(a) * 0.14, 1.0), (math.cos(a) * 0.15, math.sin(a) * 0.15, 1.12), (0, 0, 1.2), (-math.cos(a) * 0.15, -math.sin(a) * 0.15, 1.12), (-math.cos(a) * 0.14, -math.sin(a) * 0.14, 1.0)], 0.032, 12)
    S.rod([(0, 0, 0.92), (0.05, 0.02, 0.2)], 0.022, 12).ball((0.055, 0.022, 0.13), 0.075, (1, 1, 1.2))
    h = S.fuse('bell_high', 0.0072, 0.45, 0.004, 0.0007, seed=4, chips=0.7)
    me = h.data
    P = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', P)
    P = P.reshape(-1, 3)
    a = np.arctan2(P[:, 1], P[:, 0]) + math.pi / 2
    a = (a + math.pi) % (2 * math.pi) - math.pi
    w = 0.03 + 0.05 * (vnoise(P * [0, 0, 1], 9.0, 3) - 0.5)
    crack = np.exp(-((a - 0.4 * (vnoise(P * [0, 0, 1], 7.0, 6) - 0.5)) / (0.025 * (1 - P[:, 2] / 0.75).clip(0.05, 1))) ** 2) * (P[:, 2] < 0.7)
    r = np.hypot(P[:, 0], P[:, 1])
    P[:, :2] *= (1 - 0.05 * crack / np.maximum(r, 0.1))[:, None]
    me.vertices.foreach_set('co', P.ravel())
    me.update()
    h.data.materials.append(surface('bronze', 'rusty_metal_04', 0.9, (0.33, 0.33, 0.27), 0.6, 0.0014, (0.3, 0.9), 0.85, 0.5, (0.015, 0.018, 0.014), stain=((0.09, 0.17, 0.13), 0.55, 3.0, 0.55), ao=0.06))
    a = low_of(h, 1000, 'bell')
    unwrap([a], 0.004, 64)
    bake('bell', [(a, [h])], res=512, cage=0.016, dist=0.045, metal=0.6)


def tarp():
    """Stores under a tied sheet: the cloth fell over crates and barrels, simulated."""
    reset()
    S = Solid().box((-0.45, 0.05, 0.27), (0.8, 0.8, 0.54)).box((0.42, 0.1, 0.4), (0.72, 0.7, 0.8), 0.2).box((-0.4, 0.12, 0.68), (0.6, 0.45, 0.3), 0.3).cyl((-0.05, -0.32, 0), (-0.05, -0.32, 0.6), 0.2)
    b = S.fuse('stores', 0.02, 0.4, 0, 0, seed=1)
    collider(b, 0.012)
    fl = grid('floor', 6, 6, 1, 1)
    collider(fl, 0.006)
    c = grid('sheet', 2.9, 2.5, 88, 76, 0.98)
    simulate(c, 48, mass=0.5, bend=0.35, self_col=False, friction=25)
    for o in (b, fl):
        bpy.data.objects.remove(o)
    thicken(c, 0.008, 1)
    c.data.materials.append(surface('canvas', 'hessian_230', 0.45, (0.36, 0.33, 0.25), 0.6, 0.0012, (0.6, 1.0), 0.9, 0.25, (0.03, 0.024, 0.016), soil=0.22, stain=((0.045, 0.04, 0.026), 0.7, 1.6, 0.54), ao=0.1))
    a = low_of(c, 1000, 'tarp')
    unwrap([a], 0.004, 66)
    bake('tarp', [(a, [c])], res=1024, cage=0.016, dist=0.045)


# =============================================================================================================== BONES
def bones_module():
    """The signed-distance bones of build_bones.py (skull, jaw, thigh, ribs)."""
    import importlib.util
    f = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build_bones.py')
    src = open(f).read()
    src = src.replace("args = ap.parse_args(argv)", "args = ap.parse_args(['--out', '/tmp/x'] if True else argv)")
    head = src.split('\ndef lying_a')[0]
    spec = importlib.util.spec_from_loader('bb', loader=None)
    mod = importlib.util.module_from_spec(spec)
    mod.__file__ = f
    exec(compile(head, f, 'exec'), mod.__dict__)
    return mod


def bone_objs(bb):
    """High meshes in Blender axes: skull with jaw (face to -y), thigh bone (along x), its two ends at +-0.2."""
    Z = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], np.float64)  # y-up -> z-up
    out = {}
    for sd in (1, 2, 3):
        sk = bb.build(('skullS', sd, False), lambda: bb.skull_part(sd, missing=(2, 9) if sd != 2 else (4, 5, 12)))
        V, F = [sk.V], [sk.F]
        if sd != 2:
            jw = bb.build(('jawS', sd), lambda: bb.mandible_part(sd, missing=(10,)))
            R = bb.rot((1, 0, 0), math.radians(9))
            jv = (jw.V - bb.JAW_PIVOT) @ R.T + bb.JAW_PIVOT
            V.append(jv)
            F.append(jw.F + len(sk.V))
        out[f'skull{sd}'] = (np.concatenate(V) @ Z.T, np.concatenate(F))
    fm = bb.build(('femur', 1), lambda: bb.femur_part(1))
    P = fm.V @ Z.T
    P = P - (P.min(0) + P.max(0)) / 2
    ax = int(np.argmax(P.max(0) - P.min(0)))
    P = P[:, [ax] + [i for i in range(3) if i != ax]]
    if np.linalg.det(np.eye(3)[[ax] + [i for i in range(3) if i != ax]]) < 0:
        F = fm.F[:, ::-1]
    else:
        F = fm.F
    out['femur'] = (P, F)
    return out


def bone_meshes(B, m):
    """The bones light enough to heap up by the hundred."""
    me = {}
    for k, v in B.items():
        o = add(np_mesh(k, *v), k)
        decimate(o, 7000 if k == 'femur' else 24000)
        for p in o.data.polygons:
            p.use_smooth = True
        o.data.materials.append(m)
        me[k] = o.data.copy()
        bpy.data.objects.remove(o)
    return me


def bone_mat():
    return surface('bone', 'marble_cliff_02', 0.5, (0.62, 0.5, 0.33), 0.35, 0.0012, (0.3, 0.95), 1.0, 0.35, (0.045, 0.03, 0.017), stain=((0.09, 0.05, 0.024), 0.65, 9.0, 0.56), ao=0.035)


def place(me, name, loc, rot, s=1.0):
    ob = add(me, name)
    ob.matrix_world = Matrix.Translation(loc) @ rot.to_matrix().to_4x4() @ Matrix.Scale(s, 4)
    return ob


def join(obs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs:
        o.select_set(True)
        o.data = o.data.copy()
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.transform(ob.matrix_world)
    ob.matrix_world = Matrix.Identity(4)
    return ob


def skull():
    reset()
    B = bone_objs(bones_module())
    m = bone_mat()
    hs = []
    for k in ('skull1', 'skull2'):
        V, F = B[k]
        V = V - [0, 0, V[:, 2].min()]
        h = add(np_mesh(k, V, F), k)
        h.data.materials.append(m)
        hs.append(h)
    V, F = B['femur']
    h = add(np_mesh('femur', V - [0, 0, V[:, 2].min()], F), 'femur')
    h.data.materials.append(m)
    hs.append(h)
    L = [low_of(h, n) for h, n in zip(hs, (620, 520, 200))]
    unwrap(L, 0.004, 66)
    bake('skull', [(a, [b]) for a, b in zip(L, hs)], cage=0.006, dist=0.02, ao_dist=0.08, res=1024)


def ossuary():
    """A panel 1.2 x 1.2 m of skulls in courses between the ends of long bones."""
    reset()
    B = bone_objs(bones_module())
    m = bone_mat()
    rng = np.random.default_rng(5)
    me = bone_meshes(B, m)
    from mathutils import Euler
    obs = []
    W = 1.2
    back = Solid().box((0, 0.17, 0.6), (1.3, 0.04, 1.3)).fuse('back', 0.02, 0.2, 0, 0, seed=1)
    back.data.materials.append(surface('dark', 'brown_mud', 0.8, (0.12, 0.1, 0.08), 0.5, 0.01))
    z = 0.045
    row = 0
    while z < W + 0.05:
        if row % 3 == 2:
            n = 7
            for i in range(-1, n + 1):
                x = -W / 2 + (i + 0.5) * W / n
                k = ('skull1', 'skull2', 'skull3')[rng.integers(3)]
                obs.append(place(me[k], 's', (x + rng.normal(0, 0.006), 0.035 + rng.normal(0, 0.012), z + 0.055 + rng.normal(0, 0.006)), Euler((rng.normal(0.05, 0.1), rng.normal(0, 0.12), rng.normal(0, 0.18))), rng.uniform(0.96, 1.06)))
            z += 0.19
        else:
            n = 14
            for i in range(-1, n + 1):
                x = -W / 2 + (i + 0.5 * (row % 2)) * W / n
                r = Euler((rng.uniform(0, 6.28), 0, 0)).to_matrix().to_4x4()
                t = Euler((0, 0, -math.pi / 2 + rng.normal(0, 0.05))).to_matrix().to_4x4()
                ob = add(me['femur'], 'f')
                ob.matrix_world = Matrix.Translation((x + rng.normal(0, 0.006), 0.2 + rng.normal(0, 0.012), z + rng.normal(0, 0.006))) @ t @ r
                obs.append(ob)
            z += 0.078
        row += 1
    log(f'  {len(obs)} bones')
    h = join(obs, 'panel')
    # the low one: a relief over a grid, pressed onto the high one from in front
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(h, bpy.context.evaluated_depsgraph_get())
    nx = nz = 26
    lo = grid('panel_low', W, W, nx, nz)
    for v in lo.data.vertices:
        x, zz = v.co.x, v.co.y + W / 2
        q = bvh.ray_cast(Vector((max(-W / 2 + 0.004, min(W / 2 - 0.004, x)), -0.6, max(0.004, min(W - 0.004, zz)))), Vector((0, 1, 0)))
        y = q[0].y if q[0] is not None else 0.15
        v.co = Vector((x, min(y, 0.14), zz))
    uvl = lo.data.uv_layers.new(name='uv')
    for l in lo.data.loops:
        c = lo.data.vertices[l.vertex_index].co
        uvl.data[l.index].uv = ((c.x + W / 2) / W * 0.99 + 0.005, c.z / W * 0.99 + 0.005)
    bmod = lo.modifiers.new('t', 'TRIANGULATE')
    apply(lo)
    decimate(lo, 900)
    bake('ossuary', [(lo, [h, back])], cage=0.07, dist=0.3, ao_dist=0.12)


def bonepile():
    reset()
    B = bone_objs(bones_module())
    m = bone_mat()
    rng = np.random.default_rng(11)
    from mathutils import Euler
    me = bone_meshes(B, m)
    obs = []
    for lay in range(6):
        R = 0.52 * (1 - lay / 6.5)
        for i in range(int(26 * (1 - lay / 7))):
            a = rng.uniform(0, 6.28)
            r = R * math.sqrt(rng.uniform(0, 1))
            ob = add(me['femur'], 'f')
            ob.matrix_world = Matrix.Translation((math.cos(a) * r, math.sin(a) * r * 0.75, 0.03 + lay * 0.055 + rng.uniform(0, 0.02))) @ Euler((rng.uniform(0, 6.28), rng.normal(0, 0.18), rng.uniform(0, 6.28))).to_matrix().to_4x4()
            obs.append(ob)
        for i in range(int(8 * (1 - lay / 7))):
            a = rng.uniform(0, 6.28)
            r = R * rng.uniform(0.55, 1.05)
            k = ('skull1', 'skull2', 'skull3')[rng.integers(3)]
            obs.append(place(me[k], 's', (math.cos(a) * r, math.sin(a) * r * 0.75, 0.07 + lay * 0.058), Euler((rng.normal(-0.2, 0.4), rng.normal(0, 0.5), a + math.pi / 2 + rng.normal(0, 0.5)))))
    h = join(obs, 'pile')
    w = add(h.data.copy(), 'wrap')
    r = w.modifiers.new('r', 'REMESH')
    r.mode = 'VOXEL'
    r.voxel_size = 0.017
    apply(w)
    decimate(w, 1500)
    w.name = 'pile_low'
    w.data.materials.clear()
    unwrap([w], 0.004, 66)
    bake('bonepile', [(w, [h])], cage=0.03, dist=0.08, ao_dist=0.12)


# ============================================================================================================== GROWTH
def growth():
    reset()
    bb = bones_module()
    rng = np.random.default_rng(3)
    h = 0.009
    lo = np.array([-1.0, -0.95, -0.02])
    hi = np.array([1.0, 0.04, 1.35])
    n = np.ceil((hi - lo) / h).astype(int)
    ax = [lo[i] + h * np.arange(n[i]) for i in range(3)]
    X, Y, Z = np.meshgrid(*ax, indexing='ij')
    P = np.stack([X, Y, Z], -1).reshape(-1, 3).astype(np.float32)
    D = np.full(len(P), 9.0, np.float32)

    def smin(a, b, k):
        q = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
        return b + (a - b) * q - k * q * (1 - q)

    def near(c, r):
        return np.where(np.all(np.abs(P - np.asarray(c, np.float32)) < r, axis=1))[0]

    def ball(c, r, s=(1, 1, 1), k=0.06):
        i = near(c, r * max(s) + k * 2 + 0.03)
        q = (P[i] - np.asarray(c, np.float32)) / np.asarray(s, np.float32)
        D[i] = smin(D[i], (np.linalg.norm(q, axis=1) - r) * min(s), k)

    # the mat over the corner of wall and floor
    f1 = fbm(P[:, [0, 2, 1]] * [1, 1, 0], 3.0, 4, 4)
    f2 = fbm(P * [1, 1, 0], 3.0, 9, 4)
    wall = -P[:, 1] - 0.028 * sstep(0.12, 0.3, f1 * 1.5 - np.hypot(P[:, 0] / 0.95, (P[:, 2] - 0.1) / 1.25) * 0.62) * 2.2 + 0.0
    flo = P[:, 2] - 0.028 * sstep(0.12, 0.3, f2 * 1.5 - np.hypot(P[:, 0] / 0.95, (P[:, 1] + 0.05) / 0.95) * 0.62) * 2.2
    D = np.minimum(wall, flo).astype(np.float32) + 0.012
    for c, r in (((-0.12, -0.3, 0.2), 0.3), ((0.4, -0.36, 0.13), 0.2), ((-0.52, -0.34, 0.11), 0.17), ((0.14, -0.14, 0.62), 0.19), ((-0.3, -0.1, 0.78), 0.13), ((0.02, -0.07, 1.0), 0.09)):
        ball(c, r, (1, 0.9, 0.85), 0.11)
    # cords that creep away and hold on
    for i in range(26):
        onw = i % 2 == 0
        a = rng.uniform(-1.45, 1.45)
        L = rng.uniform(0.55, 1.0)
        ph = rng.uniform(0, 6)
        for q in range(46):
            t = q / 45
            w = 0.075 * math.sin(t * 8 + ph) * t
            x = math.sin(a) * L * t * 0.95 + w
            r = 0.12 + math.cos(a) * L * t * 0.95 + w * 0.6
            c = (x, -0.03 - 0.1 * (1 - t) ** 2, r) if onw else (x, -r, 0.03 + 0.09 * (1 - t) ** 2)
            ball(c, 0.036 * (1 - t) ** 0.7 + 0.006 + 0.004 * math.sin(t * 40 + ph), k=0.03)
    # sacs, tight and shining
    sacs = []
    for i in range(17):
        a = rng.uniform(-1.5, 1.5)
        q = rng.uniform(0.12, 0.42)
        c = (math.sin(a) * q * 1.3 - 0.03, -0.42 - 0.13 * rng.uniform(0, 1), 0.1 + rng.uniform(0, 0.34))
        r = rng.uniform(0.045, 0.085)
        sacs.append((c, r))
        ball(c, r, (1, 1, 1.35), 0.018)
    D = D - 0.004 * (fbm(P, 24.0, 5, 3) - 0.5) * 2 - 0.0025 * np.abs(np.sin(P[:, 0] * 60 + 6 * fbm(P, 5.0, 2, 2)))
    F3 = D.reshape(n)
    F3[0], F3[-1], F3[:, 0], F3[:, -1], F3[:, :, 0], F3[:, :, -1] = [np.maximum(q, 0.01) for q in (F3[0], F3[-1], F3[:, 0], F3[:, -1], F3[:, :, 0], F3[:, :, -1])]
    V, F = bb.surface_nets(F3.astype(np.float32), lo.astype(np.float32), h)
    me = np_mesh('growth', V, F)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    ob = add(me, 'growth')
    V = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', V)
    V = V.reshape(-1, 3)
    g = np.zeros(len(V), np.float32)
    for c, r in sacs:
        g = np.maximum(g, 1 - sstep(0.75, 1.15, np.linalg.norm((V - c) / [1, 1, 1.35], axis=1) / r))
    me.attributes.new('sac', 'FLOAT', 'POINT').data.foreach_set('value', g.astype(np.float32))
    m = surface('flesh', 'brown_mud', 0.6, (0.62, 0.2, 0.15), 0.8, 0.003, (0.12, 0.5), 0.95, 0.4, (0.03, 0.006, 0.006), mask=('sac', (0.42, 0.24, 0.13), 0.7), stain=((0.07, 0.012, 0.014), 0.7, 5.0, 0.52), ao=0.08)
    ob.data.materials.append(m)
    log(f'  growth high {len(me.polygons)}')
    a = low_of(ob, 2400)
    unwrap([a], 0.004, 66)
    bake('growth', [(a, [ob])], cage=0.014, dist=0.04)


ALL = dict(timber=timber, bell=bell, tarp=tarp, iron=iron, tomb=tomb, column=column, graves=graves, blocks=blocks, shroud=shroud, altarcloth=altarcloth, banner=banner, skull=skull, ossuary=ossuary, bonepile=bonepile, growth=growth)
if __name__ == '__main__':
    os.makedirs(args.out, exist_ok=True)
    for k in (args.only.split(',') if args.only else ALL):
        log(k)
        ALL[k]()
    log('done')
