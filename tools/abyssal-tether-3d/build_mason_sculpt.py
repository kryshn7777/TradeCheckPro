"""THE LANTERN (ABYSSAL TETHER 3D) - THE MASON v3: from the sculpted volumes (mason_sculpt.py) to assets/models/mason_rig.glb.

    python build_mason_sculpt.py sculpt PART    the field -> CACHE/PART.npz
    python build_mason_sculpt.py mesh PART      three decimated LODs with UVs (bpy, xatlas) -> CACHE/PART_lod.npz
    python build_mason_sculpt.py bake PART      albedo, tangent-space normal, occlusion / roughness / metal -> CACHE/PART_maps.npz
    python build_mason_sculpt.py pack [OUT]     bones, clips, skins, atlases -> OUT/mason_rig.glb (PNG maps)
    python build_mason_sculpt.py all [OUT]      everything, four parts at a time
Then compress_glbs.mjs (meshopt) and compress_glb_textures.mjs (KTX2), in that order, on the result: see README.

Needs numpy, scipy, scikit-image, pillow, xatlas and bpy (pip install). CACHE = $MASON_CACHE or the system temp dir.

Bones and clips are the rig's own (mason_rig_core.py, mason_rig_clips.py: names and meaning unchanged) plus the ones that make the parts v2 only
floated in front of it a part of the body: tusk_L / tusk_R (in their sockets), sting_1..3 (the tail curls), nimbus (its hair hangs on it), arm_N_fMa/b (the fingers). Both atlases are
2048: MasonCrown (everything of the head) and MasonBody (column, legs, tail). Nothing is ray traced: normals, occlusion and wear are read out of
the distance fields, and what a texel is made of is what the volume remembers there.
"""

import io
import json
import math
import os
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_heroes as H  # noqa: E402
import mason_sculpt as M  # noqa: E402
from mason_sculpt import BONE, FLESH, HAIR, IRON, SKIN, STONE, TOOTH, WAX, gltf, sstep  # noqa: E402

MODELS = os.path.abspath(os.path.join(HERE, "..", "..", "public", "abyssal-tether-3d", "assets", "models"))
CACHE = os.environ.get("MASON_CACHE") or os.path.join(tempfile.gettempdir(), "at3d-mason")
ATLAS = 2048
Q = 256
REACH = 0.42  # m: how far a texel looks for what shades it
RAW = ((0.025, 0.5), (0.055, 0.3), (0.1, 0.2))  # (m, weight): the rings in which it looks for meat
GRAIN = 0.004  # m: the step the fine relief is differentiated over
THIN = {"nimbus", "claw", "arm", "rowL", "rowR", "fangs", "pick", "shin", "strings"}  # smoothed less before they are meshed
# part -> atlas (0 crown, 1 body), tile (x, y, w, h) from the TOP left, triangles per LOD (near, middle, far)
PARTS = {
    "cowl": (0, (0, 0, 1024, 1024), (4600, 2800, 1600)),
    "doorL": (0, (1024, 0, 512, 1024), (2550, 1500, 800)),
    "doorR": (0, (1536, 0, 512, 1024), (2550, 1500, 800)),
    "nimbus": (0, (0, 1024, 512, 512), (2500, 1500, 850)),
    "arm": (0, (0, 1536, 512, 512), (500, 300, 170)),
    "claw": (0, (512, 1024, 512, 512), (640, 380, 190)),
    "tusk": (0, (512, 1536, 512, 512), (560, 340, 190)),
    "jawL": (0, (1024, 1024, 512, 512), (1800, 1100, 600)),
    "jawR": (0, (1536, 1024, 512, 512), (1800, 1100, 600)),
    "fangs": (0, (1024, 1536, 512, 512), (860, 500, 280)),
    "gullet": (0, (1536, 1536, 256, 256), (440, 260, 150)),
    "strings": (0, (1536, 1792, 256, 256), (460, 280, 140)),
    "rowL": (0, (1792, 1536, 256, 256), (650, 360, 160)),
    "rowR": (0, (1792, 1792, 256, 256), (650, 360, 160)),
    "seg0": (1, (0, 0, 1024, 1024), (1300, 540, 360)),
    "seg1": (1, (1024, 0, 1024, 1024), (1300, 540, 360)),
    "seg2": (1, (0, 1024, 1024, 1024), (1300, 540, 360)),
    "sting": (1, (1024, 1024, 512, 512), (1250, 760, 420)),
    "thigh": (1, (1536, 1024, 512, 512), (460, 150, 110)),
    "shin": (1, (1024, 1536, 512, 512), (600, 190, 140)),
    "pick": (1, (1536, 1536, 512, 512), (180, 70, 50)),
}


def cache(n):
    os.makedirs(CACHE, exist_ok=True)
    return os.path.join(CACHE, n)


def sculpt(name):
    fn, h = M.PARTS[name]
    B = fn(h)
    np.savez(cache(name + ".npz"), d=B.d.astype(np.float32), m=B.m, lo=B.lo, h=B.h, **({"eyes": np.array([[k[0], *c, *n, r] for k, (c, n, r) in M.EYES_AT.items()])} if M.EYES_AT else {}))
    print(name, "sculpted", B.n, flush=True)


