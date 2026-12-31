/* THE LANTERN — audio/oozeSfx.js
 * MASON_BLOOD.md: a thick drop on stone (sim/masonOoze.js 'mason:drip' {x, y, z, near, above}) and one on you ('mason:drip:you'). While it hangs
 * over you without a sound these are all there is to hear, so then they are louder and nothing covers them.
 * MASON_BODY.md: its neck, when the head tips over by another step ('mason:crack' {k, x, y, z}).
 * The sfxBank.js format, like tetherSfx.js. Node-importable; no Math.random.
 */
const F = Object.freeze;

export const OOZE_RECIPES = F({
  'ooze.drip': F({
    bus: 'creature', prio: 1, gap: 0.08, level: F([0.1, 0.5]), send: 0.4, space: 'world', floor: 0.05, maxInst: 4, vary: F({ rule: 'hash', n: 11, pitch: 0.22, level: 0.2 }),
    note: 'something thicker than water, on stone',
    layers: F([
      F({ t: 'tone', w: 'sine', f: 520, f2: 1150, sw: 0.035, a: 0.001, d: 0.045, g: 0.55 }),
      F({ t: 'tone', w: 'sine', f: 210, f2: 120, sw: 0.05, a: 0.0008, d: 0.06, g: 0.8 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 1700, f2: 700, sw: 0.05, q: 1.4, a: 0.0008, d: 0.035, g: 0.6 }),
    ]),
  }),
  'mason.crack': F({
    bus: 'creature', prio: 3, gap: 0.07, level: F([0.35, 0.95]), send: 0.35, space: 'world', floor: 0.12, maxInst: 3, vary: F({ rule: 'hash', n: 13, pitch: 0.25, level: 0.15 }),
    note: 'vertebrae going over each other: two dry snaps close together, something wet under them',
    layers: F([
      F({ t: 'noise', src: 'white', ft: 'bandpass', f: 3100, f2: 1500, sw: 0.02, q: 1.1, a: 0.0003, d: 0.016, g: 1 }),
      F({ t: 'tone', w: 'triangle', f: 610, f2: 260, sw: 0.02, a: 0.0004, d: 0.03, g: 0.7 }),
      F({ t: 'noise', src: 'white', ft: 'bandpass', f: 2200, f2: 900, sw: 0.02, q: 1.4, at: 0.038, a: 0.0003, d: 0.02, g: 0.85 }),
      F({ t: 'tone', w: 'triangle', f: 430, f2: 190, sw: 0.025, at: 0.038, a: 0.0004, d: 0.04, g: 0.6 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 520, f2: 240, sw: 0.12, q: 2.2, at: 0.05, a: 0.012, d: 0.11, g: 0.5 }),
    ]),
  }),
  'ooze.you': F({
    bus: 'player', prio: 2, gap: 0.8, level: 0.55, send: 0.05, maxInst: 1, vary: F({ rule: 'cycle', n: 4, pitch: 0.12 }),
    note: 'on your shoulder: close, soft, warm',
    layers: F([
      F({ t: 'tone', w: 'sine', f: 170, f2: 80, sw: 0.05, a: 0.001, d: 0.07, g: 1 }),
      F({ t: 'noise', src: 'pink', ft: 'lowpass', f: 900, q: 0.5, a: 0.001, d: 0.045, g: 0.8 }),
      F({ t: 'noise', src: 'pink', ft: 'bandpass', f: 600, f2: 280, sw: 0.25, q: 2, at: 0.06, a: 0.03, d: 0.16, g: 0.3 }),
    ]),
  }),
});

export const OOZE_ROUTES = F({
  'mason:drip'(p, E) {
    const o = E.opts();
    o.x = p.x;
    o.y = p.y;
    o.z = p.z;
    if (!(o.x === o.x && o.y === o.y && o.z === o.z)) return;
    const k = Math.max(0, 1 - p.near / 16) * (p.above ? 1 : 0.35);
    if (k > 0.04) E.play('ooze.drip', k, o);
  },
  'mason:crack'(p, E) {
    const o = E.opts();
    o.x = p.x;
    o.y = p.y;
    o.z = p.z;
    if (o.x === o.x && o.y === o.y && o.z === o.z) E.play('mason.crack', p.k, o);
  },
  'mason:drip:you': (p, E) => E.play('ooze.you', 1, null),
});

export function registerOozeSfx(audio) {
  if (!audio || typeof audio.registerSfx !== 'function' || typeof audio.registerSfxRoute !== 'function') return false;
  for (const id of Object.keys(OOZE_RECIPES)) if (!audio.registerSfx(id, OOZE_RECIPES[id])) return false;
  for (const t of Object.keys(OOZE_ROUTES)) audio.registerSfxRoute(t, OOZE_ROUTES[t]);
  return true;
}
