// THE LANTERN - the set pieces' atlas (build_props.py: props_albedo.png RGBA, props_nr.png RGB) as GPU-compressed KTX2 + small JPEG fallbacks.
//   KTX2_TOOLS=<dir with node_modules/ktx2-encoder + sharp> node tools/abyssal-tether-3d/encode_props.mjs --work <dir> [--what albedo,nr,jpg] [--rdo 1.2]
// props_albedo.ktx2  colour x occlusion, alpha = metal: ETC1S with an alpha slice (small)      props_nr.ktx2  normal x, y, roughness: UASTC + zstd
// Rows are stored top first (the piece's uv counts from the top, glTF style). Full mip chains; a headset drops the top level (render/setPieces.js).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes('--' + k) ? args[args.indexOf('--' + k) + 1] : d);
const work = opt('work');
const out = opt('out', path.join(here, '..', '..', 'public', 'abyssal-tether-3d', 'assets', 'textures'));
const tools = process.env.KTX2_TOOLS || opt('tools');
if (!work || !tools) {
  console.error('usage: KTX2_TOOLS=<dir> node encode_props.mjs --work <dir>');
  process.exit(2);
}
const nm = path.join(path.resolve(tools), 'node_modules');
const { encodeToKTX2 } = await import(pathToFileURL(path.join(nm, 'ktx2-encoder', 'dist', 'node', 'index.js')).href);
const sharp = createRequire(path.join(nm, 'x.js'))('sharp');
const what = new Set(opt('what', 'albedo,nr,jpg').split(','));
// The encoder takes 12 Mpix at most and the atlas is 4096 square: 3520 (still whole 4x4 blocks two levels down). Colour and alpha are resized apart:
// the alpha is the metal mask, nothing may be premultiplied by it.
const SIZE = Number(opt('size', 3520));
// (sharp premultiplies by the alpha when it resizes, removeAlpha() or not: the colour must be a picture of its own first, or everything that is not metal is black)
const colour = async (src) => {
  const { data, info } = await sharp(src, { limitInputPixels: false }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels }, limitInputPixels: false });
};
const imageDecoder = async (buf) => {
  const big = { limitInputPixels: false };
  const rgb = await (await colour(buf)).resize(SIZE, SIZE).raw().toBuffer();
  const { hasAlpha } = await sharp(buf, big).metadata();
  const alpha = hasAlpha ? await sharp(buf, big).extractChannel(3).png().toBuffer() : null;
  const al = alpha ? await sharp(alpha, big).resize(SIZE, SIZE).extractChannel(0).raw().toBuffer() : null;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) {
    data[i * 4] = rgb[i * 3];
    data[i * 4 + 1] = rgb[i * 3 + 1];
    data[i * 4 + 2] = rgb[i * 3 + 2];
    data[i * 4 + 3] = al ? al[i] : 255;
  }
  return { data, width: SIZE, height: SIZE };
};
const enc = async (src, dst, uastc, srgb, rdo) => {
  const t = Date.now();
  const bytes = await encodeToKTX2(new Uint8Array(fs.readFileSync(path.join(work, src))), {
    isUASTC: uastc, generateMipmap: true, imageDecoder, enableDebug: false, isKTX2File: true, isYFlip: false, isPerceptual: srgb, isSetKTX2SRGBTransferFunc: srgb,
    needSupercompression: uastc, uastcLDRQualityLevel: 2, enableRDO: uastc, rdoQualityLevel: rdo, qualityLevel: 190, compressionLevel: 3,
  });
  fs.writeFileSync(path.join(out, dst), bytes);
  console.log(`${dst.padEnd(20)} ${(bytes.length / 1e6).toFixed(2)} MB  ${((Date.now() - t) / 1000).toFixed(0)} s`);
};
if (what.has('albedo')) await enc('props_albedo.png', 'props_albedo.ktx2', false, true, 0);
if (what.has('nr')) await enc('props_nr.png', 'props_nr.ktx2', true, false, Number(opt('rdo', 1.6)));
if (what.has('jpg')) {
  await (await colour(path.join(work, 'props_albedo.png'))).resize(2048, 2048).jpeg({ quality: 80 }).toFile(path.join(out, 'props_albedo.jpg'));
  await sharp(path.join(work, 'props_nr.png')).resize(2048, 2048).jpeg({ quality: 84, chromaSubsampling: '4:4:4' }).toFile(path.join(out, 'props_nr.jpg'));
}
