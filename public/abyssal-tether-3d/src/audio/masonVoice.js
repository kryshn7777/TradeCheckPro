/* THE LANTERN — audio/masonVoice.js
 * The Mason's voice: recordings, not oscillators (owner: "the current one sounds machine, I need something like the Sealed Vessel's roar").
 * assets/audio/sfx/mason_*.mp3 are built by tools/abyssal-tether-3d/sfx/build_mason_voice.py out of CC0 recordings of people screaming and
 * animals growling: a held, hoarse scream far too low for a throat, torn by a growl, hollow, drawn in before it comes out.
 *
 *   roar0..2   it lets you know it is there: near the top, in the middle, far down (Creature3D.deep): lower, longer, louder, more than one voice
 *   scream0..2 it is on you, or it has torn loose
 *   wail0      tied near the top: it does not know what a rope is
 *   breath     tied far down: one long breath in, and then nothing
 *
 * The files come in the background once sound is allowed; until one is there roar() and the rest return false and the caller makes the old sound.
 */
const BASE = (() => {
  try {
    return new URL('../../assets/audio/sfx/', import.meta.url).href;
  } catch {
    return 'assets/audio/sfx/';
  }
})();

export const MASON_CLIPS = Object.freeze({
  roar0: Object.freeze(['mason_roar0_0', 'mason_roar0_1']),
  roar1: Object.freeze(['mason_roar1_0', 'mason_roar1_1']),
  roar2: Object.freeze(['mason_roar2_0', 'mason_roar2_1']),
  scream0: Object.freeze(['mason_scream0_0']),
  scream1: Object.freeze(['mason_scream1_0']),
  scream2: Object.freeze(['mason_scream2_0']),
  wail0: Object.freeze(['mason_wail0_0', 'mason_wail0_1']),
  breath: Object.freeze(['mason_breath']),
});

const RATES = Object.freeze([1, 0.955, 1.035, 0.98, 1.015]); // never twice quite the same
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d) => (typeof v === 'number' && v === v ? v : d);

/** Which of the three voices it has at this depth. */
export function voiceStep(deep) {
  return deep < 0.3 ? 0 : deep < 0.62 ? 1 : 2;
}
/** How loud it is at this depth: about +7 dB from the top to the bottom. */
export function voiceLevel(deep) {
  return 0.55 + 0.7 * clamp(deep, 0, 1);
}

export class MasonVoice {
  /** @param {object} mgr the AudioManager3D */
  constructor(mgr) {
    this.m = mgr;
    this.buffers = new Map();
    this.state = ''; // '' | 'loading' | 'ready' | 'failed'
    this.deep = 0;
    this.n = 0; // calls so far (which take, which rate)
    this.last = '';
    this.heaves = 0;
  }

  /** Fetches and decodes, one after another, the ones this depth needs first. */
  load() {
    if (this.state || typeof fetch !== 'function' || !this.m.ctx) return null;
    this.state = 'loading';
    const all = [];
    const s = voiceStep(this.deep);
    for (const k of Object.keys(MASON_CLIPS).sort((a, b) => (b.endsWith(s) ? 1 : 0) - (a.endsWith(s) ? 1 : 0))) all.push(...MASON_CLIPS[k]);
    return (async () => {
      let bad = 0;
      for (const id of all) {
        try {
          const r = await fetch(BASE + id + '.mp3');
          if (!r.ok) throw new Error(String(r.status));
          this.buffers.set(id, await this.m.ctx.decodeAudioData(await r.arrayBuffer()));
        } catch {
          bad++;
        }
      }
      this.state = bad === all.length ? 'failed' : 'ready';
    })();
  }

  _pick(kind) {
    const list = MASON_CLIPS[kind];
    if (!list) return null;
    for (let i = 0; i < list.length; i++) {
      const b = this.buffers.get(list[(this.n + i) % list.length]);
      if (b) return b;
    }
    return null;
  }

