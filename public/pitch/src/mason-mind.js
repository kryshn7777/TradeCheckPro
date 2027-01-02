/**
 * PITCH - mason-mind.js: what the Mason knows. It goes its ways along the rock and minds nobody. It is blind in the dark and does not miss a light:
 *
 *   on its way    it comes out of the dark, passes you and goes back into the dark. With your torch off it does not notice you, however near it is.
 *                 If you stand in its way it stops in front of you, breathes, and finds another way round
 *   it turns      your torch is on and it is near: it stops, its head comes round to you, joint by joint. Put the light out now and it goes on
 *   it hunts      as in The Lantern (mason-sim.js), as long as there is light
 *   it searches   the light is out: it runs to where it last saw it, looks about, hears you if you run, and then goes on its way
 *   a flare       is a light as well, and a brighter one
 *   your warmth   is kept in by the suit (suit.js). When that is out, it feels you as if you were a light, and from further away; when it only runs low, it turns its head and wonders
 */
import { CaveMason, HABITS } from './mason-sim.js';

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export const MIND = {
  near: 15, // m: so near it notices a torch
  beam: 25, // m: ... and so near one that shines into its face
  warm: 32, // m: ... and a body without a suit
  behind: 0.6, // ... of that, when it has already gone past
  sure: 0.3, // s it has to see it
  first: 2.7, // s the head takes to come round, the first time (you have to learn what to do)
  turn: 1.35, // s ... and every other time
  lost: 0.25, // s without light until it does not know any more where you are
  late: 0.4, // s before it strikes: then it is too late for that
  hidden: 7, // s behind a rock, with the light on
  look: 3.1, // s it searches
  hears: 9, // m: so near it hears you run while it searches
  loud: 3.9, // m/s: that is running
  stop: 3.1, // m: it does not walk into you
  way: 4.6, // m/s on its way
};

/** where it lives, and how long it stays away in between (s). 0: it only comes when main.js sends it */
const PLACES = {
  pitch: { mode: 'stalk', lethal: true, speedMul: 0.8, spawnOffsetY: 34, every: 0 },
  glow: { mode: 'stalk', lethal: true, speedMul: 0.8, spawnOffsetY: 34, every: 0 },
  crawl: { ...HABITS.crawl, every: 13 },
  crystal: { ...HABITS.crystal, every: 11 },
  throat: { ...HABITS.throat, every: 7 },
  sump: { ...HABITS.sump, every: 10 },
};

export class Mason extends CaveMason {
  constructor(cave, nav, diff, bus, options = {}) {
    super(cave, nav, diff, bus, { ...options, habits: PLACES });
    // it never sees a body, only light; and a chase it has lost it may take up again at once
    this.sense.tune = { ...this.sense.tune, sightRange: 34, bodyRange: 0, notice: 0.25, memory: 2, firstHold: 0, cooldown: 0.4, leashFar: 70, leashLost: 70 };
    this.met = 0; // how often its head has turned
    this.glare = 1; // how bright your light is
    this.beam = false; // it shines into its face (mason-fear.js knows)
    this.light = null; // is there light where you are? (null: as setSight says)
    this.heat = 0; // how much of your warmth gets out of the suit (suit.js)
    this.wary = 0; // 0..1: how much it has noticed, for the mark on your screen: half: it stops and turns; all: it has you
  }

  get habit() {
    return PLACES[this.cave.rooms[this.sectionIndex]?.id];
  }

  /** it is on its way and knows nothing of you */
  get calm() {
    return !!this.parade && !this.mark && ['pass', 'seek', 'sniff'].includes(this.parade.then);
  }

  /** it will mind a light in its face: it does not play with you then, it comes (mason-fear.js) */
  get keen() {
    return !!this.mark || (this.calm && !!this.habit && this.distance < MIND.beam);
  }

  /** near you, whatever it is doing */
  get about() {
    return this.inPlay || !!this.parade;
  }

