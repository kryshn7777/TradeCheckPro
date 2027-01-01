/**
 * PITCH - fall.js: the waterfall one sees. What moves comes out of water-sim.js (parcels that fall, water that runs on the rock); here it gets its light:
 * every parcel is a smear of strands and drops as long as an eye (or a shutter) is slow, the water on the floor a film of ripples that throws the torch back.
 * Behind them hang two thin sheets (dressing.js, waterfall) for the finest threads, and round the foot of it a mist.
 */
import * as THREE from 'three';
import { Parcels, Runoff } from './water-sim.js';
import { LIT, NOISE2, lampU, waterfall } from './dressing.js';

const HZ = 40;

export class Fall {
  /** file: data/fall.bin.gz; few: for a headset or a telephone; u: what the dust in the air is drawn with */
  constructor(file, cave, kind, few, u) {
    const { head } = file;
    this.lip = head.lip;
    this.vr = kind === 'vr'; // (no exposure to hold it back there)
    const g = file.at(`${kind}Ground`, Float32Array);
    this.run = new Runoff(head.n, head.cell, head.x0, head.z0, g, file.at(`${kind}Water`, Float32Array));
    const n = few ? 760 : 2400;
    this.fall = new Parcels(n, this.lip, (x, y, z) => cave.dist(x, y, z), this.run);
    this.foot = this.lip.y - this.fall.deep;
    this.owed = 0;
    this.o = new THREE.Group();
    this.o.name = 'fall';
    this.o.visible = false;
    this.u = { ...lampU(), uAmb: u.uAmb, uPx: u.uPx, uFoot: { value: new THREE.Vector3(head.foot[0], this.foot, head.foot[1]) } };

    const { lip } = this;
    const sheets = waterfall((lip.x + head.foot[0]) / 2, (lip.z + head.foot[1]) / 2, lip.y + 0.2, this.foot, 0.34, 2);
    this.o.add(this.parcels(n, few), this.film(head, g), this.mist(few ? 16 : 40), sheets);
  }

