/**
 * PITCH - spares.js: the batteries others left behind. For the torch: three cells under a strip of tape, a white marker light clipped on that still blinks. For the suit: a flat
 * orange pack with a green one. Where they lie, how they look, and which of them a hand can get at.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lampU } from './dressing.js';
import { SPOTS, few, suits } from './places.js';

const R = 0.0195; // a cell
const LONG = 0.072;
const BIG = { torch: 1.45, suit: 1.7 }; // (larger than life: they have to be found)
const LIFT = { torch: -0.002, suit: 0.018 }; // (the flat one would be lost among the gravel)
const SEEN = 38; // m
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const KINDS = ['torch', 'suit'];
const LIGHT = { torch: [1, 0.93, 0.8], suit: [0.25, 1, 0.45] }; // what blinks on them
const TOP = { torch: 2 * R + 0.014, suit: 0.0385 }; // ... and how high up
export const ARM = 2.15; // m from your eye: what you can bend down to
const HAND = 0.26; // m round a hand in a headset
const POINT = 1.35; // m: ... and what it can have by pointing at it, without kneeling on your own floor

/** how brightly its marker light shines at a time: two short flashes, a long wait */
export const blink = (t, k) => {
  const p = (((t + k * 0.77) % 2.4) + 2.4) % 2.4;
  const one = (a) => (p < a ? 0 : Math.exp(-(p - a) * 16));
  return Math.min(1, one(0) * (p < 0.24 ? 1 : 0) + one(0.24));
};

/** paper, steel, tape: one small picture for all of it, and one for how rough it is */
function skin() {
  const c = document.createElement('canvas');
  const d = document.createElement('canvas');
  [c.width, c.height] = [d.width, d.height] = [512, 256];
  const g = c.getContext('2d');
  const q = d.getContext('2d'); // green: rough, blue: metal
  const box = (x, y, w, h, col, rough, metal) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
    q.fillStyle = `rgb(0 ${Math.round(rough * 255)} ${Math.round(metal * 255)})`;
    q.fillRect(x, y, w, h);
  };
  let s = 7;
  const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  // the label goes once round the cell (x), from its foot to its head (y down)
  box(0, 0, 360, 256, '#17181a', 0.42, 0);
  box(0, 0, 360, 70, '#8a4a1e', 0.34, 0.55);
  box(0, 66, 360, 5, '#c9b27a', 0.4, 0.4);
  box(0, 236, 360, 5, '#6f6a5c', 0.5, 0.2);
  g.fillStyle = '#d8d2c2';
  for (const x of [20, 200]) {
    g.font = '700 54px Arial, sans-serif';
    g.fillText('1,5 V', x, 142);
    g.font = '400 19px Arial, sans-serif';
    g.fillText('ALKALINE  LR20  D', x, 174);
    g.font = '400 11px Arial, sans-serif';
    g.fillText('do not recharge, do not open, do not', x, 200);
    g.fillText('throw into fire. use before 03-2029', x, 214);
    g.font = '700 44px Arial, sans-serif';
    g.fillText('+', x + 118, 50);
  }
  box(368, 0, 56, 256, '#8d8c88', 0.34, 1); // steel
  box(432, 0, 80, 256, '#1c1d1f', 0.72, 0); // tape
  for (let i = 0; i < 26; i++) {
    const y = r() * 256;
    g.fillStyle = `rgb(255 255 255 / ${0.02 + 0.05 * r()})`;
    g.fillRect(432, y, 80, 1 + r() * 2);
  }
  // scratches, rust on the steel, dried mud on everything
  for (let i = 0; i < 130; i++) {
    const [x, y, l, a] = [r() * 424, r() * 256, 4 + r() * 26, r() * 6.3];
    for (const [k, col] of [[g, `rgb(190 180 160 / ${0.1 + 0.25 * r()})`], [q, 'rgb(0 160 60 / .5)']]) {
      k.strokeStyle = col;
      k.lineWidth = 0.6 + r();
      k.beginPath();
      k.moveTo(x, y);
      k.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      k.stroke();
    }
  }
  for (let i = 0; i < 520; i++) {
    const [x, y, e] = [r() * 512, r() * 256, 1 + r() ** 3 * 17];
    const steel = x > 366 && x < 426;
    const a = 0.1 + 0.4 * r();
    g.fillStyle = steel ? `rgb(96 48 22 / ${a})` : `rgb(74 58 40 / ${a})`;
    q.fillStyle = `rgb(0 240 0 / ${a})`;
    for (const k of [g, q]) {
      k.beginPath();
      k.ellipse(x, y, e, e * (0.4 + 0.6 * r()), r() * 3, 0, 6.3);
      k.fill();
    }
  }
  const [map, rough] = [c, d].map((k) => Object.assign(new THREE.CanvasTexture(k), { anisotropy: 4 }));
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, rough };
}

