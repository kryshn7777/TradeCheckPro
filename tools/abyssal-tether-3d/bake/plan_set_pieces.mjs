#!/usr/bin/env node
/* THE LANTERN — bake/plan_set_pieces.mjs: furnishes both chapters (docs/abyssal-tether-3d/plans/SET_PIECES.md).
 *   node tools/abyssal-tether-3d/bake/plan_set_pieces.mjs [--check] [--quiet]
 * Reads the scenes (set_piece_scenes.mjs: what belongs on every floor, roughly where) and the level data, finds each piece the nearest place that takes
 * nothing away from the player, and writes public/abyssal-tether-3d/src/data/set-pieces.js. --check: only says whether the file is up to date.
 *
 * A place is refused when the piece would
 *   - not stand wholly on its floor, or cut into a wall, a kit part (window, buttress, statue: kit_bounds.json) or another piece,
 *   - come within 1.5 m of a ring, 2.4 m of the spawn / a checkpoint / the goal, 1 m of a supply spot, 0.6 m of a hazard, a climb wall or a grip,
 *   - stand before writing on a wall, on a skeleton, in the way of a mover or of an objective,
 *   - stand in a way the route bots take (route_cells.json) or, in Chapter II, on the straight line from ledge to ledge,
 *   - fill the middle of a small floor (where you land), or cut a floor in two (a 0.25 m walk grid: what could be reached still can).
 *
 * Then the loose things (LOOSE_OBJECTS.md: crates, barrels, urns ... with a weight, sim/loose3d.js): on every floor a few that belong to what stands
 * there, by the same rules except that you may have to push one aside. Written to src/data/loose-objects.js: [kind, x, y, z, yaw, laid over].
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Level3D } from '../../../public/abyssal-tether-3d/src/sim/level3d.js';
import { LEVEL_DATA_3D } from '../../../public/abyssal-tether-3d/src/data/level-data-3d.js';
import { LEVEL_DATA_CH2 } from '../../../public/abyssal-tether-3d/src/data/chapter2-data.js';
import { SET_KINDS } from '../../../public/abyssal-tether-3d/src/sim/setPieceKinds.js';
import { pieceBounds, pieceBox } from '../../../public/abyssal-tether-3d/src/sim/setPiecePlan.js';
import { LOOSE_KINDS } from '../../../public/abyssal-tether-3d/src/sim/looseKinds.js';
import { SCENES } from './set_piece_scenes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OUT = path.resolve(HERE, '../../../public/abyssal-tether-3d/src/data/set-pieces.js');
export const OUT_LOOSE = path.resolve(HERE, '../../../public/abyssal-tether-3d/src/data/loose-objects.js');
/** Kinds that come in more than one arrangement: every second wish gets the other one. */
const TWIN = { crates: 'crates2', barrels: 'barrels2', shelf: 'shelf2', trunks: 'trunks2', rubble: 'rubble2', candles: 'candles2', brazier: 'brazier2', tomb: 'tomb2', shrouds: 'shrouds2', cot: 'cot2', cabinet: 'cabinet2', dinner: 'dinner2', growth: 'growth2', chains: 'chains2' };
const SIDE_Q = { N: 0, W: 1, S: 2, E: 3 };
const r2 = (v) => Math.round(v * 100) / 100;
const over = (a, b, g = 0) => a[0] < b[3] + g && a[3] > b[0] - g && a[1] < b[4] + g && a[4] > b[1] - g && a[2] < b[5] + g && a[5] > b[2] - g;
const dist = (b, x, y, z) => Math.hypot(Math.max(b[0] - x, 0, x - b[3]), Math.max(b[1] - y, 0, y - b[4]), Math.max(b[2] - z, 0, z - b[5]));
const boxOf = (s) => [s.minX, s.minY, s.minZ, s.maxX, s.maxY, s.maxZ];
/** kit parts that lie flat on a wall: a piece may stand against them (moved out by their relief) */
const FLAT = /^(wall_|base|corbel|bracket|capital|boss)/;

