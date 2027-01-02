#!/usr/bin/env python3
"""PITCH - faults.py: goes through the whole cave and looks for what one would draw a ring round.   python3 tools/pitch/faults.py WORK [room ...]   (after light.mjs, kit.mjs, cover.py)
Every two metres of the way it stands still and looks in four thousand directions, as eyes would: what is there, a real rock, the ground, or the bent skin? Is a rock seen from
behind (an open scan, and one sees through it)? Is the skin folded there: does it turn more in the space of a hand than rock does? What it finds it lists, the worst first."""
import gzip, json, os, subprocess, sys
import numpy as np
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree
from embreex import rtcore_scene as rt
from embreex.mesh_construction import TriangleMesh

HERE = os.path.dirname(os.path.abspath(__file__))
W = sys.argv[1]
DATA = os.path.join(HERE, '../../public/pitch/data')
ROOMS = ['mouth', 'choke', 'dripstone', 'pitch', 'glow', 'crawl', 'crystal', 'camp', 'throat', 'sump', 'river', 'hall']
RAYS = 4000


def opened(f):
    b = gzip.open(f'{DATA}/{f}.bin.gz').read(); n = int.from_bytes(b[:4], 'little'); h = json.loads(b[4:4 + n])
    return h, {k: b[4 + n + o:4 + n + o + l] for k, (o, l) in h['at'].items()}


def shapes(lod=0):
    """every rock of the kit as the game has it: corners, triangles"""
    h, B = opened('kit'); V = np.frombuffer(B['v'], '<i2').reshape(-1, 12); I = np.frombuffer(B['i'], '<u4')
    return [(V[:, :3] * (.62 / 32767), I[s['lod'][lod][0]:s['lod'][lod][0] + s['lod'][lod][1]].reshape(-1, 3), s['name']) for s in h['shapes']]


def rocks(room, K):
    b = gzip.open(f'{DATA}/kit/{room}.bin.gz').read()
    O = np.frombuffer(b[16:16 + 48 * int.from_bytes(b[:4], 'little')], np.dtype([('c', '<f4', 3), ('s', '<f4'), ('q', '<i2', 4), ('k', 'u1', 4), ('r', 'u1', 20)]))
    P, T, who, n = [], [], [], 0; U = [np.unique(t, return_inverse=True) for _, t, _ in K]; U = [(u, j.reshape(-1, 3)) for u, j in U]
    for i, o in enumerate(O):
        p, t, _ = K[o['k'][0]]; q = o['q'] / np.linalg.norm(o['q']); a, w = q[:3], q[3]
        u, j = U[o['k'][0]]; p = p[u]; c = a[[1, 2, 0]] * p[:, [2, 0, 1]] - a[[2, 0, 1]] * p[:, [1, 2, 0]] + w * p; p = (p + 2 * (a[[1, 2, 0]] * c[:, [2, 0, 1]] - a[[2, 0, 1]] * c[:, [1, 2, 0]])) * o['s'] + o['c']
        P.append(p); T.append(j + n); who.append(np.full(len(t), i)); n += len(u)
    return O, np.concatenate(P), np.concatenate(T), np.concatenate(who)


def skin(room):
    """the headset's skin in full detail (skin.mjs, below, unpacks it): kind, three corners, their directions, which cell"""
    f = f'{W}/skin_{room}_{os.getpid()}.bin'  # (several of these may be at work)
    subprocess.run(['node', os.path.join(HERE, 'skin.mjs'), room, f], check=True)
    a = np.fromfile(f, '<f4').reshape(-1, 22); os.remove(f)
    k = a[:, 0].astype(int); return k % 8, a[:, 1:10].reshape(-1, 3, 3), a[:, 10:19].reshape(-1, 3, 3), k // 8, a[:, 19:].mean(1)


def ball(n):
    i = np.arange(n) + .5; y = 1 - 2 * i / n; r = np.sqrt(1 - y * y); a = i * np.pi * (3 - 5 ** .5)
    return np.stack([r * np.cos(a), y, r * np.sin(a)], 1)