  /** the old game puts it on your track as soon as you come into its part of the cave. Here it is somewhere else, and comes by */
  _enterPlay(player) {
    this._forget();
    this.inPlay = this.lethal = false;
    this.attack.phase = null;
    this.listening = this.creeping = false;
    this.rest = 4 + 4 * this._rand();
    this._setState('DORMANT');
    if (player) this._placeFar(player);
    this._writeBodyFlags();
  }

  _forget() {
    this.parade = this.sighting = this.mark = this.gaze = this.was = this._seek = null;
    this.blind = this.sure = this.risk = 0;
  }

  bit() {
    this.caughtPlayer = false;
    this.leave(this.mode === 'frenzy' ? 9 : 15);
  }

  onRespawn(player) {
    this._forget();
    super.onRespawn(player);
  }

  // ---- what it sees

  /** nothing but a little warmth: it wonders, it does not come */
  get faint() {
    return !(this.light ?? this.sense.lit) && this.heat > 0.04 && this.heat < 0.5;
  }

  /** your light, your warmth, from where it is */
  _sees(player) {
    const far = this._far(player);
    const d = Math.hypot(player.x - this.x, player.y - this.y, player.z - this.z);
    const on = far > 0 && d < far * 1.5 && !this._losBlocked(player);
    this.risk = on ? clamp(1 - (d - far) / (0.5 * far)) : 0; // (on the brink of it)
    return on && d < far;
  }

  /** from how far away it would notice you now (m) */
  _far(player) {
    const light = this.light ?? this.sense.lit;
    if (player.alive === false || !this.habit || (this.faint && this._t < (this.dull || 0))) return 0;
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const dz = player.z - this.z;
    const d = Math.hypot(dx, dy, dz);
    const past = (dx * this.hx + dy * this.hy + dz * this.hz) / (d || 1) < -0.35;
    const lamp = light ? (this.beam ? MIND.beam : MIND.near * (past ? MIND.behind : 1)) * (0.55 + 0.45 * clamp(this.glare)) : 0;
    const warm = this.heat > 0.04 ? MIND.warm * (0.3 + 0.7 * clamp(this.heat)) : 0;
    return Math.max(lamp, warm);
  }

  _mark(player, long) {
    const d = Math.hypot(player.x - this.x, player.y - this.y, player.z - this.z) || 1;
    this.mark = { t: 0, long, out: 0, from: [this.hx, this.hy, this.hz], n: 0 };
    this.met++;
    this.parade.halt = true;
    this.sense.flare = 1;
    this._setState('OBSERVING');
    this._emit('creature:turn', { x: this.x, y: this.y, z: this.z, distance: d, long });
  }

  /** the head comes round: three jerks, a joint cracks in each */
  _turn(dt, player) {
    const M = this.mark;
    M.t += dt;
    if (this.faint && M.t > M.long * 0.6) {
      // (there was something warm. It looks at you, and cannot be sure)
      M.t -= dt;
      if ((M.odd = (M.odd || 0) + dt) > 1.8) {
        this.dull = this._t + 9;
        M.out = 1;
      }
    }
    const J = 3;
    const u = clamp(M.t / (M.long * 0.72)) * J;
    const n = Math.min(J, Math.floor(u));
    const k = (n + smooth(0.45, 0.85, u - n)) / J;
    if (n < J && u - n > 0.45 && M.n === n) {
      M.n = n + 1;
      this._emit('creature:joint', { x: this.x, y: this.y, z: this.z, k: M.n / J });
    }
    const d = Math.hypot(player.x - this.x, player.y - this.y, player.z - this.z) || 1;
    const to = [(player.x - this.x) / d, (player.y - this.y) / d, (player.z - this.z) / d];
    let v = M.from.map((a, i) => a + (to[i] - a) * k);
    if (Math.hypot(...v) < 0.3) v = v.map((a, i) => a + [this.nx, this.ny, this.nz][i] * 0.5); // (not through its own neck)
    const l = Math.hypot(...v) || 1;
    this.gaze = { x: this.x + (v[0] / l) * d, y: this.y + (v[1] / l) * d, z: this.z + (v[2] / l) * d };
    M.out = this._sees(player) && !(M.out >= 1) ? 0 : M.out + dt;
    if (M.out > 0.3) {
      // the light is gone. It looks at where it was for a moment
      this.mark = null;
      this.sure = 0;
      M.out = 0;
      this.parade.pause = { t: 1.3, at: this.gaze, mark: M };
      this._emit('creature:lose', { x: this.x, y: this.y, z: this.z, distance: d });
    } else if (M.t >= M.long) this._hunt(d);
  }

