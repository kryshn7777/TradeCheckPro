/** PITCH - dressing.js: what is in the cave besides stone: sky over the mouth, ferns, falling water, drops, dust, glow-worms, what people left. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { unpack } from './cave.js';
import { shared } from './rock.js';

export const NOISE2 = /* glsl */ `
float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
float f2(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * n2(p); p = p * 2.1 + 3.7; a *= .5; } return s; }`;

/** the lamp's beam and its echo, for small things in the air */
export const LIT = /* glsl */ `
uniform vec3 uLampPos, uLampDir, uLampCol, uBounceP, uBounceC;
vec3 lit(vec3 p){ vec3 d = uLampPos - p; float q = dot(d, d); d /= sqrt(q); vec3 b = uBounceP - p; return uLampCol * smoothstep(.76, .95, dot(-d, uLampDir)) / (q + 3.2) + uBounceC / (dot(b, b) + 2.2); }`;
export const lampU = () => ({ uLampPos: shared.uLampPos, uLampDir: shared.uLampDir, uLampCol: shared.uLampCol, uBounceP: shared.uBounceP, uBounceC: shared.uBounceC, uTime: shared.uTime });

/** grey morning sky through branches, seen from the bottom of a hole */
export function sky() {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(60, 40),
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec3 vP; uniform float uTime; ${NOISE2}
      void main(){ vec2 p = vP.xy + vec2(sin(uTime * .3) * .08, cos(uTime * .23) * .06); float r = length(p);
        vec3 c = mix(vec3(2.6, 2.75, 2.9), vec3(3.6, 3.3, 2.8), smoothstep(14., 0., length(p - vec2(5., -4.)))) * (.72 + .5 * f2(p * .09));
        float b = abs(n2(p * .62 + f2(p * .8) * 2.4) - .5) * 2.; float bv = b + .5 * smoothstep(9., 2., r) - .1, lv = f2(p * 1.7 + 9.) + .24 * smoothstep(3., 13., r) - .06, be = max(.04, fwidth(bv)), le = max(.06, fwidth(lv)); // (an edge is never harder than a point of the picture: else it crumbles into dots)
        float br = smoothstep(.09 - be, .09 + be, bv), leaf = smoothstep(.56 + le, .56 - le, lv);
        gl_FragColor = vec4(c * mix(.05, 1., br * leaf), 1.); }`,
      uniforms: { uTime: shared.uTime },
    }),
  );
  m.rotation.x = Math.PI / 2;
  m.position.set(0, 17, 0);
  m.renderOrder = -1;
  return m;
}

/** dust that hangs in the air round you: seen where the beam is */
export class Dust {
  constructor(scene, n) {
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) p[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.u = { ...lampU(), uCam: { value: new THREE.Vector3() }, uPx: { value: 500 }, uAmb: { value: new THREE.Color(0, 0, 0) } };
    this.o = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: this.u,
        vertexShader: `uniform vec3 uCam, uAmb; uniform float uTime, uPx; varying vec3 vC; ${LIT}
        void main(){ vec3 s = position; float B = 9.; vec3 w = s * B + vec3(sin(uTime * .21 + s.y * 40.) * .3 + uTime * .05 * (s.x - .4), -uTime * (.02 + .05 * s.z) , cos(uTime * .17 + s.x * 40.) * .3);
          w = uCam + mod(w - uCam, B) - B * .5; vec4 v = viewMatrix * vec4(w, 1.); gl_Position = projectionMatrix * v; float d = -v.z;
          float r = .0011 + .0024 * s.x * s.x; float px = r * uPx / max(d, .1); gl_PointSize = clamp(px, 1.4, 9.);
          vC = (lit(w) + uAmb) * .045 * min(1., px * px * .5 + .12) * smoothstep(B * .5, B * .3, length(w - uCam)) * smoothstep(.12, .5, d) * (.6 + .8 * fract(s.y * 17.)); }`,
        fragmentShader: 'varying vec3 vC; void main(){ vec2 d = gl_PointCoord - .5; gl_FragColor = vec4(vC * smoothstep(.5, .1, length(d)), 1.); }',
      }),
    );
    this.o.frustumCulled = false;
    scene.add(this.o);
  }
}

/** drops that let go of the tips and fall */
export class Drips {
  constructor(tips, cave) {
    const N = tips.length;
    const p = new Float32Array(N * 2 * 3);
    const q = new Float32Array(N * 2 * 4);
    this.fall = [];
    tips.forEach((t, i) => {
      const h = Math.min(cave.ray(t[0], t[1] - 0.1, t[2], 0, -1, 0, 40), 40);
      const per = 2.2 + ((i * 7.13) % 5);
      const ph = (i * 3.77) % per;
      this.fall.push({ x: t[0], y: t[1] - h, z: t[2], per, ph, T: Math.sqrt((2 * h) / 9.8), top: t[1] });
      for (let k = 0; k < 2; k++) {
        p.set([t[0], t[1] - 0.05, t[2]], (i * 2 + k) * 3);
        q.set([per, ph, h, k], (i * 2 + k) * 4);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('q', new THREE.BufferAttribute(q, 4));
    this.o = new THREE.LineSegments(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: lampU(),
        vertexShader: `attribute vec4 q; uniform float uTime; varying vec3 vC; ${LIT}
        void main(){ float t = mod(uTime + q.y, q.x); float a = max(0., t - q.w * .012), y = 4.9 * a * a; vec3 p = position; p.y -= min(y, q.z); vC = lit(p) * (y > q.z ? 0. : .8);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
        fragmentShader: 'varying vec3 vC; void main(){ gl_FragColor = vec4(vC, 1.); }',
      }),
    );
    this.o.frustumCulled = false;
  }

  /** the ones that land in this step (for sound and rings on water) */
  landed(t0, t1, out) {
    out.length = 0;
    for (const f of this.fall) {
      const a = (((t0 + f.ph) % f.per) + f.per) % f.per;
      const b = a + (t1 - t0);
      if (a < f.T && b >= f.T) out.push(f);
    }
    return out;
  }
}

