/**
 * PITCH - end.js: how it ends. You see daylight, and your torch dies. Something comes into the light. The ledge breaks; a river takes you; it falls into a hall without an end,
 * and there, in the dark, a pair of eyes opens. Then another.
 * The game asks `holds` (does it lead you now?), `torch` (what the lamp gives), and calls step() once in every picture. What could make somebody sick in a headset (the fall itself,
 * twice) happens behind closed eyes: you hear it. On the river you are led gently, and nothing ever turns your head.
 */
import * as THREE from 'three';
import { STORE } from './store.js';

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, k) => a + (b - a) * k;
/** how close to the light the torch goes out, something comes, and the ledge gives way (m) */
const DIES = 6.4;
const COMES = 4.7;
/** where the river runs, and where it lets you go; the stones you wake up on, and where you look */
export const RUN = [[41.6, -19.6], [44.5, -22.3], [48.6, -26], [53, -30], [58.4, -33], [63.4, -35.4], [67.6, -37.4]];
export const SHORE = [76.6, -300.6, -44.4];
const FACE = [90, -48];
const FLOAT = 0.42; // m: your eyes over the water

/** a torch that is dying: what it gives at a time t, for so many seconds */
const sputter = (t, long) => (t < 0 || t > long ? 0 : Math.max(0, Math.sin(t * 31) + Math.sin(t * 47.3) + 0.7) * 0.32 * (1 - t / long));

export class End {
  constructor(game) {
    this.g = game;
    this.at = null; // null, dying, comes, falls, river, over, hall, black
    this.t = 0;
    this.done = new Set();
    this.torch = 1;
  }

  /** you are led: no steps of your own */
  get holds() {
    return this.at && this.at !== 'dying' && this.at !== 'comes' && this.at !== 'hall';
  }

  /** once in every stretch of it */
  once(k, when, f) {
    if (this.t < when || this.done.has(k)) return;
    this.done.add(k);
    f();
  }

  go(at) {
    this.at = at;
    this.t = 0;
    this.done.clear();
  }

  /** the way is at its end when you are near the light, and see it */
  asks(p) {
    if (this.at) return false;
    const g = this.g.cave.goal;
    // (up on the last ledge, not under it: nobody has to climb it without a torch)
    if (p.y < g[1] - 1.5 || Math.hypot(p.x - g[0], p.z - g[2]) > DIES || this.g.cave.blocked(p.x, p.y + 1.5, p.z, g[0], g[1] + 1.4, g[2])) return false;
    this.g.stage.rooms.ahead = null;
    this.go('dying');
    this.g.ending();
    return true;
  }

  off() {
    this.at = null;
    this.torch = 1;
    this.shade(1);
    this.g.crowd?.hide();
  }

  /** how much of the daylight is left */
  shade(k) {
    const d = this.g.day;
    d.m.material.uniforms.uK.value = k;
    d.e.i = 9 * k;
  }

  step(dt, i) {
    this.t += dt;
    const g = this.g;
    const p = g.player;
    const S = g.sound;
    const t = this.t;
    p.health = 100;
    p.hurt = 0;
    this[this.at](dt, p, S, t, i);
  }

  // ---- by the light

  dying(dt, p, S, t) {
    this.torch = t < 1.5 ? sputter(t, 1.5) + 0.5 * (t < 0.12) : 0;
    this.once('click', 0, () => S.play('gun_click', { at: S.by(0.25, -0.35, 0.35), gain: -14, rate: 1.6 }));
    this.once('suit', 0.8, () => S.tone([[620, 0.16], [465, 0.16], [310, 0.4]], 0.07)); // (and the suit with it)
    this.once('last', 1.45, () => S.play('gun_click', { at: S.by(0.25, -0.35, 0.35), gain: -18, rate: 2.2 }));
    const q = this.g.cave.goal;
    if (t > 1.7 && (t > 7 || Math.hypot(p.x - q[0], p.z - q[2]) < COMES)) this.comes_(p, S);
  }

