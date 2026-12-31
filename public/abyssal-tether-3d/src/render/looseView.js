/* THE LANTERN — render/looseView.js
 * LOOSE_OBJECTS.md: draws what lies loose (sim/loose3d.js): the furniture's own atlas and material (render/setPieces.js), one draw call, and one
 * in the lantern's moving shadow map for the nearest.
 *
 *   MODELS  assets/models/loose.bin (build_props.py --loose): each kind in two levels of detail (~400 / 130 triangles).
 *   POOL    vertex slots in world space, like the furniture's. What sleeps is written once; what moves is written again each frame it moved.
 *
 *   new LooseView(game, sim)   .load(setView)   .update(dt, game)   .dispose()   .stats
 */
import * as THREE from 'three';
import { parseSetPieces } from './setPieces.js';

const FILE = new URL('../../assets/models/loose.bin', import.meta.url).href;
export const LOOSE_TIERS = Object.freeze({
  low: { slots: [2, 10], near: [4, 20], cast: 0, castR: 0 },
  quest: { slots: [6, 16], near: [6, 30], cast: 4, castR: 7 },
  high: { slots: [30, 60], near: [24, 60], cast: 14, castR: 15 },
});

const _cam = new THREE.Vector3();
const _fwd = new THREE.Vector3();

export class LooseView {
  constructor(game, sim) {
    this.game = game;
    this.sim = sim;
    this.level = sim.level;
    this.ready = this.loading = this.failed = false;
    this.error = null;
    this.mesh = this.caster = null;
    this.stats = { drawn: 0, tris: 0, writes: 0, casters: 0, verts: 0 };
    this._last = new THREE.Vector3(1e9, 1e9, 1e9);
    this._t = 0;
    this._near = [];
    this._sig = this._sigC = '';
  }

  /** `sv`: the furniture's view, ready (its material and atlas are shared). */
  async load(sv) {
    if (this.loading || this.ready || this.failed) return;
    this.loading = true;
    try {
      const r = await fetch(FILE);
      if (!r.ok) throw new Error('loose.bin ' + r.status);
      const buf = await r.arrayBuffer();
      if (!this._dead && sv.ready) this.build(parseSetPieces(buf), sv.material);
    } catch (err) {
      this.error = err;
      this.failed = true;
    }
    this.loading = false;
  }

