/**
 * PITCH - vr/lots.js: the rooms for a headset. A room's stone is one draw call: a list of the cells an eye can see, each at the level of detail its distance asks for
 * (tools/pitch/light.mjs made them). The lamp's shadow has a list of its own.
 */
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { unpack } from '../cave.js';
import { Rooms } from '../rooms.js';

const S = new THREE.Sphere();
const M = new THREE.Matrix4();
const F = new THREE.Frustum();

const CHANGE = 0.4; // seconds one level of detail takes to give way to another

/** many ranges of one index buffer, drawn in one go (three.js draws anything that says it is a BatchedMesh this way; our shaders need nothing else of it) */
class Ranges extends THREE.Mesh {
  constructor(geometry, material, name, n) {
    super(geometry, material);
    this.name = name;
    this.isBatchedMesh = true;
    this._multiDrawInstances = null;
    this._colorsTexture = this._matricesTexture = this._indirectTexture = null;
    this.eye = { s: new Int32Array(n), c: new Int32Array(n), n: 0 };
    this.list(this.eye);
    this.frustumCulled = false;
    this.matrixAutoUpdate = false;
  }

  list(l) {
    this._multiDrawStarts = l.s;
    this._multiDrawCounts = l.c;
    this._multiDrawCount = l.n;
  }

  put(l, a) {
    if (!a[1]) return;
    l.sum += a[1] / 3;
    l.s[l.n] = a[0] * 4;
    l.c[l.n++] = a[1];
  }
}

class Lots extends Ranges {
  constructor(geometry, material, chunks, name) {
    super(geometry, material, name, chunks.length);
    this.cells = chunks.map((c) => ({
      c: new THREE.Vector3(c[2], c[3], c[4]),
      r: c[5],
      at: [[c[0], c[1]], c.length > 7 ? [c[7], c[8]] : [c[0], c[1]], c.length > 7 ? [c[9], c[10]] : [c[0], c[1]]],
      lod: -1,
      to: -1,
      d: 0,
    }));
    const n = chunks.length;
    this.sun = { s: new Int32Array(n), c: new Int32Array(n), n: 0 };
    this.order = this.cells.slice();
    // the two that are seen while cells change: what comes, what goes
    this.change = material.userData.change.map((m, i) => new Ranges(geometry, m, `${name}:${i ? 'old' : 'new'}`, n));
    for (const c of this.change) c.visible = false;
    this.t = 1;
  }

  /**
   * what either eye can see, the nearest first. `far`: how far the lamp reaches; `near`: where the full detail ends; dt: how long since the last time.
   * A cell in sight does not jump from one level to another: for a moment both are there, each with the grains the other leaves out. All that want to change do it together.
   * Gives back how many triangles that is for one eye.
   */
  pick(frusta, p, far, near, dt) {
    const l = this.eye;
    const [come, go] = this.change;
    l.n = come.eye.n = go.eye.n = 0;
    l.sum = come.eye.sum = go.eye.sum = 0;
    const jump = !this.was || this.was.distanceToSquared(p) > 4; // (you woke up somewhere else)
    (this.was ||= new THREE.Vector3()).copy(p);
    const busy = this.t < 1 && !jump;
    if (busy) this.t += dt / CHANGE;
    const done = !busy || this.t >= 1;
    if (done && this.t < 9) {
      for (const c of this.cells) c.lod = c.to;
      this.t = 9;
    }
    for (const c of this.cells) c.d = c.c.distanceTo(p) - c.r;
    this.order.sort((a, b) => a.d - b.d);
    for (const c of this.order) {
      if (c.d > far) break;
      S.center.copy(c.c);
      S.radius = c.r;
      const seen = !frusta.length || frusta.some((f) => f.intersectsSphere(S));
      // (a little slack, so that a cell on the edge does not go back and forth)
      const k = c.to;
      const want = c.d < near * (k > 0 ? 0.9 : 1.1) ? 0 : c.d < near * 3.2 * (k > 1 ? 0.92 : 1.08) ? 1 : 2;
      if (jump || c.lod < 0 || !seen) {
        if (done || c.lod === c.to) c.lod = c.to = want;
      } else if (done && want !== c.lod) {
        c.to = want;
        this.t = 0;
      }
      if (!seen) continue;
      if (c.to === c.lod) this.put(l, c.at[c.lod]);
      else {
        this.put(come.eye, c.at[c.to]);
        this.put(go.eye, c.at[c.lod]);
      }
    }
    this.list(l);
    for (const c of this.change) {
      c.list(c.eye);
      c.visible = c.eye.n > 0;
      c.material.uniforms.uFade.value = Math.min(1, this.t);
    }
    return l.sum + come.eye.sum + go.eye.sum;
  }