function pointsOf(data) {
  // every {x, y, z} of the data that is not dressing: supplies, fixtures, objectives, movers, plaques, boards, the chapter's own list
  const pts = [];
  const walk = (v, key, d) => {
    if (!v || typeof v !== 'object' || d > 6) return;
    if (Array.isArray(v)) {
      for (const e of v) walk(e, key, d + 1);
      return;
    }
    if (typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number') pts.push([v.x, v.y, v.z, key]);
    for (const k of Object.keys(v)) if (v[k] && typeof v[k] === 'object') walk(v[k], key, d + 1);
  };
  for (const k of ['supplies', 'fixtures', 'objectives', 'c2', 'ledges', 'nooks', 'stillLamp']) if (k !== 'ledges') walk(data[k], k, 0);
  return pts;
}

export function planChapter(ch, { log = () => {}, extra = null } = {}) {
  const data = Object.assign({}, ch === 2 ? LEVEL_DATA_CH2 : LEVEL_DATA_3D, { setPieces: null, wayPieces: null });
  const level = new Level3D(data, 'normal');
  const kitFile = JSON.parse(fs.readFileSync(path.join(HERE, 'kit_bounds.json'), 'utf8'))[ch];
  const kit = kitFile.kit.filter((k) => !FLAT.test(k[0])).map((k) => k.slice(1));
  const flat = kitFile.kit.filter((k) => FLAT.test(k[0])).map((k) => k.slice(1));
  const bones = kitFile.bones;
  const pts = pointsOf(data);
  const keep = [level.spawn, level.stillLamp, ...level.sections.map((s) => s.checkpoint)].filter(Boolean);
  const goal = level.goal ? boxOf(level.goal) : null; // the last chamber may be furnished: you have arrived
  const zones = [level.gate, ...(data.lanes || []), ...(data.nooks || []).map((n) => n.block)].filter(Boolean).map(boxOf);
  const decor = [];
  for (const d of level.decor) {
    if (/far-structure|shaft-light|cables|girder|grate/.test(d.type)) continue;
    const y0 = d.y - d.sy / 2;
    const y1 = d.y + d.sy / 2;
    if (d.type === 'arch') {
      // its two legs, not the way through
      const ax = Math.abs(Math.cos(d.yaw || 0));
      const az = Math.abs(Math.sin(d.yaw || 0));
      for (const e of [-1, 1]) decor.push([d.type, [d.x + (e * d.sx * ax) / 2 - 1.1, y0, d.z + (e * d.sx * az) / 2 - 1.1, d.x + (e * d.sx * ax) / 2 + 1.1, y1, d.z + (e * d.sx * az) / 2 + 1.1], 0]);
      continue;
    }
    const flatOne = /ribs|glyphs|plaque|tablet/.test(d.type); // sized along the axes already
    const wx = flatOne ? d.sx / 2 : Math.max(d.sx, d.sz) / 2;
    const wz = flatOne ? d.sz / 2 : wx;
    decor.push([d.type, [d.x - wx, y0, d.z - wz, d.x + wx, y1, d.z + wz], d.type === 'plaque' || d.type === 'tablet' ? 0.6 : 0.15]);
  }
  const boards = [...(data.blood || []), ...(data.boards || [])];
  const scratch = [];
  const solids = (b) => level.querySolids(b[0], b[1], b[2], b[3], b[4], b[5], scratch).filter((s) => s.active !== false);
  const hit = (x, y, z) => solids([x - 0.03, y - 0.03, z - 0.03, x + 0.03, y + 0.03, z + 0.03]).length > 0;
  // the ways through: Chapter I as the bots go (0.5 m cells), Chapter II the lines from one ledge's middle to the next one's
  const cells = [];
  if (ch === 1) {
    const cols = JSON.parse(fs.readFileSync(path.join(HERE, 'route_cells.json'), 'utf8'));
    for (const k of Object.keys(cols)) {
      const [x, z] = k.split(',').map(Number);
      for (const y of cols[k]) cells.push([x / 2, y / 2, z / 2]);
    }
  } else {
    const L = data.ledges;
    for (let i = 0; i + 1 < L.length; i++) {
      const a = L[i];
      const b = L[i + 1];
      // you step off where the two ledges overlap: middle -> overlap -> the next middle
      const A = data.solids.find((s) => s.id === a.id);
      const C = data.solids.find((s) => s.id === b.id);
      const mx = (Math.max(A.minX, C.minX) + Math.min(A.maxX, C.maxX)) / 2;
      const mz = (Math.max(A.minZ, C.minZ) + Math.min(A.maxZ, C.maxZ)) / 2;
      // (and with a run-up you land beyond that middle)
      const k = 8.8 / (Math.hypot(b.x - mx, b.z - mz) || 1);
      for (const [x0, z0, x1, z1] of [[a.x, a.z, b.x, b.z], [a.x, a.z, mx, mz], [mx, mz, mx + (b.x - mx) * k, mz + (b.z - mz) * k]]) {
        const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.4);
        for (let q = 0; q <= n; q++) for (const y of [a.y, b.y]) cells.push([x0 + ((x1 - x0) * q) / n, y + 1, z0 + ((z1 - z0) * q) / n]);
      }
    }
  }
  const WAY = ch === 1 ? 0.6 : 0.9; // m from a cell to anything solid
  const waysOf = new Map();
  const ways = (floor) => {
    if (!waysOf.has(floor)) waysOf.set(floor, cells.filter((c) => c[0] > floor.minX - 2 && c[0] < floor.maxX + 2 && c[2] > floor.minZ - 2 && c[2] < floor.maxZ + 2 && c[1] > floor.maxY - 0.5 && c[1] < floor.maxY + 6.5));
    return waysOf.get(floor);
  };
  const placed = []; // { p, b (bounds), solid: [boxes], floor }
  const missed = [];
  const byId = new Map(level.solids.map((s) => [s.id, s]));

  const ok = (p, floor, o = {}) => {
    const k = SET_KINDS[p[0]];
    const b = pieceBounds(p);
    const solid = k.solid.map((q) => pieceBox(p, q));
    const e = 0.04;
    if (k.at !== 'face' && k.at !== 'under') {
      const m = o.wall ? -0.08 : e; // the wall may stand a hand's breadth behind the floor's edge
      if (b[0] < floor.minX + m || b[3] > floor.maxX - m || b[2] < floor.minZ + m || b[5] > floor.maxZ - m) return 'off the floor';
    }
    return refuse(b, solid, k, floor, o);
  };

  const refuse = (b, solid, k, floor, o) => {
    const e = 0.04;
    const inner = [b[0] + e, b[1] + e, b[2] + e, b[3] - e, b[4] - e, b[5] - e];
    if (solids(inner).length) return 'in a solid';
    for (const q of kit) if (over(inner, q, -0.05)) return 'in a kit part';
    for (const z of zones) if (over(b, z, 0.5)) return 'in a zone';
    if (goal && floor.id !== 's8-chamber-floor' && over(b, goal, 0.5)) return 'in the goal';
    for (const h of level.hazards) if (over(b, boxOf(h), 0.6)) return 'at a hazard';
    for (const c of level.climb) if (over(b, boxOf(c), 0.45)) return 'at a climb wall';
    for (const q of placed) if (over(b, q.b, o.loose ? 0.06 : k.at === 'face' || SET_KINDS[q.p[0]].at === 'face' ? 0.15 : 0.22)) return 'in another piece';
    for (const a of level.anchors) if (dist(b, a.x, a.y, a.z) < (a.dynamic ? 2.4 : 1.5)) return 'at a ring';
    for (const c of keep) if (Math.abs(b[1] - c.y) < 3 && Math.hypot(Math.max(b[0] - c.x, 0, c.x - b[3]), Math.max(b[2] - c.z, 0, c.z - b[5])) < 2.2) return 'at a checkpoint';
    for (const q of pts) if (dist(b, q[0], q[1], q[2]) < (q[3] === 'supplies' ? 0.75 : 1.4)) return 'at ' + q[3];
    for (const [d, q, g] of decor) if (over(b, q, g)) return 'in decor ' + d;
    for (const w of boards) {
      const n = [Math.sin(w.yaw || 0), Math.cos(w.yaw || 0)];
      const h = (w.w || 1.4) / 2;
      const bb = [w.x - h * Math.abs(n[1]) - 0.7 * Math.abs(n[0]), w.y - 0.9, w.z - h * Math.abs(n[0]) - 0.7 * Math.abs(n[1]), w.x + h * Math.abs(n[1]) + 0.7 * Math.abs(n[0]), w.y + 0.9, w.z + h * Math.abs(n[0]) + 0.7 * Math.abs(n[1])];
      if (over(b, bb)) return 'before writing';
    }
    for (const s of bones) if (Math.abs(s[2] - b[1]) < 1.5 && dist(b, s[1], s[2], s[3]) < 0.55) return 'on the dead';
    for (const l of level.lights) if (dist(b, l.x, l.y, l.z) < 0.4) return 'in a lamp';
    for (const c of ways(floor)) for (const q of solid) if (c[0] > q[0] - WAY && c[0] < q[3] + WAY && c[2] > q[2] - WAY && c[2] < q[5] + WAY && dist(q, c[0], c[1], c[2]) < WAY) return 'on the way';
    if (k.at === 'face' || k.at === 'under' || o.far || o.loose) return '';
    // the middle of a small floor is where you land
    const W = floor.maxX - floor.minX;
    const D = floor.maxZ - floor.minZ;
    const cx = (floor.minX + floor.maxX) / 2;
    const cz = (floor.minZ + floor.maxZ) / 2;
    const R = Math.min(2.4, 0.25 * Math.min(W, D));
    for (const s of solid) if (Math.hypot(Math.max(s[0] - cx, 0, cx - s[3]), Math.max(s[2] - cz, 0, cz - s[5])) < R) return 'in the middle';
    if (!stillWalks(floor, solid)) return 'cuts the floor';
    return '';
  };

  // ---- the walk grid of a floor
  const CELL = 0.25;
  const free = (floor, extra) => {
    const nx = Math.round((floor.maxX - floor.minX) / CELL);
    const nz = Math.round((floor.maxZ - floor.minZ) / CELL);
    const y = floor.maxY;
    const near = solids([floor.minX, y + 0.15, floor.minZ, floor.maxX, y + 1.7, floor.maxZ]).map(boxOf);
    for (const q of placed) if (q.floor === floor) near.push(...q.solid.filter((s) => s[1] < y + 1.7));
    near.push(...extra);
    const g = new Uint8Array(nx * nz).fill(1);
    const R = 0.3;
    for (const s of near) {
      const i0 = Math.max(0, Math.floor((s[0] - R - floor.minX) / CELL));
      const i1 = Math.min(nx - 1, Math.floor((s[3] + R - floor.minX) / CELL));
      const j0 = Math.max(0, Math.floor((s[2] - R - floor.minZ) / CELL));
      const j1 = Math.min(nz - 1, Math.floor((s[5] + R - floor.minZ) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) g[j * nx + i] = 0;
    }
    return { g, nx, nz };
  };
  const reach = ({ g, nx, nz }) => {
    // the largest connected part
    const seen = new Int32Array(nx * nz).fill(-1);
    let best = [];
    let id = 0;
    for (let s = 0; s < g.length; s++) {
      if (!g[s] || seen[s] >= 0) continue;
      const q = [s];
      seen[s] = id;
      for (let k = 0; k < q.length; k++) {
        const c = q[k];
        const i = c % nx;
        for (const d of [i > 0 ? -1 : 0, i < nx - 1 ? 1 : 0, c >= nx ? -nx : 0, c < g.length - nx ? nx : 0]) {
          if (d && g[c + d] && seen[c + d] < 0) {
            seen[c + d] = id;
            q.push(c + d);
          }
        }
      }
      if (q.length > best.length) best = q;
      id++;
    }
    return best;
  };
  const edges = new Map(); // floor -> per side: how many cells of its open edges are reachable without any piece
  const edgeCells = (r, nx, nz) => {
    const n = [0, 0, 0, 0];
    for (const c of r) {
      const i = c % nx;
      const j = (c / nx) | 0;
      if (i < 2) n[0]++;
      if (i >= nx - 2) n[1]++;
      if (j < 2) n[2]++;
      if (j >= nz - 2) n[3]++;
    }
    return n;
  };
  const stillWalks = (floor, extra) => {
    if (!edges.has(floor)) {
      const f = free(Object.assign({}, floor), []);
      const r = reach(f);
      edges.set(floor, { n: edgeCells(r, f.nx, f.nz), size: r.length });
    }
    const was = edges.get(floor);
    const f = free(floor, extra);
    const r = reach(f);
    const total = f.g.reduce((a, v) => a + v, 0);
    if (total - r.length > 14) return false; // a pocket nobody can leave or reach (over 1 m2)
    if (r.length < was.size * 0.5) return false;
    const n = edgeCells(r, f.nx, f.nz);
    return n.every((v, i) => v >= was.n[i] * 0.45);
  };

  /** Where the wall face is, looking from the floor's edge outward (m from the edge; null: none within `max`). */
  const wallAt = (floor, side, along, y, max) => {
    for (let d = -4; d <= max; d += 0.05) {
      const x = side === 'W' ? floor.minX - d : side === 'E' ? floor.maxX + d : along;
      const z = side === 'N' ? floor.minZ - d : side === 'S' ? floor.maxZ + d : along;
      if (hit(x, y, z)) return r2(d - 0.05 + 0.03);
    }
    return null;
  };
  const seedOf = (floor, i) => {
    let h = 7 + i * 131;
    for (const c of floor.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return h % 997;
  };

  // ---- what is loose
  const THEME = [
    [/^(crates|barrels|tarp|shelf|trunks|sled|cart|bench|scaffold|shoring|rack|winch|pipes|ladder|barricade)/, ['crate', 'barrel', 'keg', 'case', 'drum', 'long', 'bucket', 'barrel', 'crate']],
    [/^(cot|cabinet|wheel|bier|shrouds|gbed|ward)/, ['wheelchair', 'chest', 'stool', 'case', 'bucket', 'urn']],
    [/^(altar|pew|lectern|candles|statue|bell|idol|brazier|chandelier|banner|dinner)/, ['urn', 'stool', 'bust', 'urn', 'chest', 'block']],
    [/^(tomb|opened|graves|ossuary|bones|column|stump|rubble|gibbet|chains)/, ['block', 'urn', 'bigblock', 'bust', 'barrel', 'block']],
  ];
  const planLoose = () => {
    const out = [];
    const boxes = [];
    const ids = new Set([...Object.keys(SCENES[ch]), ...(data.ledges || []).map((l) => l.id)]);
    for (const id of ids) {
      const floor = byId.get(id);
      if (!floor || floor.active === false) continue;
      const W = floor.maxX - floor.minX;
      const D = floor.maxZ - floor.minZ;
      if (W < 2.4 || D < 2.4 || W * D < 9) continue;
      let h = seedOf(floor, 3) + 1;
      const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822519) + 1013904223) >>> 0) / 4294967296;
      for (let i = 0; i < 4; i++) rnd();
      const here = placed.filter((q) => q.floor === floor);
      const bag = here.flatMap((q) => (THEME.find((t) => t[0].test(q.p[0])) || [0, []])[1]);
      const kinds = bag.length ? bag : THEME[3][1].concat(THEME[0][1]);
      const want = Math.max(1, Math.min(5, Math.round((W * D) / 18)));
      for (let n = 0; n < want; n++) {
        const kind = kinds[Math.floor(rnd() * kinds.length)];
        const K = LOOSE_KINDS[kind];
        const over90 = K.shape === 'drum' && rnd() < 0.3 && kind !== 'urn' && kind !== 'bust';
        const yaw = r2(rnd() * Math.PI * 2);
        const R = over90 ? Math.max(K.hy, K.hx) + 0.02 : Math.hypot(K.hx, K.hz) * (K.shape === 'drum' ? 0.75 : 1);
        const y = r2(floor.maxY + (over90 ? (K.hx + K.hz) / 2 : K.hy) + 0.005);
        let best = null;
        for (let t = 0; t < 90; t++) {
          const x = r2(floor.minX + R + 0.1 + rnd() * (W - 2 * R - 0.2));
          const z = r2(floor.minZ + R + 0.1 + rnd() * (D - 2 * R - 0.2));
          const b = [x - R, floor.maxY, z - R, x + R, floor.maxY + 2 * K.hy, z + R];
          if (boxes.some((q) => over(b, q, 0.05)) || refuse(b, [b], { at: 'free' }, floor, { loose: true })) continue;
          // beside what already stands there, or at a wall: nobody leaves a barrel in the open
          let d = 3;
          for (const q of here) d = Math.min(d, dist(q.b, x, y, z));
          for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let m = R; m < d; m += 0.25) if (hit(x + ux * m, y + 0.3, z + uz * m)) d = m;
          d += rnd() * 1.1;
          if (!best || d < best[0]) best = [d, x, z, b];
        }
        if (!best) continue;
        out.push([kind, best[1], y, best[2], yaw, over90 ? 1.57 : 0]);
        boxes.push(best[3]);
        // a small one on top of a crate
        if ((kind === 'crate' || kind === 'long' || kind === 'chest') && rnd() < 0.45) {
          const up = ['case', 'keg', 'bucket', 'urn'][Math.floor(rnd() * 4)];
          out.push([up, best[1], r2(floor.maxY + 2 * K.hy + LOOSE_KINDS[up].hy + 0.01), best[2], r2(yaw + (rnd() - 0.5) * 0.7), 0]);
        }
      }
    }
    out.sort((a, b) => b[2] - a[2]);
    return out;
  };

  const count = {};
  for (const [id, scene] of Object.entries(SCENES[ch])) {
    const floor = byId.get(id);
    if (!floor) {
      missed.push([id, '*', 'no such floor']);
      continue;
    }
    scene.split(';').map((q) => q.trim()).filter(Boolean).forEach((wish, wi) => {
      const [name, ...args] = wish.split(/\s+/);
      const nth = (count[name] = (count[name] || 0) + 1);
      const kind = TWIN[name] && nth % 2 === 0 ? TWIN[name] : name;
      const k = SET_KINDS[kind];
      if (!k) throw new Error(`${id}: unknown kind '${kind}'`);
      const side = args.find((a) => /^[NESW]$/.test(a));
      const nums = args.filter((a) => /^-?[\d.]+$/.test(a)).map(Number);
      const far = args.includes('far');
      const lift = (args.find((a) => /^L[\d.-]+$/.test(a)) || '').slice(1);
      const scale = +((args.find((a) => /^x[\d.]+$/.test(a)) || 'x1').slice(1));
      const q0 = args.find((a) => /^q\d$/.test(a));
      const seed = seedOf(floor, wi);
      const cand = [];
      const cx = (floor.minX + floor.maxX) / 2;
      const cz = (floor.minZ + floor.maxZ) / 2;
      const hx = (floor.maxX - floor.minX) / 2;
      const hz = (floor.maxZ - floor.minZ) / 2;
      const mk = (x, y, z, q) => {
        const p = [kind, r2(x), r2(y), r2(z), q, seed];
        if (scale !== 1) p.push(scale);
        return p;
      };
      if (k.at === 'under') {
        for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
          const x = cx + (i / 3.6) * hx;
          const z = cz + (j / 3.6) * hz;
          cand.push([Math.hypot(i / 3.6 - (nums[0] || 0), j / 3.6 - (nums[1] || 0)), mk(x, floor.minY, z - (k.d * scale) / 2, 0)]);
        }
      } else if (side) {
        const t0 = nums[0] || 0;
        const sides = far || k.at === 'face' ? [side] : [side, ...'NESW'.replace(side, '')];
        sides.forEach((sd, si) => {
          const ns = sd === 'N' || sd === 'S';
          const c = ns ? cx : cz;
          const h = ns ? hx : hz;
          const y = floor.maxY + (k.at === 'face' ? (lift === '' ? k.lift : +lift) : 0);
          for (let a = -h + (far ? 0 : 0.1); a <= h; a += 0.25) {
            const w = (k.w * scale) / 2;
            const ys = k.at === 'face' ? [y + 0.3, y + (k.h * scale) / 2, y + k.h * scale - 0.25] : [y + 0.4, y + Math.min(1.6, k.h * 0.9)];
            let d = -9;
            let bad = false;
            for (const yy of ys) for (const o of [-w * 0.9, 0, w * 0.9]) {
              const f = wallAt(floor, sd, c + a + o, yy, far ? 16 : 0.35);
              if (f === null) bad = true;
              else if (d < -8) d = f;
              else if (Math.abs(f - d) > 0.12) bad = true;
              else d = Math.min(d, f);
            }
            if (bad) {
              if (k.at === 'face' || far) continue;
              // no wall: a low thing may stand at the edge with its back to the drop
              if (k.h > 1.8 && !args.includes('edge')) continue;
              let any = false;
              for (const o of [-w * 0.9, 0, w * 0.9]) if (wallAt(floor, sd, c + a + o, y + 0.4, 0.35) !== null) any = true;
              if (any) continue;
              d = -0.3;
            }
            const g = d - 0.01;
            const at = (gg) => mk(sd === 'W' ? floor.minX - gg : sd === 'E' ? floor.maxX + gg : c + a, y, sd === 'N' ? floor.minZ - gg : sd === 'S' ? floor.maxZ + gg : c + a, SIDE_Q[sd]);
            // relief of the wall itself (flat kit parts): stand before it
            let out = 0;
            const b = pieceBounds(at(g));
            for (const q of flat) if (over([b[0] + 0.05, b[1] + 0.05, b[2] + 0.05, b[3] - 0.05, b[4] - 0.05, b[5] - 0.05], q)) {
              const into = sd === 'W' ? q[3] - b[0] : sd === 'E' ? b[3] - q[0] : sd === 'N' ? q[5] - b[2] : b[5] - q[2];
              out = Math.max(out, into);
            }
            if (out > 0.45) continue;
            cand.push([Math.abs(a / h - t0) + si * 3 + (d === -0.3 ? 0.4 : 0), at(g - out)]);
          }
        });
      } else {
        const u = nums[0] || 0;
        const v = nums[1] || 0;
        for (let i = -20; i <= 20; i++) for (let j = -20; j <= 20; j++) {
          const x = cx + (i / 20) * hx;
          const z = cz + (j / 20) * hz;
          const face = Math.abs(x - cx) > Math.abs(z - cz) ? (x > cx ? 3 : 1) : z > cz ? 2 : 0; // looks to the middle
          const want = q0 ? +q0.slice(1) : face;
          for (const q of [want, (want + 1) & 3, (want + 2) & 3, (want + 3) & 3]) {
            if (q0 && q !== want) continue;
            const f = [[0, 1], [1, 0], [0, -1], [-1, 0]][q];
            const o = (k.d * scale) / 2;
            cand.push([Math.hypot((x - cx) / hx - u, (z - cz) / hz - v) + (q === want ? 0 : q === ((want + 2) & 3) ? 0.3 : 0.2), mk(x - f[0] * o, floor.maxY, z - f[1] * o, q)]);
          }
        }
      }
      cand.sort((a, b) => a[0] - b[0]);
      const limit = far ? 9 : k.at === 'under' ? 2 : side ? 9 : 1.1;
      const why = {};
      for (const [cost, p] of cand) {
        if (cost > limit) break;
        const no = ok(p, floor, { far, wall: !!side });
        if (!no) {
          placed.push({ p, b: pieceBounds(p), solid: k.solid.map((q) => pieceBox(p, q)), floor });
          return;
        }
        why[no] = (why[no] || 0) + 1;
      }
      missed.push([id, wish, Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 3).map((e) => e.join(' x')).join(', ') || 'no candidate']);
    });
  }
  const loose = planLoose();
  log(`chapter ${ch}: ${loose.length} loose things`);
  placed.sort((a, b) => b.p[2] - a.p[2]);
  log(`chapter ${ch}: ${placed.length} pieces on ${new Set(placed.map((q) => q.floor.id)).size} floors, ${missed.length} wishes without a place`);
  // plan_waylights.mjs: what is added between all of this
  const more = extra && extra({ level, cells, placed, loose, ok, wallAt, hit, over, dist, seedOf });
  return { list: placed.map((q) => q.p), missed, loose, floors: placed.map((q) => q.floor.id), more };
}

