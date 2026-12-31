"""THE LANTERN (ABYSSAL TETHER 3D) - bakes the hero carvings (statue_sculpt.py) for the game.

    python build_heroes.py sculpt NAME   (saint | atlas | window)   the field at full resolution -> CACHE/NAME.npz
    python build_heroes.py mesh NAME     decimated LODs with UVs (bpy) -> CACHE/NAME_lod.npz
    python build_heroes.py bake NAME     the maps, read straight out of the distance field -> CACHE/NAME_maps.npz
    python build_heroes.py pack          assets/models/heroes.glb + assets/textures/heroes_normal.webp / heroes_mask.webp
    python build_heroes.py all           everything (the three models side by side)

Needs numpy, scipy, scikit-image, pillow, xatlas and bpy (pip install). CACHE = $HEROES_CACHE or the system temp dir.

The sculpt is a volume, so nothing is ray traced: every texel of a decimated mesh is walked along the field's gradient to the sculpted surface,
its normal is the gradient there, and the occlusion is how much stone the field finds along a bundle of short cones over that point.
  heroes_normal   object-space normals (x along the wall, y up, z out), one tile per model
  heroes_mask     R occlusion, G what it is made of (0 stone, 0.5 iron and lead, 1 glass), B wear: 0.5 flat, up on worn edges, down in hollows
"""

import json
import math
import os
import struct
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.join(HERE, "..", "..", "public", "abyssal-tether-3d", "assets")
CACHE = os.environ.get("HEROES_CACHE") or os.path.join(tempfile.gettempdir(), "at3d-heroes")
ATLAS = 2048
# tile (x, y, w, h) in atlas pixels from the TOP left; LOD triangle counts; the sculpt's step
MODELS = {
    "saint": {"tile": (0, 0, 1024, 1024), "tris": (9000, 2600, 700), "h": 0.0021},
    "atlas": {"tile": (0, 1024, 1024, 1024), "tris": (7000, 2000, 600), "h": 0.0052},
    "window": {"tile": (1024, 0, 1024, 2048), "tris": (7600, 2200, 520), "h": 0.0095},
}


def cache(n):
    os.makedirs(CACHE, exist_ok=True)
    return os.path.join(CACHE, n)


def sculpt(name):
    import statue_sculpt as S

    B = S.STATUES[name](MODELS[name]["h"])
    v, f = B.mesh()
    np.savez(cache(name + ".npz"), d=B.d.astype(np.float32), lo=B.lo, h=B.h, v=v.astype(np.float32), f=f.astype(np.int32))
    print(name, "sculpted", B.n, len(f), "triangles")


# ---------------------------------------------------------------------------------------------------------------------
# meshes: decimate, drop what the wall hides, unwrap
# ---------------------------------------------------------------------------------------------------------------------
def coarse(name, z):
    """The surface the game's triangles are cut from: the sculpt without its weathering (the normal map has that)."""
    from scipy.ndimage import gaussian_filter
    from skimage.measure import marching_cubes

    d, lo, h = z["d"], z["lo"], float(z["h"])
    if name == "window":
        # a relief on a wall is a height map: the front-most surface over a grid (no loops behind the leads, no inside)
        step = 2
        inside = d < 0
        nz = d.shape[2]
        last = nz - 1 - np.argmax(inside[:, :, ::-1], axis=2)
        any_ = inside.any(axis=2)
        i, j = np.indices(last.shape)
        a, b = d[i, j, last], d[i, j, np.minimum(last + 1, nz - 1)]
        t = np.clip(a / np.minimum(a - b, -1e-6), 0, 1)
        top = np.where(any_, lo[2] + (last + t) * h, 0.0)
        # quarry crookedness and pits are the normal map's: flatten what is glass
        hh = np.maximum(gaussian_filter(top, 0.8), 0)[::step, ::step]
        hh[[0, -1], :] = 0
        hh[:, [0, -1]] = 0
        nx, ny = hh.shape
        X = lo[0] + np.arange(nx) * h * step
        Y = lo[1] + np.arange(ny) * h * step
        v = np.stack([np.repeat(X, ny), np.tile(Y, nx), hh.ravel()], axis=1)
        q = np.arange(nx * ny).reshape(nx, ny)
        A, B_, C, D = q[:-1, :-1].ravel(), q[1:, :-1].ravel(), q[1:, 1:].ravel(), q[:-1, 1:].ravel()
        f = np.concatenate([np.stack([A, B_, C], 1), np.stack([A, C, D], 1)])
        return v, f[v[f][:, :, 2].max(axis=1) > 2e-3]
    d = gaussian_filter(d, 1.1)
    d = np.pad(d, 1, constant_values=0.05)[::1, ::1, ::1]
    v, f, _, _ = marching_cubes(d, 0.0, spacing=(h,) * 3, step_size=2)
    v = v + lo - h
    return v, f[v[f][:, :, 2].max(axis=1) > h * 1.6]  # the back lies on the wall: never seen


