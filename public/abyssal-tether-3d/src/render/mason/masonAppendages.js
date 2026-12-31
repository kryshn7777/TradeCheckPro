/* THE LANTERN — render/mason/masonAppendages.js
 * What hangs on the Mason v3 (rig design 'v3', tools/abyssal-tether-3d/build_mason_sculpt.py) and has weight of its own. The clips say what
 * the creature MEANS to do; this is what its mass does about it. Runs after the mixer and before the bone matrices are composed; writes local
 * rotations only, allocates nothing, and is a pure function of its inputs (no three objects beyond the bones' quaternions).
 *
 *   jaw      the two halves of the broken jaw hang on springs: they follow the gape (the attack's, the cutscenes') or the clip, whichever is
 *            wider, sag when the head is flung up, bounce when it stops, and never pass through the upper teeth. The right half is the slacker.
 *   tusks    the pincers' angles (masonMandibles.js) turn the bones in their sockets.
 *   eyes     both big eyes hold on the player inside what a socket allows, a step behind the head and then exactly on you; the small ones wander
 *            (the clip's saccades stay underneath).
 *   arms     lag the head's turns and overshoot when it stops, each by its own weight; they reach for you when you are near.
 *   fingers  two joints each and a thumb, on every hand: they feel about in the air, drum, jerk, now and then a fist closes; spread wide while it
 *            coils; snap shut on what was in front of it with the strike; one alone taps while it listens.
 *   nimbus   the hair (the bone is named after what it used to carry): it hangs to the ground whichever way the head is held, trails the turns.
 *   crown    it is alive: the head cocks to one side and stays there, too long; it jerks, for no reason, two or three times and is still again.
 *   breath   one slow clock for the whole of it (quicker when it hunts): the arms rise, the jaw drops a little, the ribs swell (uBreath, masonMaterial.js).
 *   blink    the big eyes: seldom, both at once, never while it is about to strike.
 *   sting    three joints: a slow sway that travels to the tip, a lag behind the tail's swing, and the scorpion's arch through a wind-up that
 *            whips down with the strike.
 */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const D = Math.PI / 180;

export const APPENDAGES = Object.freeze({
  jawOpen: 34, // deg the jaw drops at gape 1
  jawSplay: 9,
  jawShut: -2, // deg past closed the clips may clench it
  eyeYaw: 24,
  eyePitch: 16,
  stingArch: 17, // deg per joint through the wind-up
  tilt: 15, // deg the head cocks
  reach: 34, // deg an arm bends toward whoever is near
  grip: 66, // deg a finger's joint closes in a fist
  handsFar: 34, // m: beyond this nobody sees a finger
  beat: 0.42, // s: the grid the twitches fall on
});

/** q = q * rotation about a unit axis (local), in place on a {x,y,z,w}. */
function turn(q, ax, ay, az, a) {
  const s = Math.sin(a * 0.5);
  const c = Math.cos(a * 0.5);
  const x = ax * s;
  const y = ay * s;
  const z = az * s;
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  q.x = qw * x + qx * c + qy * z - qz * y;
  q.y = qw * y - qx * z + qy * c + qz * x;
  q.z = qw * z + qx * y - qy * x + qz * c;
  q.w = qw * c - qx * x - qy * y - qz * z;
}

/** A damped spring on one number, stepped finely enough for any frame time. s: {x, v} */
export function spring(s, want, w, z, dt) {
  const n = Math.max(1, Math.ceil(dt / 0.008));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    s.v += (w * w * (want - s.x) - 2 * z * w * s.v) * h;
    s.x += s.v * h;
  }
  return s.x;
}
const S = () => ({ x: 0, v: 0 });
/** 0..1 from two integers, the same every time. */
const hash = (i, k) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * A bone the clips key as well. The mixer writes a value only when it CHANGED, so what this module adds must be taken off again before the next
 * frame or it would pile up on a held pose: remembers the clip's own rotation and what was written over it.
 */
class Keyed {
  constructor(b) {
    this.q = b.quaternion;
    this.clean = { x: 0, y: 0, z: 0, w: 1 };
    this.wrote = null;
  }

