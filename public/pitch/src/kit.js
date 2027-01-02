/**
 * PITCH - kit.js: the rocks the cave is built of. Thirty-two scans of real ones (tools/pitch/kit.py), each whole, with its own photograph on it as the scanner laid it on. So nothing is
 * stretched or folded, however often one of them stands there: turned, sized and coloured each time anew, half in the wall (tools/pitch/cover.py says where). One list of corners for all of
 * them, one draw call for a room: a table says which stands where, and a list which of them one sees, and how finely each is drawn.
 */
import * as THREE from 'three';
import { unpack, bytes } from './cave.js';
import { pictures } from './rock.js';
import { COLS, FAR2, WIDE } from './corner.js';

export const LAYERS = ['b2', 'b3', 'b4', 'b5', 'b6', 'm1', 'm2', 'sm', 'f1', 'f2', 'c1', 'c2', 'ms'];
const EACH = 48; // bytes a rock (cover.py, write)
const S = new THREE.Sphere();

/** how near the full detail of a rock of this size ends, and then the middling one: times `near` (the shaders do the same sum: KIT_VERT) */
const reach = (size) => Math.max(0.3, Math.min(1.5, size / 1.7));

let kit;
/** the shapes and their pictures, once */
export function loadKit(renderer, vendor, base = 'data/', tex = 'assets/tex/') {
  return (kit ||= (async () => {
    const shown = async (...kinds) => {
      const l = await pictures(renderer, tex, vendor, kinds.map((k) => LAYERS.map((l) => `kit_${l}_${k}`)));
      for (const t of l) {
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        t.colorSpace = THREE.NoColorSpace; // (what is in them are numbers)
        renderer.initTexture(t);
      }
      return l;
    };
    const [f, [c, n]] = await Promise.all([unpack(`${base}kit.bin.gz`), shown('c', 'n')]);
    const g = new THREE.BufferGeometry();
    const v = new THREE.InterleavedBuffer(f.at('v', Int16Array), 12);
    const w = new THREE.InterleavedBuffer(new Uint16Array(v.array.buffer, v.array.byteOffset, v.array.length), 12);
    g.setAttribute('aPos', new THREE.InterleavedBufferAttribute(v, 4, 0));
    g.setAttribute('aUv', new THREE.InterleavedBufferAttribute(w, 2, 4, true));
    g.setAttribute('aTo', new THREE.InterleavedBufferAttribute(v, 4, 6));
    g.setAttribute('aToUv', new THREE.InterleavedBufferAttribute(w, 2, 10, true));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(f.at('i', Uint32Array)), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const u = { tKC: { value: c }, tKN: { value: n } };
    /** the same photographs, twice as large, in place of those: later, when the game runs */
    const finer = async () => {
      const [big] = await shown('c2');
      u.tKC.value.dispose();
      u.tKC.value = big;
    };
    return { geo: g, shapes: f.head.shapes, u, finer };
  })());
}

/**
 * what there is to see from where (tools/pitch/sight.py): the room's air in cells, and of each, which rocks and which pieces of the skin stand behind nothing: of the room before, this one, the next
 */
class Sight {
  constructor(b, n, size) {
    const parts = new Uint32Array(b, 0, 6);
    this.size = size;
    this.from = []; // where each room's rocks and its pieces of skin begin
    let bits = 0;
    for (const k of parts) this.from.push(k ? bits : -1), (bits += k);
    this.wide = Math.ceil(bits / 8);
    const at = new Int16Array(b, 24, n * 3);
    this.cells = new Map();
    for (let i = 0; i < n; i++) this.cells.set(`${at[i * 3]},${at[i * 3 + 1]},${at[i * 3 + 2]}`, 24 + n * 6 + i * this.wide);
    this.b = new Uint8Array(b);
  }

  /** from p. Is there no such cell (one's head is in the rock), the nearest beside it; and where there is none either, all of it can be seen */
  look(p) {
    const q = [p.x, p.y, p.z].map((x) => x / this.size);
    const c = q.map(Math.floor);
    this.at = this.cells.get(c.join());
    for (let k = 0, best = 0.5; this.at === undefined && k < 3; k++)
      for (const s of [-1, 1]) {
        const d = s < 0 ? q[k] - c[k] : c[k] + 1 - q[k];
        if (d > best) continue;
        const o = this.cells.get(c.map((x, i) => x + (i === k ? s : 0)).join());
        if (o !== undefined) (this.at = o), (best = d);
      }
  }

  /** k: 0 1 2, the room before, this one, the next; skin: its pieces of skin, else its rocks. Gives back a question: is number i to be seen? */
  of(k, skin) {
    const from = this.from[k * 2 + (skin ? 1 : 0)];
    const { at, b } = this;
    return at === undefined || from === undefined || from < 0 ? null : (i) => (b[at + ((from + i) >> 3)] >> ((from + i) & 7)) & 1;
  }
}