/** water that falls down the pitch: thin sheets that break into strands */
export function waterfall(x, z, top, bottom, wide = 0.55, n = 3) {
  const g = new THREE.PlaneGeometry(1, 1, 1, 60);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { ...lampU(), uSeed: { value: 0 }, uAmb: { value: new THREE.Color(0, 0, 0) } },
    vertexShader: `uniform vec3 uLampPos; uniform float uTime; varying vec2 vP; varying vec3 vW; varying float vS;
    void main(){ float k = .5 - position.y; vec4 a = modelMatrix * vec4(0., position.y, 0., 1.); vec3 f = normalize(vec3(cameraPosition.x - a.x, 0., cameraPosition.z - a.z)), s = vec3(f.z, 0., -f.x);
      float w = ${wide.toFixed(2)} * (.55 + 1.15 * k) * (.8 + modelMatrix[0][0] * .2); a.xyz += s * position.x * 2. * w + vec3(sin(k * 9. + uTime * .7), 0., cos(k * 7. + uTime * .9)) * .07 * k; vP = vec2(position.x * 2., a.y); vS = k; vW = a.xyz; gl_Position = projectionMatrix * viewMatrix * a; }`,
    fragmentShader: `varying vec2 vP; varying vec3 vW; varying float vS; uniform float uTime, uSeed; ${NOISE2} ${LIT}
    void main(){ float D = max(${top.toFixed(1)} - vP.y, 0.), fell = D < 4. ? sqrt(D * .204) : .903 + (D - 4.) / 9.5; // when this water left the lip: it falls free, then the air holds it
      float t = mod(uTime, 600.) - fell, x = vP.x * (1. + .10 * sin(D * .8 + uSeed)) * ${wide.toFixed(2)} * (.55 + 1.15 * vS), e = 1. - vP.x * vP.x; e *= e;
      float strand = n2(vec2(x * 11. + uSeed, t * 3.1)) * .6 + n2(vec2(x * 29. + uSeed, t * 7.)) * .4, drop = n2(vec2(x * 60., t * 26. + uSeed)) * .55 + n2(vec2(x * 130., t * 61.)) * .45;
      float d = smoothstep(.42 + .12 * vS, .95, strand * .72 + drop * mix(.30, .55, vS)) * e * smoothstep(0., .01, vS);
      vec3 l = lit(vW) * (.35 + .8 * drop * drop); gl_FragColor = vec4(l * .07, d * mix(.5, .34, vS) * smoothstep(${(bottom + 0.5).toFixed(1)}, ${(bottom + 3).toFixed(1)}, vP.y)); }`,
  });
  const o = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const m = mat.clone();
    m.uniforms = { ...lampU(), uSeed: { value: i * 13.7 } };
    const q = new THREE.Mesh(g, m);
    q.scale.set(1, top - bottom, 1);
    q.position.set(x + (i - 1) * 0.16, (top + bottom) / 2, z + (i === 1 ? 0.14 : -0.06));
    q.frustumCulled = false;
    o.add(q);
  }
  return o;
}

