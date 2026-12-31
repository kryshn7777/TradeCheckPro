/* THE LANTERN — freshMarks.js
 * DECALS.md: what the run leaves on the stone: a crater where a grenade went off, a chip where a bullet or a thrown block struck, the stone
 * broken where the Mason comes down or strikes, its claws where it slips. The marks of the level's own atlas (render/levelView.js) and its
 * material, in one small mesh: one draw call, MAX quads; the oldest goes first.
 *
 *   const fm = new FreshMarks(game)   once: `game.freshMarks`; it listens to the bus and draws nothing until something happens
 *   fm.stamp(kind, x, y, z, nx, ny, nz, size, turn)
 */
import * as THREE from 'three';

export const MAX = 32;
/** Cells of the 4 x 4 atlas (tools/abyssal-tether-3d/build_decals.py NAMES). */
export const MARK = Object.freeze({ shatter: 1, claws: 6, crater: 7, slab: 15 });
const PAD = 0.004;
const RAYS = [
  [0, -1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0],
];

export class FreshMarks {
  constructor(game) {
    this.game = game;
    this.next = 0;
    this.count = 0;
    this.mesh = null;
    this._n = 0;
    this._hit = {};
    this._f = { nx: 0, ny: 1, nz: 0 };
    const bus = game.bus;
    if (!bus || typeof bus.on !== 'function') return;
    bus.on('game:start', () => this.clear());
    bus.on('grenade:blast', (e) => {
      if (this.near('crater', e.x, e.y, e.z, 2.6, 2.3)) this.near('shatter', e.x, e.y, e.z, 2.6, 4.2);
    });
    bus.on('revolver:fire', (e) => {
      if (e.hit === 'wall') this.along('crater', e.hx, e.hy, e.hz, e.dx, e.dy, e.dz, 0.34);
    });
    bus.on('loose:hit', (e) => {
      if (e.on === 'stone' && e.speed > 7 && e.kg > 25) this.near('crater', e.x, e.y, e.z, 0.9, Math.min(1.5, 0.35 + e.speed * 0.05 + e.kg * 0.002));
    });
    bus.on('creature:land', (e) => this.near('slab', e.x, e.y, e.z, 4, 4.6));
    bus.on('creature:slam', (e) => this.near('shatter', e.x, e.y, e.z, 4, 3.8));
    bus.on('creature:strike', (e) => {
      if (!e.hit && !e.skit) this.near('shatter', e.x, e.y, e.z, 2.8, 3);
    });
    bus.on('mason:slip', (e) => this.stamp('claws', e.x, e.y, e.z, e.nx, e.ny, e.nz, 1.5, 0));
  }

  clear() {
    this.next = this.count = 0;
    if (this.mesh) this.mesh.visible = false;
  }

  /** On the nearest stone within `reach` of a point (the floor first). */
  near(kind, x, y, z, reach, size) {
    const lv = this.game.level;
    if (!lv || typeof lv.raycast !== 'function' || !(x === x && y === y && z === z)) return false;
    let best = null;
    let bt = reach;
    for (const d of RAYS) {
      // (from a little way back: the point may lie on the stone)
      const h = lv.raycast(x - d[0] * 0.25, y - d[1] * 0.25, z - d[2] * 0.25, d[0], d[1], d[2], reach + 0.25, this._hit);
      const t = h ? h.t - 0.25 : Infinity;
      if (h && h.t > 0.02 && t < bt - 0.05) {
        bt = t;
        best = d;
      }
    }
    if (!best) return false;
    return this.stamp(kind, x + best[0] * bt, y + best[1] * bt, z + best[2] * bt, -best[0], -best[1], -best[2], size, NaN);
  }

  /** Where a line met the stone. */
  along(kind, x, y, z, dx, dy, dz, size) {
    const lv = this.game.level;
    const h = lv && lv.raycast ? lv.raycast(x - dx * 0.3, y - dy * 0.3, z - dz * 0.3, dx, dy, dz, 0.6, this._hit) : null;
    const s = h && h.solid;
    if (!s) return false;
    const f = this._f;
    let b = Infinity;
    f.nx = f.ny = f.nz = 0;
    const take = (d, a, bb, c) => {
      d = Math.abs(d);
      if (d >= b) return;
      b = d;
      f.nx = a;
      f.ny = bb;
      f.nz = c;
    };
    take(h.x - s.minX, -1, 0, 0);
    take(h.x - s.maxX, 1, 0, 0);
    take(h.y - s.minY, 0, -1, 0);
    take(h.y - s.maxY, 0, 1, 0);
    take(h.z - s.minZ, 0, 0, -1);
    take(h.z - s.maxZ, 0, 0, 1);
    return this.stamp(kind, h.x, h.y, h.z, f.nx, f.ny, f.nz, size, NaN);
  }

