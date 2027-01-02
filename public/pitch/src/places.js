/** PITCH - places.js: what people left on the way, and where. Only numbers: the page puts it there (spares.js, dressing.js), and tools/pitch/dark.mjs looks whether it can be there. */

/**
 * Where a battery can lie: x, y, z, turned how far. Flat dry stone, each to be seen from the way. In the order of the way down, always three that stand in for one another:
 * of every three, one is there (few). So it is never the same way twice, and never too far to the next.
 */
export const SPOTS = [
  [17.78, -23.19, -11.9, 1.1], [18.33, -24.83, -14.53, 0.6], [18.06, -31.33, -15.73, 2.3], // choke
  [22.38, -34.71, -9.45, 0.2], [20.82, -34.62, -17.87, 1.7], [23.3, -39.29, -15.95, 2.1],
  [21.65, -51.5, -20.31, 0.9], [15.94, -59.87, -23.56, 2.6], [17.35, -59.87, -30.62, 1.4], // dripstone; the third at the camp
  [7.48, -60.06, -35.01, 1.2], [-1.72, -78.67, -41.76, 0.3], [-3.15, -78.61, -38.14, 2.0], // ... and the pitch
  [4.86, -108.01, -42.93, 1.5], [-3.11, -116.32, -45.65, 2.7], [-1.01, -116.34, -42.03, 0.4],
  [-10.02, -123.12, -53.82, 1.9], [-15.84, -132.16, -53.8, 0.7], [-27.55, -132.3, -58.45, 2.2], // glow; the camp
  [-47.33, -141.28, -53.83, 0.5], [-45.54, -141.33, -46.24, 0.9], [-43.66, -148.99, -42.88, 2.8], // crawl
  [-41.05, -163.94, -34.89, 1.3], [-36.3, -163.94, -34.1, 0.1], [-30.84, -169.33, -23.24, 2.4], // crystal; the camp is the second
  [-23.87, -184.46, -6.51, 0.4], [-12.37, -187.67, -3.17, 1.5], [-18.35, -187.28, -14.2, 2.5], // the Lost Camp
  [-8.77, -205.41, 3.66, 2.9], [-10.85, -225.33, 11.41, 0.9], [-2.04, -234.93, 10.4, 0.8], // throat
  [-1.45, -246.55, 9.75, 1.8], [12.88, -252.46, -4.58, 1.7], [16.8, -259.69, -10.55, 0.6], // its foot, the camp; sump
];

/** one of every three. lot: a chance, 0..1 */
export function few(lot = Math.random) {
  const out = [];
  for (let i = 0; i < SPOTS.length; i += 3) out.push(i + Math.min(2, Math.floor(lot() * 3)));
  return out;
}

/** ... and from the grotto with the glow-worms down one for the suit as well, beside each of them: in another of the same three places */
export function suits(torches, lot = Math.random) {
  return torches.slice(5).map((k) => {
    const g = Math.floor(k / 3) * 3;
    return [g, g + 1, g + 2].filter((i) => i !== k)[Math.min(1, Math.floor(lot() * 2))];
  });
}

/**
 * The small camps, further and further down, and fewer and fewer things in them: the middle of each, then what (dressing.js, Things.name), how far from the middle (x, z), turned how far,
 * tipped how far (round its own x, then z). Each lies on the ground as it is there.
 */
export const CAMPS = {
  // somebody sat down to eat, and took their time
  dripstone: { at: [17.88, -59.88, -30.91], things: [['stool', 0.1, 0.55, 0.5], ['crate', -0.62, 0.35, 1.2], ['pot', 0.5, 0, 2.1], ['thermos', 0.66, 0.3, 0.7], ['lamp', -0.12, -0.5, 0.3], ['gloves', -0.3, -0.05, 2.6]] },
  // somebody got up in a hurry
  glow: { at: [-28.23, -132.32, -59.43], things: [['stool', -0.52, 0.5, 1.1, 0, 1.57], ['pot', 0.6, 0.9, 0.4, 2.5], ['thermos', 0.46, -0.17, 2.9, 1.57], ['flashlight', -0.25, -0.35, 0.8]] },
  // somebody was hurt
  crystal: { at: [-36.9, -163.97, -34.88], things: [['medical', 0.1, 0.17, 2.4], ['pick', -0.6, -0.2, 0.9, 1.57], ['gloves', 0.55, -0.45, 1.0], ['lamp', -0.28, 0.6, 1.9, 0, 1.57]] },
  // ... and what the Lost Camp has besides (cave.py put the lantern, the crate, the radio, the jerrycan and the boots there): the stool with the note on it
  camp: { at: [-24.4, -184.6, -6.4], things: [['stool', 0.12, -0.93, 0.35], ['pot', 0.72, 0, 0.9], ['medical', -1.15, -0.75, 1.9]] },
  // somebody came this far alone
  throat: { at: [-1.9, -246.57, 10.36], things: [['pair', 0.1, 0.35, -0.6], ['flashlight', -0.35, -0.1, 2.5]] },
};

/** the note in the Lost Camp: on the stool (its number in the list above), and what it says (tools/pitch/note.py writes the same on the sheet) */
export const NOTE = {
  room: 'camp',
  on: 0,
  text: ['Day 6.', 'It does not hear us. It goes for the light.', 'Marta took the last lamp and walked off with it, so that we could go the other way.', 'There is daylight behind the water. Tonight we go, in the dark.', 'If you came for us: put out your torch.'],
};
