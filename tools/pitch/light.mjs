/**
 * PITCH - light.mjs: the rooms again, light enough for a headset (public/pitch/data/vr/*.bin.gz). Run after bake.py:
 *   npm i --no-save meshoptimizer && node tools/pitch/light.mjs [room ...]
 * Out of each room's finished mesh: the corners that matter (nothing is moved, so light, wetness and normals stay what they were), three levels of detail for every
 * seven-metre cell (near, over there, far; the edges of a cell never change, so there are no cracks between them), ordered for the GPU, packed with meshopt's codec.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier as S, MeshoptEncoder as E } from 'meshoptimizer';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/pitch/data');
const ROOMS = ['mouth', 'choke', 'dripstone', 'pitch', 'glow', 'crawl', 'crystal', 'camp', 'throat', 'sump'];
const NEAR = 165e3; // triangles a room has close up
const LOD = [[0.3, 0.1], [0.08, 0.4]]; // of those: how many are left, and how much may change (metres, with what light and bumps are worth counted in)
await Promise.all([S.ready, E.ready]);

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
  const N = head.verts;
  const raw = Uint8Array.from(at('v'));
  const I = new Uint32Array(Uint8Array.from(at('i')).buffer);
  const dv = new DataView(raw.buffer);
  const P = new Float32Array(N * 3);
  const A = new Float32Array(N * 11);
  const sc = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
  const ext = Math.max(...[0, 1, 2].map((a) => head.max[a] - head.min[a]));
  const kind = new Uint8Array(N);
  for (let v = 0; v < N; v++) {
    for (let a = 0; a < 3; a++) P[v * 3 + a] = head.min[a] + dv.getUint16(v * 20 + a * 2, true) * sc[a];
    kind[v] = raw[v * 20 + 6] >> 6;
    for (let a = 0; a < 3; a++) A[v * 11 + a] = dv.getInt8(v * 20 + 8 + a) / 127;
    for (let a = 0; a < 8; a++) A[v * 11 + 3 + a] = raw[v * 20 + 12 + a] / 255;
  }
  // what a difference in an attribute is worth, in metres
  const W = [0.035, 0.035, 0.035, 0.12, 0.12, 0.12, 0.05, 0.04, 0.04, 0.04, 0.02].map((m) => m / ext);

  const rock = [];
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
  const lock = new Uint8Array(N);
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
  const [near, e0] = S.simplifyWithAttributes(Uint32Array.from(rock), P, 3, A, 11, W, lock, NEAR * 3, 0.06, ['ErrorAbsolute']);

  // cells of seven metres, as bake.py has them; each in three levels
  const cells = new Map();
  for (let i = 0; i < near.length; i += 3) {
    const k = [0, 1, 2].map((a) => Math.floor((P[near[i] * 3 + a] + P[near[i + 1] * 3 + a] + P[near[i + 2] * 3 + a]) / 21)).join();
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
      const [t] = last.length < 120 ? [last] : S.simplifyWithAttributes(last, P, 3, A, 11, W, null, Math.ceil((full.length * keep) / 3) * 3, err, ['LockBorder', 'ErrorAbsolute', 'Sparse']);
      c.lod.push(t.length ? t : last);
    }
    c.lod.forEach((t, k) => (tris[k] += t.length / 3));
    const lo = [1e9, 1e9, 1e9];
    const hi = [-1e9, -1e9, -1e9];
    for (const v of full) for (let a = 0; a < 3; a++) (lo[a] = Math.min(lo[a], P[v * 3 + a])), (hi[a] = Math.max(hi[a], P[v * 3 + a]));
    c.c = lo.map((v, a) => (v + hi[a]) / 2);
    c.r = 0;
    for (const v of full) c.r = Math.max(c.r, Math.hypot(P[v * 3] - c.c[0], P[v * 3 + 1] - c.c[1], P[v * 3 + 2] - c.c[2]));
  }

  // corners in the order they are used; triangles in the order a GPU likes
  const map = new Int32Array(N).fill(-1);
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
  order.forEach((v, i) => V.set(raw.subarray(v * 20, v * 20 + 20), i * 20));
  const index = Uint32Array.from(ix);
  const blobs = {
    v: E.encodeVertexBufferLevel(V, order.length, 20, 3, 0),
    i: E.encodeIndexBuffer(new Uint8Array(index.buffer), index.length, 4),
  };
  if (head.worms) blobs.w = Uint8Array.from(at('w'));
  const out = { ...head, verts: order.length, tris: tris[0], index: index.length, chunks, packed: 1 };
  const z = write(id, out, blobs);
  console.log(id.padEnd(10), `${head.tris} -> ${tris.join(' / ')} triangles, ${order.length} corners, ${lots.length} cells, error ${e0.toFixed(4)}, edges kept ${locked}, ${(z / 1e6).toFixed(2)} MB`);
}