# ---------------------------------------------------------------------------------------------------------------------
# meshes
# ---------------------------------------------------------------------------------------------------------------------
def mesh(name):
    import bpy  # first: it makes bmesh importable
    import bmesh  # noqa: I001
    import scipy.sparse as sp
    import xatlas
    from scipy.ndimage import gaussian_filter
    from scipy.sparse.csgraph import connected_components
    from skimage.measure import marching_cubes

    atlas, (_, _, tw, th), tris = PARTS[name]
    z = np.load(cache(name + ".npz"))
    d, lo, h = z["d"], z["lo"], float(z["h"])
    d = gaussian_filter(d, 0.7 if name in THIN else 1.15)
    big = d.size > 3e7
    step = 3 if big else 2
    d = np.pad(d, step, constant_values=0.1)
    v, f, _, _ = marching_cubes(d, 0.0, spacing=(h,) * 3, step_size=step)
    v = v + lo - h * step
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]]])
    _, lab = connected_components(sp.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(v), len(v))), directed=False)
    n = np.bincount(lab)
    f = f[n[lab[f[:, 0]]] > max(250, 0.012 * n.max())]  # crumbs are not worth a triangle
    used = np.unique(f)
    remap = np.zeros(len(v), np.int64)
    remap[used] = np.arange(len(used))
    v, f = v[used], remap[f]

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

    def decimate(ob, t):
        n = len(ob.data.polygons)
        if n > t:
            m = ob.modifiers.new("d", "DECIMATE")
            m.ratio = t / n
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

    out = {}

    def store(lod, p, idx, uv):
        a, b, c = p[idx[:, 0]], p[idx[:, 1]], p[idx[:, 2]]
        idx = idx[np.linalg.norm(np.cross(b - a, c - a), axis=1) > 1e-9]
        out[f"p{lod}"], out[f"uv{lod}"], out[f"i{lod}"] = p.astype(np.float32), uv.astype(np.float32), idx
        return len(idx), len(p)

    ob = make(v, f)
    n0 = len(f)
    decimate(ob, tris[0])
    p, idx, _ = read(ob, False)
    vn = H.vnormals(p.astype(np.float64), idx).astype(np.float32)
    co = xatlas.ChartOptions()
    co.max_cost = 9.0
    co.normal_deviation_weight = 0.8
    co.normal_seam_weight = 0.4
    co.roundness_weight = 0.01
    co.straightness_weight = 2.0
    co.max_iterations = 4
    po = xatlas.PackOptions()
    po.resolution = tw
    po.padding = 3
    po.bilinear = True
    po.bruteForce = tw * th <= 512 * 512
    # xatlas fills squares: a tile twice as high as wide is two of them, the mesh cut across at half its surface
    ar = 0.5 * np.linalg.norm(np.cross(p[idx[:, 1]] - p[idx[:, 0]], p[idx[:, 2]] - p[idx[:, 0]]), axis=1)
    halves = [np.arange(len(idx))]
    if th == 2 * tw:
        o = np.argsort(p[idx][:, :, 1].mean(1))
        c = np.searchsorted(np.cumsum(ar[o]), ar.sum() / 2)
        halves = [o[:c], o[c:]]
    tpu = math.sqrt(tw * th * 0.9 / ar.sum())
    done = {}
    charts = 0
    while len(done) < len(halves):
        done, charts = {}, 0
        for k, part in enumerate(halves):
            use = np.unique(idx[part])
            loc = np.searchsorted(use, idx[part])
            po.texels_per_unit = tpu
            at = xatlas.Atlas()
            at.add_mesh(p[use], loc.astype(np.uint32), vn[use])
            at.generate(co, po)
            if at.atlas_count != 1 or at.width > tw or at.height > tw:
                tpu *= 0.965
                break
            vm, ix, uv = at[0]
            charts += at.chart_count
            done[k] = (use[vm], ix.astype(np.int64), uv * [at.width / tw, at.height / th] + [0, k * tw / th])
    vm = np.concatenate([done[k][0] for k in done])
    uv = np.concatenate([done[k][2] for k in done])
    ix = np.concatenate([done[k][1] + (len(done[0][0]) if k else 0) for k in done])
    s0 = store(0, p[vm], ix, uv)
    print(name, n0, "->", s0, "charts", charts, "texels/m %.0f" % tpu, end=" ")
    ob = make(p[vm], ix, uv[ix].reshape(-1, 2))
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bm.to_mesh(ob.data)
    bm.free()
    for lod in (1, 2):
        decimate(ob, tris[lod])
        c, i, u = read(ob, True)
        key = np.concatenate([c[i.ravel()], np.round(u * 16384) / 16384], axis=1)
        uq, inv = np.unique(key, axis=0, return_inverse=True)
        print(store(lod, uq[:, :3], inv.reshape(-1, 3), uq[:, 3:]), end=" ")
    print(flush=True)
    np.savez(cache(name + "_lod.npz"), **out)