def mesh(name):
    import bpy
    import scipy.sparse as sp
    from scipy.sparse.csgraph import connected_components

    z = np.load(cache(name + ".npz"))
    v, f = coarse(name, z)
    # crumbs are not worth a triangle
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]]])
    _, lab = connected_components(sp.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(v), len(v))), directed=False)
    f = f[np.bincount(lab)[lab[f[:, 0]]] > 400]
    used = np.unique(f)
    remap = np.zeros(len(v), np.int64)
    remap[used] = np.arange(len(used))
    v, f = v[used], remap[f]
    print(name, "coarse", len(f), "triangles")

    bpy.ops.wm.read_factory_settings(use_empty=True)

    def make(v, f, uv=None):
        for o in list(bpy.data.objects):
            bpy.data.objects.remove(o)
        me = bpy.data.meshes.new(name)
        me.vertices.add(len(v))
        me.vertices.foreach_set("co", np.asarray(v, np.float32).ravel())
        me.loops.add(len(f) * 3)
        me.loops.foreach_set("vertex_index", np.asarray(f, np.int32).ravel())
        me.polygons.add(len(f))
        me.polygons.foreach_set("loop_start", np.arange(0, len(f) * 3, 3, dtype=np.int32))
        if uv is not None:
            me.uv_layers.new(name="uv").data.foreach_set("uv", np.asarray(uv, np.float32).ravel())
        me.update(calc_edges=True)
        ob = bpy.data.objects.new(name, me)
        bpy.context.collection.objects.link(ob)
        bpy.context.view_layer.objects.active = ob
        ob.select_set(True)
        return ob

    def decimate(ob, tris):
        n = len(ob.data.polygons)
        if n > tris:
            m = ob.modifiers.new("d", "DECIMATE")
            m.ratio = tris / n
            m.use_collapse_triangulate = True
            bpy.ops.object.modifier_apply(modifier="d")

    def read(ob, uvs):
        m = ob.data
        m.calc_loop_triangles()
        nt = len(m.loop_triangles)
        vi = np.empty(nt * 3, np.int32)
        m.loop_triangles.foreach_get("vertices", vi)
        co = np.empty(len(m.vertices) * 3, np.float32)
        m.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        if not uvs:
            return co, vi.reshape(-1, 3), None
        li = np.empty(nt * 3, np.int32)
        m.loop_triangles.foreach_get("loops", li)
        uv = np.empty(len(m.loops) * 2, np.float32)
        m.uv_layers.active.data.foreach_get("uv", uv)
        return co, vi.reshape(-1, 3), np.clip(uv.reshape(-1, 2), 0, 1)[li]

    tw, th = MODELS[name]["tile"][2:]
    out = {}

    def store(lod, p, idx, uv):
        a, b, c = p[idx[:, 0]], p[idx[:, 1]], p[idx[:, 2]]
        idx = idx[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-9]
        out[f"p{lod}"], out[f"uv{lod}"], out[f"i{lod}"] = p.astype(np.float32), uv.astype(np.float32), idx
        u = uv[idx]
        e1, e2 = u[:, 1] - u[:, 0], u[:, 2] - u[:, 0]
        print(name, "lod", lod, len(idx), "tris", len(p), "verts, uv used %.2f" % (0.5 * np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum()))

    if name == "window":
        # the front projection: no seams, and the texture lies on it like a photograph
        lo, hi = v.min(0), v.max(0)
        pad = 6
        for lod, tris in enumerate(MODELS[name]["tris"]):
            ob = make(v, f) if lod == 0 else ob
            decimate(ob, tris)
            p, idx, _ = read(ob, False)
            uv = (p[:, :2] - lo[:2]) / (hi[:2] - lo[:2])
            uv = (uv * (np.array([tw, th]) - 2 * pad) + pad) / [tw, th]
            store(lod, p, idx, uv)
    else:
        import xatlas

        ob = make(v, f)
        decimate(ob, MODELS[name]["tris"][0])
        p, idx, _ = read(ob, False)
        at = xatlas.Atlas()
        at.add_mesh(p, idx.astype(np.uint32), vnormals(p.astype(np.float64), idx).astype(np.float32))
        co = xatlas.ChartOptions()
        co.max_cost = 7.0
        co.normal_deviation_weight = 1.1
        co.normal_seam_weight = 0.5
        co.roundness_weight = 0.01
        co.straightness_weight = 3.0
        co.max_iterations = 4
        po = xatlas.PackOptions()
        po.resolution = tw
        po.padding = 3
        po.bilinear = True
        po.bruteForce = False
        at.generate(co, po)
        vm, ix, uv = at[0]
        print(name, "charts", at.chart_count, "atlas", at.width, at.height, "count", at.atlas_count)
        if at.atlas_count > 1 or at.width > tw or at.height > th:  # did not fit at this density: let it choose the density
            po.texels_per_unit = at.texels_per_unit * 0.94 * math.sqrt(1 / max(1.0, at.atlas_count * 0.9))
            for _ in range(12):
                at = xatlas.Atlas()
                at.add_mesh(p, idx.astype(np.uint32), vnormals(p.astype(np.float64), idx).astype(np.float32))
                at.generate(co, po)
                if at.atlas_count == 1 and at.width <= tw and at.height <= th:
                    break
                po.texels_per_unit *= 0.95
            vm, ix, uv = at[0]
            print(name, "charts", at.chart_count, "atlas", at.width, at.height)
        uv = uv * [at.width, at.height] / [max(tw, at.width), max(th, at.height)]
        ix = ix.astype(np.int64)
        store(0, p[vm], ix, uv)
        ob = make(p[vm][:, :], ix, uv[ix].reshape(-1, 2))
        # weld the seams' doubled positions: the collapse keeps the UVs per corner
        import bmesh

        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bm.to_mesh(ob.data)
        bm.free()
        for lod in (1, 2):
            decimate(ob, MODELS[name]["tris"][lod])
            c, i, u = read(ob, True)
            key = np.concatenate([c[i.ravel()], np.round(u * 16384) / 16384], axis=1)
            uq, inv = np.unique(key, axis=0, return_inverse=True)
            store(lod, uq[:, :3], inv.reshape(-1, 3), uq[:, 3:])
    np.savez(cache(name + "_lod.npz"), **out)


