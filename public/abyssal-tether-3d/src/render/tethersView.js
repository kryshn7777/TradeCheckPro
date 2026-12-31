/* THE LANTERN — render/tethersView.js
 * TETHERS.md in the world: the ropes between things (the braided rope of ropeView.js, a draw call each while it is there), the hook that bites at
 * each end, the mark where the second end would go, the lamps on the left gun, and what is left of a rope when it goes (two ends lashing back).
 *
 *   new TethersView(game)   .update(dt, game, sim)   .dispose()   .stats
 *
 * A rope sags when it is slack, stands dead straight and hums when it is hauled on, trembles harder the nearer the Mason is to tearing it, and glows
 * from bone white to red heat with it. No allocation per frame.
 */
import * as THREE from 'three';
import { RopeStrand, ROPE_GLOW } from './ropeView.js';
import { patchMaterial } from './materials.js';
import { TETHER } from '../sim/tethers3d.js';
import { LAMP_RGB } from '../tetherGlue.js';

const SEG = 32; // as ropeView.js
const ENDS = TETHER.max * 2 + 2; // hooks drawn at most
const COOL = new THREE.Color(0xe9c08a);
const HOT = new THREE.Color(0xff3a12);
const OK = new THREE.Color(0.35, 1.5, 1.15);
const BAD = new THREE.Color(1.6, 0.16, 0.08);

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _z = new THREE.Vector3(0, 0, 1);
const _head = new THREE.Vector3();
const _side = new THREE.Vector3();
const _w = new THREE.Vector3();
const _down = new THREE.Vector3();
const _c = new THREE.Color();
const _lamp = { k: 1, kind: 0, css: '', low: false, key: '' };

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** One rope: RopeStrand's braided tube along a line of our own. */
class Line extends RopeStrand {
  constructor(scene, i) {
    super(scene, 'right');
    this.mesh.name = 'tether_' + i;
    this.sagNow = 0;
    this.color.copy(COOL);
    this.mat.emissive = this.color;
  }

  /**
   * a -> b (through `via` when given), `grow` 0..1 of the way there, `slack` m of spare rope, `strain` 0..1 how near it is to parting.
   */
  between(a, b, via, grow, slack, strain, dt, time, head) {
    const c = this.centre;
    const L = _d.subVectors(b, a).length() || 1;
    _d.multiplyScalar(1 / L);
    const want = grow < 1 ? Math.min(0.12 * L, 1.2) * (1 - grow) : Math.min(Math.sqrt((3 * L * Math.max(0, slack)) / 8), L * 0.3);
    this.sagNow += (want - this.sagNow) * (1 - Math.exp(-dt * (want > this.sagNow ? 5 : 18)));
    _down.set(0, -1, 0).addScaledVector(_d, _d.y);
    if (_down.lengthSq() > 1e-5) _down.normalize();
    _side.crossVectors(_d, _down.lengthSq() > 0 ? _down : _z);
    if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
    _side.normalize();
    const hum = grow < 1 ? 0 : 0.004 + 0.05 * strain * strain;
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      const t = u * grow;
      if (via) {
        const h = 0.5;
        if (u < h) _w.lerpVectors(a, via, u / h);
        else _w.lerpVectors(via, b, (u - h) / (1 - h));
      } else _w.lerpVectors(a, b, t);
      const bell = 4 * u * (1 - u);
      const tr = Math.sin(Math.PI * u) * hum * Math.sin(time * (90 + 60 * strain) + u * 9);
      const rip = grow < 1 ? Math.sin(u * 16 - time * 55) * 0.05 * u * (1 - grow) : 0;
      const s = via ? 0 : this.sagNow * bell;
      c[i * 3] = _w.x + _down.x * s + _side.x * (tr + rip);
      c[i * 3 + 1] = _w.y + _down.y * s + _side.y * (tr + rip);
      c[i * 3 + 2] = _w.z + _down.z * s + _side.z * (tr + rip);
      this.radius[i] = 1.7; // a winch rope, twice the line you swing on
    }
    this._tube(head);
    this._head(c[SEG * 3], c[SEG * 3 + 1], c[SEG * 3 + 2], _d.x, _d.y, _d.z, grow < 1 ? 0.05 : 0, head);
    this.color.copy(COOL).lerp(HOT, smooth(strain));
    this.mat.emissiveIntensity = grow < 1 ? ROPE_GLOW.flying : ROPE_GLOW.rest + 1.6 * strain * (0.75 + 0.25 * Math.sin(time * 31));
    this.uPulse.value.y = 0;
    this.mesh.visible = true;
  }

  /** What is left when it parts: one end lashing home. p the fixed end, q where the other was, u 0..1. */
  lash(p, q, u, time, head) {
    const c = this.centre;
    const k = 1 - smooth(u) * 0.92;
    _d.subVectors(q, p);
    const L = _d.length() || 1;
    _d.multiplyScalar(1 / L);
    _side.crossVectors(_d, _z);
    if (_side.lengthSq() < 1e-4) _side.set(1, 0, 0);
    _side.normalize();
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG;
      const w = Math.sin(t * 11 - time * 42) * t * L * 0.16 * u * (1 - u) * 4;
      const f = t * L * k;
      const g = -u * u * t * L * 0.6;
      c[i * 3] = p.x + _d.x * f + _side.x * w;
      c[i * 3 + 1] = p.y + _d.y * f + _side.y * w + g;
      c[i * 3 + 2] = p.z + _d.z * f + _side.z * w;
      this.radius[i] = 1.7 * (1 - 0.35 * t);
    }
    this._tube(head);
    this._head(0, 0, 0, 0, 0, 1, 0, head);
    this.color.copy(HOT);
    this.mat.emissiveIntensity = 2.4 * (1 - u);
    this.mesh.visible = true;
  }

  hide() {
    this.mesh.visible = false;
    this.sagNow = 0;
  }
}

