#!/usr/bin/env node
/* THE LANTERN — bake/plan_waylights.mjs: the pools of light along the ways through Chapter I (docs/abyssal-tether-3d/plans/INK_STYLE.md "Pools of light").
 *   node tools/abyssal-tether-3d/bake/plan_waylights.mjs [--check]
 * Writes public/abyssal-tether-3d/src/data/waylights.js:
 *   WAY_PIECES_CH1  candles on every floor the ways use that has no flame of its own yet, and cloth in the area's own colour on the walls beside them.
 *                   Set pieces like the others (same rules: never in the way, plan_set_pieces.mjs), but not in the baked light: no new bake for them.
 *   WAY_POOLS_CH1   [x, y, z, radius, kind, beside a way]: where light is drawn on floors and walls (render/inkShade.js atPools). kind 0 candle, 1 lamp, 2 daylight.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planChapter } from './plan_set_pieces.mjs';
import { SET_KINDS } from '../../../public/abyssal-tether-3d/src/sim/setPieceKinds.js';
import { pieceBounds, pieceBox } from '../../../public/abyssal-tether-3d/src/sim/setPiecePlan.js';
import { LOOSE_KINDS } from '../../../public/abyssal-tether-3d/src/sim/looseKinds.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OUT = path.resolve(HERE, '../../../public/abyssal-tether-3d/src/data/waylights.js');
const REACH = 5; // m: a way is lit where a pool's middle is this near
const FACE = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // where the front of a piece looks at its quarter turn
const SIDE_Q = { N: 0, W: 1, S: 2, E: 3 };
const r2 = (v) => Math.round(v * 100) / 100;

/** The flames of a piece, as one light: their middle, and how strong they are together. */
function flame(p) {
  const l = SET_KINDS[p[0]].lights;
  if (!l.length) return null;
  const c = [0, 0, 0, 0];
  for (const f of l) {
    const b = pieceBox(p, [f[0], f[1], f[2], f[0], f[1], f[2]]);
    for (let i = 0; i < 3; i++) c[i] += b[i] * f[3];
    c[3] += f[3];
  }
  return [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]];
}

