/* THE LANTERN — data/areas.js   (docs/abyssal-tether-3d/plans/AREAS.md)
 * What every area of the shaft is built of. LAYERS are photo-scanned stone (Poly Haven, CC0; tools/abyssal-tether-3d/areas/), one layer each of
 * the texture arrays assets/textures/areas_*.ktx2; AREAS says which of them the walls, floors and carved stone of a section are, what shows where
 * the facing has come off, and how much of it has. Pure data: the renderer, the light bakes and the tests read the same table.
 */

/** Layer: [name, tile (m), relief (m), mean linear luminance the pack is graded to, colour kept (1 = the scan's)]. The order is the array's. */
export const LAYERS = Object.freeze(
  [
    ['castle_wall_slates', 3.2, 0.07, 0.13, 0.9], // 0 pale castle stone
    ['castle_brick_07', 2.8, 0.045, 0.085, 0.62], // 1 broken red brick
    ['damaged_plaster', 3.4, 0.035, 0.15, 0.85], // 2 plaster coming off brick
    ['dark_rock', 3.8, 0.16, 0.055, 1], // 3 black cave rock
    ['cliff_side', 4.2, 0.16, 0.09, 0.62], // 4 red strata
    ['rock_wall_13', 2.8, 0.06, 0.06, 1], // 5 dark rubble in mortar
    ['sandstone_blocks_05', 4, 0.06, 0.17, 0.7], // 6 pale cathedral blocks
    ['rustic_stone_wall', 2.4, 0.06, 0.12, 0.85], // 7 big yellow stones
    ['rock_wall_16', 3, 0.05, 0.035, 1], // 8 black ashlar
    ['cobblestone_floor_04', 2.2, 0.045, 0.1, 0.9], // 9 mossy cobbles
    ['monastery_stone_floor', 2.6, 0.03, 0.07, 1], // 10 dark flagstones
    ['worn_tile_floor', 2.6, 0.006, 0.075, 1], // 11 dirty tiles
    ['dry_riverbed_rock', 3.4, 0.09, 0.06, 0.9], // 12 split rock
    ['worn_brick_floor', 2.2, 0.03, 0.075, 0.68], // 13 worn red brick
    ['rock_tile_floor', 2.8, 0.02, 0.17, 0.8], // 14 granite slabs
    ['brown_mud_dry', 2.4, 0.05, 0.075, 0.9], // 15 dry earth
    ['old_planks_02', 2.4, 0.015, 0.07, 1], // 16 old planks
    ['rock_surface', 1.8, 0.012, 0.12, 0.7], // 17 plain dressed stone (everything carved)
  ].map((l) => Object.freeze({ name: l[0], tile: l[1], relief: l[2], luma: l[3], sat: l[4] })),
);
export const DRESSED = 17;

/** wall / floor: [layer, layer under it, how much of that shows 0..1]; tints multiply (linear). `dress`: the tint of carved stone. wet 0..1.
 *  ceil: the layer of every underside (a course of bricks seen from below reads as a grid). */
const A = (wall, floor, wallTint, floorTint, dress, wet, ceil) => Object.freeze({ wall: Object.freeze(wall), floor: Object.freeze(floor), wallTint: Object.freeze(wallTint), floorTint: Object.freeze(floorTint), dress: Object.freeze(dress), wet, ceil });
const W = [1, 1, 1];

export const AREAS = Object.freeze({
  1: Object.freeze([
    A([0, 5, 0.16], [9, 15, 0.2], W, W, [1, 0.98, 0.92], 0.05, 16), // The Threshold: pale castle stone, mossy cobbles
    A([1, 0, 0.2], [10, 15, 0.22], W, W, [0.72, 0.6, 0.52], 0, 16), // The Long Swing: broken red brick over the old stone
    A([2, 1, 0.24], [11, 13, 0.2], [0.92, 1, 0.9], W, [0.95, 1, 0.9], 0.08, 2), // Broken Gallery: plaster off brick, dirty tiles
    A([3, 8, 0.22], [12, 3, 0.25], W, [0.8, 0.95, 1], [0.45, 0.5, 0.52], 0.5, 3), // The Listening Vault: a cave with water in it
    A([4, 3, 0.18], [13, 15, 0.26], W, W, [0.95, 0.6, 0.45], 0, 4), // The Gullet Stair: red strata
    A([5, 15, 0.14], [10, 15, 0.42], W, [0.9, 0.85, 0.8], [0.6, 0.58, 0.56], 0, 3), // The Two Descents: rubble and earth
    A([6, 0, 0.18], [14, 9, 0.16], [0.92, 0.98, 1.05], [0.95, 1, 1.04], [1.35, 1.42, 1.5], 0.04, 17), // The Hollow Nave: pale and cold
    A([7, 4, 0.18], [15, 14, 0.3], [1.1, 0.95, 0.75], [1.1, 0.95, 0.8], [1.2, 1, 0.75], 0, 16), // The Last Throat: yellow stone, dry earth
  ]),
  2: Object.freeze([
    A([5, 1, 0.2], [9, 15, 0.25], W, W, [0.8, 0.72, 0.62], 0, 16), // The Lowering
    A([2, 1, 0.3], [9, 15, 0.14], [1, 0.9, 0.78], W, [1, 0.88, 0.72], 0.1, 16), // The Street of Doors: houses
    A([6, 2, 0.2], [14, 10, 0.24], [1, 0.9, 0.76], [1, 0.92, 0.82], [1.2, 1.05, 0.85], 0, 17), // The Chandeliers
    A([1, 2, 0.22], [16, 13, 0.12], W, W, [0.75, 0.6, 0.5], 0, 16), // The Waking Hall: brick and boards
    A([7, 0, 0.2], [10, 9, 0.2], W, W, [1, 0.85, 0.65], 0, 16), // The Tolling Gallery
    A([8, 5, 0.22], [13, 15, 0.3], [1.2, 1.1, 1], [0.6, 0.55, 0.5], [0.5, 0.45, 0.42], 0, 3), // The Snuffing: burnt black
    A([3, 8, 0.3], [12, 15, 0.3], [0.9, 0.85, 0.8], [0.6, 0.55, 0.5], [0.4, 0.36, 0.33], 0, 3), // The Soot Throat
  ]),
});

/** The area at a section index of a chapter (clamped). */
export function areaOf(chapter, section) {
  const l = AREAS[chapter === 2 ? 2 : 1];
  return l[Math.max(0, Math.min(l.length - 1, section | 0))];
}