  /** it comes */
  _hunt(d) {
    this._forget();
    this.inPlay = true;
    this.lethal = true;
    this.distance = d;
    this.grace = 0;
    this.stamina = 1;
    this.attack.phase = null;
    this.creeping = this.listening = this.burstCommit = false;
    this._withdraw = false;
    this._stuck = this._wdT = this._navLen = this._hugT = 0;
    this._wdD = d;
    this._scheduleBurst();
    this._setState('PURSUING');
    this.sense.spring(d);
    this._writeBodyFlags();
    this._emit('creature:hunt', { x: this.x, y: this.y, z: this.z, distance: d });
  }

  // ---- where it goes

  /** to the place where it last saw a light */
  _search(player, at, speed = 7.5) {
    const nav = this._nav;
    const way = this._ways(player, 60, (j, d) => Math.hypot(nav.px[j] - at.x, nav.py[j] - at.y, nav.pz[j] - at.z) + 0.15 * d);
    this._run(way ? this._line(way, true) : [[this.x, this.y, this.z]], speed, 'seek');
    this.parade.at = { x: at.x, y: at.y, z: at.z };
    this.parade.after = true; // (it is after something)
  }

  /** the light is out, or you are behind a rock: what it was after is not there any more */
  _lose(player) {
    const at = this.was || { x: player.x, y: player.y, z: player.z };
    this._forget();
    this.inPlay = this.lethal = false;
    this.attack.phase = null;
    this.creeping = this.listening = this.burstCommit = false;
    if (this.sense.sight.chasing) this.sense._drop(false, false);
    this._search(player, at);
    this._emit('creature:lose', { x: this.x, y: this.y, z: this.z, distance: this.distance });
  }

  /** on, out of your sight, in no hurry */
  _goOn(player) {
    const nav = this._nav;
    const ahead = (j) => (nav.px[j] - this.x) * this.hx + (nav.py[j] - this.y) * this.hy + (nav.pz[j] - this.z) * this.hz;
    const way =
      this._ways(player, 95, (j, d, dark, l) => (dark < this.berth || l < 10 ? Infinity : d - 0.5 * clamp(ahead(j), -12, 12) + this._rand() * 4)) ||
      this._ways(player, 95, (j, d, dark, l) => (l < 14 ? Infinity : -l - dark));
    if (!way) return false;
    this._run(this._line(way, true), MIND.way, 'pass');
    return true;
  }

  _arrived(dt, player) {
    const Q = this.parade;
    if (Q.then === 'seek' || Q.then === 'sniff') {
      // it is there. It turns its head this way and that
      if (Q.then === 'seek') {
        Q.then = 'sniff';
        Q.left = Q.long = MIND.look * (0.85 + 0.3 * this._rand());
        Q.side = this._rand() < 0.5 ? -1 : 1;
        this._setState('OBSERVING');
        this._emit('creature:sniff', { x: this.x, y: this.y, z: this.z, distance: this.distance });
      }
      Q.left -= dt;
      const a = Q.at || { x: this.x + this.hx * 4, y: this.y + this.hy * 4, z: this.z + this.hz * 4 };
      const dx = a.x - this.x;
      const dz = a.z - this.z;
      const w = Q.side * 1.15 * Math.sin((1 - Q.left / Q.long) * Math.PI * 2);
      this.gaze = { x: this.x + dx * Math.cos(w) - dz * Math.sin(w), y: a.y + 0.4 * Math.sin(w * 2), z: this.z + dx * Math.sin(w) + dz * Math.cos(w) };
      if (Q.left <= 0) {
        this.gaze = null;
        if (!this._goOn(player)) this._runOff(player);
      }
      return;
    }
    // (at the end of its way, and you still see it: it goes on a little further, not any faster)
    const on = Q.on || 0;
    if (Q.then === 'pass' && on < 3 && this.seenBy(player) && this._goOn(player)) return void (this.parade.on = on + 1);
    super._arrived(dt, player);
    if (!this.parade) this.rest = (this.habit?.every || 12) * (0.7 + 0.7 * this._rand());
  }

