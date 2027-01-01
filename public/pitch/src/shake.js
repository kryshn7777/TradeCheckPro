/**
 * PITCH - shake.js: what goes through you when it roars, when it strikes, when you land. On a screen the view trembles and dips; in a headset the view belongs to
 * your neck and never moves by itself: there the hands feel it (headset.js, feel), the torch fails for a moment, and the roof sheds dust (debris.js).
 */
const wave = (t, k) => Math.sin(t * 31.7 + k * 1.7) * 0.5 + Math.sin(t * 47.3 + k * 4.1) * 0.32 + Math.sin(t * 73.1 + k * 2.3) * 0.18;

export class Shake {
  constructor(much = 1) {
    this.much = much; // the player's own choice, 0..1
    this.k = 0; // how hard it trembles now, 0..1
    this.x = this.v = 0; // the dip after a landing: a spring
    this.r = this.rv = 0; // thrown to the side
    this.t = 0;
  }

  /** k: 0..1; long: s it takes to die away */
  add(k, long = 0.7) {
    if (k <= this.k) return;
    this.k = Math.min(1, k);
    this.long = long;
  }

  dip(v) {
    this.v -= v;
  }

  tilt(v) {
    this.rv += v;
  }

  update(dt) {
    this.t += dt;
    this.k = Math.max(0, this.k - dt / (this.long || 0.7));
    const n = Math.max(1, Math.ceil(dt / 0.008));
    for (let i = 0; i < n; i++) {
      const h = dt / n;
      this.v += (-190 * this.x - 17 * this.v) * h;
      this.x += this.v * h;
      this.rv += (-120 * this.r - 13 * this.rv) * h;
      this.r += this.rv * h;
    }
  }

  /** onto a camera that has just been put where the eyes are */
  lay(c) {
    const k = this.k * this.k * this.much;
    const d = this.much;
    if (k < 1e-5 && Math.abs(this.x) + Math.abs(this.r) < 1e-5) return;
    c.position.y += this.x * d;
    c.position.x += wave(this.t, 1) * 0.022 * k;
    c.position.y += wave(this.t, 2) * 0.022 * k;
    c.position.z += wave(this.t, 3) * 0.022 * k;
    c.rotation.x += (wave(this.t, 4) * 0.024 * k + this.x * 0.5) * 1;
    c.rotation.y += wave(this.t, 5) * 0.022 * k;
    c.rotation.z += wave(this.t, 6) * 0.034 * k + this.r * d;
  }
}
