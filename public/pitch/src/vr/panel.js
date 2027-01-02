/** PITCH - vr/panel.js: words in the headset: a sheet that stands before you (title, pause, settings), a line that hangs in the air (hints, where you are), a small plate on the wrist. */
import * as THREE from 'three';

const INK = '#ece4d6';
const DIM = '#a89d8b';
const RED = '#c5402c';
const SERIF = "ui-serif, 'Iowan Old Style', Palatino, 'Palatino Linotype', 'Noto Serif', Georgia, serif";
const V = new THREE.Vector3();
const W = new THREE.Vector3();
const M = new THREE.Matrix4();
const E = new THREE.Euler(0, 0, 0, 'YXZ');

export const KEYS = [
  ['Launcher trigger', 'throw the hook, let go'],
  ['Left stick', 'walk; press it to run'],
  ['Right stick', 'turn; up and down the rope'],
  ['Grip, at a wall', 'hold on to rock and climb'],
  ['Torch grip, at the rope', 'haul yourself up'],
  ['A / B', 'jump, up / crouch, down'],
  ['X', 'throw a flare'],
  ['Torch trigger', 'torch on, off; hold it: new battery'],
  ['Y', 'this menu'],
];

function sheet(w, h, scale) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w * scale, h * scale), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
  m.visible = false;
  m.frustumCulled = false;
  return { c, g: c.getContext('2d'), t, m };
}

/** text in lines no wider than w; returns where the next line would stand */
function lines(g, text, x, y, w, lh) {
  let l = '';
  for (const word of text.replace(/<br>/g, ' \n ').replace(/<[^>]+>/g, '').split(' ')) {
    if (word === '\n') {
      g.fillText(l, x, y);
      l = '';
      y += lh;
      continue;
    }
    if (l && g.measureText(`${l} ${word}`).width > w) {
      g.fillText(l, x, y);
      y += lh;
      l = word;
    } else l = l ? `${l} ${word}` : word;
  }
  g.fillText(l, x, y);
  return y + lh;
}

