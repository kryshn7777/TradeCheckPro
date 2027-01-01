/**
 * PITCH - mason-slide.js: how the Mason's near model becomes its far one. Every corner of the near one knows the place on the far one's skin that lies nearest to it, and slides there as
 * you draw apart. When all have arrived the two look the same, and only then is the other one drawn: there is never a moment when it changes, and never two of them at once.
 */
import * as THREE from 'three';

const pause = () => new Promise((r) => setTimeout(r));

/** the nearest place in a triangle: how far it is (squared); W gets the shares of its corners */
const W = new Float64Array(3);
function nearest(px, py, pz, T, t) {
  const ax = T[t], ay = T[t + 1], az = T[t + 2];
  const bx = T[t + 3] - ax, by = T[t + 4] - ay, bz = T[t + 5] - az;
  const cx = T[t + 6] - ax, cy = T[t + 7] - ay, cz = T[t + 8] - az;
  const x = px - ax, y = py - ay, z = pz - az;
  const bb = bx * bx + by * by + bz * bz;
  const bc = bx * cx + by * cy + bz * cz;
  const cc = cx * cx + cy * cy + cz * cz;
  const pb = x * bx + y * by + z * bz;
  const pc = x * cx + y * cy + z * cz;
  const det = bb * cc - bc * bc;
  let v = det > 1e-20 ? (pb * cc - pc * bc) / det : -1;
  let w = det > 1e-20 ? (pc * bb - pb * bc) / det : -1;
  if (v < 0 || w < 0 || v + w > 1) {
    // (beside it: the nearest place on one of the three edges)
    let best = Infinity;
    const edge = (ex, ey, ez, ll, ox, oy, oz, v0, w0, dv, dw) => {
      const s = ll > 0 ? Math.max(0, Math.min(1, ((x - ox) * ex + (y - oy) * ey + (z - oz) * ez) / ll)) : 0;
      const d = (x - ox - ex * s) ** 2 + (y - oy - ey * s) ** 2 + (z - oz - ez * s) ** 2;
      if (d < best) {
        best = d;
        v = v0 + dv * s;
        w = w0 + dw * s;
      }
    };
    edge(bx, by, bz, bb, 0, 0, 0, 0, 0, 1, 0);
    edge(cx, cy, cz, cc, 0, 0, 0, 0, 0, 0, 1);
    edge(cx - bx, cy - by, cz - bz, bb + cc - 2 * bc, bx, by, bz, 1, 0, -1, 1);
  }
  W[0] = 1 - v - w;
  W[1] = v;
  W[2] = w;
  return (x - bx * v - cx * w) ** 2 + (y - by * v - cy * w) ** 2 + (z - bz * v - cz * w) ** 2;
}

/** the two bones a corner hangs on most, one after the other (the same one twice, if the second hardly counts) */
function bones(g) {
  const [b, w] = [g.attributes.skinIndex, g.attributes.skinWeight];
  const o = new Uint16Array(b.count * 2);
  for (let i = 0; i < b.count; i++) {
    const all = [0, 1, 2, 3].map((k) => [w.getComponent(i, k), b.getComponent(i, k)]).sort((x, y) => y[0] - x[0]);
    o[i * 2] = all[0][1];
    o[i * 2 + 1] = all[1][0] < 0.15 ? all[0][1] : all[1][1];
  }
  return o;
}

/** thirteen of its legs were left out of the far model: they would be gone in an instant. It gets them from the near one */
function legs(near, far) {
  const has = new Set(bones(far));
  const b = bones(near);
  const I = near.index.array;
  const at = new Map();
  const add = [];
  const n = far.attributes.position.count;
  for (let i = 0; i < I.length; i += 3) {
    if ([0, 1, 2].some((k) => has.has(b[I[i + k] * 2]))) continue;
    for (let k = 0; k < 3; k++) {
      if (!at.has(I[i + k])) at.set(I[i + k], n + at.size);
      add.push(at.get(I[i + k]));
    }
  }
  if (!add.length) return;
  const raw = (a, i, k) => (a.isInterleavedBufferAttribute ? a.data.array[i * a.data.stride + a.offset + k] : a.array[i * a.itemSize + k]);
  for (const name in far.attributes) {
    const [f, e] = [far.attributes[name], near.attributes[name]];
    const size = f.itemSize === 3 && f.array.BYTES_PER_ELEMENT < 4 ? 4 : f.itemSize;
    const o = new f.array.constructor((n + at.size) * size);
    for (let i = 0; i < n; i++) for (let k = 0; k < f.itemSize; k++) o[i * size + k] = raw(f, i, k);
    for (const [i, j] of at) for (let k = 0; k < f.itemSize; k++) o[j * size + k] = raw(e, i, k);
    far.setAttribute(name, new THREE.BufferAttribute(o, size, f.normalized));
  }
  far.setIndex([...far.index.array, ...add]);
}

