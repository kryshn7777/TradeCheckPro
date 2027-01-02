/** PITCH - ui.js: the few words and marks on the screen. */
const $ = (tag, cls, html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.innerHTML = html;
  return e;
};

const KEYS = [
  ['W A S D', 'walk'], ['Mouse', 'look'], ['Shift', 'run'], ['Left click', 'throw the hook, let go; hold: throw it further'], ['Space', 'jump, pull up the rope'], ['C', 'crouch, let out rope'],
  ['Hold right click', 'hold on to rock and climb'], ['E', 'take what lies there'], ['F', 'torch on, off'], ['R / T', 'new battery for the torch / the suit'], ['G', 'throw a flare'], ['Esc', 'pause'],
];
const TOUCH = [['Left thumb', 'walk'], ['Right thumb', 'look'], ['Hook', 'throw the hook, let go; hold: throw it further'], ['Up', 'jump, pull up the rope'], ['Down', 'crouch, let out rope'], ['Hold', 'hold on to rock and climb, take what lies there'], ['Flare', 'throw a flare']];

/** how high an upper (1) or a lower (-1) lid stands, k: 0 shut .. 1 wide open */
const lid = (k, s) => (k < 0.02 ? 19 : 15 - s * (1 + 25 * k)).toFixed(1);

export class UI {
  constructor(root) {
    this.root = root;
    this.hud = $('div', 'hud');
    this.dot = $('div', 'dot');
    this.arc = $('div', 'arc', '<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18"/></svg>');
    this.ring = this.arc.querySelector('circle');
    // how hard the launcher is pulled, and (the small mark) how hard it has to be for what you aim at
    this.pull = $('div', 'pull', '<svg viewBox="0 0 64 64"><circle class="u" cx="32" cy="32" r="27"/><circle class="t" cx="32" cy="32" r="27"/><circle class="k" cx="32" cy="32" r="27"/><path d="M32 1.5v7"/></svg>');
    this.pulled = this.pull.querySelector('.k');
    this.need = this.pull.querySelector('path');
    // how much it has noticed: an eye that opens
    this.look = $('div', 'eye', '<i></i><svg viewBox="0 0 64 30"><defs><clipPath id="lids"><path/></clipPath></defs><g clip-path="url(#lids)"><circle class="iris" cx="32" cy="15" r="8.5"/><path class="slit" d="M32 7.5v15"/></g><path class="lid"/><path class="lid"/></svg><i></i>');
    this.lids = this.look.querySelectorAll('.lid');
    this.gap = this.look.querySelector('clipPath path');
    // how you look to it
    this.warm = $('div', 'heat', '<canvas width="92" height="116"></canvas><b>HEAT LOSS <span></span></b>');
    this.depth = $('div', 'depth', '<b>0</b> m');
    this.flares = $('div', 'flares');
    this.place = $('div', 'place');
    this.hint = $('div', 'hint');
    this.life = $('div', 'life', '<i></i>');
    this.cell = $('div', 'cell', '<b><i></i></b><em>Torch</em><span></span>');
    this.suit = $('div', 'cell suit', '<b><i></i></b><em>Suit</em><span></span>');
    this.rec = $('div', 'rec', '<i></i>REC <b>00:00:00</b><span>CHEST CAM 04</span>');
    this.hud.append(this.rec, this.dot, this.arc, this.pull, this.look, this.warm, this.life, this.depth, this.flares, this.cell, this.suit, this.place, this.hint);
    this.touch = $(
      'div', 'touch',
      `<div class="stick"><i></i></div>
       <button data-b="pause" class="b p" aria-label="Pause">II</button><button data-b="lamp" class="b s l1">Torch</button><button data-b="cell" class="b s l6">Battery</button><button data-b="suit" class="b s l7">Suit</button><button data-b="flare" class="b s l2">Flare</button>
       <button data-b="grip" class="b l3">Hold</button><button data-b="hook" class="b big">Hook</button><button data-b="jump" class="b l4">Up</button><button data-b="down" class="b l5">Down</button>`,
    );
    this.knob = this.touch.querySelector('.stick');
    this.menu = $('div', 'menu');
    this.black = $('div', 'black');
    root.append(this.hud, this.touch, this.menu, this.black);
    this.hintQ = '';
    this.also = null; // a headset shows the same (main.js)
  }

