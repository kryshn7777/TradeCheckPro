/**
 * PITCH - stones.js: loose stones on the ground. A picture of gravel is flat; these are not. Each is the shape of a real stone (shapes.js), turned, stretched a little and laid down
 * where the ground is level enough and dry: more of them where a wall is near (that is where they fell from), small ones in drifts between. What lies in a river is round.
 *   scatter   where they lie: done once, by tools/pitch/light.mjs, and written down as twenty-eight bytes a stone
 *   grow      the stones themselves, out of that list: done when a room is loaded (vr/load.js). So thousands of them cost next to nothing to fetch and no draw call of their own
 * They write the same twenty bytes a corner as bake.py: position, kind, normal, light, what it is made of. The low bits of the kind say which stone it is: its colour comes from that.
 */
import { BROKEN, HEAD, DATA } from './shapes.js';

const TAU = Math.PI * 2;
export const EACH = 28; // bytes: place (3 x 16 bit), turn (4 x 8), size (3 x 8), which shape, which colour, which steps of detail; cell (16), seam, nothing; light and stuff of the ground (8)
const WIDEST = 0.32; // metres: the largest half length there can be
const STEPS = [[0, 1, 2], [1, 2, -1], [2, 3, -1]]; // which step of a shape a large, a middling and a small stone show near, over there and far (-1: it has gone into the ground)

/** a small, steady random */
function dice(s) {
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) ^ Math.imul(s ^ (s >>> 13), 3266489917)), (s = (s + 0x6d2b79f5) | 0), (s >>> 0) / 4294967296);
}

/**
 * room: { min, max, raw (20 bytes a corner), index, ranges, round (river stones), deep (y of its water or -1e9), dist(x, y, z) to rock, seed, much, clear: places to keep free }
 * returns { list: [{ x, y, z, r, turn, size, shape, tone, steps, seam, host }], ground: square metres of it }
 */
export function scatter({ min, max, raw, index, ranges, round, deep = -1e9, dist, seed, much = 1, clear = [] }) {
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
  const out = { list: [], ground: all };
  if (!sum.length) return out;
  const drift = (x, z) => Math.sin(x * 1.31 + seed) * Math.sin(z * 1.13 + seed * 2.1) + 0.6 * Math.sin(x * 3.1 + z * 2.3);
  const want = Math.round(Math.min(2600, all * 12) * much);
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
    // (a broken stone is a little wider than a river's of the same weight)
    const shape = round && rnd() < 0.85 ? BROKEN + Math.floor(rnd() * (HEAD.length - BROKEN)) : Math.floor(rnd() * BROKEN);
    const wide = [0.85 + 0.35 * rnd(), 0.8 + 0.4 * rnd(), 0.85 + 0.35 * rnd()].map((k) => Math.min(WIDEST, k * size));
    // it lies on its flat side, more or less, and as the ground lies
    const half = (rnd() * TAU) / 2;
    const q = [0, Math.sin(half), 0, Math.cos(half)];
    const lean = [n[2] + (rnd() - 0.5) * 0.5, 0, -n[0] + (rnd() - 0.5) * 0.5, 1 + n[1]];
    const l = Math.hypot(...lean);
    const [x, y, z, c] = lean.map((v) => v / l);
    const turn = [c * q[0] + x * q[3] + y * q[2] - z * q[1], c * q[1] - x * q[2] + y * q[3] + z * q[0], c * q[2] + x * q[1] - y * q[0] + z * q[3], c * q[3] - x * q[0] - y * q[1] - z * q[2]];
    const mid = p.map((v, k) => v + n[k] * wide[1] * (0.05 + 0.3 * rnd()));
    const byte = (k) => Math.round(V.reduce((s, v, i) => s + raw[v * 20 + k] * b[i], 0));
    out.list.push({ x: mid[0], y: mid[1], z: mid[2], r: Math.max(...wide) * 1.4, turn, size: wide, shape, tone: 1 + Math.floor(rnd() * 30), steps: size > 0.13 ? 0 : size > 0.065 ? 1 : 2, seam: raw[V[0] * 20 + 7], host: [12, 13, 14, 15, 16, 17, 18, 19].map(byte) });
  }
  return out;
}

/** as they are written down; cell(stone): which of the room's cells it belongs to */
export function note({ min, max }, list, cell) {
  const o = new Uint8Array(list.length * EACH);
  const d = new DataView(o.buffer);
  list.forEach((s, i) => {
    const a = i * EACH;
    [s.x, s.y, s.z].forEach((v, k) => d.setUint16(a + k * 2, Math.round(((v - min[k]) / (max[k] - min[k])) * 65535), true));
    s.turn.forEach((v, k) => d.setInt8(a + 6 + k, Math.round(v * 127)));
    s.size.forEach((v, k) => (o[a + 10 + k] = Math.max(1, Math.round((v / WIDEST) * 255))));
    [o[a + 13], o[a + 14], o[a + 15], o[a + 18]] = [s.shape, s.tone, s.steps, s.seam];
    d.setUint16(a + 16, cell(s), true);
    o.set(s.host, a + 20);
  });
  return o;
}

let shapes;
/** every step of every shape: { n, p: places, d: directions, to: corners of the next step, f: triangles } */
function open() {
  const s = atob(DATA);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  let o = 0;
  return HEAD.map((h) => [0, 1, 2, 3].map((k) => {
    const [n, t] = [h[k * 2], h[k * 2 + 1]];
    const one = { n, p: new Int8Array(b.buffer, o, n * 3), d: new Int8Array(b.buffer, o + n * 3, n * 3), to: b.subarray(o + n * 6, o + n * 7), f: b.subarray(o + n * 7, o + n * 7 + t * 3) };
    o += n * 7 + t * 3;
    return one;
  }));
}

