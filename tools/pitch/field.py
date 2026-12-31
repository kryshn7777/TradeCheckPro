"""PITCH - field.py: the cave's shape. rock(p) > 0 in the air (about the distance to the rock, m), < 0 in it."""
import numpy as np
from numba import njit, prange

ELL, CAP, BOX, DISC = 0, 1, 2, 3


def prims(rooms, key):
    out = []
    for i, r in enumerate(rooms):
        for p in r.get(key, []):
            v = np.zeros(12)
            v[11] = i
            if p[0] == 'ell':
                v[0] = ELL; v[1:4] = p[1]; v[4:7] = p[2]
            elif p[0] == 'cap':
                v[0] = CAP; v[1:4] = p[1]; v[4:7] = p[2]; v[7] = p[3]; v[8] = p[4]
            elif p[0] == 'box':
                v[0] = BOX; v[1:4] = p[1]; v[4:7] = p[2]; v[7] = np.cos(p[3]); v[8] = np.sin(p[3])
            else:
                v[0] = DISC; v[1:4] = p[1]; v[4] = p[2]; v[5] = p[3]
            out.append(v)
    return np.array(out)


@njit(inline='always')
def _h(x, y, z):
    n = (x * 374761393 + y * 668265263 + z * 2147483647) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
    return n ^ (n >> 16)


@njit(inline='always')
def _g(h, x, y, z):
    h &= 15
    u = x if h < 8 else y
    v = y if h < 4 else (x if h == 12 or h == 14 else z)
    return (u if h & 1 == 0 else -u) + (v if h & 2 == 0 else -v)


@njit(fastmath=True)
def noise(x, y, z):
    ix, iy, iz = int(np.floor(x)), int(np.floor(y)), int(np.floor(z))
    x -= ix; y -= iy; z -= iz
    u = x * x * x * (x * (x * 6 - 15) + 10)
    v = y * y * y * (y * (y * 6 - 15) + 10)
    w = z * z * z * (z * (z * 6 - 15) + 10)
    a = _g(_h(ix, iy, iz), x, y, z); b = _g(_h(ix + 1, iy, iz), x - 1, y, z)
    c = _g(_h(ix, iy + 1, iz), x, y - 1, z); d = _g(_h(ix + 1, iy + 1, iz), x - 1, y - 1, z)
    e = _g(_h(ix, iy, iz + 1), x, y, z - 1); f = _g(_h(ix + 1, iy, iz + 1), x - 1, y, z - 1)
    g = _g(_h(ix, iy + 1, iz + 1), x, y - 1, z - 1); h = _g(_h(ix + 1, iy + 1, iz + 1), x - 1, y - 1, z - 1)
    p = a + u * (b - a); q = c + u * (d - c); r = e + u * (f - e); s = g + u * (h - g)
    p += v * (q - p); r += v * (s - r)
    return p + w * (r - p)


@njit(fastmath=True, inline='always')
def smin(a, b, k):
    h = max(k - abs(a - b), 0.0) / k
    return min(a, b) - h * h * k * 0.25


@njit(fastmath=True)
def prim(v, x, y, z):
    t = v[0]
    if t == ELL:
        px, py, pz = (x - v[1]) / v[4], (y - v[2]) / v[5], (z - v[3]) / v[6]
        k0 = np.sqrt(px * px + py * py + pz * pz)
        px /= v[4]; py /= v[5]; pz /= v[6]
        k1 = np.sqrt(px * px + py * py + pz * pz)
        return k0 * (k0 - 1.0) / max(k1, 1e-6) if k0 > 1e-4 else -min(v[4], v[5], v[6])
    if t == CAP:
        bx, by, bz = v[4] - v[1], v[5] - v[2], v[6] - v[3]
        ax, ay, az = x - v[1], y - v[2], z - v[3]
        h = min(1.0, max(0.0, (ax * bx + ay * by + az * bz) / (bx * bx + by * by + bz * bz)))
        ax -= bx * h; ay -= by * h; az -= bz * h
        return np.sqrt(ax * ax + ay * ay + az * az) - (v[7] + (v[8] - v[7]) * h)
    if t == BOX:
        ax, az = x - v[1], z - v[3]
        qx = abs(ax * v[7] - az * v[8]) - v[4]; qz = abs(ax * v[8] + az * v[7]) - v[6]; qy = abs(y - v[2]) - v[5]
        return np.sqrt(max(qx, 0.0) ** 2 + max(qy, 0.0) ** 2 + max(qz, 0.0) ** 2) + min(max(qx, qy, qz), 0.0)
    d = np.sqrt((x - v[1]) ** 2 + (z - v[3]) ** 2)
    e = min(1.0, d / v[4])
    return max(y - v[2], d - v[4], v[2] - v[5] * (1.0 - 0.62 * e * e) - y)