  /** dark (asleep, dead) or white (out) over everything */
  veil(on, white = false, quick = false) {
    this.black.classList.toggle('quick', on && quick);
    this.black.classList.toggle('white', on && white);
    this.black.classList.toggle('on', on);
    this.also?.veil(on, white, quick);
  }

  setKind(k) {
    if (this.kind === k) return;
    this.kind = k;
    document.body.classList.toggle('is-touch', k === 'touch');
  }

  stick(x, y, a, b) {
    this.knob.style.opacity = x == null ? 0 : 1;
    if (x == null) return;
    this.knob.style.transform = `translate(${x}px, ${y}px)`;
    this.knob.firstChild.style.transform = `translate(${a * 34}px, ${b * 34}px)`;
  }

  loading(k) {
    if (!this.bar) {
      this.menu.innerHTML = '<div class="card"><h1>Pitch</h1><div class="load"><i></i></div><p class="sub">Loading the cave</p></div>';
      this.bar = this.menu.querySelector('.load i');
      this.menu.classList.add('on');
    }
    this.bar.style.transform = `scaleX(${k})`;
  }

  keys() {
    return `<dl>${(this.kind === 'touch' ? TOUCH : KEYS).map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>`;
  }

  /** the title, the pause and the ends share one card: { title, text, buttons: [[label, fn, main?]], keys, settings } */
  card(cfg) {
    const { title, text = '', buttons, keys, settings, veil = true } = cfg;
    this.also?.card(cfg);
    this.bar = null;
    this.menu.innerHTML = `<div class="card"><h1>${title}</h1>${text ? `<p class="sub">${text}</p>` : ''}<div class="btns"></div>${settings ? '<div class="set"></div>' : ''}${keys ? this.keys() : ''}</div>`;
    const box = this.menu.querySelector('.btns');
    for (const [label, fn, main] of buttons) {
      const b = $('button', main ? 'main' : '', label);
      b.addEventListener('click', fn);
      box.append(b);
    }
    const s = this.menu.querySelector('.set');
    for (const o of settings || []) {
      const r = $('div', 'opt', `<span>${o.name}</span>`);
      if (o.values) {
        for (const [v, l] of o.values) {
          const b = $('button', o.get() === v ? 'on' : '', l);
          b.addEventListener('click', () => {
            o.set(v);
            for (const c of r.querySelectorAll('button')) c.classList.toggle('on', c === b);
          });
          r.append(b);
        }
      } else {
        const i = $('input');
        Object.assign(i, { type: 'range', min: o.min, max: o.max, step: 0.05, value: o.get() });
        i.setAttribute('aria-label', o.name);
        i.addEventListener('input', () => o.set(+i.value));
        r.append(i);
      }
      s.append(r);
    }
    this.menu.classList.toggle('veil', veil);
    this.menu.classList.add('on');
    this.hud.classList.remove('on');
    this.touch.classList.remove('on');
    if (this.kind !== 'touch') box.querySelector('.main')?.focus({ preventScroll: true });
  }

  /** no marks and numbers: only what you see */
  alone(on) {
    this.bare = on;
    this.hud.classList.toggle('on', !on);
  }

  play() {
    this.also?.play();
    this.menu.classList.remove('on');
    this.hud.classList.toggle('on', !this.bare);
    this.touch.classList.add('on');
  }

  say(room, depth) {
    this.also?.say(room, depth);
    this.place.innerHTML = `<b>${room}</b><span>${depth} m down</span>`;
    this.place.classList.remove('on');
    void this.place.offsetWidth;
    this.place.classList.add('on');
  }

  tell(text) {
    if (text === this.hintQ) return;
    this.hintQ = text;
    this.also?.tell(text);
    if (text) this.hint.innerHTML = text;
    this.hint.classList.toggle('on', !!text);
  }