  take() {
    const { q, clean, wrote } = this;
    if (wrote && q.x === wrote.x && q.y === wrote.y && q.z === wrote.z && q.w === wrote.w) {
      q.x = clean.x;
      q.y = clean.y;
      q.z = clean.z;
      q.w = clean.w;
    } else {
      clean.x = q.x;
      clean.y = q.y;
      clean.z = q.z;
      clean.w = q.w;
    }
  }

  give() {
    const o = this.wrote || (this.wrote = { x: 0, y: 0, z: 0, w: 1 });
    o.x = this.q.x;
    o.y = this.q.y;
    o.z = this.q.z;
    o.w = this.q.w;
  }
}

export class Appendages {
  /** @param {Object<string, {quaternion: object}>} bones  by name; @param {object} meta  the rig's extras (design 'v3') */
  constructor(bones, meta) {
    const get = (n) => {
      if (!bones[n]) throw new Error('mason_rig.glb: missing bone ' + n);
      return bones[n];
    };
    this.jaw = meta.jaw.map(get);
    this.tusks = meta.tusks.bones.map(get); // [+x, -x], the order of Mandibles' pivots
    this.nimbus = get(meta.nimbus);
    this.crown = get(meta.crown);
    this.sting = meta.sting.map(get);
    this.arms = meta.arms.map((a) => ({ b: get(a.bones[0]), hand: get(a.bones[1]), yaw: S(), pitch: S(), w: 9 - 0.7 * a.n, z: 0.3 + 0.03 * a.n, k: 1.15 - 0.09 * a.n, rx: 0, ry: 0, rz: 0 }));
    // the way an arm lies at rest (every bone's rest frame is the head's own)
    for (const a of this.arms) {
      const p = a.hand.position || { x: 0, y: -1, z: 0 };
      const l = Math.hypot(p.x, p.y, p.z) || 1;
      a.d = [p.x / l, p.y / l, p.z / l];
    }
    this.fingers = [];
    for (const a of meta.arms) {
      (a.fingers || []).forEach((f, i) => {
        this.fingers.push({ a: get(f.bones[0]), b: f.bones[1] ? get(f.bones[1]) : null, curl: f.curl, side: f.side, out: f.out, hand: a.n, i, s: S(), w: S() });
      });
    }
    this.eyes = meta.pits.map((p) => ({ b: get(p.bone), c: p.c, dir: p.dir, big: (p.r || 0) > 0.2, yaw: 0, pitch: 0 }));
    this.keyed = [this.crown, ...this.jaw, ...this.arms.map((a) => a.b), ...this.arms.map((a) => a.hand), ...this.eyes.map((e) => e.b)].map((b) => new Keyed(b));
    this.jawS = [S(), S()];
    this.nim = [S(), S(), S()];
    this.tilt = [S(), S()]; // roll and pitch of the head on the neck, deg
    this.beat = -1;
    this.breath = 0; // phase, rad
    this.rouse = 0; // 0 calm .. 1 hunting
    this.shake = 0; // the hands' tremble
    this.blink = 0; // 0 open .. 1 shut
    this.st = this.sting.map(() => [S(), S()]);
    this.prev = new Float64Array(6); // the head's forward and up, last frame
    this.tprev = new Float64Array(3);
    this.has = false;
    this.w = [0, 0, 0]; // the head's turn rate in its own frame: yaw, pitch (rad/s), smoothed
    this.tw = [0, 0];
    this.arch = 0;
    this.eyeGain = 0;
  }

  reset() {
    this.has = false;
    for (const s of [...this.jawS, ...this.nim, ...this.tilt]) s.x = s.v = 0;
    this.beat = -1;
    this.blink = this.rouse = this.shake = 0;
    for (const a of this.arms) a.yaw.x = a.yaw.v = a.pitch.x = a.pitch.v = a.rx = a.ry = a.rz = 0;
    for (const f of this.fingers) f.s.x = f.s.v = f.w.x = f.w.v = 0;
    for (const j of this.st) for (const s of j) s.x = s.v = 0;
    this.w[0] = this.w[1] = this.tw[0] = this.tw[1] = 0;
  }