  /** out of the light: its head first, its arms before it on the rock */
  comes_(p, S) {
    this.go('comes');
    const c = this.g.cave.goal;
    this.most = Math.max(5.4, Math.hypot(p.x - c[0], p.z - c[2]));
    const from = [c[0] + 3.3, c[1] + 1.95, c[2] - 1.75];
    const l = Math.hypot(p.x - from[0], p.z - from[2]) || 1;
    const dir = [(p.x - from[0]) / l, 0, (p.z - from[2]) / l];
    const line = [];
    const far = Math.max(1.4, l - 2.9);
    // (the way slopes down from the light: it comes down to where your eyes are)
    for (let k = 0; k <= 1.001; k += 0.06) line.push([from[0] + dir[0] * far * k, mix(from[1] + 0.1, p.eyeY + 0.35, smooth(0.15, 1, k)), from[2] + dir[2] * far * k]);
    this.g.mason.act(line, 1.5, 0.35);
    S.play('mason_throat', { follow: this.g.mason, gain: 3, rate: 0.62, ref: 5, wet: 1.5 });
  }

  comes(dt, p, S, t) {
    const g = this.g;
    const m = g.mason;
    this.torch = 0;
    this.shade(1 - 0.55 * smooth(0.3, 2.2, t));
    // (you can step back. It makes no difference)
    const c = g.cave.goal;
    const d = Math.hypot(p.x - c[0], p.z - c[2]);
    const most = this.most;
    if (d > most) {
      p.x += ((c[0] - p.x) / d) * (d - most);
      p.z += ((c[2] - p.z) / d) * (d - most);
    }
    for (const [k, w] of [['a', 0.5], ['b', 0.95], ['c', 1.3], ['d', 1.6]]) this.once(k, w, () => S.play('bone_crack', { follow: m, gain: -7 + w * 3, rate: 1.1 - 0.2 * w, ref: 4 }));
    this.once('heart', 0.6, () => S.heart(1));
    this.once('heart2', 1.5, () => S.heart(1));
    this.once('scream', 2.5, () => {
      S.play('mason_scream2', { follow: m, gain: 4, rate: 0.95, ref: 9, wet: 1.5 });
      g.blood.spill(1.6);
      g.quake(1, 1.4);
    });
    this.once('leap', 3.22, () => {
      // (it comes for you, and its weight is too much for the ledge)
      const Q = m.parade;
      if (Q) Object.assign(Q, { line: [...Q.line.slice(0, Q.i), [p.x, p.eyeY + 0.1, p.z]], speed: 11, halt: false, pace: 1 });
    });
    this.once('strike', 3.3, () => {
      S.play('bone_crack', { follow: m, gain: 3, rate: 0.6, ref: 5 });
      S.play('whoosh_big', { follow: m, gain: 0, rate: 0.8, ref: 5 });
      g.quake(1, 1.2);
      for (let i = 0; i < 5; i++) {
        const a = i * 1.26;
        const q = [p.x + Math.cos(a) * 0.9, p.y + 0.15, p.z + Math.sin(a) * 0.9];
        g.debris.dust(...g.debris.chips(...q, 12, 0.07, 3.5), 1, 5);
      }
      S.play('box', { at: { x: p.x, y: p.y, z: p.z }, gain: 2, rate: 0.5, ref: 6 });
      S.play('pebbles', { at: S.by(0.6, -1.4, 0.3), gain: 2, rate: 0.7, ref: 5 });
      S.play('pebbles', { at: S.by(-0.7, -1.4, 0.2), gain: 1, rate: 0.6, ref: 5, delay: 0.1 });
      p.vy = 1.2;
    });
    if (t > 3.5) {
      this.go('falls');
      g.dark(true, true);
    }
  }

  // ---- eyes closed, and down

