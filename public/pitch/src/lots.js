/**
 * PITCH - lots.js: the rooms, as they are drawn. Only the one you are in and the ones next to it are in memory. A room's skin is one draw call: a list of the cells an eye can see, each at the level of detail its distance asks for
 * (tools/pitch/light.mjs made them). The lamp's shadow has a list of its own.
 */
import * as THREE from 'three';
import { readAside } from './load.js';
import { Rocks, loadRocks } from './kit.js';

const S = new THREE.Sphere();
const M = new THREE.Matrix4();
const F = new THREE.Frustum();

const BAND = [0.8, 1.6, 2.4, 4.2]; // where levels of detail turn into one another: times `near`
export const WIDE = 7.5; // metres: no cell is wider (light.mjs says how wide they are; test.mjs asks)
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
      no: c.no,
      c: new THREE.Vector3(c[2], c[3], c[4]),
      h: new THREE.Vector3(c[11], c[12], c[13]),
      r: c[5],
      at: [[c[0], c[1]], [c[7], c[8]], [c[9], c[10]]],
      lod: -1,
      d: 0,
    }));
    const n = chunks.length;
    this.sun = { s: new Int32Array(n), c: new Int32Array(n), n: 0 };
    this.order = this.cells.slice();
    this.grow = material.uniforms.uGrow;
    this.dark = 26; // metres: what is further from the lamp throws no shadow
  }

  /**
   * what either eye can see, the nearest first. `far`: how far the lamp reaches; `band`: from where to where the first level of detail turns into the second, and the second
   * into the third, in metres from the head. That is done corner by corner (look.js, MELT): a cell changes over once its nearest corner is beyond the end of that, when there is
   * nothing left to change. grown: 0..1, how much of a room that has just been loaded is there. Gives back how many triangles that is for one eye.
   */
  pick(frusta, p, far, band, grown, seen) {
    const l = this.eye;
    l.n = l.sum = 0;
    this.grow.value = grown;
    for (const c of this.cells) c.d = Math.hypot(Math.max(0, Math.abs(p.x - c.c.x) - c.h.x), Math.max(0, Math.abs(p.y - c.c.y) - c.h.y), Math.max(0, Math.abs(p.z - c.c.z) - c.h.z));
    this.order.sort((a, b) => a.d - b.d);
    this.seen = seen;
    for (const c of this.order) {
      c.lod = c.d < band[1] ? 0 : c.d < band[3] ? 1 : 2;
      if (c.d > far || (seen && !seen(c.no))) continue;
      S.center.copy(c.c);
      S.radius = c.r;
      if (frusta.length && !frusta.some((f) => f.intersectsSphere(S))) continue;
      this.put(l, c.at[c.lod]);
    }
    this.list(l);
    return l.sum;
  }

  onBeforeShadow(renderer, object, camera, lamp) {
    F.setFromProjectionMatrix(M.multiplyMatrices(lamp.projectionMatrix, lamp.matrixWorldInverse));
    const l = this.sun;
    const x = lamp.matrixWorld.elements;
    l.n = l.sum = 0;
    for (const c of this.cells) {
      if (this.seen && !this.seen(c.no)) continue;
      S.center.copy(c.c);
      S.radius = c.r;
      const d = Math.hypot(c.c.x - x[12], c.c.y - x[13], c.c.z - x[14]) - c.r;
      if (d > this.dark || !F.intersectsSphere(S)) continue;
      // (the shadow is that of the very rock one sees, on its way to the next level too: a coarser one would lie beside it, in teeth)
      this.put(l, c.at[c.lod < 0 ? 2 : c.lod]);
    }
    this.list(l);
  }

  onAfterShadow() {
    this.list(this.eye);
  }
}

/** what two eyes (or one) can see, as three's frusta; list: how each looks, and where it is */
export function frusta(list, out) {
  list.forEach(([proj, world], i) => {
    out[i] ||= new THREE.Frustum();
    out[i].setFromProjectionMatrix(M.copy(world).invert().premultiply(proj));
  });
  out.length = list.length;
  return out;
}

class Kit extends Rocks(Ranges) {
  onBeforeShadow(renderer, object, camera, lamp) {
    F.setFromProjectionMatrix(M.multiplyMatrices(lamp.projectionMatrix, lamp.matrixWorldInverse));
    this.shade(F, lamp.matrixWorld.elements);
  }

  onAfterShadow() {
    this.list(this.eye);
  }
}

export class Rooms {
  /** look: how the stone looks: { base, rock, crystal, kit, depth, kitDepth } (rock.js on a screen, vr/look.js in a headset) */
  constructor(scene, cave, base, look, onRoom) {
    this.scene = scene;
    this.cave = cave;
    this.base = base;
    this.look = look;
    this.onRoom = onRoom;
    this.live = new Map(); // room index -> { group, head } | { wait }
    this.frusta = [];
    this.band = [1, 2, 3, 4];
    this.ease = [1, 1]; // the looked-into ground, the grain: how much of them there is (they come and go slowly)
    this.rich = 2;
    this.most = Infinity; // triangles of stone for one eye
    this.dark = [26, 26, 0]; // how far from the lamp the skin and the rocks still throw a shadow; 1: the nearest rocks do so with their second level of detail (a headset: that is half of all triangles there)
    this.slim = 1;
    this.sum = 0;
  }