  /** How fast a frame turns about its own up / right since last call (rad/s). F: the view's frames (pos, fwd, up, right), o: offset. */
  _rate(F, o, prev, out, dt) {
    const dx = F[o + 3] - prev[0];
    const dy = F[o + 4] - prev[1];
    const dz = F[o + 5] - prev[2];
    const k = 1 - Math.exp(-dt * 22);
    const yaw = clamp((dx * F[o + 9] + dy * F[o + 10] + dz * F[o + 11]) / dt, -9, 9);
    const pitch = clamp((dx * F[o + 6] + dy * F[o + 7] + dz * F[o + 8]) / dt, -9, 9);
    out[0] += (yaw - out[0]) * k;
    out[1] += (pitch - out[1]) * k;
    prev[0] = F[o + 3];
    prev[1] = F[o + 4];
    prev[2] = F[o + 5];
  }

  /** An arm leans toward whoever is near: a little when it has seen you, all it has while it coils and strikes. Written over the clip's own pose. */
  _reach(a, T, sn, striking, dt, live) {
    let x = 0;
    let y = 0;
    let z = 0;
    if (T && T[2] < 1) {
      const p = a.b.position;
      const dx = T[0] - p.x;
      const dy = T[1] - p.y;
      const dz = T[2] - p.z;
      const l = Math.hypot(dx, dy, dz);
      const near = clamp((15 - l) / 9, 0, 1);
      const g = Math.max(near * 0.42, sn ? clamp(sn.coil, 0, 1) * 0.65 : 0, striking ? 1 : 0);
      if (l > 0.5 && g > 0.001) {
        const d = a.d;
        // the axis that turns the arm to you, as long as the angle it may turn
        const cx = (d[1] * dz - d[2] * dy) / l;
        const cy = (d[2] * dx - d[0] * dz) / l;
        const cz = (d[0] * dy - d[1] * dx) / l;
        const sn1 = Math.hypot(cx, cy, cz);
        if (sn1 > 0.02) {
          const ang = Math.min(Math.atan2(sn1, (d[0] * dx + d[1] * dy + d[2] * dz) / l), APPENDAGES.reach * D) * g * (0.55 + 0.45 * live);
          x = (cx / sn1) * ang;
          y = (cy / sn1) * ang;
          z = (cz / sn1) * ang;
        }
      }
    }
    const k = dt > 0 ? 1 - Math.exp(-dt * (striking ? 13 : 3.2)) : 0;
    a.rx += (x - a.rx) * k;
    a.ry += (y - a.ry) * k;
    a.rz += (z - a.rz) * k;
    const n = Math.hypot(a.rx, a.ry, a.rz);
    if (n > 1e-4) turn(a.b.quaternion, a.rx / n, a.ry / n, a.rz / n, n);
  }

