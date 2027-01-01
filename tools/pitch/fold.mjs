/**
 * PITCH - fold.mjs: a surface with fewer triangles, and the way there (for light.mjs). Corners are folded into a neighbour, the cheapest first (Garland and Heckbert's quadrics;
 * Hoppe's for what a corner knows besides its place), and it is written down which one each went into. So the coarser surface is the finer one with its corners moved:
 * the headset moves them as you step back, and when the coarser one takes over there is nothing to be seen, because nothing changes.
 * No triangle may turn over, no piece may fall apart, an open rim and a knife's edge only get shorter along themselves, and a boulder stays a boulder: every piece keeps a few triangles.
 */
const CH = [[3, 0.12], [6, 0.05], [7, 0.04], [8, 0.04], [9, 0.04], [10, 0.02]]; // what a difference in these of a corner's eleven numbers is worth, in metres (3: how bright it is)
const K = CH.length;
const Q = 11 + K * 4; // six, three, one and the weight; and for each channel its slope and where it starts

/** which piece every corner belongs to, by the triangles */
export function pieces(T, n) {
  const up = Int32Array.from({ length: n }, (_, i) => i);
  const root = (x) => {
    while (up[x] !== x) x = up[x] = up[up[x]];
    return x;
  };
  for (let i = 0; i < T.length; i += 3) (up[root(T[i])] = root(T[i + 1])), (up[root(T[i + 1])] = root(T[i + 2]));
  for (let v = 0; v < n; v++) up[v] = root(v);
  return up;
}

/**
 * P: xyz (near the middle of things, or the sums lose their last figures), A: eleven numbers a corner, T: triangles, fixed: corners that stay, most(v): how far the surface may
 * move there, want: how many triangles are enough, least(piece's corner): how many a piece keeps.
 * returns { T, id: which of the old triangles each of the new ones is, to: where every corner went (itself, if it stayed), err: the largest step taken, of what was allowed }
 */
