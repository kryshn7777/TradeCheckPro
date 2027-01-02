/**
 * PITCH - smoke.js: what comes out of the launcher when it throws: a jet of powder smoke that runs into the torch's beam, slows down, swells, rolls and hangs there. The harder the
 * throw, the more of it, the further and the longer. All of it is worked out on the graphics card from where and when each puff began. And the flash before it, for the blink of an eye.
 */
import * as THREE from 'three';
import { NOISE2, LIT, lampU } from './dressing.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const S = new THREE.Vector3();
const U = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class Smoke {
  /** most: how many puffs there can be; u: what the dust in the air is drawn with (its faint light from everywhere); embers: the small lights (stage.js) */
  constructor(scene, most, u, embers) {
    this.most = most;
    this.next = 0;
    this.until = -1;
    this.few = most < 40;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const at = (n) => new THREE.InstancedBufferAttribute(new Float32Array(most * n), n).setUsage(THREE.DynamicDrawUsage);
    this.a = at(4); // where it began, when
    this.b = at(4); // how fast it went, how large it gets
    this.c = at(3); // how dense, how long it lives, its own number
    for (let i = 0; i < most; i++) this.a.array[i * 4 + 3] = -1e4;
    g.setAttribute('a', this.a);
    g.setAttribute('b', this.b);
    g.setAttribute('c', this.c);
    g.instanceCount = most;
    this.u = { ...lampU(), uAmb: u.uAmb, uFlash: { value: new THREE.Vector4(0, 0, 0, 0) } };
    this.o = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.u,
        vertexShader: `attribute vec4 a, b; attribute vec3 c; uniform float uTime; varying vec2 vQ; varying vec3 vW, vR, vU; varying vec4 vS;
        void main(){ float t = uTime - a.w, k = t / c.y, drag = 4.6; vec3 p = a.xyz + b.xyz * (1. - exp(-t * drag)) / drag;
          p += vec3(sin(t * 1.3 + c.z * 40.) * .05, .10 * t + .05 * t * t, cos(t * 1.1 + c.z * 60.) * .05) * min(t * 1.5, 1.);
          float r = b.w * (.16 + .84 * (1. - exp(-t * 2.6)) + .22 * t);
          vR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); vU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vW = p + (vR * position.x + vU * position.y) * r; vec4 v = viewMatrix * vec4(vW, 1.); gl_Position = projectionMatrix * v; vQ = position.xy;
          float al = c.x * smoothstep(0., .05, t) * pow(max(0., 1. - k), 1.6) * smoothstep(.16, .55, -v.z);
          vS = vec4(c.z * 37., t, al, r); if (t < 0. || k > 1.) gl_Position = vec4(0., 0., 2., 1.); }`,
        // (not a disc but torn cloth: what is thin lets the cave through; a side turned to the lamp is bright, and what lies behind it in the same puff is not)
        fragmentShader: `varying vec2 vQ; varying vec3 vW, vR, vU; varying vec4 vS; uniform vec3 uAmb; uniform vec4 uFlash; ${NOISE2} ${LIT}
        void main(){ float r = dot(vQ, vQ); if (r > 1.) discard; float s = vS.x + vS.y * .5 * (fract(vS.x * 7.) - .5), c = cos(s), q = sin(s); mat2 m = mat2(c, q, -q, c); vec2 p = m * vQ * 1.5 + vS.x;
          vec3 d = uLampPos - vW; d /= length(d); vec2 to = m * vec2(dot(d, vR), dot(d, vU));
          ${this.few ? 'float n = f2(p * 1.5 + vec2(0., -vS.y * .3)), sh = .8 + .3 * dot(to, m * vQ);' : `vec2 w = vec2(f2(p + vec2(0., -vS.y * .35)), f2(p * 1.1 + 7.3 + vS.y * .2)); float n = f2(p * 1.3 + w * 1.9 - vec2(0., vS.y * .2)), sh = clamp(.75 + (n - f2(p * 1.3 + w * 1.9 - vec2(0., vS.y * .2) + to * .34)) * 2.6, .25, 1.5);`}
          float al = vS.z * (1. - r) * smoothstep(.30, .72, n * (1.15 - .45 * r)); if (al < .003) discard;
          vec3 g = uLampPos - vW; vec3 l = (lit(vW) * .021 + uLampCol * .0011 / (dot(g, g) + .6)) * sh + uAmb; // (and what leaks out of the torch to the side)
          vec3 f = uFlash.xyz - vW; l += uFlash.w * vec3(1., .72, .42) / (dot(f, f) + .05);
          gl_FragColor = vec4(l * vec3(.94, .90, .84), al); }`,
      }),
    );
    this.o.name = 'smoke';
    this.o.frustumCulled = false;
    this.o.visible = false;
    this.o.renderOrder = 4;
    scene.add(this.o);
    this.e = { p: new THREE.Vector3(0, 1e4, 0), c: new THREE.Color(1, 0.74, 0.45), i: 0 };
    embers.list.push(this.e);
    this.flash = 0;
  }

  put(time, x, y, z, vx, vy, vz, size, dense, life) {
    const i = this.next;
    this.next = (i + 1) % this.most;
    this.a.array.set([x, y, z, time], i * 4);
    this.b.array.set([vx, vy, vz, size], i * 4);
    this.c.array.set([dense, life, Math.random()], i * 3);
    for (const [q, n] of [[this.a, 4], [this.b, 4], [this.c, 3]]) {
      q.addUpdateRange(i * n, n);
      q.needsUpdate = true;
    }
    this.until = Math.max(this.until, time + life);
  }

  /** a throw. p: the muzzle; d: where it points; k: 0..1 how hard; v: how you move yourself */
  fire(time, p, d, k, v) {
    this.at = time;
    S.crossVectors(d, UP).normalize();
    U.crossVectors(S, d).normalize();
    // the jet: what comes first goes furthest
    const n = Math.round((this.few ? 3 : 6) + (this.few ? 6 : 20) * k);
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      const fast = (2.8 + 11.5 * k) * (1 - 0.88 * f);
      const w = (0.3 + 0.95 * k) * (0.35 + 0.65 * f);
      const [a, b] = [rnd(-w, w), rnd(-w, w)];
      this.put(
        time + 0.06 * f, p.x + d.x * 0.03, p.y + d.y * 0.03, p.z + d.z * 0.03,
        d.x * fast + S.x * a + U.x * b + v.x * 0.6, d.y * fast + S.y * a + U.y * b + v.y * 0.6, d.z * fast + S.z * a + U.z * b + v.z * 0.6,
        (0.15 + 0.27 * k) * (0.65 + 0.7 * (1 - f)) * rnd(0.75, 1.25), (this.few ? 0.6 : 0.46) * rnd(0.75, 1.15), (1.1 + 3.1 * k) * rnd(0.7, 1.2),
      );
    }
    // the ring round the muzzle, when it was pulled hard
    for (let i = 0, m = k > 0.45 ? (this.few ? 3 : 8) : 0; i < m; i++) {
      const a = (i / m) * 6.283 + rnd(0, 0.6);
      const [c, s] = [Math.cos(a) * 2.2 * k, Math.sin(a) * 2.2 * k];
      this.put(time, p.x, p.y, p.z, d.x * 0.5 + S.x * c + U.x * s + v.x * 0.6, d.y * 0.5 + S.y * c + U.y * s + v.y * 0.6, d.z * 0.5 + S.z * c + U.z * s + v.z * 0.6, 0.12 * rnd(0.8, 1.2), 0.3, rnd(0.6, 1.1));
    }
    this.flash = 0.06 + 0.94 * k * k;
    this.e.p.copy(p).addScaledVector(d, 0.12);
  }

  /** drawn to the full, a little of it gets out past the valve */
  leak(time, p, d, v) {
    this.put(time, p.x, p.y, p.z, d.x * 0.2 + rnd(-0.2, 0.2) + v.x, 0.35 + v.y, d.z * 0.2 + rnd(-0.2, 0.2) + v.z, 0.05, 0.16, 0.7);
  }

  update(time) {
    this.o.visible = time < this.until;
    const t = time - (this.at ?? -9);
    const f = t >= 0 && t < 0.09 ? this.flash * (1 - t / 0.09) : 0;
    this.e.i = 7 * f;
    this.u.uFlash.value.set(this.e.p.x, this.e.p.y, this.e.p.z, f * 0.35);
  }
}
