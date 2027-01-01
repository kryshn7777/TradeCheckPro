/**
 * PITCH - fall.mjs: the floor the waterfall strikes, for its water to run on (public/pitch/data/fall.bin.gz): the height of the rock on a net of points, once for the
 * room's own mesh and once for the headset's (its relief is its own), and how the water stands there after it has run for some minutes.
 *   npm i --no-save meshoptimizer && node tools/pitch/fall.mjs      (after bake.py and light.mjs)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MeshoptDecoder as D } from 'meshoptimizer';
import { loadCave } from './node-cave.mjs';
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

function mesh(file) {
  const b = zlib.gunzipSync(fs.readFileSync(path.join(DATA, file)));
  const h = b.readUInt32LE(0);
  const head = JSON.parse(b.subarray(4, 4 + h));
  const at = (k) => Uint8Array.from(b.subarray(4 + h + head.at[k][0], 4 + h + head.at[k][0] + head.at[k][1]));
  let V = at('v');
  let ix;
  if (head.packed) {
    V = new Uint8Array(head.verts * 20);
    D.decodeVertexBuffer(V, head.verts, 20, at('v'));
    ix = new Uint32Array(head.index);
    D.decodeIndexBuffer(new Uint8Array(ix.buffer), head.index, 4, at('i'));
  } else ix = new Uint32Array(at('i').buffer);
  const dv = new DataView(V.buffer);
  const P = new Float32Array(head.verts * 3);
  for (let v = 0; v < head.verts; v++) for (let a = 0; a < 3; a++) P[v * 3 + a] = head.min[a] + (dv.getUint16(v * 20 + a * 2, true) / 65535) * (head.max[a] - head.min[a]);
  return { head, P, ix };
}

/** the rock's upper side on the net */
function ground({ head, P, ix }) {
  const H = new Float32Array(N * N).fill(-1e9);
  for (const c of head.chunks) {
    if (c[6]) continue;
    for (let i = c[0]; i < c[0] + c[1]; i += 3) {
      const [a, b, d] = [0, 1, 2].map((k) => P.subarray(ix[i + k] * 3, ix[i + k] * 3 + 3));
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
  }
  return H;
}

const o = { x: 0, y: 0, z: 0 };
cave.normal(LIP.x, LIP.y, LIP.z, o, 0.5);
const l = Math.hypot(o.x, o.z);
const lip = { ...LIP, ox: o.x / l, oz: o.z / l };
const blobs = {};
let foot;
for (const [k, file] of [['flat', 'pitch.bin.gz'], ['vr', 'vr/pitch.bin.gz']]) {
  const g = ground(mesh(file));
  const r = new Runoff(N, CELL, X0, Z0, g);
  const p = new Parcels(900, lip, (x, y, z) => cave.dist(x, y, z), r);
  const t = Date.now();
  for (let i = 0; i < 40 * 150; i++) {
    p.step(1 / 40);
    r.step(1 / 40);
  }
  const wet = r.h.filter((h) => h > 0.003);
  console.log(k, `floor ${p.deep.toFixed(1)} m under the lip (${lip.ox.toFixed(2)}, ${lip.oz.toFixed(2)}); ${(wet.length * CELL * CELL).toFixed(1)} m2 under water, ${(100 * Math.max(...wet)).toFixed(1)} cm at the deepest, ${(1000 * r.h.reduce((a, b) => a + b * CELL * CELL, 0)).toFixed(0)} l; run off ${(1000 * r.out).toFixed(0)} l of ${(1000 * p.flow * 150).toFixed(0)}; ${((Date.now() - t) / 6000).toFixed(2)} ms a step`);
  foot = p.hit.map((v) => +v.toFixed(2));
  console.log('  strikes at', ...foot);
  blobs[`${k}Ground`] = g;
  blobs[`${k}Water`] = r.h;
}
const z = pack({ n: N, cell: CELL, x0: X0, z0: Z0, lip, foot }, blobs);
fs.writeFileSync(path.join(DATA, 'fall.bin.gz'), z);
console.log(`${(z.length / 1e3).toFixed(0)} kB`);