/** where every corner of one mesh goes on another */
async function aims(near, far) {
  const read = (a) => Float32Array.from({ length: a.count * 3 }, (_, i) => a.getComponent((i / 3) | 0, i % 3));
  const P = read(near.attributes.position);
  const M = read(near.attributes.normal);
  const Q = read(far.attributes.position);
  const O = read(far.attributes.normal);
  const I = far.index.array;
  const n = I.length / 3;
  const T = new Float64Array(n * 9);
  const lo = [1e9, 1e9, 1e9];
  const hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < I.length; i++)
    for (let a = 0; a < 3; a++) {
      const v = (T[i * 3 + a] = Q[I[i] * 3 + a]);
      lo[a] = Math.min(lo[a], v);
      hi[a] = Math.max(hi[a], v);
    }
  // the triangles by the cells of a net they reach into
  const long = Math.max(...hi.map((v, a) => v - lo[a]));
  const h = long / 96;
  const N = hi.map((v, a) => Math.floor((v - lo[a]) / h) + 1);
  const start = new Uint32Array(N[0] * N[1] * N[2] + 1);
  let list;
  for (const round of [0, 1]) {
    for (let t = 0; t < n; t++) {
      const c = [0, 1, 2].map((a) => [Math.min(T[t * 9 + a], T[t * 9 + 3 + a], T[t * 9 + 6 + a]), Math.max(T[t * 9 + a], T[t * 9 + 3 + a], T[t * 9 + 6 + a])].map((v) => Math.floor((v - lo[a]) / h)));
      for (let z = c[2][0]; z <= c[2][1]; z++)
        for (let y = c[1][0]; y <= c[1][1]; y++)
          for (let x = c[0][0]; x <= c[0][1]; x++) {
            const k = (z * N[1] + y) * N[0] + x;
            if (round) list[--start[k]] = t;
            else start[k]++;
          }
    }
    if (!round) {
      for (let k = 1; k < start.length; k++) start[k] += start[k - 1];
      list = new Uint32Array(start[start.length - 1]);
    }
  }
  await pause();
  const seen = new Int32Array(n).fill(-1);
  // what moves with one bone goes to what moves with the same: two limbs may lie side by side as it was modelled, and part when it crawls
  const [B, C] = [bones(near), bones(far)];
  const joined = (i, c) => C[c * 2] === B[i * 2] || C[c * 2] === B[i * 2 + 1] || C[c * 2 + 1] === B[i * 2];
  // corners in one place are one (they must not part), with what they have for a normal between them
  const one = new Map();
  const count = P.length / 3;
  const of = new Uint32Array(count);
  const m = [];
  for (let i = 0; i < count; i++) {
    const key = `${P[i * 3]},${P[i * 3 + 1]},${P[i * 3 + 2]}`;
    let k = one.get(key);
    if (k === undefined) {
      one.set(key, (k = m.length));
      m.push([i, 0, 0, 0]);
    }
    of[i] = k;
    for (let a = 0; a < 3; a++) m[k][1 + a] += M[i * 3 + a];
  }
  const go = new Float32Array(m.length * 6);
  const other = (long * 0.05) ** 2;
  const wrong = (long * 0.006) ** 2; // (how much farther the right side of a thin thing may be than the wrong one)
  let t0 = performance.now();
  for (let k = 0; k < m.length; k++) {
    const [i, nx, ny, nz] = m[k];
    const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    const c = p.map((v, a) => Math.max(0, Math.min(N[a] - 1, Math.floor((v - lo[a]) / h))));
    let best = Infinity;
    for (let r = 0; r < 24 && best > ((r - 1) * h) ** 2; r++)
      for (let z = Math.max(0, c[2] - r); z <= Math.min(N[2] - 1, c[2] + r); z++)
        for (let y = Math.max(0, c[1] - r); y <= Math.min(N[1] - 1, c[1] + r); y++) {
          const rim = Math.abs(z - c[2]) === r || Math.abs(y - c[1]) === r;
          for (let x = c[0] - r; x <= c[0] + r; x += rim ? 1 : Math.max(1, 2 * r)) {
            if (x < 0 || x >= N[0]) continue;
            const e = (z * N[1] + y) * N[0] + x;
            for (let j = start[e]; j < start[e + 1]; j++) {
              const t = list[j];
              if (seen[t] === k) continue;
              seen[t] = k;
              let d = nearest(p[0], p[1], p[2], T, t * 9);
              if (d >= best) continue;
              const [a, b, g] = [I[t * 3] * 3, I[t * 3 + 1] * 3, I[t * 3 + 2] * 3];
              const [u, v, w] = W;
              const ox = O[a] * u + O[b] * v + O[g] * w;
              const oy = O[a + 1] * u + O[b + 1] * v + O[g + 1] * w;
              const oz = O[a + 2] * u + O[b + 2] * v + O[g + 2] * w;
              if (ox * nx + oy * ny + oz * nz < 0) d += wrong;
              if (!joined(i, I[t * 3]) && !joined(i, I[t * 3 + 1]) && !joined(i, I[t * 3 + 2])) d += other;
              if (d >= best) continue;
              best = d;
              for (let s = 0; s < 3; s++) go[k * 6 + s] = T[t * 9 + s] * u + T[t * 9 + 3 + s] * v + T[t * 9 + 6 + s] * w - p[s];
              const l = Math.hypot(ox, oy, oz) || 1;
              go[k * 6 + 3] = ox / l;
              go[k * 6 + 4] = oy / l;
              go[k * 6 + 5] = oz / l;
            }
          }
        }
    if ((k & 255) === 255 && performance.now() - t0 > 12) {
      await pause();
      t0 = performance.now();
    }
  }
  let most = 1e-9;
  for (let k = 0; k < m.length; k++) for (let s = 0; s < 3; s++) most = Math.max(most, Math.abs(go[k * 6 + s]));
  const D = new Int16Array(count * 4);
  const E = new Int8Array(count * 4);
  for (let i = 0; i < count; i++)
    for (let s = 0; s < 3; s++) {
      D[i * 4 + s] = Math.round((go[of[i] * 6 + s] / most) * 32767);
      E[i * 4 + s] = Math.round(((go[of[i] * 6 + 3 + s] - M[i * 3 + s]) / 2) * 127);
    }
  near.setAttribute('aSlide', new THREE.BufferAttribute(D, 4, true));
  near.setAttribute('aSlideN', new THREE.BufferAttribute(E, 4, true));
  return most;
}