  onBeforeShadow(renderer, object, camera, lamp) {
    F.setFromProjectionMatrix(M.multiplyMatrices(lamp.projectionMatrix, lamp.matrixWorldInverse));
    const l = this.sun;
    const x = lamp.matrixWorld.elements;
    l.n = l.sum = 0;
    for (const c of this.cells) {
      S.center.copy(c.c);
      S.radius = c.r;
      const d = Math.hypot(c.c.x - x[12], c.c.y - x[13], c.c.z - x[14]) - c.r;
      if (d > 26 || !F.intersectsSphere(S)) continue;
      // (the shadow is that of the very rock one sees: a coarser one would lie beside it, in teeth)
      this.put(l, c.at[c.lod < 0 || d > 9 ? 2 : c.lod]);
    }
    this.list(l);
  }

  onAfterShadow() {
    this.list(this.eye);
  }
}

export class HeadRooms extends Rooms {
  /** look: { rock(room), crystal, depth(lo, size) } */
  constructor(scene, cave, base, look, onRoom) {
    super(scene, cave, base, look.rock, look.crystal, onRoom);
    this.look = look;
    this.frusta = [];
    this.most = Infinity; // triangles of stone for one eye
    this.slim = 1;
    this.sum = 0;
  }

  async load(i) {
    if (i < 0 || i >= this.cave.rooms.length || this.live.has(i)) return this.live.get(i)?.wait;
    const slot = {};
    this.live.set(i, slot);
    slot.wait = (async () => {
      const room = this.cave.rooms[i];
      const f = await unpack(`${this.base}vr/${room.id}.bin.gz`);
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
        for (const q of m.change) group.add((q.renderOrder = -2, q));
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

  /** every kind of stone there is, once, never seen: their programs are ready before you go in, and stay when a room goes */
  stay() {
    const g = new THREE.BufferGeometry();
    const o = new THREE.Vector3();
    const { rooms } = this.cave;
    const all = [rooms.find((r) => r.look.flow > 0), rooms.find((r) => !(r.look.flow > 0))].filter(Boolean).map((r) => this.look.rock(r, o, o));
    for (const m of [...all, this.look.crystal(rooms[0], o, o)].flatMap((q) => [q, ...q.userData.change])) {
      const q = new Ranges(g, m, 'stay', 1);
      q.visible = false;
      this.scene.add(q);
    }
  }

  drop(i) {
    for (const m of this.live.get(i)?.lots || []) {
      for (const q of m.change) q.material.dispose();
      m.material.dispose();
      m.customDepthMaterial.dispose();
    }
    super.drop(i);
  }

  cull(cam, far) {
    this.turn = (this.turn || 0) + 1;
    const now = performance.now();
    const dt = Math.min(0.1, (now - (this.then ?? now)) / 1000);
    this.then = now;
    // (where a view holds very much stone, the full detail ends a little nearer: a headset must never be late)
    if (this.sum > this.most) this.slim = Math.max(0.45, this.slim - dt * 0.8);
    else if (this.sum < this.most * 0.75) this.slim = Math.min(1, this.slim + dt * 0.25);
    this.sum = 0;
    for (const s of this.live.values()) {
      if (!s.group) continue;
      for (const m of s.lots) this.sum += m.pick(this.frusta, cam, far, this.near * this.slim, dt);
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