  falls(dt, p, S, t) {
    this.still(p);
    this.torch = 0;
    this.once('air', 0.05, () => {
      S.play('gasp', { gain: -3 });
      S.play('whoosh_big', { gain: -4, rate: 0.55 });
      for (let i = 0; i < 6; i++) S.play(i % 2 ? 'pebbles' : 'pick_stone', { at: S.by(Math.cos(i * 2) * 1.6, 1.5 - i * 0.3, Math.sin(i * 2) * 1.6), gain: -2, rate: 0.6 + 0.1 * i, ref: 4, delay: 0.15 * i });
    });
    this.once('away', 0.4, () => {
      this.g.mason.gone();
      this.shade(1);
      this.put(RUN[0][0], this.water('river'), RUN[0][1], RUN[1]);
    });
    this.once('in', 1.25, () => {
      S.play('splash', { gain: 4, rate: 0.6 });
      S.play('body_fall', { gain: -4, rate: 0.6 });
      S.sink(1);
    });
    if (t > 2.9 && this.g.stage.rooms.has(this.room('river'))) {
      this.go('river');
      this.way = 0;
      this.pace = 1.4;
      S.sink(0);
      S.play('splash', { gain: -2, rate: 0.9 });
      S.play('gasp', { gain: 1 });
      this.g.dark(false);
    }
  }

