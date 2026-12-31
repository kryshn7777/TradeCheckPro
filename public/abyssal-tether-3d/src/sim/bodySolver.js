/* THE LANTERN (ABYSSAL TETHER 3D) — sim/bodySolver.js
 * The Mason's body as one animal (docs/abyssal-tether-3d/plans/MASON_BODY.md, "the spine"). Pure, deterministic, allocation-free.
 *
 * Before: the body replayed the head's way crumb by crumb. The head swings to and fro over you, so twenty metres of body lay folded into four
 * metres of wall; links shrank to nothing and stretched to three times their length, joints folded flat, the head stood inside its own back.
 *
 *   BodyPath   the way the body lies on. Not the head's: that of a point behind it (the shoulders), dragged on a leash. It only ever goes
 *              forward and never turns in a loop tighter than BODY.radius, so the body that slides along it neither folds nor jumps, and it lies
 *              still while the head looks about. Between the shoulders and the head hangs the neck: a curve that is as long as it is, whatever
 *              the head does (it rises, it bends back over its own back).
 *   round      a sharp bend is shared with the joints beside it
 *   walk       every link at its length, along the line the blocks lie on
 *   hang       the same between two blocks that stay (the lunge)
 *   settle     the view's last word on the posed blocks: round + walk
 *   settleFrames   ... and no block is rolled away from its neighbour
 */

export const BODY = Object.freeze({
  leash: 4.2, // m from the head to the shoulders
  radius: 2.1, // m: the tightest loop the body lies in
  step: 0.3, // m between two crumbs of the way
  bow: 1.2, // m the neck stands off the stone when the head has come back to the shoulders
  loop: 2.6, // ... and when it looks back over its own back
  over: 2.3, // m the head rises to clear its own back
  overNear: 1.3, // ... all of it when it is this near (m, along the stone), none past overFar
  overFar: 3.4,
  give: 1.05, // how far the view lets a link stretch in the lunge
  squeeze: 0.98,
  round: 0.5, // how much of a sharp bend is shared with the joints beside it, each pass
  passes: 4, // ... in the view
  roll: 0.24, // rad between neighbours (view)
});

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (v) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Turns the unit vector (d) so that it is at most `lim` rad from the unit vector (q), about their common perpendicular ((u) when they oppose).
 * Writes _o.
 */
const _o = new Float64Array(3);
function within(qx, qy, qz, dx, dy, dz, lim, ux, uy, uz) {
  const cs = clamp(qx * dx + qy * dy + qz * dz, -1, 1);
  _o[0] = dx;
  _o[1] = dy;
  _o[2] = dz;
  if (cs >= Math.cos(lim)) return;
  // the part of d across q
  let ax = dx - qx * cs;
  let ay = dy - qy * cs;
  let az = dz - qz * cs;
  let l = Math.sqrt(ax * ax + ay * ay + az * az);
  if (l < 1e-3) {
    const k = ux * qx + uy * qy + uz * qz;
    ax = ux - qx * k;
    ay = uy - qy * k;
    az = uz - qz * k;
    l = Math.sqrt(ax * ax + ay * ay + az * az);
    if (l < 1e-3) {
      ax = Math.abs(qy) < 0.9 ? qz : 0;
      ay = Math.abs(qy) < 0.9 ? 0 : -qz;
      az = Math.abs(qy) < 0.9 ? -qx : qy;
      l = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
    }
  }
  const c = Math.cos(lim);
  const s = Math.sin(lim) / l;
  _o[0] = qx * c + ax * s;
  _o[1] = qy * c + ay * s;
  _o[2] = qz * c + az * s;
}

const NS = 16; // pieces the neck's curve is measured in

export class BodyPath {
  constructor() {
    this.q = new Float64Array(3); // the shoulders
    this.h = new Float64Array([0, -1, 0]); // the way they go
    this.n = new Float64Array([0, 1, 0]); // the stone under them
    this._p = new Float64Array(3); // the head last frame
    this._c = new Float64Array((NS + 1) * 3);
    this._s = new Float64Array(NS + 1); // metres along the curve from the shoulders
    this.neck = BODY.leash; // m of body in front of the shoulders
  }