/** The hook: a harpoon collar with four barbs, laid open against what it bit. +z looks out of the wall. */
function hookGeometry() {
  const parts = [];
  const add = (g, m) => {
    g.applyMatrix4(m);
    parts.push(g.toNonIndexed());
  };
  add(new THREE.CylinderGeometry(0.05, 0.062, 0.11, 8), new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0, 0.05));
  add(new THREE.TorusGeometry(0.052, 0.014, 5, 10), new THREE.Matrix4().makeTranslation(0, 0, 0.115));
  for (let i = 0; i < 4; i++) {
    const f = (i * Math.PI) / 2 + 0.4;
    const up = new THREE.Matrix4().makeRotationZ(f);
    // out from the collar, then down into the stone
    add(new THREE.CylinderGeometry(0.013, 0.02, 0.17, 5), up.clone().multiply(new THREE.Matrix4().makeRotationZ(-1.25).setPosition(0.1, 0, 0.055)));
    add(new THREE.ConeGeometry(0.021, 0.15, 5), up.clone().multiply(new THREE.Matrix4().makeRotationY(0.35).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(0.175, 0, -0.01)));
  }
  let n = 0;
  for (const g of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o);
    nor.set(g.attributes.normal.array, o);
    o += g.attributes.position.array.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

export class TethersView {
  constructor(game) {
    this.game = game;
    this.scene = game.renderer.scene;
    this.time = 0;
    this.lines = [];
    for (let i = 0; i < TETHER.max + 1; i++) this.lines.push(new Line(this.scene, i)); // the last one: the end you are aiming with
    this.stats = { ropes: 0, hooks: 0 };
    // the hooks
    const mat = new THREE.MeshStandardMaterial({ color: 0x3a3733, roughness: 0.42, metalness: 0.95 });
    patchMaterial(mat, { lit: true, grade: true });
    this.hooks = new THREE.InstancedMesh(hookGeometry(), mat, ENDS);
    this.hooks.name = 'tether_hooks';
    this.hooks.frustumCulled = false;
    this.hooks.count = 0;
    this.hooks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.hooks);
    // the mark: a broken ring that lies on what you point at
    const ring = new THREE.RingGeometry(0.17, 0.215, 28, 1);
    const dot = new THREE.CircleGeometry(0.035, 10);
    const g = new THREE.BufferGeometry();
    const rp = ring.toNonIndexed().attributes.position.array;
    const dp = dot.toNonIndexed().attributes.position.array;
    const keep = [];
    for (let i = 0; i < rp.length; i += 9) {
      const f = Math.atan2(rp[i + 1] + rp[i + 4] + rp[i + 7], rp[i] + rp[i + 3] + rp[i + 6]);
      if (Math.abs(((f + Math.PI) % (Math.PI / 2)) - Math.PI / 4) < 0.52) for (let j = 0; j < 9; j++) keep.push(rp[i + j]);
    }
    for (let i = 0; i < dp.length; i++) keep.push(dp[i]);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(keep), 3));
    this.markMat = new THREE.MeshBasicMaterial({ color: OK.clone(), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.mark = new THREE.Mesh(g, this.markMat);
    this.mark.name = 'tether_mark';
    this.mark.visible = false;
    this.mark.frustumCulled = false;
    this.mark.renderOrder = 8;
    this.scene.add(this.mark);
    // the three lamps on the left gun
    const lm = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: true });
    this.lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0042, 8, 6), lm, TETHER.max);
    this.lamps.name = 'tether_lamps';
    this.lamps.frustumCulled = false;
    this.lamps.visible = false;
    for (let i = 0; i < TETHER.max; i++) this.lamps.setColorAt(i, _c.setRGB(1, 1, 1));
    this.lampKey = '';
    // ropes that have just gone
    this.dying = [];
    for (let i = 0; i < TETHER.max; i++) this.dying.push({ on: false, t: 0, p: new THREE.Vector3(), q: new THREE.Vector3() });
    this._off = [];
    const bus = game.bus;
    if (bus && typeof bus.on === 'function') {
      this._off.push(bus.on('tether:tie', (e) => this._burst(e.x, e.y, e.z, e.nx, e.ny, e.nz)));
      this._off.push(bus.on('tether:slam', (e) => {
        for (let i = 0; i < 3; i++) this._burst(e.x, e.y, e.z, e.nx, e.ny, e.nz);
      }));
      this._off.push(
        bus.on('tether:break', (e) => {
          if (e.i == null || e.ax === undefined) return;
          const d = this.dying[e.i];
          d.on = true;
          d.t = 0;
          d.p.set(e.bx, e.by, e.bz);
          d.q.set(e.ax, e.ay, e.az);
          this._burst(e.x, e.y, e.z, 0, 1, 0);
        }),
      );
    }
  }

  _fx() {
    const r = this.game.renderer;
    return r && r.ropeView ? r.ropeView.fx : null;
  }

  _burst(x, y, z, nx, ny, nz) {
    const fx = this._fx();
    if (fx && x === x && nx === nx) fx.impactBurst(x, y, z, nx, ny, nz);
  }

  _hook(n, p, nx, ny, nz, far) {
    if (n >= ENDS) return n;
    _n.set(nx, ny, nz);
    if (_n.lengthSq() < 1e-6) _n.set(0, 1, 0);
    _n.normalize();
    _q.setFromUnitVectors(_z, _n);
    const s = 1 + Math.max(0, far - 3) * 0.03; // (still a hook at 30 m)
    _m.compose(p, _q, _s.set(s, s, s));
    this.hooks.setMatrixAt(n, _m);
    return n + 1;
  }

  /** The direction from end `e` along its rope, for a hook that has bitten into something soft: it lies along the pull. */
  _along(e, o, out) {
    out.set(o.x - e.x, o.y - e.y, o.z - e.z);
    if (out.lengthSq() < 1e-6) out.set(0, 1, 0);
    return out.normalize();
  }

  update(dt, game, sim) {
    this.time += dt;
    const r = game.renderer;
    const cam = r && r.camera;
    if (!cam) return;
    cam.getWorldPosition(_head);
    let hooks = 0;
    let ropes = 0;
    for (let i = 0; i < TETHER.max; i++) {
      const t = sim.list[i];
      const L = this.lines[i];
      const D = this.dying[i];
      if (t.on) {
        D.on = false;
        _a.set(t.a.x, t.a.y, t.a.z);
        _b.set(t.b.x, t.b.y, t.b.z);
        const len = _d.subVectors(_b, _a).length();
        const grow = Math.min(1, (t.fly * TETHER.speed) / Math.max(1, len));
        const strain = t.bond.on && t.dur > 0 ? Math.pow(1 - Math.max(0, t.hold) / t.dur, 1.5) : 0;
        let via = null;
        if (t.snared && sim.creature) {
          const k = t.bond.link * 3;
          const sp = sim.creature.body.spine;
          via = _v.set(sp[k], sp[k + 1], sp[k + 2]);
        }
        L.between(_a, _b, via, grow, Math.max(0, t.len - len), strain, dt, this.time, _head);
        ropes++;
        if (t.a.kind === 'stone') hooks = this._hook(hooks, _a, t.a.nx, t.a.ny, t.a.nz, _a.distanceTo(_head));
        else {
          this._along(t.a, t.b, _n);
          hooks = this._hook(hooks, _a, _n.x, _n.y, _n.z, _a.distanceTo(_head));
        }
        if (grow >= 1) {
          if (t.b.kind === 'stone') hooks = this._hook(hooks, _b, t.b.nx, t.b.ny, t.b.nz, _b.distanceTo(_head));
          else {
            this._along(t.b, t.a, _n);
            hooks = this._hook(hooks, _b, _n.x, _n.y, _n.z, _b.distanceTo(_head));
          }
        }
      } else if (D.on) {
        D.t += dt / 0.55;
        if (D.t >= 1) {
          D.on = false;
          L.hide();
        } else {
          L.lash(D.p, D.q, D.t, this.time, _head);
          ropes++;
        }
      } else if (L.mesh.visible) L.hide();
    }
    // aiming: the rope from the gun to the first end, the mark where the second would go
    const L = this.lines[TETHER.max];
    if (sim.aiming) {
      const f = sim.first;
      _a.set(f.x, f.y, f.z);
      if (r.ropeView && typeof r.ropeView.muzzle === 'function') r.ropeView.muzzle(game, 'left', _b, _d);
      else _b.copy(_head);
      const len = _d.subVectors(_a, _b).length();
      const grow = Math.min(1, (sim.fly * TETHER.speed) / Math.max(1, len));
      L.between(_b, _a, null, grow, 0.5, 0, dt, this.time, _head);
      ropes++;
      if (grow >= 1) {
        if (f.kind === 'stone') _n.set(f.nx, f.ny, f.nz);
        else _n.subVectors(_b, _a).normalize();
        hooks = this._hook(hooks, _a, _n.x, _n.y, _n.z, len);
      }
      const g = sim.ghost;
      const ok = !!g.kind;
      this.mark.visible = true;
      if (ok) {
        _v.set(g.x, g.y, g.z);
        _n.set(g.nx, g.ny, g.nz);
      } else {
        const ray = sim._ray;
        _v.set(ray.ox + ray.dx * 9, ray.oy + ray.dy * 9, ray.oz + ray.dz * 9);
        _n.set(-ray.dx, -ray.dy, -ray.dz);
      }
      if (_n.lengthSq() < 1e-6) _n.set(0, 1, 0);
      _q.setFromUnitVectors(_z, _n.normalize());
      const far = _v.distanceTo(_head);
      const s = Math.max(0.55, far * 0.11) * (ok ? 1 + 0.06 * Math.sin(this.time * 9) : 0.8);
      this.mark.position.copy(_v).addScaledVector(_n, 0.04);
      this.mark.quaternion.copy(_q);
      this.mark.scale.setScalar(s);
      this.markMat.color.copy(ok ? OK : BAD);
    } else {
      if (L.mesh.visible) L.hide();
      this.mark.visible = false;
    }
    this.hooks.count = hooks;
    this.hooks.visible = hooks > 0;
    if (hooks) this.hooks.instanceMatrix.needsUpdate = true;
    this.stats.ropes = ropes;
    this.stats.hooks = hooks;
    this._lampsUpdate(game, sim);
  }

  /** The lamps along the left gun's rail. */
  _lampsUpdate(game, sim) {
    const hv = game.handsView;
    const gun = hv && typeof hv.launcher === 'function' ? hv.launcher('left') : null;
    const T = game.ties;
    const show = !!gun && !!T && (sim.count > 0 || sim.aiming || sim.wait > 0 || !!(game.holster && game.holster.out && game.holster.out[0]));
    this.lamps.visible = show;
    if (!show) return;
    if (this.lamps.parent !== gun) gun.add(this.lamps);
    let key = '';
    for (let i = 0; i < TETHER.max; i++) key += T.lamp(i, _lamp).key;
    const blink = Math.floor(this.time * 7) % 2;
    key += blink;
    if (key === this.lampKey) return;
    this.lampKey = key;
    for (let i = 0; i < TETHER.max; i++) {
      T.lamp(i, _lamp);
      const c = LAMP_RGB[_lamp.kind];
      const k = (0.25 + 0.75 * _lamp.k) * (_lamp.low && blink ? 0.2 : 1);
      this.lamps.setColorAt(i, _c.setRGB(c[0] * k, c[1] * k, c[2] * k));
      _m.compose(_v.set(LAMP_AT.x, LAMP_AT.y, LAMP_AT.z + i * LAMP_AT.step), _q.identity(), _s.set(1, 1, 1));
      this.lamps.setMatrixAt(i, _m);
    }
    this.lamps.instanceMatrix.needsUpdate = true;
    this.lamps.instanceColor.needsUpdate = true;
  }

  dispose() {
    for (const f of this._off) if (typeof f === 'function') f();
    for (const l of this.lines) l.dispose();
    for (const m of [this.hooks, this.mark, this.lamps]) {
      if (m.parent) m.parent.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

/** Where the lamps sit in the launcher's own frame (m). */
const LAMP_AT = { x: 0, y: 0.075, z: -0.05, step: 0.013 };
