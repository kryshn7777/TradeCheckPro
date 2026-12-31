/* THE LANTERN — sim/setPiecePlan.js
 * The set pieces of a level (data/set-pieces.js, written by tools/abyssal-tether-3d/bake/plan_set_pieces.mjs): where each one stands and which boxes
 * of it are solid / stop light. Pure (no three.js, no DOM); Level3D, the view, the light bakes and the tests all read the same list.
 *
 * One piece = [kind, x, y, z, quarter, seed, scale?]: (x, y, z) is where its back centre stands (a hanging one: its top), quarter turns it by
 * quarter x 90 degrees about y (0: its front looks to +z, 1: +x, 2: -z, 3: -x), so its boxes stay axis-aligned.
 */
import { SET_KINDS } from './setPieceKinds.js';

/** The box [x0, y0, z0, x1, y1, z1] of piece `p` in the world. */
export function pieceBox(p, b) {
  const s = p[6] || 1;
  const q = p[4] & 3;
  let x0 = b[0] * s;
  let z0 = b[2] * s;
  let x1 = b[3] * s;
  let z1 = b[5] * s;
  if (q === 1) [x0, z0, x1, z1] = [z0, -x1, z1, -x0];
  else if (q === 2) [x0, z0, x1, z1] = [-x1, -z1, -x0, -z0];
  else if (q === 3) [x0, z0, x1, z1] = [-z1, x0, -z0, x1];
  return [p[1] + x0, p[2] + b[1] * s, p[3] + z0, p[1] + x1, p[2] + b[4] * s, p[3] + z1];
}

/** Everything the piece takes up (its footprint x its height). */
export function pieceBounds(p) {
  const k = SET_KINDS[p[0]];
  return pieceBox(p, k.at === 'under' ? [-k.w / 2, -k.h, 0, k.w / 2, 0, k.d] : [-k.w / 2, 0, 0, k.w / 2, k.h, k.d]);
}

/** All world boxes of a list of pieces: which = 'solid' (a body, a rope) | 'cast' (light). */
export function setPieceBoxes(list, which = 'solid') {
  const out = [];
  for (const p of list || []) {
    const k = SET_KINDS[p[0]];
    if (k) for (const b of k[which]) out.push(pieceBox(p, b));
  }
  return out;
}

/** A number that changes when any piece does (the light bakes store it with the level's own). */
export function setPieceHash(list) {
  let h = 0x811c9dc5;
  const add = (v) => {
    h = Math.imul(h ^ (v & 0xffff), 0x01000193);
    h = Math.imul(h ^ ((v >> 16) & 0xffff), 0x01000193);
  };
  for (const b of setPieceBoxes(list, 'cast')) for (const v of b) add(Math.round(v * 100));
  return h >>> 0;
}