  set(x, y, z, hx, hy, hz, nx, ny, nz, px, py, pz) {
    const { q, h, n, _p } = this;
    q[0] = x;
    q[1] = y;
    q[2] = z;
    const l = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    h[0] = hx / l;
    h[1] = hy / l;
    h[2] = hz / l;
    n[0] = nx;
    n[1] = ny;
    n[2] = nz;
    _p[0] = px;
    _p[1] = py;
    _p[2] = pz;
  }

  shift(dx, dy, dz) {
    for (const a of [this.q, this._p]) {
      a[0] += dx;
      a[1] += dy;
      a[2] += dz;
    }
  }

  /**
   * The head is at (x, y, z) over stone with the normal (nx, ny, nz): the shoulders come after it. `push(x, y, z, nx, ny, nz)`: a crumb of the way.
   */
  follow(x, y, z, nx, ny, nz, push) {
    const { q, h, n, _p } = this;
    const mx = x - _p[0];
    const my = y - _p[1];
    const mz = z - _p[2];
    const moved = Math.sqrt(mx * mx + my * my + mz * mz);
    _p[0] = x;
    _p[1] = y;
    _p[2] = z;
    let left = moved * 1.8 + 0.01; // (round a bend its way is longer than the head's)
    for (let guard = 0; guard < 400; guard++) {
      let tx = x - q[0];
      let ty = y - q[1];
      let tz = z - q[2];
      const d = Math.sqrt(tx * tx + ty * ty + tz * tz);
      const far = d - BODY.leash;
      if (far <= 1e-4) return;
      if (left <= 0 && far < 4) return;
      const st = Math.min(far, BODY.step, far < 4 ? left : BODY.step);
      left -= st;
      tx /= d;
      ty /= d;
      tz /= d;
      const c = h[0] * tx + h[1] * ty + h[2] * tz;
      if (c < 0.35) {
        // the head has gone back past it: it turns round on the stone, not up through the air
        const w = smooth((0.35 - c) / 0.6) * (tx * n[0] + ty * n[1] + tz * n[2]);
        tx -= n[0] * w;
        ty -= n[1] * w;
        tz -= n[2] * w;
        const l = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
        tx /= l;
        ty /= l;
        tz /= l;
        if (h[0] * tx + h[1] * ty + h[2] * tz < -0.97) {
          // straight back: to one side
          tx += (n[1] * h[2] - n[2] * h[1]) * 0.5;
          ty += (n[2] * h[0] - n[0] * h[2]) * 0.5;
          tz += (n[0] * h[1] - n[1] * h[0]) * 0.5;
          const m = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
          tx /= m;
          ty /= m;
          tz /= m;
        }
      }
      const R = BODY.radius * (1 - 0.75 * smooth((far - 3) / 4)); // (thrown clear across the hall it does not go the long way round)
      within(h[0], h[1], h[2], tx, ty, tz, st / R, n[0], n[1], n[2]);
      // `within` gives the wanted direction when it is near enough, else the heading turned toward it
      h[0] = _o[0];
      h[1] = _o[1];
      h[2] = _o[2];
      q[0] += h[0] * st;
      q[1] += h[1] * st;
      q[2] += h[2] * st;
      const k = Math.min(1, (st / BODY.leash) * 2.2);
      n[0] += (nx - n[0]) * k;
      n[1] += (ny - n[1]) * k;
      n[2] += (nz - n[2]) * k;
      const nl = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
      n[0] /= nl;
      n[1] /= nl;
      n[2] /= nl;
      push(q[0], q[1], q[2], n[0], n[1], n[2]);
    }
  }

