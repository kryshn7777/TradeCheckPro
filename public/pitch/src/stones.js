/**
 * PITCH - stones.js: loose stones on the ground. A picture of gravel is flat; these are not. Made from a room's finished rock: where it is level enough and dry land,
 * more of them where a wall is near (that is where they fell from), small ones in drifts between. Broken rock has faces and corners, river stones are round.
 * tools/pitch/light.mjs puts them into the rooms of the headset once; on a screen rooms.js makes the same kind when a room is loaded.
 * They write the same twenty bytes a corner as bake.py: position, kind, normal, light, what it is made of. The low bits of the kind say how light or dark a stone is.
 */

const TAU = Math.PI * 2;

/** a small, steady random */
function dice(s) {
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) ^ Math.imul(s ^ (s >>> 13), 3266489917)), (s = (s + 0x6d2b79f5) | 0), (s >>> 0) / 4294967296);
}

/** a ball of triangles: 20, 80 or 320 of them */
const balls = [];
function ball(n) {
  if (balls[n]) return balls[n];
  const t = (1 + Math.sqrt(5)) / 2;
  let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let k = 0; k < n; k++) {
    const mid = new Map();
    const m = (a, b) => {
      const key = a < b ? a * 4096 + b : b * 4096 + a;
      if (!mid.has(key)) mid.set(key, v.push([0, 1, 2].map((i) => (v[a][i] + v[b][i]) / 2)) - 1);
      return mid.get(key);
    };
    f = f.flatMap(([a, b, c]) => {
      const [x, y, z] = [m(a, b), m(b, c), m(c, a)];
      return [[a, x, z], [b, y, x], [c, z, y], [x, y, z]];
    });
    v = v.map((p) => p.map((q) => q / Math.hypot(...p)));
  }
  v = v.map((p) => p.map((q) => q / Math.hypot(...p)));
  return (balls[n] = { v, f: f.flat() });
}

/** into which corner of the next simpler ball each corner of this one goes, so that the simpler one is what is left */
export function simpler(n) {
  const [a, b] = [ball(n).v, ball(n - 1).v];
  return a.map((p) => b.reduce((m, q, i) => ((q = p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) > m[0] + 1e-6 ? [q, i] : m), [-2, 0])[1]);
}

/** one stone's corners round its middle: r(direction). sharp: how broken */
function shape(rnd, sharp) {
  const cuts = [];
  for (let i = 0; i < 9; i++) {
    const y = rnd() * 2 - 1;
    const a = rnd() * TAU;
    const q = Math.sqrt(1 - y * y);
    cuts.push([q * Math.cos(a), y, q * Math.sin(a), 0.56 + 0.36 * rnd()]);
  }
  const s = [0.8 + 0.5 * rnd(), 0.5 + 0.35 * rnd(), 0.7 + 0.4 * rnd()];
  const turn = rnd() * TAU;
  const [co, si] = [Math.cos(turn), Math.sin(turn)];
  const lean = (rnd() - 0.5) * 0.9;
  const [cl, sl] = [Math.cos(lean), Math.sin(lean)];
  return ([x, y, z]) => {
    let r = 1;
    for (const c of cuts) {
      const d = x * c[0] + y * c[1] + z * c[2];
      if (d > 0.2) r = Math.min(r, c[3] / d);
    }
    r = 1 + (r - 1) * sharp;
    const a = x * r * s[0];
    const b = y * r * s[1];
    const c = z * r * s[2];
    const b2 = b * cl - a * sl;
    const a2 = a * cl + b * sl;
    return [a2 * co + c * si, b2, c * co - a2 * si];
  };
}

/**
 * room: { min, max, raw (20 bytes a corner), index, chunks [[start, count, .., crystal?]], round (river stones), deep (y of its water or -1e9), dist(x, y, z) to rock, seed, much }
 * returns { raw, n: corners, list: [{ x, y, z, r, k: [which ball each level is, -1: none], lod: [Uint32Array, ..], first: [its first corner, ..] }] } : corner numbers start at 0
 */
