/* THE LANTERN — oozeGlue.js
 * MASON_BLOOD.md: the blood that runs from the Mason's mouth, for game.js: sim/masonOoze.js (what it does) with the rig's own lower jaw
 * (render/masonRigView.js: mouthPoints), render/oozeView.js (how it looks), the drip's sound (audio/oozeSfx.js) and the drop that lands on you.
 *
 *   const og = new OozeGlue(game)   once: `game.ooze`      og.update(dt)   once a frame, after the creature's view
 * `?ooze=off` leaves it out.
 */
import { MasonOoze, OOZE } from './sim/masonOoze.js';
import { registerOozeSfx } from './audio/oozeSfx.js';

export class OozeGlue {
  constructor(game) {
    this.game = game;
    this.off = typeof location !== 'undefined' && /[?&]ooze=off/.test(location.search || '');
    this.sim = new MasonOoze(game.bus);
    this.view = null;
    this._View = null; // render/oozeView.js, fetched once a run has begun (the first picture does not wait for it)
    this._asked = false;
    this._sfx = false;
    this._mouth = new Float32Array(OOZE.strands * 3);
    this._ctx = { on: false, mouth: this._mouth, out: [0, 0, 1], open: 0, deep: 0, mode: '', level: null, player: null };
    this._hurt = 0;
    const bus = game.bus;
    if (bus && typeof bus.on === 'function') {
      bus.on('game:start', () => this.sim.reset());
      bus.on('game:warp', () => this.sim.reset());
      bus.on('creature:hurt', () => (this._hurt = 0.45));
      bus.on('creature:slam', () => (this._hurt = 0.7));
      bus.on('mason:drip:you', (e) => this._onYou(e));
    }
  }

  _onYou() {
    const g = this.game;
    if (g.state !== 'playing' || typeof g._haptic !== 'function') return;
    g._haptic('left', 0.22, 45);
    g._haptic('right', 0.22, 45);
  }

  update(dt) {
    const g = this.game;
    if (this.off || !g.renderer || !g.level) return;
    if (!this._sfx && g.audio && registerOozeSfx(g.audio)) this._sfx = true;
    const c = g.creature;
    const v = g.creatureView;
    const K = this._ctx;
    const run = g.state === 'playing' || g.state === 'dead';
    if (!run) return;
    if (!this._asked) {
      this._asked = true;
      import('./render/oozeView.js').then((m) => (this._View = m.OozeView), () => (this._asked = false));
    }
    const seen = c && !c.isNull && !c.v && c.active && (c.inPlay || c.sighting) && v && typeof v.mouthPoints === 'function' && c.distance < OOZE.range;
    K.on = !!seen && v.mouthPoints(this._mouth, K.out);
    K.level = g.level;
    K.player = g.player;
    if (this._hurt > 0) this._hurt -= dt;
    if (K.on) {
      const m = c.pattern ? c.pattern.mode : '';
      K.deep = c.deep || 0;
      K.open = v.maw ? v.maw.gape : 0;
      K.mode = this._hurt > 0 ? 'hurt' : c.attack && c.attack.sp === 'strike' ? 'strike' : m === 'above' || m === 'face' || m === 'climb' ? 'above' : '';
      if (!this.view && this._View) {
        this.view = new this._View(g.renderer.scene, this.sim);
        this.view.load();
      }
    }
    this.sim.update(dt, K);
    if (this.view) this.view.update();
  }
}