  /**
   * The neck: from the shoulders, the way they lie, to the head at (x, y, z) that faces (fx, fy, fz). Returns its length.
   */
  reach(x, y, z, fx, fy, fz) {
    const { q, h, n, _c, _s } = this;
    let dx = x - q[0];
    let dy = y - q[1];
    let dz = z - q[2];
    const D = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const m = 0.35 * BODY.leash + 0.6 * D;
    // it comes into the head from behind: mostly the way it lies, a little the way the head looks
    const l = D || 1;
    const c0 = D > 1e-6 ? (dx * h[0] + dy * h[1] + dz * h[2]) / D : 0;
    dx = dx / l + fx * 0.35;
    dy = dy / l + fy * 0.35;
    dz = dz / l + fz * 0.35;
    const el = Math.max(0.4, Math.sqrt(dx * dx + dy * dy + dz * dz));
    dx /= el;
    dy /= el;
    dz /= el;
    // near the shoulders it stands off the stone; gone back past them it goes over in a loop as wide as a neck can bend
    const bow = Math.max(BODY.bow * smooth(1 - D / BODY.leash), BODY.loop * smooth((0.5 - c0) / 1.3)) + 0.12;
    _s[0] = 0;
    for (let i = 0; i <= NS; i++) {
      const t = i / NS;
      const t2 = t * t;
      const t3 = t2 * t;
      const a = 2 * t3 - 3 * t2 + 1;
      const b = (t3 - 2 * t2 + t) * m;
      const c = 3 * t2 - 2 * t3;
      const e = (t3 - t2) * m * 0.8;
      const u = 4 * t * (1 - t) * bow;
      const o = i * 3;
      _c[o] = q[0] * a + h[0] * b + x * c + dx * e + n[0] * u;
      _c[o + 1] = q[1] * a + h[1] * b + y * c + dy * e + n[1] * u;
      _c[o + 2] = q[2] * a + h[2] * b + z * c + dz * e + n[2] * u;
      if (i) _s[i] = _s[i - 1] + Math.sqrt((_c[o] - _c[o - 3]) ** 2 + (_c[o + 1] - _c[o - 2]) ** 2 + (_c[o + 2] - _c[o - 1]) ** 2);
    }
    this.neck = _s[NS];
    return this.neck;
  }

  /** The point of the neck `back` metres behind the head, into sp at o. */
  at(back, sp, o) {
    const { _c, _s } = this;
    const s = clamp(this.neck - back, 0, this.neck);
    let i = 1;
    while (i < NS && _s[i] < s) i++;
    const f = clamp((s - _s[i - 1]) / Math.max(1e-6, _s[i] - _s[i - 1]), 0, 1);
    const a = (i - 1) * 3;
    sp[o] = _c[a] + (_c[a + 3] - _c[a]) * f;
    sp[o + 1] = _c[a + 1] + (_c[a + 4] - _c[a + 1]) * f;
    sp[o + 2] = _c[a + 2] + (_c[a + 5] - _c[a + 2]) * f;
  }
}

/** How much of a rise a block needs that is this far (m, along the stone) from another part of the same body. */
export function clearing(d) {
  return 1 - smooth((d - BODY.overNear) / (BODY.overFar - BODY.overNear));
}

const _v = new Float64Array(64 * 3);

/**
 * Links at their length: from the first block on, each block is put on the line through all of them (as they are) where it is one link from the
 * block before it. What is too long or too short slides along the body to the tail's end; nothing folds, nothing leaves the line.
 * @param {Float32Array} P      `st` floats per block
 * @param {Float32Array} rest   link lengths ([i]: block i-1 to i)
 * @param {number} lo, hi       how far a link may follow the length it was given
 */
export function walk(P, st, n, rest, lo = 1, hi = 1) {
  for (let i = 0; i < n; i++) {
    const a = i * st;
    _v[i * 3] = P[a];
    _v[i * 3 + 1] = P[a + 1];
    _v[i * 3 + 2] = P[a + 2];
  }
  let j = 0; // the piece of the line we are on (j .. j + 1) ...
  let f = 0; // ... and how far along it
  let x = _v[0];
  let y = _v[1];
  let z = _v[2];
  for (let i = 1; i < n; i++) {
    const o = i * 3;
    let L = rest[i];
    if (hi > lo) {
      const l = Math.sqrt((_v[o] - _v[o - 3]) ** 2 + (_v[o + 1] - _v[o - 2]) ** 2 + (_v[o + 2] - _v[o - 1]) ** 2);
      L = clamp(l, L * lo, L * hi);
    }
    // on to the first piece whose end is a link away
    while (j < n - 2) {
      const e = (j + 1) * 3;
      if ((_v[e] - x) ** 2 + (_v[e + 1] - y) ** 2 + (_v[e + 2] - z) ** 2 >= L * L) break;
      j++;
      f = 0;
    }
    const a = j * 3;
    let dx = _v[a + 3] - _v[a];
    let dy = _v[a + 4] - _v[a + 1];
    let dz = _v[a + 5] - _v[a + 2];
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dl > 1e-6) {
      dx /= dl;
      dy /= dl;
      dz /= dl;
    }
    // |a + d s - x| = L, the far one (the last piece goes on for ever)
    const wx = _v[a] - x;
    const wy = _v[a + 1] - y;
    const wz = _v[a + 2] - z;
    const b = wx * dx + wy * dy + wz * dz;
    const c = wx * wx + wy * wy + wz * wz - L * L;
    const q = b * b - c;
    const s = Math.max(f, q > 0 ? Math.sqrt(q) - b : -b);
    f = s;
    x = _v[a] + dx * s;
    y = _v[a + 1] + dy * s;
    z = _v[a + 2] + dz * s;
    const t = i * st;
    P[t] = x;
    P[t + 1] = y;
    P[t + 2] = z;
  }
}