export function fold({ P, A, T, fixed, most, want, least = () => 0 }) {
  const n = P.length / 3;
  T = Uint32Array.from(T);
  let id = Uint32Array.from({ length: T.length / 3 }, (_, i) => i);
  const to = Int32Array.from({ length: n }, (_, i) => i);
  const q = new Float64Array(n * Q);
  const lim = new Float64Array(n);
  const used = new Uint8Array(n);
  for (const v of T) used[v] = 1;
  for (let v = 0; v < n; v++) if (used[v]) lim[v] = 1 / most(v) ** 2;
  const val = (v, k) => (k ? A[v * 11 + CH[k][0]] : (A[v * 11 + 3] + A[v * 11 + 4] + A[v * 11 + 5]) / 3) * CH[k][1];
  const part = pieces(T, n);
  const count = new Map();
  for (let i = 0; i < T.length; i += 3) count.set(part[T[i]], (count.get(part[T[i]]) || 0) + 1);
  const keep = new Map();
  for (const [p] of count) keep.set(p, least(p));
  // ---- what every corner would not like to give up
  const plane = (v, a, b, c, d, w) => {
    const o = v * Q;
    q[o] += w * a * a; q[o + 1] += w * b * b; q[o + 2] += w * c * c; q[o + 3] += w * a * b; q[o + 4] += w * a * c; q[o + 5] += w * b * c;
    q[o + 6] += w * a * d; q[o + 7] += w * b * d; q[o + 8] += w * c * d; q[o + 9] += w * d * d;
  };
  const e1 = [0, 0, 0];
  const e2 = [0, 0, 0];
  for (let i = 0; i < T.length; i += 3) {
    const [a, b, c] = [T[i], T[i + 1], T[i + 2]];
    for (let k = 0; k < 3; k++) (e1[k] = P[b * 3 + k] - P[a * 3 + k]), (e2[k] = P[c * 3 + k] - P[a * 3 + k]);
    let nx = e1[1] * e2[2] - e1[2] * e2[1];
    let ny = e1[2] * e2[0] - e1[0] * e2[2];
    let nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) continue;
    (nx /= l), (ny /= l), (nz /= l);
    const w = l / 6;
    const d = -(nx * P[a * 3] + ny * P[a * 3 + 1] + nz * P[a * 3 + 2]);
    for (const v of [a, b, c]) plane(v, nx, ny, nz, d, w), (q[v * Q + 10] += w);
    // how each channel runs across this triangle: value = g . p + s
    const d11 = e1[0] ** 2 + e1[1] ** 2 + e1[2] ** 2;
    const d12 = e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2];
    const d22 = e2[0] ** 2 + e2[1] ** 2 + e2[2] ** 2;
    const det = d11 * d22 - d12 * d12;
    if (det < 1e-14) continue;
    for (let k = 0; k < K; k++) {
      const v0 = val(a, k);
      const u1 = val(b, k) - v0;
      const u2 = val(c, k) - v0;
      let x = (d22 * u1 - d12 * u2) / det;
      let y = (d11 * u2 - d12 * u1) / det;
      let gx = e1[0] * x + e2[0] * y;
      let gy = e1[1] * x + e2[1] * y;
      let gz = e1[2] * x + e2[2] * y;
      const g = Math.hypot(gx, gy, gz);
      if (g > 1) (gx /= g), (gy /= g), (gz /= g); // (a step in brightness is not worth more than a step in the rock)
      const s = v0 - gx * P[a * 3] - gy * P[a * 3 + 1] - gz * P[a * 3 + 2];
      for (const v of [a, b, c]) {
        plane(v, gx, gy, gz, s, w);
        const o = v * Q + 11 + k * 4;
        q[o] += w * gx; q[o + 1] += w * gy; q[o + 2] += w * gz; q[o + 3] += w * s;
      }
    }
  }
  /** what it costs to have the corner v lie where w lies */
  const cost = (v, w) => {
    const o = v * Q;
    const x = P[w * 3];
    const y = P[w * 3 + 1];
    const z = P[w * 3 + 2];
    let e = q[o] * x * x + q[o + 1] * y * y + q[o + 2] * z * z + 2 * (q[o + 3] * x * y + q[o + 4] * x * z + q[o + 5] * y * z + q[o + 6] * x + q[o + 7] * y + q[o + 8] * z) + q[o + 9];
    for (let k = 0; k < K; k++) {
      const a = val(w, k);
      const g = o + 11 + k * 4;
      e += a * a * q[o + 10] - 2 * a * (q[g] * x + q[g + 1] * y + q[g + 2] * z + q[g + 3]);
    }
    return (Math.max(0, e) / (q[o + 10] + 1e-12)) * lim[v];
  };
  let worst = 0;
  const first = new Uint32Array(n + 1);
  const mark = new Int32Array(n).fill(-1);
  const seen = new Int32Array(n).fill(-1);
  const best = new Float32Array(n);
  const ring = [];
  let turn = 0;
  let rimmed = false;
  for (let pass = 0; pass < 90 && T.length / 3 > want; pass++) {
    // the triangles round every corner
    first.fill(0);
    for (const v of T) first[v + 1]++;
    for (let v = 0; v < n; v++) first[v + 1] += first[v];
    const at = first.slice(0, n);
    const fan = new Uint32Array(T.length);
    for (let i = 0; i < T.length; i++) fan[at[T[i]]++] = (i / 3) | 0;
    /** its neighbours into `ring`; how many triangles each shares with it: mark[] holds the turn, seen[] how many */
    const round = (v) => {
      turn++;
      ring.length = 0;
      for (let f = first[v]; f < first[v + 1]; f++) {
        const t = fan[f] * 3;
        for (let k = 0; k < 3; k++) {
          const w = T[t + k];
          if (w === v) continue;
          if (mark[w] !== turn) (mark[w] = turn), (seen[w] = 0), ring.push(w);
          seen[w]++;
        }
      }
    };
    const rim = new Uint8Array(n);
    for (let v = 0; v < n; v++) {
      if (first[v] === first[v + 1]) continue;
      round(v);
      for (const w of ring) if (seen[w] === 1) rim[v] = 1;
    }
    if (!rimmed) {
      // an open rim wants to stay where it is: planes through it, across the surface
      rimmed = true;
      for (let t = 0; t < T.length; t += 3)
        for (let k = 0; k < 3; k++) {
          const a = T[t + k];
          const b = T[t + ((k + 1) % 3)];
          if (!rim[a] || !rim[b]) continue;
          round(a);
          if (seen[b] !== 1) continue;
          const c = T[t + ((k + 2) % 3)];
          const e = [0, 1, 2].map((j) => P[b * 3 + j] - P[a * 3 + j]);
          const l = Math.hypot(...e) || 1;
          const u = [0, 1, 2].map((j) => P[c * 3 + j] - P[a * 3 + j]);
          const along = (u[0] * e[0] + u[1] * e[1] + u[2] * e[2]) / (l * l);
          const m = [0, 1, 2].map((j) => u[j] - e[j] * along);
          const s = Math.hypot(...m) || 1;
          const d = -(m[0] * P[a * 3] + m[1] * P[a * 3 + 1] + m[2] * P[a * 3 + 2]) / s;
          for (const v of [a, b]) plane(v, m[0] / s, m[1] / s, m[2] / s, d, l * l * 0.5);
        }
      // and so does a knife's edge, where a surface turns back on itself: no plane beside it would mind if the blade got narrower
      const open = new Map();
      for (let t = 0; t < T.length; t += 3)
        for (let k = 0; k < 3; k++) {
          const a = T[t + k];
          const b = T[t + ((k + 1) % 3)];
          const key = Math.min(a, b) * n + Math.max(a, b);
          const o = open.get(key);
          if (o === undefined) {
            open.set(key, t);
            continue;
          }
          const [u, w] = [t, o].map((i) => {
            const c = cross(P, T[i], T[i + 1], T[i + 2], [0, 0, 0]);
            const l = Math.hypot(...c) || 1;
            return c.map((x) => x / l);
          });
          if (u[0] * w[0] + u[1] * w[1] + u[2] * w[2] > -0.35) continue;
          const c = T[t] + T[t + 1] + T[t + 2] - a - b;
          const e = [0, 1, 2].map((j) => P[b * 3 + j] - P[a * 3 + j]);
          const ll = e[0] ** 2 + e[1] ** 2 + e[2] ** 2 || 1;
          const to_ = [0, 1, 2].map((j) => P[c * 3 + j] - P[a * 3 + j]);
          const along = (to_[0] * e[0] + to_[1] * e[1] + to_[2] * e[2]) / ll;
          const m = to_.map((x, j) => x - e[j] * along);
          const s = Math.hypot(...m) || 1;
          const d = -(m[0] * P[a * 3] + m[1] * P[a * 3 + 1] + m[2] * P[a * 3 + 2]) / s;
          for (const v of [a, b]) plane(v, m[0] / s, m[1] / s, m[2] / s, d, ll * 0.5);
        }
    }
    // the best each corner could do
    const list = [];
    for (let v = 0; v < n; v++) {
      if (first[v] === first[v + 1] || fixed[v]) continue;
      round(v);
      let c = Infinity;
      for (const w of ring) if (!rim[v] || seen[w] === 1) c = Math.min(c, cost(v, w));
      if (c < 1) (best[v] = c), list.push(v);
    }
    if (!list.length) break;
    const order = Uint32Array.from(list).sort((a, b) => best[a] - best[b]);
    const need = Math.ceil((T.length / 3 - want) / 2);
    const stop = best[order[Math.min(order.length - 1, Math.floor(need * 1.6))]]; // (not much dearer ones while there are cheap ones: they lie next to one another, and come next time)
    const still = new Uint8Array(n);
    let did = 0;
    for (const v of order) {
      if (did >= need || best[v] > stop) break;
      if (still[v]) continue;
      round(v);
      if (ring.some((w) => still[w] === 2)) continue;
      const many = first[v + 1] - first[v];
      const p = part[v];
      if (count.get(p) - 2 < keep.get(p)) continue;
      // the cheapest neighbour that does no harm
      const can = [];
      for (const w of ring) if (!rim[v] || seen[w] === 1) can.push(w);
      can.sort((a, b) => cost(v, a) - cost(v, b));
      const mine = ring.slice();
      const share = mine.map((w) => seen[w]);
      for (let c = 0; c < can.length && c < 4; c++) {
        const w = can[c];
        const e = cost(v, w);
        if (e >= 1 || e > stop * 4) break;
        // they have only those neighbours in common whose triangles go
        round(w);
        let both = 0;
        for (const x of mine) if (mark[x] === turn) both++;
        if (both !== share[mine.indexOf(w)]) continue;
        if (rim[v] !== rim[w] && rim[v]) continue;
        let bad = false;
        for (let f = first[v]; f < first[v] + many && !bad; f++) {
          const t = fan[f] * 3;
          const [a, b, d] = [T[t], T[t + 1], T[t + 2]];
          if (a === w || b === w || d === w) continue;
          const [x, y, z] = [a === v ? w : a, b === v ? w : b, d === v ? w : d];
          bad = !good(P, A, a, b, d, x, y, z);
        }
        if (bad) continue;
        to[v] = w;
        for (let k = 0; k < Q; k++) q[w * Q + k] += q[v * Q + k];
        lim[w] = Math.max(lim[w], lim[v]);
        count.set(p, count.get(p) - share[mine.indexOf(w)]);
        still[v] = 2;
        for (const x of mine) still[x] = 2;
        worst = Math.max(worst, e);
        did++;
        break;
      }
    }
    if (!did) break;
    // what is left
    let m = 0;
    for (let i = 0; i < T.length; i += 3) {
      const a = to[T[i]];
      const b = to[T[i + 1]];
      const c = to[T[i + 2]];
      if (a === b || b === c || c === a) continue;
      T[m * 3] = a;
      T[m * 3 + 1] = b;
      T[m * 3 + 2] = c;
      id[m++] = id[i / 3];
    }
    T = T.slice(0, m * 3);
    id = id.slice(0, m);
  }
  for (let v = 0; v < n; v++) {
    let w = v;
    while (to[w] !== w) w = to[w];
    to[v] = w;
  }
  return { T, id, to, err: Math.sqrt(worst) };
}