  /** it takes you along */
  river(dt, p, S, t) {
    this.pace += (4.3 - this.pace) * (1 - Math.exp(-dt * 0.7));
    this.way += this.pace * dt;
    let k = 0;
    let left = this.way;
    let long = Math.hypot(RUN[1][0] - RUN[0][0], RUN[1][1] - RUN[0][1]);
    while (left > long && k < RUN.length - 2) {
      left -= long;
      k++;
      long = Math.hypot(RUN[k + 1][0] - RUN[k][0], RUN[k + 1][1] - RUN[k][1]);
    }
    const f = Math.min(1, left / long);
    const at = (a) => {
      const [p0, p1, p2, p3] = [RUN[Math.max(0, k - 1)], RUN[k], RUN[k + 1], RUN[Math.min(RUN.length - 1, k + 2)]].map((q) => q[a]);
      return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f);
    };
    const [x, z] = [at(0), at(1)];
    const [vx, vz] = [(x - p.x) / Math.max(dt, 1e-3), (z - p.z) / Math.max(dt, 1e-3)];
    // (on a screen the water throws you about a little; in a headset it carries you evenly)
    const on = this.g.head?.on;
    const bob = on ? 0 : 0.07 * Math.sin(t * 3.1) + 0.05 * Math.sin(t * 5.3 + 1);
    this.put(x, this.water('river') + bob, z);
    [p.vx, p.vz] = [vx, vz];
    if (!on) this.g.shake.tilt?.(Math.sin(t * 2.3) * 0.1);
    // the torch comes back a few times, for a moment
    this.torch = 1.3 * (sputter(t - 0.8, 1.5) + sputter(t - 3, 2) + sputter(t - 6, 1.2));
    this.splash = (this.splash || 0) - dt;
    if (this.splash < 0) {
      this.splash = 0.35 + Math.random() * 0.5;
      S.play('splash', { at: S.by(Math.random() * 3 - 1.5, -0.5, 1 - Math.random() * 3), gain: -11 + Math.random() * 6, rate: 0.7 + Math.random() * 0.6, ref: 2 });
      this.g.ring(x + Math.random() * 2 - 1, z + Math.random() * 2 - 1);
    }
    this.once('roar', 2.2, () => S.play('mason_roar2', { at: { x: 41, y: -262, z: -19 }, gain: 5, ref: 14, wet: 2.2, lp: 1500 }));
    if (k === RUN.length - 2 && f >= 0.93) {
      this.go('over');
      this.g.dark(true, true);
    }
  }

  /** over the edge */
  over(dt, p, S, t) {
    this.still(p);
    this.torch = 0;
    this.once('air', 0, () => {
      S.play('gasp', { gain: 0, rate: 1.05 });
      S.play('whoosh_big', { gain: 0, rate: 0.42 });
    });
    this.once('away', 0.35, () => this.put(SHORE[0] - 5, this.water('hall') + 1.5, SHORE[2] + 2, FACE));
    this.once('in', 1.9, () => {
      S.play('splash', { gain: 6, rate: 0.45 });
      S.play('body_fall', { gain: 0, rate: 0.5 });
      S.sink(1);
    });
    this.once('heart', 3.0, () => S.heart(0.8));
    this.once('heart2', 4.0, () => S.heart(0.6));
    if (t > 4.9 && this.g.stage.rooms.has(this.room('hall'))) {
      this.go('hall');
      S.sink(0);
      S.play('gasp', { gain: 1, rate: 0.95 });
      S.play('splash', { gain: -8, rate: 1.2 });
      p.place(SHORE[0], SHORE[1] + 0.6, SHORE[2], Math.atan2(SHORE[0] - FACE[0], SHORE[2] - FACE[1]));
      if (this.g.head?.on) this.g.head.face(p.yaw);
      this.home = [p.x, p.z];
      this.g.crowd?.begin(p);
      this.g.dark(false);
    }
  }

  /** nobody else is here. Then there is */
  hall(dt, p, S, t) {
    const g = this.g;
    const C = g.crowd;
    this.torch = 0;
    const d = Math.hypot(p.x - this.home[0], p.z - this.home[1]);
    if (d > 3.2) {
      p.x += ((this.home[0] - p.x) / d) * (d - 3.2);
      p.z += ((this.home[1] - p.z) / d) * (d - 3.2);
    }
    if (!C?.ready) return void (t > 6 && this.black_(S));
    for (const e of C.open(dt, t)) {
      S.play('squish', { at: e, gain: -10 + 3 * e.near, rate: 1.7 - 0.5 * e.near, ref: 7, wet: 1.6 });
      if (e.n < 3 || e.n % 3 === 0) S.play('bone_crack', { at: e, gain: -8, rate: 0.7 + Math.random() * 0.5, ref: 7, wet: 1.6, delay: 0.3 });
      if (e.n === 0) S.heart(1);
    }
    this.once('breath', C.long - 2.3, () => S.play('mason_throat', { at: C.first, gain: 1, rate: 0.6, ref: 8, wet: 2 }));
    this.once('all', C.long - 0.6, () => {
      for (const [i, a] of C.voices.entries()) S.play(i % 2 ? 'mason_wail0' : 'mason_throat', { at: a, gain: -4, rate: 0.7 + 0.12 * i, ref: 9, wet: 1.9, delay: 0.17 * i });
    });
    // one moment of light
    const f = t - C.long - 1.6;
    this.once('click', C.long + 1.3, () => S.play('gun_click', { at: S.by(0.25, -0.35, 0.35), gain: -8, rate: 1.3 }));
    this.once('there', C.long + 0.9, () => {
      // (in the dark, without a sound: one of them stands before you, wherever you look)
      const e = g.stage.camera.matrixWorld.elements;
      const h = Math.hypot(e[8], e[10]) || 1;
      const [fx, fz] = [-e[8] / h, -e[10] / h];
      const line = [];
      for (let i = 0; i <= 12; i++) line.push([p.x + fx * (4.4 - i * 0.12), p.eyeY - 0.1 - 0.02 * i, p.z + fz * (4.4 - i * 0.12)]);
      g.mason.act(line, 3);
      if (g.fear) g.fear.blind = 9;
    });
    this.once('see', C.long + 1.6, () => {
      C.see(g.stage.camera);
      if (g.fear) g.fear.blind = 0;
      S.play('mason_scream2', { at: C.face, gain: 5, rate: 1.05, ref: 8, wet: 1.2 });
      g.shake.add(0.8, 0.6);
    });
    if (f > 0) this.torch = f < 0.75 ? (Math.sin(f * 61) + Math.sin(f * 38) > -0.9 ? 1 : 0.15) : 0;
    if (f > 0.75) this.black_(S);
  }

  black_(S) {
    this.go('black');
    this.torch = 0;
    this.g.dark(true, true);
    S.sink(1);
  }

  black(dt, p, S) {
    this.still(p);
    this.torch = 0;
    this.once('ear', 1.4, () => S.play('monster_breath', { path: (q) => S.by(0.45 - 0.15 * q, 0.05, -0.3 + 0.3 * q), secs: 1.5, gain: -6, rate: 0.75, wet: 0.1, ref: 0.7 }));
    this.once('card', 3.4, () => this.g.end());
  }

  // ----

  /** the water you hear: round you on the river and louder towards its end; in the hall far behind you */
  water_(S, here) {
    const c = this.g.stage.camera.position;
    const k = this.at === 'river' ? smooth(0, 1, this.t) : 1;
    if (here === 'river') {
      const l = RUN.at(-1);
      const d = Math.hypot(l[0] - c.x, l[1] - c.z);
      const w = this.t * 1.3;
      S.put('fall', c.x + Math.cos(w) * 1.6, c.y - 0.5, c.z + Math.sin(w) * 1.6);
      S.set('fall', 0.13 * k, 1300 + 300 * Math.sin(this.t * 2.1));
      S.put('foot', l[0], c.y - 3, l[1]);
      S.set('foot', Math.min(0.6, 3.2 / (2 + d * 0.5)) * k, 420 + 900 / (1 + d * 0.12));
    } else if (here === 'hall') {
      S.put('foot', 69, SHORE[1], -38.5);
      S.set('foot', 0.15, 520);
      S.set('fall', 0);
    } else {
      S.set('fall', 0);
      S.set('foot', 0);
    }
    S.set('low', this.at === 'hall' ? 0.25 * smooth(4, 12, this.t) : this.at === 'comes' ? 0.7 : 0);
  }

  room(id) {
    return this.g.cave.rooms.find((r) => r.id === id).index;
  }

  water(id) {
    return this.g.cave.rooms.find((r) => r.id === id).water.y;
  }

  still(p) {
    p.vx = p.vy = p.vz = 0;
    p.events.length = 0;
  }

  /** your eyes a hand's breadth over y */
  put(x, y, z, look) {
    const p = this.g.player;
    const own = this.g.head?.on ? Math.min(this.g.head.tall || 1.6, p.h - 0.12) : p.h - 0.12;
    this.still(p);
    p.rope = p.hook = null;
    p.hold = p.ground = false;
    p.x = x;
    p.y = y + FLOAT - own;
    p.z = z;
    p.eyeY = y + FLOAT;
    if (!look) return;
    p.yaw = Math.atan2(x - look[0], z - look[1]);
    p.pitch = 0;
    if (this.g.head?.on) this.g.head.face(p.yaw);
  }

  /** the last card: what it says, and what can be done there */
  static card(run, headset) {
    const m = Math.floor(run.t / 60);
    const url = headset ? STORE.meta : STORE.steam;
    const shop = headset ? 'the Meta store' : 'Steam';
    const died = run.deaths ? `died ${run.deaths === 1 ? 'once' : `${run.deaths} times`}` : 'did not die once';
    return {
      title: 'Pitch',
      text: `There is a way out. It is further down.<br><br>This was the demo. The full game is coming to ${shop}.<br><small>You came this far in ${m} min ${Math.round(run.t % 60)} s and ${died}.</small>`,
      url,
      shop,
    };
  }
}