  parcels(n, few) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('p', (this.P = new THREE.InstancedBufferAttribute(this.fall.p, 4).setUsage(THREE.DynamicDrawUsage)));
    g.setAttribute('v', (this.V = new THREE.InstancedBufferAttribute(this.fall.v, 4).setUsage(THREE.DynamicDrawUsage)));
    g.instanceCount = n;
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this.u,
      vertexShader: /* glsl */ `attribute vec4 p, v; uniform float uTime; uniform vec3 uAmb; varying vec2 vU; varying vec4 vC; varying vec3 vS; ${LIT}
      void main(){
        float id = fract(float(gl_InstanceID) * .61803), id2 = fract(float(gl_InstanceID) * .75488), one = step(1.5, v.w);
        vec3 c = (viewMatrix * vec4(p.xyz, 1.)).xyz, d = mat3(viewMatrix) * v.xyz; float fast = length(d), far = -c.z;
        vec3 t = d / max(fast, .01), s = cross(t, normalize(c)); s /= max(length(s), .05);
        // as long as it moves while the eye looks; the further it has come, the wider it has torn
        float fell = clamp((${this.lip.y.toFixed(2)} - p.y) / ${this.fall.deep.toFixed(2)}, 0., 1.);
        float w = mix(mix(.035, .105, sqrt(fell)) * (.5 + 1.1 * id * id) * ${few ? '1.55' : '1.'}, .006 + .016 * id, one) * p.w, l = mix(.10 + fast * .046, .012 + fast * .017, one) * (.8 + .5 * id2) * ${few ? '1.25' : '1.'};
        gl_Position = projectionMatrix * vec4(c + t * position.y * l + s * position.x * max(w, .0009 * far), 1.);
        vU = position.xy; vS = vec3(id * 61., mix(3.5, 1., one), one);
        float flash = pow(fract(id * 17. + uTime * (3. + 5. * id2)), 9.);
        vC = vec4((lit(p.xyz) * (.032 + .036 * id2 + .20 * flash * (.3 + one)) * ${this.vr ? '.55' : '.85'} + uAmb) * vec3(.93, .98, 1.), mix(.34, .55, one) * smoothstep(.15, .9, far) * (one > .5 ? 1. : mix(1., .8, fell)));
        if (v.w < .5 || far < .1) gl_Position = vec4(0., 0., 2., 1.);
      }`,
      fragmentShader: /* glsl */ `varying vec2 vU; varying vec4 vC; varying vec3 vS; ${NOISE2}
      void main(){
        float ex = 1. - vU.x * vU.x, ey = 1. - vU.y * vU.y; if (vS.z > .5){ gl_FragColor = vec4(vC.rgb, vC.a * ex * ey); return; }
        // threads, each with its own beginning and end, beaded with drops where the stream is old
        float a = n2(vec2(vU.x * 7. + vS.x, vU.y * .9 + vS.x * 3.)), b = n2(vec2(vU.x * 19. - vS.x, vU.y * 2.6 + vS.x)), c = n2(vec2(vU.x * 31. + vS.x * 2., vU.y * 17.)), from = n2(vec2(vU.x * 9. + vS.x * 5., 3.)) * .9;
        float k = smoothstep(.40, .80, a * .45 + b * .42 + c * .28 - .04) * ex * smoothstep(0., .75, ey - from * .6); gl_FragColor = vec4(vC.rgb * (.5 + 1.1 * c * c + .5 * b), vC.a * k);
      }`,
    });
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    o.renderOrder = 2;
    return o;
  }

  film(head, ground) {
    const n = head.n;
    const p = new Float32Array(n * n * 3);
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k += 3) p.set([head.x0 + i * head.cell, ground[j * n + i], head.z0 + j * head.cell], k);
    const ix = [];
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const q = [j * n + i, j * n + i + 1, (j + 1) * n + i, (j + 1) * n + i + 1];
        const h = q.map((c) => ground[c]);
        if (Math.min(...h) < -1e8 || Math.max(...h) - Math.min(...h) > 0.5) continue;
        ix.push(q[0], q[2], q[1], q[1], q[2], q[3]);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setIndex(ix);
    this.tex = new THREE.DataTexture(this.run.picture(), n, n, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { ...this.u, tRun: { value: this.tex } },
      vertexShader: /* glsl */ `uniform highp sampler2D tRun; varying vec3 vW, vN; varying vec4 vR;
      vec4 run(ivec2 q){ return texelFetch(tRun, clamp(q, ivec2(0), ivec2(${n - 1})), 0); }
      void main(){
        ivec2 q = ivec2(gl_VertexID % ${n}, gl_VertexID / ${n}); vR = run(q); vec3 p = position; p.y += vR.x - .006;
        // (the slope of the water itself: where it stands deep it is level, whatever the rock does)
        vec2 s = vec2(run(q + ivec2(1, 0)).x - run(q - ivec2(1, 0)).x, run(q + ivec2(0, 1)).x - run(q - ivec2(0, 1)).x); vN = vec3(-s.x, ${(head.cell * 2).toFixed(4)}, -s.y);
        vW = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
      }`,
      fragmentShader: /* glsl */ `varying vec3 vW, vN; varying vec4 vR; uniform vec3 uAmb, uFoot; uniform float uTime; ${NOISE2} ${LIT}
      vec3 nd(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f), du = 6. * f * (1. - f); float a = h2(i), b = h2(i + vec2(1, 0)), c = h2(i + vec2(0, 1)), d = h2(i + vec2(1, 1)), k = a - b - c + d;
        return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx)); }
      void main(){
        float h = vR.x; if (h < .0018 || vN.y * vN.y < .1 * dot(vN, vN)) discard; // (it does not stand on a wall)
        vec3 V = cameraPosition - vW; float far = length(V); V /= far;
        vec2 f = clamp(vR.zw, -1.4, 1.4); float s = length(f), near = 1. - smoothstep(7., 16., far);
        // ripples go with the water: two pictures of them, each pulled along for a while, one takes over from the other
        float a = fract(uTime * .8), b = fract(uTime * .8 + .5), w = abs(a * 2. - 1.); vec3 r = vec3(0);
        r += (nd((vW.xz - f * a * 1.25) * 13.) + nd((vW.xz - f * a * 1.25) * 31. + 7.) * .6 * near) * (1. - w); r += (nd((vW.xz - f * b * 1.25) * 13. + 40.) + nd((vW.xz - f * b * 1.25) * 31. + 90.) * .6 * near) * w;
        // and rings run out from where it strikes
        vec2 c = vW.xz - uFoot.xz; float d = length(c), hit = exp(-d * .75); c /= d + .01;
        float n1 = n2(vW.xz * 5. + uTime * 3.), ring = cos(d * 27. - uTime * 15. + n1 * 5.) * .30 + cos(d * 43. - uTime * 22. - n1 * 7.) * .22;
        vec3 N = normalize(vec3(vN.xz * .5 / max(vN.y, .05) + r.yz * (.020 + .075 * min(s, 1.) + .10 * hit) + c * ring * (hit * .8 + .05) * smoothstep(.004, .03, h), 1.).xzy);
        vec3 l = uLampPos - vW; float q = dot(l, l); l /= sqrt(q); vec3 H = normalize(l + V); float F = .02 + .98 * pow(1. - max(dot(N, V), 0.), 5.);
        vec3 L = lit(vW); float nh = max(dot(N, H), 0.), glint = pow(nh, 900.) * 6. + pow(nh, 130.) * .05;
        // froth: in the torn places of the ripples, where it is young
        float foam = vR.y + hit * .28, bub = nd(vW.xz * 60. + f * uTime * .2).x * .5 + n2(vW.xz * 140.) * .5; foam = smoothstep(.62, 1.02, foam * .95 + r.x * .30 + bub * .28) * smoothstep(.002, .012, h);
        float edge = smoothstep(.0018, .007, h) * smoothstep(.32, .62, normalize(vN).y) * smoothstep(.36, .12, vW.y - uFoot.y), deep = 1. - exp(-h * 9.);
        vec3 G = L * glint * .16 * (F * 6. + .2), col = G / (1. + G) + (L * .10 + uAmb) * F + L * foam * ${this.vr ? '.016' : '.020'} * (.45 + 1.1 * bub) * vec3(.95, .99, 1.) + L * deep * vec3(.004, .010, .010);
        float al = clamp(deep * .55 + F * .6 + foam * .75 + .10, 0., .93) * edge; gl_FragColor = vec4(col * edge, al);
      }`,
    });
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    o.renderOrder = 1;
    return o;
  }

  /** spray that hangs and drifts round its foot; the card moves it */
  mist(n) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: n * 3 }, () => Math.random()), 3));
    const o = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: this.u,
        vertexShader: /* glsl */ `uniform vec3 uFoot, uAmb; uniform float uTime, uPx; varying vec4 vC; varying vec3 vS; ${LIT}
        void main(){ vec3 s = position; float per = 2.6 + 2.8 * s.x, t = uTime / per + s.y * 7., k = fract(t), turn = floor(t), a = fract(s.z * 3.7 + turn * .618) * 6.283, out1 = (1. - exp(-k * 2.6));
          vec3 p = uFoot + vec3(cos(a), 0., sin(a)) * (.2 + (1.3 + 1.7 * s.x) * out1) + vec3(0., .15 + (1.9 * s.z + .5) * out1 - .7 * k * k, 0.);
          vec4 v = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * v; float d = -v.z; gl_PointSize = min((.35 + 1.15 * k) * uPx / max(d, .1), 400.); vS = vec3(s.xy * 31. + turn, a);
          vC = vec4((lit(p) * ${this.vr ? '.010' : '.016'} + uAmb) * vec3(.9, .97, 1.), .26 * smoothstep(0., .1, k) * (1. - k) * smoothstep(.4, 2., d)); if (d < .15) gl_Position = vec4(0., 0., 2., 1.); }`,
        fragmentShader: /* glsl */ `varying vec4 vC; varying vec3 vS; ${NOISE2}
        void main(){ vec2 d = gl_PointCoord - .5; float r = length(d) * 2.; if (r > 1.) discard; float c = cos(vS.z), s = sin(vS.z), n = f2(mat2(c, s, -s, c) * d * 3.2 + vS.xy), e = smoothstep(1., .1, r + (n - .45) * 1.4);
          gl_FragColor = vec4(vC.rgb * (.6 + .8 * n), vC.a * e * e * smoothstep(1., .65, r)); }`,
      }),
    );
    o.frustumCulled = false;
    o.renderOrder = 3;
    return o;
  }

  /** metres of water on the floor at a place (0: none, or another floor) */
  depth(x, y, z) {
    const f = this.run.floor(x, z);
    if (f < -1e8 || Math.abs(y - f) > 0.9) return 0;
    const c = this.run.at(x, z);
    return c < 0 ? 0 : this.run.h[c];
  }

  /** someone steps into it */
  tread(x, y, z) {
    if (this.depth(x, y, z) > 0.008) for (let i = 0; i < 3; i++) this.run.rain(x + (Math.random() - 0.5) * 0.25, z + (Math.random() - 0.5) * 0.25, 0, 0.5);
  }

  /** as if it had always run (done while the cave is being opened: it takes as long as several pictures) */
  fill() {
    this.fall.fill();
  }

  /** eye: where it is seen from; you: who may stand in it */
  update(dt, eye, you, near) {
    const d = Math.hypot(eye.x - this.lip.x, eye.z - this.lip.z);
    const on = near && d < 45 && eye.y > this.foot - 9 && eye.y < this.lip.y + 30;
    this.o.visible = on;
    if (!on || !(dt > 0)) return;
    this.owed = Math.min(0.06, this.owed + dt);
    // (always the same step, as often as it takes: a slow frame must not change how water falls)
    while (this.owed >= 1 / HZ) {
      this.owed -= 1 / HZ;
      this.fall.step(1 / HZ, you);
      if ((this.odd = !this.odd)) this.run.step(2 / HZ);
      this.fresh = true;
    }
    if (this.fresh) {
      this.P.needsUpdate = this.V.needsUpdate = true;
      if (this.odd) {
        this.run.picture();
        this.tex.needsUpdate = true;
      }
      this.fresh = false;
    }
  }
}
