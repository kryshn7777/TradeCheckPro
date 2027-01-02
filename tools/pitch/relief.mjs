/**
 * PITCH - relief.mjs: gives a room's rock the shape its pictures promise (for light.mjs). bake.py cuts the cave from a lattice of ten centimetres and then keeps
 * the triangles that matter most; up close, in a headset, what is left are flat pieces half a metre long with creases between them: crumpled paper.
 * Here they are cut into small ones again, bent round between their corners, and moved by the height the scans have at that place (heights.py), so that a crack one
 * sees in the picture is a crack. What lies deep in one is darker. Edges where the next room begins stay where they are.
 */
const N = 1024;
const smooth = (x, a, b) => ((x = Math.min(1, Math.max(0, (x - a) / (b - a)))), x * x * (3 - 2 * x));
const DEEP = 0.3; // metres: how far a boulder's rim lies in the rock
const FILE = 8; // times
const PUT = [0, 5.3, 11.7]; // (every side has a place of its own in the pictures)

function tap(H, l, u, v) {
  u = (u - Math.floor(u)) * N - 0.5;
  v = (v - Math.floor(v)) * N - 0.5;
  const i = Math.floor(u);
  const j = Math.floor(v);
  u -= i;
  v -= j;
  const o = l * N * N;
  const r0 = o + ((j + N) % N) * N;
  const r1 = o + ((j + 1) % N) * N;
  const a = (i + N) % N;
  const b = (i + 1) % N;
  return (H[r0 + a] * (1 - u) + H[r0 + b] * u) * (1 - v) + (H[r1 + a] * (1 - u) + H[r1 + b] * u) * v;
}

/** the height of one picture at p, seen from the sides n looks to */
function height(H, l, s, p, n) {
  let h = 0;
  let w = 0;
  for (let k = 0; k < 3; k++) {
    const a = n[k] ** 4;
    if (a < 0.02) continue;
    const u = (k === 0 ? p[2] : p[0]) + PUT[k];
    const v = (k === 1 ? p[2] : -p[1]) + PUT[k];
    h += a * tap(H, l, u * s, v * s);
    w += a;
  }
  return w ? h / w : 0;
}

function hash(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 ^ 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x, y, z) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const f = [x - i, y - j, z - k].map((t) => t * t * (3 - 2 * t));
  let o = 0;
  for (let c = 0; c < 8; c++) o += hash(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2)) * (c & 1 ? f[0] : 1 - f[0]) * ((c >> 1) & 1 ? f[1] : 1 - f[1]) * (c >> 2 ? f[2] : 1 - f[2]);
  return o * 2 - 1;
}

/** corners' normals from the triangles round them, the larger ones counting more */
function normals(P, T, n) {
  const o = new Float32Array(n * 3);
  for (let i = 0; i < T.length; i += 3) {
    const [a, b, c] = [T[i] * 3, T[i + 1] * 3, T[i + 2] * 3];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const v of [a, b, c]) (o[v] += x), (o[v + 1] += y), (o[v + 2] += z);
  }
  for (let v = 0; v < n * 3; v += 3) {
    const l = Math.hypot(o[v], o[v + 1], o[v + 2]) || 1;
    (o[v] /= l), (o[v + 1] /= l), (o[v + 2] /= l);
  }
  return o;
}

/** how much relief a corner's boulder can carry: a pebble none, one as large as you all of it. Everything that is not a boulder: all of it */
function mass(P, T, kind, n) {
  const up = Int32Array.from({ length: n }, (_, i) => i);
  const root = (x) => {
    while (up[x] !== x) x = up[x] = up[up[x]];
    return x;
  };
  // (corners in the same place are one, whatever their normals say)
  const at = new Map();
  for (let v = 0; v < n; v++) {
    if (kind[v] !== 1) continue;
    const k = `${P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`;
    if (at.has(k)) up[root(v)] = root(at.get(k));
    else at.set(k, v);
  }
  for (let i = 0; i < T.length; i += 3) if (kind[T[i]] === 1) (up[root(T[i])] = root(T[i + 1])), (up[root(T[i + 1])] = root(T[i + 2]));
  const box = new Map();
  for (let v = 0; v < n; v++) {
    if (kind[v] !== 1) continue;
    const r = root(v);
    if (!box.has(r)) box.set(r, [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]);
    const b = box.get(r);
    for (let k = 0; k < 3; k++) (b[k] = Math.min(b[k], P[v * 3 + k])), (b[k + 3] = Math.max(b[k + 3], P[v * 3 + k]));
  }
  const o = new Float32Array(n).fill(1);
  for (let v = 0; v < n; v++) if (kind[v] === 1) ((b) => (o[v] = smooth(Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]), 0.15, 1.5)))(box.get(root(v)));
  return o;
}