/** Blocks 1..A-1 hang between the head and the block A, links at their own length (the two ends stay). */
export function hang(sp, A, rest, iters = 8) {
  for (let it = 0; it < iters; it++) {
    for (let i = A - 1; i >= 1; i--) pull(sp, i, i + 1, rest[i + 1]);
    for (let i = 1; i < A; i++) pull(sp, i, i - 1, rest[i]);
  }
  // what is still missing (the head is further than the neck is long) is shared by all its links
  const o = A * 3;
  const m = o - 3;
  const l = Math.sqrt((sp[o] - sp[m]) ** 2 + (sp[o + 1] - sp[m + 1]) ** 2 + (sp[o + 2] - sp[m + 2]) ** 2);
  const e = l - rest[A];
  if (Math.abs(e) < 0.01 || l < 1e-4) return;
  const ux = (sp[o] - sp[m]) / l;
  const uy = (sp[o + 1] - sp[m + 1]) / l;
  const uz = (sp[o + 2] - sp[m + 2]) / l;
  for (let i = 1; i < A; i++) {
    const k = (e * i) / A;
    sp[i * 3] += ux * k;
    sp[i * 3 + 1] += uy * k;
    sp[i * 3 + 2] += uz * k;
  }
}

function pull(sp, i, to, len) {
  const a = i * 3;
  const b = to * 3;
  const dx = sp[a] - sp[b];
  const dy = sp[a + 1] - sp[b + 1];
  const dz = sp[a + 2] - sp[b + 2];
  const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (l < 1e-6) return;
  const k = len / l;
  sp[a] = sp[b] + dx * k;
  sp[a + 1] = sp[b + 1] + dy * k;
  sp[a + 2] = sp[b + 2] + dz * k;
}

/** A sharp bend is shared with the joints beside it: a body curves, it has no corners. (st floats per block) */
export function round(F, st, n) {
  for (let i = 1; i < n - 1; i++) {
    const a = i * st;
    const p = a - st;
    const q = a + st;
    const mx = (F[p] + F[q]) * 0.5 - F[a];
    const my = (F[p + 1] + F[q + 1]) * 0.5 - F[a + 1];
    const mz = (F[p + 2] + F[q + 2]) * 0.5 - F[a + 2];
    const c = Math.sqrt((F[p] - F[q]) ** 2 + (F[p + 1] - F[q + 1]) ** 2 + (F[p + 2] - F[q + 2]) ** 2) + 1e-3;
    // how bent: the height of the joint over its chord (0.1 at ~23 deg, 0.18 at ~40)
    const h = Math.sqrt(mx * mx + my * my + mz * mz) / c;
    const k = BODY.round * clamp((h - 0.06) / 0.1, 0, 1);
    F[a] += mx * k;
    F[a + 1] += my * k;
    F[a + 2] += mz * k;
  }
}

/**
 * The view's last word on where the blocks are (the wave, the whip, the cobra and the lunge each move them for their own reasons): sharp bends are
 * shared out, links keep their length, with a little give. The head stays. F: 12 floats per block (pos, fwd toward the head, up, right).
 * @param {Float32Array} rest   link lengths ([i]: block i-1 to i)
 */
export function settle(F, n, rest) {
  for (let k = 0; k < BODY.passes; k++) round(F, 12, n);
  walk(F, 12, n, rest, BODY.squeeze, BODY.give);
}

const _up0 = new Float64Array(3);

