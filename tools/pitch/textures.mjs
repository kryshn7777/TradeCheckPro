// PITCH - textures.mjs: the scanned surfaces as GPU textures (KTX2).   KTX2_TOOLS=<dir with node_modules/ktx2-encoder + sharp> node tools/pitch/textures.mjs WORK [name:size ...]
//   cliffs at 1k (to start with) and 2k (_c2, _n2: come later, medium and high only), close-up stone and ground at 1k
//   <name>_c.ktx2  colour, alpha = height          <name>_n.ktx2  normal x, y, roughness, occlusion            UASTC + zstd, full mip chains
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
const nm = path.join(path.resolve(process.env.KTX2_TOOLS), 'node_modules');
const { encodeToKTX2 } = await import(pathToFileURL(path.join(nm, 'ktx2-encoder', 'dist', 'node', 'index.js')).href);
const sharp = createRequire(path.join(nm, 'x.js'))('sharp');
const [work, ...only] = process.argv.slice(2);
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/pitch/assets/tex');
fs.mkdirSync(OUT, { recursive: true });
const names = only.length ? only : [...['marble_cliff_05', 'marble_cliff_06', 'dark_rock_02', 'marble_cliff_04'].flatMap((n) => [`${n}:1024`, `${n}:2048`]), 'marble_rock_01', 'rock_face_03', 'lichen_rock', 'rocky_trail', 'ganges_river_pebbles', 'mossy_rock', 'gray_rocks'];
let N = 1024;
const raw = async (f, ch) => sharp(f).resize(N, N).toColourspace(ch === 1 ? 'b-w' : 'srgb').removeAlpha().raw().toBuffer();
for (const job of names) {
  const [n, size] = job.split(':');
  N = +(size || 1024);
  const big = N > 1024 ? '2' : '';
  const p = (k) => ['jpg', 'png'].map((e) => `${work}/tex/${n}_${k}.${e}`).find((f) => fs.existsSync(f));
  const [d, no, arm] = await Promise.all([raw(p('diff'), 3), raw(p('nor'), 3), raw(p('arm'), 3)]);
  const h16 = p('disp') ? await sharp(p('disp')).resize(N, N).toColourspace('b-w').normalise().raw().toBuffer() : Buffer.alloc(N * N, 128);
  const hs = h16.length / (N * N);
  const a = new Uint8Array(N * N * 4);
  const b = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    a.set([d[i * 3], d[i * 3 + 1], d[i * 3 + 2], h16[i * hs]], i * 4);
    b.set([no[i * 3], no[i * 3 + 1], arm[i * 3 + 1], arm[i * 3]], i * 4);
  }
  for (const [data, k, srgb] of [[a, 'c', true], [b, 'n', false]]) {
    const bytes = await encodeToKTX2(new Uint8Array(4), {
      isUASTC: true, generateMipmap: true, imageDecoder: async () => ({ data, width: N, height: N }), isKTX2File: true, isYFlip: false, isPerceptual: srgb, isSetKTX2SRGBTransferFunc: srgb,
      needSupercompression: true, uastcLDRQualityLevel: 2, enableRDO: true, rdoQualityLevel: (k === 'c' ? 1.6 : 1.2) * (big ? 1.5 : 1), enableDebug: false,
    });
    fs.writeFileSync(`${OUT}/${n}_${k}${big}.ktx2`, bytes);
    console.log(`${n}_${k}${big} ${(bytes.length / 1e6).toFixed(2)} MB`);
  }
}
