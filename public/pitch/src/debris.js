/**
 * PITCH - debris.js: the cave comes loose. Stones break off the roof, fall, strike rock, bounce, roll and break; grit trickles after them and dust hangs in the torch's beam.
 * The stones are real bodies (one number per point of space tells them where the rock is, cave.js); grit and dust are worked out on the graphics card from where and when they began.
 */
import * as THREE from 'three';
import { NOISE2, LIT, lampU } from './dressing.js';
import { NOISE, shared } from './rock.js';

const N = { x: 0, y: 1, z: 0 };
const G = 9.8;
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const A = new THREE.Vector3();
const S = new THREE.Vector3();
const O = new THREE.Vector3();
const C = new THREE.Color();
const rnd = (a, b) => a + Math.random() * (b - a);

/** a broken piece of rock: a ball cut flat on many sides */
function chip() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const cuts = Array.from({ length: 11 }, (_, i) => [new THREE.Vector3().setFromSphericalCoords(1, Math.acos(1 - (2 * (i + 0.5)) / 11), i * 2.4), 0.58 + 0.27 * ((i * 0.618) % 1)]);
  for (let i = 0; i < p.count; i++) {
    O.fromBufferAttribute(p, i);
    for (const [n, d] of cuts) {
      const o = O.dot(n) - d;
      if (o > 0) O.addScaledVector(n, -o);
    }
    p.setXYZ(i, O.x, O.y, O.z);
  }
  g.computeVertexNormals();
  return g;
}

