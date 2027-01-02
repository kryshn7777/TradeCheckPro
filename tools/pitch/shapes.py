#!/usr/bin/env python3
"""PITCH - shapes.py: the shapes of the loose stones, out of the scanned rocks (rocks.py).   python3 tools/pitch/shapes.py WORK   ->  public/pitch/src/shapes.js
Eighteen broken stones as they were found, laid on their flat side, and six that a river has rounded; each in four steps of detail. A corner keeps the direction the full scan had
there, so that few triangles still look like stone, and knows which corner of the next simpler step it becomes."""
import base64, os, sys
import numpy as np
import fast_simplification as fs
from scipy.spatial import cKDTree

W = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/pitch/src/shapes.js')
MANY = (340, 120, 44, 18)
z = np.load(f'{W}/rocks.npz', allow_pickle=True)
LEAVE = ('cliff', 'face', 'mountain', 'boulder_02', 'moon_rock_05')
names = [n for n in z['names'] if not any(k in n for k in LEAVE)][:18]


def normals(p, f):
    n = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    o = np.zeros_like(p)
    for k in range(3):
        np.add.at(o, f[:, k], n)
    return o / (np.linalg.norm(o, axis=1, keepdims=True) + 1e-12)


def river(s):
    """a ball that water has worked on"""
    r = np.random.default_rng(s)
    n = 1600
    i = np.arange(n) + .5
    y = 1 - 2 * i / n
    a = i * 2.399963
    d = np.c_[np.sqrt(1 - y * y) * np.cos(a), y, np.sqrt(1 - y * y) * np.sin(a)]
    from scipy.spatial import ConvexHull
    f = ConvexHull(d).simplices
    c = d[f].mean(1)
    flip = (np.cross(d[f[:, 1]] - d[f[:, 0]], d[f[:, 2]] - d[f[:, 0]]) * c).sum(1) < 0
    f[flip] = f[flip][:, ::-1]
    k = np.ones(n)
    for _ in range(5):
        v = r.normal(size=3); v /= np.linalg.norm(v)
        k += r.uniform(-.10, .07) * np.exp(3.2 * (d @ v - 1))
    e = r.uniform(2.1, 2.7)
    k /= (np.abs(d) ** e).sum(1) ** (1 / e)
    return d * k[:, None] * [1, r.uniform(.48, .72), r.uniform(.68, .92)], f


full = [(z[f'{n}/p0'].astype(np.float64), z[f'{n}/f0'].astype(np.int64)) for n in names] + [river(s) for s in range(6)]
blob, head = bytearray(), []
for no, (p, f) in enumerate(full):
    # its middle is that of its skin; its flat side goes down
    a = np.linalg.norm(np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]), axis=1)
    p = p - (p[f].mean(1) * a[:, None]).sum(0) / a.sum()
    w, v = np.linalg.eigh(np.cov(p[f].mean(1).T, aweights=a))
    R = v[:, [2, 0, 1]].T
    if np.linalg.det(R) < 0:
        R[2] *= -1
    p = p @ R.T
    p /= np.abs(p).max()
    n = normals(p, f)
    tree = cKDTree(p)
    for _ in range(2):  # (the finest grain of a scan is not for so few corners)
        n = n[tree.query(p, 12)[1]].mean(1)
        n /= np.linalg.norm(n, axis=1, keepdims=True)
    steps = []
    q, g = p, f
    for t in MANY:
        q, g = fs.simplify((q * .02).astype(np.float32), g.astype(np.int32), max(0., 1 - t / len(g)), agg=5)  # (small: it only dares to take away what is little in its own measure)
        q = q * 50
        m = tree.query(q)[1]
        steps.append((np.asarray(q), np.asarray(g), n[m] * .8 + normals(np.asarray(q, np.float64), g) * .2))
    one = []
    for k, (q, g, m) in enumerate(steps):
        m = m / np.linalg.norm(m, axis=1, keepdims=True)
        to = cKDTree(np.c_[steps[k + 1][0], steps[k + 1][2] * .35]).query(np.c_[q, m * .35])[1] if k < 3 else np.zeros(len(q), int)
        one += [len(q), len(g)]
        blob += np.clip(np.round(q * 127), -127, 127).astype(np.int8).tobytes() + np.clip(np.round(m * 127), -127, 127).astype(np.int8).tobytes() + to.astype(np.uint8).tobytes() + g.astype(np.uint8).tobytes()
    head.append(one)
    print(names[no] if no < len(names) else f'river {no - len(names)}', one, 'height', round(float(np.ptp(p[:, 1]) / 2), 2), 'skin left', [round(float(np.linalg.norm(np.cross(q[g[:, 1]] - q[g[:, 0]], q[g[:, 2]] - q[g[:, 0]]), axis=1).sum() / np.linalg.norm(np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]), axis=1).sum()), 2) for q, g, _ in steps])
with open(OUT, 'w') as o:
    o.write(f"""/**
 * PITCH - shapes.js: made by tools/pitch/shapes.py. The shapes of the loose stones: {len(names)} scanned ones (Poly Haven, CC0), then six a river has rounded.
 * For each, four steps of detail, the finest first: [corners, triangles, ..]; of every step the corners' places, their directions, which corner of the next step each becomes, the triangles.
 */
export const BROKEN = {len(names)};
export const HEAD = {str(head).replace(' ', '')};
export const DATA = '{base64.b64encode(bytes(blob)).decode()}';
""")
print(len(blob), 'bytes')
