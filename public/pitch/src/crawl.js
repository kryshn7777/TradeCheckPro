/**
 * PITCH - crawl.js: how the Mason sounds when it moves. Twelve claws on stone, the body it drags behind, and a dry rattle when it stops to listen
 * (assets/sfx/crawl_*.ogg, made by tools/pitch/crawl.py). They follow the creature itself: where its nearest legs are, how fast it goes, whether rock is between you.
 * It is heard long before it is seen, and it goes silent when it stands still. That is the worse part.
 */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const LOOPS = { slow: 'crawl_slow', fast: 'crawl_fast', body: 'crawl_body' };

/** what a speed (m/s) sounds like: how much of each loop, and how quickly it runs */
export function gait(v) {
  const on = clamp((v - 0.12) / 0.5);
  const run = clamp((v - 1.9) / 2.2);
  return { slow: on * (1 - run) * 0.9, fast: run, body: on * (0.55 + 0.45 * clamp(v / 6)), rate: { slow: clamp(0.78 + v * 0.16, 0.78, 1.25), fast: clamp(0.72 + v * 0.055, 0.8, 1.3), body: clamp(0.7 + v * 0.06, 0.7, 1.15) } };
}

export class Crawl {
  constructor(sound, base = 'assets/sfx/') {
    this.sound = sound;
    this.base = base;
    this.wait = 6;
    this.cut = 20000;
    this.at = { claws: [0, 0, 0], tail: [0, 0, 0] };
  }

  async load() {
    const { ctx, buf } = this.sound;
    const get = async (f) => ctx.decodeAudioData(await (await fetch(`${this.base}${f}.ogg`)).arrayBuffer());
    const [slow, fast, body, ...throat] = await Promise.all([...Object.values(LOOPS), 'crawl_throat0', 'crawl_throat1', 'crawl_throat2', 'crawl_throat3'].map(get));
    buf.mason_throat = throat;
    const place = () => {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 20000;
      f.Q.value = 0.3;
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.refDistance = 4.5;
      p.rolloffFactor = 1.1;
      const wet = ctx.createGain();
      wet.gain.value = 0;
      f.connect(p).connect(this.sound.out);
      f.connect(wet).connect(this.sound.wetIn);
      return { f, p, wet };
    };
    this.claws = place();
    this.tail = place();
    this.loop = {};
    for (const [k, b] of Object.entries({ slow, fast, body })) {
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.loop = true;
      const g = ctx.createGain();
      g.gain.value = 0;
      s.connect(g).connect((k === 'body' ? this.tail : this.claws).f);
      s.start(0, Math.random() * b.duration);
      this.loop[k] = { s, g };
    }
  }

  /** m: the Mason (x, y, z, speed, body.spine, distance), here: it is about (hunting, or passing by) */
  update(dt, m, here) {
    const S = this.sound;
    if (!S.ctx || !S.lp) return;
    if (!this.started) {
      this.started = true;
      this.load().catch((e) => console.warn('[pitch] the crawl', e));
    }
    if (!this.loop) return;
    const t = S.ctx.currentTime;
    const sp = m.body?.spine;
    // the legs you hear are the ones nearest to you; what drags is the far half of it
    let best = Infinity;
    const A = this.at;
    if (sp) {
      const n = sp.length / 3;
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(sp[i * 3] - S.lp[0], sp[i * 3 + 1] - S.lp[1], sp[i * 3 + 2] - S.lp[2]);
        if (d < best) (best = d), (A.claws = [sp[i * 3], sp[i * 3 + 1], sp[i * 3 + 2]]);
      }
      const j = Math.floor(n * 0.62) * 3;
      A.tail = [sp[j], sp[j + 1], sp[j + 2]];
    } else (A.claws = A.tail = [m.x, m.y, m.z]), (best = Math.hypot(m.x - S.lp[0], m.y - S.lp[1], m.z - S.lp[2]));
    const on = here && best < 60;
    const v = Number.isFinite(m.speed) ? m.speed : 0;
    const G = gait(on ? v : 0);
    for (const k in this.loop) {
      const { s, g } = this.loop[k];
      // (it starts like something that has made up its mind, and stops at once)
      g.gain.setTargetAtTime(G[k] * 1.7, t, G[k] > (this.was?.[k] || 0) ? 0.09 : 0.045);
      s.playbackRate.setTargetAtTime(G.rate[k], t, 0.15);
    }
    this.was = G;
    if (!on) return;
    this.look = (this.look || 0) - dt;
    if (this.look <= 0) {
      this.look = 0.16;
      this.behind = best > 1.5 && S.cave.blocked(...S.lp, ...A.claws);
    }
    const cut = Math.min(this.behind ? 1150 : 20000, 20000 * Math.exp(-best / 38));
    for (const [n, p] of [[this.claws, A.claws], [this.tail, A.tail]]) {
      n.f.frequency.setTargetAtTime(cut, t, 0.12);
      n.wet.gain.setTargetAtTime((4.5 / (4.5 + Math.max(0, best - 4.5) * 0.5)) * Math.min(1.1, 0.35 + best * 0.03), t, 0.1);
      if (n.p.positionX) (n.p.positionX.setTargetAtTime(p[0], t, 0.03), n.p.positionY.setTargetAtTime(p[1], t, 0.03), n.p.positionZ.setTargetAtTime(p[2], t, 0.03));
      else n.p.setPosition(...p);
    }
    // what it does with its throat when it is close and does not know where you are
    this.wait -= dt * (v < 1 ? 1.6 : 1);
    if (this.wait <= 0) {
      this.wait = 7 + Math.random() * 10;
      if (best < 30) S.play('mason_throat', { at: m, gain: -1, rate: 0.86 + Math.random() * 0.18, ref: 4, wet: 1.3 });
    }
  }
}
