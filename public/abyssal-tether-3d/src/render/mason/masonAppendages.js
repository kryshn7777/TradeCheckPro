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
 *   arms     lag the head's turns and overshoot when it stops, each by its own weight.
 *   nimbus   the iron halo is loose on its struts: it lags less and rings longer.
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
    this.sting = meta.sting.map(get);
    this.arms = meta.arms.map((a) => ({ b: get(a.bones[0]), hand: get(a.bones[1]), yaw: S(), pitch: S(), w: 9 - 0.7 * a.n, z: 0.3 + 0.03 * a.n, k: 1.15 - 0.09 * a.n }));
    this.eyes = meta.pits.map((p) => ({ b: get(p.bone), c: p.c, dir: p.dir, big: (p.r || 0) > 0.2, yaw: 0, pitch: 0 }));
    this.keyed = [...this.jaw, ...this.arms.map((a) => a.b), ...this.arms.map((a) => a.hand), ...this.eyes.map((e) => e.b)].map((b) => new Keyed(b));
    this.jawS = [S(), S()];
    this.nim = [S(), S()];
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
    for (const s of [...this.jawS, ...this.nim]) s.x = s.v = 0;
    for (const a of this.arms) a.yaw.x = a.yaw.v = a.pitch.x = a.pitch.v = 0;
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

  /**
   * @param {number} dt
   * @param {Float32Array} F     the view's 20 frames after every procedural layer (12 floats each)
   * @param {object} c   { gape 0..1, tusk: [rad, rad], aim: {vyaw, vpitch} the crown's own swing (rad/s), target: [x,y,z]|null the eye that is
   *                       looked at, in the head's frame, snap: the clip graph's snapshot, snake: snakePose or null, t: view time, jitter 0..1, reduced }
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

    // ---- the jaw: the wider of the clip and the gape, on a spring of its own ----
    for (let i = 0; i < 2; i++) {
      const q = this.jaw[i].quaternion;
      const side = i ? -1 : 1;
      const clip = (-2 * Math.asin(clamp(q.x, -1, 1))) / D; // the clips drop it by a negative pitch
      const cy = (2 * Math.asin(clamp(q.y, -1, 1))) / D;
      const slack = i ? 1.14 : 1;
      let want = Math.max(clip, clamp(c.gape, 0, 1.05) * A.jawOpen * slack);
      want = clamp(want + wp * (i ? 3.2 : 2.4), A.jawShut, 46);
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
      turn(q, 1, 0, 0, -s.x * D);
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

    // ---- the arms and the halo trail the head ----
    for (let i = 0; i < this.arms.length; i++) {
      const a = this.arms[i];
      if (dt > 0) {
        spring(a.yaw, wy * 5.5 * a.k, a.w, a.z, dt);
        spring(a.pitch, -wp * 5.5 * a.k, a.w * 1.1, a.z, dt);
      }
      const y = clamp(a.yaw.x, -26, 26) * D;
      const p = clamp(a.pitch.x, -24, 24) * D;
      turn(a.b.quaternion, 0, 1, 0, y);
      turn(a.b.quaternion, 1, 0, 0, p);
      // the hands arrive last
      turn(a.hand.quaternion, 0, 1, 0, clamp(a.yaw.x * 0.5 - a.yaw.v * 0.02, -20, 20) * D);
      turn(a.hand.quaternion, 1, 0, 0, clamp(a.pitch.x * 0.6 - a.pitch.v * 0.03, -22, 22) * D);
    }
    if (dt > 0) {
      spring(this.nim[0], wy * 0.9, 21, 0.07, dt);
      spring(this.nim[1], -wp * 0.9, 24, 0.07, dt);
    }
    {
      const q = this.nimbus.quaternion;
      q.x = q.y = q.z = 0;
      q.w = 1;
      const j = clamp(c.jitter || 0, 0, 1) * live;
      turn(q, 0, 1, 0, clamp(this.nim[0].x, -5, 5) * D);
      turn(q, 1, 0, 0, (clamp(this.nim[1].x, -5, 5) + j * 0.7 * Math.sin(c.t * 61)) * D);
      turn(q, 0, 0, 1, (clamp(this.nim[0].x, -5, 5) * 0.6 + j * 0.8 * Math.sin(c.t * 47)) * D);
    }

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