export class Panel {
  constructor(scene) {
    const s = (this.s = sheet(1280, 1100, 0.0014));
    this.o = new THREE.Group();
    this.o.add(s.m);
    s.m.renderOrder = 950;
    s.m.visible = true;
    this.o.visible = false;
    scene.add(this.o);
    const line = (this.line = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.003, 1).translate(0, 0, -0.5), new THREE.MeshBasicMaterial({ color: 0xece4d6, transparent: true, opacity: 0.55, depthTest: false, toneMapped: false })));
    const dot = (this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, toneMapped: false, transparent: true })));
    for (const [m, k] of [[line, 951], [dot, 952]]) {
      m.renderOrder = k;
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
    }
  }

  /** the same cards ui.js shows on a screen */
  card(cfg, eye) {
    this.cfg = cfg;
    this.hot = null;
    this.o.visible = true;
    this.armed = false; // (the trigger that brought you here does not press anything)
    E.setFromQuaternion(eye.quaternion);
    this.o.position.copy(eye.position).add(V.set(0, 0, -1.55).applyEuler(E.set(0, E.y, 0)));
    this.o.position.y = eye.position.y - 0.06;
    this.o.rotation.set(0, E.y, 0);
    this.paint();
  }

  close() {
    this.o.visible = this.line.visible = this.dot.visible = false;
    this.cfg = null;
  }

  paint() {
    const { g, c, t } = this.s;
    const { title, text, buttons = [], settings, keys } = this.cfg;
    this.spots = [];
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(6, 6, 5, .86)';
    g.beginPath();
    g.roundRect(0, 0, c.width, c.height, 26);
    g.fill();
    g.textBaseline = 'alphabetic';
    g.fillStyle = INK;
    g.font = `400 132px ${SERIF}`;
    g.fillText(title, 64, 158);
    let y = 212;
    if (text) {
      g.fillStyle = '#cfc4b2';
      g.font = `400 33px ${SERIF}`;
      y = lines(g, text, 68, y + 6, 1140, 44);
    }
    y += 4;
    let x = 64;
    const button = (label, fn, on, size = 34, pad = 30, h = 74) => {
      g.font = `400 ${size}px ${SERIF}`;
      const w = g.measureText(label).width + pad * 2;
      if (x + w > c.width - 50) {
        x = 64;
        y += h + 14;
      }
      const k = this.spots.length;
      const hot = this.hot === k;
      g.beginPath();
      g.roundRect(x, y, w, h, 12);
      g.fillStyle = on ? (hot ? '#ffffff' : INK) : hot ? 'rgba(236, 228, 214, .22)' : 'rgba(30, 27, 23, .8)';
      g.fill();
      g.lineWidth = hot ? 4 : 2;
      g.strokeStyle = hot ? '#fff' : 'rgba(236, 228, 214, .38)';
      g.stroke();
      g.fillStyle = on ? '#14110d' : INK;
      g.fillText(label, x + pad, y + h / 2 + size * 0.34);
      this.spots.push({ x, y, w, h, fn });
      x += w + 16;
    };
    for (const [label, fn, main] of buttons) button(label, fn, main);
    y += buttons.length ? 104 : 0;
    // (every control begins where the longest name ends)
    g.font = `400 29px ${SERIF}`;
    const from = Math.max(290, ...(settings || []).map((o) => 64 + g.measureText(o.name).width + 28));
    for (const o of settings || []) {
      x = 64;
      g.fillStyle = DIM;
      g.font = `400 29px ${SERIF}`;
      g.fillText(o.name, x, y + 37);
      x = from;
      if (o.values) for (const [v, l] of o.values) button(l, () => (o.set(v), this.paint()), o.get() === v, 27, 20, 54);
      else {
        const k = (o.get() - o.min) / (o.max - o.min);
        const put = (d) => () => (o.set(Math.min(o.max, Math.max(o.min, o.get() + d * (o.max - o.min) * 0.1))), this.paint());
        button('−', put(-1), false, 30, 24, 54);
        g.fillStyle = 'rgba(236, 228, 214, .25)';
        g.fillRect(x + 6, y + 25, 300, 4);
        g.fillStyle = INK;
        g.fillRect(x + 6, y + 23, 300 * k, 8);
        x += 326;
        button('+', put(1), false, 30, 22, 54);
      }
      y += 64;
    }
    if (keys) {
      y += 16;
      for (const [i, [a, b]] of KEYS.entries()) {
        const cx = i % 2 ? 650 : 66;
        g.font = `400 25px ${SERIF}`;
        g.fillStyle = INK;
        g.fillText(a, cx, y + 26);
        const w = g.measureText(a).width;
        g.fillStyle = DIM;
        g.fillText(b, cx + w + 14, y + 26);
        if (i % 2) y += 36;
      }
    }
    t.needsUpdate = true;
  }

  /** point and press, with either hand */
  frame(dt, hands, first) {
    if (!this.cfg) return;
    this.last ||= first;
    for (const h of hands) if (h.live && h.hit(0) && h !== this.last) (this.last = h), (this.armed = false);
    const h = this.last.live ? this.last : hands.find((q) => q.live);
    this.line.visible = !!h;
    this.dot.visible = false;
    if (!h) return;
    if (!h.down(0)) this.armed = true;
    M.copy(this.o.matrixWorld).invert();
    V.copy(h.p).applyMatrix4(M);
    W.set(0, 0, -1).applyQuaternion(h.q).transformDirection(M);
    const t = W.z < -1e-4 ? -V.z / W.z : Infinity;
    let hot = null;
    let len = 0.6;
    if (t > 0 && t < 6) {
      const k = this.s.m.geometry.parameters;
      const x = (V.x + W.x * t) / k.width + 0.5;
      const y = 0.5 - (V.y + W.y * t) / k.height;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        len = t;
        this.dot.visible = true;
        this.dot.position.copy(h.p).addScaledVector(W.set(0, 0, -1).applyQuaternion(h.q), t);
        const px = x * this.s.c.width;
        const py = y * this.s.c.height;
        const i = this.spots.findIndex((s) => px >= s.x && px <= s.x + s.w && py >= s.y && py <= s.y + s.h);
        if (i >= 0) hot = i;
      }
    }
    this.line.position.copy(h.p);
    this.line.quaternion.copy(h.q);
    this.line.scale.set(1, 1, len);
    if (hot !== this.hot) {
      this.hot = hot;
      if (hot != null) h.pulse(0.15, 10);
      this.paint();
    }
    if (hot != null && this.armed && h.hit(0)) {
      h.pulse(0.5, 25);
      this.armed = false;
      const f = this.spots[hot].fn;
      f();
    }
  }
}

