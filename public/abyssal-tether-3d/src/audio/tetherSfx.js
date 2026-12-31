/* THE LANTERN — audio/tetherSfx.js
 * TETHERS.md: the sounds of the tethers (sim/tethers3d.js) in the sfxBank.js format; the same extension points as weaponSfx.js.
 *
 *   tether:fire     'tether.fire'     the second launcher: a hard pneumatic cough and the line running out          head
 *   tether:tie      'tether.bite'     the hook biting where it lands, then the rope twanging taut                   world
 *   tether:miss     'tether.miss'     the hook rattling back into the gun                                           head
 *   tether:strain   'tether.strain'   the rope creaking under it, fibres giving one by one (shriller near the end)  world
 *   tether:ratchet  'tether.ratchet'  the winch, tooth by tooth                                                     head
 *   tether:slam     'tether.slam'     tons of masonry hauled into a wall                                            world
 *   tether:break    'tether.snap'     the rope parting: a whip crack and its tail                                   world
 *   tether:cut      'tether.cut'      a blade through a taut line                                                   head
 *   tether:refuse   'tether.refuse'   a dead trigger                                                                head
 * Node-importable; no Math.random.
 */
const F = Object.freeze;
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

export const TETHER_RECIPES = F({
  'tether.fire': F({
    bus: 'player', prio: 2, gap: 0.15, level: 0.62, send: 0.22, maxInst: 1, vary: F({ rule: 'cycle', n: 4, pitch: 0.05, level: 0.06, time: 0.06 }),
    note: 'a hard pneumatic cough, the hook leaving, the line hissing out behind it',
    layers: F([
      F({ t: 'tone', w: 'sine', f: 150, f2: 55, sw: 0.07, a: 0.002, d: 0.09, g: 1 }),
      F({ t: 'noise', src: 'white', ft: 'highpass', f: 1500, q: 0, a: 0.001, d: 0.045, g: 0.8 }),
      F({ t: 'modal', f: 640, r: F([1, 2.4, 4.1, 6]), m: F([0.5, 0.3, 0.14, 0.06]), d: 0.05, g: 0.5 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 2600, f2: 1300, sw: 0.4, q: 1.6, at: 0.03, a: 0.02, h: 0.18, d: 0.2, g: 0.4, lfo: F([38, 0.45]) }),
    ]),
  }),
  'tether.bite': F({
    bus: 'player', prio: 2, gap: 0.06, level: F([0.5, 0.75]), send: 0.4, space: 'world', floor: 0.3, maxInst: 2, vary: F({ rule: 'hash', n: 6, pitch: 0.07, level: 0.08 }),
    note: 'steel into stone, chips falling, then the rope twanging taut',
    layers: F([
      F({ t: 'modal', f: 1250, r: F([1, 1.7, 2.9, 4.6]), m: F([0.5, 0.35, 0.2, 0.1]), d: 0.09, g: 0.7 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 800, q: 0.4, a: 0.001, d: 0.06, g: 0.9 }),
      F({ t: 'ticks', src: 'white', f: 1800, f2: 4200, q: 5, n: 6, span: 0.35, at: 0.04, d: 0.006, g: 0.3, falloff: 0.5 }),
      F({ t: 'tone', w: 'triangle', f: 118, f2: 96, sw: 0.5, at: 0.05, a: 0.004, h: 0.04, d: 0.5, g: 0.55, lfo: F([27, 0.4]) }),
    ]),
  }),
  'tether.miss': F({
    bus: 'player', prio: 1, gap: 0.3, level: 0.35, send: 0.1, maxInst: 1, vary: F({ rule: 'cycle', n: 3, pitch: 0.05 }),
    note: 'nothing to bite: the hook rattling home',
    layers: F([
      F({ t: 'ticks', src: 'white', f: 2100, f2: 3000, q: 7, n: 7, span: 0.4, d: 0.006, g: 0.5 }),
      F({ t: 'modal', f: 900, r: F([1, 2.3, 3.8]), m: F([0.5, 0.2, 0.1]), at: 0.42, d: 0.04, g: 0.6 }),
    ]),
  }),
  'tether.strain': F({
    bus: 'creature', prio: 2, gap: 0.35, level: F([0.4, 0.75]), send: 0.35, space: 'world', floor: 0.35, maxInst: 2, vary: F({ rule: 'cycle', n: 7, pitch: 0.14, level: 0.1, time: 0.12 }),
    note: 'the rope creaking under tons of it, fibres giving one after the other',
    layers: F([
      F({ t: 'tone', w: 'sawtooth', f: F([92, 210]), f2: F([128, 300]), sw: 0.4, a: 0.05, h: 0.12, d: 0.25, g: 0.28, lfo: F([31, 0.7]) }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: F([520, 1150]), f2: F([760, 1700]), sw: 0.4, q: 9, a: 0.04, h: 0.16, d: 0.2, g: 0.9, lfo: F([44, 0.8]) }),
      F({ t: 'ticks', src: 'white', f: 1500, f2: 3800, q: 6, n: F([2, 7]), span: 0.45, at: 0.08, d: 0.005, g: 0.5 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 190, q: 0.4, a: 0.08, h: 0.15, d: 0.3, g: 0.7 }),
    ]),
  }),
  'tether.ratchet': F({
    bus: 'player', prio: 1, gap: 0.08, level: 0.28, send: 0.08, maxInst: 2, vary: F({ rule: 'cycle', n: 5, pitch: 0.06, level: 0.12 }),
    note: 'one tooth of the winch',
    layers: F([
      F({ t: 'modal', f: 1450, r: F([1, 2.2, 3.7]), m: F([0.5, 0.25, 0.12]), d: 0.022, g: 0.8 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 420, q: 1.5, a: 0.002, d: 0.04, g: 0.5 }),
    ]),
  }),
  'tether.slam': F({
    bus: 'stinger', prio: 3, gap: 0.3, level: 0.95, send: 0.6, space: 'world', floor: 0.5, maxInst: 1, vary: F({ rule: 'cycle', n: 3, pitch: 0.05 }),
    note: 'tons of masonry and meat hauled into a wall: the boom, the wet of it, stones coming down after',
    layers: F([
      F({ t: 'tone', w: 'sine', f: 74, f2: 27, sw: 0.22, a: 0.003, h: 0.05, d: 0.45, g: 1.5 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 460, q: 0.5, a: 0.003, h: 0.08, d: 0.4, g: 1.3 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 720, f2: 240, sw: 0.16, q: 2.4, at: 0.02, a: 0.008, h: 0.05, d: 0.14, g: 0.8 }),
      F({ t: 'ticks', src: 'pink', f: 700, f2: 2600, q: 4, n: 20, span: 1.5, at: 0.12, d: 0.014, g: 0.42, falloff: 0.7 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 230, q: 0.3, at: 0.55, a: 0.03, h: 0.1, d: 0.8, g: 0.4 }),
    ]),
  }),
  'tether.snap': F({
    bus: 'player', prio: 3, gap: 0.1, level: 0.85, send: 0.55, space: 'world', floor: 0.45, maxInst: 2, vary: F({ rule: 'cycle', n: 4, pitch: 0.06 }),
    note: 'the rope parting: a whip crack, the ends lashing past, the hook skittering away',
    layers: F([
      F({ t: 'noise', src: 'white', ft: 'highpass', f: 2200, q: 0, a: 0.0006, d: 0.03, g: 1.5 }),
      F({ t: 'tone', w: 'triangle', f: 420, f2: 90, sw: 0.09, a: 0.001, d: 0.12, g: 0.8 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 1500, f2: 380, sw: 0.3, q: 1.8, at: 0.03, a: 0.01, h: 0.06, d: 0.22, g: 0.8 }),
      F({ t: 'ticks', src: 'white', f: 1900, f2: 3400, q: 7, n: 6, span: 0.6, at: 0.2, d: 0.008, g: 0.3, falloff: 0.6 }),
    ]),
  }),
  'tether.cut': F({
    bus: 'player', prio: 2, gap: 0.15, level: 0.5, send: 0.15, maxInst: 1, vary: F({ rule: 'cycle', n: 3, pitch: 0.05 }),
    note: 'a blade through a taut line',
    layers: F([
      F({ t: 'noise', src: 'white', ft: 'bandpass', f: 5200, f2: 2600, sw: 0.05, q: 2, a: 0.002, d: 0.05, g: 0.9 }),
      F({ t: 'tone', w: 'triangle', f: 330, f2: 120, sw: 0.07, at: 0.03, a: 0.001, d: 0.09, g: 0.7 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 1200, f2: 500, sw: 0.2, q: 1.5, at: 0.04, a: 0.01, d: 0.16, g: 0.5 }),
    ]),
  }),
  'tether.refuse': F({
    bus: 'ui', prio: 0, gap: 0.25, level: 0.3, send: 0.02, vary: F({ rule: 'fixed', n: 1 }),
    note: 'a dead trigger: the valve has no pressure yet',
    layers: F([
      F({ t: 'modal', f: 1100, r: F([1, 2.5]), m: F([0.5, 0.2]), d: 0.02, g: 0.7 }),
      F({ t: 'noise', src: 'white', ft: 'highpass', f: 3500, q: 0, at: 0.02, a: 0.01, d: 0.08, g: 0.25 }),
    ]),
  }),
});

