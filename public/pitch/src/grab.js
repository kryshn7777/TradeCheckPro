/**
 * PITCH - grab.js: taking a thing that lies there, on a screen. You look at it, you bend down, the launcher goes onto its strap, and your bare left hand goes out to the thing, closes
 * round it and brings it to your pocket.
 * (In a headset your hands are your own: vr/headset.js.)
 */
import * as THREE from 'three';

const DOWN = 0.17; // s until the launcher is out of your hand
const REACH = 0.5; // ... until the hand is there
const BACK = 0.92; // ... and with the thing in your pocket
const UP = 1.14; // ... and has the launcher again
const V = new THREE.Vector3();
const smooth = (v) => {
  const t = Math.min(1, Math.max(0, v));
  return t * t * (3 - 2 * t);
};

export class Grab {
  constructor(game) {
    this.g = game;
    this.i = -1; // the one you could take
    this.t = -1; // s since the hand has gone out; -1: it does not
    this.at = new THREE.Vector3();
    this.kind = null;
    this.has = false;
  }

  get busy() {
    return this.t >= 0;
  }

  /** 0..1: how far out the hand is */
  get out() {
    return this.bare ? (this.t < REACH ? smooth((this.t - DOWN) / (REACH - DOWN)) : 1 - smooth((this.t - REACH) / (BACK - REACH))) : 0;
  }

  /** without the launcher */
  get bare() {
    return this.t >= DOWN && this.t < BACK;
  }

  /** 0..1: how far down the arm is, before and after */
  get down() {
    return this.t < 0 ? 0 : this.t < DOWN ? smooth(this.t / DOWN) : this.t < BACK ? 1 : 1 - smooth((this.t - BACK) / (UP - BACK));
  }

  off() {
    this.t = this.i = -1;
    this.has = false;
    this.g.spares.hot = -1;
  }

  /** i: the wishes of this picture (input.js); while the hand is out they are not all granted */
  update(dt, i, look) {
    const g = this.g;
    const p = g.player;
    if (!this.busy) {
      this.i = p.health > 0 ? g.spares.seen({ x: p.x, y: p.eyeY, z: p.z }, look, g.cave) : -1;
      g.spares.hot = this.i;
      if (this.i < 0 || !i.take || p.power !== null) return;
      if (!g.cellOf(g.spares.what[this.i]).room) return void g.sound.play('cloth', { gain: -12, rate: 1.3 });
      const [x, y, z] = g.spares.where(this.i);
      this.at.set(x, y + 0.03, z);
      this.kind = g.spares.what[this.i];
      this.low = y < p.eyeY - 1.05;
      this.t = 0;
      g.sound.play('cloth', { at: g.sound.by(-0.3, -0.3, 0.4), gain: -9, rate: 1.1 });
    }
    const was = this.t;
    this.t += dt;
    i.hook = i.take = false;
    if (this.t < REACH + 0.06) {
      // down to it, and as near as an arm is long
      i.fx = i.fz = 0;
      i.run = i.jump = false;
      if (this.low) i.crouch = true;
      V.set(this.at.x - p.x, 0, this.at.z - p.z);
      const far = V.length() - 0.55;
      if (far > 0 && p.ground && dt > 0) {
        V.setLength(Math.min(far, dt * 4.2));
        p.x += V.x;
        p.z += V.z;
        p.collide(0);
      }
    }
    if (was < REACH && this.t >= REACH) {
      const k = g.spares.take(this.i);
      this.i = -1;
      if (!k) return void this.off();
      this.has = true;
      g.sound.play('battery', { at: this.at, gain: -3, rate: k === 'suit' ? 0.8 : 1 });
      g.sound.play('pebbles', { at: this.at, gain: -17 });
    }
    if (this.has && this.t >= BACK - 0.05) {
      this.has = false;
      g.got(this.kind);
    }
    if (this.t > UP) this.t = -1;
  }
}
