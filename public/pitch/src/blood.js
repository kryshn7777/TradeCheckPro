/**
 * PITCH - blood.js: what runs out of the Mason's mouth, always. Strands hang from the lower jaw, thick and slow, swing with the head and grow until their end lets go;
 * drops fall, are poured while it roars, and fly ahead of it when it strikes. Where they land the rock itself turns red (rock.js and vr/look.js, GORE): blood gathers there,
 * fills the low places, runs over and on downhill to the next hollow, dries. In the dark under it, a drop from above is all there is to tell you.
 */
import * as THREE from 'three';
import { shared, BLOODS } from './rock.js';

const MOUTHS = 11; // places on the lip (masonRigView.js, mouthPoints)
const NODES = 7;
const RINGS = 15;
const SIDES = 6;
const DROPS = 90;
const G = 9.8;
const N = { x: 0, y: 1, z: 0 };
const DV = 2 + 2 * SIDES;
const COS = Array.from({ length: SIDES }, (_, i) => Math.cos((i / SIDES) * Math.PI * 2));
const SIN = Array.from({ length: SIDES }, (_, i) => Math.sin((i / SIDES) * Math.PI * 2));
const rnd = (a, b) => a + Math.random() * (b - a);

export class Blood {
  /** land(x, y, z, r): a drop hit rock; onYou(): one hit you */
  constructor(scene, cave, land, onYou) {
    this.cave = cave;
    this.land = land;
    this.onYou = onYou;
    this.t = 0;
    this.mouth = new Float32Array(MOUTHS * 3);
    this.out = [0, 0, 1];
    this.pos = new Float32Array(MOUTHS * NODES * 3);
    this.was = new Float32Array(MOUTHS * NODES * 3);
    this.len = Float32Array.from({ length: MOUTHS }, () => rnd(0.1, 0.9));
    this.fat = Float32Array.from({ length: MOUTHS }, (_, i) => 0.6 + 0.8 * ((i * 0.61) % 1));
    this.hung = false;
    this.drops = Array.from({ length: DROPS }, () => ({ r: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, run: false }));
    this.next = 0;
    this.pools = Array.from({ length: BLOODS }, () => ({ v: 0, x: 0, y: 0, z: 0, ny: 1, r: 0, run: 0, age: 1e3, fresh: 0, down: null, dx: 0, dy: 0, dz: 0 }));
    this.pour = 0; // s its mouth still pours
    this.fling = 0;
    this.stats = { drops: 0, landed: 0 };

    const nv = MOUTHS * RINGS * SIDES + DROPS * DV;
    this.P = new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.Q = new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const ix = [];
    for (let s = 0; s < MOUTHS; s++)
      for (let r = 0; r < RINGS - 1; r++)
        for (let k = 0; k < SIDES; k++) {
          const a = (s * RINGS + r) * SIDES;
          const b = (k + 1) % SIDES;
          ix.push(a + k, a + SIDES + k, a + b, a + b, a + SIDES + k, a + SIDES + b);
        }
    this.strandN = ix.length;
    for (let d = 0; d < DROPS; d++) {
      const a = MOUTHS * RINGS * SIDES + d * DV;
      for (let k = 0; k < SIDES; k++) {
        const b = (k + 1) % SIDES;
        ix.push(a, a + 2 + b, a + 2 + k, a + 2 + k, a + 2 + b, a + 2 + SIDES + k, a + 2 + b, a + 2 + SIDES + b, a + 2 + SIDES + k, a + 1, a + 2 + SIDES + k, a + 2 + SIDES + b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.P);
    g.setAttribute('normal', this.Q);
    g.setIndex(ix);
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.085, 0.0022, 0.0016), roughness: 0.12, metalness: 0, envMapIntensity: 0 });
    m.name = 'blood';
    // (the torch goes into it a little way and comes out red)
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uLampPos: shared.uLampPos, uLampDir: shared.uLampDir, uLampCol: shared.uLampCol });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBl;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBl = position;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBl; uniform vec3 uLampPos, uLampDir, uLampCol;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ vec3 d = uLampPos - vBl; float q = dot(d, d); d /= sqrt(q); float e = 1. - abs(dot(normal, normalize(vViewPosition))); totalEmissiveRadiance += uLampCol * smoothstep(.72, .95, dot(-d, uLampDir)) / (q + 3.2) * vec3(.0036, .00005, .00003) * (.3 + .7 * e * e); }`);
    };
    this.o = new THREE.Mesh(g, m);
    this.o.name = 'blood';
    this.o.frustumCulled = false;
    this.o.receiveShadow = true;
    this.o.visible = false;
    scene.add(this.o);
  }

  clear() {
    this.hung = false;
    for (const d of this.drops) d.r = 0;
    for (const p of this.pools) Object.assign(p, { v: 0, r: 0, run: 0, age: 1e3, down: null });
  }

  /** it roars: for a while its mouth pours. It strikes: what hangs there flies */
  spill(s) {
    this.pour = Math.max(this.pour, s);
  }

  throw(s) {
    this.fling = Math.max(this.fling, s);
  }

  /** view: the Mason's rig; m: what it does; you: { x, y, z } at your chest */
  update(dt, view, m, you) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.t += dt;
    this.fall(dt, you);
    this.flow(dt);
    const on = m.body.visible && (m.inPlay || m.parade || m.sighting) && m.distance < 46 && view.mouthPoints(this.mouth, this.out);
    if (on) this.hang(dt, 0.7 + 0.8 * (m.deep || 0), view.maw ? view.maw.gape : 0);
    else this.hung = false;
    this.pour = Math.max(0, this.pour - dt);
    this.fling = Math.max(0, this.fling - dt);
    this.draw();
  }

  drop(x, y, z, vx, vy, vz, r, run = false) {
    const d = this.drops[this.next];
    this.next = (this.next + 1) % DROPS;
    Object.assign(d, { x, y, z, vx, vy, vz, r, t: 0, run });
    this.stats.drops++;
  }

  /** ropes of something thick */
  hang(dt, rate, open) {
    const { pos: P, was: Q, mouth: M } = this;
    const H = Math.min(dt, 1 / 50);
    const keep = Math.exp(-dt * 3);
    for (let i = 0; i < MOUTHS; i++) {
      const a = i * NODES * 3;
      const m = i * 3;
      if (!this.hung || Math.hypot(P[a] - M[m], P[a + 1] - M[m + 1], P[a + 2] - M[m + 2]) > 1.6)
        for (let k = 0; k < NODES; k++) {
          P[a + k * 3] = Q[a + k * 3] = M[m];
          P[a + k * 3 + 1] = Q[a + k * 3 + 1] = M[m + 1] - (this.len[i] * k) / (NODES - 1);
          P[a + k * 3 + 2] = Q[a + k * 3 + 2] = M[m + 2];
        }
      const seg = this.len[i] / (NODES - 1);
      for (let k = 1; k < NODES; k++)
        for (let c = 0; c < 3; c++) {
          const o = a + k * 3 + c;
          const v = P[o];
          P[o] += (v - Q[o]) * keep - (c === 1 ? G * H * H : 0);
          Q[o] = v;
        }
      for (let c = 0; c < 3; c++) P[a + c] = Q[a + c] = M[m + c];
      for (let it = 0; it < 5; it++)
        for (let k = 0; k < NODES - 1; k++) {
          const o = a + k * 3;
          const d = [P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]];
          const l = Math.hypot(...d) || 1e-6;
          const e = (l - seg) / l;
          const w = k ? 0.5 : 1;
          for (let c = 0; c < 3; c++) {
            P[o + 3 + c] -= d[c] * e * w;
            if (k) P[o + c] += d[c] * e * w;
          }
        }
      const e = a + (NODES - 1) * 3;
      const v = [0, 1, 2].map((c) => (P[e + c] - Q[e + c]) / dt);
      const fast = Math.hypot(...v);
      // it lies on the rock: what comes down runs off into the puddle there
      const d = this.cave.dist(P[e], P[e + 1], P[e + 2]);
      if (d < 0.03) {
        this.add(P[e], P[e + 1], P[e + 2], 2.2e-4 * dt * rate);
        this.len[i] = Math.max(0.12, this.len[i] - 0.5 * dt);
        continue;
      }
      // it grows, and lets go: the heavier the sooner, whipped about at once
      this.len[i] += dt * (0.09 + 0.16 * this.fat[i]) * rate * (1 + 2 * open);
      const most = (0.5 + 0.9 * ((i * 0.37) % 1)) * (fast > 4 ? 0.4 : 1);
      if (this.len[i] > most) {
        const n = fast > 4 ? 2 : 1;
        for (let k = 0; k < n; k++) this.drop(P[e - k * 3], P[e - k * 3 + 1], P[e - k * 3 + 2], v[0] * 0.8, Math.min(0, v[1]) * 0.5, v[2] * 0.8, rnd(0.016, 0.026) + 0.006 * this.fat[i]);
        this.len[i] = most * rnd(0.2, 0.55);
      }
    }
    this.hung = true;
    const some = (k) => Math.floor(Math.random() * k);
    if (this.pour > 0 || open > 0.45)
      for (this.pt = (this.pt || 0) - dt; this.pt < 0; this.pt += 0.022) {
        const o = (some(4) * 3 + 1) * 3;
        const s = rnd(0.2, 1.1);
        this.drop(M[o], M[o + 1], M[o + 2], this.out[0] * s + rnd(-0.2, 0.2), this.out[1] * s - 0.6, this.out[2] * s + rnd(-0.2, 0.2), rnd(0.009, 0.02), true);
      }
    if (this.fling > 0)
      for (this.ft = (this.ft || 0) - dt; this.ft < 0; this.ft += 0.014) {
        const o = some(MOUTHS) * 3;
        const s = rnd(3, 8);
        this.drop(M[o], M[o + 1], M[o + 2], this.out[0] * s + rnd(-2, 2), this.out[1] * s + rnd(-0.6, 2.4), this.out[2] * s + rnd(-2, 2), rnd(0.006, 0.02));
      }
  }

  fall(dt, you) {
    for (const d of this.drops) {
      if (!d.r) continue;
      d.t += dt;
      d.vy -= G * dt;
      const sp = Math.hypot(d.vx, d.vy, d.vz);
      const n = Math.min(6, Math.ceil((sp * dt) / 0.16)); // (never through a thin place)
      for (let k = 0; k < n && d.r; k++) {
        d.x += (d.vx * dt) / n;
        d.y += (d.vy * dt) / n;
        d.z += (d.vz * dt) / n;
        if (you && Math.hypot(d.x - you.x, d.z - you.z) < 0.24 && Math.abs(d.y - you.y) < 0.7) {
          d.r = 0;
          this.onYou?.();
        } else if (this.cave.dist(d.x, d.y, d.z) < 0.02) {
          this.stats.landed++;
          this.add(d.x, d.y, d.z, 4.19 * d.r ** 3);
          this.land?.(d.x, d.y, d.z, d.r);
          d.r = 0;
        }
      }
      if (d.t > 5) d.r = 0;
    }
  }

  /** m3 of blood arrive on the rock: into the puddle that is there, else a new one begins (in the place of the oldest) */
  add(x, y, z, v, from = null) {
    let best = null;
    let old = this.pools[0];
    for (const p of this.pools) {
      if (p.v > 0 && p !== from) {
        const d = Math.hypot(p.x - x, p.y - y, p.z - z);
        if (d < Math.max(0.2, p.r * 0.8) && (!best || d < best.d)) best = { p, d };
      }
      if (p.v === 0 ? old.v > 0 || p.age > old.age : old.v > 0 && p.age > old.age) old = p;
    }
    if (best) {
      best.p.v += v;
      best.p.age = Math.min(best.p.age, best.p.v < 2e-5 ? 0 : best.p.age);
      best.p.fresh = 0;
      return best.p;
    }
    const c = this.cave;
    for (let k = 0; k < 3; k++) {
      const d = c.normal(x, y, z, N);
      x -= N.x * d;
      y -= N.y * d;
      z -= N.z * d;
    }
    for (const p of this.pools) if (p.down === old) p.down = null;
    return Object.assign(old, { v, x, y, z, ny: N.y, r: 0.02, run: 0, age: 0, fresh: 0, down: null, dx: 0, dy: 0, dz: 0 });
  }

  /** puddles spread, run over, run on downhill; then they dry */
  flow(dt) {
    const B = shared.uBlood.value;
    const C = shared.uBloodB.value;
    let n = 0;
    let c0 = null;
    for (const p of this.pools) {
      if (p.v <= 0) continue;
      p.age += dt;
      p.fresh += dt;
      const flat = Math.max(0, p.ny);
      const holds = 2.5e-4 + 5e-3 * flat ** 3; // m3 that stay on a wall, on a floor
      if (p.v > holds && p.age > 0.4) {
        const q = Math.min(p.v - holds, (p.v - holds) * dt * 0.9);
        if (!p.down || p.down.v <= 0) {
          // downhill along the rock, a hand or two further
          this.cave.normal(p.x, p.y, p.z, N);
          let tx = N.x * N.y;
          let ty = N.y * N.y - 1;
          let tz = N.z * N.y;
          const l = Math.hypot(tx, ty, tz);
          if (l > 0.12) {
            const s = (0.28 + p.r * 0.6) / l;
            p.down = this.add(p.x + (tx *= s), p.y + (ty *= s), p.z + (tz *= s), q + 1e-6, p);
          } else p.down = p; // (a hollow: here it stays, and the puddle grows)
        }
        if (p.down !== p) {
          p.v -= q;
          p.down.v += q;
          p.down.fresh = Math.min(p.down.fresh, 1);
        }
      }
      const want = Math.min(0.95, (p.v ** (1 / 3)) * (2.6 + 2.2 * flat));
      p.r += (want - p.r) * (1 - Math.exp(-dt * (p.age < 0.3 ? 14 : 1.6)));
      p.run += ((1 - flat) * Math.min(1.5, p.v * 9e3) - p.run) * (1 - Math.exp(-dt * 0.5));
      const gone = Math.max(0, Math.min(1, (150 - p.fresh) / 20));
      if (gone <= 0) {
        p.v = 0;
        continue;
      }
      B[n].set(p.x, p.y, p.z, p.r * (0.6 + 0.4 * gone));
      C[n].set(p.run, Math.max(0, 1 - p.fresh / 60), gone);
      n++;
      c0 ||= p;
    }
    shared.uBloods.value = n;
    if (!n) return;
    let far = 0;
    for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(B[i].x - c0.x, B[i].y - c0.y, B[i].z - c0.z) + B[i].w * 1.7 + C[i].x);
    shared.uBloodAt.value.set(c0.x, c0.y, c0.z, far);
  }

  // ---- what one sees of it in the air

  ring(at, x, y, z, tx, ty, tz, w) {
    const P = this.P.array;
    const Q = this.Q.array;
    let ax = ty;
    let ay = -tx;
    let l = Math.hypot(ax, ay);
    if (l < 0.05) (ax = 1), (ay = 0), (l = 1);
    ax /= l;
    ay /= l;
    const bx = -tz * ay;
    const by = tz * ax;
    const bz = tx * ay - ty * ax;
    for (let k = 0; k < SIDES; k++) {
      const o = (at + k) * 3;
      const nx = ax * COS[k] + bx * SIN[k];
      const ny = ay * COS[k] + by * SIN[k];
      const nz = bz * SIN[k];
      P[o] = x + nx * w;
      P[o + 1] = y + ny * w;
      P[o + 2] = z + nz * w;
      Q[o] = nx;
      Q[o + 1] = ny;
      Q[o + 2] = nz;
    }
  }

  draw() {
    const P = this.P.array;
    const Q = this.Q.array;
    const S = this.pos;
    for (let i = 0; i < MOUTHS; i++) {
      const fat = this.fat[i];
      const a = i * NODES * 3;
      const bead = (this.t * (0.16 + 0.1 * fat) + i * 0.37) % 1; // a thick place that slides down
      for (let r = 0; r < RINGS; r++) {
        const v = r / (RINGS - 1);
        const u = v * (NODES - 1);
        const k = Math.min(NODES - 2, u | 0);
        const f = u - k;
        const o = a + k * 3;
        const w = !this.hung || r === RINGS - 1 ? 0.0004 : fat * (0.03 * (1 - v) ** 3 + 0.0065 + 0.007 * Math.exp(-(((v - bead) / 0.06) ** 2)) + 0.013 * Math.exp(-(((v - 0.91) / 0.055) ** 2)));
        // (rounded between the nodes)
        const p0 = k ? o - 3 : o;
        const p3 = k < NODES - 2 ? o + 6 : o + 3;
        const b = [-0.5 * f ** 3 + f * f - 0.5 * f, 1.5 * f ** 3 - 2.5 * f * f + 1, -1.5 * f ** 3 + 2 * f * f + 0.5 * f, 0.5 * f ** 3 - 0.5 * f * f];
        const c = [0, 1, 2].map((q) => S[p0 + q] * b[0] + S[o + q] * b[1] + S[o + 3 + q] * b[2] + S[p3 + q] * b[3]);
        const t = [0, 1, 2].map((q) => S[o + 3 + q] - S[o + q]);
        const l = Math.hypot(...t) || 1;
        this.ring((i * RINGS + r) * SIDES, ...c, t[0] / l, t[1] / l, t[2] / l, w);
      }
    }
    let some = this.hung;
    const at = MOUTHS * RINGS * SIDES;
    for (let i = 0; i < DROPS; i++) {
      const d = this.drops[i];
      const b = at + i * DV;
      const o = b * 3;
      if (!d.r) {
        if (d.gone) continue;
        d.gone = true;
        P.fill(0, o, o + DV * 3);
        continue;
      }
      d.gone = false;
      some = true;
      const v = Math.hypot(d.vx, d.vy, d.vz) || 1;
      const t = [d.vx / v, d.vy / v, d.vz / v];
      const tail = d.run ? Math.max(d.r * 2, v * 0.05) : d.r * (1.6 + Math.min(5, v * 0.4));
      for (let q = 0; q < 3; q++) {
        const c = [d.x, d.y, d.z][q];
        P[o + q] = c - t[q] * tail;
        P[o + 3 + q] = c + t[q] * d.r;
        Q[o + q] = -t[q];
        Q[o + 3 + q] = t[q];
      }
      const k = d.r * 0.45;
      this.ring(b + 2, d.x - t[0] * k, d.y - t[1] * k, d.z - t[2] * k, ...t, d.r * 0.78);
      this.ring(b + 2 + SIDES, d.x + t[0] * k, d.y + t[1] * k, d.z + t[2] * k, ...t, d.r * 0.86);
    }
    this.o.visible = some;
    if (!some) return;
    this.o.geometry.setDrawRange(this.hung ? 0 : this.strandN, Infinity);
    this.P.needsUpdate = this.Q.needsUpdate = true;
  }
}
