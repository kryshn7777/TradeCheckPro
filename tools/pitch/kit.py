#!/usr/bin/env python3
"""PITCH - kit.py: real rocks, whole: their shape and their own photograph (Poly Haven, CC0).   python3 tools/pitch/kit.py WORK [layer ...]
Every stone of rocks.npz and a few more, in the same frame (its middle at 0, its longest side 1), with few triangles and a fresh, even unwrapping (xatlas). Colour, closeness and the direction
of every grain are asked of the full scan, at the place of it that is nearest. So the normals are those of 100,000 triangles, in the rock's own frame, whatever is left of the shape.
Several stones share a picture ("layer").  ->  WORK/kit/<layer>.npz (shapes), <layer>_c.png (colour as a share of its mean, closeness), <layer>_n.png (direction, roughness)
Then kit.mjs."""
import json, os, sys, urllib.request
import numpy as np
import numba as nb
import fast_simplification as fs
import xatlas
from PIL import Image
from scipy import ndimage
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

W = sys.argv[1]
SIZE = 2048
# layer: [(scan, which of its stones, triangles near)]
LAYERS = {
    'b1': [('boulder_01', [0], 1800)], 'b2': [('namaqualand_boulder_02', [0], 2200)], 'b3': [('namaqualand_boulder_03', [0], 1300)], 'b4': [('namaqualand_boulder_04', [0], 1300)],
    'b5': [('namaqualand_boulder_05', [0], 1300)], 'b6': [('namaqualand_boulder_06', [0], 1500)],
    'm1': [('rock_moss_set_01', [0, 1, 2, 3, 4, 5], 900)], 'm2': [('rock_moss_set_02', [0, 1, 2, 3, 4, 5], 900)],
    'sm': [('namaqualand_rocks_01', [0, 1, 2, 3], 500), ('moon_rock_01', [0], 500), ('moon_rock_05', [0], 500), ('rock_07', [0], 600), ('rock_09', [0], 600), ('stone_01', [0], 600)],
    'f1': [('rock_face_01', None, 3200)], 'f2': [('rock_face_02', None, 3200)], 'c1': [('namaqualand_cliff_01', None, 3800)], 'c2': [('namaqualand_cliff_02', None, 4600)], 'ms': [('mountainside', None, 3800)],
}
CT = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}


def fetch(n):
    """the scan with its pictures at 2k"""
    def get(u, d):
        if os.path.exists(d) and os.path.getsize(d):
            return
        os.makedirs(os.path.dirname(d), exist_ok=True)
        b = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'curl/8'}), timeout=90).read()
        open(d, 'wb').write(b)
    get(f'https://api.polyhaven.com/files/{n}', f'{W}/kit/api/{n}.json')
    g = json.load(open(f'{W}/kit/api/{n}.json'))['gltf']['2k']['gltf']
    get(g['url'], f'{W}/kit/m/{n}/{n}.gltf')
    for rel, f in g['include'].items():
        get(f['url'], f'{W}/kit/m/{n}/{rel}')


def load(n):
    """places, directions, where on the pictures, triangles (not welded), and which corners are one"""
    g = json.load(open(f'{W}/kit/m/{n}/{n}.gltf'))
    bins = [np.fromfile(f"{W}/kit/m/{n}/{b['uri']}", np.uint8) for b in g['buffers']]

    def acc(i):
        a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]; k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]; t = np.dtype(CT[a['componentType']])
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride', 0) or k * t.itemsize
        raw = bins[v['buffer']][o:o + st * (a['count'] - 1) + k * t.itemsize]
        r = np.lib.stride_tricks.as_strided(raw, (a['count'], k * t.itemsize), (st, 1)).copy().view(t)
        return r if k > 1 else r[:, 0]
    P, N, U, F, off = [], [], [], [], 0
    for nd in g['nodes']:
        if 'mesh' not in nd or 'LOD' in nd.get('name', '') and 'LOD0' not in nd.get('name', ''):
            continue
        for pr in g['meshes'][nd['mesh']]['primitives']:
            at = pr['attributes']; x, y, z, w = nd.get('rotation', [0, 0, 0, 1])
            R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
            p = acc(at['POSITION']).astype(float)
            P.append((p * np.array(nd.get('scale', [1, 1, 1]))) @ R.T + np.array(nd.get('translation', [0, 0, 0])))
            N.append(acc(at['NORMAL']).astype(float) @ R.T); U.append(acc(at['TEXCOORD_0']).astype(float)); F.append(acc(pr['indices']).reshape(-1, 3).astype(np.int64) + off); off += len(p)
    P, N, U, F = map(np.concatenate, (P, N, U, F))
    ext = np.ptp(P, axis=0).max()
    _, inv = np.unique(np.round(P / ext * 40000).astype(np.int64), axis=0, return_inverse=True)
    inv = inv.reshape(-1); G = inv[F]
    ok = (G[:, 0] != G[:, 1]) & (G[:, 1] != G[:, 2]) & (G[:, 0] != G[:, 2])
    im = {k: np.asarray(Image.open(f"{W}/kit/m/{n}/{next(i['uri'] for i in g['images'] if s in i['uri'])}").convert('RGB')) for k, s in (('d', '_diff'), ('n', '_nor'), ('a', '_arm' if any('_arm' in i['uri'] for i in g['images']) else '_rough'))}
    if not any('_arm' in i['uri'] for i in g['images']):  # (roughness alone: how closed in a place is, nobody measured)
        im['a'] = np.stack([np.full_like(im['a'][..., 0], 235), im['a'][..., 0], im['a'][..., 0] * 0], -1)
    return P, N, U, F[ok], G[ok], im