/**
 * the stones of a list, in one with the rock. base: how many corners the rock has; ix: its triangles; chunks: its cells (light.mjs) with [start, count] at 0, 7 and 9.
 * returns { n: corners, v: twenty bytes each, to: what each becomes (corner * 4 + level), ix, chunks }, the last two with the stones in them
 */
export function grow({ min, max }, list, base, ix, chunks) {
  shapes ||= open();
  const count = list.length / EACH;
  const d = new DataView(list.buffer, list.byteOffset, list.byteLength);
  const sc = [0, 1, 2].map((a) => (max[a] - min[a]) / 65535);
  // how much there will be
  let n = 0;
  const more = chunks.map(() => [0, 0, 0]);
  for (let i = 0; i < count; i++) {
    const S = shapes[list[i * EACH + 13]];
    STEPS[list[i * EACH + 15]].forEach((s, k) => {
      if (s < 0) return void (n += 1);
      n += S[s].n;
      more[d.getUint16(i * EACH + 16, true)][k] += S[s].f.length;
    });
  }
  const START = [0, 7, 9];
  let all = 0;
  const at = chunks.map(() => [0, 0, 0]);
  const out = chunks.map((c) => c.slice());
  for (const k of [0, 1, 2])
    chunks.forEach((c, j) => {
      if (c[6] && k) return void ([out[j][START[k]], out[j][START[k] + 1]] = [out[j][0], out[j][1]]); // (crystals: the same at every distance)
      at[j][k] = all;
      out[j][START[k]] = all;
      all += out[j][START[k] + 1] = c[START[k] + 1] + more[j][k];
    });
  const I = new Uint32Array(all);
  for (const k of [0, 1, 2])
    chunks.forEach((c, j) => {
      if (c[6] && k) return;
      I.set(ix.subarray(c[START[k]], c[START[k]] + c[START[k] + 1]), at[j][k]);
      at[j][k] += c[START[k] + 1];
    });
  const v = new Uint8Array(n * 20);
  const V = new DataView(v.buffer);
  const to = new Uint32Array(n);
  let o = 0;
  for (let i = 0; i < count; i++) {
    const a = i * EACH;
    const S = shapes[list[a + 13]];
    const mid = [0, 1, 2].map((k) => d.getUint16(a + k * 2, true));
    const size = [0, 1, 2].map((k) => (list[a + 10 + k] / 255) * WIDEST);
    const l = Math.hypot(d.getInt8(a + 6), d.getInt8(a + 7), d.getInt8(a + 8), d.getInt8(a + 9)) || 1;
    const [x, y, z, w] = [0, 1, 2, 3].map((k) => d.getInt8(a + 6 + k) / l);
    const R = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
    const tall = Math.max(...size);
    const cell = at[d.getUint16(a + 16, true)];
    const corner = (px, py, pz, nx, ny, nz, low) => {
      const e = o * 20;
      const q = [R[0] * px + R[1] * py + R[2] * pz, R[3] * px + R[4] * py + R[5] * pz, R[6] * px + R[7] * py + R[8] * pz];
      for (let k = 0; k < 3; k++) V.setUint16(e + k * 2, Math.max(0, Math.min(65535, Math.round(mid[k] + q[k] / sc[k]))), true);
      v[e + 6] = list[a + 14];
      v[e + 7] = list[a + 18];
      const m = [R[0] * nx + R[1] * ny + R[2] * nz, R[3] * nx + R[4] * ny + R[5] * nz, R[6] * nx + R[7] * ny + R[8] * nz];
      const g = 127 / (Math.hypot(...m) || 1);
      for (let k = 0; k < 3; k++) V.setInt8(e + 8 + k, Math.round(m[k] * g));
      // in the shade of itself, down where it touches
      const f = low ?? Math.max(0, Math.min(1, 0.45 + (q[1] / tall) * 1.1));
      for (let k = 0; k < 8; k++) v[e + 12 + k] = list[a + 20 + k];
      v[e + 15] = Math.round(list[a + 23] * (0.28 + 0.72 * f));
      v[e + 17] = v[e + 18] = 0; // (neither ground nor scree: a stone)
      v[e + 19] = Math.round(list[a + 27] * (0.75 + 0.25 * (1 - f)));
      o++;
    };
    STEPS[list[a + 15]].forEach((s, k, all_) => {
      const first = o;
      if (s < 0) {
        // it goes into the ground: one corner under it, that all of it runs into
        const e = o;
        corner(0, 0, 0, 0, 1, 0, 0);
        V.setUint16(e * 20 + 2, Math.max(0, mid[1] - (tall * 1.1) / sc[1]), true);
        return void (to[e] = (base + e) * 4 + 3);
      }
      const { n: m, p, d: q, to: next, f } = S[s];
      for (let c = 0; c < m; c++) {
        to[o] = k === 2 ? (base + o) * 4 + 3 : all_[k + 1] < 0 ? (base + first + m) * 4 + k : (base + first + m + next[c]) * 4 + k;
        corner((p[c * 3] / 127) * size[0], (p[c * 3 + 1] / 127) * size[1], (p[c * 3 + 2] / 127) * size[2], q[c * 3] / size[0], q[c * 3 + 1] / size[1], q[c * 3 + 2] / size[2]);
      }
      for (let c = 0; c < f.length; c++) I[cell[k]++] = base + first + f[c];
    });
  }
  return { n, v, to, ix: I, chunks: out };
}
