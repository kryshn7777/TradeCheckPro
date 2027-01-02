/**
 * PITCH - light.mjs: the rooms as the game has them, light enough for a headset (public/pitch/data/rooms/*.bin.gz). Run after bake.py:
 *   python3 tools/pitch/heights.py WORK && npm i --no-save meshoptimizer && WORK=... node tools/pitch/light.mjs [room ...]
 * Out of each room's finished mesh: finer where one comes near, with the relief of the scans (relief.mjs); where the loose stones lie (stones.js); three levels of detail, each folded out
 * of the one before (fold.mjs) and with corners of its own. Every corner of a finer level knows which corner of the coarser one it becomes: the headset (vr/look.js) leads it
 * there as you step back, and by the time a cell of three metres changes over, the two are the same. No cracks, nothing that jumps, nothing to hide. Packed with meshopt's codec.
 * More than once: after the first time cover.py puts the rocks before it; sink.py (it needs what --plain writes) says where it must lie deeper so as not to come through them; then sight.py looks
 * what can still be seen of it, and with --seen only that is kept.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier as S, MeshoptEncoder as E } from 'meshoptimizer';
import { loadCave } from './node-cave.mjs';
import { scatter, note } from '../../public/pitch/src/stones.js';
import { wakes } from '../../public/pitch/src/player.js';
import { relief } from './relief.mjs';
import { fold, pieces } from './fold.mjs';
import { pack } from './blobs.mjs';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/pitch/data');
const ROOMS = ['mouth', 'choke', 'dripstone', 'pitch', 'glow', 'crawl', 'crystal', 'camp', 'throat', 'sump', 'river', 'hall'];
const CELL = 3; // metres
const MANY = [110e3, 40e3, 15e3]; // triangles of a room's skin, near / over there / far: most of it lies behind the scanned rocks (cover.py)
await Promise.all([S.ready, E.ready]);
const heights = new Float32Array(Uint8Array.from(fs.readFileSync(path.join(process.env.WORK, 'heights.bin'))).buffer);
const SPANS = { cliff: [10, 8.14, 5, 9], close: [2, 2.7, 2, 2, 2.16, 3, 1.8] }; // (how many metres one picture of each scan covers; heights.py has the same order)
const cave = loadCave(true);
const wake = wakes(cave);

function open(id) {
  const b = zlib.gunzipSync(fs.readFileSync(path.join(DATA, '../../../tools/pitch/raw', `${id}.bin.gz`))); // (bake.py's)
  const n = b.readUInt32LE(0);
  const head = JSON.parse(b.subarray(4, 4 + n));
  const at = (k) => b.subarray(4 + n + head.at[k][0], 4 + n + head.at[k][0] + head.at[k][1]);
  return { head, at };
}

function write(id, head, blobs) {
  const z = pack(head, blobs);
  fs.mkdirSync(path.join(DATA, 'rooms'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'rooms', `${id}.bin.gz`), z);
  return z.length;
}

/** the things people left: the same corners, fewer triangles between them. One list of corners for every part, by its place in the .gltf: "mesh.part" */
function things() {
  const dir = path.join(DATA, '../assets/prop');
  const head = { parts: {} };
  const all = [];
  let n = 0;
  for (const name of fs.readdirSync(dir)) {
    if (name === 'fern_02') continue; // (leaves are as few triangles as they can be)
    const g = JSON.parse(fs.readFileSync(path.join(dir, name, `${name}.gltf`)));
    const bin = fs.readFileSync(path.join(dir, name, g.buffers[0].uri));
    const read = (i, T, k) => {
      const a = g.accessors[i];
      const v = g.bufferViews[a.bufferView];
      const o = (v.byteOffset || 0) + (a.byteOffset || 0);
      if (v.byteStride && v.byteStride !== T.BYTES_PER_ELEMENT * k) throw new Error(`${name}: interleaved`);
      return new T(Uint8Array.from(bin.subarray(o, o + a.count * k * T.BYTES_PER_ELEMENT)).buffer);
    };
    let was = 0;
    let now = 0;
    g.meshes.forEach((m, i) => m.primitives.forEach((q, j) => {
      const ix = Uint32Array.from(read(q.indices, { 5123: Uint16Array, 5125: Uint32Array }[g.accessors[q.indices].componentType], 1));
      const P = read(q.attributes.POSITION, Float32Array, 3);
      const nn = read(q.attributes.NORMAL, Float32Array, 3);
      const uv = read(q.attributes.TEXCOORD_0, Float32Array, 2);
      const A = new Float32Array((P.length / 3) * 5);
      for (let v = 0; v < P.length / 3; v++) A.set([nn[v * 3], nn[v * 3 + 1], nn[v * 3 + 2], uv[v * 2], uv[v * 2 + 1]], v * 5);
      const [t] = S.simplifyWithAttributes(ix, P, 3, A, 5, [0.08, 0.08, 0.08, 0.35, 0.35], null, Math.max(36, Math.ceil((ix.length * 0.14) / 3) * 3), 0.05, ['Prune']);
      head.parts[`${name}.${i}.${j}`] = [n, t.length, g.accessors[q.attributes.POSITION].count];
      all.push(...t);
      n += t.length;
      was += ix.length / 3;
      now += t.length / 3;
    }));
    console.log(name.padEnd(28), `${was} -> ${now} triangles`);
  }
  write('things', head, { i: Uint32Array.from(all) });
}

