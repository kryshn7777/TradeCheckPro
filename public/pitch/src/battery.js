/**
 * PITCH - battery.js: what the torch lives on. One battery in it, a few in your pocket, more lying about in the cave. Numbers only: no picture, no sound
 * (main.js asks `power`, `warm`, `events`).
 */
export const LIFE = 170; // s of light in a full one
export const POCKET = 3; // as many spares as you can carry
export const SWAP = 1.5; // s without light while you change it
export const LOW = 0.25; // from here on it gets weaker, and yellow
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const mix = (a, b, k) => a + (b - a) * k;

/** how much light a battery still gives: a long time all of it, then quickly less */
export const gives = (c) => (c <= 0 ? 0 : c > LOW ? 1 : c > 0.06 ? mix(0.2, 1, ((c - 0.06) / (LOW - 0.06)) ** 1.3) : mix(0.06, 0.2, c / 0.06));

export class Battery {
  constructor(chance = Math.random, { life = LIFE, pocket = POCKET, last = true } = {}) {
    this.chance = chance;
    this.life = life;
    this.pocket = pocket;
    this.last = last; // does an empty one still have a little in it, later?
    this.fresh();
  }

  /** a new descent */
  fresh(spares = 1) {
    this.cell = 1;
    this.spares = Array(spares).fill(1);
    this.changing = 0;
    this.rest = 0; // s it has been off
    this.dip = 0; // > 0: the light fails for a moment
    this.next = 0;
    this.events = []; // low, last, empty, open, in, done
  }

  /** you wake up again: never without light */
  wake() {
    this.changing = 0;
    if (this.spares.reduce((a, c) => a + c, this.cell) < 0.9) this.cell = 0.9;
  }

  get best() {
    return this.spares.length ? Math.max(...this.spares) : 0;
  }

  /** 0..1: what comes out of the torch */
  get power() {
    if (this.changing > 0) return 0;
    return gives(this.cell) * (this.dip > 0 ? 0.12 : 1);
  }

  /** 0..1: how yellow it has become */
  get warm() {
    return clamp((LOW - this.cell) / (LOW - 0.03));
  }

  update(dt, on) {
    if (this.changing > 0) {
      const was = this.changing;
      this.changing = Math.max(0, was - dt);
      if (was > SWAP * 0.45 && this.changing <= SWAP * 0.45) this._change();
      if (!this.changing) this.events.push('done');
      return;
    }
    if (!on || this.cell <= 0) {
      this.rest += dt;
      this.dip = 0;
      // (an empty battery left alone has a last little bit in it after a while, as real ones do)
      if (this.last && this.cell <= 0 && this.rest > 8) this.cell = 0.035;
      if (!on) return;
    }
    if (this.cell <= 0) return;
    this.rest = 0;
    const was = this.cell;
    this.cell = Math.max(0, was - dt / this.life);
    for (const [at, name] of [[LOW, 'low'], [0.08, 'last'], [0, 'empty']]) if (was > at && this.cell <= at) this.events.push(name);
    // near its end it flickers
    if (this.dip > 0) this.dip -= dt;
    else if (this.cell < 0.13 && (this.next -= dt) <= 0) {
      this.dip = 0.03 + 0.1 * this.chance();
      this.next = (this.chance() < 0.55 ? 0.06 : 0.8 + 2.4 * this.chance()) * mix(0.35, 1.3, this.cell / 0.13);
    }
  }

  /** is there a better one in your pocket? */
  get could() {
    return !this.changing && this.best > this.cell + 0.08;
  }

  swap() {
    if (!this.could) return false;
    this.changing = SWAP;
    this.events.push('open');
    return true;
  }

  _change() {
    const i = this.spares.indexOf(this.best);
    const [c] = this.spares.splice(i, 1);
    if (this.cell > 0.06) this.spares.push(this.cell); // (what still has something in it goes back into your pocket)
    this.cell = c;
    this.dip = 0;
    this.events.push('in');
  }

  /** is there a place in your pocket for another? */
  get room() {
    return this.spares.length < this.pocket || Math.min(...this.spares) <= 0.5;
  }

  /** one that lies there: false if there is no room for it */
  take() {
    if (this.spares.length >= this.pocket) {
      // (a full one for one that is nearly empty)
      const i = this.spares.indexOf(Math.min(...this.spares));
      if (this.spares[i] > 0.5) return false;
      this.spares.splice(i, 1);
    }
    this.spares.push(1);
    return true;
  }
}
