/* THE LANTERN — sim/masonThrow.js
 * LOOSE_OBJECTS.md: the Mason picks up what lies about and throws it at you.
 *
 * While it hunts you (never in a scripted beat, on a rope, wounded or mid-blow), out of its own reach but in its sight, it takes the best
 * thing near its front: it LIFTS it beside its head (`lift` s), HOLDS it there a moment, looking at you (`aim` s: the warning), and throws:
 * a true arc to where you will be if you go on as you do. Step aside and it bursts on the stone behind you.
 *
 *   update(dt, ctx)   ctx {creature, loose, level, player, diff}      phase '' | 'lift' | 'aim'      k 0..1 through the phase
 *   creature.throwing = {id, x, y, z, k} | null                       what it holds (the pose, the slowed crawl)
 * Events: 'mason:lift' {id, kind, kg, x, y, z, dur}   'mason:throw' {id, kind, kg, x, y, z, speed, tx, ty, tz}   'mason:drop' {id, x, y, z}
 * Pure, deterministic, no allocation per frame.
 */
import { CONFIG } from './config3d.js';

export const THROW = Object.freeze({
  first: 7, // s of hunting before the first
  gap: Object.freeze({ easy: 24, normal: 16, hard: 12, nightmare: 10, abyss: 8 }), // s between two; at the bottom of the descent 0.6 of it
  near: 6.5, // m: closer than this it has its own means
  far: 26,
  reach: 5.8, // m from its front blocks (deep: + 2)
  minKg: 12,
  maxKg: 100, // deep: twice that
  lift: 0.75,
  aim: 0.7,
  speed: 17, // m/s; heavier ones slower
  lead: Object.freeze({ easy: 0, normal: 0.35, hard: 0.55, nightmare: 0.75, abyss: 0.9 }), // how much of your movement it reckons with
});

const G = CONFIG.physics && CONFIG.physics.gravity ? CONFIG.physics.gravity : 13.5;
const pick = (t, k) => (t[k] != null ? t[k] : t.normal);

export class MasonThrow {
  constructor(bus) {
    this.bus = bus || null;
    this.enabled = true;
    this.phase = '';
    this.t = 0;
    this.wait = THROW.first;
    this.id = -1;
    this.hold = { id: -1, x: 0, y: 0, z: 0, k: 0 };
    this._scan = 0;
    this._e = { id: 0, kind: '', kg: 0, x: 0, y: 0, z: 0, dur: 0, speed: 0, tx: 0, ty: 0, tz: 0 };
    this.stats = { lifts: 0, throws: 0, drops: 0 };
  }

  reset(ctx) {
    if (this.phase) this._drop(ctx && ctx.creature, ctx && ctx.loose, true);
    this.phase = '';
    this.wait = THROW.first;
    this.id = -1;
  }

  _emit(type, b, p) {
    const e = this._e;
    e.id = b.id;
    e.kind = b.kind;
    e.kg = b.k.kg;
    e.x = b.x;
    e.y = b.y;
    e.z = b.z;
    Object.assign(e, p);
    if (this.bus) this.bus.emit(type, e);
  }

  _free(c) {
    return !!c && !c.isNull && c.active && c.inPlay && !c.bound && !c.victory && !c.scriptedNow && !(c.frightened > 0) && !c._withdraw && !(c.stunT > 0) && c.lethal && c.body && c.body.visible !== false && !(c.attack && c.attack.sp) && !(c.pattern && c.pattern.mode === 'hide');
  }

  _drop(c, loose, quiet) {
    if (loose && this.id >= 0) {
      loose.release(this.id);
      const b = loose.list[this.id];
      if (b && !quiet) {
        this.stats.drops++;
        this._emit('mason:drop', b);
      }
    }
    if (c) c.throwing = null;
    this.phase = '';
    this.id = -1;
    this.t = 0;
  }

