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

/**
 * THE DRAWN MASONRY of the stylized look (docs/abyssal-tether-3d/plans/INK_STYLE.md): the joints an artist would draw, over the scan. The paint melts small
 * stones into one tone, and a floor without slabs is sand. Per area { f: floor, w: wall, u: where the facing has come off }, each
 * [block length m (negative: square tiles in two tones), height m, strength 0..1, share of the lines that is lost 0..1], null = none.
 * Level 1 only: level 2 keeps its scans as they are.
 */
export const JOINTS = Object.freeze({
  1: Object.freeze([
    { f: [1.7, 1.15, 1, 0.3], w: null, u: null }, // The Threshold: broad flagstones; its castle stone shows by itself
    { f: [1.35, 0.95, 1, 0.3], w: [0.78, 0.3, 0.8, 0.42], u: null }, // The Long Swing: big worn brick
    { f: [-0.9, 0.9, 1, 0.3], w: null, u: [0.62, 0.24, 0.9, 0.2] }, // Broken Gallery: two-tone tiles, brick under the plaster
    { f: [2.6, 1.9, 0.9, 0.36], w: null, u: null }, // The Listening Vault: slabs in a cave
    { f: [0.8, 0.4, 0.9, 0.36], w: [7, 0.95, 0.7, 0.36], u: null }, // The Gullet Stair: brick floor, layered rock
    { f: [1.5, 1, 1, 0.34], w: [0.95, 0.5, 0.8, 0.4], u: null }, // The Two Descents: rubble in courses
    { f: [-1.6, 1.6, 0.9, 0.25], w: null, u: null }, // The Hollow Nave: a church floor in two tones
    { f: [1.9, 1.3, 1, 0.42], w: [1.25, 0.62, 0.8, 0.36], u: null }, // The Last Throat: slabs half under earth, great stones
  ]),
});

/**
 * Two or three colours per place (the stylized look): what the shadows lean to, what the lit side leans to, the haze of the far distance.
 * [colour, how much of it 0..1], and `gloom`: how dark it gets high over the eye. The shadow's hue is the other side of the wheel from the light's, so a room is never one colour.
 */
export const INK_PALETTES = Object.freeze({
  1: Object.freeze([
    { shade: ['#3f6fa8', 0.6], light: ['#ffe2b0', 0.25], haze: ['#5d7f9c', 0.5], mid: ['#3f8f8f', 0.75], gloom: 0.15, accent: '#c8102e' }, // The Threshold: lamp gold, night blue
    { shade: ['#5a4aa0', 0.62], light: ['#ffcf8a', 0.25], haze: ['#7a5a78', 0.45], mid: ['#b0603a', 0.75], gloom: 0.75, accent: '#0fa36b' }, // The Long Swing: orange, violet
    { shade: ['#7a3f78', 0.6], light: ['#e8f0a0', 0.3], haze: ['#7f8f58', 0.45], mid: ['#8f9a3a', 0.75], gloom: 0.75, accent: '#3a8cff' }, // Broken Gallery: sick green, plum
    { shade: ['#2f3f9a', 0.55], light: ['#ffd9a0', 0.35], haze: ['#2f8a94', 0.5], mid: ['#2a9c9c', 0.75], gloom: 0.6, accent: '#d8307c' }, // The Listening Vault: teal, indigo, a little gold
    { shade: ['#1f6a80', 0.6], light: ['#ffb48a', 0.3], haze: ['#8a3f34', 0.45], mid: ['#a8452e', 0.65], gloom: 0.85, accent: '#39c6e6' }, // The Gullet Stair: red, petrol
    { shade: ['#35588a', 0.62], light: ['#ffc8a0', 0.3], haze: ['#6a5a74', 0.45], mid: ['#b0603c', 0.75], gloom: 0.8, accent: '#8fc81e' }, // The Two Descents: rust, steel blue
    { shade: ['#3a52b0', 0.5], light: ['#fff0c8', 0.4], haze: ['#8296c0', 0.55], mid: ['#5674cc', 0.58], gloom: 0.5, accent: '#e0402a' }, // The Hollow Nave: moonlight, candle
    { shade: ['#2f6a8a', 0.62], light: ['#ffe09a', 0.3], haze: ['#a8803c', 0.45], mid: ['#c08a34', 0.75], gloom: 0.85, accent: '#8a3ae0' }, // The Last Throat: gold, sea blue
  ]),
});

/** The area at a section index of a chapter (clamped). */
export function areaOf(chapter, section) {
  const l = AREAS[chapter === 2 ? 2 : 1];
  return l[Math.max(0, Math.min(l.length - 1, section | 0))];
}
