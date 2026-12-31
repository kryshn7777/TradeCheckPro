#!/usr/bin/env python3
"""PITCH - rocks.py: the scanned rocks as plain shapes.   python3 tools/pitch/rocks.py WORK   ->  WORK/rocks.npz
Every scan is welded, cut into its separate stones, brought to a size of 1 (its longest side) and simplified to three levels of detail."""
import json, os, sys
import numpy as np
import fast_simplification as fs
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

W = sys.argv[1]
CT = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}


def load(n):
    g = json.load(open(f'{W}/rock/{n}/{n}.gltf'))
    bins = [np.fromfile(f"{W}/rock/{n}/{b['uri']}", np.uint8) for b in g['buffers']]

    def acc(i):
        a = g['accessors'][i]
        v = g['bufferViews'][a['bufferView']]
        k = {'SCALAR': 1, 'VEC3': 3}[a['type']]
        t = CT[a['componentType']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0)
        st = v.get('byteStride', 0)
        raw = bins[v['buffer']]
        if st and st != k * t().nbytes:
            return np.stack([np.frombuffer(raw[o + j * st:o + j * st + k * t().nbytes].tobytes(), t) for j in range(a['count'])])
        return np.frombuffer(raw[o:o + a['count'] * k * t().nbytes].tobytes(), t).reshape(-1, k) if k > 1 else np.frombuffer(raw[o:o + a['count'] * t().nbytes].tobytes(), t)

    P, F, off = [], [], 0
    for nd in g['nodes']:
        if 'mesh' not in nd or 'LOD' in nd.get('name', '') and 'LOD0' not in nd.get('name', ''):
            continue
        for pr in g['meshes'][nd['mesh']]['primitives']:
            p = acc(pr['attributes']['POSITION']).astype(np.float64)
            s = np.array(nd.get('scale', [1, 1, 1]))
            q = nd.get('rotation', [0, 0, 0, 1])
            x, y, z, w = q
            R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
            P.append((p * s) @ R.T + np.array(nd.get('translation', [0, 0, 0])))
            F.append(acc(pr['indices']).reshape(-1, 3).astype(np.int64) + off)
            off += len(p)
    P, F = np.concatenate(P), np.concatenate(F)
    ext = np.ptp(P, axis=0).max()
    key = np.round(P / ext * 40000).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    F = inv.reshape(-1)[F]
    P = P[first]
    F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
    return P, F


out, names = {}, []
for n in sorted(os.listdir(f'{W}/rock')):
    P, F = load(n)
    m = coo_matrix((np.ones(len(F) * 2), (np.r_[F[:, 0], F[:, 1]], np.r_[F[:, 1], F[:, 2]])), shape=(len(P), len(P)))
    k, lab = connected_components(m, directed=False)
    size = np.bincount(lab[F[:, 0]], minlength=k)
    parts = [i for i in np.argsort(-size) if size[i] > max(300, 0.04 * len(F))][:6]
    if n in ('namaqualand_cliff_01', 'mountainside', 'namaqualand_cliff_02', 'rock_face_01', 'rock_face_02'):
        parts = [None]
    for j, c in enumerate(parts):
        f = F if c is None else F[lab[F[:, 0]] == c]
        u, inv = np.unique(f, return_inverse=True)
        p = P[u]
        f = inv.reshape(-1, 3)
        lo, hi = p.min(0), p.max(0)
        ext = (hi - lo).max()
        p = (p - (lo + hi) / 2) / ext
        big = c is None
        name = f'{n}_{j}'
        lods = (9000, 3000, 900) if big else (3200, 900, 220)
        for l, t in enumerate(lods):
            if len(f) > t:
                q, g = fs.simplify(p.astype(np.float32), f.astype(np.int32), 1 - t / len(f), agg=5)
            else:
                q, g = p, f
            out[f'{name}/p{l}'] = np.asarray(q, np.float32)
            out[f'{name}/f{l}'] = np.asarray(g, np.int32)
        names.append(name)
        print(name, len(f), [len(out[f'{name}/f{l}']) for l in range(3)], 'size', np.round((hi - lo) / ext, 2), f'{ext:.2f} m', flush=True)
out['names'] = np.array(names)
np.savez_compressed(f'{W}/rocks.npz', **out)