@nb.njit(parallel=True, cache=True)
def nearest(q, qn, cand, A, B, C, FN):
    """the nearest place of the scan: which triangle, and where in it; of those that look the same way, if there are any"""
    n, k = cand.shape
    tri = np.zeros(n, np.int64); bar = np.zeros((n, 3))
    for i in nb.prange(n):
        best = 1e30
        for j in range(k):
            t = cand[i, j]
            a = A[t]; ab = B[t] - a; ac = C[t] - a; ap = q[i] - a
            d1 = (ab * ap).sum(); d2 = (ac * ap).sum(); d3 = (ab * ab).sum(); d4 = (ab * ac).sum(); d5 = (ac * ac).sum()
            det = d3 * d5 - d4 * d4
            if det < 1e-24:
                continue
            v = (d5 * d1 - d4 * d2) / det; w = (d3 * d2 - d4 * d1) / det
            if v < 0: v = 0.
            if w < 0: w = 0.
            if v + w > 1:
                s = v + w; v /= s; w /= s
            p = a + ab * v + ac * w - q[i]
            e = (p * p).sum() * (1. if (FN[t] * qn[i]).sum() > .2 else 30.)
            if e < best:
                best = e; tri[i] = t; bar[i, 0] = 1 - v - w; bar[i, 1] = v; bar[i, 2] = w
    return tri, bar


@nb.njit(cache=True)
def draw(uv, F, S):
    """which triangle lies on every point of the picture, and where in it"""
    tri = np.full((S, S), -1, np.int32); bar = np.zeros((S, S, 2), np.float32)
    for t in range(len(F)):
        a, b, c = uv[F[t, 0]] * S - .5, uv[F[t, 1]] * S - .5, uv[F[t, 2]] * S - .5
        det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(det) < 1e-12:
            continue
        x0 = max(0, int(np.floor(min(a[0], b[0], c[0]))) - 1); x1 = min(S - 1, int(np.ceil(max(a[0], b[0], c[0]))) + 1)
        y0 = max(0, int(np.floor(min(a[1], b[1], c[1]))) - 1); y1 = min(S - 1, int(np.ceil(max(a[1], b[1], c[1]))) + 1)
        e = .75 * max(abs(b[0] - a[0]) + abs(b[1] - a[1]), abs(c[0] - a[0]) + abs(c[1] - a[1]), abs(c[0] - b[0]) + abs(c[1] - b[1])) / abs(det)  # (half a point over the rim)
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                v = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det; w = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det; u = 1 - v - w
                m = min(u, v, w)
                if m >= -1e-6 or (m >= -e and tri[y, x] < 0):
                    tri[y, x] = t; bar[y, x, 0] = v; bar[y, x, 1] = w
    return tri, bar


def unit(v):
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)