/** the three of them lie side by side, the tape round their middle, the marker light on top. From more than a few steps away (fine: false) a tenth of the corners does */
function pack(fine) {
  const turn = (p, u0, u1, v0, v1) => {
    const q = new THREE.LatheGeometry(p.map(([r, y]) => new THREE.Vector2(r, y)), fine ? 20 : 8);
    const uv = q.attributes.uv;
    const at = q.attributes.position;
    const [lo, hi] = [p[0][1], p.at(-1)[1]];
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + (u1 - u0) * uv.getX(i), v0 + (v1 - v0) * (hi > lo ? (at.getY(i) - lo) / (hi - lo) : 0));
    return q;
  };
  const h = LONG / 2;
  const cell = () => (fine ? [
    turn([[R * 0.985, -h + 0.002], [R, -h + 0.003], [R, h - 0.003], [R * 0.985, h - 0.002]], 0, 0.7, 0, 1),
    turn([[0, -h + 0.0012], [R * 0.72, -h + 0.0012], [R * 0.8, -h], [R * 0.95, -h], [R * 0.985, -h + 0.002]], 0.73, 0.82, 0, 1),
    turn([[R * 0.985, h - 0.002], [R * 0.95, h], [R * 0.85, h], [R * 0.8, h - 0.0016], [R * 0.34, h - 0.0016], [R * 0.3, h + 0.0022], [0, h + 0.0024]], 0.73, 0.82, 0, 1),
  ] : [turn([[R, -h], [R, h]], 0, 0.7, 0, 1), turn([[0, -h], [R, -h]], 0.73, 0.82, 0, 1), turn([[R, h], [0, h]], 0.73, 0.82, 0, 1)]);
  const all = [];
  const wob = [[0, 0.5], [0.0018, 2.9], [-0.0024, 4.4]]; // (not lined up: somebody was in a hurry)
  wob.forEach(([z, a], i) => all.push(...cell().map((q) => q.rotateY(a).rotateX(Math.PI / 2).translate((i - 1) * 2 * R, R, z))));
  // the tape: a belt that runs over all three
  const belt = [];
  const e = R + 0.0011;
  const n = fine ? 10 : 4;
  for (let i = 0; i <= n; i++) belt.push([2 * R + Math.sin((i / n) * Math.PI) * e, R + Math.cos((i / n) * Math.PI) * e]);
  for (let i = 0; i <= n; i++) belt.push([-2 * R - Math.sin((i / n) * Math.PI) * e, R - Math.cos((i / n) * Math.PI) * e]);
  belt.push(belt[0]);
  const P = [];
  const U = [];
  const I = [];
  belt.forEach(([x, y], i) => {
    for (const s of [-1, 1]) {
      P.push(x, y, s * 0.0125 + 0.0012 * Math.sin(i * 1.7));
      U.push(s < 0 ? 0.85 : 0.99, i / belt.length);
    }
    if (i) I.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
  });
  const t = new THREE.BufferGeometry();
  t.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  t.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  t.setIndex(I);
  t.computeVertexNormals();
  all.push(t);
  // the marker light: a puck with a dome
  all.push(turn(fine ? [[0.0125, 0], [0.0125, 0.007], [0.0105, 0.0085], [0.0075, 0.0085]] : [[0.0125, 0], [0.0115, 0.0085], [0, 0.0085]], 0.86, 0.98, 0.1, 0.3).translate(0.004, 2 * R + 0.001, 0));
  if (fine) all.push(turn([[0.0075, 0.0085], [0.007, 0.0115], [0.0045, 0.0135], [0, 0.0142]], 0.74, 0.76, 0.4, 0.45).translate(0.004, 2 * R + 0.001, 0));
  const g = mergeGeometries(all.map((q) => (q.index ? q.toNonIndexed() : q)));
  return g;
}