  /** One mark on a face (its normal along an axis); turn: rad, NaN: any. The part that would hang over an edge of the face is not made: it shrinks. */
  stamp(kind, x, y, z, nx, ny, nz, size, turn) {
    const cell = MARK[kind];
    const M = this._mesh();
    if (cell === undefined || !M || !(nx || ny || nz)) return false;
    const i = this.next;
    this.next = (i + 1) % MAX;
    this.count = Math.min(MAX, this.count + 1);
    this._n++;
    const a = turn === turn ? turn : (this._n * 2.399963) % 6.2832;
    // in the plane: A to the right, B up (on a floor: any two)
    const flat = Math.abs(ny) > 0.5;
    const Ax = flat ? 1 : nz;
    const Az = flat ? 0 : -nx;
    const By = flat ? 0 : 1;
    const Bz = flat ? -Math.sign(ny) : 0;
    size *= this._fit(x, y, z, nx, ny, nz, Ax, Az, By, Bz, size);
    const c = (Math.cos(a) * size) / 2;
    const s = (Math.sin(a) * size) / 2;
    const u0 = (cell % 4) * 0.25 + PAD;
    const v0 = 1 - (((cell / 4) | 0) + 1) * 0.25 + PAD;
    const w = 0.25 - 2 * PAD;
    const P = M.geometry.attributes.position.array;
    const N = M.geometry.attributes.normal.array;
    const T = M.geometry.attributes.uv.array;
    const K = M.geometry.attributes.color.array;
    const lift = 0.014 + (this._n % 5) * 0.0012; // (two on the same place do not flicker)
    for (let k = 0; k < 6; k++) {
      const q = k < 3 ? k : k === 3 ? 0 : k - 2; // 0 1 2, 0 2 3
      const sx = q === 1 || q === 2 ? 1 : -1;
      const sy = q >= 2 ? 1 : -1;
      const p = sx * c - sy * s;
      const r = sx * s + sy * c;
      const o = (i * 6 + k) * 3;
      P[o] = x + Ax * p + nx * lift;
      P[o + 1] = y + By * r + ny * lift;
      P[o + 2] = z + Az * p + Bz * r + nz * lift;
      N[o] = nx;
      N[o + 1] = ny;
      N[o + 2] = nz;
      const t = (i * 6 + k) * 2;
      T[t] = u0 + (sx > 0 ? w : 0);
      T[t + 1] = v0 + (sy > 0 ? w : 0);
      const e = (i * 6 + k) * 4;
      K[e] = K[e + 1] = K[e + 2] = 1;
      K[e + 3] = 1;
    }
    for (const n of ['position', 'normal', 'uv', 'color']) M.geometry.attributes[n].needsUpdate = true;
    M.geometry.setDrawRange(0, this.count * 6);
    M.visible = true;
    return true;
  }

  /** How much of the size has stone under it (0.35 .. 1). */
  _fit(x, y, z, nx, ny, nz, Ax, Az, By, Bz, size) {
    const lv = this.game.level;
    if (!lv || !lv.raycast) return 1;
    let k = 1;
    for (const [p, r] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let q = 1;
      for (; q > 0.4; q -= 0.2) {
        const d = size * 0.42 * q;
        const X = x + Ax * p * d + nx * 0.2;
        const Y = y + By * r * d + ny * 0.2;
        const Z = z + Az * p * d + Bz * r * d + nz * 0.2;
        const h = lv.raycast(X, Y, Z, -nx, -ny, -nz, 0.35, this._hit);
        if (h && h.t > 0.1) break;
      }
      if (q < k) k = q;
    }
    return Math.max(0.35, k);
  }

  _mesh() {
    if (this.mesh) return this.mesh;
    const r = this.game.renderer;
    const mat = r && r.materials && typeof r.materials.get === 'function' ? r.materials.get('decal') : null;
    if (!mat || !r.scene) return null;
    const g = new THREE.BufferGeometry();
    for (const [n, k] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 4]]) g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(MAX * 6 * k), k).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.Mesh(g, mat);
    m.name = 'fresh-marks';
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = 3; // over the level's own marks
    m.visible = false;
    r.scene.add(m);
    this.mesh = m;
    return m;
  }
}