def smooth(q, t, n):
    """the shape without its roughness: only to cut it up into few pieces. (colours are asked for place by place, so nothing of this shows in them)"""
    i, j = np.r_[t[:, 0], t[:, 1], t[:, 2]], np.r_[t[:, 1], t[:, 2], t[:, 0]]
    M = coo_matrix((np.ones(len(i) * 2), (np.r_[i, j], np.r_[j, i])), shape=(len(q),) * 2).tocsr(); M.data[:] = 1
    M = diags(1 / np.maximum(np.asarray(M.sum(1)).ravel(), 1)) @ M
    for _ in range(n):
        q = .4 * q + .6 * (M @ q)
    return q


def look(im, uv):
    """a picture at many places, between its points"""
    h, w = im.shape[:2]
    x = (uv[:, 0] % 1) * w - .5; y = (uv[:, 1] % 1) * h - .5
    x0 = np.floor(x).astype(int); y0 = np.floor(y).astype(int); fx = (x - x0)[:, None]; fy = (y - y0)[:, None]
    g = lambda a, b: im[b % h, a % w].astype(np.float32)
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy


def layer(name):
    low, hi = [], []
    for scan, which, want in LAYERS[name]:
        fetch(scan)
        P, N, U, F, G, im = load(scan)
        n = G.max() + 1
        lab = connected_components(coo_matrix((np.ones(len(G) * 2), (np.r_[G[:, 0], G[:, 1]], np.r_[G[:, 1], G[:, 2]])), shape=(n, n)), directed=False)[1]
        size = np.bincount(lab[G[:, 0]], minlength=n)
        parts = [i for i in np.argsort(-size) if size[i] > max(300, .04 * len(G))]
        for j in ([None] if which is None else which):
            if j is not None and j >= len(parts):
                continue
            m = np.ones(len(G), bool) if j is None else lab[G[:, 0]] == parts[j]
            f, g_ = F[m], G[m]
            p = P[np.unique(f)]
            a, b = p.min(0), p.max(0); ext = (b - a).max()
            Q = (P - (a + b) / 2) / ext
            u, first = np.unique(G[m], return_index=True)
            w = np.zeros(n, np.int64); w[u] = np.arange(len(u))
            wp = Q[f.reshape(-1)[first]]
            q, t = fs.simplify(wp.astype(np.float32), w[g_].astype(np.int32), max(0., 1 - want / len(f)), agg=4)
            q = np.asarray(q, np.float64); t = np.asarray(t, np.int64); t = t[np.unique(np.sort(t, 1), axis=0, return_index=True)[1]]
            fn = np.cross(Q[f[:, 1]] - Q[f[:, 0]], Q[f[:, 2]] - Q[f[:, 0]])
            # which way the pictures lie on every triangle
            e1, e2 = Q[f[:, 1]] - Q[f[:, 0]], Q[f[:, 2]] - Q[f[:, 0]]; d1, d2 = U[f[:, 1]] - U[f[:, 0]], U[f[:, 2]] - U[f[:, 0]]
            r = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]; r = np.where(np.abs(r) < 1e-14, 1e-14, r)[:, None]
            T = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) / r; B = -(e2 * d1[:, :1] - e1 * d2[:, :1]) / r
            low.append((f'{scan}_{j or 0}', q, t, ext)); hi.append((Q, N, U, f, unit(fn), T, B, im))
            print(' ', low[-1][0], len(f), '->', len(t), f'{ext:.2f} m', flush=True)
    soft = [smooth(q, t, 4 if len(t) > 1600 else 1) for _, q, t, _ in low]
    co = xatlas.ChartOptions(); co.max_cost = 8.0; co.normal_deviation_weight = 1.0; co.max_iterations = 3; co.normal_seam_weight = 1.0
    po = xatlas.PackOptions(); po.resolution = SIZE; po.padding = 10; po.bilinear = True; po.blockAlign = True; po.bruteForce = False
    # (as large as fits on one picture)
    sc = np.sqrt(SIZE * SIZE * .62 / sum((np.linalg.norm(np.cross(q[t[:, 1]] - q[t[:, 0]], q[t[:, 2]] - q[t[:, 0]]), axis=1).sum() / 2) for q, (_, _, t, _) in zip(soft, low)))
    while True:
        po.texels_per_unit = float(sc)
        A = xatlas.Atlas()
        for q, (_, _, t, _) in zip(soft, low):
            A.add_mesh(q.astype(np.float32), t.astype(np.uint32))
        A.generate(co, po)
        if A.atlas_count == 1 and max(A.width, A.height) <= SIZE:
            break
        sc *= .95
    C = np.zeros((SIZE, SIZE, 4), np.float32); D = np.zeros((SIZE, SIZE, 4), np.float32); have = np.zeros((SIZE, SIZE), bool)
    out = {}
    for i, ((nm, q, t, ext), (Q, N, U, f, FN, T, B, im)) in enumerate(zip(low, hi)):
        vm, ti, uv = A[i]
        uv = uv * [A.width / SIZE, A.height / SIZE]
        p = q[vm]; ti = ti.astype(np.int64)
        ln = np.zeros_like(q); cr = np.cross(q[t[:, 1]] - q[t[:, 0]], q[t[:, 2]] - q[t[:, 0]])
        for k in range(3):
            np.add.at(ln, t[:, k], cr)
        ln = unit(ln)[vm]
        tri, bar = draw(uv.astype(np.float64), ti, SIZE)
        y, x = np.nonzero(tri >= 0)
        tt = ti[tri[y, x]]; b = bar[y, x].astype(np.float64); w = np.c_[1 - b.sum(1), b]
        at = (p[tt] * w[..., None]).sum(1); an = unit((ln[tt] * w[..., None]).sum(1))
        mid = Q[f].mean(1)
        cand = cKDTree(mid).query(at, k=10, workers=3)[1]
        ht, hb = nearest(at, an, cand, Q[f[:, 0]], Q[f[:, 1]], Q[f[:, 2]], FN)
        hu = (U[f[ht]] * hb[..., None]).sum(1)
        n_ = unit((N[f[ht]] * hb[..., None]).sum(1))
        m = look(im['n'], hu) / 127.5 - 1
        tg = unit(T[ht] - n_ * (T[ht] * n_).sum(1, keepdims=True)); bt = np.cross(n_, tg); bt *= np.sign((bt * B[ht]).sum(1, keepdims=True))
        wn = unit(tg * m[:, :1] + bt * m[:, 1:2] + n_ * np.maximum(m[:, 2:], .05))
        col = (look(im['d'], hu) / 255) ** 2.2; arm = look(im['a'], hu) / 255
        # green is moss: here it is only a darker stone
        g = np.maximum(0, col[:, 1] - (col[:, 0] + col[:, 2]) * .5); col[:, 1] -= g; col *= (1 - .6 * np.clip(g / (col.mean(1) + .02), 0, .6))[:, None]
        mean = col.mean(0); out[f'{nm}/mean'] = mean
        col = col / (mean + 1e-4)
        C[y, x, :3] = col; C[y, x, 3] = arm[:, 0]; D[y, x, :3] = wn; D[y, x, 3] = arm[:, 1]; have[y, x] = True
        out.update({f'{nm}/p': p.astype(np.float32), f'{nm}/uv': uv.astype(np.float32), f'{nm}/f': ti.astype(np.int32), f'{nm}/n': ln.astype(np.float32), f'{nm}/w': vm.astype(np.int32), f'{nm}/ext': ext, f'{nm}/off': np.linalg.norm(at - (Q[f[ht]] * hb[..., None]).sum(1), axis=1).mean()})
    near = ndimage.distance_transform_edt(~have, return_distances=False, return_indices=True)
    C, D = C[near[0], near[1]], D[near[0], near[1]]
    # colour: a share of its mean, the root of it, 1 = four times as bright
    c8 = np.round(np.clip(np.sqrt(np.clip(C[..., :3], 0, 4) / 4), 0, 1) * 255).astype(np.uint8); ao = np.round(np.clip(C[..., 3:], 0, 1) * 255).astype(np.uint8)
    Image.fromarray(np.concatenate([c8, ao], -1), 'RGBA').save(f'{W}/kit/{name}_c.png', compress_level=3)
    Image.fromarray(np.concatenate([np.round(D[..., :3] * 127 + 128).astype(np.uint8), np.round(np.clip(D[..., 3:], 0, 1) * 255).astype(np.uint8)], -1), 'RGBA').save(f'{W}/kit/{name}_n.png', compress_level=3)
    out['names'] = np.array([l[0] for l in low])
    np.savez_compressed(f'{W}/kit/{name}.npz', **out)
    print(name, f'{have.mean() * 100:.0f} % used,', A.chart_count, 'charts, off by', max(float(out[f'{l[0]}/off']) for l in low).__round__(5), flush=True)


for l in sys.argv[2:] or LAYERS:
    layer(l)
