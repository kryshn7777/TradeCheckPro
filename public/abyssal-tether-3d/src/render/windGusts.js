/* THE LANTERN (ABYSSAL TETHER 3D) — windGusts.js
 * Wind you can see: dust, ash and grit streaming past the eyes in the shaft's draught.
 *
 *   STREAKS   grains too fast for the eye: thin quads drawn out along their own apparent motion (what the air does minus what YOU do), as long as
 *             the grain travels in one blink of the shutter. So they lie along the wind when you stand, and stream up past you when you fall.
 *   FLAKES    ash and paint that ride the same air slower, tumbling: they flash as their flat side turns to the light.
 *   PATCHES   the gust gathers "here and there": pockets of the air wander and thicken, and a squall (wind.js, sim/objectives3d.js), a vista's
 *             whoosh or a fast fall fills the whole view.
 *
 *   - ONE draw call: GPU-instanced quads. Position, weave, tumble and light are all in the vertex shader; per frame the CPU writes a few uniforms (no
 *     allocation). The cloud is a cube wrapped around the head; the wind's travel is accumulated here, so a turning draught bends the paths
 *     instead of teleporting them.
 *   - lit like the dust (the shared FxLighting uniforms: lantern, env lights, creature glow, a whisper of ambient): dark air stays dark, the
 *     lantern's reach is full of it.
 *   - never a sub-pixel line (they shimmer): at least ~1.2 px wide, dimmed by the width it gained. Nothing within half a metre of the eyes.
 *   - tier-scaled count; reducedEffects draws nothing (the sway of the props stills with it).
 * Owned by FX (fx.windGusts); update(dt, head, tier, reduced, squall) once per frame.
 */
import * as THREE from 'three';
import { FX_LIGHT_GLSL } from './atmosphere.js';
import { LOOK } from './materials.js';
import { windAngle, windGust, windSquall } from './wind.js';

export const GRAINS = 720;
export const HALF = 8; // metres: half-size of the wrapped cube around the head
export const FRACTION = [0.12, 0.34, 1]; // share of the grains per fx tier (low, quest, desktop); reducedEffects draws none
export const PACE = [0.7, 1, 1.35]; // three speeds of grain, each with its own accumulated travel
const CALM = 0.7; // m/s of a still draught
const BLOW = 6.5; // m/s more at full push
const SLIP = 0.85; // how much of the head's own speed shows as apparent wind
const MAX_SPEED = 16; // m/s: the apparent wind never streaks harder than this (comfort)

