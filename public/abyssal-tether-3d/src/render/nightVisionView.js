/* THE LANTERN — nightVisionView.js
 * What the night vision goggles look like: two head-locked full-view triangles and one instrument panel (children of the camera, no
 * post-processing pass, no render target), drawn only while the goggles are on or spooling (+3 draw calls then, 0 otherwise).
 *
 *   NightVisionView(camera)
 *   .update(dt, nv, opts)   once per frame. nv = the sim's NightVision3D (k, level, charge, low); opts = { reduced, xr, aspect, health, fx }
 *                           (health = the sim's Health3D: hp, low, heartbeatRate, dead; fx = HealthFx: ecgCanvas, ecgFrame)
 *   .dispose()
 *
 *   1. TINT (multiply blend): a pale phosphor green through a rounded-tube mask. It is pale on purpose: a saturated green would throw away
 *      the red and blue of the picture and with them half of its light. The brightness is not made here: the renderer amplifies the scene
 *      and lights it with the goggles' infrared lamp (render/nightVisionLook.js has every number).
 *   2. GLOW (additive blend): a fine animated grain, the lens flare while the tubes warm up, a slow "scan" band.
 *   3. PANEL (nvHud.js): YOUR HEALTH in the goggles: percent, bar, heart rate and the heart's trace, and the goggles' own cell. A real quad in
 *      front of the eyes (so both eyes of a headset agree on where it is), not a clip-space picture.
 *
 * 1 and 2 write gl_Position straight from the vertex (a clip-space triangle: it covers every eye's viewport exactly with zero parallax,
 * in stereo too), no depth test, renderOrder 860 / 861 (above the world, below the health vignette 880 so a hit still shows red over green);
 * the panel is 884, above that vignette: the harder you were hit, the more you need to read it.
 * The meshes exist (visible) at construction so the scene precompile compiles their programs: switching the goggles on never hitches.
 * Comfort: in a headset the tube rim is softer and never closes past ~60 % light; reduced effects: no grain animation, no flare, no band.
 */

import * as THREE from 'three';
import { NvHud } from './nvHud.js';

const VERT = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}`;

const FRAG_TINT = /* glsl */ `
uniform float uK;       // 0..1 power-up ramp
uniform float uAspect;  // width / height of one eye's view
uniform vec2 uRim;      // tube rim start / end radius (height units)
uniform float uFloor;   // lightest the rim darkens to (comfort)
varying vec2 vNdc;
void main() {
  vec2 p = vec2( vNdc.x * uAspect, vNdc.y );
  float r = length( p );
  float m = 1.0 - smoothstep( uRim.x, uRim.y, r );
  m = mix( uFloor, 1.0, m * m * ( 3.0 - 2.0 * m ) );
  // the tubes' picture: a pale phosphor (green leads, but red and blue keep enough for the light of the scene to stay in it)
  vec3 tint = vec3( 0.40, 1.0, 0.52 ) * m;
  gl_FragColor = vec4( mix( vec3( 1.0 ), tint, uK ), 1.0 );
}`;

const FRAG_GLOW = /* glsl */ `
uniform float uK;       // 0..1 power-up ramp
uniform float uLevel;   // k with the low-cell stutter
uniform float uTime;
uniform float uAspect;
uniform float uFx;      // 1 = grain / flare / band, 0 = reduced effects
varying vec2 vNdc;
float hash( vec2 q ) {
  return fract( sin( dot( q, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
void main() {
  vec2 p = vec2( vNdc.x * uAspect, vNdc.y );
  float r = length( p );
  vec3 g = vec3( 0.30, 1.0, 0.45 );
  // a trace of phosphor light: a black corner is never dead (the scene's own light does the rest)
  float a = 0.006;
  // grain: a fine animated sparkle, ~24 Hz
  float f = floor( uTime * 24.0 );
  float n = hash( floor( gl_FragCoord.xy * 0.5 ) + f * 17.0 );
  a += uFx * 0.016 * ( n * n );
  // the warming tubes: a bloom that rises and falls with the ramp
  a += uFx * 0.26 * sin( 3.14159 * uK ) * ( 1.0 - smoothstep( 0.0, 1.6, r ) );
  // a slow brighter band drifting down the picture
  float band = smoothstep( 0.10, 0.0, abs( fract( uTime * 0.11 ) * 2.6 - 1.3 - vNdc.y ) );
  a += uFx * 0.010 * band;
  vec3 c = g * a * uLevel;
  gl_FragColor = vec4( c, 1.0 );
  #include <colorspace_fragment>
}`;

export class NightVisionView {
  /** @param {THREE.Camera} camera the rig's head camera: the quads are its children */
  constructor(camera) {
    this.camera = camera;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.geometry = geo;
    this.tintMat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG_TINT,
      uniforms: {
        uK: { value: 0 },
        uAspect: { value: 1 },
        uRim: { value: new THREE.Vector2(1.0, 2.1) },
        uFloor: { value: 0.35 },
      },
      transparent: true,
      blending: THREE.MultiplyBlending,
      premultipliedAlpha: true, // MultiplyBlending requires it on a transparent material: dst * src
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.glowMat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG_GLOW,
      uniforms: {
        uK: { value: 0 },
        uLevel: { value: 0 },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uFx: { value: 1 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.tint = new THREE.Mesh(geo, this.tintMat);
    this.glow = new THREE.Mesh(geo, this.glowMat);
    this.tint.name = 'nightVisionTint';
    this.glow.name = 'nightVisionGlow';
    this.tint.renderOrder = 860;
    this.glow.renderOrder = 861;
    for (const m of [this.tint, this.glow]) {
      m.frustumCulled = false;
      m.visible = true; // visible until the first update: the scene precompile compiles both programs
      camera.add(m);
    }
    this.hud = new NvHud(camera);
    this._t = 0;
    this.info = { drawCalls: 0 };
  }

  /**
   * @param {number} dt
   * @param {{k:number, level:number, charge:number, low:boolean}|null} nv
   * @param {{reduced?:boolean, xr?:boolean, aspect?:number, health?:object, fx?:object}} [opts]
   */
  update(dt, nv, opts) {
    const k = nv ? nv.k : 0;
    const on = k > 0.002;
    this.tint.visible = on;
    this.glow.visible = on;
    this.info.drawCalls = on ? 3 : 0;
    const o = opts || {};
    this.hud.update(dt, on ? nv : null, o);
    if (!on) return;
    this._t += dt > 0 ? Math.min(dt, 0.1) : 0;
    const xr = !!o.xr;
    const T = this.tintMat.uniforms;
    const G = this.glowMat.uniforms;
    const aspect = xr ? 1 : o.aspect > 0.2 ? Math.min(o.aspect, 3) : 1;
    T.uK.value = k;
    T.uAspect.value = aspect;
    // the rim only frames the picture: the corners keep a third of their light on a monitor, more than half in a headset (comfort)
    T.uRim.value.set(xr ? 1.1 : 1.0, xr ? 2.0 : 2.1);
    T.uFloor.value = xr ? 0.6 : 0.35;
    G.uK.value = k;
    G.uLevel.value = nv.level;
    G.uTime.value = this._t;
    G.uAspect.value = aspect;
    G.uFx.value = o.reduced ? 0 : 1;
  }

  dispose() {
    for (const m of [this.tint, this.glow]) if (m.parent) m.parent.remove(m);
    this.hud.dispose();
    this.geometry.dispose();
    this.tintMat.dispose();
    this.glowMat.dispose();
  }
}