/**
 * the ground without its small gaps: where there is ground on all sides of a place within a step's width, there is ground. (First as far as it reaches, GAP further on every side, then back
 * again by as much.) A dip or a step of a few hands in the gravel is gravel as well; a wall stays a wall. of(v): how much there is at a corner
 */
const GAP = 0.35;
function closed(L, of) {
  const near = new Map();
  const cell = (v, d = [0, 0, 0]) => [0, 1, 2].map((a) => Math.floor(L.P[v * 3 + a] / GAP) + d[a]).join();
  const skin = [];
  for (let v = 0; v < L.n; v++) if (!L.kind[v]) skin.push(v), near.has(cell(v)) ? near.get(cell(v)).push(v) : near.set(cell(v), [v]);
  const pass = (f, best, over) => {
    const o = new Float32Array(L.n);
    for (const v of skin) {
      let x = f[v];
      for (let n = 0; n < 27 && x !== best; n++)
        for (const w of near.get(cell(v, [(n % 3) - 1, (((n / 3) | 0) % 3) - 1, ((n / 9) | 0) - 1])) || [])
          if (over(f[w], x) && Math.hypot(L.P[w * 3] - L.P[v * 3], L.P[w * 3 + 1] - L.P[v * 3 + 1], L.P[w * 3 + 2] - L.P[v * 3 + 2]) < GAP) x = f[w];
      o[v] = x;
    }
    return o;
  };
  const f = Float32Array.from({ length: L.n }, (_, v) => (L.kind[v] ? 0 : Math.min(1, of(v))));
  return pass(pass(f, 1, (a, b) => a > b), 0, (a, b) => a < b);
}