  /** k: 0..1, how much it has noticed; on: is it there at all; sees: it has you */
  eye(k, on, sees) {
    this.also?.eye(k, on, sees);
    const q = Math.round(k * 50) / 50;
    const key = `${q}|${on}|${sees}`;
    if (key === this.eyeQ) return;
    this.eyeQ = key;
    const o = this.look;
    o.classList.toggle('on', on || q > 0);
    o.classList.toggle('sees', !!sees);
    o.style.setProperty('--k', q);
    o.style.setProperty('--c', q >= 0.98 ? '#e03a26' : q > 0.48 ? '#e8a23c' : '#ece4d6');
    const [a, b] = [lid(q, 1), lid(q, -1)];
    this.lids[0].setAttribute('d', `M2 15 Q32 ${a} 62 15`);
    this.lids[1].setAttribute('d', `M2 15 Q32 ${b} 62 15`);
    this.gap.setAttribute('d', `M2 15 Q32 ${a} 62 15 Q32 ${b} 2 15 Z`);
  }

  /** c: the picture (suit.js); k: 0..1 how much of your warmth gets out */
  heat(c, on, k) {
    this.also?.heat(c, on, k);
    this.warm.classList.toggle('on', on);
    if (!on) return;
    this.warm.firstChild.getContext('2d').drawImage(c, 0, 0);
    const n = `${Math.round(k * 100)} %`;
    if (n !== this.heatQ) this.warm.querySelector('span').textContent = this.heatQ = n;
  }

  /** the marks a body camera leaves on its picture (bodycam.js) */
  film(on) {
    this.rec.classList.toggle('on', on);
    if (!on) this.dot.style.transform = this.arc.style.transform = this.pull.style.transform = '';
  }

  /** t: s since it was switched on; at: where you aim, from the middle of the picture, in heights of it */
  filmed(t, at) {
    const n = Math.floor(t);
    if (n !== this.recT) {
      this.recT = n;
      this.rec.querySelector('b').textContent = [n / 3600, (n / 60) % 60, n % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');
    }
    this.dot.style.transform = this.arc.style.transform = this.pull.style.transform = `translate(${(at[0] * innerHeight).toFixed(1)}px, ${(-at[1] * innerHeight).toFixed(1)}px)`;
  }

  /** cell: battery.js, suit: suit.js */
  frame(p, aim, depth, flares, cell, suit) {
    const k = p.power;
    const in_ = !!aim && aim.need <= (k ?? 0) + 1e-3;
    this.dot.classList.toggle('reach', in_ && !p.rope);
    this.dot.classList.toggle('far', !!aim && !in_ && !p.rope);
    this.pull.classList.toggle('on', k !== null && k > 0);
    this.pull.classList.toggle('full', k === 1);
    if (k !== null) {
      this.pulled.style.strokeDashoffset = 169.6 * (1 - k);
      this.need.style.opacity = aim && aim.need > 0.01 ? 1 : 0;
      if (aim) this.need.setAttribute('transform', `rotate(${(aim.need * 360).toFixed(0)} 32 32)`);
    }
    this.dot.classList.toggle('roped', !!p.rope);
    const w = p.wind / 9;
    this.arc.classList.toggle('on', w < 0.98);
    this.arc.classList.toggle('low', w < 0.3);
    this.ring.style.strokeDashoffset = 113 * (1 - w);
    this.life.classList.toggle('on', p.health < 99);
    this.life.firstChild.style.transform = `scaleX(${p.health / 100})`;
    const d = Math.max(0, Math.round(depth));
    if (d !== this.d) this.depth.firstChild.textContent = this.d = d;
    if (flares !== this.f) {
      this.f = flares;
      this.flares.innerHTML = '<i></i>'.repeat(flares);
    }
    if (!cell) return;
    this.battery(this.cell, cell);
    this.battery(this.suit, suit);
    this.touch.classList.toggle('need', cell.cell < 0.45 && cell.could);
    this.touch.classList.toggle('cold', suit.cell < 0.45 && suit.could);
  }

  /** what is left in it, and what is in your pocket */
  battery(o, cell) {
    const key = `${Math.ceil(cell.cell * 40)}|${cell.spares.map((c) => Math.ceil(c * 4)).sort().join('')}|${cell.changing > 0 ? 1 : 0}|${cell.could ? 1 : 0}`;
    if (key === o.key) return;
    o.key = key;
    o.firstChild.firstChild.style.transform = `scaleX(${cell.changing > 0 ? 0 : cell.cell})`;
    o.lastChild.innerHTML = cell.spares.map((c) => `<s style="--k:${c.toFixed(2)}"></s>`).join('');
    o.classList.toggle('low', cell.cell < 0.25);
  }
}
