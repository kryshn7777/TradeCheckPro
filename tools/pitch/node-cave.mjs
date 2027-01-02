/** the cave's field, read from disk (for tests and the bot) */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Cave } from '../../public/pitch/src/cave.js';

/** name: a file of public/pitch/data, or raw/... (what bake.py made) */
export function readPack(name) {
  const b = zlib.gunzipSync(fs.readFileSync(new URL(`${name.startsWith('raw/') ? './' : '../../public/pitch/data/'}${name}.bin.gz`, import.meta.url)));
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const n = new Uint32Array(buf, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  return { head, at: (k, T) => new T(buf, 4 + n + head.at[k][0], head.at[k][1] / T.BYTES_PER_ELEMENT) };
}

/** bare: without the scanned rocks in front of its walls */
export function loadCave(bare) {
  const f = readPack(bare ? 'raw/field' : 'field');
  return new Cave(f.head, f.at('d', Int8Array));
}

export function loadNav() {
  const f = readPack('nav');
  return { p: f.at('p', Float32Array), n: f.at('n', Float32Array), way: f.at('w', Float32Array) };
}

/** every scan of the kit: corners, triangles, one list for each distance */
export function readShapes() {
  const f = readPack('kit');
  const V = f.at('v', Int16Array);
  const I = f.at('i', Uint32Array);
  return f.head.shapes.map((s) => ({ ...s, lods: s.lod.map(([a, n]) => I.subarray(a, a + n)), p: (i) => [0, 1, 2].map((k) => (V[i * 12 + k] * 0.62) / 32767) }));
}

/** the scanned rocks of a room: { shape, size, at: [x, y, z], out(p): a corner of its shape, where it stands } and what lies behind them in the file (src/kit.js) */
export function readKit(room) {
  const b = zlib.gunzipSync(fs.readFileSync(new URL(`../../public/pitch/data/kit/${room}.bin.gz`, import.meta.url)));
  const [n, worms, cells] = [0, 4, 8].map((o) => b.readUInt32LE(o));
  const rocks = Array.from({ length: n }, (_, i) => {
    const o = 16 + i * 48;
    const at = [0, 1, 2].map((k) => b.readFloatLE(o + k * 4));
    const size = b.readFloatLE(o + 12);
    const q = [0, 1, 2, 3].map((k) => b.readInt16LE(o + 16 + k * 2));
    const l = Math.hypot(...q);
    const [x, y, z, w] = q.map((v) => v / l);
    const cross = (a) => [y * a[2] - z * a[1], z * a[0] - x * a[2], x * a[1] - y * a[0]];
    const out = (p) => {
      const c = cross(p).map((v, k) => v + w * p[k]);
      const t = cross(c);
      return p.map((v, k) => (v + 2 * t[k]) * size + at[k]);
    };
    return { shape: b[o + 24], size, at, out };
  });
  const o = 16 + n * 48 + worms * 20;
  const parts = cells ? Array.from({ length: 6 }, (_, k) => b.readUInt32LE(o + k * 4)) : null;
  return { rocks, worms, cells, size: b.readFloatLE(12), parts, left: cells ? b.length - o - 24 - cells * (6 + Math.ceil(parts.reduce((a, v) => a + v, 0) / 8)) : 0 };
}
