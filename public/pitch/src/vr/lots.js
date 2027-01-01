/**
 * PITCH - vr/lots.js: the rooms for a headset. A room's stone is one draw call: a list of the cells an eye can see, each at the level of detail its distance asks for
 * (tools/pitch/light.mjs made them). The lamp's shadow has a list of its own, coarser.
 */
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { unpack } from '../cave.js';
import { Rooms } from '../rooms.js';

const S = new THREE.Sphere();
const M = new THREE.Matrix4();
const F = new THREE.Frustum();

/** many ranges of one index buffer, drawn in one go (three.js draws anything that says it is a BatchedMesh this way; our shaders need nothing else of it) */
class Lots extends THREE.Mesh {
  constructor(geometry, material, chunks, name) {
    super(geometry, material);
    this.name = name;
    this.isBatchedMesh = true;
    this.cells = chunks.map((c) => ({
      c: new THREE.Vector3(c[2], c[3], c[4]),
      r: c[5],
      at: [[c[0], c[1]], c.length > 7 ? [c[7], c[8]] : [c[0], c[1]], c.length > 7 ? [c[9], c[10]] : [c[0], c[1]]],
      lod: 0,
      d: 0,
    }));
    const n = chunks.length;
    this.eye = { s: new Int32Array(n), c: new Int32Array(n), n: 0 };
    this.sun = { s: new Int32Array(n), c: new Int32Array(n), n: 0 };
    this._multiDrawInstances = null;
    this._colorsTexture = this._matricesTexture = this._indirectTexture = null;
    this.list(this.eye);
    this.frustumCulled = false;
    this.matrixAutoUpdate = false;
    this.order = this.cells.slice();
  }

  list(l) {
    this._multiDrawStarts = l.s;
    this._multiDrawCounts = l.c;
    this._multiDrawCount = l.n;
  }

  /** what either eye can see, the nearest first. `far`: how far the lamp reaches; `near`: where the full detail ends */
  pick(frusta, p, far, near) {
    const l = this.eye;
    l.n = 0;
    for (const c of this.cells) c.d = c.c.distanceTo(p) - c.r;
    this.order.sort((a, b) => a.d - b.d);
    for (const c of this.order) {
      if (c.d > far) break;
      // (a little slack, so that a cell on the edge does not flicker between two levels)
      const k = c.lod;
      c.lod = c.d < near * (k > 0 ? 0.92 : 1.05) ? 0 : c.d < near * 2.9 * (k > 1 ? 0.94 : 1.04) ? 1 : 2;
      S.center.copy(c.c);
      S.radius = c.r;
      if (frusta.length && !frusta.some((f) => f.intersectsSphere(S))) continue;
      const a = c.at[c.lod];
      l.s[l.n] = a[0] * 4;
      l.c[l.n++] = a[1];
    }
    this.list(l);
  }

  onBeforeShadow(renderer, object, camera, lamp) {
    F.setFromProjectionMatrix(M.multiplyMatrices(lamp.projectionMatrix, lamp.matrixWorldInverse));
    const l = this.sun;
    const x = lamp.matrixWorld.elements;
    l.n = 0;
    for (const c of this.cells) {
      S.center.copy(c.c);
      S.radius = c.r;
      const d = Math.hypot(c.c.x - x[12], c.c.y - x[13], c.c.z - x[14]) - c.r;
      if (d > 30 || !F.intersectsSphere(S)) continue;
      const a = c.at[d < 7 ? 1 : 2];
      l.s[l.n] = a[0] * 4;
      l.c[l.n++] = a[1];
    }
    this.list(l);
  }

  onAfterShadow() {
    this.list(this.eye);
  }
}

export class HeadRooms extends Rooms {
  /** look: { rock(room), crystal, depth(lo, size) }; full: the big meshes (a PC's headset) */
  constructor(scene, cave, base, look, full, onRoom) {
    super(scene, cave, base, look.rock, look.crystal, onRoom);
    this.look = look;
    this.full = full;
    this.frusta = [];
  }