const rowsOf = (l) => l.map((p) => `  ${JSON.stringify(p).replace(/,/g, ', ').replace(/"/g, "'")},`).join('\n');

export function source() {
  const loose = {};
  const out = {};
  const missed = {};
  for (const ch of [1, 2]) {
    const r = planChapter(ch, { log: (s) => console.log(s) });
    out[ch] = r.list;
    missed[ch] = r.missed;
    loose[ch] = r.loose;
  }
  const looseText = `/* THE LANTERN — data/loose-objects.js: what lies loose in both chapters (sim/loose3d.js moves it). GENERATED by
 * tools/abyssal-tether-3d/bake/plan_set_pieces.mjs. One thing = [kind (sim/looseKinds.js), x, y, z (its middle), yaw, laid over (radians)].
 */
export const LOOSE_CH1 = [
${rowsOf(loose[1])}
];

export const LOOSE_CH2 = [
${rowsOf(loose[2])}
];
`;
  const rows = rowsOf;
  return {
    missed,
    looseText,
    text: `/* THE LANTERN — data/set-pieces.js: the furniture, tombs, machines and wreckage of both chapters. GENERATED by
 * tools/abyssal-tether-3d/bake/plan_set_pieces.mjs from the scenes of bake/set_piece_scenes.mjs: change those, not this, then bake the light again.
 * One piece = [kind (sim/setPieceKinds.js), x, y, z, quarter turns, seed, scale?] (sim/setPiecePlan.js).
 */
export const SET_PIECES_CH1 = [
${rows(out[1])}
];

export const SET_PIECES_CH2 = [
${rows(out[2])}
];
`,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { text, looseText, missed } = source();
  if (!process.argv.includes('--quiet')) for (const ch of [1, 2]) for (const m of missed[ch]) console.log(`  ch${ch} ${m[0]}: ${m[1]} -> ${m[2]}`);
  for (const [file, now] of [[OUT, text], [OUT_LOOSE, looseText]]) {
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (process.argv.includes('--check')) {
      console.log(`${path.basename(file)} is ${old === now ? 'up to date' : 'STALE'}`);
      if (old !== now) process.exitCode = 1;
    } else fs.writeFileSync(file, now);
  }
}