/**
 * The frames of the settled blocks: forward along the spine, the up as near to the asked one as its neighbour allows. From the block `mid` (it
 * lies on the stone, its back is where it should be) to the head and to the tail, so a head that rolls over does not wring the body.
 * `neck`: rad the head's own forward may stand off the neck.
 */
export function settleFrames(F, n, neck = 0.9, mid = 7) {
  for (let i = 0; i < n; i++) {
    const o = i * 12;
    const a = i > 0 ? o - 12 : o;
    const b = i < n - 1 ? o + 12 : o;
    let fx = F[a] - F[b];
    let fy = F[a + 1] - F[b + 1];
    let fz = F[a + 2] - F[b + 2];
    const l = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
    fx /= l;
    fy /= l;
    fz /= l;
    if (i === 0) {
      within(fx, fy, fz, F[3], F[4], F[5], neck, F[18], F[19], F[20]);
      fx = _o[0];
      fy = _o[1];
      fz = _o[2];
    }
    F[o + 3] = fx;
    F[o + 4] = fy;
    F[o + 5] = fz;
  }
  if (mid > n - 1) mid = n - 1;
  upOf(F, mid, -1);
  for (let i = mid - 1; i >= 0; i--) upOf(F, i, i + 1);
  for (let i = mid + 1; i < n; i++) upOf(F, i, i - 1);
}

/** The up of block i, squared to its forward and at most BODY.roll from block j's (carried over). */
function upOf(F, i, j) {
  const o = i * 12;
  const fx = F[o + 3];
  const fy = F[o + 4];
  const fz = F[o + 5];
  let ux = F[o + 6];
  let uy = F[o + 7];
  let uz = F[o + 8];
  let k = ux * fx + uy * fy + uz * fz;
  ux -= fx * k;
  uy -= fy * k;
  uz -= fz * k;
  let l = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (j >= 0) {
    // the neighbour's up, turned the way the spine turns between the two (the shortest rotation of its forward onto this one's)
    const p = j * 12;
    const gx = F[p + 3];
    const gy = F[p + 4];
    const gz = F[p + 5];
    const cx = gy * fz - gz * fy;
    const cy = gz * fx - gx * fz;
    const cz = gx * fy - gy * fx;
    const c = gx * fx + gy * fy + gz * fz;
    const px = F[p + 6];
    const py = F[p + 7];
    const pz = F[p + 8];
    if (c > -0.98) {
      const q = (cx * px + cy * py + cz * pz) / (1 + c);
      _up0[0] = px * c + (cy * pz - cz * py) + cx * q;
      _up0[1] = py * c + (cz * px - cx * pz) + cy * q;
      _up0[2] = pz * c + (cx * py - cy * px) + cz * q;
    } else {
      _up0[0] = px;
      _up0[1] = py;
      _up0[2] = pz;
    }
    const m = Math.sqrt(_up0[0] ** 2 + _up0[1] ** 2 + _up0[2] ** 2) || 1;
    _up0[0] /= m;
    _up0[1] /= m;
    _up0[2] /= m;
    if (l < 0.05) {
      ux = _up0[0];
      uy = _up0[1];
      uz = _up0[2];
      l = 1;
    }
    within(_up0[0], _up0[1], _up0[2], ux / l, uy / l, uz / l, BODY.roll, F[p + 9], F[p + 10], F[p + 11]);
    ux = _o[0];
    uy = _o[1];
    uz = _o[2];
    k = ux * fx + uy * fy + uz * fz;
    ux -= fx * k;
    uy -= fy * k;
    uz -= fz * k;
    l = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
  } else if (l < 1e-4) {
    ux = Math.abs(fy) < 0.9 ? 0 : 1;
    uy = Math.abs(fy) < 0.9 ? 1 : 0;
    uz = 0;
    k = ux * fx + uy * fy;
    ux -= fx * k;
    uy -= fy * k;
    uz -= fz * k;
    l = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
  }
  ux /= l;
  uy /= l;
  uz /= l;
  F[o + 6] = ux;
  F[o + 7] = uy;
  F[o + 8] = uz;
  F[o + 9] = fy * uz - fz * uy;
  F[o + 10] = fz * ux - fx * uz;
  F[o + 11] = fx * uy - fy * ux;
}