/** the suit's own: a flat pack in a hard orange shell, a strap round it, two contacts, a marker light */
function box(fine) {
  const W = 0.098;
  const H = 0.03;
  const D = 0.066;
  const round = () => {
    const [b, c] = [0.003, 0.009];
    const [x, z] = [W / 2 - b, D / 2 - b];
    const s = new THREE.Shape();
    s.moveTo(-x + c, -z).lineTo(x - c, -z).quadraticCurveTo(x, -z, x, -z + c).lineTo(x, z - c).quadraticCurveTo(x, z, x - c, z).lineTo(-x + c, z).quadraticCurveTo(-x, z, -x, z - c).lineTo(-x, -z + c).quadraticCurveTo(-x, -z, -x + c, -z);
    return new THREE.ExtrudeGeometry(s, { depth: H - 2 * b, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 5 }).rotateX(-Math.PI / 2).translate(0, b - H / 2, 0);
  };
  const shell = fine ? round() : new THREE.BoxGeometry(W, H, D);
  const part = (g, u0, u1, v0, v1) => {
    // (looked at from above and from the side: the picture lies on it flat)
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const top = Math.abs(n.getY(i)) > 0.6;
      const x = top || Math.abs(n.getZ(i)) > 0.5 ? p.getX(i) / W + 0.5 : p.getZ(i) / D + 0.5;
      const y = top ? 0.5 - p.getZ(i) / D : p.getY(i) / H;
      uv.setXY(i, u0 + (u1 - u0) * x, top ? v0 + (v1 - v0) * y : v0 - 0.02 - 0.1 * (0.5 - y));
    }
    return g;
  };
  const all = [part(shell, 0.02, 0.68, 0.3, 0.97).translate(0, H / 2, 0)];
  const flat = (g, u, v) => {
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u + uv.getX(i) * 0.06, v + uv.getY(i) * 0.3);
    return g;
  };
  all.push(flat(new THREE.BoxGeometry(0.014, H + 0.0026, D + 0.0026).translate(0.026, H / 2, 0), 0.9, 0.3)); // strap
  for (const z of [-0.014, 0.014]) all.push(flat(new THREE.BoxGeometry(0.006, 0.01, 0.012).translate(-W / 2 - 0.002, H / 2, z), 0.74, 0.3)); // contacts
  all.push(flat(new THREE.CylinderGeometry(0.0085, 0.0095, 0.006, fine ? 18 : 8).translate(-0.028, H + 0.003, 0.016), 0.9, 0.1));
  return mergeGeometries(all.map((q) => (q.index ? q.toNonIndexed() : q)));
}

/** hard plastic that has been down here for a while */
function shellSkin() {
  const [c, d] = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: 512, height: 256 }));
  const g = c.getContext('2d');
  const q = d.getContext('2d');
  let s = 23;
  const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const box = (x, y, w, h, col, rough, metal) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
    q.fillStyle = `rgb(0 ${Math.round(rough * 255)} ${Math.round(metal * 255)})`;
    q.fillRect(x, y, w, h);
  };
  box(0, 0, 360, 256, '#a8481a', 0.46, 0);
  box(360, 0, 80, 256, '#8a8a86', 0.36, 1);
  box(440, 0, 72, 256, '#17181a', 0.8, 0);
  box(150, 20, 150, 138, '#d6d0c0', 0.5, 0);
  g.fillStyle = '#1a1a1a';
  g.font = '700 30px Arial, sans-serif';
  g.fillText('SUIT', 162, 56);
  g.font = '700 19px Arial, sans-serif';
  g.fillText('14,4 V  6,8 Ah', 162, 84);
  g.font = '400 12px Arial, sans-serif';
  for (const [i, t] of ['HEAT SHIELD PACK', 'keep dry, do not crush', 'charge at 0 to 45 C only'].entries()) g.fillText(t, 162, 106 + i * 16);
  for (let i = 0; i < 9; i++) {
    g.fillStyle = i % 2 ? '#1a1a1a' : '#d9a21c';
    g.fillRect(24 + i * 11, 30, 11, 16);
  }
  for (let i = 0; i < 170; i++) {
    const [x, y, l, a] = [r() * 440, r() * 256, 4 + r() * 30, r() * 6.3];
    for (const [k, col] of [[g, `rgb(${r() < 0.5 ? '226 150 110' : '40 24 14'} / ${0.12 + 0.3 * r()})`], [q, 'rgb(0 200 0 / .5)']]) {
      k.strokeStyle = col;
      k.lineWidth = 0.6 + r();
      k.beginPath();
      k.moveTo(x, y);
      k.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      k.stroke();
    }
  }
  for (let i = 0; i < 560; i++) {
    const [x, y, e] = [r() * 512, r() * 256, 1 + r() ** 3 * 19];
    const a = 0.1 + 0.42 * r();
    g.fillStyle = `rgb(66 50 34 / ${a})`;
    q.fillStyle = `rgb(0 240 0 / ${a})`;
    for (const k of [g, q]) {
      k.beginPath();
      k.ellipse(x, y, e, e * (0.4 + 0.6 * r()), r() * 3, 0, 6.3);
      k.fill();
    }
  }
  const [map, rough] = [c, d].map((k) => Object.assign(new THREE.CanvasTexture(k), { anisotropy: 4 }));
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, rough };
}

