/** PITCH - rope.js: the rope you hang on, two twisted strands with a red mark, slack or taut, round every corner it lies against; and its hook. */
import * as THREE from 'three';
import { shared } from './rock.js';

const N = 90;
const A = new THREE.Vector3();
const B = new THREE.Vector3();
const T = new THREE.Vector3();

export class RopeView {
  constructor(scene) {
    const g = (this.g = new THREE.BufferGeometry());
    this.p = new Float32Array(N * 2 * 3);
    this.t = new Float32Array(N * 2 * 3);
    this.s = new Float32Array(N * 2 * 2);
    const ix = [];
    for (let i = 0; i < N - 1; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(ix);
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tan', new THREE.BufferAttribute(this.t, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('s', new THREE.BufferAttribute(this.s, 2).setUsage(THREE.DynamicDrawUsage));
    this.m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        uniforms: { uLampPos: shared.uLampPos, uLampDir: shared.uLampDir, uLampCol: shared.uLampCol, uBounceP: shared.uBounceP, uBounceC: shared.uBounceC, uAmb: { value: new THREE.Color() } },
        vertexShader: `attribute vec3 tan; attribute vec2 s; varying vec2 vS; varying vec3 vW, vT, vB, vV;
          void main(){ vec3 v = normalize(cameraPosition - position); vec3 b = normalize(cross(tan, v)); float d = length(cameraPosition - position); float r = max(.0068, d * .0009);
          vec3 p = position + b * s.x * r; vS = s; vW = p; vT = tan; vB = b; vV = v; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
        fragmentShader: `varying vec2 vS; varying vec3 vW, vT, vB, vV; uniform vec3 uLampPos, uLampDir, uLampCol, uBounceP, uBounceC, uAmb;
          void main(){ float x = vS.x; float z = sqrt(max(0., 1. - x * x)); float tw = vS.y * 46.; float a = asin(clamp(x, -1., 1.));
          float st = sin(tw + a * 1.6), fine = sin((tw - a * 1.4) * 5.) * .5 + .5; float ridge = pow(abs(st), .6);
          vec3 n = normalize(vB * x + vV * z + vT * cos(tw + a * 1.6) * .55);
          vec3 c = mix(vec3(.50, .43, .33), vec3(.42, .06, .045), step(.86, sin(tw * .5 + a * .8))) * (.35 + .65 * ridge) * (.72 + .28 * fine);
          vec3 d = uLampPos - vW; float q = dot(d, d); d /= sqrt(q); vec3 bo = uBounceP - vW; float bq = dot(bo, bo);
          vec3 l = uLampCol * smoothstep(.72, .95, dot(-d, uLampDir)) * (max(dot(n, d), 0.) * .85 + .12) / (q + 3.2) * .318 + uBounceC * (.5 + .5 * dot(n, bo / sqrt(bq))) / (bq + 2.2) + uAmb;
          gl_FragColor = vec4(c * l * 1.2, 1.); }`,
      }),
    );
    this.m.frustumCulled = false;
    this.m.visible = false;
    scene.add(this.m);
    // the hook: three claws on a shaft
    const steel = new THREE.MeshStandardMaterial({ color: 0x8b8a86, metalness: 0.9, roughness: 0.42 });
    this.hook = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.13, 8), steel);
    this.hook.add(shaft);
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.0065, 6, 14, Math.PI * 0.95), steel);
      const h = new THREE.Group();
      c.position.set(0.045, 0.055, 0);
      c.rotation.z = Math.PI;
      h.rotation.y = (i * Math.PI * 2) / 3;
      h.add(c);
      this.hook.add(h);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.004, 6, 14), steel);
    ring.position.y = -0.075;
    this.hook.add(ring);
    this.hook.traverse((o) => (o.castShadow = true));
    this.hook.visible = false;
    scene.add(this.hook);
    this.swing = 0;
  }

  update(dt, pl, cam, amb, from) {
    const R = pl.rope;
    const h = pl.hook;
    this.m.visible = this.hook.visible = !!(R || h);
    if (!R && !h) return;
    this.m.material.uniforms.uAmb.value.setRGB(...amb);
    // from the hand: low, left of the eye
    if (from) A.copy(from);
    else A.set(-0.2, -0.34, -0.22).applyQuaternion(cam.quaternion).add(cam.position);
    let pts;
    let slack = 0;
    if (h) {
      const k = Math.min(1, h.t / h.max);
      const l = Math.min(h.t, h.max);
      const e = [h.ox + h.dx * l, h.oy + h.dy * l, h.oz + h.dz * l];
      if (h.back) {
        // it falls, and comes home
        const m = [h.ox + h.dx * h.max, h.oy + h.dy * h.max, h.oz + h.dz * h.max];
        for (let i = 0; i < 3; i++) e[i] = [A.x, A.y, A.z][i] + (m[i] - [A.x, A.y, A.z][i]) * k;
        e[1] -= Math.min(2.6, h.max * 0.16) * Math.sin(Math.PI * k);
      }
      pts = [[A.x, A.y, A.z], e];
      slack = h.back ? 0.25 * k : 0.05 * h.t * (1 - k);
      this.hook.quaternion.setFromUnitVectors(T.set(0, 1, 0), B.set(h.dx, h.dy, h.dz));
    } else {
      pts = [[A.x, A.y, A.z], ...R.pts.map((p) => [p.x, p.y, p.z]).reverse()];
      const a = R.pts.at(-1);
      const d = Math.hypot(a.x - pl.x, a.y - pl.y - 1.18, a.z - pl.z);
      slack = Math.sqrt(Math.max(0, (R.len - pl.fixed()) ** 2 - d * d)) * 0.42;
      const f = R.pts[0];
      this.hook.quaternion.setFromUnitVectors(T.set(0, 1, 0), B.set(-f.nx, -f.ny, -f.nz));
    }
    const e = pts.at(-1);
    this.hook.position.set(...e);
    let L = 0;
    const len = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1], p[2] - pts[i][2]));
    for (const l of len) L += l;
    let seg = 0;
    let done = 0;
    this.sl = (this.sl ?? slack) + (slack - (this.sl ?? slack)) * (1 - Math.exp(-dt * 9));
    const put = (i, x, y, z) => {
      this.p.set([x, y, z, x, y, z], i * 6);
    };
    for (let i = 0; i < N; i++) {
      const s = (i / (N - 1)) ** 1.5 * L;
      while (seg < len.length - 1 && s > done + len[seg]) done += len[seg++];
      const k = Math.min(1, (s - done) / (len[seg] || 1));
      const a = pts[seg];
      const b = pts[seg + 1];
      const sag = seg === 0 ? Math.min(this.sl, 5) * 4 * k * (1 - k) : 0;
      put(i, a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k - sag, a[2] + (b[2] - a[2]) * k);
      this.s.set([-1, L - s, 1, L - s], i * 4);
    }
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1) * 6;
      const b = Math.min(N - 1, i + 1) * 6;
      T.set(this.p[b] - this.p[a], this.p[b + 1] - this.p[a + 1], this.p[b + 2] - this.p[a + 2]).normalize();
      this.t.set([T.x, T.y, T.z, T.x, T.y, T.z], i * 6);
    }
    for (const k of ['position', 'tan', 's']) this.g.attributes[k].needsUpdate = true;
  }
}