def stands(room):
    import importlib; sys.path.insert(0, HERE); cave = importlib.import_module('cave'); r = next(r for r in cave.ROOMS if r['id'] == room); o = []
    for g in (r['guide'], r.get('side', [])):
        for a, b in zip(g, g[1:]):
            a, b = np.array(a, float)[:3], np.array(b, float)[:3]; n = max(1, int(np.linalg.norm(b - a) / 2)); o += [a + (b - a) * (k + .5) / n for k in range(n)]
    # (that way was drawn by hand, and here and there a rock has come to lie on it: what counts is the one through the open, nav.bin.gz)
    o = np.array(o); h, B = opened('field'); f = next(x for x in h['rooms'] if x['id'] == room); q = np.frombuffer(B['d'], np.int8)[f['at']:f['at'] + int(np.prod(f['n']))].reshape(f['n']); d = np.sign(q) * (q / 127.) ** 2 * 8
    free = lambda p: map_coordinates(d, ((p - f['lo']) / h['h'])[:, None], order=1, mode='nearest')[0]
    w = np.frombuffer(opened('nav')[1]['w'], '<f4').reshape(-1, 3).astype(float); t = cKDTree(w); o = np.array([w[i] if s < 3 else p for p in o for s, i in [t.query(p)]])
    o = [next((p + [0, up, 0] for up in (.8, .4, 0) if min(free(p + [0, u, 0]) for u in np.arange(up, -.01, -.2)) > .3), None) for p in o]
    return np.array([p for p in o if p is not None])


def look(room, K, at=None):
    O, P, T, who = rocks(room, K); kind, Q, N, _, lay = skin(room)
    sc = rt.EmbreeScene(); TriangleMesh(sc, np.concatenate([P[T], Q]).astype(np.float32)); m = len(T)
    tri = np.concatenate([P[T], Q]); n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    D = ball(RAYS); E = stands(room) if at is None else np.array([at])
    o = np.repeat(E, len(D), 0).astype(np.float32); d = np.tile(D, (len(E), 1)).astype(np.float32)
    r = sc.run(o, d, output=True); hit = r['primID'] >= 0; f = r['primID']; t = r['tfar']
    what = np.full(len(f), -1)  # 0 rock, 1 rock from behind, 2 ground, 3 skin, 4 skin from behind, 5 dripstone, 6 crystal, 7 loose stones
    face = np.einsum('ij,ij->i', n[f], d) < 0
    k = kind[np.maximum(f - m, 0)]; up = n[f][:, 1]
    what = np.select([~hit, f < m, k > 0], [-1, np.where(face, 0, 1), k + 4], np.where(up > .72, 2, np.where(face, 3, 4)))
    return dict(E=E, o=o, d=d, t=t, f=f, what=what, n=n, tri=tri, m=m, O=O, who=who, N=N, Q=Q, kind=kind, lay=lay)


NAME = ['rock', 'rock from behind', 'ground', 'skin', 'skin from behind', 'dripstone', 'crystal', 'stones']
FAULT = ['picture drawn out', 'folded skin', 'seen from behind', 'bare skin']
WIDE = .6  # metres: faults closer together than that are one place


def drawn(K):
    """of every triangle of every scan: how much longer a point of its picture is one way than the other, there, and how much larger than on the rest of that scan"""
    h, B = opened('kit'); V = np.frombuffer(B['v'], '<u2').reshape(-1, 12); o = []
    for p, t, name in K:
        u = V[:len(p), 4:6] / 65535; a, b = p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]; x = np.linalg.norm(a, axis=1) + 1e-9; e = a / x[:, None]; bx = (b * e).sum(1); by = np.linalg.norm(b - e * bx[:, None], axis=1) + 1e-9
        A, C = u[t[:, 1]] - u[t[:, 0]], u[t[:, 2]] - u[t[:, 0]]; J = np.stack([A / x[:, None], (C - A * (bx / x)[:, None]) / by[:, None]], 2); s = np.linalg.svd(J, compute_uv=False)
        o.append(np.maximum(s[:, 0] / (s[:, 1] + 1e-9) / 3, np.median(np.sqrt(s[:, 0] * s[:, 1])) / (s[:, 1] + 1e-9) / 3) * (1 - V[t, 9].mean(1) / 32767))
    return o  # (one and more: one would see it. Where the noise has taken its place, kit.mjs, drawn, there is nothing to see)


