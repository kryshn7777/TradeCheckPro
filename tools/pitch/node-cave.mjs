/** the cave's field, read from disk (for tests and the bot) */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Cave } from '../../public/pitch/src/cave.js';

export function readPack(name) {
  const b = zlib.gunzipSync(fs.readFileSync(new URL(`../../public/pitch/data/${name}.bin.gz`, import.meta.url)));
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const n = new Uint32Array(buf, 0, 1)[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  return { head, at: (k, T) => new T(buf, 4 + n + head.at[k][0], head.at[k][1] / T.BYTES_PER_ELEMENT) };
}

export function loadCave() {
  const f = readPack('field');
  return new Cave(f.head, f.at('d', Int8Array));
}

export function loadNav() {
  const f = readPack('nav');
  return { p: f.at('p', Float32Array), n: f.at('n', Float32Array), way: f.at('w', Float32Array) };
}
