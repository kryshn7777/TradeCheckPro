#!/usr/bin/env node
/* THE LANTERN: the masters of build_areas.py -> two KTX2 texture arrays, assets/textures/areas_a.ktx2 (colour + roughness, sRGB) and
 * areas_n.ktx2 (normal xy + height). Every layer is encoded alone (UASTC, RDO), then the layers of each mip level are joined and packed with zstd.
 *   KTX2_TOOLS=<dir with ktx2-encoder, sharp, ktx-parse> node encode_areas.mjs --work DIR [--only a|n] [--jobs 2]        (Node >= 22.15 for zstd) */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { LAYERS } from '../../../public/abyssal-tether-3d/src/data/areas.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes('--' + k) ? args[args.indexOf('--' + k) + 1] : d);
const work = opt('work');
const out = path.join(here, '../../../public/abyssal-tether-3d/assets/textures');
const nm = path.join(path.resolve(process.env.KTX2_TOOLS || ''), 'node_modules');
const one = opt('one'); // (a worker: "name_a")

if (one) {
  const { encodeToKTX2 } = await import(pathToFileURL(path.join(nm, 'ktx2-encoder', 'dist', 'node', 'index.js')).href);
  const sharp = createRequire(path.join(nm, 'x.js'))('sharp');
  const colour = one.endsWith('_a');
  const bytes = await encodeToKTX2(new Uint8Array(fs.readFileSync(path.join(work, one + '.png'))), {
    isUASTC: true,
    generateMipmap: true,
    imageDecoder: async (buf) => {
      const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      return { data: new Uint8Array(data), width: info.width, height: info.height };
    },
    enableDebug: false,
    isKTX2File: true,
    isYFlip: true,
    isPerceptual: colour,
    isSetKTX2SRGBTransferFunc: colour,
    needSupercompression: false,
    uastcLDRQualityLevel: 2,
    enableRDO: true,
    rdoQualityLevel: colour ? 3.5 : 2.4,
  });
  fs.writeFileSync(path.join(work, one + '.ktx2'), bytes);
  process.exit(0);
}

const { read, write } = await import(pathToFileURL(path.join(nm, 'ktx-parse', 'dist', 'ktx-parse.modern.js')).href).catch(() => import(pathToFileURL(createRequire(path.join(nm, 'x.js')).resolve('ktx-parse')).href));
const only = opt('only', 'an');
const jobs = Number(opt('jobs', 2));
for (const kind of ['a', 'n']) {
  if (!only.includes(kind)) continue;
  const todo = LAYERS.map((l) => `${l.name}_${kind}`).filter((n) => {
    const dst = path.join(work, n + '.ktx2');
    return !fs.existsSync(dst) || fs.statSync(dst).mtimeMs < fs.statSync(path.join(work, n + '.png')).mtimeMs;
  });
  const run = async () => {
    for (let n = todo.shift(); n; n = todo.shift()) {
      const t = Date.now();
      await new Promise((ok, no) => spawn(process.execPath, [fileURLToPath(import.meta.url), '--work', work, '--one', n], { stdio: 'inherit' }).on('exit', (c) => (c ? no(new Error(n)) : ok())));
      console.log(`  ${n}  ${((Date.now() - t) / 1000).toFixed(0)} s`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, run));
  const L = LAYERS.map((l) => read(new Uint8Array(fs.readFileSync(path.join(work, `${l.name}_${kind}.ktx2`)))));
  const box = L[0];
  box.layerCount = L.length;
  box.supercompressionScheme = 2; // zstd
  box.levels = box.levels.map((_, m) => {
    const raw = Buffer.concat(L.map((k) => Buffer.from(k.levels[m].levelData)));
    const levelData = new Uint8Array(zlib.zstdCompressSync(raw, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } }));
    return { levelData, uncompressedByteLength: raw.length };
  });
  for (const d of box.dataFormatDescriptor) if (d.bytesPlane) d.bytesPlane = [0, 0, 0, 0, 0, 0, 0, 0]; // (supercompressed: no plane size)
  const bytes = write(box, { keepWriter: true });
  fs.writeFileSync(path.join(out, `areas_${kind}.ktx2`), bytes);
  console.log(`areas_${kind}.ktx2  ${L.length} layers  ${(bytes.length / 1e6).toFixed(2)} MB`);
}
