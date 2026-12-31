/* THE LANTERN — audio/samplePack.js   (docs/abyssal-tether-3d/plans/SFX_SOURCES.md)
 * Recorded sounds in place of the synthesised ones. Everything the game plays once starts in AudioManager3D._begin(name, ...): when `name` is in SAMPLES and
 * its recording is here, the recording goes to that voice's output (so distance, walls, echo, stealing and the level the game asked for all stay) and the
 * synthesis is led away: into nothing, or, where `under` is above 0, softly under the recording. Until the pack has arrived, and for every name that is not
 * in the table, the game sounds as it did. `?sfx=synth` keeps it that way (to compare).
 *
 * assets/audio/sfx/pack.bin (tools/abyssal-tether-3d/sfx/build_sfx.py): every take has the same loudness, so `db` below is what sets a sound against the one
 * it replaces (tools/abyssal-tether-3d/sfx/match.mjs measures both in Chromium and prints the numbers).
 */
const URL_ = (() => {
  try {
    return new URL('../../assets/audio/sfx/pack.bin', import.meta.url).href;
  } catch {
    return 'assets/audio/sfx/pack.bin';
  }
})();

/** name in _begin: [slot of the pack, dB, how much of the synthesis stays under it, speed] */
export const SAMPLES = Object.freeze({
  // feet, knees, shoulders
  step: ['step_stone', -1.5, 0, 1],
  'step.stone': ['step_stone', -5, 0, 1],
  'step.metal': ['step_metal', 1.5, 0, 1],
  'step.grate': ['step_metal', -3, 0, 1.12],
  'step.wet': ['step_wet', -2, 0, 1],
  'step.debris': ['step_grit', -8, 0, 1],
  land: ['body_fall', -2.5, 0.3, 1],
  'land.stone': ['body_fall', -3.5, 0.3, 1],
  'land.metal': ['metal_hit', -1.5, 0.3, 0.72],
  'land.grate': ['grate_rattle', 1, 0.3, 0.9],
  'land.wet': ['splash', -4, 0.2, 1],
  'land.debris': ['pebbles', -3, 0.3, 0.92],
  wall: ['body_fall', -1.5, 0.2, 1.15],
  jump: ['cloth', -6, 0.2, 1.1],
  grit: ['pebbles', -22.5, 0, 1.1],
  // the hook and the line
  fire: ['air_gun', -3, 0.3, 1],
  'tether.fire': ['air_gun', -3, 0.3, 0.9],
  'hook.stone': ['pick_stone', 3, 0.25, 1],
  'hook.metal': ['metal_hit', 4.5, 0, 1.2],
  'hook.grate': ['grate_rattle', 3, 0, 1.1],
  'hook.wet': ['pick_stone', 1, 0.3, 0.88],
  'hook.debris': ['pick_stone', 1.5, 0.2, 0.94],
  'hook.ring': ['metal_hit', 3.5, 0.35, 1.35],
  'tether.bite': ['metal_hit', 3.5, 0, 1.3],
  'miss.short': ['chain_small', 1, 0, 1.1],
  'miss.fall': ['chain_small', 5.5, 0, 1],
  'tether.miss': ['chain_small', 3, 0, 1.05],
  'rope.jolt': ['strap', 1.5, 0.35, 0.9],
  'tether.strain': ['strap', 5, 0.2, 0.8],
  'rope.snap': ['whip', -4.5, 0.2, 1],
  'rope.cut': ['whip', -4, 0, 1.15],
  'tether.snap': ['whip', 0.5, 0.2, 0.85],
  'tether.cut': ['whip', 2, 0, 1.1],
  'tether.ratchet': ['ratchet', 2.5, 0, 1],
  'tether.slam': ['metal_slam', -2, 0.3, 1],
  catch: ['strap', 0.5, 0.3, 1.1],
  'launcher.dry': ['gun_click', -7.5, 0, 1],
  'tether.refuse': ['gun_click', -1.5, 0, 0.9],
  holster: ['cloth', -8, 0.3, 1],
  // hands
  'hold.chain': ['chain_small', 3.5, 0, 1.15],
  'hold.metal': ['box', 1, 0.2, 1.3],
  'hold.wet': ['squish', -8, 0.2, 1.2],
  'hold.sinew': ['squish', -6.5, 0, 0.8],
  'climb.mantle': ['cloth', -7.5, 0.2, 0.92],
  // the bag
  'prop.case': ['box', 2.5, 0, 1],
  'prop.bandage': ['tape', -7, 0, 1],
  'prop.syringe': ['plastic_drop', 2, 0, 1],
  'prop.cell': ['battery', 5, 0, 1],
  'pickup.kit': ['box', 3, 0.3, 1.1],
  'pickup.bandage': ['cloth', 2.5, 0.3, 1.1],
  'pickup.adrenaline': ['pills', 3.5, 0.3, 1],
  'pickup.cell': ['battery', 5.5, 0.3, 1],
  'bag.done.kit': ['clip', 5, 0.4, 1],
  'bag.done.bandage': ['tape', 1.5, 0.4, 1.1],
  'bag.done.adrenaline': ['inject', -4.5, 0.3, 1],
  // the lantern
  'lantern.flutter': ['flame', -8, 0.2, 1],
  'lantern.chain': ['chain_small', -5, 0, 1.25],
  lamp: ['flame', 0, 0.35, 1.1],
  // the body hurt
  'hurt.blunt': ['punch', -2.5, 0.3, 0.9],
  'hurt.cut': ['slice', -4.5, 0.2, 1],
  hurt: ['punch', -1, 0.3, 1],
  // the shaft
  drip: ['drip', 7.5, 0, 1],
  iron: ['metal_creak', -12, 0, 0.85],
  creak: ['metal_creak', -5, 0.2, 0.8],
  chain: ['chain_small', -21, 0, 0.85],
  crumble: ['rock_fall', -0.5, 0.3, 1],
  break: ['rock_fall', -2, 0.2, 1.1],
  debris: ['pebbles', -13.5, 0, 0.9],
  ratchet: ['ratchet', 8, 0, 0.9],
  bell: ['bell_big', 1.5, 0.3, 1.1],
  'seal.land': ['metal_slam', -1.5, 0.3, 0.9],
  gate: ['stone_drag', 0.5, 0.5, 0.85],
  // Chapter II
  c2Creak: ['metal_creak', -6, 0, 1],
  c2Crash: ['metal_crash', -2.5, 0.3, 0.9],
  c2Knock: ['knock', 0.5, 0.2, 0.9],
  c2Grind: ['stone_drag', -6.5, 0.4, 0.8],
  c2Shutter: ['metal_slam', 0, 0.3, 0.85],
  c2Gong: ['gong', -1.5, 0.3, 1],
  hookClick: ['clip', -3.5, 0, 0.85],
  uWhip: ['whip', 3, 0.3, 0.8],
  // the knocker, the grenade, the revolver
  'knocker.throw': ['whoosh', -9, 0.2, 1],
  'knocker.wind': ['clock_wind', -7, 0, 1],
  'knocker.knock': ['knock', 1, 0.3, 1],
  'knocker.clink': ['box', 0.5, 0, 1.2],
  'grenade.throw': ['whoosh', -2, 0, 0.95],
  'grenade.bounce': ['box', 6, 0, 1.25],
  'grenade.blast': ['explosion', 0.5, 0.3, 1],
  'revolver.shot': ['revolver', -4, 0.2, 1],
  'revolver.dry': ['gun_click', -3, 0, 1],
  'weapon.hit': ['squish', -1.5, 0.2, 0.9],
  'skitter.squish': ['squash', 7, 0, 0.95],
  roachSquish: ['squash', 5, 0, 1.15],
  // things that lie about
  'loose.wood': ['knock', 3.5, 0.3, 0.8],
  'loose.iron': ['box', 2, 0.2, 0.85],
  'loose.stone': ['pick_stone', 3, 0.3, 0.75],
  'loose.throw': ['whoosh', -1.5, 0.2, 0.9],
  // it
  'mason.crack': ['bone_crack', 4.5, 0, 0.85],
  'mason.rattle': ['bone_crack', -5.5, 0.4, 0.75],
  'mason.lock': ['bone_crack', 1, 0.3, 0.7],
  'mason.strike': ['whoosh_big', -5, 0.3, 0.9],
  'mason.dash': ['whoosh_big', -5, 0.35, 1.05],
  'mason.leap': ['whoosh_big', -2.5, 0.35, 0.85],
  'mason.hit': ['punch', -0.5, 0.4, 0.75],
  'mason.land': ['body_fall', -1.5, 0.4, 0.7],
  'ooze.drip': ['drip', 4.5, 0.2, 0.75],
  'ooze.you': ['splat', 4, 0, 1.1],
  // the end
  dthud: ['body_fall', 0, 0.3, 0.75],
  dgasp: ['gasp', -10.5, 0, 1],
  dsigh: ['sigh', -5.5, 0, 0.95],
  dbreath: ['monster_breath', -5, 0.3, 0.85],
  dbite: ['bite', -2, 0.3, 0.8],
  dchew: ['chew', -5, 0, 0.8],
  dswallow: ['gulp', -0.5, 0, 0.75],
  dsplat: ['splat', -3, 0, 0.9],
});