  update(dt, ctx) {
    const { creature: c, loose, level, player } = ctx;
    if (!loose || !c || c.isNull || !level) return;
    const ok = this.enabled && player && player.alive !== false && this._free(c);
    if (this.phase) {
      const b = loose.list[this.id];
      if (!ok || !b || b.gone) {
        this._drop(c, loose, false);
        this.wait = 4;
        return;
      }
      this._carry(dt, c, loose, b, level, player, ctx);
      return;
    }
    if (!ok) return;
    this.wait -= dt;
    if (this.wait > 0) return;
    this._scan -= dt;
    if (this._scan > 0) return;
    this._scan = 0.3;
    const dx = player.x - c.x;
    const dy = player.y - c.y;
    const dz = player.z - c.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < THROW.near || d > THROW.far) return;
    if (level.segmentBlocked(c.x, c.y, c.z, player.x, player.y + 0.4, player.z, 0.3)) return;
    const id = this._choose(c, loose, level, player);
    if (id < 0) return;
    this.id = id;
    this.phase = 'lift';
    this.t = 0;
    this.stats.lifts++;
    this._emit('mason:lift', loose.list[id], { dur: THROW.lift + THROW.aim });
  }

  /** The best thing within reach of its front: heavy, but near; nothing that something hangs on. */
  _choose(c, loose, level, player) {
    const deep = c.deep || 0;
    const reach = THROW.reach + 2 * deep;
    const maxKg = THROW.maxKg * (1 + deep);
    const sp = c.body.spine;
    let best = -1;
    let score = 0;
    for (const b of loose.list) {
      if (b.gone || b.gripped || b.k.kg < THROW.minKg || b.k.kg > maxKg) continue;
      let m = Infinity;
      for (let i = 0; i < 4; i++) {
        const q = Math.sqrt((b.x - sp[i * 3]) ** 2 + (b.y - sp[i * 3 + 1]) ** 2 + (b.z - sp[i * 3 + 2]) ** 2);
        if (q < m) m = q;
      }
      if (m > reach) continue;
      if (level.segmentBlocked(b.x, b.y + 0.35, b.z, player.x, player.y + 0.4, player.z, 0.35)) continue;
      const s = (1.3 - m / reach) * (0.5 + Math.min(1, b.k.kg / 80));
      if (s > score) {
        score = s;
        best = b.id;
      }
    }
    return best;
  }

  _carry(dt, c, loose, b, level, player, ctx) {
    this.t += dt;
    const lifting = this.phase === 'lift';
    // beside and above its head, on the side the thing lay; drawn back as it aims
    let ux = player.x - c.x;
    let uz = player.z - c.z;
    const l = Math.sqrt(ux * ux + uz * uz) || 1;
    ux /= l;
    uz /= l;
    if (!this._side) this._side = 1;
    if (lifting && this.t <= dt * 1.5) this._side = (b.x - c.x) * -uz + (b.z - c.z) * ux > 0 ? 1 : -1;
    const back = lifting ? 0.9 : 0.9 - 1.1 * Math.min(1, this.t / THROW.aim);
    const s = this._side * 2.7; // (its head is wide)
    const h = 0.75;
    loose.grip(b.id, c.x + ux * back - uz * s, c.y + h, c.z + uz * back + ux * s);
    const H = this.hold;
    H.id = b.id;
    H.x = b.x;
    H.y = b.y;
    H.z = b.z;
    H.k = lifting ? Math.min(1, this.t / THROW.lift) : 1 + Math.min(1, this.t / THROW.aim);
    c.throwing = H;
    if (lifting) {
      if (this.t >= THROW.lift) {
        this.phase = 'aim';
        this.t = 0;
      }
      return;
    }
    if (this.t < THROW.aim) return;
    this._throw(c, loose, b, level, player, ctx);
  }

  _throw(c, loose, b, level, player, ctx) {
    const lead = pick(THROW.lead, ctx.diff);
    const v = THROW.speed * Math.max(0.72, Math.min(1.1, 1.18 - b.k.kg / 260)) * (1 + 0.2 * (c.deep || 0));
    let tx = player.x;
    let ty = player.y + 0.25;
    let tz = player.z;
    let d = Math.sqrt((tx - b.x) ** 2 + (ty - b.y) ** 2 + (tz - b.z) ** 2);
    const T0 = d / v;
    tx += (player.vx || 0) * T0 * lead;
    tz += (player.vz || 0) * T0 * lead;
    if (!player.grounded) ty += (player.vy || 0) * T0 * lead;
    d = Math.sqrt((tx - b.x) ** 2 + (ty - b.y) ** 2 + (tz - b.z) ** 2);
    const T = Math.max(0.18, d / v);
    const vx = (tx - b.x) / T;
    const vy = (ty - b.y) / T + 0.5 * G * T;
    const vz = (tz - b.z) / T;
    c.throwing = null;
    // the arc's top must be clear, or it lets go of it
    const mx = b.x + vx * T * 0.5;
    const my = b.y + vy * T * 0.5 - 0.125 * G * T * T;
    const mz = b.z + vz * T * 0.5;
    if (level.segmentBlocked(b.x, b.y, b.z, mx, my, mz, 0.35)) {
      this._drop(c, loose, false);
      this.wait = 3;
      return;
    }
    loose.throwBody(b.id, vx, vy, vz, 'mason');
    this.stats.throws++;
    this._emit('mason:throw', b, { speed: Math.sqrt(vx * vx + vy * vy + vz * vz), tx, ty, tz });
    this.phase = '';
    this.id = -1;
    this.t = 0;
    this.wait = pick(THROW.gap, ctx.diff) * (1 - 0.4 * (c.deep || 0));
  }
}