/**
 * P: xyz; A: eleven numbers a corner (normal, light x3 and shade, second stone, floor, extra, wet), kind, seam (-1..1) and thinness a corner, T: triangles, lock: corners that stay.
 * H: heights; look: the room's; spans: metres a picture covers { cliff, close }; fine(p): how long an edge may be there; dist: metres to the rock
 * returns the same, longer, and for every corner how far it stands out of the rock round it (up)
 */
export function relief({ P, A, kind, seam, thin, T, lock, H, look, before, spans, fine, dist }) {
  let n = P.length / 3;
  let cap = n * 2;
  const grow = (a, k) => {
    const b = new a.constructor(cap * k);
    b.set(a);
    return b;
  };
  let out = { P: grow(P, 3), A: grow(A, 11), kind: grow(kind, 1), seam: grow(seam, 1), thin: grow(thin, 1), mass: grow(mass(P, T, kind, n), 1), lock: grow(lock, 1) };
  const half = (a, b, straight) => {
    if (n === cap) {
      cap = Math.ceil(cap * 1.6);
      out = { P: grow(out.P, 3), A: grow(out.A, 11), kind: grow(out.kind, 1), seam: grow(out.seam, 1), thin: grow(out.thin, 1), mass: grow(out.mass, 1), lock: grow(out.lock, 1) };
    }
    const { P: p, A: q } = out;
    const v = n++;
    let na = 0;
    let nb = 0;
    for (let k = 0; k < 3; k++) {
      const d = (p[b * 3 + k] - p[a * 3 + k]) / 2;
      na += d * q[a * 11 + k];
      nb -= d * q[b * 11 + k];
    }
    const len = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
    // (the middle of a bend lies where the planes at its two ends would have it, mostly)
    const most = len * 0.16;
    for (let k = 0; k < 3; k++) {
      let off = straight ? 0 : -(na * q[a * 11 + k] + nb * q[b * 11 + k]) * 0.36;
      off = Math.max(-most, Math.min(most, off));
      p[v * 3 + k] = (p[a * 3 + k] + p[b * 3 + k]) / 2 + off;
    }
    for (let k = 0; k < 11; k++) q[v * 11 + k] = (q[a * 11 + k] + q[b * 11 + k]) / 2;
    const l = Math.hypot(q[v * 11], q[v * 11 + 1], q[v * 11 + 2]) || 1;
    for (let k = 0; k < 3; k++) q[v * 11 + k] /= l;
    out.kind[v] = out.kind[a];
    out.seam[v] = (out.seam[a] + out.seam[b]) / 2;
    out.thin[v] = (out.thin[a] + out.thin[b]) / 2;
    out.mass[v] = (out.mass[a] + out.mass[b]) / 2;
    out.lock[v] = !straight ? 0 : out.kind[a] === 0 ? 1 : 2; // (2: stays too, but may be left out later)
    return v;
  };
  // long edges are cut in two until none is left; whoever shares one gets the same corner
  const edge = (a, b) => (a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a);
  const count = new Map();
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) count.set(edge(T[i + k], T[i + ((k + 1) % 3)]), (count.get(edge(T[i + k], T[i + ((k + 1) % 3)])) || 0) + 1);
  let rim = new Set();
  for (const [k, c] of count) if (c === 1) rim.add(k);
  for (const k of rim) for (const v of [Math.floor(k / 2 ** 26), k % 2 ** 26]) if (kind[v] !== 0) out.lock[v] = 2;
  let t = Array.from(T);
  for (let round = 0; round < 6; round++) {
    const mid = new Map();
    const next = [];
    const newRim = new Set(rim);
    const cut = (a, b) => {
      const key = edge(a, b);
      if (mid.has(key)) return mid.get(key);
      const p = out.P;
      const q = [0, 1, 2].map((k) => (p[a * 3 + k] + p[b * 3 + k]) / 2);
      const long = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
      let v = -1;
      // (a straw is what it is, and so is a curtain. It is the edge that is asked, never the triangle: whoever shares it must get the same answer, or the stone splits open there)
      if (long > fine(q) * (out.kind[a] === 2 ? 2.3 : 1.35) && !(out.kind[a] === 2 && out.thin[a] + out.thin[b] > 140)) {
        v = half(a, b, rim.has(key) || (out.lock[a] && out.lock[b]));
        if (rim.has(key)) newRim.add(edge(a, v)).add(edge(v, b));
      }
      mid.set(key, v);
      return v;
    };
    let more = 0;
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [t[i], t[i + 1], t[i + 2]];
      const x = cut(a, b);
      const y = cut(b, c);
      const z = cut(c, a);
      const k = (x >= 0) + (y >= 0) + (z >= 0);
      more += k;
      if (k === 0) next.push(a, b, c);
      else if (k === 3) next.push(a, x, z, x, b, y, z, y, c, x, y, z);
      else {
        // turned so that the first edge is cut (k = 1), or the last is not (k = 2)
        const [e, f, g, u, w] = k === 1 ? (x >= 0 ? [a, b, c, x] : y >= 0 ? [b, c, a, y] : [c, a, b, z]) : z < 0 ? [a, b, c, x, y] : x < 0 ? [b, c, a, y, z] : [c, a, b, z, x];
        if (k === 1) next.push(e, u, g, u, f, g);
        else next.push(u, f, w, e, u, w, e, w, g);
      }
    }
    t = next;
    rim = newRim;
    if (!more) break;
  }
  T = Uint32Array.from(t);
  const { P: p, A: q, kind: kd, seam: sm, lock: lk } = out;
  // the creases between the large pieces there were: gone over like with a file (there and back, so that nothing shrinks)
  {
    const s = new Float32Array(n * 3);
    const c = new Uint16Array(n);
    for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) c[T[i + k]] += 2;
    for (let round = 0; round < 2 * FILE; round++) {
      s.fill(0);
      for (let i = 0; i < T.length; i += 3)
        for (let j = 0; j < 3; j++) {
          const [a, b, d] = [T[i + j] * 3, T[i + ((j + 1) % 3)] * 3, T[i + ((j + 2) % 3)] * 3];
          for (let k = 0; k < 3; k++) s[a + k] += p[b + k] + p[d + k];
        }
      for (let v = 0; v < n; v++) {
        if (lk[v] || !c[v] || kd[v] === 3 || (kd[v] === 2 && out.thin[v] > 60)) continue;
        for (let k = 0; k < 3; k++) p[v * 3 + k] += (s[v * 3 + k] / c[v] - p[v * 3 + k]) * (round & 1 ? -0.52 : 0.5);
      }
    }
  }
  // the ground is not a cloth: what is narrower than a step is combed out of it, and no corner goes further than a hand is long
  {
    const way = normals(p, T, n);
    const from = Float32Array.from(p.subarray(0, n * 3));
    const s = new Float32Array(n * 3);
    const c = new Uint16Array(n);
    for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) c[T[i + k]] += 2;
    for (let round = 0; round < 48; round++) {
      s.fill(0);
      for (let i = 0; i < T.length; i += 3)
        for (let j = 0; j < 3; j++) {
          const [a, b, d] = [T[i + j] * 3, T[i + ((j + 1) % 3)] * 3, T[i + ((j + 2) % 3)] * 3];
          for (let k = 0; k < 3; k++) s[a + k] += p[b + k] + p[d + k];
        }
      for (let v = 0; v < n; v++) {
        if (lk[v] || !c[v] || kd[v] !== 0) continue;
        const g = Math.max(smooth(q[v * 11 + 8], 0.1, 0.4), smooth(way[v * 3 + 1], 0.35, 0.6));
        if (g < 0.05) continue;
        const to = [0, 1, 2].map((k) => p[v * 3 + k] + (s[v * 3 + k] / c[v] - p[v * 3 + k]) * 0.5 * g - from[v * 3 + k]);
        const k1 = Math.min(1, 0.14 / (Math.hypot(...to) + 1e-9));
        for (let k = 0; k < 3; k++) p[v * 3 + k] = from[v * 3 + k] + to[k] * k1;
      }
    }
  }
  const was = normals(p, T, n);
  const to = Float32Array.from(p.subarray(0, n * 3));
  const S = spans;
  let most = 0;
  for (let v = 0; v < n; v++) {
    if (lk[v] === 2 && !(kd[v] === 2 && out.thin[v] > 70)) {
      // where a boulder or a dripstone goes into the rock it has an open rim. The rock round it has moved: the rim goes deeper, or it would show, like a torn sheet
      const e = 0.06;
      for (let i = 0; i < 4; i++) {
        const [x, y, z] = [to[v * 3], to[v * 3 + 1], to[v * 3 + 2]];
        const d = dist(x, y, z);
        if (d > 0.14 || d < -DEEP) break;
        const g = [dist(x + e, y, z) - dist(x - e, y, z), dist(x, y + e, z) - dist(x, y - e, z), dist(x, y, z + e) - dist(x, y, z - e)];
        const l = Math.hypot(...g) || 1;
        for (let k = 0; k < 3; k++) to[v * 3 + k] -= (g[k] / l) * Math.min(0.12, d + DEEP + 0.02);
      }
      continue;
    }
    if (lk[v] || kd[v] === 3) continue;
    const at = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
    const nn = [was[v * 3], was[v * 3 + 1], was[v * 3 + 2]];
    if (kd[v] === 2) {
      // dripstone: skins of stone one over the other, and the runs of water down them (the thin ones are left alone: there is nothing to them)
      const k = smooth(95 - out.thin[v], 0, 60) * (1 - Math.abs(nn[1]) ** 6);
      const r = noise(at[0] * 4.2, at[1] * 0.7, at[2] * 4.2);
      const h = k * (0.03 * r + 0.016 * (1 - 2 * Math.abs(noise(at[0] * 9, at[1] * 0.9 + 5, at[2] * 9))) + 0.02 * noise(at[0] * 1.3, at[1] * 9 + r * 1.5, at[2] * 1.3));
      for (let a = 0; a < 3; a++) to[v * 3 + a] += nn[a] * h;
      continue;
    }
    const [B, fl, ex] = [q[v * 11 + 7], q[v * 11 + 8], q[v * 11 + 9]];
    const s = Math.abs(sm[v]);
    const flow = look.flow > 0 ? smooth(ex, 0.3, 0.7) * (1 - fl) : 0;
    const cliff = (l) => height(H, l, 1 / S.cliff[l], at, nn);
    const close = (l) => height(H, 4 + l, 1 / S.close[l], at, nn);
    const floor = smooth(fl, 0.25, 0.75);
    // the cliff, its second stone, the next room's near the end
    let h = (1 - B) * cliff(look.a) + B * cliff(look.b);
    if (s > 0.02) h += s * (cliff(sm[v] > 0 ? look.b : before) - h);
    h = 0.8 * h + 1.2 * (1 - s) * close(look.d);
    // (and what no picture has: creases that run through the rock in all three directions, and begin nowhere again)
    const r = noise(at[0] * 1.1 + 31, at[1] * 2.1, at[2] * 1.1);
    h += 0.034 * r + 0.03 * (0.45 - Math.abs(noise(at[0] * 2.7 + r, at[1] * 4.1, at[2] * 2.7 + 9))) + 0.014 * (0.45 - Math.abs(noise(at[0] * 7.3, at[1] * 8.9 + 5, at[2] * 7.3)));
    h *= 1 - 0.85 * flow;
    // the ground: what lies in it, and that nobody has ever levelled it
    const g = close(look.floor) * 1.6 + 0.034 * noise(at[0] * 0.9, at[1] * 0.9, at[2] * 0.9) + 0.024 * noise(at[0] * 2.3 + 7, at[1] * 2.3, at[2] * 2.3) + 0.014 * noise(at[0] * 5.9, at[1] * 5.9 + 3, at[2] * 5.9);
    h += floor * (g - h);
    if (!(look.flow > 0) && ex > 0.3) h += smooth(ex, 0.3, 0.7) * (1 - floor) * smooth(nn[1], 0.1, 0.6) * (close(look.extra) * 1.4 - h);
    // walls and roof stand back: before them stand real rocks (cover.py), and this is the dark between those
    h += (1 - smooth(nn[1], 0.5, 0.75)) * (1 - flow) * (0.25 * h - 0.14 - h);
    h = Math.max(-0.16, Math.min(0.12, h)) * out.mass[v];
    // (a thin shelf would be turned inside out, and a crack closed: no more than a third of what is there, on this side and on that)
    if (kd[v] === 0 && Math.abs(h) > 0.015) {
      const side = h < 0 ? -1 : 1;
      for (const t of [0.07, 0.13, 0.2, 0.28, 0.38, 0.5])
        if (dist(at[0] + nn[0] * side * t, at[1] + nn[1] * side * t, at[2] + nn[2] * side * t) * side < 0) {
          h = side * Math.min(Math.abs(h), t * 0.3);
          break;
        }
    }
    most = Math.max(most, Math.abs(h));
    for (let k = 0; k < 3; k++) to[v * 3 + k] += nn[k] * h;
  }
  const now = normals(to, T, n);
  for (let v = 0; v < n; v++) {
    if (lk[v]) continue;
    if (kd[v] !== 3) {
      let l = 0;
      const m = [0, 1, 2].map((k) => q[v * 11 + k] + (now[v * 3 + k] - was[v * 3 + k]) * 1.1);
      l = Math.hypot(...m) || 1;
      for (let k = 0; k < 3; k++) q[v * 11 + k] = m[k] / l;
    }
  }
  // how deep a corner lies below the ones round it: there the light does not get
  const sum = new Float32Array(n * 3);
  const c = new Uint16Array(n);
  const spread = (x) => {
    sum.fill(0);
    c.fill(0);
    for (let i = 0; i < T.length; i += 3)
      for (let j = 0; j < 3; j++) {
        const [a, b] = [T[i + j], T[i + ((j + 1) % 3)]];
        for (let k = 0; k < 3; k++) (sum[a * 3 + k] += x[b * 3 + k]), (sum[b * 3 + k] += x[a * 3 + k]);
        c[a]++, c[b]++;
      }
    return Float32Array.from(x, (w, i) => (c[(i / 3) | 0] ? (w + sum[i]) / (1 + c[(i / 3) | 0]) : w));
  };
  let soft = to;
  for (let i = 0; i < 4; i++) soft = spread(soft);
  const up = new Float32Array(n); // how far a corner stands out of the rock round it (1: an edge that is worn) or lies in it (-1: where dirt gathers)
  for (let v = 0; v < n; v++) {
    if (kd[v] === 3) continue;
    const d = (to[v * 3] - soft[v * 3]) * q[v * 11] + (to[v * 3 + 1] - soft[v * 3 + 1]) * q[v * 11 + 1] + (to[v * 3 + 2] - soft[v * 3 + 2]) * q[v * 11 + 2];
    up[v] = Math.max(-1, Math.min(1, d / 0.035));
    const dark = d < 0 ? 1 - 0.62 * smooth(-d, 0.004, 0.05) : 1 + 0.12 * smooth(d, 0.004, 0.04);
    q[v * 11 + 6] = Math.min(1, q[v * 11 + 6] * dark);
    for (let k = 3; k < 6; k++) q[v * 11 + k] = Math.min(1, q[v * 11 + k] * (0.45 + 0.55 * dark));
  }
  return { P: to, A: q.slice(0, n * 11), kind: kd.slice(0, n), seam: sm.slice(0, n), thin: out.thin.slice(0, n), lock: lk.slice(0, n).map((x) => (x === 1 ? 1 : 0)), T, n, most, up };
}