function plan({ level, cells, placed, loose, ok, wallAt, hit, over, seedOf }) {
  const pieces = [];
  const pools = [];
  const add = (x, y, z, r, kind) => {
    if (pools.some((q) => Math.hypot(q[0] - x, q[1] - y, q[2] - z) < 3.2)) return; // two flames side by side are one light
    pools.push([r2(x), r2(y), r2(z), r2(r), kind]);
  };
  const flames = placed.map((q) => [flame(q.p), q.p]).filter((f) => f[0]).sort((a, b) => b[0][3] - a[0][3]);
  for (const [f] of flames) add(f[0], f[1], f[2], 2.6 + 1.1 * Math.min(1.8, f[3]), 0);
  for (const d of level.decor) if (d.type === 'lamp') add(d.x, d.y, d.z, 4.6, 1);
  for (const d of level.decor) {
    if (d.type !== 'shaft-light') continue;
    for (let y = d.y + d.sy / 2; y > d.y - d.sy / 2 - 30; y -= 0.25) {
      if (y > d.y + d.sy / 2 - 1 || !hit(d.x, y, d.z)) continue;
      add(d.x, y + 1.6, d.z, Math.min(7, 1.6 + d.sx * 0.75), 2);
      break;
    }
  }
  const lying = loose.map((l) => {
    const K = LOOSE_KINDS[l[0]];
    const r = Math.hypot(K.hx, K.hz);
    return [l[1] - r, l[2] - K.hy, l[3] - r, l[1] + r, l[2] + K.hy, l[3] + r];
  });
  const free = (p, floor, o) => !ok(p, floor, o) && !lying.some((b) => over(pieceBounds(p), b, 0.12));
  const put = (p, floor) => {
    pieces.push(p);
    placed.push({ p, b: pieceBounds(p), solid: SET_KINDS[p[0]].solid.map((q) => pieceBox(p, q)), floor });
  };
  // the floors the ways use, with the places where somebody stands or lands on them
  const floors = level.solids
    .filter((s) => s.active !== false && s.maxX - s.minX > 1.6 && s.maxZ - s.minZ > 1.6 && !/wall/.test(s.kind) && s.kind !== 'crumble')
    .map((s) => ({ s, on: cells.filter((c) => c[0] > s.minX && c[0] < s.maxX && c[2] > s.minZ && c[2] < s.maxZ && c[1] > s.maxY && c[1] < s.maxY + 1.5) }))
    .filter((f) => f.on.length > 1)
    .sort((a, b) => b.s.maxY - a.s.maxY);
  const near = (c, r) => pools.some((q) => Math.hypot(q[0] - c[0], q[2] - c[2]) < r && Math.abs(q[1] - c[1]) < 3.2);
  const dark = [];
  for (const { s, on } of floors) {
    for (let n = 0; n < 4; n++) {
      const left = on.filter((c) => !near(c, REACH));
      if (left.length < 2) break;
      // the place on the floor from which most of what is dark can be lit
      let best = null;
      for (let x = s.minX + 0.5; x <= s.maxX - 0.5; x += 0.25) {
        for (let z = s.minZ + 0.5; z <= s.maxZ - 0.5; z += 0.25) {
          let got = 0;
          let d = 1e9;
          for (const c of left) {
            const e = Math.hypot(c[0] - x, c[2] - z);
            if (e < REACH) got++;
            if (e < d) d = e;
          }
          if (!got) continue;
          const score = got / left.length - 0.12 * Math.abs(d - 1.2);
          if (best && score <= best[0]) continue;
          for (let q = 0; q < 4; q++) {
            const p = ['candles2', r2(x - FACE[q][0] * 0.4), s.maxY, r2(z - FACE[q][1] * 0.4), q, seedOf(s, 50 + n)];
            if (!free(p, s, { loose: true })) continue;
            best = [score, p];
            break;
          }
        }
      }
      if (!best) {
        dark.push(`${s.id} (${left.length})`);
        break;
      }
      put(best[1], s);
      const f = flame(best[1]);
      add(f[0], f[1], f[2], 4.6, 0);
    }
  }
  // the cloth: on the wall beside a floor of the ways, one to a floor, not where some hangs already
  const cloth = placed.filter((q) => q.p[0] === 'banner').map((q) => q.p);
  for (const { s, on } of floors) {
    let best = null;
    const mid = [on.reduce((a, c) => a + c[0], 0) / on.length, on.reduce((a, c) => a + c[2], 0) / on.length];
    for (const sd of 'NESW') {
      const ns = sd === 'N' || sd === 'S';
      const lo = ns ? s.minX : s.minZ;
      const hi = ns ? s.maxX : s.maxZ;
      for (let a = lo + 0.9; a <= hi - 0.9; a += 0.25) {
        for (const lift of [1.6, 2.6]) {
          const y = s.maxY + lift;
          let d = -9;
          for (const yy of [y + 0.3, y + 2.1, y + 3.9]) for (const o of [-0.7, 0, 0.7]) {
            const f = wallAt(s, sd, a + o, yy, 9);
            d = f === null || (d > -8 && Math.abs(f - d) > 0.12) ? NaN : d > -8 ? Math.min(d, f) : f;
          }
          if (!(d > -8)) continue;
          const g = d - 0.01;
          const p = ['banner', r2(sd === 'W' ? s.minX - g : sd === 'E' ? s.maxX + g : a), r2(y), r2(sd === 'N' ? s.minZ - g : sd === 'S' ? s.maxZ + g : a), SIDE_Q[sd], seedOf(s, 60)];
          const score = Math.hypot(p[1] - mid[0], p[3] - mid[1]) + lift * 0.2;
          if ((best && score >= best[0]) || cloth.some((c) => Math.hypot(c[1] - p[1], c[2] - p[2], c[3] - p[3]) < 9) || !free(p, s, { far: true })) continue;
          best = [score, p];
        }
      }
    }
    if (!best) continue;
    put(best[1], s);
    cloth.push(best[1]);
  }
  // a light beside a way is large and strong, one in a corner nobody has to go to is small: so the lights show where to go
  for (const q of pools) {
    const way = q[4] === 2 || cells.some((c) => Math.hypot(c[0] - q[0], c[2] - q[2]) < REACH && Math.abs(c[1] - q[1]) < 3.2);
    q[3] = r2(q[3] * (way ? 1.35 : 0.85));
    q.push(way ? 1 : 0);
  }
  pools.sort((a, b) => b[1] - a[1]);
  pieces.sort((a, b) => b[2] - a[2]);
  return { pieces, pools, dark, floors: floors.length };
}

const rows = (l) => l.map((p) => `  ${JSON.stringify(p).replace(/,/g, ', ').replace(/"/g, "'")},`).join('\n');
export function source(log = () => {}) {
  const { more } = planChapter(1, { extra: plan });
  log(`${more.floors} floors on the ways, ${more.pieces.filter((p) => p[0] !== 'banner').length} new candles, ${more.pieces.filter((p) => p[0] === 'banner').length} banners, ${more.pools.length} pools; no place on: ${more.dark.join(', ') || '-'}`);
  return `/* THE LANTERN — data/waylights.js: the light along the ways through Chapter I. GENERATED by tools/abyssal-tether-3d/bake/plan_waylights.mjs.
 * WAY_PIECES_CH1: candles and cloth beside the ways, set pieces like those of data/set-pieces.js (not in the baked light).
 * WAY_POOLS_CH1: [x, y, z, radius, kind, beside a way 1 / 0], drawn light (render/inkShade.js atPools). kind 0 candle, 1 lamp, 2 daylight.
 */
export const WAY_PIECES_CH1 = [
${rows(more.pieces)}
];

export const WAY_POOLS_CH1 = [
${rows(more.pools)}
];
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = source((t) => console.log(t));
  const old = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (process.argv.includes('--check')) {
    console.log(`waylights.js is ${old === text ? 'up to date' : 'STALE'}`);
    if (old !== text) process.exitCode = 1;
  } else fs.writeFileSync(OUT, text);
}