  async load(i) {
    if (i < 0 || i >= this.cave.rooms.length || this.live.has(i)) return this.live.get(i)?.wait;
    const slot = {};
    this.live.set(i, slot);
    slot.wait = (async () => {
      const room = this.cave.rooms[i];
      const { head, pos, nor, lit, mix, to, toN, toL, toM, ix, more } = await readAside(`${this.base}rooms/${room.id}.bin.gz`);
      const rocks = this.kit && (await loadRocks(`${this.base}kit/${room.id}.bin.gz`, this.kit.shapes));
      if (rocks?.worms) more.w = rocks.worms;
      if (this.live.get(i) !== slot) return;
      const f = { head, at: (k, T) => new T(more[k].buffer, 0, more[k].byteLength / T.BYTES_PER_ELEMENT) };
      const g = new THREE.BufferGeometry();
      g.setAttribute('aPos', new THREE.BufferAttribute(new Uint16Array(pos.buffer), 4, true));
      g.setAttribute('aNor', new THREE.BufferAttribute(new Int8Array(nor.buffer), 4, true));
      g.setAttribute('aLight', new THREE.BufferAttribute(new Uint8Array(lit.buffer), 4, true));
      g.setAttribute('aMix', new THREE.BufferAttribute(new Uint8Array(mix.buffer), 4, true));
      g.setAttribute('aTo', new THREE.BufferAttribute(new Uint16Array(to.buffer), 4, true));
      g.setAttribute('aToN', new THREE.BufferAttribute(new Int8Array(toN.buffer), 4, true));
      g.setAttribute('aToL', new THREE.BufferAttribute(new Uint8Array(toL.buffer), 4, true));
      g.setAttribute('aToM', new THREE.BufferAttribute(new Uint8Array(toM.buffer), 4, true));
      g.setIndex(new THREE.BufferAttribute(ix, 1));
      const lo = new THREE.Vector3(...head.min);
      const size = new THREE.Vector3(...head.max).sub(lo);
      g.boundingSphere = new THREE.Sphere(lo.clone().addScaledVector(size, 0.5), size.length() / 2);
      for (const k in g.attributes) g.attributes[k].onUpload(free);
      g.index.onUpload(free);
      await this.bring(g);
      if (this.live.get(i) !== slot) return void g.dispose();
      const group = new THREE.Group();
      group.name = head.id;
      slot.lots = [];
      head.chunks.forEach((q, n) => (q.no = n));
      for (const cr of [0, 1]) {
        const c = head.chunks.filter((q) => q[6] === cr);
        if (!c.length) continue;
        const m = new Lots(g, this.look[cr ? 'crystal' : 'rock'](room, lo, size), c, `${head.id}:${cr}`);
        m.customDepthMaterial = this.look.depth(lo, size);
        m.castShadow = true;
        m.dark = this.dark[0];
        m.renderOrder = -2;
        group.add(m);
        slot.lots.push(m);
      }
      if (rocks?.n) {
        slot.kit = new Kit(this.kit.geo, rocks, this.look.kit(room, this.kit), this.look.kitDepth, `${head.id}:kit`);
        [, slot.kit.dark, slot.kit.coarse] = this.dark;
        slot.kit.renderOrder = -3; // (before the skin behind them: most of that is then never painted)
        group.add(slot.kit);
      }
      slot.group = group;
      slot.sight = rocks?.sight;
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
    for (const k of [...Object.keys(g.attributes), 'index']) {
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
    for (const m of [...all, this.look.crystal(rooms[0], o, o)]) {
      const q = new Ranges(g, m, 'stay', 1);
      q.visible = false;
      this.scene.add(q);
    }
    this.blank = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false }); // (bring)
    const q = new THREE.Mesh(g, this.blank);
    q.visible = false;
    this.scene.add(q);
  }

  /** is it to be seen? */
  has(i) {
    return !!this.live.get(i)?.group;
  }

  drop(i) {
    const s = this.live.get(i);
    this.live.delete(i);
    if (!s?.group) return;
    this.scene.remove(s.group);
    for (const m of s.lots) {
      m.material.dispose();
      m.customDepthMaterial.dispose();
    }
    s.kit?.dispose();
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

  /** which of it is drawn, and how finely: what is too far off to be lit is not, nor what stands behind something */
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
    const { uHead, uBand, uNear, uEase, uRich } = this.look.base;
    const still = !this.frusta.length; // (a picture of its own, not what someone sees: as it will be in the end)
    const want = this.near * this.slim;
    this.reach = still || this.reach === undefined ? want : this.reach + Math.max(-dt * 0.9, Math.min(dt * 0.9, want - this.reach)); // (slowly: nobody should see it)
    BAND.forEach((k, i) => (this.band[i] = k * this.reach));
    // (a cell still at its finest has no corner where the next change begins: each corner knows only one way to go)
    this.band[2] = Math.max(this.band[2], this.band[1] + WIDE);
    this.band[3] = Math.max(this.band[3], this.band[2] + 1.2 * this.reach + 0.6);
    this.ease.forEach((v, i) => (this.ease[i] = still ? 1 : Math.max(0, Math.min(1, v + (this.rich > (i ? 0.5 : 1.5) ? dt : -dt) / 1.6))));
    uHead.value.copy(cam);
    uBand.value.fromArray(this.band);
    uNear.value = this.reach;
    uEase.value.fromArray(this.ease);
    uRich.value = this.ease[0] > 0.01 ? 2 : this.ease[1] > 0.01 ? 1 : 0;
    const sight = this.live.get(this.at)?.sight;
    sight?.look(cam);
    for (const [i, s] of this.live) {
      if (!s.group) continue;
      const k = i - this.at + 1;
      s.grown = still || i === this.at ? 1 : Math.min(1, (s.grown || 0) + dt / GROW);
      for (const m of s.lots) this.sum += m.pick(this.frusta, cam, far, this.band, s.grown, sight?.of(k, true));
      if (s.kit) {
        s.kit.material.uniforms.uGrow.value = s.grown;
        this.sum += s.kit.pick(this.frusta, cam, far, this.reach, sight?.of(k, false));
      }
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
