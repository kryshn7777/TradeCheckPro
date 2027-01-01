/** PITCH - rooms.js: how the rooms look. Only the one you are in and the ones next to it are in memory. */
import * as THREE from 'three';
import { unpack } from './cave.js';

const V3 = new THREE.Vector3();

export class Rooms {
  constructor(scene, cave, base, rock, crystal, onRoom) {
    this.scene = scene;
    this.cave = cave;
    this.base = base;
    this.rock = rock;
    this.crystal = crystal;
    this.onRoom = onRoom;
    this.live = new Map(); // room index -> { group, head } | { wait }
    this.tris = 0;
  }

  async load(i) {
    if (i < 0 || i >= this.cave.rooms.length || this.live.has(i)) return this.live.get(i)?.wait;
    const slot = {};
    this.live.set(i, slot);
    slot.wait = (async () => {
      const f = await unpack(`${this.base}${this.cave.rooms[i].id}.bin.gz`);
      if (this.live.get(i) !== slot) return;
      const { head } = f;
      const n = head.verts;
      const raw = f.at('v', Uint8Array);
      const u16 = new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
      const s8 = new Int8Array(raw.buffer, raw.byteOffset, raw.length);
      const pos = new Float32Array(n * 3);
      const nor = new Int8Array(n * 4);
      const lit = new Uint8Array(n * 4);
      const mix = new Uint8Array(n * 4);
      const kind = new Uint8Array(n * 4);
      const thin = new Int8Array(n);
      const sc = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
      for (let v = 0; v < n; v++) {
        const a = v * 10;
        const b = v * 20;
        for (let k = 0; k < 3; k++) pos[v * 3 + k] = head.min[k] + u16[a + k] * sc[k];
        kind[v * 4] = raw[b + 6];
        kind[v * 4 + 1] = raw[b + 7];
        thin[v] = s8[b + 11];
        for (let k = 0; k < 4; k++) {
          nor[v * 4 + k] = s8[b + 8 + k];
          lit[v * 4 + k] = raw[b + 12 + k];
          mix[v * 4 + k] = raw[b + 16 + k];
        }
      }
      const at = {
        position: new THREE.BufferAttribute(pos, 3),
        normal: new THREE.BufferAttribute(nor, 4, true),
        aLight: new THREE.BufferAttribute(lit, 4, true),
        aMix: new THREE.BufferAttribute(mix, 4, true),
        aKind: new THREE.BufferAttribute(kind, 4, true),
        aThin: new THREE.BufferAttribute(thin, 1, true),
      };
      const index = new THREE.BufferAttribute(new Uint32Array(f.at('i', Uint32Array)), 1);
      const group = new THREE.Group();
      group.name = head.id;
      const mat = this.rock(this.cave.rooms[i]);
      for (const [start, count, x, y, z, r, cr] of head.chunks) {
        const g = new THREE.BufferGeometry();
        for (const k in at) g.setAttribute(k, at[k]);
        g.setIndex(index);
        g.setDrawRange(start, count);
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), r + 0.05);
        const m = new THREE.Mesh(g, cr ? this.crystal : mat);
        m.matrixAutoUpdate = false;
        m.castShadow = true;
        m.receiveShadow = !cr;
        group.add(m);
      }
      if (this.live.get(i) !== slot) return;
      slot.group = group;
      slot.head = head;
      slot.geo = group.children.map((c) => c.geometry);
      slot.tris = head.tris;
      this.scene.add(group);
      slot.extra = this.onRoom?.(this.cave.rooms[i], head, f, group);
    })();
    return slot.wait;
  }

  /** is it to be seen? */
  has(i) {
    return !!(this.live.get(i)?.group || this.live.get(i)?.lots);
  }

  drop(i) {
    const s = this.live.get(i);
    this.live.delete(i);
    if (!s?.group) return;
    this.scene.remove(s.group);
    s.extra?.dispose?.();
    for (const g of s.geo) g.dispose();
  }

  /** keep what is near: the room itself at once, its neighbours when there is time */
  keep(i) {
    if (this.at === i) return this.live.get(i)?.wait;
    this.at = i;
    for (const k of [...this.live.keys()]) if (Math.abs(k - i) > 1) this.drop(k);
    const a = this.load(i);
    return a.then(() => Promise.all([this.load(i + 1), this.load(i - 1)]));
  }

  /** what is too far off to be lit is not drawn */
  cull(cam, far) {
    for (const s of this.live.values()) {
      if (!s.group) continue;
      for (const m of s.group.children) {
        const b = m.geometry?.boundingSphere;
        if (b && !m.userData.keep) m.visible = V3.copy(b.center).distanceTo(cam) - b.radius < far;
      }
    }
  }
}