def folded(Q):
    """of every triangle of the skin: the sharpest it is bent against one beside it, degrees, where it is bent more than once within a hand"""
    q = np.round(Q.reshape(-1, 3) * 500).astype(np.int64); _, c = np.unique(q, axis=0, return_inverse=True); c = c.reshape(-1, 3); n = np.cross(Q[:, 1] - Q[:, 0], Q[:, 2] - Q[:, 0]); n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    e = np.sort(np.concatenate([c[:, [0, 1]], c[:, [1, 2]], c[:, [2, 0]]]), 1); who = np.tile(np.arange(len(c)), 3); k = e[:, 0] * (c.max() + 1) + e[:, 1]; i = np.argsort(k, kind='stable'); m = np.flatnonzero(k[i][1:] == k[i][:-1]); a, b = who[i[m]], who[i[m + 1]]
    bend = np.degrees(np.arccos(np.clip((n[a] * n[b]).sum(1), -1, 1))); o = np.zeros((len(Q), 2)); mid = Q.mean(1)
    sharp = bend > 62; t = cKDTree((mid[a[sharp]] + mid[b[sharp]]) / 2) if sharp.any() else None
    near = np.array([len(x) for x in t.query_ball_point(mid, .12)]) if t else np.zeros(len(Q)); return near


def faults(L, D):
    """what of it one would draw a ring round: for each look, which fault, or -1"""
    m, f, w = L['m'], L['f'].astype(np.int64), L['what']; f = np.where(w < 0, 0, f); j = np.maximum(f - m, 0); o = np.full(len(f), -1); g = f < m
    rk = np.zeros(len(f)); sh = L['O']['k'][L['who'][np.minimum(f, m - 1)], 0]; first = np.r_[0, np.flatnonzero(np.diff(L['who'])) + 1]; rk[g] = [D[a][b - first[c]] for a, b, c in zip(sh[g], f[g], L['who'][f[g]])]
    lie = np.clip((L['N'][j][:, :, 1].mean(1) - .66) / .2, 0, 1) * L['lay'][j]; flat = np.abs(L['n'][f][:, 1]); near = folded(L['Q'])[j]
    o[np.isin(w, [3]) & (L['t'] < 8)] = 3; o[np.isin(w, [3, 4]) & (near >= 3)] = 1  # (on the ground that is gravel, and looks like it)
    o[np.isin(w, [2, 3]) & (lie > .35) & (flat < .5)] = 0; o[(w == 0) & (rk > 1)] = 0; o[np.isin(w, [1, 4])] = 2
    o[(L['t'] > 12) | (w < 0)] = -1; return o


if __name__ == '__main__':
    K = shapes(); D = drawn(K); bad = []
    for room in sys.argv[2:] or ROOMS:
        L = look(room, K); w = L['what']; near = (L['t'] < 12) & (w >= 0); o = faults(L, D); P = L['o'] + L['d'] * L['t'][:, None]
        print(room.ljust(10), len(L['E']), 'places,', ', '.join(f'{NAME[i]} {100 * (w[near] == i).mean():.1f} %' for i in range(8)), '|', ', '.join(f'{FAULT[i]} {100 * (o[near] == i).mean():.2f} %' for i in range(4)), flush=True)
        for k in range(3):
            i = np.flatnonzero(o == k); u, c = np.unique(np.floor(P[i] / WIDE), axis=0, return_inverse=True); c = c.ravel()
            for a in range(len(u)):
                q = i[c == a]; e, n = np.unique(q // RAYS, return_counts=True); b = n.argmax(); v = q[q // RAYS == e[b]]; bad.append((int(n[b]), room, FAULT[k], [round(float(x), 2) for x in P[v].mean(0)], [round(float(x), 2) for x in L['E'][e[b]]]))
    bad.sort(key=lambda b: -b[0]); json.dump(bad, open(f'{W}/faults.json', 'w'))
    print(len(bad), 'places in all; the largest, in degrees across, from where one sees it best:')
    for n, room, what, p, e in bad[:30]:
        print(f'  {2 * np.degrees(np.sqrt(n * 4 / RAYS)):5.1f}  {room.ljust(10)} {what.ljust(18)} {p} from {e}')
