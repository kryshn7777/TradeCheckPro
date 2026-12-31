/* THE LANTERN — sim/tethers3d.js
 * TETHERS.md: a rope that ties one thing to another. You shoot its first end into something, point somewhere else, let go, and the second
 * end bites there: the Mason to a wall, a loose crate to the Mason, one crate to another. Reel, and what can move is hauled together.
 *
 *   press(ray)     the first end: whatever the ray meets first (the Mason, a loose thing, the stone). '' = away it goes, else why not
 *   aim(ray)       while the button is held: where the second end would bite now (`ghost`)
 *   release()      the second end. Pointing at nothing, or too far: the rope slips off (no tether spent, a short wait)
 *   cut()          every tether is off at once
 *   update(dt, reel)
 *
 * Three hang at once, no more, and each shot needs `cooldown` s before the next.
 *
 * The Mason tears itself loose. How long a rope holds it depends on how fast it was moving when the rope bit: a slow one is held
 * `holdMax` s, one in full surge `holdMin` (holdFor). A second rope on a held Mason does not start the clock again: nothing holds it
 * longer than `holdMax` in one go, though a fresh rope always gives its `holdMin`. Every escape leaves it faster for a while (so the
 * next rope holds less). Hauled hard against the stone it is hurt.
 *
 * A rope between two walls is a snare: when the Mason crawls through it, it is caught.
 *
 * Ends know nothing about what they are tied to except where it is and how to pull it: `kind` 'stone' (a point), 'mason' (a block of its
 * spine: Creature3D.bonds), 'body' (sim/loose3d.js: point(id), pull(id)). Pure, allocation-free per frame.
 */

export const TETHER = Object.freeze({
  max: 3,
  range: 42, // m: how far an end flies
  rope: 46, // m between the two ends, at most
  cooldown: 3, // s after a tether is tied before the next shot
  retry: 0.6, // s after a shot that caught nothing
  aimMax: 7, // s the first end waits for the second
  speed: 85, // m/s: the hook's flight
  slack: 0.35, // m of spare rope as it bites
  holdMax: 10, // s it holds a Mason that hardly moves
  holdMin: 3, // s ... and one in full surge
  slow: 2, // m/s
  fast: 13,
  fury: 3.5, // m/s counted on top while it is still furious from the last escape
  reelSpeed: 5, // m/s
  reelDrain: 1.5, // x the clock while you haul on it
  minLen: 1.5, // m: as short as a rope gets
  slam: 2.6, // m from the hook: it has hit the wall it was hauled to
  snare: 1.15, // m from a rope between two walls that catches it
  pin: 9, // m: both ends in the Mason: the second one goes to the nearest stone within this
});

/** s a rope holds a Mason that moved at `speed` m/s when it bit. */
export function holdFor(speed) {
  const s = speed > 0 ? speed : 0;
  const k = (s - TETHER.slow) / (TETHER.fast - TETHER.slow);
  const h = TETHER.holdMax - (TETHER.holdMax - TETHER.holdMin) * (k < 0 ? 0 : k > 1 ? 1 : k);
  return h;
}

const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
const makeEnd = () => ({ kind: '', x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, link: 0, id: -1, lx: 0, ly: 0, lz: 0, t: 0 });
function copyEnd(a, b) {
  a.kind = b.kind;
  a.x = b.x;
  a.y = b.y;
  a.z = b.z;
  a.nx = b.nx;
  a.ny = b.ny;
  a.nz = b.nz;
  a.link = b.link;
  a.id = b.id;
  a.lx = b.lx;
  a.ly = b.ly;
  a.lz = b.lz;
  a.t = b.t;
  return a;
}

