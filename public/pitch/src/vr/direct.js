/**
 * PITCH - vr/direct.js: in the place of post.js, for a headset: no picture is made and worked over, everything goes straight to the two eyes. What is left to do here:
 * the exposure, the water's own surface, the glow round small lights, and the one veil that lies over everything (black when you sleep or die, red when you are hurt,
 * the narrow view while you are moved, if you want it).
 */
import * as THREE from 'three';
import { shared, AMBIENT, NOISE } from '../rock.js';
import { sky, toEye } from './look.js';

const M = new THREE.Matrix4();

/** the lamp's shadow as a depth picture the graphics card itself compares and smooths; its colours are for three's own materials */
function shade(renderer, light, n) {
  const d = new THREE.DepthTexture(n, n, THREE.UnsignedIntType);
  d.compareFunction = THREE.LessEqualCompare;
  d.minFilter = d.magFilter = THREE.LinearFilter;
  light.shadow.map = new THREE.WebGLRenderTarget(n, n, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: d });
  light.shadow.mapSize.set(n, n);
  light.shadow.camera.updateProjectionMatrix();
  renderer.initRenderTarget(light.shadow.map); // (read before it is first drawn)
  return d;
}

export class Direct {
  constructor(renderer, tier, scene, lamp) {
    this.r = renderer;
    this.tier = tier;
    this.u = { uAmb: sky.uAmb, uGlowP: sky.uGlowP, uGlowC: sky.uGlowC };
    this.lens = { uniforms: { uExp: { value: 1 }, uHurt: { value: 0 } } };
    this.air = { uniforms: { uMist: sky.uMist, uSunOn: sky.uSunOn, uSun: sky.uSun, uFall: sky.uFall } };
    this.water = { uniforms: { uRing: { value: Array.from({ length: 6 }, () => new THREE.Vector3(0, 0, -99)) } } };
    this.bright = 1;
    this.pools = [];
    this.scene = scene;
    this.lamp = lamp;
    this.pixels = { value: 0.0006 };
    sky.tShade.value = shade(renderer, lamp, tier.shadow);
    sky.tCookie.value = lamp.map;
    scene.add((this.glow = this.halos()), (this.veil = this.cover()));
  }

  size() {}