  has(kind) {
    return !!this._pick(kind);
  }

  /**
   * One clip in the world. level 0..~1.4, prio as AudioManager3D._begin, gap: s between two of `slot`.
   * @returns {boolean} true: it sounds (or it is held back because it has only just sounded): the caller does nothing more
   */
  play(kind, x, y, z, d, level, far, slot, gap) {
    const buf = this._pick(kind);
    if (!buf) return false;
    const m = this.m;
    const sp = m._spatial(x, y, z, d);
    const rate = RATES[this.n % RATES.length];
    // far off it is the shaft you hear, not the throat
    const lvl = level * m._cMul(sp, far ? 0.16 : 0.12);
    const v = m._begin(slot, 3, gap, buf.duration / rate + 0.1 + sp.delay, m.busCreature, lvl, 0, Math.max(sp.send, far ? 0.5 : 0.22), clamp(sp.cutoff + 700, 700, 9000), m._cPos(sp), 'near');
    if (!v) return true;
    this.n++;
    this.last = kind;
    const s = m.ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    s.connect(v.out);
    s.start(v.t0 + sp.delay);
    v.nodes.push(s);
    v.sources.push(s);
    m._commit(v);
    return true;
  }

  roar(x, y, z, inten, far, d) {
    return this.play('roar' + voiceStep(this.deep), x, y, z, d, (0.45 + 0.55 * inten) * voiceLevel(this.deep), far, 'call', 3.2);
  }

  scream(x, y, z, d, k = 1, gap = 2.6) {
    return this.play('scream' + voiceStep(this.deep), x, y, z, d, k * (voiceLevel(this.deep) + 0.12), false, 'mscream', gap);
  }

  /** The bus: what a rope does to it, and its own great blows. */
  on(type, p) {
    const x = num(p.x, NaN);
    const y = num(p.y, NaN);
    const z = num(p.z, NaN);
    const d = num(p.distance, NaN);
    if (typeof p.deep === 'number') this.deep = p.deep;
    if (type === 'creature:rope') {
      this.heaves = 0;
      if (p.beat === 'panic') this.play('wail0', x, y, z, d, 1, false, 'mscream', 1.5);
      else if (p.beat === 'heave') this.scream(x, y, z, d, 0.9, 1.5);
      else if (p.beat === 'still') this.play('breath', x, y, z, d, 1, false, 'mbreath', 2);
      else if (p.beat === 'rage') this.play('roar2', x, y, z, d, voiceLevel(this.deep) + 0.15, false, 'call', 1);
    } else if (type === 'creature:heave') {
      this.heaves++;
      if (p.mood === 0 && this.heaves % 4 === 0) this.play('wail0', x, y, z, d, 0.85, false, 'mscream', 3);
      else if (p.mood === 1 && this.heaves % 3 === 0) this.scream(x, y, z, d, 0.75, 3);
    } else if (type === 'creature:loose') {
      if (p.tore) {
        if (p.mood === 0) this.play('wail0', x, y, z, d, 0.8, false, 'mscream', 1);
        else this.scream(x, y, z, d, 1.1, 1);
      }
    } else if (type === 'creature:slam' || type === 'loose:mason') this.scream(x, y, z, d, 1, 1);
    else if (type === 'mason:lift') this.play('breath', x, y, z, d, 1.1, false, 'mbreath', 2);
    else if (type === 'mason:throw') this.scream(x, y, z, d, 0.85, 1.5);
    else if (type === 'mason:attack') {
      if (p.phase === 'leap' || p.phase === 'ambush') this.scream(x, y, z, d, 1, 2.6);
      else if (p.phase === 'strike') this.scream(x, y, z, d, 0.7 + 0.3 * this.deep, 5);
    }
  }
}

export const MASON_VOICE_EVENTS = Object.freeze(['creature:rope', 'creature:heave', 'creature:loose', 'creature:slam', 'mason:attack', 'mason:lift', 'mason:throw', 'loose:mason']);