export class Tethers3D {
  constructor(bus) {
    this.bus = bus || null;
    this.enabled = true;
    this.level = null;
    this.creature = null; // Creature3D (or null)
    this.loose = null; // sim/loose3d.js (or null)
    this.time = 0;
    this.wait = 0; // s until the next shot
    this.waitOf = TETHER.cooldown; // ... out of this many (the gauge)
    this.aiming = false;
    this.aimT = 0;
    this.first = makeEnd(); // the end that is out while you aim
    this.ghost = makeEnd(); // where the second one would bite (kind '' : nowhere)
    this.fly = 0; // s the first end has flown
    this.list = [];
    for (let i = 0; i < TETHER.max; i++) {
      this.list.push({ on: false, i, a: makeEnd(), b: makeEnd(), len: 0, dist: 0, t: 0, fly: 0, hold: 0, dur: 0, tension: 0, reeled: false, slammed: false, from: 0, snared: false, via: makeEnd(), bond: { on: false, x: 0, y: 0, z: 0, len: 0, link: 0, pull: 0, reel: false, u: 0 } });
    }
    this.reeling = false;
    this.stats = { shots: 0, tied: 0, misses: 0, cuts: 0, breaks: 0, slams: 0, snares: 0, held: 0 };
    this._heldT = 0; // s the Mason has been held in one go
    this._hit = {};
    this._ray = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 };
    this._p = { x: 0, y: 0, z: 0 };
    this._strainT = 0;
  }

  reset() {
    for (const t of this.list) this._off(t);
    this.aiming = false;
    this.wait = 0;
    this.reeling = false;
    this._heldT = 0;
  }

  get count() {
    let n = 0;
    for (const t of this.list) if (t.on) n++;
    return n;
  }

  /** s left on the rope that holds the Mason longest (0: it is free) and that rope's share left, 0..1. */
  get holding() {
    let h = 0;
    for (const t of this.list) if (t.on && t.bond.on && t.hold > h) h = t.hold;
    return h;
  }

  _emit(type, payload) {
    if (this.bus && typeof this.bus.emit === 'function') this.bus.emit(type, payload);
  }

  _creature() {
    const c = this.creature;
    return c && !c.isNull && c.active && c.body ? c : null;
  }

  // ---- shooting -----------------------------------------------------------------------------------------------------------------

  /** The first thing on the ray, into `out` (kind '' : nothing in range). */
  cast(ray, range, out) {
    out.kind = '';
    const lv = this.level;
    let best = range;
    if (lv) {
      const h = lv.surfaceTarget ? lv.surfaceTarget(ray.ox, ray.oy, ray.oz, ray.dx, ray.dy, ray.dz, range, 0, 0.02, this._hit) : null;
      if (h && h.t < best) {
        best = h.t;
        out.kind = 'stone';
        out.x = h.x;
        out.y = h.y;
        out.z = h.z;
        out.nx = h.nx;
        out.ny = h.ny;
        out.nz = h.nz;
      }
    }
    const lo = this.loose;
    if (lo && lo.count > 0) {
      const id = lo.raycast(ray.ox, ray.oy, ray.oz, ray.dx, ray.dy, ray.dz, best, this._hit);
      if (id >= 0) {
        const h = this._hit;
        best = h.t;
        out.kind = 'body';
        out.id = id;
        out.x = h.x;
        out.y = h.y;
        out.z = h.z;
        out.nx = h.nx;
        out.ny = h.ny;
        out.nz = h.nz;
        lo.toLocal(id, h.x, h.y, h.z, this._p);
        out.lx = this._p.x;
        out.ly = this._p.y;
        out.lz = this._p.z;
      }
    }
    const c = this._creature();
    if (c && typeof c.rayHit === 'function') {
      const t = c.rayHit(ray.ox, ray.oy, ray.oz, ray.dx, ray.dy, ray.dz, best);
      if (t >= 0) {
        out.kind = 'mason';
        out.link = c.hitLink | 0;
        best = t;
        this._track(out);
        out.nx = -ray.dx;
        out.ny = -ray.dy;
        out.nz = -ray.dz;
      }
    }
    out.t = best;
    return out;
  }

  /** Where an end is now. */
  _track(e) {
    if (e.kind === 'mason') {
      const c = this._creature();
      if (!c) return false;
      const k = e.link * 3;
      const sp = c.body.spine;
      e.x = sp[k];
      e.y = sp[k + 1];
      e.z = sp[k + 2];
    } else if (e.kind === 'body') {
      const lo = this.loose;
      if (!lo || !lo.alive(e.id)) return false;
      lo.toWorld(e.id, e.lx, e.ly, e.lz, this._p);
      e.x = this._p.x;
      e.y = this._p.y;
      e.z = this._p.z;
    }
    return true;
  }

  /** Why a shot is refused now ('' : go on). */
  refusal() {
    if (!this.enabled) return 'off';
    if (this.wait > 0) return 'wait';
    if (this.count >= TETHER.max) return 'full';
    return '';
  }

  press(ray) {
    if (this.aiming) return 'busy';
    const why = this.refusal();
    if (why) {
      this._emit('tether:refuse', { reason: why, wait: this.wait });
      return why;
    }
    this.stats.shots++;
    this._setRay(ray);
    this.cast(ray, TETHER.range, this.first);
    if (!this.first.kind) {
      this._miss(ray);
      return 'miss';
    }
    this.aiming = true;
    this.aimT = 0;
    this.fly = 0;
    this.ghost.kind = '';
    this._emit('tether:fire', { x: ray.ox, y: ray.oy, z: ray.oz, tx: this.first.x, ty: this.first.y, tz: this.first.z, end: 1, kind: this.first.kind });
    return '';
  }

  _setRay(ray) {
    const r = this._ray;
    r.ox = ray.ox;
    r.oy = ray.oy;
    r.oz = ray.oz;
    r.dx = ray.dx;
    r.dy = ray.dy;
    r.dz = ray.dz;
  }

  aim(ray) {
    if (!this.aiming) return;
    this._setRay(ray);
    this._second(ray, this.ghost);
  }

  _miss(ray) {
    this.stats.misses++;
    this._wait(TETHER.retry);
    this._emit('tether:miss', { x: ray.ox, y: ray.oy, z: ray.oz, dx: ray.dx, dy: ray.dy, dz: ray.dz });
  }

  _wait(s) {
    this.wait = s;
    this.waitOf = s;
  }

  /** The second end for this ray, given the first. Two ends in the same thing: the second takes the stone nearest to it (a quick tap pins it). */
  _second(ray, out) {
    const A = this.first;
    this.cast(ray, TETHER.range, out);
    if (!out.kind) return out;
    if ((out.kind === 'mason' && A.kind === 'mason') || (out.kind === 'body' && A.kind === 'body' && out.id === A.id)) this._nearestStone(A, out);
    if (!out.kind) return out;
    if (A.kind === 'stone' && out.kind === 'stone' && len3(A.x - out.x, A.y - out.y, A.z - out.z) < 1.2) {
      out.kind = ''; // a wall tied to itself
      return out;
    }
    if (len3(A.x - out.x, A.y - out.y, A.z - out.z) > TETHER.rope) out.kind = '';
    return out;
  }

  /** The stone nearest to end `a`, into `out`: sixteen looks around it. */
  _nearestStone(a, out) {
    const lv = this.level;
    out.kind = '';
    if (!lv) return;
    let best = TETHER.pin;
    for (let q = 0; q < 16; q++) {
      const y = 1 - (2 * (q + 0.5)) / 16;
      const r = Math.sqrt(1 - y * y);
      const f = q * 2.39996;
      const h = lv.surfaceTarget(a.x, a.y, a.z, Math.cos(f) * r, y, Math.sin(f) * r, best, 0, 0.02, this._hit);
      if (!h || h.t >= best) continue;
      best = h.t;
      out.kind = 'stone';
      out.x = h.x;
      out.y = h.y;
      out.z = h.z;
      out.nx = h.nx;
      out.ny = h.ny;
      out.nz = h.nz;
    }
  }

  /** The button is up: the second end. Returns the tether, or null (it slipped). */
  release(ray) {
    if (!this.aiming) return null;
    if (ray) this._setRay(ray);
    const r = this._ray;
    this.aiming = false;
    this._second(r, this.ghost);
    const slot = this.list.find((t) => !t.on);
    if (!this.ghost.kind || !slot || !this._track(this.first)) {
      this.ghost.kind = '';
      this._miss(r);
      return null;
    }
    copyEnd(slot.a, this.first);
    copyEnd(slot.b, this.ghost);
    this.ghost.kind = '';
    this._tie(slot);
    return slot;
  }

  /** Letting go of it without a second end (died, a menu, the gun put away). */
  drop() {
    if (!this.aiming) return;
    this.aiming = false;
    this.ghost.kind = '';
    this._wait(TETHER.retry);
  }

  _tie(t) {
    // the masonry between the ends: the rope lies over its edge and bites there
    const lv = this.level;
    const A = t.a.kind === 'stone' ? t.b : t.a;
    const B = A === t.a ? t.b : t.a;
    if (lv && B.kind === 'stone' && A.kind !== 'stone') {
      const dx = B.x + B.nx * 0.1 - A.x;
      const dy = B.y + B.ny * 0.1 - A.y;
      const dz = B.z + B.nz * 0.1 - A.z;
      const d = len3(dx, dy, dz);
      const h = d > 0.5 ? lv.surfaceTarget(A.x, A.y, A.z, dx / d, dy / d, dz / d, d, 0, 0.02, this._hit) : null;
      if (h && h.t > 1 && h.t < d - 0.3) {
        B.x = h.x;
        B.y = h.y;
        B.z = h.z;
        B.nx = h.nx;
        B.ny = h.ny;
        B.nz = h.nz;
      }
    }
    t.on = true;
    t.t = 0;
    t.fly = 0;
    t.reeled = false;
    t.slammed = false;
    t.snared = false;
    t.tension = 0;
    t.dist = len3(t.a.x - t.b.x, t.a.y - t.b.y, t.a.z - t.b.z);
    t.from = t.dist;
    t.len = Math.max(TETHER.minLen, t.dist + TETHER.slack);
    t.hold = t.dur = 0;
    this.stats.tied++;
    this._wait(TETHER.cooldown);
    const mason = t.a.kind === 'mason' || t.b.kind === 'mason';
    if (mason) this._bind(t);
    this._emit('tether:tie', { x: t.b.x, y: t.b.y, z: t.b.z, nx: t.b.nx, ny: t.b.ny, nz: t.b.nz, ax: t.a.x, ay: t.a.y, az: t.a.z, a: t.a.kind, b: t.b.kind, mason, hold: t.hold, count: this.count, i: t.i });
  }

  // ---- the Mason on a rope -----------------------------------------------------------------------------------------------------

  _bind(t) {
    const c = this._creature();
    if (!c || typeof c.bindRope !== 'function') return;
    const e = t.a.kind === 'mason' ? t.a : t.b;
    const pace = c.pace + (c.furyT > 0 ? TETHER.fury : 0);
    let h = holdFor(pace);
    // one go never lasts longer than holdMax, but a fresh rope is always good for holdMin
    if (this._heldT > 0) h = Math.max(TETHER.holdMin, Math.min(h, TETHER.holdMax - this._heldT));
    t.hold = t.dur = h;
    t.bond.link = e.link;
    t.bond.on = true;
    t.bond.reel = false;
    t.bond.u = 0;
    t.bond.pull = 0;
    if (!c.bindRope(t.bond)) {
      // it shrugs it off (a scripted moment)
      t.bond.on = false;
      t.hold = t.dur = 0;
      this._off(t);
      this._emit('tether:break', { x: e.x, y: e.y, z: e.z, i: t.i, mason: true, shrug: true });
    }
  }

  _off(t) {
    if (t.bond.on) {
      t.bond.on = false;
      const c = this.creature;
      if (c && typeof c.freeRope === 'function') c.freeRope(t.bond, t._why || 'cut');
    }
    t._why = '';
    t.on = false;
    t.tension = 0;
  }

  /** The rope gives: torn by the Mason, or by what it was tied to going away. */
  _snap(t, mason) {
    this.stats.breaks++;
    const e = t.a.kind === 'mason' ? t.a : t.b;
    t._why = mason ? 'tear' : 'gone';
    this._off(t);
    if (mason) this._wait(TETHER.cooldown); // it took the line with it
    this._emit('tether:break', { x: e.x, y: e.y, z: e.z, ax: t.a.x, ay: t.a.y, az: t.a.z, bx: t.b.x, by: t.b.y, bz: t.b.z, i: t.i, mason });
  }

  cut() {
    let n = 0;
    for (const t of this.list) {
      if (!t.on) continue;
      n++;
      this._off(t);
    }
    if (this.aiming) {
      this.drop();
      n++;
    }
    if (n) {
      this.stats.cuts++;
      this._emit('tether:cut', { count: n });
    }
    return n;
  }

  // ---- the frame ---------------------------------------------------------------------------------------------------------------

  /** @param {boolean} reel  the button that hauls is held */
  update(dt, reel) {
    if (!(dt > 0)) return;
    if (dt > 0.1) dt = 0.1;
    this.time += dt;
    if (this.wait > 0) this.wait = Math.max(0, this.wait - dt);
    if (this.aiming) {
      this.aimT += dt;
      this.fly += dt;
      if (!this._track(this.first) || this.aimT > TETHER.aimMax || !this.enabled) {
        this.drop();
        this._miss(this._ray);
      }
    }
    const c = this._creature();
    const haul = !!reel && this.count > 0;
    if (haul !== this.reeling) {
      this.reeling = haul;
      this._emit('tether:reel', { on: haul });
    }
    let held = false;
    for (const t of this.list) {
      if (!t.on) continue;
      t.t += dt;
      t.fly += dt;
      const okA = this._track(t.a);
      const okB = this._track(t.b);
      if (!okA || !okB || ((t.a.kind === 'mason' || t.b.kind === 'mason') && (!c || !c.inPlay || t.dist > t.len + 14))) {
        this._snap(t, false);
        continue;
      }
      const dx = t.b.x - t.a.x;
      const dy = t.b.y - t.a.y;
      const dz = t.b.z - t.a.z;
      const d = (t.dist = len3(dx, dy, dz));
      const line = t.a.kind === 'stone' && t.b.kind === 'stone' && !t.bond.on;
      if (haul && !line) {
        // (no more rope comes in than the thing follows: it never piles up to pull like a spring)
        t.len = Math.max(TETHER.minLen, Math.min(t.len, d + 0.6) - TETHER.reelSpeed * dt);
        t.reeled = true;
      }
      if (t.bond.on) {
        held = true;
        const B = t.bond;
        const w = t.snared ? t.via : t.a.kind === 'mason' ? t.b : t.a;
        B.x = w.x;
        B.y = w.y;
        B.z = w.z;
        B.len = t.len;
        B.reel = haul;
        B.u = t.dur > 0 ? 1 - Math.max(0, t.hold) / t.dur : 0; // how far through its patience
        t.hold -= dt * (haul ? TETHER.reelDrain : 1);
        t.tension += ((B.pull > 0 ? 1 : 0.35) - t.tension) * Math.min(1, dt * 10);
        const e = t.a.kind === 'mason' ? t.a : t.b;
        if (d > t.from) t.from = d;
        if (haul && !t.slammed && !t.snared && t.from > TETHER.slam + 3 && w.kind === 'stone' && len3(e.x - w.x, e.y - w.y, e.z - w.z) < TETHER.slam && t.t > 0.4) this._slam(t, w, c);
        if (t.hold <= 0) {
          this._snap(t, true);
          continue;
        }
      } else if (line) {
        t.tension += (0.2 - t.tension) * Math.min(1, dt * 6);
        if (c && c.inPlay && t.t > 0.3) this._snare(t, c);
      } else t.tension += (Math.min(1, Math.max(0, (d - t.len) * 4)) - t.tension) * Math.min(1, dt * 12);
      // what can be moved is pulled when the rope is taut
      if (d > t.len && d > 1e-4) {
        const lo = this.loose;
        const over = d - t.len;
        if (t.a.kind === 'body') lo.pull(t.a.id, t.a.x, t.a.y, t.a.z, dx / d, dy / d, dz / d, over, dt, haul);
        if (t.b.kind === 'body') lo.pull(t.b.id, t.b.x, t.b.y, t.b.z, -dx / d, -dy / d, -dz / d, over, dt, haul);
      }
    }
    if (held) {
      this._heldT += dt;
      this.stats.held += dt;
      this._strainT -= dt;
      if (this._strainT <= 0 && c) {
        this._strainT = 0.75 + (Math.sin(this.time * 7.1) + 1) * 0.35;
        this._emit('tether:strain', { x: c.x, y: c.y, z: c.z, left: this.holding, reel: haul });
      }
    } else {
      this._heldT = 0;
      this._strainT = 0;
    }
  }

  /** Hauled against the stone the hook sits in. */
  _slam(t, w, c) {
    t.slammed = true;
    this.stats.slams++;
    if (typeof c.slam === 'function') c.slam(w.x, w.y, w.z);
    this._emit('tether:slam', { x: w.x, y: w.y, z: w.z, nx: w.nx, ny: w.ny, nz: w.nz, i: t.i });
  }

  /** A rope from wall to wall, and the Mason's front in it. */
  _snare(t, c) {
    const sp = c.body.spine;
    const dx = t.b.x - t.a.x;
    const dy = t.b.y - t.a.y;
    const dz = t.b.z - t.a.z;
    const q = dx * dx + dy * dy + dz * dz;
    if (q < 1) return;
    for (let i = 0; i < 4; i++) {
      const px = sp[i * 3] - t.a.x;
      const py = sp[i * 3 + 1] - t.a.y;
      const pz = sp[i * 3 + 2] - t.a.z;
      let u = (px * dx + py * dy + pz * dz) / q;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      if (len3(px - dx * u, py - dy * u, pz - dz * u) > TETHER.snare) continue;
      const v = t.via;
      v.kind = 'stone';
      v.x = t.a.x + dx * u;
      v.y = t.a.y + dy * u;
      v.z = t.a.z + dz * u;
      t.snared = true;
      t.len = 1.8;
      const h = this._heldT;
      // (the bond's end is the block that ran into it)
      t.bond.link = i;
      const pace = c.pace + (c.furyT > 0 ? TETHER.fury : 0);
      t.hold = t.dur = h > 0 ? Math.max(TETHER.holdMin, Math.min(holdFor(pace), TETHER.holdMax - h)) : holdFor(pace);
      t.bond.on = true;
      t.bond.x = v.x;
      t.bond.y = v.y;
      t.bond.z = v.z;
      t.bond.len = t.len;
      t.bond.pull = 0;
      if (!c.bindRope(t.bond)) {
        t.bond.on = false;
        t.snared = false;
        this._snap(t, true);
        return;
      }
      this.stats.snares++;
      this._emit('tether:snare', { x: v.x, y: v.y, z: v.z, hold: t.hold, i: t.i });
      return;
    }
  }

  debugState() {
    return { aiming: this.aiming, wait: this.wait, reeling: this.reeling, holding: this.holding, first: this.first.kind, ghost: this.ghost.kind, count: this.count, list: this.list.filter((t) => t.on).map((t) => ({ a: t.a.kind, b: t.b.kind, len: t.len, dist: t.dist, hold: t.hold, dur: t.dur, snared: t.snared, tension: t.tension })), stats: Object.assign({}, this.stats) };
  }
}