# ---------------------------------------------------------------------------------------------------------------------
# maps
# ---------------------------------------------------------------------------------------------------------------------
class Field:
    def __init__(self, z):
        self.d, self.lo, self.h = z["d"], z["lo"], float(z["h"])
        # empty space past the grid: a sample outside reads the border
        from scipy.ndimage import map_coordinates

        self._mc = map_coordinates

    def at(self, p):
        q = ((p - self.lo) / self.h).T
        return self._mc(self.d, q, order=1, mode="nearest")

    def grad(self, p, e):
        g = np.stack([self.at(p + np.eye(3)[i] * e) - self.at(p - np.eye(3)[i] * e) for i in range(3)], axis=1)
        return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def vnormals(p, i):
    n = np.zeros_like(p, dtype=np.float64)
    fn = np.cross(p[i[:, 1]] - p[i[:, 0]], p[i[:, 2]] - p[i[:, 0]])
    # weld by position (uv seams split vertices)
    _, inv = np.unique(np.round(p, 6), axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    for k in range(3):
        np.add.at(n, inv[i[:, k]], fn)
    n = n[inv]
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def raster(uv, idx, W, H):
    """Per texel: the triangle that covers it and its barycentrics (texel centres, v up)."""
    tri = np.full((H, W), -1, np.int32)
    bar = np.zeros((H, W, 3), np.float32)
    P = uv * [W, H]
    for t, (a, b, c) in enumerate(idx):
        A, B, C = P[a], P[b], P[c]
        x0, x1 = int(max(0, math.floor(min(A[0], B[0], C[0]) - 0.5))), int(min(W, math.ceil(max(A[0], B[0], C[0]) + 0.5)))
        y0, y1 = int(max(0, math.floor(min(A[1], B[1], C[1]) - 0.5))), int(min(H, math.ceil(max(A[1], B[1], C[1]) + 0.5)))
        det = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])
        if x1 <= x0 or y1 <= y0 or abs(det) < 1e-9:
            continue
        X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        w1 = ((X - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (Y - A[1])) / det
        w2 = ((B[0] - A[0]) * (Y - A[1]) - (X - A[0]) * (B[1] - A[1])) / det
        w0 = 1 - w1 - w2
        m = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
        if not m.any():
            continue
        s = (slice(y0, y1), slice(x0, x1))
        tri[s][m] = t
        bar[s][m] = np.stack([w0, w1, w2], axis=2)[m]
    return tri, bar


def dilate(img, mask, n=10):
    img, mask = img.copy(), mask.copy()
    for _ in range(n):
        acc = np.zeros_like(img)
        cnt = np.zeros(mask.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            m = np.roll(mask, (dy, dx), (0, 1))
            acc += np.roll(img, (dy, dx), (0, 1)) * m[..., None]
            cnt += m
        new = (~mask) & (cnt > 0)
        img[new] = acc[new] / cnt[new][:, None]
        mask |= new
    return img


def bake(name):
    z, L = np.load(cache(name + ".npz")), np.load(cache(name + "_lod.npz"))
    F = Field(z)
    h = F.h
    W, H = MODELS[name]["tile"][2:]
    p, uv, idx = L["p0"].astype(np.float64), L["uv0"].astype(np.float64), L["i0"]
    vn = vnormals(p, idx)
    tri, bar = raster(uv, idx, W, H)
    ys, xs = np.nonzero(tri >= 0)
    t, b = idx[tri[ys, xs]], bar[ys, xs][:, :, None]
    P = (p[t] * b).sum(1)
    N0 = (vn[t] * b).sum(1)
    N0 /= np.maximum(np.linalg.norm(N0, axis=1, keepdims=True), 1e-9)
    # walk onto the sculpted surface (the field is not an exact distance: short steps along its own gradient)
    Q = P.copy()
    for _ in range(7):
        d = F.at(Q)
        g = F.grad(Q, h)
        Q -= g * np.clip(d, -3 * h, 3 * h)[:, None] * 0.9
    far = np.linalg.norm(Q - P, axis=1) > 14 * h
    Q[far] = P[far]
    N = F.grad(Q, h * 0.9)
    bad = (N * N0).sum(1) < -0.2  # slid through to the far side of something thin
    N[bad] = N0[bad]
    # occlusion: a bundle of cones round the normal, short steps to long ones
    k = 0.38 if name == "window" else (0.09 if name == "saint" else 0.2)  # the reach, in the model's metres
    ga = math.pi * (3 - math.sqrt(5))
    occ = np.zeros(len(Q))
    tot = 0.0
    ref = np.where(np.abs(N[:, 1:2]) < 0.9, [[0, 1.0, 0]], [[1.0, 0, 0]])
    T1 = np.cross(ref, N)
    T1 /= np.maximum(np.linalg.norm(T1, axis=1, keepdims=True), 1e-9)
    T2 = np.cross(N, T1)
    for i in range(14):
        c = 1 - (i + 0.5) / 14 * 0.86
        s = math.sqrt(1 - c * c)
        D = N * c + T1 * (s * math.cos(i * ga)) + T2 * (s * math.sin(i * ga))
        vis = np.ones(len(Q))
        for r in (0.06, 0.14, 0.28, 0.52, 1.0):
            q = Q + N * h + D * (k * r)
            wall = q[:, 2]  # the wall the piece hangs on occludes as well
            vis = np.minimum(vis, np.clip(np.minimum(F.at(q), wall + 0.5 * k * r) / (k * r * 0.42), 0, 1))
        occ += vis * c
        tot += c
    ao = np.clip(occ / tot, 0, 1)
    # wear: how the surface bends (field ahead of the surface minus behind it): edges up, hollows down
    cur = 0
    for r, w in ((2.2, 0.6), (5.0, 0.4)):
        e = r * h
        lap = sum(F.at(Q + np.eye(3)[i] * e) + F.at(Q - np.eye(3)[i] * e) for i in range(3)) / (6 * e)
        cur = cur + w * lap
    wear = np.clip(0.5 + cur * 1.9, 0, 1)
    kind = material(name, Q, N)

    def image(v):
        im = np.zeros((H, W, v.shape[1]), np.float32)
        im[ys, xs] = v
        return dilate(im, tri >= 0)

    nmap = image(N * 0.5 + 0.5)
    mask = image(np.stack([ao, kind, wear], axis=1))
    np.savez(cache(name + "_maps.npz"), n=nmap[::-1], m=mask[::-1])  # rows from the top
    # occlusion per vertex too: the far LODs keep their shading when the texture is minified
    print(name, "baked", len(Q), "texels; ao %.2f" % ao.mean(), "moved %.4f" % np.linalg.norm(Q - P, axis=1).mean(), "bad %.3f" % bad.mean())


def material(name, Q, N):
    """0 stone, 0.5 iron / lead, 1 glass."""
    k = np.zeros(len(Q))
    if name == "window":
        import statue_sculpt as S

        x, y, z = Q.T
        ins = 1.5 - 0.17
        inside = S.arch_dist(x, y, ins, 2.55 * ins / 1.5, 4.55) < 0.012
        qx, qy = 0.2, 0.3
        u, v = x / qx + y / qy, x / qx - y / qy
        e = (0.5 - np.maximum(np.abs(u - np.floor(u) - 0.5), np.abs(v - np.floor(v) - 0.5))) / math.hypot(1 / qx, 1 / qy)
        glass = inside & (z < 0.034) & (y > 0.24)
        k[glass] = 1.0
        k[glass & (e < 0.0125)] = 0.5
        # the iron bars in front of the glass
        bar = np.zeros(len(Q), bool)
        for i in range(7):
            bar |= (np.abs(y - (0.5 + 0.62 * i)) < (0.06 if i == 3 else 0.03)) & (z > 0.034) & (z < 0.075)
        for x0 in (0.34, 1.0):
            bar |= (np.abs(np.abs(x) - x0) < 0.03) & (z > 0.034) & (z < 0.09) & (y < 4.72)
        sx = np.abs(np.abs(x) - 0.675)
        stone = (np.abs(x) < 0.08) | (S.arch_dist(np.abs(x) - 0.675, y, 0.615, 0.86, 3.98) > -0.08) & (y > 3.9) | (sx > 0.62)
        k[inside & bar & ~stone & (y > 0.26)] = 0.5
    return k


# ---------------------------------------------------------------------------------------------------------------------
# pack: one GLB with every LOD (quantised), two textures
# ---------------------------------------------------------------------------------------------------------------------
def pack():
    from PIL import Image

    big_n = np.full((ATLAS, ATLAS, 3), 0.5, np.float32)
    big_n[..., 2] = 1
    big_m = np.zeros((ATLAS, ATLAS, 3), np.float32)
    big_m[..., 0] = 1
    big_m[..., 2] = 0.5
    bins, views, accs, meshes, nodes = [], [], [], [], []
    off = 0

    def push(arr, target, ctype, typ, norm=False, mm=None):
        nonlocal off
        raw = arr.tobytes()
        raw += b"\0" * (-len(raw) % 4)
        bv = {"buffer": 0, "byteOffset": off, "byteLength": len(raw), "target": target}
        if target == 34962:
            bv["byteStride"] = arr.strides[0]
        views.append(bv)
        bins.append(raw)
        off += len(raw)
        a = {"bufferView": len(views) - 1, "componentType": ctype, "count": len(arr) if target == 34962 else arr.size, "type": typ}
        if norm:
            a["normalized"] = True
        if mm is not None:
            a["min"], a["max"] = mm
        accs.append(a)
        return len(accs) - 1

    for name, M in MODELS.items():
        x, y, w, h = M["tile"]
        maps, L = np.load(cache(name + "_maps.npz")), np.load(cache(name + "_lod.npz"))
        big_n[y : y + h, x : x + w] = maps["n"]
        big_m[y : y + h, x : x + w] = maps["m"]
        ao = maps["m"][..., 0]
        p0 = L["p0"]
        lo, hi = p0.min(0), p0.max(0)
        c, s = (lo + hi) / 2, float((hi - lo).max() / 2)
        for lod in range(3):
            p, uv, idx = L[f"p{lod}"].astype(np.float64), L[f"uv{lod}"], L[f"i{lod}"]
            n = vnormals(p, idx)
            q = np.zeros((len(p), 4), np.int16)
            q[:, :3] = np.round(np.clip((p - c) / s, -1, 1) * 32767)
            nn = np.zeros((len(p), 4), np.int8)
            nn[:, :3] = np.round(n * 127)
            U = np.zeros((len(p), 2), np.uint16)
            U[:, 0] = np.round((x + uv[:, 0] * w) / ATLAS * 65535)
            U[:, 1] = np.round((y + (1 - uv[:, 1]) * h) / ATLAS * 65535)  # glTF: v from the top
            col = np.full((len(p), 4), 255, np.uint8)
            px = np.clip((uv[:, 0] * w).astype(int), 0, w - 1)
            py = np.clip(((1 - uv[:, 1]) * h).astype(int), 0, h - 1)
            col[:, :3] = np.round(np.clip(ao[py, px], 0, 1) * 255)[:, None]
            prim = {
                "attributes": {
                    "POSITION": push(q, 34962, 5122, "VEC3", True, (q[:, :3].min(0).tolist(), q[:, :3].max(0).tolist())),
                    "NORMAL": push(nn, 34962, 5120, "VEC3", True),
                    "TEXCOORD_0": push(U, 34962, 5123, "VEC2", True),
                },
                "indices": push(idx.astype(np.uint16).ravel(), 34963, 5123, "SCALAR"),
                "mode": 4,
            }
            meshes.append({"name": f"hero_{name}_lod{lod}", "primitives": [prim]})
            nodes.append({"name": f"hero_{name}_lod{lod}", "mesh": len(meshes) - 1, "translation": [float(v) for v in c], "scale": [s, s, s]})
    blob = b"".join(bins)
    doc = {
        "asset": {"version": "2.0", "generator": "build_heroes.py"},
        "extensionsUsed": ["KHR_mesh_quantization"],
        "extensionsRequired": ["KHR_mesh_quantization"],
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "accessors": accs,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }
    js = json.dumps(doc, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    out = os.path.join(GAME, "models", "heroes.glb")
    with open(out, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)))
        fh.write(struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + blob)
    n8 = Image.fromarray(np.round(np.clip(big_n, 0, 1) * 255).astype(np.uint8))
    m8 = Image.fromarray(np.round(np.clip(big_m, 0, 1) * 255).astype(np.uint8))
    tn, tm = os.path.join(GAME, "textures", "heroes_normal.webp"), os.path.join(GAME, "textures", "heroes_mask.webp")
    n8.save(tn, quality=90, method=6)
    m8.resize((ATLAS // 2, ATLAS // 2), Image.LANCZOS).save(tm, quality=86, method=6)
    for q in (out, tn, tm):
        print(os.path.relpath(q, HERE), os.path.getsize(q) // 1024, "KiB")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    if cmd == "all":
        for step in ("sculpt", "mesh", "bake"):
            ps = [subprocess.Popen([sys.executable, __file__, step, n]) for n in MODELS]
            if any(q.wait() for q in ps):
                sys.exit(1)
        pack()
    elif cmd == "pack":
        pack()
    else:
        {"sculpt": sculpt, "mesh": mesh, "bake": bake}[cmd](sys.argv[2])
