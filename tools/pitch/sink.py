"""PITCH - sink.py: the old skin of the cave lies behind the scanned rocks, and must not come through them (light.mjs --plain before, light.mjs after).   python3 tools/pitch/sink.py WORK [room ...]
Where a rock goes into the wall the two cross, as they do in any cave. But a hump of the skin that comes out again in the middle of a rock is a smooth brown patch on it, and where both lie in nearly
the same plane they take turns. So: every island of skin with rock close behind it is sunk until it lies a hand's width under that rock. Writes WORK/sink_<room>.bin: where to, for every corner."""
import os, sys
import numpy as np
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components
from embreex import rtcore_scene as rt
from embreex.mesh_construction import TriangleMesh
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import faults as F

W = sys.argv[1]; K = F.shapes(0)
DEEP, UNDER, LARGE = .55, .12, 4.  # how far behind it a rock is looked for; how far under it the skin goes; square metres: what is larger than that is a wall


def plain(room, W=W):
    """the skin as light.mjs begins with it: corners, directions, triangles; what each corner is, and 4 more where the next room begins"""
    b = np.fromfile(f'{W}/plain_{room}.bin', np.uint8); n, m = b[:8].view('<u4'); o = 8
    P = b[o:o + 12 * n].view('<f4').reshape(-1, 3); o += 12 * n; N = b[o:o + 12 * n].view('<f4').reshape(-1, 3); o += 12 * n; T = b[o:o + 12 * m].view('<u4').reshape(-1, 3).astype(np.int64); o += 12 * m
    return P, N, T, b[o:]


def one(room):
    P, N, T, kind = plain(room); own = kind == 0; n = len(P); m = len(T)
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]); one_ = np.ones(len(e)); A = coo_matrix((np.r_[one_, one_], (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (n, n)).tocsr(); A.data[:] = 1
    mean = diags(1 / np.maximum(1, A.sum(1).A1)) @ A
    # (which way the wall looks there, not each little ledge of it: else the ledges stay where they are when the wall goes back)
    N = N.astype(float)
    for _ in range(40):
        N = N * .3 + .7 * (mean @ N)
    N /= np.linalg.norm(N, axis=1)[:, None] + 1e-9
    i = F.ROOMS.index(room); t = []
    for r in F.ROOMS[max(0, i - 1):i + 2]:
        _, p, f, _ = F.rocks(r, K); t.append(p[f])
    t = np.concatenate(t).astype(np.float32); s = rt.EmbreeScene(); TriangleMesh(s, t); nt = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    # how high the rock stands over the skin there (below nought: how deep it lies under it)
    wall = own & (N[:, 1] < .76); v = np.flatnonzero(wall); high = np.full(n, -9.); inside = np.zeros(n, bool)
    for h in (.9, .5, .25, .02):
        r = s.run((P[v] + N[v] * h).astype(np.float32), -N[v].astype(np.float32), output=True); f = r['primID']; hit = f >= 0; front = hit & (np.einsum('ij,ij->i', nt[f], -N[v]) < 0)
        high[v[front]] = np.maximum(high[v[front]], h - r['tfar'][front]); inside[v[hit & ~front]] |= h < .1
    high[inside & (high < .02)] = .5; out = wall & (high < .02); near = out & (high > -DEEP)
    # the islands of it
    both = e[out[e].all(1)]; c, L = connected_components(coo_matrix((np.ones(len(both)), (both[:, 0], both[:, 1])), (n, n)), directed=False)
    ar = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1) / 2; av = np.zeros(n); np.add.at(av, T.ravel(), np.repeat(ar / 3, 3))
    size = np.bincount(L, av * out, c); some = np.bincount(L, av * near, c) > size * .25; isle = out & some[L] & (size[L] < LARGE)
    # (of a wall: where rock is all round)
    cov = (wall & ~out).astype(float); known = wall.astype(float)
    for _ in range(12):
        cov, known = mean @ cov, mean @ known
    share = np.where(known > .2, cov / np.maximum(known, .2), 0); g = np.where(isle, 1, np.clip((share - .5) / .2, 0, 1))
    sink = np.where(near, np.clip(UNDER - high, 0, DEEP), 0) * g; sink[wall & ~out] = np.clip(UNDER - high[wall & ~out], 0, UNDER); least = sink.copy()
    for _ in range(8):  # (and no steps)
        sink = np.maximum(least, mean @ sink) * own
    sink *= np.clip((.80 - N[:, 1]) / .08, 0, 1); (-N * sink[:, None]).astype('<f4').tofile(f'{W}/sink_{room}.bin')
    a = av[out].sum(); print(f'{room:10s} {av[wall].sum():6.0f} m2 of wall, {a:5.0f} of it before the rocks, {av[isle].sum():4.0f} in {int((some & (size < LARGE) & (size > 0)).sum())} islands with rock behind: sunk by {sink[near & (g > .5)].mean():.2f} m in the mean, {sink.max():.2f} at most', flush=True)


if __name__ == '__main__':
    from multiprocessing import Pool
    with Pool(4) as p:
        list(p.imap_unordered(one, sys.argv[2:] or F.ROOMS))
