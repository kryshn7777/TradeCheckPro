#!/usr/bin/env node
/* THE LANTERN — bake/route_cells.mjs: the ways through Chapter I that the set pieces must leave free, as the route bots really go them.
 *   AT3D_SET=off AT3D_CELLS=/tmp/cells node tools/abyssal-tether-3d/verify/verify.mjs --chapter ch1 --variant all     (records every bot's body)
 *   node tools/abyssal-tether-3d/bake/route_cells.mjs /tmp/cells                                                        (writes bake/route_cells.json)
 * Kept: the 0.5 m cells up to 6 m above a furnished floor. Format: { x,z (half metres): [y, y, ...] }.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEVEL_DATA_3D } from '../../../public/abyssal-tether-3d/src/data/level-data-3d.js';
import { SCENES } from './set_piece_scenes.mjs';

const dir = process.argv[2];
const floors = LEVEL_DATA_3D.solids.filter((s) => SCENES[1][s.id]);
const cols = {};
let n = 0;
const seen = new Set();
for (const f of fs.readdirSync(dir)) {
  for (const c of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))) {
    if (seen.has(c)) continue;
    seen.add(c);
    const [x, y, z] = c.split(',').map(Number);
    if (!floors.some((s) => x / 2 > s.minX - 1 && x / 2 < s.maxX + 1 && z / 2 > s.minZ - 1 && z / 2 < s.maxZ + 1 && y / 2 > s.maxY - 0.5 && y / 2 < s.maxY + 6)) continue;
    (cols[`${x},${z}`] = cols[`${x},${z}`] || []).push(y);
    n++;
  }
}
for (const k of Object.keys(cols)) cols[k].sort((a, b) => a - b);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'route_cells.json');
fs.writeFileSync(out, JSON.stringify(cols).replace(/\],/g, '],\n'));
console.log(`${n} of ${seen.size} cells -> ${out} (${fs.statSync(out).size} bytes)`);
