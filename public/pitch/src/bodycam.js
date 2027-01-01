/**
 * PITCH - bodycam.js: what you see is what a small camera on your chest has filmed. (After the game "Bodycam", and before it "Unrecord": the picture looks real because it has the
 * faults of a real camera, and because nobody steers it: it hangs on someone who walks.) Hands and torch go where you look; the camera comes after them. It feels every step,
 * it leans, it breathes. Its lens bends what is at the edge, and the torch is too bright for it (post.js, LENS). Only on a screen: in a headset the view belongs to your neck.
 */
import * as THREE from 'three';

const clamp = (v, a) => Math.max(-a, Math.min(a, v));
const V = new THREE.Vector3();
export const WIDE = { on: 85, off: 74 }; // degrees, top to bottom
export const BEND = 0.22; // how much its lens bends: by as much as it sees wider, so what is in the middle stays as large as it was

/** a weight on a spring: k how stiff, c how soon it is still */
class Spring {
  constructor(k, c) {
    Object.assign(this, { k, c, x: 0, v: 0 });
  }

  step(dt) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    for (let i = 0, h = dt / n; i < n; i++) {
      this.v += (-this.k * this.x - this.c * this.v) * h;
      this.x += this.v * h;
    }
  }
}

export class BodyCam {
  constructor(on = true) {
    this.on = on;
    this.aim = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }; // where you look: hands and torch go there
    this.yaw = this.pitch = 0; // how far the camera is behind
    this.nod = new Spring(150, 13);
    this.roll = new Spring(110, 12);
    this.sink = new Spring(170, 15);
    this.side = 1;
    this.lean = this.turn = 0;
    this.tired = this.more = 0; // (out of breath: deeper, and faster)
    this.t = 0;
    this.was = null;
  }

  /** a foot comes down; v: m/s */
  step(v) {
    const k = Math.min(1.5, 0.35 + v * 0.2);
    this.side = -this.side;
    this.nod.v -= 0.16 * k;
    this.sink.v -= 0.28 * k;
    this.roll.v += 0.16 * k * this.side;
  }

  /** c: the camera, just put where the eyes are; p: the player; much: how much of it one wants to have (the setting, 0..1) */
  lay(c, p, dt, much) {
    const A = this.aim;
    A.position.copy(c.position);
    A.quaternion.copy(c.quaternion);
    if (!this.on) return;
    if (dt > 0) this.follow(p, dt);
    if (much <= 0) return;
    const t = this.t;
    const breath = Math.sin(t * 1.5 + this.more) * (0.0035 + 0.006 * this.tired);
    c.position.y += (this.sink.x * 1.1 + breath * 0.9) * much;
    c.position.add(V.set(this.roll.x * 0.35 * much, 0, 0).applyQuaternion(A.quaternion));
    c.rotation.x += (this.pitch + this.nod.x + breath + Math.sin(t * 0.83 + 2) * 0.0024) * much;
    c.rotation.y += (this.yaw + this.roll.x * 0.35 + (Math.sin(t * 0.71) + Math.sin(t * 1.37 + 1)) * 0.0022) * much;
    c.rotation.z += (this.roll.x + this.lean + Math.sin(t * 0.59 + 4) * 0.0035) * much;
  }

  follow(p, dt) {
    this.t += dt;
    if (this.was && Math.hypot(p.x - this.was.x, p.y - this.was.y, p.z - this.was.z) < 3) {
      const dy = Math.atan2(Math.sin(p.yaw - this.was.yaw), Math.cos(p.yaw - this.was.yaw));
      this.yaw = clamp(this.yaw - dy, 0.14);
      this.pitch = clamp(this.pitch - (p.pitch - this.was.pitch), 0.1);
      this.turn += (clamp(dy / dt, 4) - this.turn) * (1 - Math.exp(-dt * 9));
    } else this.yaw = this.pitch = this.turn = 0; // (you are somewhere else)
    (this.was ||= {}).x = p.x;
    Object.assign(this.was, { y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch });
    const back = Math.exp(-dt / 0.085);
    this.yaw *= back;
    this.pitch *= back;
    const speed = Math.hypot(p.vx, p.vz);
    const across = p.vx * Math.cos(p.yaw) - p.vz * Math.sin(p.yaw);
    this.lean += (clamp(-across * 0.006 + this.turn * 0.009, 0.05) - this.lean) * (1 - Math.exp(-dt * 6));
    this.tired += ((p.hold || p.rope || speed > 4 ? 1 : 0) - this.tired) * (1 - Math.exp(-dt * 0.3));
    this.more += this.tired * 1.6 * dt;
    for (const s of [this.nod, this.roll, this.sink]) s.step(dt);
  }

  /** where the middle of your aim lies on the glass, from its middle, in heights of the picture (the lens bends it, post.js) */
  mark(c) {
    V.set(0, 0, -1).applyQuaternion(this.aim.quaternion).applyQuaternion(c.quaternion.clone().invert());
    if (!this.on || V.z > -0.5) return [0, 0];
    const k = 0.5 * c.projectionMatrix.elements[5];
    return [(V.x / -V.z) * k * (1 + BEND), (V.y / -V.z) * k * (1 + BEND)];
  }
}