  /** Every finger's own will (deg): what it wants, on a quick spring, the outer joint always a little more bent than the inner one. */
  _fingers(dt, t, c, live, sn, striking, ph) {
    const grip = APPENDAGES.grip;
    const coil = sn ? clamp(sn.coil, 0, 1) : ph === 'windup' ? 1 : 0;
    const listening = !!(c.snap && c.snap.listening);
    const recoil = ph === 'recoil' || !!(sn && sn.phase === 'recoil');
    const lock = !!(sn && sn.phase === 'lock') || (!sn && ph === 'windup');
    this.shake += ((lock ? 1 : 0.12 * this.rouse) - this.shake) * (dt > 0 ? 1 - Math.exp(-dt * 9) : 0);
    for (let n = 0; n < this.fingers.length; n++) {
      const f = this.fingers[n];
      const h = f.hand;
      const thumb = !f.b;
      // idle: a wave runs over the fingers from the smallest to the first, like something walking; every hand at its own pace
      const w = t * (1.7 + 0.28 * h) - f.i * 0.85 + h * 2.3;
      let want = 11 + 17 * Math.sin(w) + 6 * Math.sin(w * 2.3 + h);
      let wide = 4 * Math.sin(t * 0.7 + h * 1.9 + f.i);
      // now and then a hand makes a fist, holds it, lets go
      const e = Math.floor(t / 3.1 + h * 0.37);
      const u = t / 3.1 + h * 0.37 - e;
      if (hash(e, 20 + h) < 0.34 && u > 0.15 && u < 0.62) want = grip * (thumb ? 0.7 : 1) - 5 * f.i;
      // a finger jerks
      const k = Math.floor(t / 0.23);
      if (hash(k, 40 + n) < 0.035) want -= 34;
      if (listening) {
        want = 24 + 3 * f.i;
        wide = 0;
        if (f.i === 1 && h === 1) want += 22 * Math.max(0, Math.sin(t * 5.2)); // tap. tap. tap.
      }
      if (coil > 0.02) {
        // it has you in front of it: the hands open, and the long fingers crawl, as if they were already on you; then, the moment before, they
        // stand spread like a cat's paw
        const open = lock ? -20 : 4 + 20 * Math.sin(w * 0.62) + (thumb ? -6 : 0);
        want += (open - want) * coil * (lock ? 1 : 0.8);
        wide += ((lock ? 20 : 9 + 5 * Math.sin(t * 0.9 + h)) - wide) * coil;
      }
      if (striking) {
        want = grip * (thumb ? 0.8 : 1.05);
        wide = -4;
      } else if (recoil) want = 34;
      want = want > 0 ? want * (0.6 + 0.4 * live) : want * live;
      if (dt > 0) {
        spring(f.s, want, striking ? 36 - 4.5 * f.i : 13 - 0.7 * f.i, striking ? 0.75 : 0.55, dt); // one finger after the other
        spring(f.w, wide * f.out * live, 10, 0.7, dt);
      }
      const x = clamp(f.s.x + 3.2 * this.shake * live * Math.sin(t * 47 + n * 1.7), -26, 80);
      const q = f.a.quaternion;
      const a = f.curl;
      const o = f.side;
      q.x = q.y = q.z = 0;
      q.w = 1;
      turn(q, o[0], o[1], o[2], clamp(f.w.x, -20, 24) * D);
      turn(q, a[0], a[1], a[2], x * (thumb ? 0.75 : 0.85) * D);
      if (f.b) {
        const r = f.b.quaternion;
        r.x = r.y = r.z = 0;
        r.w = 1;
        turn(r, a[0], a[1], a[2], (x > 0 ? x * 1.05 : x * 0.5) * D);
      }
    }
  }