/** one line that hangs in the air, low, and comes along slowly; and the name of the place you have come to */
export class Note {
  constructor(scene) {
    this.s = sheet(1400, 520, 0.00082); // (most hints are one line or two, the note in the Lost Camp is six)
    this.o = this.s.m;
    this.o.renderOrder = 940;
    this.o.material.opacity = 0;
    scene.add(this.o);
    this.a = 0;
    this.yaw = 0;
    this.q = [];
  }

  tell(html) {
    this.hint = html;
  }

  say(name, depth) {
    this.place = { name, depth, t: 0 };
    this.key = '';
  }

  paint(key) {
    this.key = key;
    const { g, c, t } = this.s;
    g.clearRect(0, 0, c.width, c.height);
    g.textBaseline = 'alphabetic';
    g.textAlign = 'center';
    g.shadowColor = '#000';
    g.shadowBlur = 16;
    if (this.place) {
      g.font = `400 92px ${SERIF}`;
      g.fillStyle = INK;
      g.fillText(this.place.name, 700, 130);
      g.font = `400 42px ${SERIF}`;
      g.fillStyle = DIM;
      g.fillText(`${this.place.depth} m down`, 700, 200);
    } else {
      // keys in frames, the words between them as they come
      g.textAlign = 'left';
      g.font = `400 42px ${SERIF}`;
      const bits = [];
      for (const [i, part] of key.split(/<\/?kbd>/).entries()) for (const w of i % 2 ? [part] : part.replaceAll('<br>', ' <br> ').trim().split(/ +/)) if (w) bits.push({ w, k: i % 2, n: g.measureText(w).width + (i % 2 ? 28 : 0) });
      const rows = [[]];
      let x = 0;
      for (const b of bits) {
        if (b.w === '<br>') {
          rows.push([]);
          x = 0;
          continue;
        }
        const tight = /^[.,:;]/.test(b.w);
        if (x + b.n > 1240 && !tight) {
          rows.push([]);
          x = 0;
        }
        rows.at(-1).push(b);
        b.x = x - (tight ? 12 : 0);
        x = b.x + b.n + 12;
      }
      g.fillStyle = 'rgba(6, 6, 5, .62)';
      g.shadowBlur = 0;
      const wide = Math.max(...rows.map((r) => (r.length ? r.at(-1).x + r.at(-1).n : 0))) + 64;
      g.beginPath();
      g.roundRect(700 - wide / 2, 40, wide, rows.length * 62 + 34, 18);
      g.fill();
      rows.forEach((r, j) => {
        const w = r.length ? r.at(-1).x + r.at(-1).n : 0;
        for (const b of r) {
          const bx = 700 - w / 2 + b.x;
          const by = 102 + j * 62;
          if (b.k) {
            g.strokeStyle = 'rgba(236, 228, 214, .6)';
            g.lineWidth = 2;
            g.beginPath();
            g.roundRect(bx, by - 40, b.n, 54, 9);
            g.stroke();
          }
          g.fillStyle = INK;
          g.fillText(b.w, bx + (b.k ? 14 : 0), by);
        }
      });
    }
    t.needsUpdate = true;
  }

