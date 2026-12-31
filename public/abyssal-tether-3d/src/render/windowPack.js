/* THE LANTERN (ABYSSAL TETHER 3D) — render/windowPack.js
 * Many different static models, ONE draw call, and only the near ones cost anything.
 *
 * GPU instancing draws one model many times; a level holds the opposite as well: many models a few times each (eleven poses of the dead, a
 * dozen kinds of supply). One InstancedMesh per model was one draw call per model per eye, and one merged mesh sent every triangle of the
 * level to the GPU every frame. Here every item's vertices are written once, in world space, into one shared buffer, and the INDEX buffer is
 * the window: whenever the eye has moved far enough, the index ranges of the nearest items are copied to its front and the draw range set to
 * them. So: one program, one call, the triangles of the items in range, nothing uploaded while you stand still.
 *
 *   const pack = new WindowPack(material, 'name');
 *   pack.add(geometry, matrix, x, y, z);  ...  scene.add(pack.build());
 *   pack.focus(x, y, z, range, cap)       -> how many items are drawn now
 * `IndexWindow` is the index part alone, for a mesh that writes its own vertices (pickupsView.js).
 */
import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Matrix3();

/** The nearest-first index window over the items [{ x, y, z, start, count }] of one index array (`all`). */
export class IndexWindow {
  /** @param {THREE.BufferGeometry} geometry  its index is (re)created here  @param {number} capacity  indices */
  constructor(geometry, capacity, Type = Uint32Array) {
    this.geometry = geometry;
    this.all = new Type(capacity);
    this.attr = new THREE.BufferAttribute(new Type(capacity), 1);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setIndex(this.attr);
    geometry.setDrawRange(0, 0);
    this.items = [];
    this._cand = [];
    this._key = -1;
    this.shown = 0;
  }

  /** Call after the items or `all` changed: the next focus() rewrites the window. */
  invalidate() {
    this._key = -1;
  }

  /** Shows the items within `range` m of the point (at most `cap`, the nearest). Uploads only when the set changed. Returns how many are shown. */
  focus(x, y, z, range, cap = Infinity) {
    const c = this._cand;
    c.length = 0;
    const r2 = range * range;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.count <= 0 || it.off) continue;
      const dx = it.x - x;
      const dy = it.y - y;
      const dz = it.z - z;
      it.d2 = dx * dx + dy * dy + dz * dz;
      if (it.d2 <= r2) c.push(i);
    }
    if (c.length > cap) {
      c.sort((a, b) => this.items[a].d2 - this.items[b].d2);
      c.length = cap;
      c.sort((a, b) => a - b);
    }
    let key = 17;
    for (let k = 0; k < c.length; k++) key = (Math.imul(key, 31) + c[k] + 1) | 0;
    this.shown = c.length;
    if (key === this._key) return c.length;
    this._key = key;
    let n = 0;
    for (let k = 0; k < c.length; k++) {
      const it = this.items[c[k]];
      this.attr.array.set(this.all.subarray(it.start, it.start + it.count), n);
      n += it.count;
    }
    this.geometry.setDrawRange(0, n);
    if (n > 0) {
      this.attr.clearUpdateRanges();
      this.attr.addUpdateRange(0, n);
      this.attr.needsUpdate = true;
    }
    return c.length;
  }
}

export class WindowPack {
  constructor(material, name) {
    this.material = material;
    this.name = name;
    this._src = [];
    this.mesh = null;
    this.win = null;
  }

  add(geometry, matrix, x, y, z) {
    this._src.push({ geometry, matrix: matrix.clone(), x, y, z });
  }

  build() {
    let nv = 0;
    let ni = 0;
    for (const s of this._src) {
      nv += s.geometry.attributes.position.count;
      ni += s.geometry.index ? s.geometry.index.count : s.geometry.attributes.position.count;
    }
    const color = this._src.some((s) => s.geometry.attributes.color);
    const thin = this._src.some((s) => s.geometry.attributes.aThin) ? new Float32Array(nv) : null; // subsurface.js
    const pos = new Float32Array(nv * 3);
    const nor = new Int8Array(nv * 4);
    const col = color ? new Uint8Array(nv * 4).fill(255) : null;
    const g = new THREE.BufferGeometry();
    const win = new IndexWindow(g, ni, nv > 65535 ? Uint32Array : Uint16Array);
    let vo = 0;
    let io = 0;
    for (const s of this._src) {
      const P = s.geometry.attributes.position;
      const N = s.geometry.attributes.normal;
      const C = s.geometry.attributes.color;
      const I = s.geometry.index;
      if (thin && s.geometry.attributes.aThin) thin.set(s.geometry.attributes.aThin.array, vo);
      _n.getNormalMatrix(s.matrix);
      for (let i = 0; i < P.count; i++) {
        _v.fromBufferAttribute(P, i).applyMatrix4(s.matrix);
        const a = vo + i;
        pos[a * 3] = _v.x;
        pos[a * 3 + 1] = _v.y;
        pos[a * 3 + 2] = _v.z;
        _v.fromBufferAttribute(N, i).applyMatrix3(_n).normalize();
        nor[a * 4] = Math.round(_v.x * 127);
        nor[a * 4 + 1] = Math.round(_v.y * 127);
        nor[a * 4 + 2] = Math.round(_v.z * 127);
        if (C) {
          col[a * 4] = Math.round(C.getX(i) * 255);
          col[a * 4 + 1] = Math.round(C.getY(i) * 255);
          col[a * 4 + 2] = Math.round(C.getZ(i) * 255);
        }
      }
      const cnt = I ? I.count : P.count;
      for (let i = 0; i < cnt; i++) win.all[io + i] = vo + (I ? I.getX(i) : i);
      win.items.push({ x: s.x, y: s.y, z: s.z, start: io, count: cnt, d2: 0, off: false });
      vo += P.count;
      io += cnt;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    if (thin) g.setAttribute('aThin', new THREE.BufferAttribute(thin, 1));
    if (col) g.setAttribute('color', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(col, 4), 3, 0, true)); // 3 components on a 4-byte stride (a 4-component colour would switch vertex alpha on)
    this.win = win;
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = this.name;
    this.mesh.frustumCulled = false; // the window follows the eye: its bounds are not the buffer's
    this.mesh.visible = false;
    this._src.length = 0;
    this.stats = { items: win.items.length, verts: nv, tris: ni / 3 };
    return this.mesh;
  }

  focus(x, y, z, range, cap) {
    const n = this.win.focus(x, y, z, range, cap);
    this.mesh.visible = n > 0;
    return n;
  }

  dispose() {
    if (!this.mesh) return;
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}