@njit(fastmath=True)
def owner(C, x, y, z):
    """which room a point belongs to: the one whose hollow it is deepest in"""
    best, o = 1e9, 0
    for i in range(len(C)):
        d = prim(C[i], x, y, z)
        if d < best:
            best = d; o = int(C[i, 11])
    return o


@njit(fastmath=True)
def rock(C, A, x, y, z, fine):
    wx = 1.25 * noise(x * .085, y * .085, z * .085 + 7.7) + .42 * noise(x * .27 + 3.1, y * .27, z * .27)
    wy = .9 * noise(x * .085 + 31.4, y * .085, z * .085) + .3 * noise(x * .27, y * .27 + 11.3, z * .27)
    wz = 1.25 * noise(x * .085, y * .085 + 17.2, z * .085) + .42 * noise(x * .27, y * .27, z * .27 + 23.9)
    c = 1e3
    for i in range(len(C)):
        d = prim(C[i], x + wx, y + wy, z + wz)
        if d < c + 2.0:
            c = smin(c, d, 1.6) if c < 900 else d
    f = -c
    # beds of rock: benches and overhangs that run round a chamber at the same height
    m = noise(x * .05 + 9.1, y * .05, z * .05)
    s = (y + 1.1 * noise(x * .11, y * .06, z * .11 + 5.5)) * .82
    s -= np.floor(s)
    f += (.36 + .5 * max(m, 0.0)) * (s * s * (1.35 - .35 * s) - .38)
    # ribs and hollows
    n = noise(x * .31, y * .25, z * .31)
    f += .58 * (.42 - abs(n) * 1.55) + .2 * noise(x * .66 + 1.7, y * .53, z * .66 - 2.3)
    # rock breaks along flat planes: blocks, a size for the big ones and one for what breaks off them, each a little further out or in than the next
    f += joints(x, y, z)
    # clefts: thin, steep, where two sheets of noise meet
    n = abs(noise(x * .33 + 50, y * .1, z * .33))
    f += .5 * max(0.0, 1.0 - n * 13.0) * max(0.0, noise(x * .13, y * .13 + 40, z * .13) + .25)
    gx, gz = .5 * noise(x * .4, 3.3, z * .4), .5 * noise(x * .4 + 8, 1.1, z * .4)
    gy = .3 * noise(x * .3, y * .3, z * .3 + 60) + .13 * noise(x * .95, y * .5, z * .95)
    for i in range(len(A)):
        d = prim(A[i], x + gx, y + gy, z + gz)
        if d < f + 1.0:
            f = smin(f, d, .55)
    return f


@njit(fastmath=True, inline='always')
def _u(i, j, k):
    return (_h(i, j, k) & 0xffff) / 65535.0


@njit(fastmath=True)
def joints(x, y, z):
    w = noise(x * .06 + 3.3, y * .06, z * .06 + 8.1)
    w = min(1.0, max(0.0, (w + .22) / .4))
    if w <= 0:
        return 0.0
    u = .927 * x + .375 * z + .16 * y + .30 * noise(x * .23, y * .23, z * .23 + 4.0)
    v = -.375 * x + .927 * z - .11 * y + .30 * noise(x * .23 + 9.0, y * .23, z * .23)
    t = y - .14 * x + .10 * z + .22 * noise(x * .19, y * .19 + 6.0, z * .19)
    o = 0.0
    for q in range(2):
        a, b, c = (2.3, 1.25, 2.9) if q == 0 else (.83, .46, 1.02)
        j = int(np.floor(t / b))
        r = _u(j, 7 + q, 3)
        i = int(np.floor(u / a + r)); k = int(np.floor(v / c + r * 1.7))
        o += (.56 if q == 0 else .19) * (_u(i, j + 31 * q, k) - .5)
    return o * w


# ---- the relief of the scanned cliffs, cut into the rock itself (rockMaterial in src/rock.js lays the same pictures on in the same place)
SPAN = np.array([10.0, 8.14, 5.0, 9.0])  # metres one picture covers
RELIEF = np.array([.13, .17, .115, .17])  # metres, standard deviation


@njit(fastmath=True, inline='always')
def tap(R, l, u, v):
    n = R.shape[1]
    u = (u / SPAN[l] - np.floor(u / SPAN[l])) * n - .5; v = (v / SPAN[l] - np.floor(v / SPAN[l])) * n - .5
    i, j = int(np.floor(u)), int(np.floor(v))
    u -= i; v -= j
    i0, i1, j0, j1 = i % n, (i + 1) % n, j % n, (j + 1) % n
    return (R[l, j0, i0] * (1 - u) + R[l, j0, i1] * u) * (1 - v) + (R[l, j1, i0] * (1 - u) + R[l, j1, i1] * u) * v


