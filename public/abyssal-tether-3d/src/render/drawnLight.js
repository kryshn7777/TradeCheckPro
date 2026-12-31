/* THE LANTERN — render/drawnLight.js   (docs/abyssal-tether-3d/plans/INK_STYLE.md "Pools of light")
 * The light the stylized look draws itself, on top of the baked and the real one: a warm circle round the lantern you carry, and a pool round every
 * candle, lamp and shaft of daylight beside the ways (data/waylights.js). No lights of the engine: a few numbers in INK_LIT, read where the picture is
 * cut into its steps (inkShade.js atPools), so a pool's edge is drawn like every other step of light. Level 1 only, and not through the goggles.
 */
import { INK_LIT, INK_POOLS, INK_VR } from './inkShade.js';

/** [r, g, b, strength, how much of it flickers] by the kind of a pool; the lantern. */
export const POOL_LIGHT = Object.freeze([
  Object.freeze([1.0, 0.62, 0.26, 1.0, 0.06]), // candles, embers
  Object.freeze([1.0, 0.72, 0.38, 0.9, 0.02]), // a lamp
  Object.freeze([0.62, 0.78, 1.0, 0.7, 0]), // daylight from far above
]);
export const LANTERN_CIRCLE = Object.freeze({
  color: Object.freeze([1.0, 0.7, 0.36]),
  strength: 0.46,
  radius: 8.5, // m
  shut: 0.35, // share of the radius left when it is empty or covered
  dark: 0.55, // and how much of the coloured dark goes with it (INK.deep)
  gain: 1.2, // the real light in it, against the realistic look's
});
const FAR = 90; // m: no pool is drawn from farther away
const SIDE = 0.5; // share of a light that is not beside a way

/** How soon a pool gets one of the places: its distance, longer for one that is not beside a way and for one behind you (dir: where the eye looks, or null). */
export function poolRank(p, eye, dir) {
  const x = p[0] - eye.x;
  const y = p[1] - eye.y;
  const z = p[2] - eye.z;
  const d = Math.hypot(x, y, z);
  const near = Math.min(1, Math.max(0, (d - p[3]) / 4)); // (one you stand in is seen in every direction)
  const away = dir && near > 0 ? Math.min(1, Math.max(0, 0.45 - (x * dir.x + y * dir.y + z * dir.z) / d)) * near : 0;
  return d * (p[5] ? 1 : 1.5) * (1 + 1.6 * away);
}

export class DrawnLight {
  /** @param {number[][]} pools [x, y, z, radius, kind, beside a way] */
  constructor(pools = []) {
    this.pools = pools;
    this.stats = { near: 0 };
    this._d = new Float32Array(INK_POOLS + 1);
    this._i = new Int16Array(INK_POOLS + 1);
    this._k = 1;
  }

  /** The pools round the eye and the lantern's circle. lantern { x, y, z } or null, level 0..1 what it still gives, k: all of it (0: none), dir: poolRank. */
  update(dt, time, eye, lantern, level, k, dir = null) {
    const N = INK_POOLS;
    const D = this._d;
    const I = this._i;
    // the lantern goes out in half a second, not at once
    this._k += (Math.max(0, Math.min(1.5, level)) - this._k) * Math.min(1, (dt || 0) * 6);
    const lv = this._k;
    const C = LANTERN_CIRCLE;
    const r = C.radius * (C.shut + (1 - C.shut) * Math.min(1.2, lv));
    INK_LIT.fill(0);
    INK_VR[17] = k * C.dark * (1 - Math.min(1, lv));
    this.stats.near = 0;
    if (!(k > 0)) return;
    if (lantern) {
      const s = k * C.strength * Math.min(1.25, lv) * (1 + 0.03 * Math.sin(time * 9.1) * Math.sin(time * 3.7));
      INK_LIT.set([lantern.x, lantern.y, lantern.z, 1 / (r * r), C.color[0] * s, C.color[1] * s, C.color[2] * s, 0]);
    }
    // the N + 1 nearest, by insertion: the last one only says where the others have to be gone, so none ever pops up
    let n = 0;
    D.fill(FAR);
    for (let i = 0; i < this.pools.length; i++) {
      const p = this.pools[i];
      const d = poolRank(p, eye, dir);
      if (d >= D[N]) continue;
      let j = N;
      for (; j > 0 && D[j - 1] > d; j--) {
        D[j] = D[j - 1];
        I[j] = I[j - 1];
      }
      D[j] = d;
      I[j] = i;
      if (n <= N) n++;
    }
    const end = D[N];
    for (let j = 0; j < Math.min(n, N); j++) {
      const p = this.pools[I[j]];
      const L = POOL_LIGHT[p[4]] || POOL_LIGHT[0];
      const f = Math.min(1, (end - D[j]) / Math.max(0.2 * end, 1e-3));
      const s = k * L[3] * (p[5] ? 1 : SIDE) * f * (1 + L[4] * Math.sin(time * 8.3 + I[j] * 2.1) * Math.sin(time * 3.1 + I[j]));
      const o = (j + 1) * 8;
      INK_LIT[o] = p[0];
      INK_LIT[o + 1] = p[1];
      INK_LIT[o + 2] = p[2];
      INK_LIT[o + 3] = 1 / (p[3] * p[3]);
      INK_LIT[o + 4] = L[0] * s;
      INK_LIT[o + 5] = L[1] * s;
      INK_LIT[o + 6] = L[2] * s;
      this.stats.near++;
    }
  }
}