  /** a light that burns somewhere else */
  distract(x, y, z, opts) {
    if (this.inPlay) return super.distract(x, y, z, opts);
    if (!this.parade || this.parade.then === 'off' || Math.hypot(x - this.x, y - this.y, z - this.z) > 34) return false;
    const p = { x: this._px, y: this._py, z: this._pz };
    if (this.gaze) this.gaze = this.mark = null;
    this._search(p, { x, y, z }, 7);
    return true;
  }

  _emit(type, o) {
    // (it strikes at where it last saw you. If you are not there any more, it strikes at nothing)
    if (type === 'creature:strike' && o.hit && this.real && this.was && Math.hypot(this.real.x - this.was.x, this.real.y - this.was.y, this.real.z - this.was.z) > 1.9) o.hit = false;
    super._emit(type, o);
  }

  // ----

  update(dt, player, time) {
    if (!(dt > 0)) return super.update(dt, player, time);
    const h = Math.min(dt, 0.1);
    this.real = player;
    this._weigh(h);
    const Q = this.parade;
    if (Q?.then === 'act') this.gaze = null;
    else if (Q && Q.then !== 'off' && Q.then !== 'hunt') this._walk(h, player, Q);
    else if (this.inPlay && !Q) {
      const lit = this.sense.lit && player.alive !== false;
      if (lit || !this.was) this.was = { x: player.x, y: player.y, z: player.z, vx: 0, vy: 0, vz: 0, alive: player.alive };
      this.was.alive = player.alive;
      // (once it has drawn back to strike it strikes, light or not)
      const a = this.attack;
      const busy = (a.phase && !(a.phase === 'windup' && a.windup - a.t > MIND.late)) || this._withdraw || this.decoy.live;
      if (busy) this.blind = 0;
      else if (!lit) this.blind += h * (MIND.hidden / MIND.lost);
      else if (this.sense.sight.sees) this.blind = 0;
      else if (this.state !== 'RECOVERING') this.blind += h;
      if (this.blind > MIND.hidden && player.alive !== false) this._lose(player);
      else if (!lit) player = this.was;
    } else if (!Q && !this.inPlay) this._wait(h, player);
    super.update(dt, player, time);
  }

  /** how much it has noticed of you: it grows at once, and it takes a while to forget */
  _weigh(dt) {
    const Q = this.parade;
    let to = 0;
    if (Q ? Q.then === 'hunt' : this.inPlay) to = 1 - 0.35 * clamp(this.blind / MIND.hidden);
    else if (this.mark) to = 0.5 + 0.5 * clamp(this.mark.t / this.mark.long);
    else if (Q?.pause) to = 0.5;
    else if (Q && Q.after && (Q.then === 'seek' || Q.then === 'sniff')) to = Q.then === 'seek' ? 0.6 : 0.45 * clamp(0.3 + Q.left / Q.long);
    else if (Q && this.about) to = Math.max(0.32 * (this.risk || 0), 0.5 * clamp(this.sure / MIND.sure));
    this.wary += clamp(to - this.wary, -dt * 0.45, dt * (to === 1 ? 6 : 2.4));
  }