  /** the glow that hangs in the mist round a flare, a lantern, its eyes, the torch's own glass */
  halos() {
    const n = 5;
    const g = new THREE.BufferGeometry();
    const p = [];
    const ix = [];
    for (let i = 0; i < n; i++) {
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push(x, y, i);
      ix.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(ix);
    this.torchGlow = { value: new THREE.Vector4(0, 0, 0, 0) };
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uGlowP: sky.uGlowP, uGlowC: sky.uGlowC, uMist: sky.uMist, uTorch: this.torchGlow },
        vertexShader: `uniform vec3 uGlowP[4]; uniform vec3 uGlowC[4]; uniform vec4 uTorch; varying vec2 vQ; varying vec3 vC; varying float vR;
          void main(){ int i = int(position.z + .5); vec3 c = i < 4 ? uGlowP[i] : uTorch.xyz; vC = i < 4 ? uGlowC[i] : vec3(1., .96, .88) * uTorch.w; float s = max(vC.r, max(vC.g, vC.b)); vR = i < 4 ? clamp(.35 + s * .05, .4, 1.7) : .22;
            vec4 v = viewMatrix * vec4(c, 1.); v.xyz *= 1. - min(.14 / length(v.xyz), .5); v.xy += position.xy * vR; vQ = position.xy; gl_Position = s < .01 ? vec4(2., 2., 2., 1.) : projectionMatrix * v; }`,
        fragmentShader: `varying vec2 vQ; varying vec3 vC; varying float vR; uniform float uMist;
          void main(){ float d = length(vQ); if (d > 1.) discard; float h = d * vR + .035; vec3 q = vC * ((1. / h - 1. / (vR + .035)) * uMist * .0135 + .0006 / (h * h)) * (1. - d * d); q *= .62 / (1. + .85 * max(q.r, max(q.g, q.b))); // (it fades all the way: never a disc)
            gl_FragColor = vec4(q, 1.); }`,
      }),
    );
    m.frustumCulled = false;
    m.renderOrder = 5;
    toEye(m);
    return m;
  }

  /** what lies over the eyes. Worked out from the direction one looks, so that both eyes see one picture */
  cover() {
    const u = (this.v = { uBlack: { value: 0 }, uWhite: { value: 0 }, uHurt: this.lens.uniforms.uHurt, uNarrow: { value: 0 }, uWet: { value: 0 } });
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: u,
        vertexShader: 'varying vec2 vD; void main(){ gl_Position = vec4(position.xy, 0., 1.); vD = (position.xy + projectionMatrix[2].xy) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]); }',
        fragmentShader: `varying vec2 vD; uniform float uBlack, uWhite, uHurt, uNarrow, uWet;
          void main(){ float r = length(vD); float h = clamp(uHurt, 0., 1.) * smoothstep(.25, 1.05, r) * .85, w = uWet * .75, t = uNarrow * smoothstep(1.15 - .62 * uNarrow, 1.45 - .62 * uNarrow, r);
            vec3 c = mix(vec3(.16, .002, 0.), vec3(.02, .09, .10), w * (1. - h)); float a = 1. - (1. - h) * (1. - w); c = mix(c, vec3(0.), max(t, uBlack)); a = max(a, max(t, uBlack)); c = mix(c, vec3(.93, .97, 1.), uWhite); a = max(a, uWhite); gl_FragColor = vec4(c, a); }`,
      }),
    );
    m.frustumCulled = false;
    m.renderOrder = 900;
    return m;
  }

  /** still water: how deep it is under every point is asked of the cave once; what stands over it is looked up in a picture made from its middle */
  pour(cave, w, cube, high) {
    const A = 72;
    const R = 26;
    const p = [];
    const d = [];
    const ix = [];
    for (let r = 0; r <= R; r++)
      for (let a = 0; a < A; a++) {
        const k = (r / R) * w.r;
        const x = w.c[0] + Math.cos((a / A) * 2 * Math.PI) * k;
        const z = w.c[1] + Math.sin((a / A) * 2 * Math.PI) * k;
        const h = cave.dist(x, w.y - 0.02, z) < 0 ? 0 : Math.min(7, cave.ray(x, w.y - 0.02, z, 0, -1, 0, 7, 0));
        p.push(x, w.y, z);
        d.push(h);
        if (r < R) {
          const i = r * A + a;
          const j = r * A + ((a + 1) % A);
          ix.push(i, j, i + A, j, j + A, i + A);
        }
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('deep', new THREE.Float32BufferAttribute(d, 1));
    g.setIndex(ix);
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { ...shared, ...sky, uRing: this.water.uniforms.uRing, tCube: { value: cube }, uMid: { value: new THREE.Vector4(w.c[0], w.y + 1, w.c[1], high) }, uFlow: { value: new THREE.Vector3(...(w.flow || [0, 0, 0])) } },
        vertexShader: 'attribute float deep; varying vec3 vW; varying float vH; void main(){ vW = position; vH = deep; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
        fragmentShader: `varying highp vec3 vW; varying float vH; uniform samplerCube tCube; uniform vec4 uMid; uniform vec3 uFlow; uniform float uTime; uniform vec3 uLampPos, uLampDir, uLampCol, uAmb, uRing[6], uGlowP[4], uGlowC[4]; uniform int uGlows;
          ${NOISE} ${AMBIENT}
          void main(){
            vec3 V = cameraPosition - vW; float t = length(V); V /= t; vec2 p = vW.xz - uFlow.xy * uTime, g = vec2(0); float e = .06, k = 1. / (1. + t * .09);
            float a = n31(vec3(p * 1.7, uTime * .28)); g += (vec2(n31(vec3((p + vec2(e, 0)) * 1.7, uTime * .28)), n31(vec3((p + vec2(0, e)) * 1.7, uTime * .28))) - a) / e * .012 * k;
            a = n31(vec3(p * 6.1, uTime * .5)); g += (vec2(n31(vec3((p + vec2(e, 0)) * 6.1, uTime * .5)), n31(vec3((p + vec2(0, e)) * 6.1, uTime * .5))) - a) / e * .0024 * k; g *= 1. + 5. * uFlow.z; p = vW.xz;
            for (int i = 0; i < 6; i++){ float s = uTime - uRing[i].z; if (s < 0. || s > 5.) continue; vec2 v = p - uRing[i].xy; float r = length(v) + 1e-3, w = r - s * .85; g += v / r * sin(w * 21.) * exp(-w * w * 9.) * .16 * exp(-s * .9) / (.5 + r); }
            vec3 n = normalize(vec3(-g.x, 1., -g.y)); if (V.y < 0.) n = -n;
            float nv = clamp(dot(V, n), 0., 1.), F = .02 + .98 * pow(1. - nv, 5.);
            vec3 r = reflect(-V, n), q = vW + r * (uMid.w / max(r.y, .12)); vec3 up = textureCube(tCube, (q - uMid.xyz) * vec3(-1., 1., 1.)).rgb + bounce(vW + r * 3., -r) * .22 + uAmb * .4;
            vec3 c = F * up, l = uLampPos - vW; float ld = dot(l, l); l /= sqrt(ld);
            c += uLampCol * smoothstep(.78, .96, dot(-l, uLampDir)) * pow(max(dot(n, normalize(l + V)), 0.), 900.) * 26. * F / (ld + .5);
            for (int i = 0; i < uGlows; i++){ vec3 o = uGlowP[i] - vW; float gd = dot(o, o); o /= sqrt(gd); c += uGlowC[i] * pow(max(dot(n, normalize(o + V)), 0.), 500.) * 9. * F / (gd + .4); }
            float foam = 0.;
            if (uFlow.z > .2){ vec2 d = normalize(uFlow.xy), w = p - uFlow.xy * uTime * 1.15; vec3 u = vec3(dot(w, d) * .8, dot(w, vec2(-d.y, d.x)) * 2.1, uTime * .5);
              float big = n31(u * .7), l1 = 1. - abs(n31(u * 2.3 + big * 1.5) * 2. - 1.), l2 = 1. - abs(n31(u * 6.1 + l1) * 2. - 1.);
              foam = smoothstep(.6, 1.08, l1 * .5 + l2 * .5 + .34 * smoothstep(.9, 0., vH) + .34 * (big - .5)) * (.45 + .55 * n31(u * 17.)) * uFlow.z * .9 * smoothstep(34., 6., t);
              c = mix(c, bounce(vW, n) * .6 + uAmb * 2. + uLampCol * smoothstep(.78, .96, dot(-l, uLampDir)) * max(dot(l, n), 0.) * .0075 / (ld + .5), foam); }
            gl_FragColor = vec4(c, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
            gl_FragColor.a = V.y < 0. ? .55 : max(foam, (1. - pow(1. - F, .4545))) * smoothstep(0., .05, vH); // (the glass works in light as the eye sees it; what the water swallows, the stone under it knows: look.js)
          }`,
      }),
    );
    m.material.userData.eye = true;
    m.renderOrder = 2;
    m.userData.room = w.room;
    this.pools.push(m);
    this.scene.add(m);
    return m;
  }

  /** the exposure and the lights, just before the picture */
  render(scene, cam, light, here) {
    const { r } = this;
    const L = this.lens.uniforms;
    r.toneMappingExposure = sky.uExp.value = L.uExp.value * this.bright;
    let n = 0;
    sky.uGlowC.value.forEach((c, i) => c.x + c.y + c.z > 0.02 && (n = i + 1));
    sky.uGlows.value = n;
    sky.uLampOn.value = light.visible && light.intensity > 0 ? 1 : 0;
    sky.uShadeM.value = light.shadow.matrix;
    for (const p of this.pools) p.visible = Math.abs(p.userData.room - here) <= 1;
    const v = this.v;
    this.veil.visible = v.uBlack.value > 0.002 || v.uWhite.value > 0.002 || v.uHurt.value > 0.01 || v.uNarrow.value > 0.01 || v.uWet.value > 0.01;
    r.render(scene, cam);
  }
}

