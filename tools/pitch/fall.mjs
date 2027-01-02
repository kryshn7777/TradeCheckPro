/**
 * PITCH - fall.mjs: the floor the waterfall strikes, for its water to run on (public/pitch/data/fall.bin.gz): the height of the rock on a net of points, with the scanned rocks that
 * lie there, and how the water stands on it after it has run for some minutes.
 *   npm i --no-save meshoptimizer && node tools/pitch/fall.mjs      (after light.mjs, cover.py and solid.py)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder as D } from 'meshoptimizer';
import { loadCave, readKit, readPack, readShapes } from './node-cave.mjs';
import { pack } from './blobs.mjs';
import { Parcels, Runoff } from '../../public/pitch/src/water-sim.js';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/pitch/data');
const LIP = { x: -2, y: -80.3, z: -39.3 };
const N = 88;
const CELL = 0.125;
const X0 = -7.6;
const Z0 = -47;
const ROOF = -112; // (what lies higher is not floor)
await D.ready;
const cave = loadCave();

/** every triangle of a room, as corners: its skin, and the rocks on it */
function* triangles(room) {
  const { head, at } = readPack(`rooms/${room}`);
  const V = new Uint8Array(head.verts * 20);
  D.decodeVertexBuffer(V, head.verts, 20, at('v', Uint8Array));
  const ix = new Uint32Array(head.index);
  D.decodeIndexBuffer(new Uint8Array(ix.buffer), head.index, 4, at('i', Uint8Array));
  const p = new Uint16Array(V.buffer);
  const P = (v) => [0, 1, 2].map((a) => head.min[a] + (p[v * 10 + a] / 65535) * (head.max[a] - head.min[a]));
  for (const c of head.chunks) if (!c[6]) for (let i = c[0]; i < c[0] + c[1]; i += 3) yield [P(ix[i]), P(ix[i + 1]), P(ix[i + 2])];
  const shapes = readShapes();
  for (const r of readKit(room).rocks) {
    if (r.at[1] - r.size > ROOF) continue;
    const s = shapes[r.shape];
    for (let i = 0; i < s.lods[0].length; i += 3) yield [0, 1, 2].map((k) => r.out(s.p(s.lods[0][i + k])));
  }
}

/** the rock's upper side on the net */
function ground(room) {
  const H = new Float32Array(N * N).fill(-1e9);
  for (const [a, b, d] of triangles(room)) {
    if (Math.min(a[1], b[1], d[1]) > ROOF) continue;
    const q = (b[0] - a[0]) * (d[2] - a[2]) - (d[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(q) < 1e-9) continue;
    const from = (k, o) => Math.max(0, Math.ceil((Math.min(a[k], b[k], d[k]) - o) / CELL));
    const to = (k, o) => Math.min(N - 1, Math.floor((Math.max(a[k], b[k], d[k]) - o) / CELL));
    for (let w = from(2, Z0); w <= to(2, Z0); w++)
      for (let u = from(0, X0); u <= to(0, X0); u++) {
        const x = X0 + u * CELL - a[0];
        const z = Z0 + w * CELL - a[2];
        const s = (x * (d[2] - a[2]) - (d[0] - a[0]) * z) / q;
        const t = ((b[0] - a[0]) * z - x * (b[2] - a[2])) / q;
        if (s < -1e-4 || t < -1e-4 || s + t > 1.0002) continue;
        const y = a[1] + (b[1] - a[1]) * s + (d[1] - a[1]) * t;
        if (y < ROOF && y > H[w * N + u]) H[w * N + u] = y;
      }
  }
  return H;
}

const o = { x: 0, y: 0, z: 0 };
cave.normal(LIP.x, LIP.y, LIP.z, o, 0.5);
const l = Math.hypot(o.x, o.z);
const lip = { ...LIP, ox: o.x / l, oz: o.z / l };
const g = ground('pitch');
const r = new Runoff(N, CELL, X0, Z0, g);
const p = new Parcels(900, lip, (x, y, z) => cave.dist(x, y, z), r);
const t = Date.now();
for (let i = 0; i < 40 * 150; i++) {
  p.step(1 / 40);
  r.step(1 / 40);
}
const wet = r.h.filter((h) => h > 0.003);
console.log(`floor ${p.deep.toFixed(1)} m under the lip (${lip.ox.toFixed(2)}, ${lip.oz.toFixed(2)}); ${(wet.length * CELL * CELL).toFixed(1)} m2 under water, ${(100 * Math.max(...wet)).toFixed(1)} cm at the deepest, ${(1000 * r.h.reduce((a, b) => a + b * CELL * CELL, 0)).toFixed(0)} l; run off ${(1000 * r.out).toFixed(0)} l of ${(1000 * p.flow * 150).toFixed(0)}; ${((Date.now() - t) / 6000).toFixed(2)} ms a step`);
const foot = p.hit.map((v) => +v.toFixed(2));
console.log('  strikes at', ...foot);
const z = pack({ n: N, cell: CELL, x0: X0, z0: Z0, lip, foot }, { ground: g, water: r.h });
fs.writeFileSync(path.join(DATA, 'fall.bin.gz'), z);
console.log(`${(z.length / 1e3).toFixed(0)} kB`);