# ---------------------------------------------------------------------------------------------------------------------
# maps
# ---------------------------------------------------------------------------------------------------------------------
def srgb(*c):
    return np.array([(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in c])


def mix(a, b, t):
    t = np.clip(t, 0, 1)
    return a * (1 - t[:, None]) + b * t[:, None]


def micro(kind, p):
    """The fine relief under the sculpt's own (metres), by material: grain and pores no voxel holds."""
    x, y, z = p.T
    fb = M.fbm
    if kind == STONE:
        return 0.006 * fb(x, y, z, 16, 301, 4) - 0.005 * sstep(0.36, 0.1, M.cells(x, y, z, 26, 302)) * sstep(0.4, 0.6, fb(x, y, z, 5, 303, 2))
    if kind == FLESH:
        w = fb(x, y, z, 4, 311, 2) * 0.12
        return 0.0045 * fb(x * 1.0 + w, y * 1.0 + w, z * 0.35, 34, 312, 3) + 0.004 * fb(x, y, z, 11, 313, 2)
    if kind == BONE:
        return 0.0035 * fb(x, y * 0.5, z * 0.5, 26, 321, 3) - 0.004 * sstep(0.32, 0.12, M.cells(x, y, z, 34, 322)) * sstep(0.45, 0.6, fb(x, y, z, 7, 323, 2)) - 0.005 * M.crack(x, y, z, 324, 5.0, 0.012)
    if kind == IRON:
        rust = sstep(0.45, 0.62, fb(x, y, z, 6, 331, 3))
        return 0.007 * sstep(0.1, 0.6, M.cells(x, y, z, 11, 332)) * (1 - rust) + 0.007 * fb(x, y, z, 30, 333, 3) * rust
    if kind == SKIN:
        # wrinkles that cross, pores that have sunk in, a few blisters
        w = fb(x, y, z, 4, 343, 2) * 0.2
        return 0.0055 * np.abs(fb(x + w, y * 1.6, z + w, 15, 341, 3) - 0.5) * 2 + 0.0022 * fb(x, y, z, 50, 342, 2) - 0.0035 * sstep(0.3, 0.08, M.cells(x, y, z, 40, 344)) + 0.004 * sstep(0.3, 0.1, M.cells(x, y, z, 13, 345)) * sstep(0.56, 0.66, fb(x, y, z, 4, 346, 2))
    if kind == HAIR:
        w = fb(x, y * 0.6, z, 3, 371, 2) * 0.1
        return 0.006 * fb(x * 1.4 + w, y * 0.08, z * 1.4 + w, 46, 372, 3)
    if kind == TOOTH:
        return 0.0016 * fb(x, y * 0.3, z, 40, 351, 2) - 0.003 * M.crack(x, y, z, 352, 6.0, 0.01)
    return 0.004 * fb(x, y * 0.5, z, 12, 361, 3)


def paint(name, kind, P, N, ao, wear, raw):
    """(albedo linear, roughness, metal) of every texel. Two colours carry the whole creature, white and red, and they stay clean: bloodless skin and
    bone against wet raw meat, black only in the hair and at the bottom of a hole. `raw` 0..1: how close the nearest meat is."""
    n = len(P)
    x, y, z = P.T
    fb = M.fbm
    col = np.zeros((n, 3))
    rough = np.full(n, 0.8)
    metal = np.zeros(n)
    big = fb(x, y, z, 1.6, 401, 3)
    mid = fb(x, y, z, 6.5, 402, 3)
    fine = fb(x, y, z, 24, 403, 3)
    edge = np.clip((wear - 0.52) * 3.2, 0, 1)
    pit = np.clip((0.5 - wear) * 3.0, 0, 1)
    dirt = np.clip(sstep(0.75, 0.25, ao) * 0.85 + pit * 0.6, 0, 1)
    up = np.clip(N[:, 1], 0, 1)

    m = kind == STONE
    c = mix(srgb(0.47, 0.45, 0.41) * np.ones((n, 1)), srgb(0.33, 0.325, 0.31), sstep(0.35, 0.65, big))
    c = mix(c, srgb(0.56, 0.52, 0.45), sstep(0.52, 0.72, mid) * 0.6)
    c = mix(c, srgb(0.2, 0.225, 0.19), sstep(0.55, 0.72, fb(x, y * 0.35, z, 2.2, 404, 3)) * 0.7)  # damp, a black-green bloom in streaks
    c = mix(c, srgb(0.67, 0.645, 0.58), edge * 0.75)
    c = mix(c, srgb(0.115, 0.1, 0.085), dirt * 0.85)  # soot in what lies deep
    c = mix(c, srgb(0.5, 0.485, 0.45), up * sstep(0.45, 0.7, fine) * 0.35)  # dust on the ledges
    c *= (0.86 + 0.28 * fine)[:, None]
    damp = sstep(0.56, 0.74, fb(x, y * 0.4, z, 1.9, 405, 3)) * (1 - edge)
    r = 0.88 - 0.1 * edge + 0.08 * (fine - 0.5) - 0.38 * damp
    col[m], rough[m] = c[m], r[m]

    deep = np.clip(sstep(0.5, 0.12, ao) * 0.8 + pit * 0.35, 0, 1)
    m = kind == FLESH
    fib = fb(x, y, z * 0.3, 18, 411, 3)
    c = mix(srgb(0.76, 0.27, 0.22) * np.ones((n, 1)), srgb(0.58, 0.12, 0.105), sstep(0.32, 0.68, mid))
    c = mix(c, srgb(0.86, 0.6, 0.52), sstep(0.6, 0.74, fib) * (0.25 + 0.6 * edge))  # tendon and fat where it stands out
    c = mix(c, srgb(0.24, 0.02, 0.022), deep)
    r = 0.4 - 0.14 * sstep(0.45, 0.65, mid) + 0.14 * fine
    col[m], rough[m] = c[m], r[m]

    m = kind == BONE
    c = mix(srgb(0.9, 0.855, 0.75) * np.ones((n, 1)), srgb(0.8, 0.73, 0.6), sstep(0.4, 0.7, mid))
    c = mix(c, srgb(0.96, 0.93, 0.86), edge * 0.6)
    c = mix(c, srgb(0.55, 0.13, 0.1), raw * 0.75)  # stained where it leaves the meat
    c = mix(c, srgb(0.3, 0.1, 0.075), deep * 0.85)
    c *= (0.93 + 0.14 * fine)[:, None]
    r = 0.52 - 0.14 * edge + 0.12 * (fine - 0.5)
    col[m], rough[m] = c[m], r[m]

    m = kind == IRON
    rust = np.clip(sstep(0.42, 0.6, fb(x, y, z, 6, 331, 3)) + dirt * 0.5 - edge * 0.55, 0, 1)
    c = mix(srgb(0.36, 0.345, 0.33) * np.ones((n, 1)), srgb(0.23, 0.215, 0.205), mid)
    ru = mix(srgb(0.36, 0.17, 0.075) * np.ones((n, 1)), srgb(0.17, 0.08, 0.05), sstep(0.35, 0.65, fine))
    c = mix(c, ru, rust)
    c = mix(c, srgb(0.58, 0.56, 0.53), edge * (1 - rust) * 0.7)
    r = 0.44 + 0.46 * rust + 0.12 * (fine - 0.5) - 0.12 * edge * (1 - rust)
    col[m], rough[m], metal[m] = c[m], r[m], (1 - rust * 0.92)[m]
    if name == "nimbus":  # it was gilded once
        g = m & (sstep(0.55, 0.62, fb(x, y, z, 3.1, 421, 3)) * (1 - rust) > 0.4)
        col[g] = (srgb(0.78, 0.56, 0.25) * np.ones((n, 1)) * (0.75 + 0.5 * fine)[:, None])[g]
        rough[g] = 0.38

    m = kind == SKIN  # there is no blood left in it: chalk white, a breath of grey and lilac, thin veins; angry red where it has torn
    c = mix(srgb(0.82, 0.785, 0.735) * np.ones((n, 1)), srgb(0.72, 0.69, 0.655), sstep(0.35, 0.7, big))
    c = mix(c, srgb(0.7, 0.62, 0.65), sstep(0.54, 0.72, fb(x, y, z, 2.7, 441, 3)) * 0.5)
    wx = fb(x, y, z, 3.0, 444, 2) * 0.5
    vein = np.clip(1 - np.abs(fb(x + wx, y + wx, z, 3.4, 445, 3) - 0.5) * 40, 0, 1)
    c = mix(c, srgb(0.45, 0.33, 0.42), vein * sstep(0.48, 0.62, fb(x, y, z, 1.4, 447, 2)) * 0.55)
    c = mix(c, srgb(0.9, 0.87, 0.82), edge * 0.5)
    c = mix(c, srgb(0.66, 0.16, 0.13), sstep(0.12, 0.75, raw) * 0.9)
    c = mix(c, srgb(0.3, 0.1, 0.09), deep * 0.8)
    c *= (0.94 + 0.12 * fine)[:, None]
    wet = sstep(0.52, 0.7, fb(x, y * 0.5, z, 2.4, 448, 3))
    col[m], rough[m] = c[m], (0.62 - 0.22 * wet - 0.25 * raw + 0.14 * (fine - 0.5))[m]

    m = kind == HAIR
    c = mix(srgb(0.085, 0.07, 0.06) * np.ones((n, 1)), srgb(0.035, 0.028, 0.026), sstep(0.3, 0.7, mid))
    c = mix(c, srgb(0.17, 0.135, 0.105), sstep(0.6, 0.75, fb(x * 1.4, y * 0.08, z * 1.4, 40, 451, 3)) * 0.6)
    col[m], rough[m] = c[m], (0.4 + 0.18 * (fine - 0.5))[m]

    m = kind == TOOTH
    c = mix(srgb(0.93, 0.89, 0.77) * np.ones((n, 1)), srgb(0.84, 0.74, 0.54), sstep(0.4, 0.7, mid))
    c = mix(c, srgb(0.5, 0.1, 0.075), np.clip(raw * 0.8 + deep * 0.7, 0, 1))
    c = mix(c, srgb(0.97, 0.95, 0.88), edge * 0.5)
    col[m], rough[m] = c[m], (0.26 + 0.16 * fine + 0.1 * deep)[m]

    m = kind == WAX
    c = mix(srgb(0.66, 0.59, 0.45) * np.ones((n, 1)), srgb(0.42, 0.33, 0.22), mid)
    c = mix(c, srgb(0.13, 0.1, 0.08), np.clip(dirt + sstep(0.6, 0.72, big), 0, 1))
    col[m], rough[m] = c[m], (0.42 + 0.2 * fine)[m]

    # blood: old and brown where it dried, still wet where it is thick
    blood = np.zeros(n)
    run = fb(x * 2.6, y * 0.35, z * 2.6, 2.2, 431, 3)
    if name in ("doorL", "doorR"):
        blood = sstep(0.5, 0.0, y) * sstep(0.54, 0.64, run) + sstep(1.35, 1.1, y) * sstep(0.6, 0.67, run) * sstep(1.05, 1.35, z)
    elif name in ("jawL", "jawR"):
        blood = sstep(-0.8, -0.35, y) * sstep(0.52, 0.63, run)
    elif name in ("rowL", "rowR", "fangs"):
        blood = sstep(0.55, 0.66, fb(x, y, z, 5, 432, 3)) * 0.8
    elif name == "tusk":
        q = M.tusk_curve(200)
        from scipy.spatial import cKDTree

        u = cKDTree(q).query(P)[1] / 200.0
        blood = sstep(0.62, 0.95, u + 0.35 * (fb(x, y, z, 4, 433, 3) - 0.5)) + sstep(0.2, 0.08, u) * 0.8
    elif name in ("claw", "pick"):
        blood = sstep(0.5, 0.62, fb(x, y, z, 6, 434, 3)) * (sstep(0.5, 1.0, z) if name == "claw" else sstep(-2.8, -3.6, y))
    elif name == "sting":
        blood = sstep(-5.8, -7.0, z)
    blood = np.clip(blood, 0, 1) * (kind != IRON * 1)
    bc = mix(srgb(0.52, 0.045, 0.035) * np.ones((n, 1)), srgb(0.33, 0.025, 0.022), sstep(0.35, 0.65, fine))
    col = mix(col, bc, blood * 0.9)
    rough = rough * (1 - blood) + blood * (0.24 + 0.2 * fine)
    metal = metal * (1 - blood)
    return np.clip(col, 0.002, 1), np.clip(rough, 0.18, 1), np.clip(metal, 0, 1)


def bake(name):
    z, L = np.load(cache(name + ".npz")), np.load(cache(name + "_lod.npz"))
    F = H.Field(z)
    h = F.h
    _, (_, _, W, Hh), _ = PARTS[name]
    p, uv, idx = L["p0"].astype(np.float64), L["uv0"].astype(np.float64), L["i0"]
    vn = H.vnormals(p, idx)
    tri, bar = H.raster(uv, idx, W, Hh)
    ys, xs = np.nonzero(tri >= 0)
    T = tri[ys, xs]
    t, b = idx[T], bar[ys, xs][:, :, None]
    P = (p[t] * b).sum(1)
    N0 = (vn[t] * b).sum(1)
    N0 /= np.maximum(np.linalg.norm(N0, axis=1, keepdims=True), 1e-9)
    # onto the sculpted surface
    Qp = P.copy()
    for _ in range(6):
        Qp -= F.grad(Qp, h) * np.clip(F.at(Qp), -3 * h, 3 * h)[:, None] * 0.9
    far = np.linalg.norm(Qp - P, axis=1) > 12 * h
    Qp[far] = P[far]
    N = F.grad(Qp, h * 0.9)
    bad = (N * N0).sum(1) < 0.0
    N[bad], Qp[bad] = N0[bad], P[bad]
    ref = np.where(np.abs(N[:, 1:2]) < 0.9, [[0, 1.0, 0]], [[1.0, 0, 0]])
    T1 = np.cross(ref, N)
    T1 /= np.maximum(np.linalg.norm(T1, axis=1, keepdims=True), 1e-9)
    T2 = np.cross(N, T1)
    # what it is made of: the voxel just under the surface
    q = np.clip(np.round((Qp - N * h * 0.7 - F.lo) / h).astype(int), 0, np.array(F.d.shape) - 1)
    kind = z["m"][q[:, 0], q[:, 1], q[:, 2]]
    # occlusion: near and far, along a bundle of cones
    ga = math.pi * (3 - math.sqrt(5))
    reach = REACH
    occ, tot = np.zeros(len(Qp)), 0.0
    for i in range(12):
        c = 1 - (i + 0.5) / 12 * 0.86
        s = math.sqrt(1 - c * c)
        D = N * c + T1 * (s * math.cos(i * ga)) + T2 * (s * math.sin(i * ga))
        vis = np.ones(len(Qp))
        for r in (0.05, 0.14, 0.32, 0.65, 1.0):
            vis = np.minimum(vis, np.clip(F.at(Qp + N * h + D * (reach * r)) / (reach * r * 0.42), 0, 1))
        occ += vis * c
        tot += c
    ao = np.clip(occ / tot, 0, 1)
    cur = 0
    for r, w in ((2.0, 0.6), (4.5, 0.4)):
        e = r * h
        cur = cur + w * sum(F.at(Qp + np.eye(3)[i] * e) + F.at(Qp - np.eye(3)[i] * e) for i in range(3)) / (6 * e)
    wear = np.clip(0.5 + cur * 1.7, 0, 1)
    # how near the meat is, along the surface: the torn edge of the skin is inflamed
    raw, mv = np.zeros(len(Qp)), z["m"]
    for r, w in RAW:
        for i in range(6):
            a = math.pi * (i / 3 + r * 0.5 / RAW[0][0])
            v = Qp + (T1 * math.cos(a) + T2 * math.sin(a)) * r - N * h * 1.4
            q = np.clip(np.round((v - F.lo) / h).astype(int), 0, np.array(F.d.shape) - 1)
            raw += w / 6 * (mv[q[:, 0], q[:, 1], q[:, 2]] == FLESH)
    col, rough, metal = paint(name, kind, Qp, N, ao, wear, np.clip(raw * 1.3, 0, 1))
    # the fine relief, by material
    e = GRAIN
    g1, g2 = np.zeros(len(Qp)), np.zeros(len(Qp))
    for k in np.unique(kind):
        m = kind == k
        h0 = micro(k, Qp[m])
        g1[m] = (micro(k, Qp[m] + T1[m] * e) - h0) / e
        g2[m] = (micro(k, Qp[m] + T2[m] * e) - h0) / e
    lim = 1.1
    g = np.sqrt(g1 * g1 + g2 * g2)
    s = np.minimum(1, lim / np.maximum(g, 1e-6))
    N = N - T1 * (g1 * s)[:, None] - T2 * (g2 * s)[:, None]
    N /= np.linalg.norm(N, axis=1, keepdims=True)
    # into the frame three.js rebuilds from the UV derivatives: per triangle T = dP/du, B = dP/dv (v up), over the interpolated normal
    e1, e2 = p[idx[:, 1]] - p[idx[:, 0]], p[idx[:, 2]] - p[idx[:, 0]]
    u1, u2 = uv[idx[:, 1]] - uv[idx[:, 0]], uv[idx[:, 2]] - uv[idx[:, 0]]
    # three: q1perp = q1 x N, q0perp = N x q0; T = q1perp st0.x + q0perp st1.x; B = q1perp st0.y + q0perp st1.y; both / max(|T|, |B|)
    q0, q1, s0, s1 = e1[T], e2[T], u1[T], u2[T]
    a, c = np.cross(q1, N0), np.cross(N0, q0)
    Tt = a * s0[:, :1] + c * s1[:, :1]
    Bt = a * s0[:, 1:] + c * s1[:, 1:]
    sgn = np.sign((np.cross(q0, q1) * N0).sum(1))[:, None]  # screen derivatives have the sign of a front face
    sc = 1 / np.sqrt(np.maximum(np.maximum((Tt * Tt).sum(1), (Bt * Bt).sum(1)), 1e-30))[:, None]
    Tt, Bt = Tt * sc * sgn, Bt * sc * sgn
    A = np.stack([Tt, Bt, N0], axis=2)
    det = np.linalg.det(A)
    ok = np.abs(det) > 1e-3
    nt = np.tile([0.0, 0, 1], (len(N), 1))
    nt[ok] = np.linalg.solve(A[ok], N[ok][:, :, None])[:, :, 0]
    nt[:, 2] = np.maximum(nt[:, 2], 0.12)
    nt /= np.linalg.norm(nt, axis=1, keepdims=True)

    def image(v):
        im = np.zeros((Hh, W, v.shape[1]), np.float32)
        im[ys, xs] = v
        return H.dilate(im, tri >= 0, 8)[::-1]

    enc = np.where(col <= 0.0031308, col * 12.92, 1.055 * col ** (1 / 2.4) - 0.055)
    np.savez(cache(name + "_maps.npz"), n=image(nt * 0.5 + 0.5), a=image(enc), o=image(np.stack([ao, rough, metal], 1)))
    print(name, "baked", len(Qp), "texels, ao %.2f" % ao.mean(), "moved %.4f" % np.linalg.norm(Qp - P, axis=1).mean(), "bad %.3f" % bad.mean(), "kinds", np.bincount(kind, minlength=10).tolist(), flush=True)


# ---------------------------------------------------------------------------------------------------------------------
# the creature
# ---------------------------------------------------------------------------------------------------------------------
def frame(origin, z, up, s=1.0, mirror=False):
    """A 4x4 that puts a part (its +z along `z`, its +y toward `up`) at `origin`, sculpt space."""
    z = np.asarray(z, float) / np.linalg.norm(z)
    y = np.asarray(up, float) - z * (np.asarray(up, float) @ z)
    y /= np.linalg.norm(y)
    x = np.cross(y, z)
    A = np.eye(4)
    A[:3, 0], A[:3, 1], A[:3, 2] = x * s * (-1 if mirror else 1), y * s, z * s
    A[:3, 3] = origin
    return A


G4 = np.diag([-1.0, 1.0, -1.0, 1.0])  # sculpt <-> glTF
ARM_ROOT = {0: (-1.55, 0.0368, 1.1281), 1: (-1.7, 1.5321, 0.9368), 2: (-0.9, 3.211, 0.6519), 3: (1.5, 2.409, 0.7344), 4: (1.55, 0.1342, 1.1056)}
ARM_WRIST = {0: (-2.35, -1.62, -0.55), 1: (-2.75, 0.75, -1.15), 2: (-1.35, 3.3, -1.5), 3: (2.45, 2.25, -1.35), 4: (2.5, -1.35, -0.62)}
RINGS = ((0.0, 0.45, 0.72, 0.72), (0.0, 0.64, 0.26, 0.82), (0.0, 0.8, -0.18, 0.9))  # arch_0..2: x, y, z (glTF), size


def pivots(eyes):
    """Every joint of the head (glTF)."""
    P = {
        "portal_comb_L0": (-1.45, 0.92, -0.36), "portal_comb_R0": (1.42, 0.86, -0.3), "portal_comb_L1": (-0.2, 1.2, -1.4), "portal_comb_R1": (0.2, 1.2, -1.4),
        "portal_hinge_0": gltf(M.JAW_JOINT), "portal_hinge_1": gltf([-M.JAW_JOINT[0], M.JAW_JOINT[1], M.JAW_JOINT[2]]),
        "gullet_0": (0, 0.5, 0.3), "gullet_1": (0, 0.42, 1.0), "gullet_2": (0, 0.36, 1.7),
    }
    for j, (x, y, z, _) in enumerate(RINGS):
        P["portal_arch_%d" % j] = (x, y, z)
    for n in range(5):
        P["arm_%d_0" % n], P["arm_%d_1" % n] = ARM_ROOT[n], ARM_WRIST[n]
    P.update({"pit_%d" % j: e[0] for j, e in eyes.items()})
    return {k: np.asarray(v, float) for k, v in P.items()}


def eye_table():
    """pit bone -> (centre glTF, the way it looks, radius): 0 and 3 are the big ones, the rest found stone to sit in while sculpting."""
    out = {}
    for m, j in ((1, 0), (-1, 3)):
        out[j] = (gltf(M.big_eye(m)), gltf([m * 0.1, -0.05, 1.0]), M.EYE_RS[m])
    ids = {1: [1, 2, 5], -1: [4, 6]}
    for part in ("doorL", "doorR"):
        side = 1 if part == "doorL" else -1
        for e in np.load(cache(part + ".npz"))["eyes"]:
            if e[0] == side:
                out[ids[side].pop(0)] = (gltf(e[1:4]), gltf(e[4:7]), float(e[7]))
    return dict(sorted(out.items()))


def eye_mesh(c, look, r, seg, rings):
    """A ball; the UV is the plane it looks through (the iris in the middle, the shader paints it)."""
    look = np.asarray(look, float) / np.linalg.norm(look)
    x = np.cross([0, 1.0, 0], look)
    x /= np.linalg.norm(x)
    y = np.cross(look, x)
    P, U, I = [], [], []
    for i in range(rings + 1):
        a = math.pi * 0.62 * i / rings  # the back is buried: only the cap that can be seen
        for j in range(seg):
            b = 2 * math.pi * j / seg
            d = look * math.cos(a) + (x * math.cos(b) + y * math.sin(b)) * math.sin(a)
            P.append(d)
            k = 0.5 * a / (math.pi * 0.62)
            U.append((0.5 + k * math.cos(b), 0.5 + k * math.sin(b)))
    for i in range(rings):
        for j in range(seg):
            a, b = i * seg + j, i * seg + (j + 1) % seg
            c2, d = a + seg, b + seg
            if i:
                I.append((a, b, d))
            I.append((a, d, c2))
    P, I = np.array(P), np.array(I)
    n = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    if (n * P[I[:, 0]]).sum() < 0:
        I = I[:, ::-1]
    return np.asarray(c) + P * r, P, np.clip(U, 0, 1), I


def pack(out_dir):
    import mason_rig_clips as K
    import mason_rig_core as C
    import mason_rig_gltf as G
    from PIL import Image

    eyes = eye_table()
    PV = pivots(eyes)
    ch = {k: np.asarray(v, float) for k, v in M.CHAIN.items()}

    def col(a, b, l):
        A = np.eye(4)
        A[:3, 3] = a
        A[:3, 1] = (np.asarray(b) - a) / l
        return A

    U = np.eye(4)
    U[:3, 3] = ch["hip"]
    tpl = dict(U=U, L=col(ch["knee"], ch["ankle"], 2.065), H=col(ch["toe"], ch["tip"], 0.94))

    def head_geometry(_kit):
        info = {k: dict(c=v, lo=v, hi=v, n=1, pivot=v) for k, v in PV.items()}
        info["arms"] = {n: dict(root=PV["arm_%d_0" % n], wrist=PV["arm_%d_1" % n]) for n in range(5)}
        info["pits"] = {j: dict(c=e[0], dir=np.asarray(e[1]) / np.linalg.norm(e[1])) for j, e in eyes.items()}
        info["v2"] = True
        return info

    C.head_geometry = head_geometry
    rig, layout = C.build_rig(None, tpl)
    for s, nm in ((1, "tusk_L"), (-1, "tusk_R")):
        rig.add(nm, "crown", gltf([s * M.TUSK_ROOT[0], M.TUSK_ROOT[1], M.TUSK_ROOT[2]]), 0.5)
    rig.add("nimbus", "crown", (0, 1.5, 0.95), 0.5)
    # the tail's curve starts at the last block; its joints
    tail_z = (C.NVERT + 1) * C.P0 - 0.52
    tc = M.sting_curve(240)
    joint = [int(240 * t) for t in (0.1, 0.32, 0.54, 0.76)]
    jp = [gltf(tc[j]) + [0, 0, tail_z] for j in joint]
    par = "tail_0"
    for j in range(1, 4):
        rig.add("sting_%d" % j, par, jp[j], 0.5)
        par = "sting_%d" % j

    # the hands: every finger has two joints of its own, the thumb one (part space -> where each hand is)
    chains = M.finger_chains()

    def hand_place(n):
        """(arm's frame, hand's frame) of arm n: part space -> sculpt space."""
        r, w = gltf(PV["arm_%d_0" % n]), gltf(PV["arm_%d_1" % n])
        d = w - r
        s = np.linalg.norm(d) / 2.45
        out = np.array([r[0] + w[0], (r[1] + w[1]) - 1.6, 0.0])
        fwd = d / np.linalg.norm(d) * 0.8 + np.array([-0.25 * np.sign(r[0]), -0.1, 0.9])
        return frame(r, d, out, s, r[0] < 0), frame(w, fwd, out + [0, 0.4, 0.5], 1.12 * s, r[0] < 0)

    hands = {}
    for n in range(5):
        A = G4 @ hand_place(n)[1]
        at = lambda p, A=A: A[:3, :3] @ p + A[:3, 3]
        axis = lambda v, A=A: [round(float(x), 5) for x in (lambda u: u / np.linalg.norm(u))(np.linalg.det(A[:3, :3]) * np.linalg.inv(A[:3, :3]).T @ np.array(v, float))]
        fingers = []
        for f, pts in enumerate(chains):
            names = ["arm_%d_f%d%s" % (n, f, j) for j in ("ab" if f < 4 else "a")]
            par = "arm_%d_1" % n
            for j, nm in enumerate(names):
                rig.add(nm, par, at(pts[1 + j]), 0.2)
                par = nm
            # turning about `curl` by a positive angle closes the finger; about `side`, it spreads
            curl = [1, 0, 0] if f < 4 else np.cross(pts[2] - pts[1], [-0.75, -0.65, 0.1])
            fingers.append(dict(bones=names, curl=axis(curl), side=axis([0, 1, 0]), out=round((f - 1.5) / 1.5, 3) if f < 4 else 1.0))
        hands[n] = fingers

    def fingers_of(n):
        """bones(p, kind) of a hand: each vertex belongs to its nearest finger, by how far along it lies."""
        def along(p, pts):
            best, s, acc = np.full(len(p), 9.0), np.zeros(len(p)), 0.0
            for a, b in zip(pts[:-1], pts[1:]):
                l = np.linalg.norm(b - a)
                t = ((p - a) @ (b - a)) / (l * l)
                end = b is pts[-1]
                tc_ = np.clip(t, 0, 1.6 if end else 1)
                d = np.linalg.norm(p - a - tc_[:, None] * (b - a), axis=1)
                on = d < best
                best, s = np.where(on, d, best), np.where(on, acc + tc_ * l, s)
                acc += l
            return best, s

        def bones(p, k):
            D = [along(p, c) for c in chains]
            f = np.argmin([d for d, _ in D], axis=0)
            ja, jb, w = np.full(len(p), bi["arm_%d_1" % n]), np.full(len(p), bi["arm_%d_1" % n]), np.zeros(len(p))
            for i, pts in enumerate(chains):
                m = f == i
                l0, l1 = np.linalg.norm(pts[1] - pts[0]), np.linalg.norm(pts[2] - pts[1])
                s = D[i][1] - l0
                nm = [bi[b] for b in hands[n][i]["bones"]]
                near = m & ((s < l1 * 0.5) | (i == 4))
                jb[near], w[near] = nm[0], sstep(-0.07, 0.07, s[near])
                far = m & ~near
                if i < 4:
                    ja[far], jb[far], w[far] = nm[0], nm[1], sstep(l1 - 0.06, l1 + 0.06, s[far])
            return ja, jb, w

        return bones

    atlas = [{k: np.zeros((ATLAS, ATLAS, 3), np.float32) for k in "ano"} for _ in range(2)]
    for a in atlas:
        a["n"][:] = (0.5, 0.5, 1)
        a["o"][:] = (1, 1, 0)
    L = {}
    for name, (at, (x, y, w, h), _) in PARTS.items():
        maps = np.load(cache(name + "_maps.npz"))
        for k in "ano":
            atlas[at][k][y : y + h, x : x + w] = maps[k]
        z = np.load(cache(name + "_lod.npz"))
        vol = np.load(cache(name + ".npz"))
        lo, hh, mm = vol["lo"], float(vol["h"]), vol["m"]
        L[name] = []
        for lod in range(3):
            p, uv, idx = z[f"p{lod}"].astype(np.float64), z[f"uv{lod}"], z[f"i{lod}"]
            n = H.vnormals(p, idx)
            q = np.clip(np.round((p - n * hh * 1.2 - lo) / hh).astype(int), 0, np.array(mm.shape) - 1)
            L[name].append(dict(p=p, n=n, i=idx, kind=mm[q[:, 0], q[:, 1], q[:, 2]], uv=np.stack([(x + uv[:, 0] * w) / ATLAS, (y + (1 - uv[:, 1]) * h) / ATLAS], 1)))
        print(name, [len(e["i"]) for e in L[name]], end="; ")
    print()

    bi = rig.index
    parts = [[], []]

    def put(lod, name, l, A, bones, grp):
        """bones(p (part space), kind) -> (bone a, bone b or None, weight of b): names or arrays."""
        m = L[name][l]
        A = G4 @ A  # part -> sculpt space -> glTF
        A3 = A[:3, :3]
        P = m["p"] @ A3.T + A[:3, 3]
        N = m["n"] @ np.linalg.inv(A3)
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        I = m["i"][:, ::-1] if np.linalg.det(A3) < 0 else m["i"]
        a, b, w = bones(m["p"], m["kind"])
        n = len(P)
        ja = np.full(n, bi[a]) if isinstance(a, str) else np.array(a)
        jb = np.full(n, -1) if b is None else (np.full(n, bi[b]) if isinstance(b, str) else np.array(b))
        w = np.zeros(n) if b is None else np.broadcast_to(np.asarray(w, float), (n,)).copy()
        full = w > 0.997
        ja, jb, w = np.where(full, jb, ja), np.where(full | (w < 0.003), -1, jb), np.where(full | (w < 0.003), 0.0, w)
        mask = np.zeros((n, 4))
        k = m["kind"]
        mask[:, 0] = k == FLESH
        mask[:, 1] = (k == BONE) | (k == TOOTH)
        if name == "nimbus":  # how far down its strand a hair is (0 at the scalp): the shader stirs it by that
            mask[:, 2] = np.where(k == HAIR, 0.08 + 0.92 * sstep(2.9, 0.2, m["p"][:, 1]), 0.0)
        mask[:, 3] = k == SKIN
        parts[lod].append(dict(P=P, N=N, UV=m["uv"], I=I, mat=PARTS[name][0], grp=grp, ja=ja, jb=jb, wb=w, mask=mask))

    E = np.eye(4)
    rigid = lambda b: (lambda p, k: (b, None, 0.0))
    for lod in (0, 1):
        n0 = 2 if lod else 0

        def neck(p, k):  # the rope of muscle inside the mantle goes back into the first length of the body
            r = np.hypot(p[:, 0], p[:, 1] - np.interp(-p[:, 2], [0.2, 1.0, 1.85], [0.9, 0.4, 0.0]))
            return "crown", "spine_00", np.where(k == FLESH, sstep(-0.75, -1.55, p[:, 2]) * sstep(1.3, 1.12, r), 0.0)

        def segdist(p, pts, m):
            d = np.full(len(p), 9.0)
            for a, b in zip(pts[:-1], pts[1:]):
                a, b = np.array(a) * [m, 1, 1], np.array(b) * [m, 1, 1]
                t = np.clip(((p - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
                d = np.minimum(d, np.linalg.norm(p - a - t[:, None] * (b - a), axis=1))
            return d

        def hang(p, k, s, d):  # the cords the jaw hangs on: with the jaw below, with the cheek above. The bone beside them is not one of them
            m = 1 if s == "L" else -1
            bone = np.minimum(segdist(p, ((1.42, 0.58, -0.1), (1.36, 0.1, 0.06), (1.2, -0.42, 0.3)), m) - 0.24, segdist(p, ((1.26, 0.3, 0.1), (1.14, -0.3, 0.42)), m) - 0.16)
            return "portal_hinge_%d" % d, "portal_comb_%s0" % s, np.where((k == FLESH) & (np.abs(p[:, 0]) > 0.7) & (bone > 0), sstep(-0.28, 0.75, p[:, 1]), 0.0)

        put(lod, "cowl", n0, E, neck, 0)
        # the hair hangs from the scalp: the further down, the more of it is the swinging bone's
        put(lod, "nimbus", n0, E, lambda p, k: ("crown", "nimbus", sstep(3.1, 0.9, p[:, 1])), 0)
        # the strings belong to both halves of the face
        put(lod, "strings", n0, E, lambda p, k: ("portal_comb_L0", "portal_comb_R0", np.clip(0.5 - p[:, 0] / 0.6, 0, 1)), 0)
        for s, d in (("L", 0), ("R", 1)):
            put(lod, "door" + s, n0, E, rigid("portal_comb_%s0" % s), 0)
            put(lod, "row" + s, n0, E, rigid("portal_comb_%s1" % s), 0)
            put(lod, "jaw" + s, n0, E, lambda p, k, s=s, d=d: hang(p, k, s, d), 0)
        for j, (x, y, z, s) in enumerate(RINGS):
            put(lod, "fangs", max(n0, 1 if j == 0 else 0), frame(gltf([x, y, z]), (0, 0, 1), (math.sin(0.35 * j), math.cos(0.35 * j), 0), s), rigid("portal_arch_%d" % j), 0)

        def throat(p, k):
            z = -0.3 - p[:, 2] * 0.0 + p[:, 2] * 0.62 + 0.45  # sculpt z of the vertex once placed
            t = np.clip((-0.3 - z) / 0.7, 0, 2)
            i = np.minimum(t.astype(int), 1)
            g = np.array([bi["gullet_0"], bi["gullet_1"], bi["gullet_2"]])
            return g[i], g[i + 1], t - i

        put(lod, "gullet", n0, frame((0, 0.5, 0.15), (0, 0.05, 1), (0, 1, 0), 0.62), throat, 0)
        for n in range(5):
            A0, A1 = hand_place(n)
            # skin and muscle run through the joints: into the hood at the shoulder, into the hand at the wrist
            put(lod, "arm", n0, A0, lambda p, k, n=n: ("arm_%d_0" % n, np.where(p[:, 2] > 1.2, bi["arm_%d_1" % n], bi["crown"]), np.where(p[:, 2] > 1.2, sstep(2.1, 2.5, p[:, 2]), sstep(0.25, -0.2, p[:, 2]))), 0)
            put(lod, "claw", n0, A1, fingers_of(n), 0)
        for s, nm in ((1, "tusk_L"), (-1, "tusk_R")):
            A = np.eye(4)
            A[0, 0] = s
            A[:3, 3] = [s * M.TUSK_ROOT[0], M.TUSK_ROOT[1], M.TUSK_ROOT[2]]
            put(lod, "tusk", n0, A, rigid(nm), 0)
        # the eyes
        for j, (c, look, r) in eyes.items():
            big = r > 0.2
            P, N, UV, I = eye_mesh(c, look, r, *((20, 8) if big and not lod else (12, 4) if big else (10, 4) if not lod else (6, 2)))
            n = len(P)
            parts[lod].append(dict(P=P, N=N, UV=UV, I=I, mat=2, grp=0, ja=np.full(n, bi["pit_%d" % j]), jb=np.full(n, -1), wb=np.zeros(n), mask=np.tile([1.0 if big else 0.0, 1.0 if j == 3 else 0.0, (j * 0.37) % 1.0, 0], (n, 1))))
        # the column
        for k in range(C.NVERT - 1):
            A = np.eye(4)
            A[:3, 3] = gltf([0, 0, (k + 1) * C.P0])
            nxt = "spine_%02d" % (k + 1)
            put(lod, "seg%d" % ((k * 2 + (k // 3)) % 3), n0 or (0 if k < 9 else 1), A,
                lambda p, kk, k=k, nxt=nxt: ("spine_%02d" % k, nxt, sstep(-0.25, -1.14, p[:, 2]) * sstep(1.25, 0.95, np.abs(p[:, 0])) * sstep(1.2, 0.85, p[:, 1])), 1)

        def tail(p, k):
            from scipy.spatial import cKDTree

            i = cKDTree(tc).query(p)[1]
            t = np.interp(i, joint, [0, 1, 2, 3])
            e = np.minimum(t.astype(int), 2)
            g = np.array([bi["tail_0"], bi["sting_1"], bi["sting_2"], bi["sting_3"]])
            a, b, w = g[e], g[e + 1], sstep(0.15, 0.95, t - e)
            front = p[:, 2] > 0.32
            first = (i < joint[0]) & ~front
            a = np.where(front | first, bi["spine_%02d" % (C.NVERT - 1)], a)
            b = np.where(first, bi["tail_0"], b)
            w = np.where(front, 0.0, np.where(first, sstep(0.45, -0.1, p[:, 2]), w))
            return a, b, w

        A = np.eye(4)
        A[:3, 3] = gltf([0, 0, tail_z])
        put(lod, "sting", n0, A, tail, 1)
        for lg in layout["legs"]:
            lead = lg["kind"] == "lead"
            if lod == 1 and not lead and lg["point"] % 2:
                continue
            l = n0 or (0 if lg["point"] <= 3 else 1)
            # the rig's transform is glTF's: part (sculpt) -> glTF template -> the leg's place
            A = G4 @ lg["M"] @ G4
            b = lg["bones"]
            hip, kn, an = M.J["hip"], M.J["knee"], M.J["ankle"]
            along = lambda p, a, c: ((p - a) @ (c - a)) / ((c - a) @ (c - a))
            # half and half at the knee, so the skin bends there
            put(lod, "thigh", l, A, lambda p, k, b=b, hip=hip, kn=kn, along=along: (b[0], b[1], 0.5 * sstep(0.8, 1.02, along(p, hip, kn))), 2)

            def shank(p, k, b=b, kn=kn, an=an, along=along, lead=lead):
                up = 0.5 * sstep(0.24, -0.03, along(p, kn, an)) * (p[:, 1] > an[1] + 0.5)
                lowr = sstep(0.1, -0.1, (p[:, 1] - an[1]) + (p[:, 0] - an[0]) * 0.8) if lead else np.zeros(len(p))
                return b[1], np.where(up > 0, bi[b[0]], bi[b[2 if lead else 1]]), np.where(up > 0, up, lowr)

            put(lod, "shin", l, A, shank, 2)
            put(lod, "pick", l, A, rigid(b[-1]), 2)

    lods, skins = [], []
    for lod in (0, 1):
        o = parts[lod]
        cat = lambda k: np.concatenate([e[k] for e in o])
        offs = np.cumsum([0] + [len(e["P"]) for e in o])
        asm = dict(P=cat("P"), N=cat("N"), UV=np.clip(cat("UV"), 0, 1), I=np.concatenate([e["I"] + offs[i] for i, e in enumerate(o)]), fmat=np.concatenate([np.full(len(e["I"]), e["mat"]) for e in o]),
                   fgrp=np.concatenate([np.full(len(e["I"]), 0 if e["mat"] != 1 else 1) for e in o]), ja=cat("ja"), jb=cat("jb"), wb=cat("wb"), mask=cat("mask"))
        lods.append(("Mason_LOD%d" % lod, asm))
        skins.append(C.skin_arrays(asm, len(rig)))
        print("LOD%d: %d tris %d verts" % (lod, len(asm["I"]), len(asm["P"])))
    a0 = lods[0][1]
    head = a0["P"][np.unique(a0["I"][a0["fmat"] == 0])]
    ext = head[head[:, 2] > -2.6]  # the tusks reach out in front: the walls the head must clear are beside it
    lo, hi = np.quantile(ext, 0.004, axis=0), np.quantile(ext, 0.996, axis=0)
    clips = K.build_all(layout["chain"])
    meta = dict(
        version=1, P0=C.P0, nvert=C.NVERT, simPoints=C.SIM_POINTS, fps=K.FPS, spine=["neck"] + ["spine_%02d" % k for k in range(C.NVERT)] + ["tail_0"], tailExtra="tail_1", crown="crown",
        chain={k: [float(x) for x in v] for k, v in layout["chain"].items()},
        legs=[dict(name="%s%02d" % ("R" if lg["side"] > 0 else "L", lg["point"]), side=lg["side"], point=lg["point"], kind=lg["kind"], simLimb=lg["simLimb"], bones=lg["bones"]) for lg in layout["legs"]],
        pits=[dict(bone="pit_%d" % j, dir=[round(float(x), 4) for x in e[1] / np.linalg.norm(e[1])], c=[round(float(x), 4) for x in e[0]], r=round(e[2], 4), **({"blind": True} if j == 3 else {})) for j, e in eyes.items()],
        arms=[dict(n=n, bones=["arm_%d_0" % n, "arm_%d_1" % n], side=-1 if n in K.ARMS_LEFT else 1, fingers=hands[n]) for n in range(5)],
        tusks=dict(bones=["tusk_R", "tusk_L"], root=[round(float(x), 4) for x in gltf([-M.TUSK_ROOT[0], M.TUSK_ROOT[1], M.TUSK_ROOT[2]])], tip=[round(float(x), 4) for x in gltf(M.tusk_curve(60)[-1] * [-1, 1, 1])],
                   dir=[round(float(x), 4) for x in gltf((M.tusk_curve(60)[-1] - M.tusk_curve(60)[-6]) * [-1, 1, 1]) / np.linalg.norm(M.tusk_curve(60)[-1] - M.tusk_curve(60)[-6])]),
        sting=["sting_1", "sting_2", "sting_3"], nimbus="nimbus", jaw=["portal_hinge_0", "portal_hinge_1"],
        headBounds=dict(lo=[round(float(x), 3) for x in lo], hi=[round(float(x), 3) for x in hi]), design="v3", lodTris=[len(a["I"]) for _, a in lods], legTemplate=K.LEG_TEMPLATE,
        clips={c.name: dict(kind=c.kind, loop=c.loop, duration=c.duration, events=[dict(name=n, u=u) for n, u in c.events], phase=c.phase, snap=c.snap, mask=c.mask, frames=c.F, note=c.note) for c in clips},
    )
    # the materials: the kit's names (the view finds them by name)
    blob, views, images = b"", [], []
    for a, nm in enumerate(("Crown", "Body")):
        for k, role in (("n", "normal"), ("o", "orm"), ("a", "albedo")):
            im = atlas[a][k]
            if k == "o":  # the shader reads the occlusion back from lo..1 (masonMaterial.js uAoLo)
                im = im.copy()
                im[..., 0] = 0.15 + 0.85 * im[..., 0]
            img = Image.fromarray(np.round(np.clip(im, 0, 1) * 255).astype(np.uint8))
            buf = io.BytesIO()
            img.save(buf, "PNG", compress_level=3)
            views.append({"byteOffset": len(blob), "byteLength": len(buf.getvalue())})
            images.append({"name": "Mason_%s_%s" % (nm, role), "mimeType": "image/png", "bufferView": len(views) - 1})
            blob += buf.getvalue()
            img.save(cache("atlas_%s_%s.png" % (nm, role)), compress_level=1)
    pbr = lambda i: {"pbrMetallicRoughness": {"baseColorTexture": {"index": i + 2}, "metallicRoughnessTexture": {"index": i + 1}}, "normalTexture": {"index": i}, "occlusionTexture": {"index": i + 1}}
    kit = {
        "bufferViews": views, "images": images, "textures": [{"sampler": 0, "source": i} for i in range(6)], "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}],
        "extensionsUsed": ["KHR_materials_emissive_strength"],
        "materials": [dict(name="MasonCrown", **pbr(0)), dict(name="MasonBody", **pbr(3)),
                      {"name": "MasonEmissive", "pbrMetallicRoughness": {"baseColorFactor": [0.03, 0.004, 0.003, 1], "roughnessFactor": 0.14, "metallicFactor": 0}, "emissiveFactor": [1, 0.26, 0.05], "extensions": {"KHR_materials_emissive_strength": {"emissiveStrength": 1.6}}}],
    }
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, "mason_rig.glb")
    size, _ = G.write_glb(path, rig, lods, skins, kit, blob, clips, meta, tex_quality=0)
    print("wrote", path, "%.1f MB" % (size / 1e6), len(rig), "bones, head", meta["headBounds"])


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    if cmd == "all":
        names = list(PARTS)
        for step in ("sculpt", "mesh", "bake"):
            todo, live = list(names), []
            while todo or live:
                while todo and len(live) < 4:
                    live.append(subprocess.Popen([sys.executable, __file__, step, todo.pop(0)]))
                if live.pop(0).wait():
                    sys.exit("failed in " + step)
        pack(sys.argv[2] if len(sys.argv) > 2 else MODELS)
    elif cmd == "pack":
        pack(sys.argv[2] if len(sys.argv) > 2 else MODELS)
    else:
        for part in sys.argv[2:]:
            {"sculpt": sculpt, "mesh": mesh, "bake": bake}[cmd](part)