@njit(fastmath=True, inline='always')
def relief(R, l, x, y, z, nx, ny, nz):
    a, b, c = nx * nx * nx * nx, ny * ny * ny * ny, nz * nz * nz * nz
    s = a + b + c + 1e-9
    h = 0.0
    if a > .02 * s:
        h += a * tap(R, l, z, -y)
    if b > .02 * s:
        h += b * tap(R, l, x + 5.3, z + 5.3)
    if c > .02 * s:
        h += c * tap(R, l, x + 11.7, -y + 11.7)
    return h / s * RELIEF[l]


@njit(fastmath=True, inline='always')
def ramp(x, a, b):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


@njit(fastmath=True, inline='always')
def second(x, y, z):
    """how much of a room's second stone there is"""
    return ramp(noise(x * .13 + 2.0, y * .13 + 2.0, z * .13 + 2.0) + .35 * noise(x * .5 + 8.0, y * .5 + 8.0, z * .5 + 8.0), -.05, .13)


@njit(fastmath=True, inline='always')
def calcite(x, y, z, ny, q):
    """where flowstone has run down over the rock"""
    if q <= 0:
        return 0.0
    m = noise(x * .19 + 77.0, y * .035, z * .19) + .4 * noise(x * .55, y * .06 + 21.0, z * .55) + .22 * noise(x * 1.7, y * .21, z * 1.7 + 5.0) + .16 * noise(x * .9, y * 1.1, z * .9) + (q - .5) * .8
    return ramp(m, -.04, .24) * ramp(-ny, -.8, -.5)


@njit(fastmath=True, inline='always')
def edge(C, i, x, y, z):
    """0 inside a room .. 1 where it meets the next (> 0) or the one before (< 0)"""
    o = 1e9; a = 1e9; b = 1e9
    for k in range(len(C)):
        r = int(C[k, 11])
        if r < i - 1 or r > i + 1:
            continue
        d = prim(C[k], x, y, z)
        if r == i: o = min(o, d)
        elif r < i: a = min(a, d)
        else: b = min(b, d)
    if a < b:
        return -(1.0 - ramp(a - o, .15, 2.6))
    return 1.0 - ramp(b - o, .15, 2.6)


@njit(fastmath=True)
def skin(R, C, A, i, look, x, y, z, nx, ny, nz):
    """how far the surface lies above or below the plain shape. look: a, b, shared with the one before, with the next, flowstone"""
    s = edge(C, i, x, y, z)
    m = second(x, y, z)
    h = 0.0
    if m < 1:
        h += (1 - m) * relief(R, int(look[0]), x, y, z, nx, ny, nz)
    if m > 0:
        h += m * relief(R, int(look[1]), x, y, z, nx, ny, nz)
    q = calcite(x, y, z, ny, look[4])
    if q > 0:  # curtains and toes of flowstone
        r = 1 - abs(noise(x * 1.25, y * .10, z * 1.25)) * 2.6
        t = y * .40 + 1.5 * noise(x * .33, 3.0 + y * .12, z * .33) + .5 * noise(x * 1.1, y * .2, z * 1.1)
        t -= np.floor(t)
        h = h * (1 - q * .85) + q * q * (.10 + .16 * r + .20 * ramp(noise(x * .5, y * .3 + 4.0, z * .5), -.25, .3) * (1 - t) ** 1.5 * (1 - np.exp(-t * 16)) + .035 * (1 - abs(noise(x * 3.6, y * .3, z * 3.6)) * 3))
    if s != 0:
        a = abs(s)
        h = h * (1 - a) + a * relief(R, int(look[3] if s > 0 else look[2]), x, y, z, nx, ny, nz)
    return h * (1 - .72 * ramp(ny, .62, .9))


@njit(parallel=True, fastmath=True)
def carve(R, C, A, i, look, g, lo, h, band=.8):
    """the room at twice the fineness, with the relief of the stone in it"""
    nx, ny, nz = g.shape
    f = np.empty((2 * nx - 1, 2 * ny - 1, 2 * nz - 1), np.float32)
    inv = 1.0 / h
    for a in prange(f.shape[0]):
        x = lo[0] + a * h * .5
        for b in range(f.shape[1]):
            y = lo[1] + b * h * .5
            for c in range(f.shape[2]):
                z = lo[2] + c * h * .5
                d = tri(g, lo, inv, x, y, z)
                if abs(d) < band:
                    d = rock(C, A, x, y, z, True)
                    if abs(d) < band:
                        mx, my, mz = grad(g, lo, inv, x, y, z, .3)
                        d -= skin(R, C, A, i, look, x, y, z, mx, my, mz)
                f[a, b, c] = d
    return f