/** Never twice quite the same: the take steps on with every play, the speed walks through these. */
const RATES = Object.freeze([1, 0.965, 1.03, 0.985, 1.045, 0.95, 1.015]);

/** The header and the byte ranges of the clips. Throws when it is not a pack. */
export function readPack(buf) {
  const v = new DataView(buf);
  if (buf.byteLength < 12 || v.getUint32(0, false) !== 0x4c534658) throw new Error('not a sound pack');
  const n = v.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
  return { slots: head.slots, base: 8 + n };
}

export class SamplePack {
  /** @param {object} mgr the AudioManager3D */
  constructor(mgr) {
    this.m = mgr;
    this.state = ''; // '' | 'loading' | 'ready' | 'failed' | 'off'
    this.buffers = Object.create(null); // slot -> AudioBuffer[]
    this.n = 0;
    this.played = 0;
    this.seconds = 0;
    try {
      if (typeof location !== 'undefined' && /[?&]sfx=synth\b/.test(location.search || '')) this.state = 'off';
    } catch {
      // no address: on
    }
  }

  /** Fetches the pack and decodes it take by take (never two at once: the game is running). */
  load() {
    if (this.state || typeof fetch !== 'function' || !this.m.ctx) return null;
    this.state = 'loading';
    return (async () => {
      try {
        const r = await fetch(URL_);
        if (!r.ok) throw new Error(String(r.status));
        await this.open(await r.arrayBuffer());
      } catch {
        this.state = Object.keys(this.buffers).length ? 'ready' : 'failed'; // the synthesis goes on
      }
    })();
  }