  /** on its way */
  _walk(dt, player, Q) {
    if (this.mark) return this._turn(dt, player);
    // does it see a light?
    this.asks = (this.asks || 0) - dt;
    if (this.asks <= 0) {
      this.asks = 0.1;
      this.seesLight = this._sees(player);
    }
    this.sure = this.seesLight ? this.sure + dt : 0;
    if (this.sure > MIND.sure && Q.pause) {
      // (on and off and on again: it goes on where it was)
      this.mark = Q.pause.mark;
      Q.pause = null;
      return;
    }
    if (this.sure > MIND.sure) return this._mark(player, this.met ? MIND.turn * (Q.then === 'pass' ? 1 : 0.5) : MIND.first);
    if (Q.pause) {
      Q.halt = true;
      this.gaze = Q.pause.at;
      if ((Q.pause.t -= dt) <= 0) {
        Q.pause = null;
        Q.halt = false;
        this.gaze = null;
        this._setState('DISTANT');
      }
      return;
    }
    const d = this.distance;
    const v = Math.hypot(player.vx || 0, player.vy || 0, player.vz || 0);
    if (Q.then !== 'pass' && d < MIND.hears && v > MIND.loud && !(Q.deaf > this._t)) {
      // you run, and it was listening
      this.gaze = null;
      this._search(player, player);
      this.parade.deaf = this._t + 1.2;
      return;
    }
    // you are in its way
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const dz = player.z - this.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    const into = l < MIND.stop && dx * this.vx + dy * this.vy + dz * this.vz > 0.25 * l * (this.speed || 1);
    if (Q.then === 'sniff') return;
    if (into && !Q.stood) {
      Q.stood = 1e-3;
      Q.halt = true;
      this._emit('creature:sniff', { x: this.x, y: this.y, z: this.z, distance: l });
    }
    if (Q.stood) {
      Q.stood += dt;
      if (Q.stood > 2.2) {
        Q.stood = 1e-3;
        if (!this._goOn(player)) this._runOff(player);
      } else if (l > MIND.stop + 1.6) {
        Q.stood = 0;
        Q.halt = false;
      }
    }
  }

  /** somewhere else. After a while it comes by */
  _wait(dt, player) {
    const H = this.habit;
    if (!H?.every || this._frightT > 0 || player.alive === false || !this.active || this.victory) return;
    this.rest = (this.rest ?? 6) - dt * (this.heat > 0.5 ? 4 : 1); // (it feels you through the dark, and comes)
    if (this.rest > 0) return;
    const g = this.pattern.gaze;
    const went = this.passSoon(player, g.on ? g : { x: 1, y: 0, z: 0 }, MIND.way);
    if (went === null) return;
    this.missed = went ? 0 : (this.missed || 0) + 1;
    if (!went) this.rest = this.missed > 2 && this._visit(player) ? 0 : 1.2;
  }

  /** where there is no way past you: it comes out of its hole, looks about, and goes back */
  _visit(player) {
    const { x, y, z } = this;
    if (!this._placeOn(player, 26) || this._tail < 0) return void ([this.x, this.y, this.z] = [x, y, z]);
    const nav = this._nav;
    const way = this._ways(player, 60, (j, d, dark, l) => (dark > 0 || l < 4.5 || l > 24 ? Infinity : l + 0.3 * d + 8 * this._rand()));
    if (!way) return void ([this.x, this.y, this.z] = [x, y, z]);
    const P = this._line(way);
    const q = P[Math.min(2, P.length - 1)];
    const l = Math.hypot(q[0] - this.x, q[1] - this.y, q[2] - this.z) || 1;
    [this.hx, this.hy, this.hz] = [(q[0] - this.x) / l, (q[1] - this.y) / l, (q[2] - this.z) / l];
    this.vx = this.vy = this.vz = 0;
    this._layBody(this.hx, this.hy, this.hz, this._tail);
    const j = way.at(-1);
    this._run(P, MIND.way, 'seek');
    this.parade.at = { x: nav.px[j] + this.hx * 4, y: nav.py[j], z: nav.pz[j] + this.hz * 4 };
    this.missed = 0;
    return true;
  }
}
