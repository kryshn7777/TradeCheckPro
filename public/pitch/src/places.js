/** PITCH - places.js: what people left on the way, and where. Only numbers: the page puts it there (spares.js, dressing.js), and tools/pitch/dark.mjs looks whether it can be there. */

/**
 * Where a battery can lie: x, y, z, turned how far. Flat dry stone, each to be seen from the way. In the order of the way down, always three that stand in for one another:
 * of every three, one is there (few). So it is never the same way twice, and never too far to the next.
 */
export const SPOTS = [
  [17.87, -23.18, -11.81, 1.1], [18.33, -24.83, -14.53, 0.6], [18.06, -31.32, -15.73, 2.3], // choke
  [22.65, -34.73, -9.27, 0.2], [20.91, -34.66, -17.96, 1.7], [26.55, -39.45, -20.11, 2.1],
  [21.65, -51.5, -20.31, 0.9], [15.94, -59.86, -23.56, 2.6], [17.35, -59.86, -30.62, 1.4], // dripstone; the third at the camp
  [7.57, -60.07, -35.01, 1.2], [-1.63, -78.65, -41.67, 0.3], [-2.43, -78.58, -38.14, 2.0], // ... and the pitch
  [4.86, -108.01, -42.93, 1.5], [-3.11, -116.34, -45.74, 2.7], [-1.01, -116.38, -42.03, 0.4],
  [-10.02, -123.12, -53.82, 1.9], [-15.66, -132.12, -53.89, 0.7], [-28.0, -132.23, -58.72, 2.2], // glow; the camp
  [-47.42, -141.28, -53.65, 0.5], [-45, -141.32, -46.15, 0.9], [-47.15, -149.07, -42.7, 2.8], // crawl
  [-41.68, -163.9, -35.25, 1.3], [-36.3, -163.93, -34.1, 0.1], [-30.84, -169.3, -23.24, 2.4], // crystal; the camp is the second
  [-24.5, -184.47, -6.6, 0.4], [-12.37, -187.7, -3.08, 1.5], [-18.17, -187.26, -14.2, 2.5], // the Lost Camp
  [-10.24, -202.2, 3.88, 2.9], [-10.4, -225.35, 11.41, 0.9], [-2.04, -234.87, 10.67, 0.8], // throat
  [-1.45, -246.57, 9.75, 1.8], [12.97, -252.45, -4.58, 1.7], [16.89, -259.7, -10.64, 0.6], // its foot, the camp; sump
];

/** one of every three. lot: a chance, 0..1 */
export function few(lot = Math.random) {
  const out = [];
  for (let i = 0; i < SPOTS.length; i += 3) out.push(i + Math.min(2, Math.floor(lot() * 3)));
  return out;
}

/**
 * The small camps, further and further down, and fewer and fewer things in them: the middle of each, then what (dressing.js, Things.name), how far from the middle (x, z), turned how far,
 * tipped how far (round its own x, then z). Each lies on the ground as it is there.
 */
export const CAMPS = {
  // somebody sat down to eat, and took their time
  dripstone: { at: [17.88, -59.88, -30.91], things: [['stool', 0.1, 0.55, 0.5], ['crate', -0.62, 0.35, 1.2], ['pot', 0.5, 0.0, 2.1], ['thermos', 0.66, 0.3, 0.7], ['lamp', -0.12, -0.5, 0.3], ['gloves', -0.3, 0.02, 2.6]] },
  // somebody got up in a hurry
  glow: { at: [-28.23, -132.32, -59.43], things: [['stool', -0.45, 0.5, 1.1, 0, 1.57], ['pot', 0.25, 0.62, 0.4, 2.5], ['thermos', 0.6, -0.1, 2.9, 1.57], ['flashlight', -0.25, -0.35, 0.8]] },
  // somebody was hurt
  crystal: { at: [-36.9, -163.97, -34.88], things: [['medical', 0.1, 0.1, 2.4], ['pick', -0.6, -0.2, 0.9, 1.57], ['gloves', 0.55, -0.45, 1.0], ['lamp', -0.35, 0.6, 1.9, 0, 1.57]] },
  // ... and what the Lost Camp has besides (cave.py put the lantern, the crate, the radio, the jerrycan and the boots there): the stool with the note on it
  camp: { at: [-24.4, -184.6, -6.4], things: [['stool', 0.12, -1.0, 0.35], ['pot', 0.72, 0.0, 0.9], ['medical', -1.15, -0.75, 1.9]] },
  // somebody came this far alone
  throat: { at: [-1.9, -246.57, 10.36], things: [['pair', 0.1, 0.35, -0.6], ['flashlight', -0.35, -0.1, 2.5]] },
};

/** the note in the Lost Camp: on the stool (its number in the list above), and what it says (tools/pitch/note.py writes the same on the sheet) */
export const NOTE = {
  room: 'camp',
  on: 0,
  text: ['Day 6.', 'It does not hear us. It goes for the light.', 'Marta took the last lamp and walked off with it, so that we could go the other way.', 'There is daylight behind the water. Tonight we go, in the dark.', 'If you came for us: put out your torch.'],
};
