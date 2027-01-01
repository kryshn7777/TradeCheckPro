/**
 * PITCH - light.mjs: the rooms again, light enough for a headset (public/pitch/data/vr/*.bin.gz). Run after bake.py:
 *   python3 tools/pitch/heights.py WORK && npm i --no-save meshoptimizer && WORK=... node tools/pitch/light.mjs [room ...]
 * Out of each room's finished mesh: finer where one comes near, with the relief of the scans (relief.mjs); loose stones (stones.js); three levels of detail for every
 * cell of four and a half metres (near, over there, far; the edges of a cell never change, so there are no cracks between them), ordered for the GPU, packed with meshopt's codec.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier as S, MeshoptEncoder as E } from 'meshoptimizer';
import { loadCave } from './node-cave.mjs';
import { stones } from '../../public/pitch/src/stones.js';
import { wakes } from '../../public/pitch/src/player.js';
import { relief } from './relief.mjs';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/pitch/data');
const ROOMS = ['mouth', 'choke', 'dripstone', 'pitch', 'glow', 'crawl', 'crystal', 'camp', 'throat', 'sump'];
const CELL = 4.5; // metres
const HERE = 250e3; // triangles a room has close up, within reach of the way through it
const THERE = 180e3; // and everywhere else
const LOD = [[0.3, 0.05], [0.05, 0.3]]; // of those: how many are left, and how much may change (metres, with what light and bumps are worth counted in)
await Promise.all([S.ready, E.ready]);
const heights = new Float32Array(Uint8Array.from(fs.readFileSync(path.join(process.env.WORK, 'heights.bin'))).buffer);
const SPANS = { cliff: [10, 8.14, 5, 9], close: [2, 2.7, 2, 2, 2.16, 3, 1.8] }; // (rock.js: CLIFF_SPAN, CLOSE_SPAN)
const cave = loadCave();
const wake = wakes(cave);

function open(id) {
  const b = zlib.gunzipSync(fs.readFileSync(path.join(DATA, `${id}.bin.gz`)));
  const n = b.readUInt32LE(0);
  const head = JSON.parse(b.subarray(4, 4 + n));
  const at = (k) => b.subarray(4 + n + head.at[k][0], 4 + n + head.at[k][0] + head.at[k][1]);
  return { head, at };
}

function write(id, head, blobs) {
  head.at = {};
  const o = [];
  let off = 0;
  for (const k in blobs) {
    const b = Buffer.from(blobs[k].buffer, blobs[k].byteOffset, blobs[k].byteLength);
    head.at[k] = [off, b.length];
    const pad = -off - b.length & 3;
    o.push(b, Buffer.alloc(pad));
    off += b.length + pad;
  }
  let h = Buffer.from(JSON.stringify(head));
  h = Buffer.concat([h, Buffer.alloc(-h.length & 3, 32)]);
  const n = Buffer.alloc(4);
  n.writeUInt32LE(h.length);
  const z = zlib.gzipSync(Buffer.concat([n, h, ...o]), { level: 9 });
  fs.mkdirSync(path.join(DATA, 'vr'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'vr', `${id}.bin.gz`), z);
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

const asked = process.argv.slice(2);
if (!asked.length || asked.includes('things')) things();
for (const id of ROOMS.filter((r) => !asked.length || asked.includes(r))) {
  const { head, at } = open(id);
  const room = cave.rooms.find((r) => r.id === id);
  let N = head.verts;
  let raw = Uint8Array.from(at('v'));
  let I = new Uint32Array(Uint8Array.from(at('i')).buffer);
  const sc = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
  const ext = Math.max(...[0, 1, 2].map((a) => head.max[a] - head.min[a]));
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
  const glass = [];
  for (const c of head.chunks) for (let i = c[0]; i < c[0] + c[1]; i++) (c[6] ? glass : rock).push(I[i]);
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
  {
    const b = new Uint8Array(more.n * 20);
    b.set(raw);
    dv = new DataView(b.buffer);
    for (let v = 0; v < more.n; v++) {
      if (v < N0 && more.kind[v] !== 0) continue; // (crystals say other things with these bytes, and stay what they were)
      const o = v * 20;
      for (let a = 0; a < 3; a++) dv.setUint16(o + a * 2, Math.max(0, Math.min(65535, Math.round((more.P[v * 3 + a] - head.min[a]) / sc[a]))), true);
      if (v >= N0) {
        b[o + 6] = more.kind[v] * 64;
        b[o + 7] = Math.round(more.seam[v] * 127 + 128);
      }
      for (let a = 0; a < 3; a++) dv.setInt8(o + 8 + a, Math.round(more.A[v * 11 + a] * 127));
      for (let a = 0; a < 8; a++) b[o + 12 + a] = Math.round(more.A[v * 11 + 3 + a] * 255);
    }
    for (let v = N0; v < more.n; v++) dv.setInt8(v * 20 + 11, Math.round(more.thin[v]));
    raw = b;
    ({ P, A, kind, lock, T: rock } = more);
    N = more.n;
  }
  // what a difference in an attribute is worth, in metres
  const W = [0.035, 0.035, 0.035, 0.12, 0.12, 0.12, 0.05, 0.04, 0.04, 0.04, 0.02].map((m) => m / ext);

  // dripstone on its own: a curtain three centimetres thick is torn paper if its rim may move by two
  const split = (t) => {
    const o = [[], []];
    for (let i = 0; i < t.length; i += 3) o[kind[t[i]] === 2 ? 1 : 0].push(t[i], t[i + 1], t[i + 2]);
    return o.map((q) => Uint32Array.from(q));
  };
  const less = (t, keep, err, flags, hold = null) => (t.length < 120 ? [t, 0] : S.simplifyWithAttributes(t, P, 3, A, 11, W, hold, Math.min(t.length, Math.ceil(keep / 3) * 3), err, [...flags, 'ErrorAbsolute']));
  const [stone, drip] = split(rock);
  const sheer = [[], []];
  for (let i = 0; i < drip.length; i += 3) sheer[raw[drip[i] * 20 + 11] > 70 ? 0 : 1].push(drip[i], drip[i + 1], drip[i + 2]);
  const d0 = [...less(Uint32Array.from(sheer[0]), 12e3 * 3, 0.014, [], lock)[0], ...less(Uint32Array.from(sheer[1]), 30e3 * 3, 0.035, [], lock)[0]];
  // and the rock in two parts: small pieces where you walk and climb, large ones where you never are (the line between them stays as it is)
  const by = [[], []];
  for (let i = 0; i < stone.length; i += 3) by[reach([P[stone[i] * 3], P[stone[i] * 3 + 1], P[stone[i] * 3 + 2]]) < 2.8 ? 0 : 1].push(stone[i], stone[i + 1], stone[i + 2]);
  const [n0, e0] = less(Uint32Array.from(by[0]), HERE * 3, 0.006, ['LockBorder'], lock);
  const [n1, e1] = less(Uint32Array.from(by[1]), THERE * 3, 0.06, ['LockBorder'], lock);
  const near = Uint32Array.from([...n0, ...n1, ...d0]);

  // cells of four and a half metres; each in three levels
  const cells = new Map();
  for (let i = 0; i < near.length; i += 3) {
    const k = [0, 1, 2].map((a) => Math.floor((P[near[i] * 3 + a] + P[near[i + 1] * 3 + a] + P[near[i + 2] * 3 + a]) / 3 / CELL)).join();
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(near[i], near[i + 1], near[i + 2]);
  }
  const lots = [...cells.values()].map((t) => ({ cr: 0, lod: [Uint32Array.from(t)] }));
  for (const c of head.chunks) if (c[6]) lots.push({ cr: 1, lod: [I.slice(c[0], c[0] + c[1])] });
  const tris = [0, 0, 0];
  for (const c of lots) {
    const full = c.lod[0];
    for (const [keep, err] of LOD) {
      const last = c.lod.at(-1);
      if (c.cr) {
        const [t] = less(last, full.length * keep, err, ['LockBorder', 'Sparse']);
        c.lod.push(t.length ? t : last);
        continue;
      }
      const [a, b] = split(last);
      const [a0, b0] = split(full);
      c.lod.push(Uint32Array.from([...less(a, a0.length * keep, err, ['LockBorder', 'Sparse'])[0], ...less(b, b0.length * keep, err / 3, ['LockBorder', 'Sparse'])[0]]));
    }
    c.lod.forEach((t, k) => (tris[k] += t.length / 3));
    const lo = [1e9, 1e9, 1e9];
    const hi = [-1e9, -1e9, -1e9];
    for (const v of full) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], P[v * 3 + a])), (hi[a] = Math.max(hi[a], P[v * 3 + a]));
    c.c = lo.map((v, a) => (v + hi[a]) / 2);
    c.r = 0;
    for (const v of full) c.r = Math.max(c.r, Math.hypot(P[v * 3] - c.c[0], P[v * 3 + 1] - c.c[1], P[v * 3 + 2] - c.c[2]));
  }

  // loose stones: each belongs to the cell it lies in, and has its own three levels there
  const loose = stones({ min: head.min, max: head.max, raw, index: near, ranges: [[0, near.length]], round: room.look.floor === 4, deep: room.water?.y, dist: (x, y, z) => cave.dist(x, y, z), seed: room.index + 1, clear: [wake[room.index]] });
  const mine = [0, 0, 0];
  const own = lots.filter((c) => !c.cr).map((c) => ({ c, more: [[], [], []] }));
  for (const s of loose.list) {
    let best = null;
    let far = 1e9;
    for (const o of own) {
      const d = Math.hypot(o.c.c[0] - s.x, o.c.c[1] - s.y, o.c.c[2] - s.z) - o.c.r;
      if (d < far) (far = d), (best = o);
    }
    best.c.r = Math.max(best.c.r, Math.hypot(best.c.c[0] - s.x, best.c.c[1] - s.y, best.c.c[2] - s.z) + s.r);
    s.lod.forEach((t, k) => {
      for (const v of t) best.more[k].push(v + N);
      mine[k] += t.length / 3;
    });
  }
  for (const { c, more } of own) c.lod = c.lod.map((t, k) => (more[k].length ? Uint32Array.from([...t, ...more[k]]) : t));
  mine.forEach((t, k) => (tris[k] += t));
  const both = new Uint8Array(raw.length + loose.raw.length);
  both.set(raw);
  both.set(loose.raw, raw.length);

  // corners in the order they are used; triangles in the order a GPU likes
  const map = new Int32Array(N + loose.n).fill(-1);
  const order = [];
  const chunks = [];
  const ix = [];
  let n = 0;
  for (const c of lots) {
    c.at = [];
    for (const t of c.lod) {
      const o = Uint32Array.from(t);
      const [to, used] = E.reorderMesh(o, true, false); // (numbers the corners anew: turned back here)
      const back = new Uint32Array(used);
      to.forEach((k, v) => k !== 0xffffffff && (back[k] = v));
      for (let i = 0; i < o.length; i++) {
        const v = back[o[i]];
        if (map[v] < 0) (map[v] = order.length), order.push(v);
        ix.push(map[v]);
      }
      c.at.push([n, o.length]);
      n += o.length;
    }
    chunks.push([...c.at[0], ...c.c.map((v) => +v.toFixed(2)), +c.r.toFixed(2), c.cr, ...c.at[1], ...c.at[2]]);
  }
  const V = new Uint8Array(order.length * 20);
  order.forEach((v, i) => V.set(both.subarray(v * 20, v * 20 + 20), i * 20));
  const index = Uint32Array.from(ix);
  const blobs = {
    v: E.encodeVertexBufferLevel(V, order.length, 20, 3, 0),
    i: E.encodeIndexBuffer(new Uint8Array(index.buffer), index.length, 4),
  };
  if (head.worms) blobs.w = Uint8Array.from(at('w'));
  const out = { ...head, verts: order.length, tris: tris[0], index: index.length, chunks, packed: 1 };
  const z = write(id, out, blobs);
  console.log(id.padEnd(10), `${head.tris} -> ${rock.length / 3} -> ${tris.join(' / ')} triangles, ${order.length} corners, ${lots.length} cells, ${loose.list.length} stones (${mine.join(' / ')}) on ${loose.ground.toFixed(0)} m2, ${d0.length / 3} of them dripstone, ${n0.length / 3} within reach, error ${e0.toFixed(4)} there and ${e1.toFixed(4)} elsewhere, edges kept ${locked}, ${(z / 1e6).toFixed(2)} MB`);
}