  async load(i) {
    if (i < 0 || i >= this.cave.rooms.length || this.live.has(i)) return this.live.get(i)?.wait;
    const slot = {};
    this.live.set(i, slot);
    slot.wait = (async () => {
      const room = this.cave.rooms[i];
      const f = await unpack(`${this.base}${this.full ? '' : 'vr/'}${room.id}.bin.gz`);
      await MeshoptDecoder.ready;
      if (this.live.get(i) !== slot) return;
      const { head } = f;
      const n = head.verts;
      let raw = f.at('v', Uint8Array);
      let ix;
      if (head.packed) {
        const v = new Uint8Array(n * 20);
        MeshoptDecoder.decodeVertexBuffer(v, n, 20, raw);
        raw = v;
        ix = new Uint32Array(head.index);
        MeshoptDecoder.decodeIndexBuffer(new Uint8Array(ix.buffer), head.index, 4, f.at('i', Uint8Array));
      } else {
        raw = raw.slice();
        ix = new Uint32Array(f.at('i', Uint32Array));
      }
      const w = new Uint32Array(raw.buffer, raw.byteOffset, n * 5);
      const pos = new Uint32Array(n * 2);
      const [nor, lit, mix] = [0, 1, 2].map(() => new Uint32Array(n));
      for (let v = 0; v < n; v++) {
        const a = v * 5;
        pos[v * 2] = w[a];
        pos[v * 2 + 1] = w[a + 1];
        nor[v] = w[a + 2];
        lit[v] = w[a + 3];
        mix[v] = w[a + 4];
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('aPos', new THREE.BufferAttribute(new Uint16Array(pos.buffer), 4, true));
      g.setAttribute('aNor', new THREE.BufferAttribute(new Int8Array(nor.buffer), 4, true));
      g.setAttribute('aLight', new THREE.BufferAttribute(new Uint8Array(lit.buffer), 4, true));
      g.setAttribute('aMix', new THREE.BufferAttribute(new Uint8Array(mix.buffer), 4, true));
      g.setIndex(new THREE.BufferAttribute(ix, 1));
      const lo = new THREE.Vector3(...head.min);
      const size = new THREE.Vector3(...head.max).sub(lo);
      g.boundingSphere = new THREE.Sphere(lo.clone().addScaledVector(size, 0.5), size.length() / 2);
      for (const k in g.attributes) g.attributes[k].onUpload(free);
      g.index.onUpload(free);
      const group = new THREE.Group();
      group.name = head.id;
      slot.lots = [];
      for (const cr of [0, 1]) {
        const c = head.chunks.filter((q) => q[6] === cr);
        if (!c.length) continue;
        const m = new Lots(g, this.look[cr ? 'crystal' : 'rock'](room, lo, size), c, `${head.id}:${cr}`);
        m.customDepthMaterial = this.look.depth(lo, size);
        m.castShadow = true;
        m.renderOrder = -2;
        group.add(m);
        slot.lots.push(m);
      }
      slot.group = group;
      slot.head = head;
      slot.geo = [g];
      slot.tris = head.tris;
      this.scene.add(group);
      slot.extra = this.onRoom?.(room, head, f, group);
    })();
    return slot.wait;
  }

  drop(i) {
    for (const m of this.live.get(i)?.lots || []) {
      m.material.dispose();
      m.customDepthMaterial.dispose();
    }
    super.drop(i);
  }

  cull(cam, far) {
    this.turn = (this.turn || 0) + 1;
    for (const s of this.live.values()) {
      if (!s.group) continue;
      for (const m of s.lots) m.pick(this.frusta, cam, far, this.near);
      for (const o of s.group.children) {
        if (o.isBatchedMesh) continue;
        if (o.isInstancedMesh) this.behind(o, cam);
        else if (o.geometry?.boundingSphere && !o.userData.keep) o.visible = o.geometry.boundingSphere.center.distanceTo(cam) - o.geometry.boundingSphere.radius < far;
      }
    }
  }

  /** the things people left: not drawn while there is rock in front of them (asked now and then) */
  behind(o, cam) {
    const b = o.boundingSphere;
    const t = o.userData;
    if (!b) return;
    const d = b.center.distanceTo(cam) - b.radius;
    if (d < 2.5) return void (o.visible = true);
    if (d > 16) return void (o.visible = false);
    t.turn ??= (Math.random() * 12) | 0;
    if (t.seen !== undefined && (this.turn + t.turn) % 12) return;
    const c = this.cave;
    const y = b.center.y + Math.min(0.3, b.radius);
    t.seen = [[0, 0], [b.radius, 0], [-b.radius, 0], [0, b.radius], [0, -b.radius]].some(([x, z]) => !c.blocked(cam.x, cam.y, cam.z, b.center.x + x, y, b.center.z + z, 0));
    o.visible = t.seen;
  }
}

/** the graphics card has it: no second copy */
function free() {
  this.array = null;
}