/** one room's rocks: the table for the graphics card, and what is needed here to choose among them */
export async function loadRocks(url, shapes) {
  const b = await bytes(url);
  const [n, w, cells] = new Uint32Array(b, 0, 3); // rocks; glow-worms (those hang from them now); cells of the room's air
  const d = new DataView(b, 16);
  const h = Math.max(1, Math.ceil(n / WIDE));
  const t = new Float32Array(WIDE * COLS * h * 4);
  const list = [];
  for (let i = 0; i < n; i++) {
    const a = i * EACH;
    const f = (k) => d.getFloat32(a + k * 4, true);
    const u = (k) => d.getUint8(a + k);
    const s = (k) => d.getInt8(a + k) / 127;
    const shape = shapes[u(24)];
    const size = f(3);
    const q = [0, 1, 2, 3].map((k) => d.getInt16(a + 16 + k * 2, true) / 32767);
    const l = Math.hypot(...q) || 1;
    t.set(
      [
        f(0), f(1), f(2), size, ...q.map((x) => x / l),
        u(28) / 255, u(29) / 255, u(30) / 255, u(31) / 255, // the light there, and how closed in it is
        s(32), s(33), s(34), s(35), // where that light comes from; how wet
        s(36), s(37), s(38), (d.getInt8(a + 39) / 64) * size, // the wall behind it
        u(25), (u(26) - 128) / 127, u(27), u(40) / 255, // its number, the seam to the next room, whether it lies by itself; which of the two cliffs
      ],
      i * COLS * 4,
    );
    list.push({ i, x: f(0), y: f(1), z: f(2), r: shape.r * size, k: reach(size), lod: shape.lod, at: 2, d: 0 });
  }
  const table = new THREE.DataTexture(t, WIDE * COLS, h, THREE.RGBAFormat, THREE.FloatType);
  table.needsUpdate = true;
  const o = 16 + n * EACH;
  return { list, table, n, worms: w ? new Uint8Array(b.slice(o, o + w * 20)) : null, sight: cells ? new Sight(b.slice(o + w * 20), cells, new Float32Array(b, 12, 1)[0]) : null };
}

/**
 * the rocks a room has, in one draw call (Ranges: lots.js). `make(list)`: a material that reads that list, `dark(list)`: the one for its shadow
 */
export const Rocks = (Ranges) => class extends Ranges {
  constructor(geo, rocks, make, dark, name) {
    const lists = [0, 1].map(() => {
      const q = new THREE.DataTexture(new Float32Array(Math.ceil(Math.max(1, rocks.n) / 64) * 64), 64, Math.ceil(Math.max(1, rocks.n) / 64), THREE.RedFormat, THREE.FloatType);
      q.needsUpdate = true;
      return q;
    });
    super(geo, make({ tRocks: { value: rocks.table }, tList: { value: lists[0] } }), name, Math.max(1, rocks.n));
    this.customDepthMaterial = dark({ tRocks: { value: rocks.table }, tList: { value: lists[1] } });
    this.rocks = rocks.list;
    this.order = rocks.list.slice();
    this.tables = [rocks.table, ...lists];
    this.eye.t = lists[0];
    this.sun = { s: new Int32Array(rocks.n || 1), c: new Int32Array(rocks.n || 1), n: 0, t: lists[1] };
    this.castShadow = true;
    this.frustumCulled = false;
    this.dark = 26;
    this.coarse = 0;
  }

  one(l, r, at = r.at) {
    const [s, c] = r.lod[at];
    l.t.image.data[l.n] = r.i * 4 + at;
    l.s[l.n] = s * 4;
    l.c[l.n++] = c;
    l.sum += c / 3;
  }

  /** what either eye can see, the nearest first: what stands behind need not be painted. Gives back how many triangles that is */
  pick(frusta, p, far, near, seen) {
    const l = this.eye;
    l.n = l.sum = 0;
    this.seen = seen;
    for (const r of this.rocks) {
      r.d = Math.hypot(p.x - r.x, p.y - r.y, p.z - r.z);
      const d = r.d / (near * r.k);
      r.at = d < 1 ? 0 : d < FAR2 ? 1 : 2;
    }
    if ((this.turn = (this.turn || 0) + 1) % 8 === 1) this.order.sort((a, b) => a.d - a.r - b.d + b.r);
    for (const r of this.order) {
      if (seen && !seen(r.i)) continue;
      if (r.d - r.r > far || (r.r < 0.2 && r.d > 60 * r.r)) continue; // (a pebble far off is nothing)
      S.center.set(r.x, r.y, r.z);
      S.radius = r.r;
      if (frusta.length && !frusta.some((f) => f.intersectsSphere(S))) continue;
      this.one(l, r);
    }
    l.t.needsUpdate = true;
    this.list(l);
    return l.sum;
  }

  shade(F, x) {
    const l = this.sun;
    l.n = l.sum = 0;
    for (const r of this.rocks) {
      if (this.seen && !this.seen(r.i)) continue; // (the lamp is where the eyes are: what they cannot see it does not shine on, and throws no shadow)
      if (r.r < 0.05 || Math.hypot(r.x - x[12], r.y - x[13], r.z - x[14]) - r.r > this.dark) continue;
      S.center.set(r.x, r.y, r.z);
      S.radius = r.r;
      if (F.intersectsSphere(S)) this.one(l, r, Math.max(r.at, this.coarse));
    }
    l.t.needsUpdate = true;
    this.list(l);
  }

  dispose() {
    for (const t of this.tables) t.dispose();
    this.material.dispose();
    this.customDepthMaterial.dispose();
  }
};
