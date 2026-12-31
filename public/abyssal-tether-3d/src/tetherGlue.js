/* THE LANTERN — tetherGlue.js
 * TETHERS.md: everything game.js needs for the tethers, in one module (the weaponGlue / chaseGlue pattern).
 *
 *   const tg = new TetherGlue(game)   once: `game.ties` (its `.sim` is this world's Tethers3D)
 *   tg.input(dt, intent)              once per live run frame: press = the first end, held = pointing, release = the second end; cut; haul
 *   tg.step(dt)                       once per run frame, BEFORE the Mason's update: ropes pull, hold, tear
 *   tg.update(dt)                     once per frame in the views: the ropes, the hooks, the mark (render/tethersView.js), the gauge under the crosshair
 *
 * The left gun shoots them (VR: the left controller's own aim; desktop / touch: the middle of the view). A holstered gun is drawn by the press.
 * No allocation per frame.
 */
import { Tethers3D, TETHER } from './sim/tethers3d.js';
import { registerTetherSfx } from './audio/tetherSfx.js';

const _ray = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 };

/** `?ties=off` leaves them out (the route bots / e2e). */
export function tiesOff() {
  try {
    return typeof location !== 'undefined' && /[?&]ties=off/.test(location.search || '');
  } catch {
    return false;
  }
}

export class TetherGlue {
  constructor(game) {
    this.game = game;
    this.sim = null;
    this.view = null;
    this._bus = null;
    this._sfx = false;
    this._viewTried = false;
    this._reel = false;
    this._reelHold = false; // debug
    this._ratchet = 0;
    this._told = 0; // the first-time words
    this._refT = 0;
    this._hud = null;
    this._hudKey = '';
    const bus = game && game.bus;
    if (bus && typeof bus.on === 'function') {
      bus.on('game:start', () => this._clear());
      bus.on('game:respawn', () => this._clear());
      bus.on('game:warp', () => this._clear());
      bus.on('tether:fire', () => this._haptic(0.55, 45));
      bus.on('tether:miss', () => this._haptic(0.2, 30));
      bus.on('tether:cut', () => this._haptic(0.35, 40));
      bus.on('tether:tie', (e) => this._onTie(e));
      bus.on('tether:snare', () => this._words('The rope caught it. Reel, or run.', 2.4));
      bus.on('tether:strain', (e) => this._haptic(0.12 + 0.3 * (1 - Math.min(1, e.left / TETHER.holdMax)), 60));
      bus.on('tether:slam', () => this._onSlam());
      bus.on('tether:break', (e) => this._onBreak(e));
      bus.on('tether:refuse', (e) => this._onRefuse(e));
      bus.on('chase:start', () => this._teach());
    }
  }

  on() {
    return !tiesOff();
  }

  _ensure() {
    const g = this.game;
    if (!g || !g.level) return null;
    const bus = g._runBus || g.bus;
    if (this._bus !== bus) {
      this._bus = bus;
      this.sim = new Tethers3D(bus);
    }
    const s = this.sim;
    s.enabled = this.on();
    s.level = g.level;
    s.creature = g.creature && !g.creature.isNull ? g.creature : null;
    s.loose = g.loose && g.loose.sim ? g.loose.sim : null;
    return s;
  }

  _clear() {
    if (this.sim) this.sim.reset();
    this._reel = false;
  }

  _haptic(k, ms) {
    const g = this.game;
    if (g && typeof g._haptic === 'function' && g.state === 'playing') g._haptic('left', k, ms);
  }

  _words(text, s) {
    const g = this.game;
    if (g && typeof g._toast === 'function') g._toast(text, s);
  }

  /** The first time it hunts you: how to tie it down. */
  _teach() {
    const g = this.game;
    if (this._told >= 2 || !this.on() || (this.sim && this.sim.stats.tied > 0)) return;
    this._told++;
    const how = g.xrActive ? 'Hold X at it, point at a wall, let go: tie it down' : g.input && g.input.touch && g.input.touch.active ? 'Hold TETHER at it, drag to a wall, let go: tie it down' : 'Hold Z at it, look at a wall, let go: tie it down';
    this._words(how, 4.5);
  }

  _ray(intent) {
    const h = intent && intent.hands;
    const a = h ? (h.left && h.left.aim) || (h.right && h.right.aim) : null;
    if (!a) return null;
    _ray.ox = a.ox;
    _ray.oy = a.oy;
    _ray.oz = a.oz;
    const l = Math.sqrt(a.dx * a.dx + a.dy * a.dy + a.dz * a.dz) || 1;
    _ray.dx = a.dx / l;
    _ray.dy = a.dy / l;
    _ray.dz = a.dz / l;
    return _ray;
  }