  /**
   * @param {number} dt
   * @param {Float32Array} F     the view's 20 frames after every procedural layer (12 floats each)
   * @param {object} c   { gape 0..1, tusk: [rad, rad], aim: {vyaw, vpitch} the crown's own swing (rad/s), target: [x,y,z]|null the eye that is
   *                       looked at, in the head's frame, snap: the clip graph's snapshot, snake: snakePose or null, t: view time, jitter 0..1, dist: metres to the camera, reduced }
   */
  update(dt, F, c) {
    dt = dt > 0 ? Math.min(dt, 0.1) : 0;
    const A = APPENDAGES;
    if (dt > 0) {
      if (!this.has) {
        for (let i = 0; i < 3; i++) {
          this.prev[i] = F[3 + i];
          this.tprev[i] = F[19 * 12 + 3 + i];
        }
        this.has = true;
      }
      this._rate(F, 0, this.prev, this.w, dt);
      this._rate(F, 19 * 12, this.tprev, this.tw, dt);
    }
    for (let i = 0; i < this.keyed.length; i++) this.keyed[i].take();
    const live = c.reduced ? 0.45 : 1;
    const wy = clamp((this.w[0] - (c.aim ? c.aim.vyaw : 0)) * live, -7, 7); // + = the face swings to its right
    const wp = clamp((this.w[1] + (c.aim ? c.aim.vpitch : 0)) * live, -7, 7); // + = the face swings up

    // ---- what it does because it lives: breath, the cocked head, the twitches, the blink ----
    const t = c.t || 0;
    const sn0 = c.snake;
    const ph = c.snap ? c.snap.phase : null;
    const hunting = ph === 'windup' || (sn0 && sn0.coil > 0.05) || (c.snap && c.snap.state === 'BURST') ? 1 : 0;
    const striking = ph === 'strike' || (sn0 && sn0.stretch > 0.05);
    this.rouse += (hunting - this.rouse) * (dt > 0 ? 1 - Math.exp(-dt * 1.6) : 0);
    this.breath = (this.breath + dt * (1.35 + 2.6 * this.rouse)) % (Math.PI * 200);
    const still = c.snap && c.snap.listening ? 0.25 : 1; // it holds its breath to hear
    const br = Math.sin(this.breath) * still;
    {
      const k = Math.floor(t / A.beat);
      const pose = Math.floor(t / 4.7 + 0.35 * Math.sin(t * 0.21)); // a new way of holding the head every few seconds
      const r1 = hash(pose, 1);
      let roll = (r1 < 0.3 ? 0 : (r1 - 0.65) * 2.86) * A.tilt; // often straight, sometimes far over
      let nod = (hash(pose, 2) - 0.5) * 9;
      if (sn0 && sn0.coil > 0.05) {
        roll = (r1 < 0.5 ? -1 : 1) * A.tilt * 1.15 * clamp(sn0.coil, 0, 1); // it looks at you like a dog at a sound
        nod = -4;
      }
      if (striking) roll = nod = 0;
      if (dt > 0) {
        if (this.beat >= 0 && k !== this.beat && !striking) {
          const p = hash(k, 3);
          if (p < 0.17 || (p < 0.55 && hash(k - 1, 3) < 0.17)) {
            // a jerk seldom comes alone
            const f = live * (0.6 + 0.8 * hash(k, 4));
            this.tilt[0].v += (hash(k, 5) < 0.5 ? -1 : 1) * 210 * f;
            this.tilt[1].v += (hash(k, 6) - 0.5) * 190 * f;
            const a = this.arms[(hash(k, 7) * this.arms.length) | 0];
            a.pitch.v += (hash(k, 8) - 0.5) * 240 * f;
            a.yaw.v += (hash(k, 9) - 0.5) * 240 * f;
          }
        }
        this.beat = k;
        spring(this.tilt[0], roll * live, 11, 0.62, dt);
        spring(this.tilt[1], nod * live + br * 1.3, 12, 0.6, dt);
      }
      const q = this.crown.quaternion;
      turn(q, 0, 0, 1, clamp(this.tilt[0].x, -26, 26) * D);
      turn(q, 1, 0, 0, clamp(this.tilt[1].x, -12, 12) * D);
      // the lid (a wet skin that comes across from the corner): ~0.35 s every 3 to 8 s
      const e = Math.floor(t / 2.9);
      const u = t - e * 2.9 - 0.4 - 1.7 * hash(e, 10);
      const shut = hash(e, 11) < 0.62 && u > 0 && u < 0.36 && !hunting && !striking ? (u < 0.09 ? u / 0.09 : u < 0.13 ? 1 : 1 - (u - 0.13) / 0.23) : 0;
      this.blink = shut * shut * (3 - 2 * shut);
    }
    // a tremor of the jaw: never quite still, worse when it is about to bite
    const shake = (0.35 + 1.5 * this.rouse) * live * Math.sin(t * 43) * (0.5 + 0.5 * Math.sin(t * 5.3 + Math.sin(t * 1.7) * 2));

    // ---- the jaw: the wider of the clip and the gape, on a spring of its own ----
    for (let i = 0; i < 2; i++) {
      const q = this.jaw[i].quaternion;
      const side = i ? -1 : 1;
      const clip = (-2 * Math.asin(clamp(q.x, -1, 1))) / D; // the clips drop it by a negative pitch
      const cy = (2 * Math.asin(clamp(q.y, -1, 1))) / D;
      const slack = i ? 1.14 : 1;
      let want = Math.max(clip, clamp(c.gape, 0, 1.05) * A.jawOpen * slack);
      want = clamp(want + wp * (i ? 3.2 : 2.4) + 1.6 + 1.6 * br * live, A.jawShut, 46);
      const shutting = want < this.jawS[i].x - 4;
      if (dt > 0) spring(this.jawS[i], want, shutting ? 44 : 17 - 2.5 * i, shutting ? 0.62 : 0.5, dt);
      const s = this.jawS[i];
      if (s.x < A.jawShut) {
        s.x = A.jawShut; // tooth on tooth
        s.v = Math.abs(s.v) * 0.28;
      }
      const open = clamp(s.x / A.jawOpen, 0, 1.2);
      const splay = Math.max(Math.abs(cy), open * A.jawSplay) + clamp(Math.abs(wy), 0, 5) * 0.4;
      q.x = q.y = q.z = 0;
      q.w = 1;
      turn(q, 0, 1, 0, side * splay * D);
      turn(q, 1, 0, 0, -Math.max(A.jawShut, s.x + shake * (i ? -1 : 0.8)) * D);
    }

    // ---- the tusks in their sockets ----
    for (let i = 0; i < 2; i++) {
      const q = this.tusks[i].quaternion;
      q.x = q.y = q.z = 0;
      q.w = 1;
      const r = c.tusk ? c.tusk[i] : 0;
      turn(q, 0, 1, 0, r);
      turn(q, 1, 0, 0, clamp(wp, -4, 4) * 0.35 * D); // the root gives a little
    }

    // ---- the arms and the hair trail the head ----
    for (let i = 0; i < this.arms.length; i++) {
      const a = this.arms[i];
      if (dt > 0) {
        spring(a.yaw, wy * 5.5 * a.k, a.w, a.z, dt);
        spring(a.pitch, -wp * 5.5 * a.k, a.w * 1.1, a.z, dt);
      }
      // and they are never at rest: each feels about in the air, slowly, on a clock of its own
      const y = (clamp(a.yaw.x, -26, 26) + live * 4.5 * Math.sin(t * (0.43 + 0.07 * i) + i * 2.1)) * D;
      const p = (clamp(a.pitch.x, -24, 24) + live * (3.5 * Math.sin(t * (0.57 - 0.05 * i) + i * 1.3) + 1.8 * br)) * D;
      turn(a.b.quaternion, 0, 1, 0, y);
      turn(a.b.quaternion, 1, 0, 0, p);
      this._reach(a, c.target, sn0, striking, dt, live);
      // the hands arrive last
      turn(a.hand.quaternion, 0, 1, 0, (clamp(a.yaw.x * 0.5 - a.yaw.v * 0.02, -20, 20) + live * 6 * Math.sin(t * 0.9 + i * 1.7)) * D);
      turn(a.hand.quaternion, 1, 0, 0, (clamp(a.pitch.x * 0.6 - a.pitch.v * 0.03, -22, 22) + live * 7 * Math.sin(t * (1.1 + 0.13 * i) + i)) * D);
    }
    if (dt > 0) {
      // wet hair hangs to the ground: the head's own pitch and roll are taken out of it, as far as the scalp lets it
      const hp = -Math.asin(clamp(F[4], -1, 1)) / D - this.tilt[1].x;
      const hr = -Math.asin(clamp(F[10], -1, 1)) / D - this.tilt[0].x;
      spring(this.nim[0], clamp(wy * 4.2, -24, 24), 6.5, 0.2, dt);
      spring(this.nim[1], clamp(hp * 0.8, -30, 30) - clamp(wp * 4.2, -20, 20), 7, 0.22, dt);
      spring(this.nim[2], clamp(hr * 0.8, -26, 26) + clamp(wy * 2, -10, 10), 6, 0.2, dt);
    }
    {
      const q = this.nimbus.quaternion;
      q.x = q.y = q.z = 0;
      q.w = 1;
      const j = clamp(c.jitter || 0, 0, 1) * live;
      turn(q, 0, 1, 0, clamp(this.nim[0].x, -28, 28) * D);
      turn(q, 1, 0, 0, (clamp(this.nim[1].x, -34, 34) + j * 0.9 * Math.sin(t * 41)) * D);
      turn(q, 0, 0, 1, (clamp(this.nim[2].x, -30, 30) + j * 0.9 * Math.sin(t * 37)) * D);
    }

    // ---- the fingers ----
    if (this.fingers.length && !(c.dist > A.handsFar)) this._fingers(dt, t, c, live, sn0, striking, ph);

    // ---- the eyes ----
    const T = c.target;
    const seen = T && T[2] < -1 ? 1 : 0;
    this.eyeGain += (seen - this.eyeGain) * (dt > 0 ? 1 - Math.exp(-dt * 4) : 0);
    for (let i = 0; i < this.eyes.length; i++) {
      const e = this.eyes[i];
      let ty = 0;
      let tp = 0;
      if (seen) {
        const dx = T[0] - e.c[0];
        const dy = T[1] - e.c[1];
        const dz = -(T[2] - e.c[2]);
        const rest = Math.atan2(e.dir[0], -e.dir[2]);
        ty = clamp(Math.atan2(dx, dz) - rest, -A.eyeYaw * D, A.eyeYaw * D);
        tp = clamp(Math.atan2(dy, Math.hypot(dx, dz)) - Math.asin(clamp(e.dir[1], -1, 1)), -A.eyePitch * D, A.eyePitch * D);
      }
      // eyes do not glide: they hold, then jump. The big ones correct when they are 2 degrees off, the small ones when they are 9
      const lim = (e.big ? 2 : 9) * D;
      if (Math.abs(ty - e.yaw) > lim || Math.abs(tp - e.pitch) > lim || !seen) {
        const k = dt > 0 ? 1 - Math.exp(-dt * (e.big ? 26 : 14)) : 0;
        e.yaw += (ty - e.yaw) * k;
        e.pitch += (tp - e.pitch) * k;
      }
      const q = e.b.quaternion;
      const keep = e.big ? 1 - 0.8 * this.eyeGain : 1 - 0.4 * this.eyeGain; // on you, the wandering all but stops
      q.x *= keep;
      q.y *= keep;
      q.z *= keep;
      q.w = Math.sqrt(Math.max(0, 1 - q.x * q.x - q.y * q.y - q.z * q.z));
      turn(q, 0, 1, 0, -e.yaw);
      turn(q, 1, 0, 0, e.pitch);
    }

    // ---- the sting ----
    const s = c.snap || {};
    let arch = 0;
    if (s.phase === 'windup') arch = 1;
    else if (s.phase === 'strike') arch = -0.7;
    else if (s.phase === 'recoil') arch = 0.25;
    else if (s.state === 'BURST') arch = 0.45;
    else if (s.listening) arch = 0.5;
    const sn = c.snake; // the cobra's own envelopes (snakePose.js): the sting rises with the coil and comes down with the lunge
    if (sn) arch = sn.stretch > 0.25 ? -0.8 : Math.max(arch, clamp(sn.coil, 0, 1.2));
    this.arch += (arch - this.arch) * (dt > 0 ? 1 - Math.exp(-dt * (arch < this.arch ? 16 : 4.5)) : 0);
    for (let j = 0; j < this.sting.length; j++) {
      const lag = 1 + j * 0.55;
      const sway = s.listening ? 0.25 : 1;
      const wantY = this.tw[0] * 5 * lag * live + 6.5 * sway * Math.sin(c.t * 0.95 - j * 0.85);
      const wantP = this.tw[1] * 4 * lag * live + 3.2 * sway * Math.sin(c.t * 1.35 - j * 0.8) + A.stingArch * this.arch * (0.8 + 0.25 * j);
      const p = this.st[j];
      if (dt > 0) {
        spring(p[0], wantY, 10 - 1.8 * j, 0.42, dt);
        spring(p[1], wantP, 12 - 1.8 * j, 0.45, dt);
      }
      const q = this.sting[j].quaternion;
      q.x = q.y = q.z = 0;
      q.w = 1;
      turn(q, 0, 1, 0, clamp(p[0].x, -30, 30) * D);
      turn(q, 1, 0, 0, -clamp(p[1].x, -26, 34) * D); // +y is up and the tail runs along +z: a negative pitch lifts the tip
    }
    for (let i = 0; i < this.keyed.length; i++) this.keyed[i].give();
  }
}