const asked = process.argv.slice(2).filter((a) => a[0] !== '-');
const only = process.argv.includes('--seen');
if (!asked.length || asked.includes('things')) things();
for (const id of ROOMS.filter((r) => !asked.length || asked.includes(r))) {
  const { head, at } = open(id);
  const room = cave.rooms.find((r) => r.id === id);
  let N = head.verts;
  let raw = Uint8Array.from(at('v'));
  let I = new Uint32Array(Uint8Array.from(at('i')).buffer);
  let sc = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
  let P = new Float32Array(N * 3);
  let A = new Float32Array(N * 11);
  let kind = new Uint8Array(N);
  const seam = new Float32Array(N);
  const thin = new Float32Array(N);
  let dv = new DataView(raw.buffer);
  for (let v = 0; v < N; v++) {
    for (let a = 0; a < 3; a++) P[v * 3 + a] = head.min[a] + dv.getUint16(v * 20 + a * 2, true) * sc[a];
    kind[v] = raw[v * 20 + 6] >> 6;
    thin[v] = dv.getInt8(v * 20 + 11);
    seam[v] = (raw[v * 20 + 7] - 128) / 127;
    for (let a = 0; a < 3; a++) A[v * 11 + a] = dv.getInt8(v * 20 + 8 + a) / 127;
    for (let a = 0; a < 8; a++) A[v * 11 + 3 + a] = raw[v * 20 + 12 + a] / 255;
  }
  let rock = [];
  const glass = head.chunks.filter((c) => c[6]);
  {
    // (corners in one place are one)
    const one = new Map();
    const own = (v) => {
      const k = `${dv.getUint32(v * 20, true)},${dv.getUint32(v * 20 + 4, true) & 0xc0ffff}`;
      if (!one.has(k)) one.set(k, v);
      return one.get(k);
    };
    for (const c of head.chunks)
      for (let i = c[0]; !c[6] && i < c[0] + c[1]; i += 3) {
        if (kind[I[i]] === 1) continue; // (the boulders: the kit's own stand there, whole. cover.py)
        const t = [own(I[i]), own(I[i + 1]), own(I[i + 2])];
        if (t[0] !== t[1] && t[1] !== t[2] && t[2] !== t[0]) rock.push(...t);
      }
  }
  // the skin's own edges, where the next room begins, stay where they are
  const edge = new Map();
  for (let i = 0; i < rock.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = rock[i + k];
      const b = rock[i + ((k + 1) % 3)];
      const key = a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a;
      edge.set(key, (edge.get(key) || 0) + 1);
    }
  let lock = new Uint8Array(N);
  let locked = 0;
  for (const [key, n] of edge) {
    if (n !== 1) continue;
    const a = Math.floor(key / 2 ** 26);
    const b = key % 2 ** 26;
    if (kind[a] === 0 && kind[b] === 0) {
      lock[a] = lock[b] = 1;
      locked++;
    }
  }
  // small triangles where one comes near, larger ones up under the roof
  const ways = [room.guide, room.side || []].flatMap((g) => g.slice(1).map((b, i) => [g[i], b]));
  const reach = (p) => {
    let d = 1e9;
    for (const [a, b] of ways) {
      const e = [0, 1, 2].map((k) => b[k] - a[k]);
      const t = Math.max(0, Math.min(1, [0, 1, 2].reduce((s, k) => s + (p[k] - a[k]) * e[k], 0) / [0, 1, 2].reduce((s, k) => s + e[k] * e[k], 1e-9)));
      d = Math.min(d, Math.hypot(...[0, 1, 2].map((k) => p[k] - a[k] - e[k] * t)));
    }
    return d;
  };
  const N0 = N;
  const more = relief({ P, A, kind, seam, thin, T: rock, lock, H: heights, look: room.look, before: cave.rooms[Math.max(0, room.index - 1)].look.b, spans: SPANS, dist: (x, y, z) => cave.dist(x, y, z), fine: (p) => Math.min(0.3, 0.052 + 0.02 * Math.max(0, reach(p) - 2)) });
  const file = (s) => path.join(process.env.WORK, `${s}_${id}.bin`);
  if (process.argv.includes('--plain')) {
    fs.writeFileSync(file('plain'), Buffer.concat([new Uint32Array([more.n, more.T.length / 3]), Float32Array.from(more.P.subarray(0, more.n * 3)), Float32Array.from({ length: more.n * 3 }, (_, i) => more.A[((i / 3) | 0) * 11 + (i % 3)]), Uint32Array.from(more.T), Uint8Array.from({ length: more.n }, (_, v) => more.kind[v] + 4 * more.lock[v])].map((a) => Buffer.from(a.buffer))));
    continue;
  }
  if (fs.existsSync(file('sink'))) {
    const s = new Float32Array(Uint8Array.from(fs.readFileSync(file('sink'))).buffer);
    if (s.length !== more.n * 3) throw new Error(`${id}: sink.py knew ${s.length / 3} corners, there are ${more.n}`);
    for (let v = 0; v < s.length; v++) more.P[v] += s[v];
  }
  if (only) {
    // what nobody can see behind the rocks is left out, but for a hand's width round what one can
    const s = new Float32Array(Uint8Array.from(fs.readFileSync(path.join(process.env.WORK, `seen_${id}.bin`))).buffer);
    const G = 0.2;
    const at = new Set();
    for (let i = 0; i < s.length; i += 3) {
      const c = [0, 1, 2].map((a) => Math.round(s[i + a] / G));
      for (let n = 0; n < 27; n++) at.add(`${c[0] + (n % 3) - 1},${c[1] + (((n / 3) | 0) % 3) - 1},${c[2] + ((n / 9) | 0) - 1}`);
    }
    const keep = [];
    for (let i = 0; i < more.T.length; i += 3) {
      const t = [more.T[i], more.T[i + 1], more.T[i + 2]];
      if (more.kind[t[0]] !== 0 || at.has([0, 1, 2].map((a) => Math.round((more.P[t[0] * 3 + a] + more.P[t[1] * 3 + a] + more.P[t[2] * 3 + a]) / 3 / G)).join())) keep.push(...t);
    }
    more.T = Uint32Array.from(keep);
  }
  // (the relief and what has sunk reach further than the room did: nothing may be cut off at its edge)
  for (const v of new Set(more.T)) for (let a = 0; a < 3; a++) (head.min[a] = Math.min(head.min[a], more.P[v * 3 + a])), (head.max[a] = Math.max(head.max[a], more.P[v * 3 + a]));
  sc = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
  // ---- three levels. Each: the corners' places (from the room's middle), their eleven numbers, the two bytes that say what they are, how thin it is there, and the triangles
  const mid = [0, 1, 2].map((a) => (head.min[a] + head.max[a]) / 2);
  const kindOf = more.kind;
  const seamOf = more.seam;
  const C = new Float64Array(more.n * 3);
  for (let v = 0; v < more.n; v++) for (let a = 0; a < 3; a++) C[v * 3 + a] = more.P[v * 3 + a] - mid[a];
  const near = new Float32Array(more.n);
  for (let v = 0; v < more.n; v++) near[v] = Math.min(0.05, 0.011 + 0.01 * Math.max(0, reach([more.P[v * 3], more.P[v * 3 + 1], more.P[v * 3 + 2]]) - 2.6));
  for (let v = 0; v < more.n; v++) if (kindOf[v] === 0 && more.A[v * 11 + 1] < 0.55 && !(room.look.flow > 0 && more.A[v * 11 + 9] > 0.3)) near[v] = 0.05; // (it lies behind rocks)
  const seamed = Uint8Array.from({ length: more.n }, (_, v) => +(more.lock[v] === 1)); // (where the next room begins)
  const say = [];
  const levels = [];
  /** how large every boulder and every dripstone is: { lo, hi, n: triangles, size, thick }, by the number pieces() gives it */
  const sizes3 = (T, part, kinds, at) => {
    const box = new Map();
    for (const v of T) {
      if (!kinds[v]) continue;
      if (!box.has(part[v])) box.set(part[v], { lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], n: 0, deep: -1, d: 1e9 });
      const b = box.get(part[v]);
      for (let a = 0; a < 3; a++) (b.lo[a] = Math.min(b.lo[a], at[v * 3 + a])), (b.hi[a] = Math.max(b.hi[a], at[v * 3 + a]));
      b.n += 1 / 3;
    }
    for (const b of box.values()) (b.size = Math.hypot(...b.hi.map((h, a) => h - b.lo[a]))), (b.mid = b.hi.map((h, a) => (h + b.lo[a]) / 2)), (b.full = b.skin = 0);
    for (let i = 0; i < T.length; i += 3) {
      const b = box.get(part[T[i]]);
      if (!b) continue;
      const [p, q, r] = [0, 1, 2].map((k) => [0, 1, 2].map((a) => at[T[i + k] * 3 + a] - b.mid[a]));
      const n = [0, 1, 2].map((a) => (q[(a + 1) % 3] - p[(a + 1) % 3]) * (r[(a + 2) % 3] - p[(a + 2) % 3]) - (q[(a + 2) % 3] - p[(a + 2) % 3]) * (r[(a + 1) % 3] - p[(a + 1) % 3]));
      b.full += (p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) / 6;
      b.skin += Math.hypot(...n) / 2;
    }
    for (const b of box.values()) b.thick = Math.max(0.01, (2 * Math.abs(b.full)) / (b.skin + 1e-9)); // (of a curtain: how thick it is; of a dripstone: as good as half of that)
    return box;
  };
  // (what may be taken from a stone goes by its size, and some of its faces stay, or a pebble ends as one triangle that hangs in the air)
  const LEAST = [[70, 240], [48, 90], [20, 40]];
  const OF = [0.022, 0.06, 0.12];
  const THICK = [0.25, 0.4, 0.8]; // (nor may one side of a thin thing come through the other)
  const DRIP = [0.014, 0.045, 0.12]; // (a dripstone stands there smooth and by itself: one sees every corner of its outline)
  const less = (b, k, kd) => Math.min(b.size * OF[k], b.thick * THICK[k], kd === 2 ? DRIP[k] : 1);
  {
    const part = pieces(more.T, more.n);
    const box = sizes3(more.T, part, kindOf, C);
    let f = fold({
      P: C, A: more.A, T: more.T, fixed: seamed, want: MANY[0],
      most: (v) => (kindOf[v] ? Math.min(near[v], less(box.get(part[v]), 0, kindOf[v])) : near[v]),
      least: (p) => ((b) => (b ? Math.min(b.n, LEAST[0][0] + (LEAST[0][1] - LEAST[0][0]) * Math.min(1, b.size)) : 0))(box.get(p)),
    });
    say.push(f.err);
    // (a long shaft has more rock than a headset should carry: then a little more may go, where nobody comes near)
    for (let more_ = 1.4; f.T.length / 3 > MANY[0] * 1.18 && more_ < 2; more_ *= 1.4) {
      const again = pieces(f.T, more.n);
      const size = sizes3(f.T, again, kindOf, C);
      f = fold({ P: C, A: more.A, T: f.T, fixed: seamed, want: MANY[0] * 1.15, most: (v) => (near[v] < 0.0115 ? near[v] : kindOf[v] ? Math.min(near[v] * more_, less(size.get(again[v]), 0, kindOf[v])) : near[v] * more_), least: (p) => size.get(p)?.n || 0 });
      say[0] = more_;
    }
    const no = new Int32Array(more.n).fill(-1);
    const used = [];
    for (const v of f.T) if (no[v] < 0) (no[v] = used.length), used.push(v);
    levels.push({
      n: used.length,
      P: Float64Array.from({ length: used.length * 3 }, (_, i) => C[used[(i / 3) | 0] * 3 + (i % 3)]),
      A: Float32Array.from({ length: used.length * 11 }, (_, i) => more.A[used[(i / 11) | 0] * 11 + (i % 11)]),
      kind: Uint8Array.from(used, (v) => kindOf[v]), seam: Float32Array.from(used, (v) => seamOf[v]), up: Float32Array.from(used, (v) => more.up[v]), thin: Float32Array.from(used, (v) => more.thin[v]), fixed: Uint8Array.from(used, (v) => seamed[v]),
      T: Uint32Array.from(f.T, (v) => no[v]),
    });
  }
  for (const k of [1, 2]) {
    const L = levels[k - 1];
    const part = pieces(L.T, L.n);
    // how large each piece is; the small ones sink into the ground
    const box = sizes3(L.T, part, L.kind, L.P);
    const gone = (v) => L.kind[v] === 1 && box.get(part[v]).size < [0, 0.1, 0.24][k];
    const T = [];
    const which = [];
    for (let i = 0; i < L.T.length; i += 3) {
      if (!gone(L.T[i])) which.push(i / 3), T.push(L.T[i], L.T[i + 1], L.T[i + 2]);
      else
        for (let j = 0; j < 3; j++) {
          const v = L.T[i + j];
          const b = box.get(part[v]);
          const d = cave.dist(L.P[v * 3] + mid[0], L.P[v * 3 + 1] + mid[1], L.P[v * 3 + 2] + mid[2]);
          if (d < b.d) (b.d = d), (b.deep = v);
        }
    }
    const f = fold({
      P: L.P, A: L.A, T, fixed: L.fixed, want: MANY[k],
      most: (v) => (L.kind[v] ? Math.min([0, 0.09, 0.45][k], less(box.get(part[v]), k, L.kind[v])) : [0, 0.09, 0.45][k]),
      least: (p) => ((b) => (b ? Math.min(b.n * 0.7, LEAST[k][0] + (LEAST[k][1] - LEAST[k][0]) * Math.min(1, b.size)) : 0))(box.get(p)),
    });
    say.push(f.err);
    // the next level's corners: where they were, but what they are is the mean of all that went into them
    const no = new Int32Array(L.n).fill(-1);
    const used = [];
    const into = Int32Array.from({ length: L.n }, (_, v) => (L.kind[v] === 1 && box.get(part[v])?.deep >= 0 ? box.get(part[v]).deep : f.to[v]));
    for (let v = 0; v < L.n; v++) if (no[into[v]] < 0) (no[into[v]] = used.length), used.push(into[v]);
    L.to = Int32Array.from(into, (v) => no[v]);
    const M = { n: used.length, P: new Float64Array(used.length * 3), A: new Float32Array(used.length * 11), kind: Uint8Array.from(used, (v) => L.kind[v]), seam: new Float32Array(used.length), thin: new Float32Array(used.length), up: new Float32Array(used.length), fixed: Uint8Array.from(used, (v) => L.fixed[v]) };
    const w = new Float64Array(L.n);
    for (let i = 0; i < L.T.length; i += 3) {
      const [a, b, c] = [L.T[i] * 3, L.T[i + 1] * 3, L.T[i + 2] * 3];
      const u = [0, 1, 2].map((q) => L.P[b + q] - L.P[a + q]);
      const x = [0, 1, 2].map((q) => L.P[c + q] - L.P[a + q]);
      const s = Math.hypot(u[1] * x[2] - u[2] * x[1], u[2] * x[0] - u[0] * x[2], u[0] * x[1] - u[1] * x[0]) + 1e-9;
      for (const v of [a, b, c]) w[v / 3] += s;
    }
    const sum = new Float64Array(M.n);
    for (let v = 0; v < L.n; v++) {
      const t = L.to[v];
      if (M.fixed[t]) continue;
      sum[t] += w[v];
      for (let q = 0; q < 11; q++) M.A[t * 11 + q] += L.A[v * 11 + q] * w[v];
      M.seam[t] += L.seam[v] * w[v];
      M.thin[t] += L.thin[v] * w[v];
      M.up[t] += L.up[v] * w[v];
    }
    used.forEach((v, t) => {
      for (let a = 0; a < 3; a++) M.P[t * 3 + a] = L.P[v * 3 + a];
      const s = M.fixed[t] || !(sum[t] > 0) ? 0 : 1 / sum[t];
      for (let q = 0; q < 11; q++) M.A[t * 11 + q] = s ? M.A[t * 11 + q] * s : L.A[v * 11 + q];
      M.seam[t] = s ? M.seam[t] * s : L.seam[v];
      M.thin[t] = s ? M.thin[t] * s : L.thin[v];
      M.up[t] = s ? M.up[t] * s : L.up[v];
      const l = Math.hypot(M.A[t * 11], M.A[t * 11 + 1], M.A[t * 11 + 2]) || 1;
      for (let q = 0; q < 3; q++) M.A[t * 11 + q] /= l;
    });
    M.T = Uint32Array.from(f.T, (v) => no[v]);
    M.from = Uint32Array.from(f.id, (t) => which[t]); // (which triangle of the finer level each one was)
    levels.push(M);
  }
  // what lies on the ground lies where it is level. The eye is told of soft slopes (the corners' directions are eased), but a step is steep however soft it looks: no loose stone lies there. The ground
  // itself goes on over it (L.soil), a small bank of it, laid on from the side (ground() in vr/look.js): bare rock there, a hand high, was a smear in the middle of the gravel
  for (const L of levels) {
    const sum = new Float64Array(L.n);
    const ups = new Float64Array(L.n);
    const least = new Float64Array(L.n).fill(1);
    for (let i = 0; i < L.T.length; i += 3) {
      const t = [L.T[i], L.T[i + 1], L.T[i + 2]];
      const [u, x] = [1, 2].map((k) => [0, 1, 2].map((q) => L.P[t[k] * 3 + q] - L.P[t[0] * 3 + q]));
      const y = u[2] * x[0] - u[0] * x[2];
      const s = Math.hypot(u[1] * x[2] - u[2] * x[1], y, u[0] * x[1] - u[1] * x[0]);
      if (s > 1e-7) for (const v of t) (sum[v] += s), (ups[v] += y), (least[v] = Math.min(least[v], y / s));
    }
    const flow = room.look.flow > 0;
    L.soil = closed(L, (v) => Math.max(L.A[v * 11 + 8], flow ? 0 : L.A[v * 11 + 9] * Math.max(0, Math.min(1, (L.A[v * 11 + 1] - 0.6) / 0.25))));
    for (let v = 0; v < L.n; v++) {
      if (L.kind[v] || !sum[v]) {
        L.soil[v] = L.A[v * 11 + 8];
        continue;
      }
      const lies = Math.max(0, Math.min(1, ((ups[v] / sum[v]) * 0.6 + least[v] * 0.4 - 0.5) / 0.24));
      if (!flow) L.A[v * 11 + 9] *= lies;
      L.A[v * 11 + 8] *= lies;
      L.soil[v] = Math.max(L.A[v * 11 + 8], L.soil[v] * (1 - L.A[v * 11 + 9])); // (under loose stones they are what one sees)
    }
  }
  // ---- as the headset wants them: twenty bytes a corner, one level after the other
  const raws = levels.map((L) => {
    const b = new Uint8Array(L.n * 20);
    const d = new DataView(b.buffer);
    for (let v = 0; v < L.n; v++) {
      const o = v * 20;
      for (let a = 0; a < 3; a++) d.setUint16(o + a * 2, Math.max(0, Math.min(65535, Math.round((L.P[v * 3 + a] + mid[a] - head.min[a]) / sc[a]))), true);
      b[o + 6] = L.kind[v] * 64;
      b[o + 7] = Math.round(L.seam[v] * 127 + 128);
      for (let a = 0; a < 3; a++) d.setInt8(o + 8 + a, Math.round(L.A[v * 11 + a] * 127));
      d.setInt8(o + 11, Math.round(L.kind[v] < 2 ? L.up[v] * 127 : L.thin[v])); // (of dripstone: how thin it is; of rock: how far it stands out of what is round it)
      for (let a = 0; a < 8; a++) b[o + 12 + a] = Math.round(Math.max(0, Math.min(1, L.A[v * 11 + 3 + a])) * 255);
    }
    return b;
  });
  // cells of three metres: a triangle of a coarser level belongs to the cell of the one it was
  const cells = new Map();
  const cellOf = [];
  levels.forEach((L, k) => {
    cellOf[k] = new Int32Array(L.T.length / 3);
    for (let i = 0; i < L.T.length; i += 3) {
      let c;
      if (k) c = cellOf[k - 1][L.from[i / 3]];
      else {
        const key = [0, 1, 2].map((a) => Math.floor((L.P[L.T[i] * 3 + a] + L.P[L.T[i + 1] * 3 + a] + L.P[L.T[i + 2] * 3 + a]) / 3 / CELL)).join();
        if (!cells.has(key)) cells.set(key, { no: cells.size, cr: 0, lod: [[], [], []] });
        c = cells.get(key).no;
      }
      cellOf[k][i / 3] = c;
    }
  });
  const lots = [...cells.values()];
  levels.forEach((L, k) => cellOf[k].forEach((c, t) => lots[c].lod[k].push(L.T[t * 3], L.T[t * 3 + 1], L.T[t * 3 + 2])));
  for (const c of lots) {
    c.lo = [1e9, 1e9, 1e9];
    c.hi = [-1e9, -1e9, -1e9];
    for (const v of c.lod[0]) for (let a = 0; a < 3; a++) (c.lo[a] = Math.min(c.lo[a], levels[0].P[v * 3 + a] + mid[a])), (c.hi[a] = Math.max(c.hi[a], levels[0].P[v * 3 + a] + mid[a]));
  }
  const loose = scatter({ min: head.min, max: head.max, raw: raws[0], index: levels[0].T, ranges: [[0, levels[0].T.length]], round: room.look.floor === 4, deep: room.water?.y, dist: (x, y, z) => cave.dist(x, y, z), seed: room.index + 1, clear: [wake[room.index]] });
  levels.forEach((L, k) => L.soil.forEach((x, v) => (raws[k][v * 20 + 17] = Math.round(Math.max(0, Math.min(1, x)) * 255))));
  const home = new Map();
  for (const s of loose.list) {
    let best = 0;
    let far = 1e9;
    lots.forEach((o, i) => {
      const d = Math.hypot(...[s.x, s.y, s.z].map((x, a) => Math.max(o.lo[a] - x, 0, x - o.hi[a])));
      if (d < far) (far = d), (best = i);
    });
    const o = lots[best];
    [s.x, s.y, s.z].forEach((x, a) => ((o.lo[a] = Math.min(o.lo[a], x - s.r)), (o.hi[a] = Math.max(o.hi[a], x + s.r))));
    home.set(s, best);
  }
  const sizes = levels.map((L) => L.n);
  const base = [0, sizes[0], sizes[0] + sizes[1]];
  const glassAt = base[2] + sizes[2];
  // (crystals: few triangles, and what their corners say cannot be added up: the same ones at every distance)
  const shard = new Map();
  for (const c of glass) {
    const t = [];
    for (let i = c[0]; i < c[0] + c[1]; i++) {
      if (!shard.has(I[i])) shard.set(I[i], shard.size);
      t.push(shard.get(I[i]));
    }
    const at = [0, 1, 2].map((a) => Array.from(I.subarray(c[0], c[0] + c[1]), (v) => P[v * 3 + a]));
    lots.push({ cr: 1, lod: [t], lo: at.map((l) => l.reduce((m, x) => Math.min(m, x))), hi: at.map((l) => l.reduce((m, x) => Math.max(m, x))) });
  }
  const total = glassAt + shard.size;
  const both = new Uint8Array(total * 20);
  const to = new Uint32Array(total);
  for (let k = 0; k < 3; k++) {
    both.set(raws[k], base[k] * 20);
    for (let v = 0; v < sizes[k]; v++) {
      const t = k === 2 ? -1 : levels[k].to[v];
      to[base[k] + v] = t < 0 ? base[k] + v : base[k + 1] + t;
    }
  }
  const places = new DataView(both.buffer);
  for (const [v, i] of shard) {
    both.set(raw.subarray(v * 20, v * 20 + 20), (glassAt + i) * 20);
    for (let a = 0; a < 3; a++) places.setUint16((glassAt + i) * 20 + a * 2, Math.round((P[v * 3 + a] - head.min[a]) / sc[a]), true);
    to[glassAt + i] = glassAt + i;
  }

  // corners in the order they are used, level by level; triangles in the order a GPU likes
  const map = new Int32Array(total).fill(-1);
  const order = [];
  const ix = [];
  const tris = [0, 0, 0];
  let n = 0;
  const put = (v) => {
    if (map[v] < 0) (map[v] = order.length), order.push(v);
    return map[v];
  };
  for (const k of [0, 1, 2]) {
    for (const c of lots) {
      c.at ||= [];
      if (c.cr && k) {
        c.at.push(c.at[0]);
        tris[k] += c.at[0][1] / 3;
        continue;
      }
      const o = Uint32Array.from(c.lod[k], (v) => v + (c.cr ? glassAt : base[k]));
      const [re, used] = o.length ? E.reorderMesh(o, true, false) : [[], 0]; // (numbers the corners anew: turned back here)
      const back = new Uint32Array(used);
      re.forEach((q, v) => q !== 0xffffffff && (back[q] = v));
      for (let i = 0; i < o.length; i++) ix.push(put(back[o[i]]));
      c.at.push([n, o.length]);
      n += o.length;
      tris[k] += o.length / 3;
    }
    for (let v = base[k]; v < base[k] + sizes[k]; v++) if (k) put(v); // (the ones no triangle uses, but some corner goes to)
  }
  const chunks = lots.map((c) => {
    const m = c.lo.map((v, a) => (v + c.hi[a]) / 2);
    const h = c.lo.map((v, a) => (c.hi[a] - v) / 2);
    return [...c.at[0], ...m.map((v) => +v.toFixed(2)), +(Math.hypot(...h) + 0.01).toFixed(2), c.cr, ...c.at[1], ...c.at[2], ...h.map((v) => +(v + 0.01).toFixed(2))];
  });
  const V = new Uint8Array(order.length * 20);
  const W = new Uint32Array(order.length);
  const level = (v) => (v >= glassAt ? 3 : v >= base[2] ? 2 : v >= base[1] ? 1 : 0);
  order.forEach((v, i) => (V.set(both.subarray(v * 20, v * 20 + 20), i * 20), (W[i] = map[to[v]] * 4 + level(v))));
  const index = Uint32Array.from(ix);
  const blobs = {
    v: E.encodeVertexBufferLevel(V, order.length, 20, 3, 0),
    i: E.encodeIndexBuffer(new Uint8Array(index.buffer), index.length, 4),
    m: E.encodeVertexBufferLevel(new Uint8Array(W.buffer), order.length, 4, 3, 0),
    s: note(head, loose.list, (s) => home.get(s)), // (the loose stones: where they lie. They are made when the room is loaded)
  };
  if (head.worms) blobs.w = Uint8Array.from(at('w'));
  const wide = chunks.reduce((m, c) => (c[6] ? m : Math.max(m, 2 * c[5])), 0);
  const z = write(id, { ...head, verts: order.length, tris: tris[0], index: index.length, chunks, packed: 1, wide: +wide.toFixed(2) }, blobs);
  console.log(id.padEnd(10), `${head.tris} -> ${more.T.length / 3} -> ${tris.join(' / ')} triangles, ${sizes.join(' / ')} corners, ${lots.length} cells up to ${wide.toFixed(1)} m, ${loose.list.length} stones on ${loose.ground.toFixed(0)} m2, steps of ${say.slice(0, 3).map((e) => e.toFixed(2)).join(' / ')} of what is allowed, edges kept ${locked}, ${(z / 1e6).toFixed(2)} MB`);
}