@njit(parallel=True, fastmath=True)
def lies(C, i, look, P, N):
    """for corners of the mesh: second stone, flowstone, edge of the room"""
    o = np.empty((len(P), 3), np.float32)
    for k in prange(len(P)):
        x, y, z = P[k]
        o[k, 0] = second(x, y, z); o[k, 1] = calcite(x, y, z, N[k, 1], look[4]); o[k, 2] = edge(C, i, x, y, z)
    return o


@njit(parallel=True, fastmath=True)
def grid(C, A, lo, n, h, fine=True):
    g = np.empty((n[0], n[1], n[2]), np.float32)
    for i in prange(n[0]):
        for j in range(n[1]):
            for k in range(n[2]):
                g[i, j, k] = rock(C, A, lo[0] + i * h, lo[1] + j * h, lo[2] + k * h, fine)
    return g


@njit(parallel=True, fastmath=True)
def at(C, A, P, fine=True):
    o = np.empty(len(P), np.float32)
    for i in prange(len(P)):
        o[i] = rock(C, A, P[i, 0], P[i, 1], P[i, 2], fine)
    return o


@njit(parallel=True, fastmath=True)
def owners(C, P):
    o = np.empty(len(P), np.int32)
    for i in prange(len(P)):
        o[i] = owner(C, P[i, 0], P[i, 1], P[i, 2])
    return o


@njit(fastmath=True, inline='always')
def tri(g, lo, inv, x, y, z):
    x = (x - lo[0]) * inv; y = (y - lo[1]) * inv; z = (z - lo[2]) * inv
    nx, ny, nz = g.shape
    if x < 0: x = 0.0
    if y < 0: y = 0.0
    if z < 0: z = 0.0
    if x > nx - 1.001: x = nx - 1.001
    if y > ny - 1.001: y = ny - 1.001
    if z > nz - 1.001: z = nz - 1.001
    i, j, k = int(x), int(y), int(z)
    x -= i; y -= j; z -= k
    a = g[i, j, k] * (1 - z) + g[i, j, k + 1] * z
    b = g[i, j + 1, k] * (1 - z) + g[i, j + 1, k + 1] * z
    c = g[i + 1, j, k] * (1 - z) + g[i + 1, j, k + 1] * z
    d = g[i + 1, j + 1, k] * (1 - z) + g[i + 1, j + 1, k + 1] * z
    a += (b - a) * y; c += (d - c) * y
    return a + (c - a) * x


@njit(parallel=True, fastmath=True)
def sample(g, lo, h, P):
    o = np.empty(len(P), np.float32)
    for i in prange(len(P)):
        o[i] = tri(g, lo, 1.0 / h, P[i, 0], P[i, 1], P[i, 2])
    return o


@njit(fastmath=True)
def march(g, lo, inv, ox, oy, oz, dx, dy, dz, tmax, eps=.03):
    """along a ray to the rock: the distance, or -1 (nothing within tmax)"""
    t = .02
    for _ in range(90):
        d = tri(g, lo, inv, ox + dx * t, oy + dy * t, oz + dz * t)
        if d < eps:
            return t
        t += max(d * .8, .04)
        if t > tmax:
            return -1.0
    return t


@njit(parallel=True, fastmath=True)
def rays(g, lo, h, O, D, tmax):
    o = np.empty(len(O), np.float32)
    for i in prange(len(O)):
        o[i] = march(g, lo, 1.0 / h, O[i, 0], O[i, 1], O[i, 2], D[i, 0], D[i, 1], D[i, 2], tmax)
    return o


@njit(fastmath=True, inline='always')
def grad(g, lo, inv, x, y, z, e=.12):
    a = tri(g, lo, inv, x + e, y, z) - tri(g, lo, inv, x - e, y, z)
    b = tri(g, lo, inv, x, y + e, z) - tri(g, lo, inv, x, y - e, z)
    c = tri(g, lo, inv, x, y, z + e) - tri(g, lo, inv, x, y, z - e)
    l = np.sqrt(a * a + b * b + c * c) + 1e-9
    return a / l, b / l, c / l


