/* THE LANTERN: what the light bakes take from the dressed level besides its solids and lamps (docs/abyssal-tether-3d/plans/AREAS.md):
 *   casters(level)            boxes [x0, y0, z0, x1, y1, z1] of the furniture that stops light (sim/setPieceKinds.js `cast`)
 *   candles(level)            its candles, embers and braziers as small flame lamps { x, y, z, color, candela, range, flicker }
 *   stoneAlbedo(level, solid) the mean linear colour of the stone a solid is built of (data/areas.js, areas/means.json)
 */
import fs from 'node:fs';
import { AREAS, LAYERS, areaOf } from '../../../public/abyssal-tether-3d/src/data/areas.js';
import { SET_KINDS } from '../../../public/abyssal-tether-3d/src/sim/setPieceKinds.js';
import { pieceBox, setPieceBoxes } from '../../../public/abyssal-tether-3d/src/sim/setPiecePlan.js';

const MEANS = JSON.parse(fs.readFileSync(new URL('../areas/means.json', import.meta.url), 'utf8'));
export const chapterOf = (level) => (level && level.data && level.data.c2 ? 2 : 1);

export const casters = (level) => setPieceBoxes(level.setPieces, 'cast');

export function candles(level, candela = 7) {
  const out = [];
  for (const p of level.setPieces || []) {
    const k = SET_KINDS[p[0]];
    for (const l of (k && k.lights) || []) {
      const b = pieceBox(p, [l[0], l[1], l[2], l[0], l[1], l[2]]);
      out.push({ x: b[0], y: b[1] + 0.12, z: b[2], color: '#ff9a48', candela: candela * l[3] * l[3], range: 7 + 4 * l[3], flicker: 1 });
    }
  }
  return out;
}

const mix = (list, tint) => {
  const a = MEANS[LAYERS[list[0]].name];
  const b = MEANS[LAYERS[list[1]].name];
  return [0, 1, 2].map((i) => (a[i] + (b[i] - a[i]) * list[2]) * tint[i]);
};
const METAL = [0.09, 0.075, 0.065];
export function stoneAlbedo(level, s) {
  if (s.kind === 'metal' || s.kind === 'grate') return METAL;
  const a = areaOf(chapterOf(level), level.sectionIndexAt((s.minY + s.maxY) / 2));
  const flat = s.maxY - s.minY < 2.5 && Math.min(s.maxX - s.minX, s.maxZ - s.minZ) > 1.2; // a ledge, a floor: what you see of it is its top
  return flat ? mix(a.floor, a.floorTint) : mix(a.wall, a.wallTint);
}
export { AREAS };