/** glow-worms: blue points on the ceiling and the threads they fish with */
export function glowWorms(w) {
  const n = w.length / 5;
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(n * 3);
  const s = new Float32Array(n);
  const lp = new Float32Array(n * 6);
  const lk = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [x, y, z, l, r] = w.subarray(i * 5, i * 5 + 5);
    p.set([x, y - 0.02, z], i * 3);
    s[i] = r;
    lp.set([x, y, z, x, y - l * 1.6, z], i * 6);
    lk[i * 2 + 1] = 1;
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('s', new THREE.BufferAttribute(s, 1));
  const pts = new THREE.Points(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: shared.uTime, uShy: shared.uShy },
      vertexShader: `attribute float s; uniform float uTime; uniform vec4 uShy; varying float vS; void main(){ vec4 v = viewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * v;
        vS = (1. - uShy.w * smoothstep(8., 4., length(position - uShy.xyz))) * (.55 + s) * (.8 + .2 * sin(uTime * (.5 + s) + s * 90.)); gl_PointSize = clamp(34. / -v.z, 2.2, 22.); }`,
      fragmentShader: 'varying float vS; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = exp(-d * d * 22.) * 7. + exp(-d * 5.) * .55 * smoothstep(1., .6, d); gl_FragColor = vec4(vec3(.10, .72, 1.) * a * vS, 1.); }',
    }),
  );
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
  lg.setAttribute('k', new THREE.BufferAttribute(lk, 1));
  const th = new THREE.LineSegments(
    lg,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: lampU(),
      vertexShader: `attribute float k; varying float vK; varying vec3 vC; ${LIT} uniform float uTime; void main(){ vec3 p = position; p.x += sin(uTime * .8 + p.z * 9.) * .012 * k; vK = k; vC = lit(p); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
      fragmentShader: `varying float vK; varying vec3 vC; void main(){ float b = step(.45, fract(vK * 9.)); gl_FragColor = vec4((vC * .035 + vec3(.002, .02, .03)) * (.35 + b), 1.); }`,
    }),
  );
  const o = new THREE.Group();
  o.add(pts, th);
  o.traverse((q) => (q.frustumCulled = false));
  return o;
}

/** a thing with fewer triangles and one piece for every material it has */
function lighter(name, g, few) {
  g.scene.updateMatrixWorld(true);
  const by = new Map();
  g.scene.traverse((o) => {
    if (!o.isMesh) return;
    const q = o.geometry.clone();
    const at = g.parser.associations.get(o);
    const p = few?.head.parts[`${name}.${at.meshes}.${at.primitives ?? 0}`];
    if (p && p[2] === q.attributes.position.count) q.setIndex(new THREE.BufferAttribute(new Uint32Array(few.at('i', Uint32Array).slice(p[0], p[0] + p[1])), 1));
    else if (q.index) q.setIndex(new THREE.BufferAttribute(Uint32Array.from(q.index.array), 1));
    for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv', 'tangent'].includes(k)) q.deleteAttribute(k);
    q.applyMatrix4(o.matrixWorld);
    by.set(o.material, [...(by.get(o.material) || []), q]);
  });
  const out = new THREE.Group();
  for (const [m, l] of by) {
    // (the lamp's brass says it is clear glass. For one such thing in sight the whole cave is drawn a second time: this was why the camp lagged)
    if (m.transmission) m.transmission = 0;
    const q = l.length > 1 ? mergeGeometries(l) : l[0];
    if (q) out.add(new THREE.Mesh(q, m));
  }
  return out;
}

/** how far down a thing reaches, turned by M */
function low(o, M) {
  let y = 1e9;
  const v = new THREE.Vector3();
  o.traverse((m) => {
    const p = m.geometry?.attributes.position;
    for (let i = 0; p && i < p.count; i += 2) y = Math.min(y, v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).applyMatrix4(M).y);
  });
  return y;
}

/** the things people brought down, and what is left of them */
export class Things {
  /** light: a list of fewer triangles for each (tools/pitch/light.mjs), or nothing: all of them */
  constructor(base, light) {
    this.l = new GLTFLoader();
    this.base = base;
    this.light = light;
    this.files = new Map();
  }

  get(name) {
    this.few ||= this.light ? unpack(this.light).catch(() => null) : Promise.resolve(null);
    if (!this.files.has(name)) this.files.set(name, this.l.loadAsync(`${this.base}${name}/${name}.gltf`).then(async (g) => (name === 'fern_02' ? g.scene : lighter(name, g, await this.few))).catch((e) => (console.warn('[pitch]', name, e.message), null)));
    return this.files.get(name);
  }

  /** everything here, its pictures on the graphics card: nothing stalls when somebody comes upon it. rest: a pause between two pictures, if the game is running already */
  async ready(renderer, rest) {
    const all = Object.values(Things.name).map((n) => this.get(n));
    for (const wait of all) {
      const seen = new Set();
      (await wait)?.traverse((o) => {
        for (const m of [o.material].flat()) for (const k in m || {}) if (m[k]?.isTexture) seen.add(m[k]);
      });
      for (const t of seen) {
        renderer.initTexture(t);
        await rest?.();
      }
    }
  }

  oneOfEach(at, group) {
    return this.place(Object.keys(Things.name).map((k) => [k, ...at, 0, 1]), group, { list: [] });
  }

  static name = { lantern: 'Lantern_01', fern: 'fern_02', crate: 'old_military_crate', jerrycan: 'metal_jerrycan', radio: 'vintage_radio_transceiver', boots: 'rubber_boots', pair: 'rubber_boots', lamp: 'Lantern_01', stool: 'folding_wooden_stool', pot: 'pot_enamel_01', thermos: 'modified_thermos', flashlight: 'vintage_flashlight', gloves: 'garden_gloves_01', medical: 'medical_box', pick: 'picke_dirty_01' };

  /** (of two pairs, one) */
  static only = { pair: /dirty/ };

  /** a camp's things (places.js) as place() takes them: on the ground as it is there */
  static camp({ at: [x, y, z], things }, cave) {
    return things.map(([k, dx, dz, a, tx = 0, tz = 0]) => {
      const h = [[0, 0], [0.16, 0], [-0.16, 0], [0, 0.16], [0, -0.16]].map(([u, v]) => y + 1 - cave.ray(x + dx + u, y + 1, z + dz + v, 0, -1, 0, 3, 0)).sort((p, q) => p - q);
      return [k, x + dx, k === 'pick' ? h[4] + 0.03 : ['gloves', 'flashlight', 'thermos'].includes(k) ? h[3] : h[2], z + dz, a, 1, tx, tz]; // (flat things do not go under among the stones)
    });
  }

  /** put a room's things in (many of one kind: drawn as one) */
  async place(list, group, embers) {
    const by = new Map();
    for (const t of list) by.set(t[0], [...(by.get(t[0]) || []), t]);
    for (const [k, at] of by) {
      const src = Things.name[k] && (await this.get(Things.name[k]));
      if (!src || !group.parent) continue;
      src.updateMatrixWorld(true);
      const parts = [];
      src.traverse((o) => o.isMesh && (!Things.only[k] || Things.only[k].test(o.material.name)) && parts.push(o));
      const kinds = k === 'fern' ? parts : [null];
      for (const m of parts) {
        const mine = k === 'fern' ? at.filter((_, i) => i % kinds.length === parts.indexOf(m)) : at;
        if (!mine.length) continue;
        const im = new THREE.InstancedMesh(m.geometry, m.material, mine.length);
        const M = new THREE.Matrix4();
        const Q = new THREE.Matrix4();
        const base = m.matrixWorld.clone();
        if (k === 'fern') base.setPosition(0, 0, 0);
        mine.forEach((t, i) => {
          M.makeRotationY(t[4]);
          let lift = 0;
          if (t[6] !== undefined) {
            // (tipped over: it lies on what is lowest now)
            M.multiply(Q.makeRotationFromEuler(new THREE.Euler(t[6], 0, t[7])));
            lift = -low(src, M);
          }
          M.scale(new THREE.Vector3(t[5], t[5], t[5]));
          M.setPosition(t[1], t[2] + lift - (k === 'fern' ? 0.03 : 0.01), t[3]);
          im.setMatrixAt(i, Q.multiplyMatrices(M, base));
        });
        if (k === 'fern') {
          m.material.side = THREE.DoubleSide;
          m.material.alphaTest = 0.45;
          m.material.transparent = false;
          m.material.color.set(0.85, 1, 0.7);
        }
        im.castShadow = im.receiveShadow = true;
        im.userData.keep = true;
        im.computeBoundingSphere();
        group.add(im);
      }
      if (k === 'lantern') {
        const [, x, y, z] = at[0];
        const e = { p: new THREE.Vector3(x, y + 0.2, z), c: new THREE.Color(1, 0.5, 0.17), i: 5, flame: true };
        embers.list.push(e);
        const f = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 24, 6) }));
        f.scale.set(1, 1.9, 1);
        f.position.set(x, y + 0.17, z);
        f.userData.keep = true;
        group.add(f);
        group.userData.off = () => embers.list.splice(embers.list.indexOf(e), 1);
      }
    }
  }
}