  input(dt, intent) {
    const s = this._ensure();
    const it = intent && intent.tether;
    if (!s || !it) return;
    const g = this.game;
    if (this._refT > 0) this._refT -= dt;
    const bag = g.bag;
    const applying = !!(bag && bag.applying && bag.applying.active);
    const vr = intent.bag ? intent.bag.vr : null;
    const bagHas = applying || !!(vr && vr.open); // that button is the bag's now
    const ctx = typeof g._knockerCtx === 'function' ? g._knockerCtx() : null;
    const busy = !!(ctx && (ctx.dead || ctx.busy));
    const desk = !g.xrActive && intent.bag && intent.bag.cancel && !applying; // X on the keyboard
    if ((it.cut || desk) && !bagHas) s.cut();
    if (busy || bagHas) {
      s.drop();
      this._reel = false;
      return;
    }
    const ray = this._ray(intent);
    if (it.pressed && ray) {
      this._draw();
      s.press(ray);
    }
    if (s.aiming) {
      const h = g.holster;
      if (h) h._idle[0] = 0;
      if (ray) s.aim(ray);
      if (it.released || !it.held) s.release(ray || undefined);
    }
    this._reel = !!it.reel;
  }

  _draw() {
    const h = this.game.holster;
    if (h && h.enabled && !h.out[0]) h.draw(0);
  }

  step(dt) {
    const g = this.game;
    const s = this._ensure();
    if (!s) return;
    const p = g.player;
    if (g.state !== 'playing' || !p || !p.alive) {
      if (s.aiming) s.drop();
      this._reel = false;
      if (g.state !== 'playing' && g.state !== 'dead') return;
    }
    s.update(dt, this._reel || this._reelHold);
    if (g.input) g.input.tethersOut = s.count;
    if (s.reeling) {
      this._ratchet -= dt;
      if (this._ratchet <= 0) {
        this._ratchet = 0.13;
        s._emit('tether:ratchet', _ratchetEv);
      }
    } else this._ratchet = 0;
  }

  update(dt) {
    const g = this.game;
    if (!g) return;
    if (!this._sfx && g.audio) this._sfx = registerTetherSfx(g.audio) || g.audio.registerSfx === undefined;
    if (!this.view && !this._viewTried && g.renderer && g.renderer.scene && g.modules && g.modules.tethersView) {
      this._viewTried = true;
      try {
        this.view = new g.modules.tethersView.TethersView(g);
      } catch (err) {
        if (typeof g._fault === 'function') g._fault('tethersView', err);
        this.view = null;
      }
    }
    if (this.view && this.sim) this.view.update(dt, g, this.sim);
    this._gauge();
  }

  // ---- the gauge under the crosshair (flat screens; in a headset the lamps on the left gun say the same: tethersView.js) ---------------

