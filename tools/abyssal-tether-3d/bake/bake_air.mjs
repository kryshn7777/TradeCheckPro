#!/usr/bin/env node
/* THE LANTERN — bake_air.mjs
 * Bakes the AIR LIGHT: how brightly the haze itself is lit, on a 3.2 m grid (deterministic, no Blender, under a minute a chapter):
 *
 *   node tools/abyssal-tether-3d/bake/bake_air.mjs [--chapter 1|2] [--out <dir>] [--verify]
 *
 * Every open cell collects what reaches it: each lamp and grapple point (soft shadow rays), the light shafts, the cold key from above, in Chapter II the
 * sleepers' lamps on the walls. Then the light spreads from cell to cell through open air only (haze scatters it again and again), so a lamp round
 * the corner still glows round the corner and the bottom of a pit stays black. Used twice: render/airLight.js tints the fog, the horizon and the
 * ambient of everything that moves with it; bake_lightmaps.mjs adds the glow of the lit haze to the walls.
 * Output: assets/lighting/air_ch1.bin / air_ch2.bin (render/airFormat.js).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { candles, casters } from './areaScene.mjs';
import { fileURLToPath } from 'node:url';
import { Level3D } from '../../../public/abyssal-tether-3d/src/sim/level3d.js';
import { LEVEL_DATA_3D } from '../../../public/abyssal-tether-3d/src/data/level-data-3d.js';
import { LEVEL_DATA_CH2 } from '../../../public/abyssal-tether-3d/src/data/chapter2-data.js';
import { delta, levelGiHash, undelta } from '../../../public/abyssal-tether-3d/src/render/giFormat.js';
import { AIR_MAGIC, airFile, readAirHead } from '../../../public/abyssal-tether-3d/src/render/airFormat.js';
import { BoxGrid } from './lmTrace.mjs';
import { KEY_DIR, hexToLinear, lookAt, parseThemes } from './lmTheme.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = path.resolve(HERE, '../../../public/abyssal-tether-3d/assets/lighting');

export const AIR = {
  cell: 3.2,
  range: 6, // the brightest cell the encoding holds
  lampGain: 0.9,
  anchorGain: 0.35, // grapple points: small steady glows
  shaftGain: 1.15,
  keyGain: 0.1,
  wallGlow: 0.09,
  ambient: 0.012, // what no source explains (x the section's light): keeps the darkest air from being nothing at all
  spread: 26, // passes of cell-to-cell scattering
  keep: 0.86, // how much light one step of haze lets on
  mix: 0.55, // how much of the picture is scattered light
  samples: 5,
};
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function levelOf(chapter) {
  return new Level3D(chapter === 2 ? LEVEL_DATA_CH2 : LEVEL_DATA_3D, 'normal');
}

export function bakeAir(level, opts = {}) {
  const log = opts.log || (() => {});
  const Q = Object.assign({}, AIR, opts.quality || {});
  const t0 = Date.now();
  const solids = level.solids.filter((s) => s.kind !== 'crumble' && !s.seal && !s.fixture);
  const lo = [1e9, 1e9, 1e9];
  const hi = [-1e9, -1e9, -1e9];
  for (const s of solids) {
    lo[0] = Math.min(lo[0], s.minX);
    lo[1] = Math.min(lo[1], s.minY);
    lo[2] = Math.min(lo[2], s.minZ);
    hi[0] = Math.max(hi[0], s.maxX);
    hi[1] = Math.max(hi[1], s.maxY);
    hi[2] = Math.max(hi[2], s.maxZ);
  }
  hi[1] += 6;
  const dims = [0, 1, 2].map((a) => Math.ceil((hi[a] - lo[a]) / Q.cell));
  const size = dims.map((n) => n * Q.cell);
  const min = lo.map((v, a) => v - (size[a] - (hi[a] - lo[a])) / 2);
  const [NX, NY, NZ] = dims;
  const N = NX * NY * NZ;
  const at = (x, y, z) => (y * NZ + z) * NX + x;
  for (const [minX, minY, minZ, maxX, maxY, maxZ] of casters(level)) solids.push({ minX, minY, minZ, maxX, maxY, maxZ });
  const boxes = new Float64Array(solids.length * 6);
  solids.forEach((s, i) => boxes.set([s.minX, s.minY, s.minZ, s.maxX, s.maxY, s.maxZ], i * 6));
  const pad = 2;
  const grid = new BoxGrid(boxes, min.map((v) => v - pad), size.map((v) => v + 2 * pad), 6);

  // which cells are air, and are they reachable: only the space the shafts are in counts (the solid rock's far side is not lit)
  const open = new Uint8Array(N);
  const inRoom = (x, y, z) => {
    for (const s of level.sections) {
      const b = s.shaft;
      if (!b) return true;
      if (y <= s.yTop + 4 && y >= s.yBottom - 4 && x > b.minX - 30 && x < b.maxX + 30 && z > b.minZ - 130 && z < b.maxZ + 30) return true;
    }
    return false;
  };
  const P = (ix, iy, iz) => [min[0] + (ix + 0.5) * Q.cell, min[1] + (iy + 0.5) * Q.cell, min[2] + (iz + 0.5) * Q.cell];
  let nOpen = 0;
  for (let y = 0; y < NY; y++)
    for (let z = 0; z < NZ; z++)
      for (let x = 0; x < NX; x++) {
        const p = P(x, y, z);
        if (!grid.inside(p[0], p[1], p[2]) && inRoom(p[0], p[1], p[2])) {
          open[at(x, y, z)] = 1;
          nOpen++;
        }
      }
  log(`${NX} x ${NY} x ${NZ} cells, ${nOpen} open`);

  const E = new Float32Array(N * 3);
  let rs = 1;
  const rnd = () => {
    rs ^= rs << 13;
    rs >>>= 0;
    rs ^= rs >>> 17;
    rs ^= rs << 5;
    rs >>>= 0;
    return rs / 4294967296;
  };
  // ---- point sources
  const src = [];
  for (const l of level.lights || []) {
    const range = Math.max(2, l.range || 12);
    src.push({ x: l.x, y: l.y, z: l.z || 0, c: hexToLinear(l.color, '#e0a050'), k: (l.intensity == null ? 1 : l.intensity) * Math.max(6, 0.06 * range * range) * Q.lampGain, r: range * 2.2 });
  }
  for (const a of level.anchors || []) {
    const n = a.normal || { x: 0, y: -1, z: 0 };
    src.push({ x: a.x + n.x * 0.6, y: a.y + n.y * 0.6, z: (a.z || 0) + n.z * 0.6, c: hexToLinear(a.kind === 'fragile' ? '#b05040' : a.kind === 'hook' ? '#e0a050' : '#e8dcc0'), k: 4 * Q.anchorGain, r: 10 });
  }
  for (const l of candles(level)) src.push({ x: l.x, y: l.y, z: l.z, c: hexToLinear(l.color), k: l.candela, r: l.range * 1.6 });
  const lamp = hexToLinear('#ffb861');
  const c2 = (level.data && level.data.c2 && level.data.c2.snuffing) || null;
  if (c2) for (const s of [...(c2.stalls || []), ...(c2.clusters || [])]) src.push({ x: s.x, y: s.y + 0.5, z: s.z, c: lamp, k: 3.5, r: 16 });
  for (const s of src) {
    const c0 = [0, 1, 2].map((a) => Math.max(0, Math.floor(([s.x, s.y, s.z][a] - s.r - min[a]) / Q.cell)));
    const c1 = [0, 1, 2].map((a) => Math.min(dims[a] - 1, Math.floor(([s.x, s.y, s.z][a] + s.r - min[a]) / Q.cell)));
    for (let y = c0[1]; y <= c1[1]; y++)
      for (let z = c0[2]; z <= c1[2]; z++)
        for (let x = c0[0]; x <= c1[0]; x++) {
          const i = at(x, y, z);
          if (!open[i]) continue;
          rs = (Math.imul(i + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0 || 1;
          let sum = 0;
          for (let k = 0; k < Q.samples; k++) {
            // a cell is as big as a room corner: the light is averaged over it, not taken at its centre
            const px = min[0] + (x + 0.15 + 0.7 * rnd()) * Q.cell;
            const py = min[1] + (y + 0.15 + 0.7 * rnd()) * Q.cell;
            const pz = min[2] + (z + 0.15 + 0.7 * rnd()) * Q.cell;
            const dx = s.x - px;
            const dy = s.y - py;
            const dz = s.z - pz;
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (d > s.r) continue;
            if (d > 0.3 && grid.inside(px, py, pz)) continue;
            if (d > 0.3 && grid.trace(px, py, pz, dx / d, dy / d, dz / d, d - 0.25) !== Infinity) continue;
            const w = 1 - (d / s.r) ** 4;
            sum += (s.k * w * w) / Math.max(d * d, 2.5);
          }
          sum /= Q.samples;
          E[i * 3] += sum * s.c[0];
          E[i * 3 + 1] += sum * s.c[1];
          E[i * 3 + 2] += sum * s.c[2];
        }
  }
  // ---- the light shafts: lit columns of haze, brightest inside
  for (const d of (level.decor || []).filter((q) => q.type === 'shaft-light')) {
    const col = hexToLinear(d.color, '#6fa3b5');
    const rad = Math.max(d.sx, d.sz) / 2;
    for (let y = 0; y < NY; y++) {
      const py = min[1] + (y + 0.5) * Q.cell;
      const top = d.y + d.sy / 2;
      const bot = d.y - d.sy / 2;
      if (py > top + 2 || py < bot - 4) continue;
      const fall = 0.45 + 0.55 * Math.min(1, Math.max(0, (py - bot) / Math.max(1, top - bot)));
      for (let z = 0; z < NZ; z++)
        for (let x = 0; x < NX; x++) {
          const i = at(x, y, z);
          if (!open[i]) continue;
          const p = P(x, y, z);
          const r = Math.hypot(p[0] - d.x, p[2] - d.z);
          if (r > rad + 14) continue;
          const e = Q.shaftGain * fall * (r < rad ? 1 : Math.exp(-(r - rad) / 3.5) * 0.7);
          if (r > rad && r > 0.5 && grid.trace(p[0], p[1], p[2], (d.x - p[0]) / r, 0, (d.z - p[2]) / r, r - rad * 0.5) !== Infinity) continue;
          E[i * 3] += e * col[0];
          E[i * 3 + 1] += e * col[1];
          E[i * 3 + 2] += e * col[2];
        }
    }
  }
  // ---- the cold key from above, where it gets in, and the little that nothing explains
  const themes = parseThemes(level);
  const look = {};
  for (let y = 0; y < NY; y++) {
    lookAt(themes, min[1] + (y + 0.5) * Q.cell, look);
    for (let z = 0; z < NZ; z++)
      for (let x = 0; x < NX; x++) {
        const i = at(x, y, z);
        if (!open[i]) continue;
        const p = P(x, y, z);
        const v = grid.trace(p[0], p[1], p[2], KEY_DIR[0], KEY_DIR[1], KEY_DIR[2], 150) === Infinity ? 1 : 0;
        const k = look.keyK * Q.keyGain * v;
        for (let c = 0; c < 3; c++) E[i * 3 + c] += k * look.keyCol[c] + Q.ambient * look.sky[c] * look.hemiK;
      }
  }
  // ---- Chapter II: the sleepers' lamps line all four walls (render/lampField.js; too many to take one by one)
  if (c2)
    for (let y = 0; y < NY; y++)
      for (let z = 0; z < NZ; z++)
        for (let x = 0; x < NX; x++) {
          const i = at(x, y, z);
          const p = P(x, y, z);
          if (!open[i] || p[1] > 0) continue;
          const g = Q.wallGlow * Math.exp(-Math.max(0, 26 - Math.max(Math.abs(p[0]), Math.abs(p[2]))) / 5);
          for (let c = 0; c < 3; c++) E[i * 3 + c] += g * lamp[c];
        }
  log(`sources: ${src.length} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

  // ---- scattering: light passes from open cell to open cell
  let A = Float32Array.from(E);
  let B = new Float32Array(N * 3);
  const nb = [1, -1, NX, -NX, NX * NZ, -NX * NZ];
  for (let pass = 0; pass < Q.spread; pass++) {
    B.fill(0);
    for (let y = 0; y < NY; y++)
      for (let z = 0; z < NZ; z++)
        for (let x = 0; x < NX; x++) {
          const i = at(x, y, z);
          if (!open[i]) continue;
          const ok = [x < NX - 1, x > 0, z < NZ - 1, z > 0, y < NY - 1, y > 0];
          for (let c = 0; c < 3; c++) {
            let s = 0;
            for (let k = 0; k < 6; k++) if (ok[k] && open[i + nb[k]]) s += A[(i + nb[k]) * 3 + c];
            B[i * 3 + c] = E[i * 3 + c] * (1 - Q.keep) * 2.2 + (s / 6) * Q.keep;
          }
        }
    [A, B] = [B, A];
  }
  const out = new Float32Array(N * 3);
  for (let i = 0; i < N * 3; i++) out[i] = E[i] * (1 - Q.mix) + A[i] * Q.mix;

  // ---- how bright the air of a section usually is (the runtime works with "how much brighter than usual here")
  const nS = level.sections.length;
  const acc = Array.from({ length: nS }, () => []);
  for (let y = 0; y < NY; y++) {
    const s = Math.max(0, Math.min(nS - 1, level.sectionIndexAt(min[1] + (y + 0.5) * Q.cell) | 0));
    const sh = level.sections[s].shaft;
    for (let z = 0; z < NZ; z++)
      for (let x = 0; x < NX; x++) {
        const i = at(x, y, z);
        if (!open[i]) continue;
        const p = P(x, y, z);
        if (sh && (p[0] < sh.minX || p[0] > sh.maxX || p[2] < sh.minZ || p[2] > sh.maxZ)) continue;
        acc[s].push(lum(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]));
      }
  }
  const ref = acc.map((a) => (a.length ? +Math.max(1e-3, a.reduce((p, q) => p + q, 0) / a.length).toFixed(5) : 0.05));
  const dark = acc.map((a) => (a.length ? a.slice().sort((p, q) => p - q)[Math.floor(a.length * 0.1)] : 0));
  const bright = acc.map((a) => (a.length ? a.slice().sort((p, q) => p - q)[Math.floor(a.length * 0.95)] : 0));
  log('section air light, mean (10 % .. 95 %): ' + ref.map((v, i) => `${v.toFixed(3)} (${(dark[i] / v).toFixed(2)}x .. ${(bright[i] / v).toFixed(1)}x)`).join('  '));

  const raw = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < 3; c++) raw[i * 4 + c] = open[i] ? Math.min(255, Math.round(255 * Math.sqrt(Math.min(1, out[i * 3 + c] / Q.range)))) : 0;
    raw[i * 4 + 3] = open[i] ? 255 : 0;
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const head = { dims, min: min.map(r3), size: size.map(r3), hash: levelGiHash(level), range: Q.range, ref, tops: level.sections.map((s) => (Number.isFinite(s.yTop) ? s.yTop : 1e6)) };
  log(`done (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  return { head, raw };
}

export function packAir(head, raw) {
  const j = Buffer.from(JSON.stringify(head));
  const h = Buffer.alloc(12);
  h.write(AIR_MAGIC, 0, 'latin1');
  h.writeUInt32LE(j.length, 8);
  return Buffer.concat([h, j, zlib.deflateSync(Buffer.from(delta(raw)), { level: 9 })]);
}

/** Reads a baked file back (Node side). */
export function loadAir(file) {
  const buf = fs.readFileSync(file);
  const head = readAirHead(buf);
  if (!head) throw new Error('not an air light volume: ' + file);
  return { head, data: undelta(new Uint8Array(zlib.inflateSync(buf.subarray(head.bodyAt)))) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const val = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  const outDir = path.resolve(val('--out', DEFAULT_OUT));
  let bad = 0;
  for (const ch of val('--chapter', '') ? [+val('--chapter')] : [1, 2]) {
    const level = levelOf(ch);
    const file = path.join(outDir, airFile(ch));
    if (args.includes('--verify')) {
      const ok = loadAir(file).head.hash === levelGiHash(level);
      console.log(`${file}: ${ok ? 'matches the level' : 'STALE (re-bake)'}`);
      bad += ok ? 0 : 1;
      continue;
    }
    const { head, raw } = bakeAir(level, { log: (m) => console.log(`[bake_air ch${ch}]`, m) });
    const buf = packAir(head, raw);
    fs.writeFileSync(file, buf);
    console.log(`[bake_air ch${ch}] wrote ${path.basename(file)} ${(buf.length / 1024).toFixed(0)} KB`);
  }
  process.exit(bad ? 1 : 0);
}