export function stones({ min, max, raw, index, ranges, round, deep = -1e9, dist, seed, much = 1, clear = [] }) {
  const rnd = dice((seed === 11 ? 13 : seed) * 7919 + 17); // (from 11 the dice run in a small circle, and every stone is laid three times)
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const sc = [0, 1, 2].map((a) => (max[a] - min[a]) / 65535);
  const at = (v) => [0, 1, 2].map((a) => min[a] + dv.getUint16(v * 20 + a * 2, true) * sc[a]);
  // the ground: triangles that look up, and how much of it there is
  const tri = [];
  const sum = [];
  let all = 0;
  for (const [s, n] of ranges)
    for (let i = s; i < s + n; i += 3) {
      const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
      if (raw[a * 20 + 6] >> 6) continue;
      const up = (dv.getInt8(a * 20 + 9) + dv.getInt8(b * 20 + 9) + dv.getInt8(c * 20 + 9)) / 381;
      if (up < 0.74) continue;
      const p = at(a);
      const q = at(b);
      const o = at(c);
      const u = q.map((x, k) => x - p[k]);
      const w = o.map((x, k) => x - p[k]);
      const A = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
      if (!(A > 1e-5)) continue;
      all += A;
      tri.push(a, b, c);
      sum.push(all);
    }
  const out = { bytes: [], n: 0, list: [], ground: all };
  if (!sum.length) return { raw: new Uint8Array(0), ...out };
  const drift = (x, z) => Math.sin(x * 1.31 + seed) * Math.sin(z * 1.13 + seed * 2.1) + 0.6 * Math.sin(x * 3.1 + z * 2.3);
  const want = Math.round(Math.min(1900, all * 9) * much);
  let left = want;
  for (let g = 0; g < want * 5 && left > 0; g++) {
    const t = rnd() * all;
    let lo = 0;
    let hi = sum.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sum[m] < t) lo = m + 1;
      else hi = m;
    }
    const V = [tri[lo * 3], tri[lo * 3 + 1], tri[lo * 3 + 2]];
    let u = rnd();
    let w = rnd();
    if (u + w > 1) [u, w] = [1 - u, 1 - w];
    const b = [1 - u - w, u, w];
    const P = V.map(at);
    const p = [0, 1, 2].map((k) => P[0][k] * b[0] + P[1][k] * b[1] + P[2][k] * b[2]);
    const wall = dist(p[0], p[1] + 0.55, p[2]); // (near a wall this is less than the height above the ground)
    const foot = wall < 0.42;
    if (!foot && drift(p[0], p[2]) < 0.15 + 0.5 * rnd()) continue;
    // mostly small; what one could stumble over lies along the walls
    let size = 0.02 + 0.05 * rnd() ** 2.6;
    if (foot) size = 0.028 + 0.17 * rnd() ** 3;
    if (clear.some((c) => Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]) < 0.7)) continue;
    if (p[1] < deep - 1.2 && size < 0.06) continue;
    left--;
    const n = [0, 1, 2].map((k) => V.reduce((s, v, i) => s + dv.getInt8(v * 20 + 8 + k) * b[i], 0) / 127);
    const mid = p.map((x, k) => x + n[k] * size * (0.12 + 0.28 * rnd()));
    const f = shape(rnd, round ? 0.22 : 1);
    const tone = 1 + Math.floor(rnd() * 30);
    const byte = (k) => Math.round(V.reduce((s, v, i) => s + raw[v * 20 + k] * b[i], 0));
    const host = [12, 13, 14, 15, 16, 17, 18, 19].map(byte);
    const seam = raw[V[0] * 20 + 7];
    const lods = size > 0.15 ? [2, 1, 0] : size > 0.06 ? [1, 0, -1] : [0, 0, -1];
    const made = new Map();
    const one = { x: mid[0], y: mid[1], z: mid[2], r: size * 1.35, k: lods, lod: [], first: [] };
    for (const k of lods) {
      if (k < 0) {
        one.lod.push(new Uint32Array(0));
        one.first.push(-1);
        continue;
      }
      if (!made.has(k)) {
        const B = ball(k);
        const pts = B.v.map((d) => f(d).map((x) => x * size));
        const nor = pts.map(() => [0, 0, 0]);
        for (let i = 0; i < B.f.length; i += 3) {
          const [q, e, o] = [pts[B.f[i]], pts[B.f[i + 1]], pts[B.f[i + 2]]];
          const c1 = e.map((x, a) => x - q[a]);
          const c2 = o.map((x, a) => x - q[a]);
          const c = [c1[1] * c2[2] - c1[2] * c2[1], c1[2] * c2[0] - c1[0] * c2[2], c1[0] * c2[1] - c1[1] * c2[0]];
          for (let j = 0; j < 3; j++) for (let a = 0; a < 3; a++) nor[B.f[i + j]][a] += c[a];
        }
        const first = out.n;
        const buf = new Uint8Array(pts.length * 20);
        const d = new DataView(buf.buffer);
        pts.forEach((q, i) => {
          const o = i * 20;
          for (let a = 0; a < 3; a++) d.setUint16(o + a * 2, Math.max(0, Math.min(65535, Math.round((mid[a] + q[a] - min[a]) / sc[a]))), true);
          buf[o + 6] = tone;
          buf[o + 7] = seam;
          const l = Math.hypot(...nor[i]) || 1;
          for (let a = 0; a < 3; a++) d.setInt8(o + 8 + a, Math.round((nor[i][a] / l) * 127));
          // in the shade of itself, down where it touches
          const low = Math.max(0, Math.min(1, 0.5 + (q[1] / size) * 0.9));
          buf[o + 12] = host[0];
          buf[o + 13] = host[1];
          buf[o + 14] = host[2];
          buf[o + 15] = Math.round(host[3] * (0.3 + 0.7 * low));
          buf[o + 16] = host[4];
          buf[o + 19] = Math.round(host[7] * (0.75 + 0.25 * (1 - low)));
        });
        out.bytes.push(buf);
        out.n += pts.length;
        made.set(k, [Uint32Array.from(B.f, (i) => i + first), first]);
      }
      one.lod.push(made.get(k)[0]);
      one.first.push(made.get(k)[1]);
    }
    out.list.push(one);
  }
  const big = new Uint8Array(out.n * 20);
  let o = 0;
  for (const b of out.bytes) big.set(b, o), (o += b.length);
  return { raw: big, n: out.n, list: out.list, ground: all };
}
