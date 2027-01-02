/** PITCH - skin.mjs: a room, unpacked, full detail, for faults.py: node tools/pitch/skin.mjs <room> <file>  ->  a triangle: what it is (0 skin, 1 dripstone, 2 crystal, 3 loose stones; and eight times its cell), corners, directions, and how much of the ground's picture lies at each corner; 22 x f32 */
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { readPack } from './node-cave.mjs';
import { MeshoptDecoder } from '../../public/abyssal-tether-3d/vendor/three/addons/libs/meshopt_decoder.module.js';

registerHooks({ resolve: (name, ctx, next) => (name === 'three' ? { url: new URL('../../public/abyssal-tether-3d/vendor/three/three.module.min.js', import.meta.url).href, shortCircuit: true } : next(name, ctx)) });
const { open } = await import('../../public/pitch/src/load.js');
await MeshoptDecoder.ready;
const f = readPack(`rooms/${process.argv[2]}`);
const own = f.head.verts;
const { head, ix, pos, nor, mix } = open(f, MeshoptDecoder);
const P = new Uint16Array(pos.buffer);
const N = new Int8Array(nor.buffer);
const q = [0, 1, 2].map((a) => (head.max[a] - head.min[a]) / 65535);
const o = [];
for (const [no, [from, n]] of head.chunks.entries())
  for (let i = from; i < from + n; i += 3) {
    const t = [ix[i], ix[i + 1], ix[i + 2]];
    if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) continue;
    o.push(no * 8 + (t[0] < own ? [0, 1, 1, 2][(P[t[0] * 4 + 3] & 255) >> 6] : 3));
    for (const v of t) for (let a = 0; a < 3; a++) o.push(head.min[a] + P[v * 4 + a] * q[a]);
    for (const v of t) for (let a = 0; a < 3; a++) o.push(N[v * 4 + a] / 127);
    for (const v of t) o.push((t[0] < own ? mix[v * 4 + 1] : 0) / 255); // (how much of the ground's picture lies there)
  }
fs.writeFileSync(process.argv[3], Buffer.from(Float32Array.from(o).buffer));