/** how the cave looks from a pool's middle, by its own light: worms, daylight, no torch */
export function around(renderer, scene, rooms, hide, w) {
  const t = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false });
  const c = new THREE.CubeCamera(0.1, 80, t);
  c.position.set(w.c[0], w.y + 1, w.c[1]);
  const was = hide.map((o) => o.visible);
  for (const o of hide) o.visible = false;
  const { uLampOn, uMist } = sky;
  const b = shared.uBounceC.value.clone();
  const lc = shared.uLampCol.value.clone();
  const mist = uMist.value;
  uMist.value = 0;
  uLampOn.value = 0;
  shared.uBounceC.value.set(0, 0, 0);
  shared.uLampCol.value.set(0, 0, 0);
  const f = rooms.frusta;
  rooms.frusta = [];
  rooms.cull(c.position, 90);
  const auto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  c.update(renderer, scene);
  renderer.shadowMap.autoUpdate = auto;
  rooms.frusta = f;
  hide.forEach((o, i) => (o.visible = was[i]));
  shared.uBounceC.value.copy(b);
  shared.uLampCol.value.copy(lc);
  uMist.value = mist;
  return t.texture;
}

/** what two eyes (or one) can see, as three's frusta */
export function frusta(list, out) {
  list.forEach(([proj, world], i) => {
    out[i] ||= new THREE.Frustum();
    out[i].setFromProjectionMatrix(M.copy(world).invert().premultiply(proj));
  });
  out.length = list.length;
  return out;
}