  build(data, material) {
    this.data = data;
    const g = this.game.renderer;
    const T = (this.T = LOOSE_TIERS[g.qualityTier] || LOOSE_TIERS.quest);
    this.items = this.sim.list.map((b) => ({ b, L: data.kinds[b.kind], slot: [-1, -1], rev: [-1, -1], want: -1, cast: false, d: 0, tone: ((Math.imul(b.id + 11, 2654435761) >>> 24) & 255) | 0 }));
    const cap = [0, 0];
    const icap = [0, 0];
    for (const k of Object.keys(data.kinds)) data.kinds[k].forEach((l, j) => ((cap[j] = Math.max(cap[j], l[1])), (icap[j] = Math.max(icap[j], l[3]))));
    this.slots = [[], []];
    let n = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < T.slots[j]; i++, n += cap[j]) this.slots[j].push({ base: n, item: -1 });
    const D = THREE.DynamicDrawUsage;
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(D);
    this.nor = new THREE.BufferAttribute(new Int8Array(n * 4), 4, true).setUsage(D);
    this.uv = new THREE.BufferAttribute(new Uint16Array(n * 2), 2, true).setUsage(D);
    this.set = new THREE.BufferAttribute(new Uint8Array(n * 4), 4, true).setUsage(D);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', this.pos);
    geo.setAttribute('normal', this.nor);
    geo.setAttribute('uv', this.uv);
    geo.setAttribute('aSet', this.set);
    this.index = new THREE.BufferAttribute(new Uint16Array(T.slots[0] * icap[0] + T.slots[1] * icap[1]), 1).setUsage(D);
    if (n > 65535) this.index = new THREE.BufferAttribute(new Uint32Array(this.index.array.length), 1).setUsage(D);
    geo.setIndex(this.index).setDrawRange(0, 0);
    this.mesh = this._mesh(geo, material, 'loose');
    const ls = g.lanternShadow;
    if (T.cast && ls && typeof ls.addCaster === 'function') {
      const g2 = new THREE.BufferGeometry();
      g2.setAttribute('position', this.pos);
      this.indexC = new THREE.BufferAttribute(new Uint32Array(T.cast * Math.max(...icap)), 1).setUsage(D);
      g2.setIndex(this.indexC).setDrawRange(0, 0);
      this.caster = this._mesh(g2, material, 'loose-shadow');
      ls.addCaster(this.caster, 'dynamic');
      this.caster.layers.disable(0);
    }
    this.stats.verts = n;
    this.ready = true;
  }

  _mesh(geo, material, name) {
    const m = new THREE.Mesh(geo, material);
    m.name = name;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.visible = false;
    this.game.renderer.scene.add(m);
    return m;
  }

  _write(it, j) {
    const s = this.slots[j][it.slot[j]];
    const [v0, vn] = it.L[j];
    const { i16, i8, u8, u16 } = this.data;
    const P = this.pos.array;
    const N = this.nor.array;
    const b = it.b;
    const R = b.R;
    const K = 1 / 4096;
    const fresh = s.fresh;
    for (let i = 0; i < vn; i++) {
      const a = (v0 + i) * 10;
      const c = a * 2;
      const o = s.base + i;
      const x = i16[a] * K;
      const y = i16[a + 1] * K;
      const z = i16[a + 2] * K;
      P[o * 3] = b.x + R[0] * x + R[1] * y + R[2] * z;
      P[o * 3 + 1] = b.y + R[3] * x + R[4] * y + R[5] * z;
      P[o * 3 + 2] = b.z + R[6] * x + R[7] * y + R[8] * z;
      const p = i8[c + 8];
      const q = i8[c + 9];
      const r = i8[c + 10];
      N[o * 4] = R[0] * p + R[1] * q + R[2] * r;
      N[o * 4 + 1] = R[3] * p + R[4] * q + R[5] * r;
      N[o * 4 + 2] = R[6] * p + R[7] * q + R[8] * r;
      if (fresh) {
        this.uv.array[o * 2] = u16[a + 6];
        this.uv.array[o * 2 + 1] = u16[a + 7];
        this.set.array[o * 4] = u8[c + 16];
        this.set.array[o * 4 + 1] = u8[c + 17];
        this.set.array[o * 4 + 2] = 0;
        this.set.array[o * 4 + 3] = it.tone;
      }
    }
    for (const a of fresh ? [this.pos, this.nor, this.uv, this.set] : [this.pos, this.nor]) {
      a.addUpdateRange(s.base * a.itemSize, vn * a.itemSize);
      a.needsUpdate = true;
    }
    s.fresh = false;
    it.rev[j] = b.rev;
    this.stats.writes++;
  }

  _rank() {
    const T = this.T;
    const near = this._near;
    near.length = 0;
    for (const it of this.items) {
      const b = it.b;
      it.want = -1;
      it.cast = false;
      if (b.gone) continue;
      it.d = Math.max(0, Math.hypot(b.x - _cam.x, b.y - _cam.y, b.z - _cam.z) - b.rad);
      if (it.d < T.near[1]) near.push(it);
    }
    near.sort((a, b) => a.d - b.d);
    const left = T.slots.slice();
    let cast = T.cast;
    for (const it of near) {
      let j = it.d < T.near[0] ? 0 : 1;
      if (left[j] <= 0) j = 1;
      if (left[j] <= 0) continue;
      left[j]--;
      it.want = j;
      if (cast > 0 && it.d < T.castR) {
        it.cast = true;
        cast--;
      }
    }
  }

  _slot(j) {
    let best = -1;
    let worst = -1;
    const S = this.slots[j];
    for (let i = 0; i < S.length; i++) {
      if (S[i].item < 0) return i;
      const it = this.items[S[i].item];
      if (it.want !== j && it.d + (it.b.gone ? 1e6 : 0) > worst) {
        worst = it.d;
        best = i;
      }
    }
    return best;
  }

  update(dt, game) {
    if (!this.ready) return;
    const cam = game.renderer && game.renderer.camera;
    if (!cam) return;
    cam.getWorldPosition(_cam);
    cam.getWorldDirection(_fwd);
    this._t -= dt || 0;
    if (this._t <= 0 || _cam.distanceToSquared(this._last) > 1) {
      this._t = 0.4;
      this._last.copy(_cam);
      this._rank();
    }
    for (const a of [this.pos, this.nor, this.uv, this.set]) a.clearUpdateRanges();
    const xr = !!(game.renderer.renderer && game.renderer.renderer.xr && game.renderer.renderer.xr.isPresenting);
    const half = xr ? 1.25 : Math.atan(Math.tan(((cam.fov || 70) * Math.PI) / 360) * Math.hypot(1, cam.aspect || 1.7)) + 0.12;
    let sig = '';
    let sigC = '';
    let fresh = 8; // newcomers a frame
    const pick = (this._pick = this._pick || []);
    pick.length = 0;
    for (const it of this._near) {
      const j = it.want;
      const b = it.b;
      if (j < 0 || b.gone) continue;
      if (it.slot[j] < 0) {
        if (fresh <= 0) continue;
        const k = this._slot(j);
        if (k < 0) continue;
        fresh--;
        const s = this.slots[j][k];
        if (s.item >= 0) this.items[s.item].slot[j] = -1;
        s.item = b.id;
        s.fresh = true;
        it.slot[j] = k;
        it.rev[j] = -1;
      }
      if (it.rev[j] !== b.rev) this._write(it, j);
      if (it.cast) sigC += b.id * 2 + j + ',' + it.slot[j] + ';';
      const dx = b.x - _cam.x;
      const dy = b.y - _cam.y;
      const dz = b.z - _cam.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > b.rad + 0.6) {
        const a = Math.acos(Math.min(1, Math.max(-1, (dx * _fwd.x + dy * _fwd.y + dz * _fwd.z) / d)));
        if (a > half + Math.asin(Math.min(1, b.rad / d))) continue;
      }
      pick.push(it);
      sig += b.id * 2 + j + ',' + it.slot[j] + ';';
    }
    if (sig !== this._sig) {
      this._sig = sig;
      const n = this._list(pick, this.index);
      this._show(this.mesh, this.index, n);
      this.stats.drawn = pick.length;
      this.stats.tris = n / 3;
    }
    if (this.caster && sigC !== this._sigC) {
      this._sigC = sigC;
      const c = this._near.filter((it) => it.cast && it.want >= 0 && it.slot[it.want] >= 0);
      this._show(this.caster, this.indexC, this._list(c, this.indexC));
      this.stats.casters = c.length;
    }
  }

  _list(items, attr) {
    const out = attr.array;
    const ix = this.data.index;
    let n = 0;
    for (const it of items) {
      const L = it.L[it.want];
      const base = this.slots[it.want][it.slot[it.want]].base;
      if (n + L[3] > out.length) break;
      for (let i = L[2], e = L[2] + L[3]; i < e; i++) out[n++] = ix[i] + base;
    }
    return n;
  }

  _show(mesh, attr, n) {
    mesh.visible = n > 0;
    mesh.geometry.setDrawRange(0, n);
    if (!n) return;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, n);
    attr.needsUpdate = true;
  }

  dispose() {
    this._dead = true;
    for (const m of [this.mesh, this.caster]) {
      if (!m) continue;
      if (m.parent) m.parent.remove(m);
      m.geometry.dispose();
    }
    this.ready = false;
  }
}