/** the others: their eyes, and for one moment what belongs to them */
const TMP = new THREE.Vector3();
export class Crowd {
  /** file: tools/pitch/crowd.mjs: a few bodies on the rock of the hall, as they stand there, and where their eyes are */
  constructor(scene, cave, file, material) {
    const { head } = file;
    this.cave = cave;
    this.o = new THREE.Group();
    this.o.name = 'crowd';
    this.o.visible = false;
    const g = new THREE.BufferGeometry();
    const n = head.verts;
    const q = new THREE.InterleavedBuffer(file.at('p', Int16Array), 4);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(q, 3, 0, true));
    g.setAttribute('normal', new THREE.BufferAttribute(file.at('n', Int8Array), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(file.at('c', Uint8Array), 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(file.at('i', Uint32Array)), 1));
    void n;
    this.body = new THREE.Mesh(g, material);
    this.body.position.fromArray(head.mid);
    this.body.scale.setScalar(head.span);
    this.body.frustumCulled = false;
    this.body.castShadow = this.body.receiveShadow = true;
    this.o.add(this.body);
    this.heads = head.heads; // { at, eyes: [[x, y, z] x 2], face: [x, y, z] }
    // more of them than have a body: far off, in holes, under the roof
    const all = this.heads.map((h) => ({ at: h.at, eyes: h.eyes, near: 1 }));
    let s = 11;
    const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const c = [SHORE[0] + 8, SHORE[1] + 7, SHORE[2] - 3];
    for (let i = 0; i < 400 && all.length < 46; i++) {
      const a = r() * 6.283;
      const y = r() * 1.5 - 0.5;
      const l = Math.hypot(1, y);
      const d = [Math.cos(a) / l, y / l, Math.sin(a) / l];
      const h = cave.ray(...c, ...d, 40, 0.05);
      if (!(h < 40)) continue;
      const at = c.map((v, k) => v + d[k] * (h - 0.9));
      const far = Math.hypot(at[0] - SHORE[0], at[1] - SHORE[1] - 1.6, at[2] - SHORE[2]);
      if (far < 9 || at[1] < SHORE[1] + 0.5 || all.some((o) => Math.hypot(o.at[0] - at[0], o.at[1] - at[1], o.at[2] - at[2]) < 2.6)) continue;
      const [dx, dz] = [(SHORE[0] - at[0]) / far, (SHORE[2] - at[2]) / far];
      const w = 0.5 + 0.25 * r();
      const t = (r() - 0.5) * 0.9; // (heads lean)
      all.push({ at, near: 0, eyes: [-1, 1].map((k) => [at[0] - dz * k * w, at[1] + k * t * w, at[2] + dx * k * w]) });
    }
    this.all = all;
    const m = all.length * 2;
    const e = (this.eyes = new THREE.BufferGeometry());
    e.setAttribute('position', new THREE.Float32BufferAttribute(all.flatMap((h) => h.eyes.flat()), 3));
    e.setAttribute('k', (this.k = new THREE.BufferAttribute(new Float32Array(m), 1).setUsage(THREE.DynamicDrawUsage)));
    const p = new THREE.Points(
      e,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uPx: { value: 500 } },
        // two coals: a small hot middle with a slit in it, and a little haze. They stand a hand's breadth off the face, so nothing of it covers them
        vertexShader: 'attribute float k; varying float vK; uniform float uPx; void main(){ vec4 v = viewMatrix * vec4(position, 1.); float z = -v.z; v.z += min(.25, z * .1); gl_Position = projectionMatrix * v; vK = k * smoothstep(60., 22., z); gl_PointSize = clamp(uPx * .62 / z, 7., 80.); }',
        fragmentShader: `varying float vK; void main(){ vec2 p = (gl_PointCoord - .5) * 2.; float open = clamp(vK, 0., 1.); vec2 q = p * vec2(1., 1. / max(open, .05)) * 4.2; float d = length(q), h = length(p);
          float core = smoothstep(1., .55, d) * (1. - .75 * smoothstep(.34, .08, abs(q.x)) * smoothstep(1., .5, abs(q.y)));
          gl_FragColor = vec4((vec3(3.4, .26, .07) * core + vec3(.55, .022, .008) * exp(-h * 5.) * smoothstep(1., .6, h)) * open, 1.); }`,
      }),
    );
    p.frustumCulled = false;
    this.points = p;
    this.o.add(p);
    scene.add(this.o);
    this.ready = true;
  }

  hide() {
    this.o.visible = false;
  }

  /** in which order they open: first one before you, then one to the side, then faster and faster, from near to far */
  begin(p) {
    this.o.visible = true;
    this.body.visible = false;
    const [fx, fz] = [-Math.sin(p.yaw), -Math.cos(p.yaw)];
    const list = this.all.map((h, i) => {
      const [dx, dy, dz] = [h.at[0] - p.x, h.at[1] - p.y - 1.6, h.at[2] - p.z];
      const l = Math.hypot(dx, dy, dz);
      return { i, l, c: (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1), y: dy, side: dx * fz - dz * fx };
    });
    const pick = (f) => list.splice(list.indexOf(list.reduce((a, b) => (f(b) < f(a) ? b : a))), 1)[0];
    const order = [pick((h) => 3 * (1 - h.c) + Math.abs(h.l - 13) * 0.12 + Math.abs(h.y - 2) * 0.1), pick((h) => Math.abs(h.c - 0.55) * 3 + Math.abs(h.l - 12) * 0.1), pick((h) => Math.abs(h.c - 0.3) * 3 + Math.abs(h.l - 16) * 0.1)];
    // (those right beside you open theirs last: they have been there all the time)
    const key = (h) => (h.l < 10 ? 100 - h.l : h.l - 7 * h.c);
    order.push(...list.sort((a, b) => key(a) - key(b)));
    this.order = order.map((h) => h.i);
    this.when = [5.2, 7.6, 9.1];
    for (let t = 10, gap = 0.75, k = 3; k < this.order.length; k++) {
      this.when.push(t);
      t += gap;
      gap = Math.max(0.045, gap * 0.84);
    }
    this.long = this.when.at(-1) + 1.4;
    this.k.array.fill(0);
    this.n = 0;
    const at = (i) => ({ x: this.all[i].at[0], y: this.all[i].at[1], z: this.all[i].at[2] });
    this.first = at(this.order[0]);
    this.voices = [1, 4, 7, 11, 15].map((k) => at(this.order[k % this.order.length]));
    this.blinks = this.all.map((_, i) => 2 + ((i * 7.31) % 5));
  }

  /** those that open now */
  open(dt, t) {
    const now = [];
    while (this.n < this.order.length && this.when[this.n] <= t) {
      const i = this.order[this.n];
      const a = this.all[i].at;
      now.push({ x: a[0], y: a[1], z: a[2], n: this.n++, near: this.all[i].near });
    }
    this.order.forEach((i, k) => {
      const s = t - this.when[k];
      let o = s < 0 ? 0 : smooth(0, 0.35, s);
      // now and then a lid comes down; at the end none does
      if (s > 1 && t < this.long - 1.2) o *= 1 - Math.exp(-(((((t + this.blinks[i] * 3) % (3 + this.blinks[i])) - 0.2) * 9) ** 2));
      this.k.array[i * 2] = this.k.array[i * 2 + 1] = o * (1 + 0.5 * smooth(this.long - 1, this.long, t));
    });
    this.k.needsUpdate = true;
    return now;
  }

  /** the light comes back for a moment: now they have bodies */
  see(cam) {
    this.body.visible = true;
    let best = null;
    cam.getWorldDirection(TMP);
    for (const h of this.heads) {
      const d = [h.at[0] - cam.position.x, h.at[1] - cam.position.y, h.at[2] - cam.position.z];
      const l = Math.hypot(...d);
      const c = l - 9 * ((d[0] * TMP.x + d[1] * TMP.y + d[2] * TMP.z) / l);
      if (!best || c < best.c) best = { c, h };
    }
    this.face = { x: best.h.at[0], y: best.h.at[1], z: best.h.at[2] };
  }
}
