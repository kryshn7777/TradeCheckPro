/* THE LANTERN — render/airFormat.js
 * File format of the AIR LIGHT volume (assets/lighting/air_ch<N>.bin): how brightly the haze itself is lit, every 3.2 m of a chapter
 * (docs/abyssal-tether-3d/plans/GLOBAL_ILLUMINATION.md). Written by tools/abyssal-tether-3d/bake/bake_air.mjs, read by render/airLight.js and by
 * the lightmap baker. No three.js, no DOM.
 *
 *   0  char[8]  'AT3DAIR1'
 *   8  u32      length of the JSON head
 *   12 JSON     { dims: [x, y, z], min: [x, y, z], size: [x, y, z], hash, range, ref: [mean lit luminance per section], tops: [yTop per section] }
 *   ... zlib of the delta-filtered RGBA8 cells, x fastest, then z, then y
 * Cell: RGB = sqrt-encoded in-scattered light ( (v/255)^2 x range ), A = 255 open air, 0 inside stone.
 */
export const AIR_MAGIC = 'AT3DAIR1';
export const airFile = (chapter) => `air_ch${chapter === 2 ? 2 : 1}.bin`;

export function readAirHead(buf) {
  if (!buf || buf.length < 16) return null;
  for (let i = 0; i < 8; i++) if (buf[i] !== AIR_MAGIC.charCodeAt(i)) return null;
  const n = buf[8] | (buf[9] << 8) | (buf[10] << 16) | (buf[11] << 24);
  if (n < 2 || n > 1e6 || buf.length < 12 + n) return null;
  let head = null;
  try {
    head = JSON.parse(new TextDecoder().decode(buf.subarray(12, 12 + n)));
  } catch {
    return null;
  }
  const d = head && head.dims;
  if (!Array.isArray(d) || d.length !== 3 || !d.every((v) => v > 1 && v <= 1024)) return null;
  head.bodyAt = 12 + n;
  head.rawLength = d[0] * d[1] * d[2] * 4;
  return head;
}

/** Trilinear light (rgb, linear) and openness of the volume at a world point; `out` = [r, g, b, open]. Cells inside stone do not count. */
export function sampleAir(vol, x, y, z, out) {
  const { data, head } = vol;
  const [nx, ny, nz] = head.dims;
  const fx = ((x - head.min[0]) / head.size[0]) * nx - 0.5;
  const fy = ((y - head.min[1]) / head.size[1]) * ny - 0.5;
  const fz = ((z - head.min[2]) / head.size[2]) * nz - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const ty = fy - y0;
  const tz = fz - z0;
  let r = 0;
  let g = 0;
  let b = 0;
  let w = 0;
  for (let k = 0; k < 8; k++) {
    const ix = x0 + (k & 1);
    const iy = y0 + ((k >> 1) & 1);
    const iz = z0 + (k >> 2);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) continue;
    const i = ((iy * nz + iz) * nx + ix) * 4;
    const a = data[i + 3];
    if (a < 128) continue;
    const q = (k & 1 ? tx : 1 - tx) * ((k >> 1) & 1 ? ty : 1 - ty) * (k >> 2 ? tz : 1 - tz);
    r += data[i] * data[i] * q;
    g += data[i + 1] * data[i + 1] * q;
    b += data[i + 2] * data[i + 2] * q;
    w += q;
  }
  const s = w > 1e-4 ? head.range / (65025 * w) : 0;
  out[0] = r * s;
  out[1] = g * s;
  out[2] = b * s;
  out[3] = w;
  return out;
}