@njit(fastmath=True, inline='always')
def direct(g, lo, inv, x, y, z, nx, ny, nz, L, sun, sky, top):
    r = gg = b = 0.0
    for i in range(len(L)):
        dx, dy, dz = L[i, 0] - x, L[i, 1] - y, L[i, 2] - z
        d = np.sqrt(dx * dx + dy * dy + dz * dz)
        if d > 26 or d < 1e-3:
            continue
        dx /= d; dy /= d; dz /= d
        c = nx * dx + ny * dy + nz * dz
        if c <= 0:
            continue
        t = march(g, lo, inv, x, y, z, dx, dy, dz, d)
        if t > 0 and t < d - max(.12, L[i, 6]):
            continue
        c /= d * d + L[i, 6] * L[i, 6] + .04
        r += L[i, 3] * c; gg += L[i, 4] * c; b += L[i, 5] * c
    if sky > 0:
        c = nx * sun[0] + ny * sun[1] + nz * sun[2]
        if c > 0 and march(g, lo, inv, x, y, z, sun[0], sun[1], sun[2], (top - y) / sun[1]) < 0:
            r += 3.4 * c; gg += 3.0 * c; b += 2.3 * c
    return r, gg, b


@njit(parallel=True, fastmath=True)
def light(g, lo, h, P, N, L, sun, sky, top, nr, albedo, bounces=2):
    """per point: occlusion within 3.5 m, and the light that arrives there (irradiance / pi), traced through the hollow"""
    inv = 1.0 / h
    ao = np.empty(len(P), np.float32)
    E = np.empty((len(P), 3), np.float32)
    ga = np.pi * (3 - np.sqrt(5.0))
    for v in prange(len(P)):
        nx, ny, nz = N[v, 0], N[v, 1], N[v, 2]
        x0, y0, z0 = P[v, 0] + nx * .12, P[v, 1] + ny * .12, P[v, 2] + nz * .12
        if abs(ny) < .9:
            tx, ty, tz = nz, 0.0, -nx
        else:
            tx, ty, tz = 0.0, -nz, ny
        l = np.sqrt(tx * tx + ty * ty + tz * tz); tx /= l; ty /= l; tz /= l
        bx, by, bz = ny * tz - nz * ty, nz * tx - nx * tz, nx * ty - ny * tx
        r, q, b = direct(g, lo, inv, x0, y0, z0, nx, ny, nz, L, sun, sky, top)
        r /= 3.14159; q /= 3.14159; b /= 3.14159
        occ = 0.0
        er = eg = eb = 0.0
        ph = (v * 0.61803398875) % 1.0 * 6.2831853
        for i in range(nr):
            u = (i + .5) / nr
            s = np.sqrt(u); c = np.sqrt(1 - u)
            a = i * ga + ph
            sx, sy = s * np.cos(a), s * np.sin(a)
            dx, dy, dz = tx * sx + bx * sy + nx * c, ty * sx + by * sy + ny * c, tz * sx + bz * sy + nz * c
            x, y, z = x0, y0, z0
            ar = ag = ab = 1.0
            for k in range(bounces + 1):
                t = march(g, lo, inv, x, y, z, dx, dy, dz, 40.0)
                if k == 0:
                    occ += 1.0 if t < 0 else min(1.0, t / 3.5) ** .7
                if t < 0 or y + dy * t > top:
                    if sky > 0 and dy > 0:
                        er += ar * sky * .82; eg += ag * sky; eb += ab * sky * 1.22
                    break
                x += dx * t; y += dy * t; z += dz * t
                mx, my, mz = grad(g, lo, inv, x, y, z)
                x += mx * .1; y += my * .1; z += mz * .1
                ar *= albedo[0]; ag *= albedo[1]; ab *= albedo[2]
                e0, e1, e2 = direct(g, lo, inv, x, y, z, mx, my, mz, L, sun, sky, top)
                er += ar * e0 / 3.14159; eg += ag * e1 / 3.14159; eb += ab * e2 / 3.14159
                if k == bounces:
                    break
                # on in a direction of this surface's own
                w = np.sin(v * 12.9898 + i * 78.233 + k * 37.719) * 43758.5453
                w -= np.floor(w)
                w2 = np.sin(v * 39.346 + i * 11.135 + k * 83.155) * 24634.6345
                w2 -= np.floor(w2)
                ct = 1 - 2 * w; st = np.sqrt(max(0.0, 1 - ct * ct)); a = 6.2831853 * w2
                dx, dy, dz = mx + st * np.cos(a), my + ct, mz + st * np.sin(a)
                l = np.sqrt(dx * dx + dy * dy + dz * dz) + 1e-6
                dx /= l; dy /= l; dz /= l
        ao[v] = occ / nr
        E[v, 0] = r + er / nr; E[v, 1] = q + eg / nr; E[v, 2] = b + eb / nr
    return ao, E
