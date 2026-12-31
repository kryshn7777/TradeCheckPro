/* THE LANTERN — looseGlue.js
 * LOOSE_OBJECTS.md: everything game.js needs for the loose things, in one module (the tetherGlue pattern).
 *
 *   const lg = new LooseGlue(game)   once: `game.loose` (its `.sim` is this level's Loose3D: tetherGlue hands it to the tethers)
 *   lg.step(dt)                      once per run frame, AFTER the Mason moved: it lifts and throws (sim/masonThrow.js), everything falls and rolls
 *   lg.update(dt)                    once per frame in the views: the models (render/looseView.js, with the furniture's atlas)
 *
 * A grenade throws them, a round knocks them. One you flung that strikes the Mason hurts it (heavy ones send it away for a while); one it threw
 * that strikes you costs you like a bite or, heavy, knocks you down.
 */
import { Loose3D } from './sim/loose3d.js';
import { MasonThrow } from './sim/masonThrow.js';
import { withdrawFor } from './sim/weapons3d.js';
import { registerLooseSfx } from './audio/looseSfx.js';
import { LooseView } from './render/looseView.js';

const flag = (name) => {
  try {
    return typeof location !== 'undefined' && new RegExp(`[?&]${name}=off`).test(location.search || '');
  } catch {
    return false;
  }
};

export class LooseGlue {
  constructor(game) {
    this.game = game;
    this.off = flag('loose') || flag('sets');
    this.sim = null;
    this.thrower = null;
    this.view = null;
    this._bus = null;
    this._sfx = false;
    this._ctx = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, alive: true, creature: null };
    this._tctx = { creature: null, loose: null, level: null, player: null, diff: 'normal' };
    this._hit = {};
    this._told = 0;
    this._src = { x: 0, y: 0, z: 0 };
    const bus = game && game.bus;
    if (bus && typeof bus.on === 'function') {
      bus.on('game:start', () => this._clear(true));
      bus.on('game:respawn', () => this._clear(false));
      bus.on('game:warp', () => this._clear(false));
      bus.on('grenade:blast', (e) => this._onBlast(e));
      bus.on('revolver:fire', (e) => this._onShot(e));
      bus.on('loose:hit', (e) => this._onKnock(e));
      bus.on('loose:mason', (e) => this._onMason(e));
      bus.on('loose:player', (e) => this._onYou(e));
      bus.on('mason:lift', () => this._warn());
    }
  }

  /** This level's things (again when the level changes). */
  _ensure() {
    const g = this.game;
    if (this.off || !g || !g.level) return null;
    const bus = g._runBus || g.bus;
    if (!this.sim || this.sim.level !== g.level) {
      this.sim = new Loose3D(bus);
      this.sim.load(g.level, g.level.loose);
      this.thrower = new MasonThrow(bus);
      if (this.view) this.view.dispose();
      this.view = null;
    }
    this.sim.bus = this.thrower.bus = bus;
    return this.sim;
  }

  /** A new run: everything stands where it stood. After a fall: what flew has fallen, what the Mason held it lets go. */
  _clear(all) {
    if (!this.sim) return;
    this._tctx.creature = this.game.creature;
    this._tctx.loose = this.sim;
    this.thrower.reset(this._tctx);
    if (all) this.sim.reset();
  }

  step(dt) {
    const s = this._ensure();
    if (!s) return;
    const g = this.game;
    const p = g.player;
    const c = this._ctx;
    c.x = p.x;
    c.y = p.y;
    c.z = p.z;
    c.vx = p.vx || 0;
    c.vy = p.vy || 0;
    c.vz = p.vz || 0;
    c.alive = p.alive !== false;
    c.creature = g.creature && !g.creature.isNull ? g.creature : null;
    const T = this._tctx;
    T.creature = c.creature;
    T.loose = s;
    T.level = g.level;
    T.player = p;
    T.diff = g.difficultyKey;
    if (c.creature && !c.creature.v) this.thrower.update(dt, T);
    s.step(dt, c);
  }

  update(dt) {
    const g = this.game;
    if (!this._sfx && g.audio && registerLooseSfx(g.audio)) this._sfx = true;
    const s = this._ensure();
    const sv = g.setView;
    if (!s || !sv || !sv.ready) return;
    if (this.view && this.view.material !== sv.material) {
      this.view.dispose();
      this.view = null;
    }
    if (!this.view) {
      this.view = new LooseView(g, s);
      this.view.material = sv.material;
      this.view.load(sv);
    }
    this.view.update(dt, g);
  }

  _fx(kind, x, y, z, count) {
    const r = this.game.renderer;
    if (r && r.fx && typeof r.fx.burst === 'function') r.fx.burst(kind, x, y, z, { count });
  }

  _onKnock(e) {
    const p = e.speed * Math.min(1, e.kg / 60);
    if (p > 2.2) this._fx('dust', e.x, e.y + 0.03, e.z, p > 6 ? 3 : 1);
    if (p > 5 && e.sound !== 'wood') this._fx('chips', e.x, e.y + 0.05, e.z, 4);
    else if (e.sound === 'wood' && e.speed > 8) this._fx('debris', e.x, e.y + 0.05, e.z, 5);
  }

  /** What you flung has struck it. */
  _onMason(e) {
    const g = this.game;
    const c = g.creature;
    if (!c || c.isNull) return;
    const heavy = e.speed * e.kg > 420;
    if (c.bound && typeof c.slam === 'function') c.slam(e.x, e.y, e.z);
    else {
      const s = withdrawFor(g.difficultyKey, 'shot') * (heavy ? 1 : 0.45);
      if (c.frighten(s, 'thrown', e.x, e.z) >= 0) c.hurt(heavy ? 1 : 0.5, 'thrown');
    }
    this._fx('chips', e.x, e.y, e.z, 10);
    this._fx('puff', e.x, e.y, e.z, 5);
    if (typeof g._haptic === 'function') g._haptic('left', 0.7, 90);
  }

  /** What it threw has struck you. */
  _onYou(e) {
    const g = this.game;
    if (!g.hits || g.state !== 'playing' || g.victoryT >= 0) return;
    const k = Math.min(1, (e.speed * e.kg) / 900);
    this._src.x = e.x;
    this._src.y = e.y;
    this._src.z = e.z;
    g.hits.thrown(0.08 + 0.14 * k, k > 0.4, this._src, g.player, g._hitCtx());
  }

  _warn() {
    if (this._told >= 2) return;
    this._told++;
    if (typeof this.game._toast === 'function') this.game._toast('It has picked something up. Move!', 2.2);
  }

  _onBlast(e) {
    if (this.sim) this.sim.blast(e.x, e.y + 0.1, e.z, 7, 15);
  }

  _onShot(e) {
    const s = this.sim;
    if (!s) return;
    const id = s.raycast(e.x, e.y, e.z, e.dx, e.dy, e.dz, Math.min(60, e.dist + 0.3), this._hit);
    if (id >= 0) s.knock(id, this._hit.x, this._hit.y, this._hit.z, e.dx * 34, e.dy * 34 + 8, e.dz * 34);
  }

  /** AT3D.debug.loose */
  debugApi() {
    return {
      state: () => (this.sim ? { ...this.sim.stats, count: this.sim.count, view: this.view ? { ready: this.view.ready, error: this.view.error && String(this.view.error), ...this.view.stats } : null, throw: { ...this.thrower.stats, phase: this.thrower.phase, wait: this.thrower.wait } } : null),
      list: () => (this.sim ? this.sim.list : []),
      throwNow: () => this.thrower && (this.thrower.wait = 0),
      sim: () => this.sim,
    };
  }
}