export class Spares {
  constructor(scene, embers) {
    const stuff = ({ map, rough }) => new THREE.MeshStandardMaterial({ map, roughnessMap: rough, metalnessMap: rough, roughness: 1, metalness: 1, bumpMap: map, bumpScale: 0.6 });
    this.kinds = {
      torch: { m: stuff(skin()), shapes: [pack(true), pack(false)] },
      suit: { m: stuff(shellSkin()), shapes: [box(true), box(false)] },
    };
    for (const k of KINDS) {
      const o = (this.kinds[k].o = new THREE.InstancedMesh(this.kinds[k].shapes[1], this.kinds[k].m, SPOTS.length));
      o.castShadow = o.receiveShadow = true;
      o.frustumCulled = false;
      o.count = 0;
      o.name = `spares ${k}`;
    }
    const g = new THREE.BufferGeometry();
    const at = (n) => new THREE.BufferAttribute(new Float32Array(SPOTS.length * n), n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', at(3));
    g.setAttribute('k', at(1));
    g.setAttribute('col', at(3));
    this.p = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: lampU(),
        // it blinks; and a strip round it throws your own light back at you, like the one on a jacket
        vertexShader: `attribute float k; attribute vec3 col; varying float vK, vB; varying vec3 vC; uniform vec3 uLampPos, uLampDir, uLampCol;
        void main(){ vec4 v = viewMatrix * vec4(position, 1.); float z = -v.z; v.z += min(.06, z * .2); gl_Position = projectionMatrix * v; vK = k; vC = col; gl_PointSize = clamp(150. / z, 8., 90.);
          vec3 d = position - uLampPos; float q = dot(d, d); vB = min(1.6, uLampCol.g * smoothstep(.80, .97, dot(d / sqrt(q), uLampDir)) / (q + 3.) * .035) * smoothstep(.6, 1.6, z); }`,
        fragmentShader: `varying float vK, vB; varying vec3 vC;
        void main(){ vec2 p = gl_PointCoord - .5; float d = length(p) * 2., s = exp(-pow(abs(p.y) * 22., 2.) - pow(abs(p.x) * 7., 2.)), h = smoothstep(1., .5, d);
          gl_FragColor = vec4(vC * vK * (exp(-d * d * 70.) * 12. + exp(-d * 6.5) * 1.3 * h) + vec3(.9, 1., .55) * vB * (s * 2.2 + exp(-d * 7.) * .22 * h), 1.); }`,
      }),
    );
    this.p.frustumCulled = false;
    this.p.name = 'spares light';
    scene.add(this.kinds.torch.o, this.kinds.suit.o, this.p);
    // the one nearest to you lights the stone it lies on, as often as it blinks
    this.e = { p: new THREE.Vector3(0, 1e4, 0), c: new THREE.Color(1, 0.93, 0.8), i: 0 };
    embers.list.push(this.e);
    this.near = [];
    this.hot = -1; // the one a hand could have now: its light stays on
    this.fresh();
  }

  /** a new way down: some of the places have one, others than last time */
  fresh() {
    const now = few();
    this.what = SPOTS.map(() => null); // null, torch, suit
    for (const i of now) this.what[i] = 'torch';
    for (const i of suits(now)) this.what[i] = 'suit';
    this.hot = -1;
    this.t = 0;
  }

  update(dt, eye, time) {
    this.t -= dt;
    if (this.t <= 0) {
      this.t = 0.4;
      const far = (s) => Math.hypot(s[0] - eye.x, s[1] - eye.y, s[2] - eye.z);
      this.near = SPOTS.map((s, i) => [i, far(s)]).filter(([i, d]) => this.what[i] && d < SEEN).sort((a, b) => a[1] - b[1]).map(([i]) => i);
      const { position: at, col } = this.p.geometry.attributes;
      for (const k of KINDS) {
        const { o, shapes } = this.kinds[k];
        const mine = this.near.filter((i) => this.what[i] === k);
        o.geometry = shapes[mine.length && far(SPOTS[mine[0]]) < 3 ? 0 : 1];
        mine.forEach((i, n) => {
          const [x, y, z, a] = SPOTS[i];
          o.setMatrixAt(n, M.compose(new THREE.Vector3(x, y + LIFT[k], z), Q.setFromAxisAngle(UP, a), new THREE.Vector3().setScalar(BIG[k])));
        });
        o.instanceMatrix.needsUpdate = true;
        o.count = mine.length;
        o.visible = mine.length > 0;
      }
      this.near.forEach((i, n) => {
        const [x, y, z, a] = SPOTS[i];
        const k = this.what[i];
        const [u, w] = k === 'suit' ? [-0.028 * BIG.suit, 0.016 * BIG.suit] : [0.004, 0];
        at.setXYZ(n, x + u * Math.cos(a) + w * Math.sin(a), y + LIFT[k] + TOP[k] * BIG[k], z - u * Math.sin(a) + w * Math.cos(a));
        col.setXYZ(n, ...LIGHT[k]);
      });
      at.needsUpdate = col.needsUpdate = true;
      this.p.geometry.setDrawRange(0, this.near.length);
      this.p.visible = this.near.length > 0;
    }
    if (!this.near.length) return void (this.e.i = 0);
    const k = this.p.geometry.attributes.k;
    this.near.forEach((i, n) => k.setX(n, i === this.hot ? 0.8 : blink(time, i)));
    k.needsUpdate = true;
    const s = SPOTS[this.near[0]];
    this.e.p.set(s[0], s[1] + 0.16, s[2]);
    this.e.c.setRGB(...LIGHT[this.what[this.near[0]] || 'torch']);
    this.e.i = Math.hypot(s[0] - eye.x, s[1] - eye.y, s[2] - eye.z) < 14 ? 1.7 * k.getX(0) : 0;
  }

  /** the one you look at, near enough to bend down for; -1: none. d: where you look */
  seen(eye, d, cave) {
    let best = [0.3, -1];
    for (const i of this.near) {
      if (!this.what[i]) continue;
      const [x, y, z] = SPOTS[i];
      const v = [x - eye.x, y + 0.03 - eye.y, z - eye.z];
      const l = Math.hypot(...v);
      if (l > ARM) break; // (the nearest come first)
      const on = v[0] * d.x + v[1] * d.y + v[2] * d.z;
      const off = Math.sqrt(Math.max(0, l * l - on * on)); // how far it lies beside the line you look along
      if (on > 0 && off < best[0] && !cave.blocked(eye.x, eye.y, eye.z, x, y + 0.12, z)) best = [off, i];
    }
    return best[1];
  }

  /** the one a hand can get at: it lies right there, or the hand points at it from above; -1: none */
  by(h, d) {
    let best = [1, -1];
    for (const i of this.near) {
      if (!this.what[i]) continue;
      const [x, y, z] = SPOTS[i];
      const v = [x - h.x, y + 0.03 - h.y, z - h.z];
      const l = Math.hypot(...v);
      if (l > 4) break;
      const on = (v[0] * d.x + v[1] * d.y + v[2] * d.z) / (l || 1);
      const k = l < HAND ? l / HAND / 2 : l < POINT && on > 0.9 ? 0.5 + (1 - on) * 4 : 1;
      if (k < best[0]) best = [k, i];
    }
    return best[1];
  }

  where(i) {
    return SPOTS[i];
  }

  /** it is in your hand now */
  take(i) {
    const k = this.what[i];
    this.what[i] = null;
    this.hot = -1;
    this.t = 0;
    return k;
  }

  /** one to be held in a hand: skin(material) makes it fit to be looked at from so near (hands.js) */
  one(k, skin = (m) => m) {
    const o = new THREE.Mesh(this.kinds[k].shapes[0], skin(this.kinds[k].m.clone()));
    o.scale.setScalar(k === 'suit' ? 0.92 : 0.85); // (small enough for a hand)
    o.visible = false;
    o.frustumCulled = false;
    return o;
  }
}
