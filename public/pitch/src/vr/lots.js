/**
 * PITCH - vr/lots.js: the rooms for a headset. A room's stone is one draw call: a list of the cells an eye can see, each at the level of detail its distance asks for
 * (tools/pitch/light.mjs made them). The lamp's shadow has a list of its own.
 */
import * as THREE from 'three';
import { readAside } from './load.js';
import { Rooms } from '../rooms.js';

const S = new THREE.Sphere();
const M = new THREE.Matrix4();
const F = new THREE.Frustum();

const BAND = [0.8, 1.6, 2.4, 4.2]; // where levels of detail give way to one another: times `near`
const GROW = 1.2; // seconds until a room that has just been loaded is all there

/** many ranges of one index buffer, drawn in one go (three.js draws anything that says it is a BatchedMesh this way; our shaders need nothing else of it) */
class Ranges extends THREE.Mesh {
  constructor(geometry, material, name, n) {
    super(geometry, material);
    this.name = name;
    this.isBatchedMesh = true;
    this._multiDrawInstances = null;
    this._colorsTexture = this._matricesTexture = this._indirectTexture = null;
    this.colorTexture = null; // (three asks for this name as well, and where it finds nothing at all it works out the whole material anew, for each eye, in every frame)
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
      d: 0,
    }));
    const n = chunks.length;
    this.sun = { s: new Int32Array(n), c: new Int32Array(n), n: 0 };
    this.order = this.cells.slice();
    // what lies where one level of detail gives way to the next: each level by itself, and each leaves out the grains the other draws (look.js, CHANGE)
    this.change = material.userData.change.map((m, i) => new Ranges(geometry, m, `${name}:${i}`, n));
    for (const c of this.change) c.visible = false;
    this.grow = material.userData.grow;
  }

  /**
   * what either eye can see, the nearest first. `far`: how far the lamp reaches; `band`: where the first level of detail begins to give way to the second, where it is gone,
   * and the same for the second and the third, in metres from the head. Nothing ever changes at once: a grain of rock goes over to the next level when its own distance says so.
   * grown: 0..1, how much of a room that has just been loaded is there. Gives back how many triangles that is for one eye.
   */
  pick(frusta, p, far, band, grown) {
    const l = this.eye;
    const [a0, a1, b0, b1] = band;
    l.n = l.sum = 0;
    for (const c of this.change) c.eye.n = c.eye.sum = 0;
    this.grow.value = grown;
    for (const c of this.cells) c.d = c.c.distanceTo(p) - c.r;
    this.order.sort((a, b) => a.d - b.d);
    for (const c of this.order) {
      const from = Math.max(0, c.d);
      const to = c.d + 2 * c.r;
      c.lod = from < a0 + (a1 - a0) * 0.7 ? 0 : from < b0 + (b1 - b0) * 0.7 ? 1 : 2; // (its shadow's: once the nearest corner has melted into the next)
      if (c.d > far) continue;
      S.center.copy(c.c);
      S.radius = c.r;
      if (frusta.length && !frusta.some((f) => f.intersectsSphere(S))) continue;
      const is = [from < a1, to > a0 && from < b1, to > b0];
      if (grown >= 1 && !this.show && is[0] + is[1] + is[2] === 1) this.put(l, c.at[is.indexOf(true)]);
      else is.forEach((q, i) => q && this.put(this.change[i].eye, c.at[i]));
    }
    this.list(l);
    let sum = l.sum;
    for (const c of this.change) {
      c.list(c.eye);
      c.visible = c.eye.n > 0;
      sum += c.eye.sum;
    }
    return sum;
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
      this.put(l, c.at[c.lod < 0 ? 2 : c.lod]);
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
    this.band = [1, 2, 3, 4];
    this.ease = [1, 1]; // the looked-into ground, the grain: how much of them there is (they come and go slowly)
    this.rich = 2;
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
      const { head, pos, nor, lit, mix, way, ix, more } = await readAside(`${this.base}vr/${room.id}.bin.gz`);
      if (this.live.get(i) !== slot) return;
      const f = { head, at: (k, T) => new T(more[k].buffer, 0, more[k].byteLength / T.BYTES_PER_ELEMENT) };
      const g = new THREE.BufferGeometry();
      g.setAttribute('aPos', new THREE.BufferAttribute(new Uint16Array(pos.buffer), 4, true));
      g.setAttribute('aNor', new THREE.BufferAttribute(new Int8Array(nor.buffer), 4, true));
      g.setAttribute('aLight', new THREE.BufferAttribute(new Uint8Array(lit.buffer), 4, true));
      g.setAttribute('aMix', new THREE.BufferAttribute(new Uint8Array(mix.buffer), 4, true));
      const to = new THREE.InterleavedBuffer(new Int8Array(way.buffer), 12);
      ['aTo', 'aToN', 'aToL'].forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(to, 4, i * 4, true)));
      g.setIndex(new THREE.BufferAttribute(ix, 1));
      const lo = new THREE.Vector3(...head.min);
      const size = new THREE.Vector3(...head.max).sub(lo);
      g.boundingSphere = new THREE.Sphere(lo.clone().addScaledVector(size, 0.5), size.length() / 2);
      for (const k in g.attributes) (g.attributes[k].data || g.attributes[k]).onUpload(free);
      g.index.onUpload(free);
      await this.bring(g);
      if (this.live.get(i) !== slot) return void g.dispose();
      const group = new THREE.Group();
      group.name = head.id;
      slot.lots = [];
      for (const cr of [0, 1]) {
        const c = head.chunks.filter((q) => q[6] === cr);
        if (!c.length) continue;
        const m = new Lots(g, this.look[cr ? 'crystal' : 'rock'](room, lo, size), c, `${head.id}:${cr}`);
        m.customDepthMaterial = this.look.depth(lo, size);
        m.show = this.show;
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

  /** to the graphics card, one list a picture (all at once, twelve megabytes, one sees it stand still) */
  async bring(g) {
    if (!this.soft) return;
    for (const k of [...Object.keys(g.attributes).filter((q) => q !== 'aToN' && q !== 'aToL'), 'index']) {
      const one = new THREE.BufferGeometry();
      if (k === 'index') one.setIndex(g.index);
      else one.setAttribute(k, g.attributes[k]);
      one.setDrawRange(0, 0);
      const o = new THREE.Mesh(one, this.blank);
      o.frustumCulled = false;
      this.scene.add(o);
      await this.picture();
      this.scene.remove(o);
      [one.attributes, one.index] = [{}, null]; // (the lists stay)
      one.dispose();
    }
  }

  /** when the next picture has been drawn (or, when none are, soon) */
  picture() {
    return new Promise((r) => {
      const t = setTimeout(r, 120);
      (this.waiting ||= []).push(() => (clearTimeout(t), r()));
    });
  }

  /** every kind of stone there is, once, never seen: their programs are ready before you go in, and stay when a room goes */
  stay() {
    const g = new THREE.BufferGeometry();
    const o = new THREE.Vector3();
    const { rooms } = this.cave;
    const all = [rooms.find((r) => r.look.flow > 0), rooms.find((r) => !(r.look.flow > 0))].filter(Boolean).map((r) => this.look.rock(r, o, o));
    for (const m of [...all, this.look.crystal(rooms[0], o, o)].flatMap((q) => [q, q.userData.change[0]])) {
      const q = new Ranges(g, m, 'stay', 1);
      q.visible = false;
      this.scene.add(q);
    }
    this.blank = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false }); // (bring)
    const q = new THREE.Mesh(g, this.blank);
    q.visible = false;
    this.scene.add(q);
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
    // (what was put into the last picture is there)
    for (const f of this.waiting?.splice(0) || []) f();
    const now = performance.now();
    const dt = Math.min(0.1, (now - (this.then ?? now)) / 1000);
    this.then = now;
    // (where a view holds very much stone, the full detail ends a little nearer: a headset must never be late)
    if (this.sum > this.most) this.slim = Math.max(0.45, this.slim - dt * 0.8);
    else if (this.sum < this.most * 0.75) this.slim = Math.min(1, this.slim + dt * 0.25);
    this.sum = 0;
    const { uHead, uBand, uEase, uRich } = this.look.base;
    const still = !this.frusta.length; // (a picture of its own, not what someone sees: as it will be in the end)
    const want = this.near * this.slim;
    this.reach = still || this.reach === undefined ? want : this.reach + Math.max(-dt * 0.9, Math.min(dt * 0.9, want - this.reach)); // (slowly: nobody should see it)
    BAND.forEach((k, i) => (this.band[i] = k * this.reach));
    this.ease.forEach((v, i) => (this.ease[i] = still ? 1 : Math.max(0, Math.min(1, v + (this.rich > (i ? 0.5 : 1.5) ? dt : -dt) / 1.6))));
    uHead.value.copy(cam);
    uBand.value.fromArray(this.band);
    uEase.value.fromArray(this.ease);
    uRich.value = this.ease[0] > 0.01 ? 2 : this.ease[1] > 0.01 ? 1 : 0;
    for (const [i, s] of this.live) {
      if (!s.group) continue;
      s.grown = still || i === this.at ? 1 : Math.min(1, (s.grown || 0) + dt / GROW);
      for (const m of s.lots) this.sum += m.pick(this.frusta, cam, far, this.band, s.grown);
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
    if (d > 26) return void (o.visible = false);
    t.turn ??= (Math.random() * 12) | 0;
    if (t.seen !== undefined && (this.turn + t.turn) % (t.seen ? 12 : 4)) return; // (what may come into sight is asked about more often)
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