  _gauge() {
    const g = this.game;
    const s = this.sim;
    if (typeof document === 'undefined') return;
    const live = !!s && this.on() && !g.xrActive && g.state === 'playing' && (s.count > 0 || s.aiming || s.wait > 0);
    if (!this._hud) {
      if (!live) return;
      const root = document.querySelector('.at3d-ui') || document.body;
      if (!document.getElementById('at3d-ties-style')) {
        const st = document.createElement('style');
        st.id = 'at3d-ties-style';
        st.textContent = `.ties{position:absolute;left:50%;top:calc(50% + 30px);transform:translateX(-50%);display:flex;gap:7px;pointer-events:none;filter:drop-shadow(0 0 3px #000)}
.ties[hidden]{display:none}
.ties i{width:15px;height:15px;border-radius:50%;background:conic-gradient(var(--c,#8fc1b4) calc(var(--k,1)*360deg),rgba(20,18,16,.75) 0);-webkit-mask:radial-gradient(circle,#0000 4px,#000 4.6px);mask:radial-gradient(circle,#0000 4px,#000 4.6px)}
.ties i.low{animation:tiesLow .28s steps(2) infinite}@keyframes tiesLow{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.ties i.low{animation:none}}`;
        document.head.appendChild(st);
      }
      const box = document.createElement('div');
      box.className = 'ties';
      box.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < TETHER.max; i++) box.appendChild(document.createElement('i'));
      root.appendChild(box);
      this._hud = box;
    }
    if (this._hud.hidden !== !live) this._hud.hidden = !live;
    if (!live) return;
    let key = '';
    for (let i = 0; i < TETHER.max; i++) key += this.lamp(i, _lamp).key;
    if (key === this._hudKey) return;
    this._hudKey = key;
    for (let i = 0; i < TETHER.max; i++) {
      const l = this.lamp(i, _lamp);
      const el = this._hud.children[i];
      el.style.setProperty('--k', String(l.k));
      el.style.setProperty('--c', l.css);
      el.classList.toggle('low', l.low);
    }
  }

  /** What tether i's lamp shows: { k 0..1, kind 0 ready 1 out 2 holds the Mason 3 waiting, css, low, key }. */
  lamp(i, out) {
    const s = this.sim;
    const t = s ? s.list[i] : null;
    out.low = false;
    if (t && t.on) {
      const holds = t.bond.on && t.dur > 0;
      out.kind = holds ? 2 : 1;
      out.k = holds ? Math.ceil((Math.max(0, t.hold) / t.dur) * 40) / 40 : 1;
      out.low = holds && t.hold < 1.5;
    } else if (s && s.wait > 0) {
      out.kind = 3;
      out.k = Math.floor((1 - s.wait / s.waitOf) * 24) / 24;
    } else {
      out.kind = 0;
      out.k = 1;
    }
    out.css = LAMP_CSS[out.kind];
    out.key = `${out.kind}${out.k}${out.low ? '!' : ''}|`;
    return out;
  }

  // ---- the bus ----------------------------------------------------------------------------------------------------------------

  _onTie(e) {
    this._haptic(0.7, 60);
    if (e.mason && this._told < 3) {
      this._told = 3;
      const g = this.game;
      const how = g.xrActive ? 'Hold Y to haul, X twice to cut' : g.input && g.input.touch && g.input.touch.active ? 'REEL hauls, CUT lets go' : 'Tab hauls, X cuts';
      this._words(`It is held. Not for long. ${how}`, 3.6);
    }
  }

  _onSlam() {
    this._haptic(1, 160); // (no camera shake, ever: the hands, the boom and the dust say it)
  }

  _onBreak(e) {
    this._haptic(0.9, 130);
    if (e.shrug) this._words('It shrugs the rope off', 1.8);
  }

  _onRefuse(e) {
    this._haptic(0.12, 20);
    if (e.reason === 'full' && this._refT <= 0) {
      this._refT = 3;
      const g = this.game;
      this._words(g.xrActive ? 'All three are out. X twice cuts them' : 'All three are out. Cut them first', 1.8);
    }
  }

  debugApi() {
    return {
      state: () => (this.sim ? this.sim.debugState() : null),
      /** Ties the Mason (its block `link`) to the stone in direction (dx, dy, dz) from it, or to the nearest one. */
      tie: (link = 0, dx = 0, dy = 0, dz = 0) => {
        const s = this._ensure();
        const c = s && s._creature();
        if (!c) return null;
        s.wait = 0;
        const f = s.first;
        f.kind = 'mason';
        f.link = link;
        s._track(f);
        s.aiming = true;
        s.aimT = 0;
        const l = Math.hypot(dx, dy, dz);
        const r = { ox: f.x, oy: f.y, oz: f.z, dx: l ? dx / l : 0, dy: l ? dy / l : 0, dz: l ? dz / l : 0 };
        if (!l) return s.release({ ox: f.x, oy: f.y + 1, oz: f.z, dx: 0, dy: -1, dz: 0 });
        r.ox += r.dx * 2;
        r.oy += r.dy * 2;
        r.oz += r.dz * 2;
        return s.release(r);
      },
      reel: (on) => (this._reelHold = !!on),
      cut: () => (this.sim ? this.sim.cut() : 0),
    };
  }
}

const _ratchetEv = {};
const _lamp = { k: 1, kind: 0, css: '', low: false, key: '' };
const LAMP_CSS = Object.freeze(['#8fc1b4', '#e8dcc0', '#ff5a2c', '#8a7a60']);
/** The lamps' colours in linear light (render/tethersView.js). */
export const LAMP_RGB = Object.freeze([
  [0.16, 0.72, 0.55],
  [0.9, 0.75, 0.5],
  [2.4, 0.28, 0.06],
  [0.2, 0.15, 0.08],
]);