  async open(buf) {
    const p = readPack(buf);
    for (const slot of Object.keys(p.slots)) {
      const list = [];
      for (const [at, len] of p.slots[slot]) {
        const b = await this.m.ctx.decodeAudioData(buf.slice(p.base + at, p.base + at + len));
        list.push(b);
        this.seconds += b.duration;
      }
      this.buffers[slot] = list;
    }
    this.state = 'ready';
  }

  /** From _begin, with the voice built: puts the recording on it. The synthesis that follows is written into v.out as ever. */
  take(name, v) {
    const s = SAMPLES[name];
    const list = s && this.buffers[s[0]];
    if (!list || !list.length) return false;
    const ctx = this.m.ctx;
    const k = this.n++;
    const b = list[k % list.length];
    const rate = s[3] * RATES[k % RATES.length];
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = Math.pow(10, s[1] / 20);
    src.connect(g);
    g.connect(v.main);
    const under = ctx.createGain();
    under.gain.value = s[2];
    if (s[2] > 0) under.connect(v.main); // (0: led nowhere, and what leads nowhere is not computed)
    v.nodes.push(src, g, under);
    v.out = under;
    v.sample = src;
    v.sampleS = b.duration / rate;
    this.played++;
    return true;
  }

  /** From _commit: the voice knows by now when it sounds (v.at: a far one comes late). */
  start(v) {
    const at = v.at > v.t0 ? v.at : v.t0;
    v.end = Math.max(v.end, at + v.sampleS + 0.05);
    v.sample.start(at);
    v.sources.push(v.sample);
    v.sample = null;
  }
}