function place(o, p) {
  o.x = num(p.x, NaN);
  o.y = num(p.y, NaN);
  o.z = num(p.z, NaN);
  return o.x === o.x && o.y === o.y && o.z === o.z;
}
const world = (id, k) => (p, E) => {
  const o = E.opts();
  if (place(o, p)) E.play(id, typeof k === 'function' ? k(p) : k, o);
};
const head = (id) => (p, E) => {
  E.play(id, 0.5, null);
};

export const TETHER_ROUTES = F({
  'tether:fire': head('tether.fire'),
  'tether:tie': world('tether.bite', (p) => (p.mason ? 1 : 0.5)),
  'tether:snare': world('tether.bite', 1),
  'tether:miss': head('tether.miss'),
  'tether:strain': world('tether.strain', (p) => 1 - Math.min(1, num(p.left, 5) / 6)),
  'tether:ratchet': head('tether.ratchet'),
  'tether:slam': world('tether.slam', 1),
  'tether:break': world('tether.snap', 1),
  'tether:cut': head('tether.cut'),
  'tether:refuse': head('tether.refuse'),
});

/** Adds the recipes and the routes to the game's audio (once). Returns true when the engine took them. */
export function registerTetherSfx(audio) {
  if (!audio || typeof audio.registerSfx !== 'function' || typeof audio.registerSfxRoute !== 'function') return false;
  for (const id of Object.keys(TETHER_RECIPES)) if (!audio.registerSfx(id, TETHER_RECIPES[id])) return false;
  for (const t of Object.keys(TETHER_ROUTES)) audio.registerSfxRoute(t, TETHER_ROUTES[t]);
  return true;
}