export class Debris {
  /** n: { stones, grit, puffs }; u: what the dust in the air is drawn with (dressing.js, Dust); knock(stone, speed, water): one has struck rock, or a pool */
  constructor(scene, cave, n, u, knock) {
    this.cave = cave;
    this.knock = knock;
    this.time = 0;
    this.stones = Array.from({ length: n.stones }, () => ({ r: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, q: new THREE.Quaternion(), w: new THREE.Vector3(), s: new THREE.Vector3(), t: 0, rest: 0, hits: 0 }));
    this.next = 0;
    this.live = 0;
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0 });
    m.name = 'debris';
    m.onBeforeCompile = (s) => {
      if (shared.tNoise) s.uniforms.tNoise = shared.tNoise;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vD;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvD = position * length(instanceMatrix[0].xyz) + instanceColor.r * 90.;');
      s.fragmentShader = s.fragmentShader
        .replace('void main() {', `varying vec3 vD;\n${NOISE}\nfloat dA, dB;\nvoid main() {`)
        .replace('#include <roughnessmap_fragment>', `dA = n31(vD * 24.); dB = n31(vD * 95.); diffuseColor.rgb *= (.25 + 1.1 * dA * dA + .25 * dA) * (.5 + .95 * dB);\n#include <roughnessmap_fragment>`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ float h = dA * .006 + dB * .002; vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition), a = cross(py, normal), b = cross(normal, px); float d = dot(px, a); normal = normalize(abs(d) * normal - sign(d) * (dFdx(h) * a + dFdy(h) * b)); }`);
    };
    this.o = new THREE.InstancedMesh(chip(), m, n.stones);
    this.o.name = 'debris';
    this.o.count = 0;
    this.o.frustumCulled = false;
    this.o.castShadow = this.o.receiveShadow = true;
    this.o.setColorAt(0, C.setRGB(0.3, 0.26, 0.22));
    this.tint = [0.3, 0.27, 0.23];

    // grit: streams of grains, each falls until the floor below
    const flow = (count, frag, vert) => {
      const g = new THREE.BufferGeometry();
      const [a, b] = [0, 1].map(() => new THREE.BufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage));
      for (let i = 0; i < count; i++) a.array[i * 4 + 3] = -1e4;
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      g.setAttribute('a', a);
      g.setAttribute('b', b);
      const o = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...lampU(), uPx: u.uPx, uAmb: u.uAmb }, vertexShader: vert, fragmentShader: frag }));
      o.frustumCulled = false;
      o.visible = false;
      return { o, a, b, count, next: 0, until: 0 };
    };
    this.grit = flow(
      n.grit,
      'varying vec4 vC; void main(){ vec2 d = gl_PointCoord - .5; if (dot(d, d) > .25) discard; gl_FragColor = vC; }',
      `attribute vec4 a, b; uniform float uTime, uPx; uniform vec3 uAmb; varying vec4 vC; ${LIT}
      void main(){ float t = uTime - a.w; vec3 p = a.xyz + vec3(b.x, 0., b.z) * (1. - exp(-t * 1.1)) / 1.1; p.y += b.y * t - 4.3 * t * t; float id = fract(a.x * 91.7 + a.z * 37.3 + a.w * 13.1);
        vec4 v = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * v; float d = -v.z, px = (.0022 + .0060 * id * id) * 2. * uPx / max(d, .1); gl_PointSize = clamp(px, 1.5, 12.);
        vC = vec4((lit(p) * .30 + uAmb) * vec3(.62, .54, .46) * (.5 + .8 * fract(id * 7.)), min(1., px * .8)); if (t < 0. || p.y < b.w || d < .1) gl_Position = vec4(0., 0., 2., 1.); }`,
    );
    this.puff = flow(
      n.puffs,
      `varying vec4 vC; varying vec3 vS; ${NOISE2}
      void main(){ vec2 d = gl_PointCoord - .5; float r = length(d) * 2.; if (r > 1.) discard; float c = cos(vS.z), s = sin(vS.z); vec2 q = mat2(c, s, -s, c) * d;
        float n = f2(q * 2.6 + vS.xy) * .65 + f2(q * 7.5 - vS.yx) * .35, e = smoothstep(1., .1, r + (n - .45) * 1.5); gl_FragColor = vec4(vC.rgb * (.6 + .8 * n), vC.a * e * e * (.4 + 1.2 * n) * smoothstep(1., .65, r)); }`,
      `attribute vec4 a, b; uniform float uTime, uPx; uniform vec3 uAmb; varying vec4 vC; varying vec3 vS; ${LIT}
      void main(){ float t = uTime - a.w, id = fract(a.x * 51.7 + a.z * 77.3 + a.w * 3.1), life = 4.5 + 4.5 * id, k = t / life, size = b.w * (.7 + .75 * sqrt(max(t, 0.)));
        vec3 p = a.xyz + b.xyz * (1. - exp(-t * 2.2)) / 2.2 + vec3(sin(t * .5 + id * 40.) * .12, -.05 * t, cos(t * .41 + id * 60.) * .12) * min(t, 2.);
        vec4 v = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * v; float d = -v.z; gl_PointSize = min(size * 2. * uPx / max(d, .1), 420.);
        vS = vec3(id * 37., t * .07, id * 6.28 + t * .12 * (id - .5)); vC = vec4((lit(p) * .10 + uAmb) * vec3(.80, .72, .62), smoothstep(0., .25, t) * (1. - k) * (1. - k) * .17 * smoothstep(.35, 1.8, d));
        if (t < 0. || k > 1. || d < .15) gl_Position = vec4(0., 0., 2., 1.); }`,
    );
    this.puff.o.renderOrder = 3;
    scene.add(this.o, this.grit.o, this.puff.o);
  }

  put(f, x, y, z, t, vx, vy, vz, w, life) {
    const i = f.next;
    f.next = (i + 1) % f.count;
    f.a.array.set([x, y, z, t], i * 4);
    f.b.array.set([vx, vy, vz, w], i * 4);
    f.a.addUpdateRange(i * 4, 4);
    f.b.addUpdateRange(i * 4, 4);
    f.a.needsUpdate = f.b.needsUpdate = true;
    f.until = Math.max(f.until, t + life);
  }

  /** a cloud: k, how big */
  dust(x, y, z, k = 1, n = 3, vy = 0) {
    for (let i = 0; i < n; i++) this.put(this.puff, x + rnd(-0.2, 0.2) * k, y + rnd(-0.1, 0.2) * k, z + rnd(-0.2, 0.2) * k, this.time + rnd(0, 0.12), rnd(-0.9, 0.9) * k, rnd(-0.2, 0.7) * k + vy, rnd(-0.9, 0.9) * k, rnd(0.35, 0.7) * k, 9);
  }

  /** grains for a while, out of one crack */
  trickle(x, y, z, n = 40, s = 1.2) {
    const h = this.cave.ray(x, y - 0.15, z, 0, -1, 0, 40, 0);
    for (let i = 0; i < n; i++) this.put(this.grit, x + rnd(-0.1, 0.1), y, z + rnd(-0.1, 0.1), this.time + Math.random() ** 1.6 * s, rnd(-0.35, 0.35), rnd(-0.7, 0), rnd(-0.35, 0.35), y - 0.15 - Math.min(h, 40), 4);
  }

  /** chips off a place on the rock, away from it */
  chips(x, y, z, n, size, speed) {
    const d = this.cave.normal(x, y, z, N);
    const p = [x - N.x * (d - size * 1.5), y - N.y * (d - size * 1.5), z - N.z * (d - size * 1.5)];
    const [nx, ny, nz] = [N.x, N.y, N.z];
    for (let i = 0; i < n; i++) {
      const s = speed * rnd(0.4, 1);
      this.stone(p[0] + nx * 0.03, p[1] + ny * 0.03, p[2] + nz * 0.03, size * rnd(0.35, 1) ** 1.5, nx * s + rnd(-0.7, 0.7) * s, ny * s + rnd(-0.4, 0.9) * s, nz * s + rnd(-0.7, 0.7) * s);
    }
    for (let i = 0; i < n * 3; i++) this.put(this.grit, ...p, this.time, (nx + rnd(-0.8, 0.8)) * speed, (ny + rnd(-0.5, 0.9)) * speed, (nz + rnd(-0.8, 0.8)) * speed, y - 6, 3);
    return p;
  }

  stone(x, y, z, r, vx = 0, vy = 0, vz = 0) {
    const s = this.stones[this.next];
    const i = this.next;
    this.next = (i + 1) % this.stones.length;
    Object.assign(s, { x, y, z, vx, vy, vz, r, t: 0, rest: 0, hits: 0 });
    s.q.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();
    s.w.set(rnd(-5, 5), rnd(-5, 5), rnd(-5, 5));
    s.s.set(rnd(0.75, 1.25), rnd(0.55, 0.9), rnd(0.75, 1.2));
    const k = rnd(0.55, 1.15);
    this.o.setColorAt(i, C.setRGB(this.tint[0] * k, this.tint[1] * k, this.tint[2] * k));
    this.o.instanceColor.needsUpdate = true;
    return s;
  }

  /** a piece of the roof comes down: there, or somewhere round a place (never right on your head). k: 0..1 how much. Gives back where */
  shed(at, k, near = 2, far = 8) {
    for (let t = 0; t < 7; t++) {
      const a = Math.random() * 6.283;
      const d = rnd(near, far);
      const x = at.x + Math.cos(a) * d;
      const z = at.z + Math.sin(a) * d;
      const y = at.y + 0.2;
      if (this.cave.dist(x, y, z) < 0.35 || this.cave.blocked(at.x, y, at.z, x, y, z)) continue;
      const h = this.cave.ray(x, y, z, 0, 1, 0, 26, 0);
      if (!(h < 26) || h < 1) continue;
      this.from(x, y + h - 0.12, z, k);
      return { x, y: y + h, z };
    }
    return null;
  }

  from(x, y, z, k) {
    const n = 2 + Math.round(k * rnd(3, 9));
    for (let i = 0; i < n; i++) this.stone(x + rnd(-0.25, 0.25), y - rnd(0, 0.1), z + rnd(-0.25, 0.25), 0.02 + 0.1 * k * Math.random() ** 1.9, rnd(-0.5, 0.5), rnd(-1, 0), rnd(-0.5, 0.5));
    this.trickle(x, y, z, 40 + Math.round(110 * k), 1 + 1.8 * k);
    this.dust(x, y - 0.1, z, 0.5 + 0.7 * k, 2 + Math.round(3 * k), -1.5);
    // and the air it takes along: a column of dust under the crack
    const h = Math.min(14, this.cave.ray(x, y - 0.15, z, 0, -1, 0, 14, 0));
    const m = Math.min(this.puff.count >> 2, Math.round(h * (0.8 + 1.3 * k)));
    for (let i = 0; i < m; i++) {
      const f = ((i + Math.random()) / m) * h;
      this.put(this.puff, x + rnd(-0.15, 0.15), y - 0.2 - f, z + rnd(-0.15, 0.15), this.time + Math.sqrt((2 * f) / G) + rnd(0, 0.5), rnd(-0.25, 0.25), -2.2, rnd(-0.25, 0.25), rnd(0.35, 0.7) * (0.6 + 0.6 * k), 10);
    }
  }

  update(dt, time, eye) {
    this.time = time;
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    this.grit.o.visible = time < this.grit.until;
    this.puff.o.visible = time < this.puff.until;
    let last = -1;
    this.live = 0;
    for (let i = 0; i < this.stones.length; i++) {
      const s = this.stones[i];
      if (!s.r) {
        this.o.setMatrixAt(i, M.makeScale(0, 0, 0));
        continue;
      }
      last = i;
      this.live++;
      s.t += dt;
      if (!s.rest) this.move(s, dt);
      else s.rest += dt;
      // (it lies there for a while; then, when you are not near, it is gone into the rubble)
      const away = s.rest > 20 && (s.rest > 60 || Math.hypot(s.x - eye.x, s.y - eye.y, s.z - eye.z) > 7);
      s.sink = away ? (s.sink || 0) + dt * 0.5 : 0;
      if (s.sink >= 1 || s.t > 90 || s.y < this.cave.bottom - 20) {
        s.r = 0;
        continue;
      }
      const k = s.r * (1 - (s.sink || 0));
      this.o.setMatrixAt(i, M.compose(O.set(s.x, s.y, s.z), s.q, S.copy(s.s).multiplyScalar(k)));
    }
    this.o.count = last + 1;
    this.o.visible = last >= 0;
    if (last >= 0) this.o.instanceMatrix.needsUpdate = true;
  }

  move(s, dt) {
    const v = Math.hypot(s.vx, s.vy, s.vz);
    const n = Math.min(5, 1 + ((v * dt) / 0.12) | 0);
    const h = dt / n;
    for (let k = 0; k < n; k++) {
      s.vy -= G * h;
      s.x += s.vx * h;
      s.y += s.vy * h;
      s.z += s.vz * h;
      for (const w of this.cave.water) {
        if (s.y > w.y || Math.hypot(s.x - w.c[0], s.z - w.c[1]) > w.r || s.y < w.y - 5) continue;
        if (s.y - s.vy * h > w.y) this.knock?.(s, -s.vy, w);
        const q = Math.exp(-h * 5); // (and sinks, slowly)
        s.vx *= q;
        s.vy *= q;
        s.vz *= q;
      }
      const low = s.r * 0.62;
      if (this.cave.dist(s.x, s.y, s.z) > low) continue;
      const d = this.cave.normal(s.x, s.y, s.z, N, 0.12);
      s.x += N.x * (low - d);
      s.y += N.y * (low - d);
      s.z += N.z * (low - d);
      const vn = s.vx * N.x + s.vy * N.y + s.vz * N.z;
      if (vn >= 0) continue;
      const hit = -vn;
      // what goes into the rock comes back weakly, and crooked: nothing here is round
      const e = hit > 0.7 ? rnd(0.18, 0.42) : 0;
      const grip = hit > 0.7 ? 0.72 : Math.exp(-h * 5);
      const tx = s.vx - N.x * vn;
      const ty = s.vy - N.y * vn;
      const tz = s.vz - N.z * vn;
      const j = hit * 0.16;
      s.vx = tx * grip + N.x * hit * e + rnd(-j, j);
      s.vy = ty * grip + N.y * hit * e + rnd(0, j);
      s.vz = tz * grip + N.z * hit * e + rnd(-j, j);
      // it rolls the way it goes
      A.set(N.y * s.vz - N.z * s.vy, N.z * s.vx - N.x * s.vz, N.x * s.vy - N.y * s.vx).multiplyScalar(1 / Math.max(s.r, 0.02));
      s.w.lerp(A.clampLength(0, 24), 0.7);
      if (hit > 1.2) {
        s.hits++;
        this.knock?.(s, hit);
        if (s.r > 0.03 && hit > 3) this.dust(s.x, s.y, s.z, Math.min(0.9, s.r * 7 + hit * 0.02), 1 + (s.r > 0.06 ? 2 : 0));
        // a big one breaks
        if (s.r > 0.05 && hit > 5 && Math.random() < 0.65) {
          const m = 2 + ((Math.random() * 3) | 0);
          for (let i = 0; i < m; i++) this.stone(s.x + N.x * 0.04, s.y + N.y * 0.04, s.z + N.z * 0.04, s.r * rnd(0.25, 0.55), s.vx + rnd(-1.6, 1.6), s.vy + rnd(0.2, 2), s.vz + rnd(-1.6, 1.6));
          s.r *= 0.72;
        }
      }
      if (N.y > 0.35 && Math.hypot(s.vx, s.vy, s.vz) < 0.22) {
        s.rest = dt;
        return;
      }
    }
    const a = s.w.length();
    if (a > 0.05) s.q.premultiply(Q.setFromAxisAngle(A.copy(s.w).divideScalar(a), a * dt)).normalize();
  }
}