  frame(dt, eye) {
    if (this.place && (this.place.t += dt) > 4.5) this.place = null;
    const key = this.place ? `#${this.place.name}` : this.hint || '';
    // fade out, change, fade in
    const fits = key === this.key;
    const want = fits && key && !(this.place && this.place.t > 3.9) ? 1 : 0;
    this.a += Math.max(-dt * 3.5, Math.min(dt * 2.2, want - this.a));
    if (!fits && this.a <= 0.01) this.paint(key);
    this.o.visible = this.a > 0.01;
    this.o.material.opacity = this.a;
    E.setFromQuaternion(eye.quaternion);
    const d = Math.atan2(Math.sin(E.y - this.yaw), Math.cos(E.y - this.yaw));
    const far = Math.max(0, Math.abs(d) - 0.3);
    this.yaw = this.a <= 0.02 ? E.y : this.yaw + Math.sign(d) * far * (1 - Math.exp(-dt * 5));
    this.o.position.copy(eye.position).add(V.set(0, this.place ? 0.03 : -0.59, -1.45).applyAxisAngle(W.set(0, 1, 0), this.yaw));
    this.o.rotation.set(this.place ? 0 : -0.3, this.yaw, 0, 'YXZ');
  }
}

/** how deep, how many flares, how much is left of you and of your grip: on the launcher's back */
export class Wrist {
  constructor() {
    this.s = sheet(256, 176, 0.00032);
    this.o = this.s.m;
    this.o.material.depthTest = true;
    this.o.material.transparent = false;
    this.o.renderOrder = 1;
    this.o.visible = true;
    this.o.position.set(0, 0.062, 0.085);
    this.o.rotation.x = -0.95;
    this.t = 0;
    this.key = '';
  }

  show(p, depth, flares, dt, cell) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.15;
    const key = `${Math.max(0, Math.round(depth))}|${flares}|${Math.round(p.health / 4)}|${Math.round((p.wind / 9) * 24)}|${cell ? `${Math.ceil(cell.cell * 24)}${cell.spares.map((c) => Math.ceil(c * 4)).join('')}${cell.changing > 0}` : ''}`;
    if (key === this.key) return;
    this.key = key;
    const { g, t } = this.s;
    g.fillStyle = '#0b0a08';
    g.fillRect(0, 0, 256, 176);
    g.strokeStyle = '#3a342a';
    g.lineWidth = 6;
    g.strokeRect(3, 3, 250, 170);
    g.fillStyle = INK;
    g.font = `400 78px ${SERIF}`;
    g.textAlign = 'right';
    g.fillText(key.split('|')[0], 168, 84);
    g.font = `400 34px ${SERIF}`;
    g.textAlign = 'left';
    g.fillStyle = DIM;
    g.fillText('m', 176, 84);
    for (let i = 0; i < flares; i++) {
      g.fillStyle = '#ffb08a';
      g.fillRect(216, 24 + i * 14, 20, 4);
      g.fillStyle = '#a5281a';
      g.fillRect(216, 28 + i * 14, 20, 5);
    }
    const bar = (y, k, c) => {
      g.fillStyle = '#2a251e';
      g.fillRect(20, y, 216, 14);
      g.fillStyle = c;
      g.fillRect(20, y, 216 * Math.max(0, Math.min(1, k)), 14);
    };
    bar(126, p.health / 100, RED);
    bar(148, p.wind / 9, p.wind < 2.7 ? RED : INK);
    if (cell) {
      // the torch's battery, and the ones in your pocket
      const k = cell.changing > 0 ? 0 : cell.cell;
      const c = k < 0.25 ? RED : INK;
      g.strokeStyle = c;
      g.lineWidth = 2.5;
      g.strokeRect(21, 99, 62, 17);
      g.fillStyle = c;
      g.fillRect(85, 104, 4, 7);
      g.fillRect(24, 102, 56 * k, 11);
      cell.spares.forEach((v, i) => {
        g.fillStyle = '#2a251e';
        g.fillRect(100 + i * 15, 99, 9, 17);
        g.fillStyle = DIM;
        g.fillRect(100 + i * 15, 116 - 17 * v, 9, 17 * v);
      });
    }
    t.needsUpdate = true;
  }
}
