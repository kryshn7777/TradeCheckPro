/* THE LANTERN — audio/looseSfx.js
 * LOOSE_OBJECTS.md: what loose things sound like (sim/loose3d.js, sim/masonThrow.js), in the sfxBank.js format, like tetherSfx.js.
 *
 *   loose:hit      'loose.wood' | 'loose.iron' | 'loose.stone'   by what it is made of; k = how hard (speed x weight)            world
 *   mason:lift     'loose.lift'      stone fingers closing on it, wood complaining                                               world
 *   mason:throw    'loose.throw'     a grunt of air and the thing coming, turning over                                           world
 *   loose:mason    'loose.mason'     something heavy going into meat and masonry                                                 world
 *   loose:player   'loose.you'       the blow                                                                                    head
 * Node-importable; no Math.random.
 */
const F = Object.freeze;
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

export const LOOSE_RECIPES = F({
  'loose.wood': F({
    bus: 'player', prio: 1, gap: 0.05, level: F([0.12, 0.8]), send: 0.35, space: 'world', floor: 0.18, maxInst: 4, vary: F({ rule: 'hash', n: 9, pitch: 0.16, level: 0.12, time: 0.1 }),
    note: 'staves and boards on stone: a hollow knock, its boards chattering after',
    layers: F([
      F({ t: 'modal', f: F([190, 128]), r: F([1, 1.62, 2.35, 3.4, 5.1]), m: F([0.6, 0.42, 0.26, 0.15, 0.07]), d: F([0.06, 0.11]), g: 0.95 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: F([420, 300]), q: 0.5, a: 0.001, d: 0.07, g: 0.9 }),
      F({ t: 'ticks', src: 'pink', f: 700, f2: 1500, q: 5, n: F([2, 6]), span: 0.16, at: 0.03, d: 0.012, g: 0.4, falloff: 0.5 }),
    ]),
  }),
  'loose.iron': F({
    bus: 'player', prio: 1, gap: 0.05, level: F([0.1, 0.7]), send: 0.45, space: 'world', floor: 0.18, maxInst: 4, vary: F({ rule: 'hash', n: 9, pitch: 0.2, level: 0.12 }),
    note: 'sheet iron on stone: a dull clang with a long wrong note',
    layers: F([
      F({ t: 'modal', f: F([410, 260]), r: F([1, 1.51, 2.27, 2.93, 4.16, 6.2]), m: F([0.5, 0.4, 0.34, 0.2, 0.13, 0.06]), d: F([0.14, 0.42]), g: 0.75 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 2400, q: 1.2, a: 0.0006, d: 0.02, g: 0.7 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 260, q: 0.5, a: 0.001, d: 0.08, g: 0.7 }),
    ]),
  }),
  'loose.stone': F({
    bus: 'player', prio: 1, gap: 0.05, level: F([0.14, 0.9]), send: 0.4, space: 'world', floor: 0.2, maxInst: 4, vary: F({ rule: 'hash', n: 9, pitch: 0.12, level: 0.12 }),
    note: 'dressed stone on stone: a thud you feel, grit running off',
    layers: F([
      F({ t: 'tone', w: 'sine', f: 96, f2: 42, sw: 0.09, a: 0.001, d: 0.13, g: 1.1 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 620, q: 0.5, a: 0.0008, d: 0.06, g: 1.1 }),
      F({ t: 'modal', f: 760, r: F([1, 1.9, 3.1]), m: F([0.4, 0.2, 0.1]), d: 0.03, g: 0.5 }),
      F({ t: 'ticks', src: 'pink', f: 1100, f2: 3000, q: 4, n: F([3, 10]), span: 0.4, at: 0.05, d: 0.008, g: 0.25, falloff: 0.7 }),
    ]),
  }),
  'loose.lift': F({
    bus: 'creature', prio: 2, gap: 0.6, level: 0.75, send: 0.45, space: 'world', floor: 0.3, maxInst: 1, vary: F({ rule: 'cycle', n: 4, pitch: 0.08 }),
    note: 'stone fingers closing round it, and it leaving the floor',
    layers: F([
      F({ t: 'ticks', src: 'pink', f: 420, f2: 900, q: 6, n: 9, span: 0.5, d: 0.022, g: 0.9 }),
      F({ t: 'noise', src: 'brown', ft: 'bandpass', f: 180, f2: 340, sw: 0.6, q: 2, a: 0.12, h: 0.3, d: 0.3, g: 1.1, lfo: F([13, 0.6]) }),
      F({ t: 'tone', w: 'sawtooth', f: 58, f2: 74, sw: 0.7, a: 0.2, h: 0.3, d: 0.35, g: 0.3, lfo: F([23, 0.6]) }),
    ]),
  }),
  'loose.throw': F({
    bus: 'creature', prio: 3, gap: 0.4, level: 0.9, send: 0.4, space: 'world', floor: 0.35, maxInst: 1, vary: F({ rule: 'cycle', n: 4, pitch: 0.07 }),
    note: 'let go: a cough of air, the thing coming, turning over',
    layers: F([
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 340, q: 0.6, a: 0.004, h: 0.05, d: 0.2, g: 1.3 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 340, f2: 1150, sw: 0.55, q: 1.3, at: 0.05, a: 0.2, h: 0.14, d: 0.3, g: 1, lfo: F([7.5, 0.7]) }),
    ]),
  }),
  'loose.mason': F({
    bus: 'creature', prio: 3, gap: 0.4, level: 1, send: 0.5, space: 'world', floor: 0.45, maxInst: 1, vary: F({ rule: 'cycle', n: 3, pitch: 0.06 }),
    note: 'something heavy going into meat and masonry',
    layers: F([
      F({ t: 'tone', w: 'sine', f: 88, f2: 34, sw: 0.14, a: 0.001, h: 0.03, d: 0.3, g: 1.4 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 620, f2: 210, sw: 0.12, q: 2, a: 0.002, h: 0.04, d: 0.12, g: 1.1 }),
      F({ t: 'modal', f: 170, r: F([1, 1.7, 2.6, 4]), m: F([0.5, 0.35, 0.2, 0.1]), d: 0.1, g: 0.8 }),
      F({ t: 'ticks', src: 'pink', f: 700, f2: 2200, q: 4, n: 12, span: 0.8, at: 0.08, d: 0.012, g: 0.35, falloff: 0.6 }),
    ]),
  }),
  'loose.you': F({
    bus: 'stinger', prio: 3, gap: 0.4, level: 0.9, send: 0.2, maxInst: 1, vary: F({ rule: 'cycle', n: 3, pitch: 0.05 }),
    note: 'it lands: in the chest, not in the ears',
    layers: F([
      F({ t: 'tone', w: 'sine', f: 72, f2: 30, sw: 0.16, a: 0.001, h: 0.04, d: 0.26, g: 1.6 }),
      F({ t: 'noise', src: 'brown', ft: 'lowpass', f: 380, q: 0.5, a: 0.001, h: 0.02, d: 0.13, g: 1.2 }),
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
  if (place(o, p)) E.play(id, k, o);
};

export const LOOSE_ROUTES = F({
  'loose:hit'(p, E) {
    const o = E.opts();
    if (!place(o, p)) return;
    const k = Math.min(1, (num(p.speed, 1) / 11) * (0.45 + Math.min(0.75, num(p.kg, 20) / 110)));
    if (k > 0.05) E.play(p.sound === 'iron' ? 'loose.iron' : p.sound === 'stone' ? 'loose.stone' : 'loose.wood', k, o);
  },
  'mason:lift': world('loose.lift', 1),
  'mason:throw': world('loose.throw', 1),
  'loose:mason': world('loose.mason', 1),
  'loose:player': (p, E) => E.play('loose.you', 1, null),
});

/** Adds the recipes and the routes to the game's audio (once). Returns true when the engine took them. */
export function registerLooseSfx(audio) {
  if (!audio || typeof audio.registerSfx !== 'function' || typeof audio.registerSfxRoute !== 'function') return false;
  for (const id of Object.keys(LOOSE_RECIPES)) if (!audio.registerSfx(id, LOOSE_RECIPES[id])) return false;
  for (const t of Object.keys(LOOSE_ROUTES)) audio.registerSfxRoute(t, LOOSE_ROUTES[t]);
  return true;
}