/** may the triangle a b c become x y z? It must look the same way as before, and as its corners do, and not turn into a thread */
function good(P, A, a, b, c, x, y, z) {
  let n1 = 0, n2 = 0, d = 0, e = 0;
  const o = cross(P, a, b, c, O);
  const m = cross(P, x, y, z, M);
  for (let k = 0; k < 3; k++) {
    n1 += o[k] * o[k];
    n2 += m[k] * m[k];
    d += o[k] * m[k];
    e += m[k] * (A[x * 11 + k] + A[y * 11 + k] + A[z * 11 + k]);
  }
  if (n2 < 1e-14) return false;
  const l = Math.sqrt(n2);
  if (n1 > 1e-14 && d < 0.35 * Math.sqrt(n1) * l) return false;
  if (e < 0.2 * l) return false;
  const thin = l / sides(P, x, y, z);
  return thin > 0.09 || thin > (Math.sqrt(n1) / sides(P, a, b, c)) * 0.95;
}
const O = [0, 0, 0];
const M = [0, 0, 0];
function cross(P, a, b, c, o) {
  const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
  const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
  o[0] = uy * vz - uz * vy;
  o[1] = uz * vx - ux * vz;
  o[2] = ux * vy - uy * vx;
  return o;
}
function sides(P, a, b, c) {
  let m = 0;
  for (const [u, v] of [[a, b], [b, c], [c, a]]) m = Math.max(m, (P[u * 3] - P[v * 3]) ** 2 + (P[u * 3 + 1] - P[v * 3 + 1]) ** 2 + (P[u * 3 + 2] - P[v * 3 + 2]) ** 2);
  return m;
}