/** teaches a Mason (v, a MasonRigView) to do so */
export async function slide(v) {
  const [near, far] = v.meshes;
  if (near === far) return;
  const uSlide = (v.slid = { value: 0 }); // (the headset's check looks at it)
  for (const o of near) {
    const other = far.find((e) => e.material === o.material);
    if (!other) continue;
    legs(o.geometry, other.geometry);
    const most = await aims(o.geometry, other.geometry);
    const m = o.material;
    const was = m.onBeforeCompile;
    const key = m.customProgramCacheKey;
    m.onBeforeCompile = (s, r) => {
      was.call(m, s, r);
      s.uniforms.uSlide = uSlide;
      s.uniforms.uSlideS = { value: most };
      s.vertexShader = s.vertexShader
        .replace('void main() {', 'attribute vec3 aSlide, aSlideN; uniform float uSlide, uSlideS;\nvoid main() {')
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = normalize(objectNormal + aSlideN * (2. * uSlide));')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += aSlide * (uSlide * uSlideS);')
        .replace('vRest = position *', 'vRest = transformed *');
    };
    m.customProgramCacheKey = () => `${key.call(m)}-slide`;
  }
  // (it is all the way there a little before the far one may take over, and still when that one hands back)
  const end = v.opts.lodDistance - v.opts.lodHysteresis - 0.1;
  const update = v.update.bind(v);
  v.update = (m, dt, camera) => {
    update(m, dt, camera);
    uSlide.value = v._lod ? 0 : THREE.MathUtils.smoothstep(v._camD, end * 0.6, end);
  };
}