function rngOf(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aSeed; // xyz place in the cube (-1..1), w rank 0..1 (which grains a weak draught still carries)
attribute vec4 aTrait; // x pace 0..2, y flake (1) or streak (0), z / w random
uniform vec3 uCenter;
uniform float uHalf;
uniform vec3 uWOff[ 3 ];
uniform vec3 uWVel;
uniform float uWTime;
uniform float uWPush;
uniform float uWDense;
uniform float uWGain;
varying vec2 vQ;
varying vec3 vCol;
varying vec2 vKind;
${FX_LIGHT_GLSL}
void main() {
  int pi = int( aTrait.x + 0.5 );
  float pace = pi == 0 ? ${PACE[0].toFixed(3)} : ( pi == 1 ? ${PACE[1].toFixed(3)} : ${PACE[2].toFixed(3)} );
  vec3 off = pi == 0 ? uWOff[ 0 ] : ( pi == 1 ? uWOff[ 1 ] : uWOff[ 2 ] );
  // the eddies: a slow weave across the path, quicker and tighter in a blow
  float ph = aTrait.z * 6.283;
  float wr = 0.7 + 1.1 * aTrait.w;
  vec3 weave = vec3( sin( uWTime * wr + ph ), 0.55 * sin( uWTime * wr * 1.31 + ph * 2.0 ), cos( uWTime * wr * 0.87 + ph * 1.7 ) ) * ( 0.16 + 0.22 * aTrait.w );
  vec3 wv = vec3( cos( uWTime * wr + ph ), 0.72 * cos( uWTime * wr * 1.31 + ph * 2.0 ), - 0.87 * sin( uWTime * wr * 0.87 + ph * 1.7 ) ) * ( 0.16 + 0.22 * aTrait.w ) * wr;
  vec3 rel = mod( aSeed.xyz * uHalf + off + weave - uCenter + uHalf, 2.0 * uHalf ) - uHalf;
  float r = length( rel );
  vec3 wp = uCenter + rel;
  // pockets of the air where the gust is gathered right now: they wander, so it blows "here and there"
  float zn = ( sin( wp.x * 0.31 + uWTime * 0.11 ) + sin( wp.y * 0.27 - uWTime * 0.083 + 1.7 ) + sin( wp.z * 0.29 + uWTime * 0.067 + 3.1 ) ) * 0.3333;
  float zone = mix( smoothstep( - 0.45, 0.3, zn ), 1.0, uWDense );
  float vis = smoothstep( 0.0, 0.18, ( 0.55 + 0.55 * uWDense ) - aSeed.w ) * zone;
  vis *= ( 1.0 - smoothstep( 0.6, 1.0, r / uHalf ) ) * smoothstep( 0.5, 1.3, r );
  vec3 toEye = ( cameraPosition - wp );
  float d = max( length( toEye ), 1e-3 );
  toEye /= d;
  float px = d * 2.0 / ( projectionMatrix[ 1 ][ 1 ] * 1200.0 ); // one pixel at this distance (m)
  vec3 pos;
  float dim;
  if ( aTrait.y < 0.5 ) {
    vec3 v = uWVel * pace + wv;
    float sp = length( v );
    vec3 dir = v / max( sp, 1e-3 );
    float w0 = 0.0028 + 0.0034 * aTrait.w;
    float w = max( w0, px * 1.2 );
    float len = clamp( sp * ( 0.03 + 0.03 * aTrait.z ), 0.02, 0.5 );
    vec3 side = cross( dir, toEye );
    side /= max( length( side ), 1e-3 );
    pos = wp + dir * ( position.y * ( len + w ) ) + side * ( position.x * w );
    dim = ( w0 / w ) * mix( 1.0, 0.5, smoothstep( 0.05, 0.5, len ) ); // the same light spread along a longer line
  } else {
    float s0 = 0.0065 + 0.014 * aTrait.w * aTrait.w;
    float s = max( s0, px * 0.9 );
    float a = uWTime * ( 1.3 + 2.2 * aTrait.z ) * ( 0.6 + 0.9 * uWPush ) + ph;
    float flat0 = cos( uWTime * ( 2.1 + 2.7 * aTrait.w ) * ( 0.6 + uWPush ) + ph * 3.0 ); // the tumble: edge-on, then broad
    vec3 R = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
    vec3 U = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
    vec3 ax = R * cos( a ) + U * sin( a );
    vec3 ay = U * cos( a ) - R * sin( a );
    pos = wp + ( ax * position.x * ( 0.25 + 0.75 * abs( flat0 ) ) + ay * position.y ) * ( 2.0 * s );
    dim = ( s0 * s0 ) / ( s * s ) * ( 0.35 + 0.95 * flat0 * flat0 );
  }
  if ( vis < 0.004 ) pos = vec3( 0.0, - 1e6, 0.0 ); // off the screen: no fragments
  vec3 lit = uAmbient * 0.35 + atLantern( wp, - toEye, 0.15, 1.6 ) + atEnvLights( wp, - toEye, 0.1 ) * 0.9 + atGlow( wp ) * 0.6;
  lit = mix( vec3( dot( lit, vec3( 0.2126, 0.7152, 0.0722 ) ) ), lit, 0.65 );
  vec3 tone = mix( vec3( 0.86, 0.85, 0.82 ), vec3( 0.95, 0.8, 0.62 ), aTrait.z );
  vCol = tone * lit * ( vis * dim * uWGain );
  vQ = position.xy * 2.0;
  vKind = vec2( aTrait.y, aTrait.z );
  vec4 mvPosition = viewMatrix * vec4( pos, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec2 vQ;
varying vec3 vCol;
varying vec2 vKind;
void main() {
  float a;
  if ( vKind.x < 0.5 ) {
    a = ( 1.0 - vQ.x * vQ.x ) * smoothstep( 1.0, 0.25, abs( vQ.y ) );
  } else {
    // a torn scrap, never a disc
    float an = atan( vQ.y, vQ.x );
    float rr = 0.72 + 0.16 * sin( an * 3.0 + vKind.y * 20.0 ) + 0.1 * sin( an * 5.0 - vKind.y * 33.0 );
    a = 1.0 - smoothstep( rr - 0.22, rr, length( vQ ) );
  }
  gl_FragColor = vec4( vCol * a, 1.0 );
  #include <colorspace_fragment>
  #ifdef USE_FOG
  gl_FragColor.rgb *= 1.0 - atFogFactor( vFogDepth );
  #endif
}`;

export class WindGusts {
  /**
   * @param {THREE.Scene} scene
   * @param {object} lightUniforms  FxLighting.uniforms (shared)
   * @param {THREE.Texture|null} _dot  unused (the grains draw their own shapes)
   * @param {() => number} [rng]
   */
  constructor(scene, lightUniforms, _dot, rng) {
    this.scene = scene;
    const r = rng || rngOf(0x71d5);
    const seed = new Float32Array(GRAINS * 4);
    const trait = new Float32Array(GRAINS * 4);
    for (let i = 0; i < GRAINS; i++) {
      seed[i * 4] = r() * 2 - 1;
      seed[i * 4 + 1] = r() * 2 - 1;
      seed[i * 4 + 2] = r() * 2 - 1;
      seed[i * 4 + 3] = r();
      trait[i * 4] = i % 3;
      trait[i * 4 + 1] = r() < 0.36 ? 1 : 0;
      trait[i * 4 + 2] = r();
      trait[i * 4 + 3] = r();
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    g.setAttribute('aTrait', new THREE.InstancedBufferAttribute(trait, 4));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    g.instanceCount = 0;
    this.uniforms = Object.assign(
      THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      {
        uCenter: { value: new THREE.Vector3() },
        uHalf: { value: HALF },
        uWOff: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }, // travel of the air so far, per pace, wrapped to the cube
        uWVel: { value: new THREE.Vector3(1, 0, 0) }, // apparent wind (m/s)
        uWTime: { value: 0 },
        uWPush: { value: 0 }, // 0..1 strength of the draught right now (gust + squall)
        uWDense: { value: 0 }, // 0..1 how full the air is (the push, or a fast fall)
        uWGain: { value: 8 }, // thin lines in a dark shaft: lifted so they read
      },
      lightUniforms,
    );
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      fog: true,
      toneMapped: false,
    });
    mat.name = 'at3dWind';
    this.points = new THREE.Mesh(g, mat);
    this.points.name = 'fxWindGusts';
    this.points.frustumCulled = false;
    this.points.renderOrder = 29;
    scene.add(this.points);
    this._head = new THREE.Vector3();
    this._vel = new THREE.Vector3(); // the head's own velocity, smoothed
    this._has = false;
    this.stats = { drawn: 0, push: 0, dense: 0 };
  }

  /**
   * @param {number} dt
   * @param {THREE.Vector3} head  world head position
   * @param {number} tier         fx tier (0 low / reduced, 1 quest, 2 desktop)
   * @param {boolean} reduced     settings.reducedEffects
   */
  update(dt, head, tier, reduced, squall) {
    const t = LOOK.uTime.value;
    const U = this.uniforms;
    // the head's own speed (a jump cut is not a speed)
    if (head) {
      if (this._has && dt > 1e-4) {
        const k = 1 / dt;
        const vx = (head.x - this._head.x) * k;
        const vy = (head.y - this._head.y) * k;
        const vz = (head.z - this._head.z) * k;
        const e = 1 - Math.exp(-9 * dt);
        if (vx * vx + vy * vy + vz * vz < 60 * 60) {
          this._vel.x += (vx - this._vel.x) * e;
          this._vel.y += (vy - this._vel.y) * e;
          this._vel.z += (vz - this._vel.z) * e;
        } else this._vel.set(0, 0, 0);
      }
      this._head.copy(head);
      this._has = true;
      U.uCenter.value.copy(head);
    }
    U.uWTime.value = t % 3600;
    // a gameplay squall (P6): 0..1 while it gathers (its telegraph) and blows; the grains turn to its way
    const sq = squall ? Math.min(1, Math.max(squall.k || 0, 0.6 * (squall.rise || 0))) : 0;
    let a = windAngle(t);
    if (sq > 0) {
      const sa = Math.atan2(squall.dz || 0, squall.dx || 0);
      let d = sa - a;
      d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
      a += d * Math.min(1, sq * 1.6);
    }
    // 0..1: the breathing gust plus the squall's push
    const push = Math.min(1, Math.max(windGust(t) * 0.5 + windSquall(t) * 0.6, sq));
    const speed = CALM + BLOW * push * push;
    const wx = Math.cos(a) * speed;
    const wz = Math.sin(a) * speed;
    const wy = -0.12 + 0.25 * Math.sin(t * 0.23) * push; // it sinks when still, lifts and drops in a blow
    const L = 2 * HALF;
    for (let i = 0; i < 3; i++) {
      const o = U.uWOff.value[i];
      o.x = (o.x + wx * PACE[i] * dt) % L;
      o.y = (o.y + wy * PACE[i] * dt) % L;
      o.z = (o.z + wz * PACE[i] * dt) % L;
    }
    const V = U.uWVel.value.set(wx - this._vel.x * SLIP, wy - this._vel.y * SLIP, wz - this._vel.z * SLIP);
    const sp = V.length();
    if (sp > MAX_SPEED) V.multiplyScalar(MAX_SPEED / sp);
    const own = Math.min(1, Math.max(0, (this._vel.length() - 4) / 12));
    const dense = Math.min(1, Math.max(push * push, own * 0.9));
    U.uWPush.value = push;
    U.uWDense.value = dense;
    const count = reduced ? 0 : Math.floor(GRAINS * FRACTION[Math.max(0, Math.min(2, tier | 0))]);
    this.points.geometry.instanceCount = count;
    this.points.visible = count > 0;
    this.stats.drawn = count;
    this.stats.push = push;
    this.stats.dense = dense;
  }

  dispose() {
    this.scene.remove(this.points);
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
