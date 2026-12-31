/* THE LANTERN — render/depthOfField.js
 * DEPTH OF FIELD for the flat screen (docs/abyssal-tether-3d/plans/DEPTH_OF_FIELD.md): what you look at is sharp, what is nearer or farther
 * goes soft, and every flame out of focus opens into a round disc of light.
 *
 *   settings.depthOfField  'low' (default) | 'strong' | 'off'       ?dof=0 = off (A/B)
 *   (the first version stored its default as 'high'; that word is not a mode any more, so those saves land on 'low' too)
 *
 * NEVER in a headset (the eyes choose their own focus there; blur the player did not make is uncomfortable, and the frame has no room for it),
 * never on the low tier (phones), never with Reduced effects.
 *
 * One frame:
 *   1. the scene goes into `rtScene` (4x MSAA, with a depth texture) instead of the canvas. The target carries isXRRenderTarget + sRGB, which is
 *      three.js' own switch for "same programs as the canvas": tone mapping, grade and colour come out identical and NOTHING recompiles.
 *   2. FOCUS: a 1x1 target. 21 depth samples around the middle of the screen vote (in dioptres, the unit lenses work in); the distance most of them
 *      share wins, last frame's focus has a small advantage (no flicker on railings), and the lens eases to it like a focus puller.
 *      It lives on the GPU: no read-back, and it sees everything that is drawn (the Mason, an item on the floor, your own hands).
 *   3. PREFILTER, half size: colour with its highlights expanded back to light + the signed blur radius (circle of confusion).
 *   4. BOKEH, half size: a 48-tap golden spiral, the near and the far field gathered apart, so a sharp thing never smears over a soft background
 *      and a soft thing in front does spread over a sharp one.
 *   5. COMPOSITE to the canvas: sharp and soft mixed per full-size pixel; the film grain put back where the blur wiped it, and a dither so the dark
 *      gradients do not band.
 *   6. OVERLAYS (isOverlay: fades, captions, title, health, night vision, target marks) are left out of 1 and drawn on top of 5: always sharp.
 *
 * Blur radius: coc = k * (1/focus - 1/distance), a fraction of the picture height; + = behind the focus, - = in front (cocOf below is the same
 * formula, for the tests). No allocation per frame after the targets exist.
 */
import * as THREE from 'three';
import { LOOK } from './materials.js';
import { surfaceSwitch } from './surfaceNoise.js';

/** k = aperture (blur per dioptre), far / near = largest radius behind / in front of the focus, hand = largest radius on what you hold. */
export const DOF = Object.freeze({
  low: Object.freeze({ k: 0.022, far: 0.0045, near: 0.0025, hand: 0.0008, taps: 24 }), // a hint of lens: a far wall spreads over ~5 px at 1080p
  strong: Object.freeze({ k: 0.09, far: 0.02, near: 0.01, hand: 0.0026, taps: 48 }),
});
export const DOF_MODES = Object.freeze(['low', 'strong', 'off']);
export const DOF_TUNE = Object.freeze({
  front: 0.45, // the aperture counts this much in front of the focus: the floor at your feet keeps its stone
  dead: 0.012, // dioptres around the focus that stay perfectly sharp
  handAt: 0.55, // m: closer than this counts as "in your hands" ...
  handTo: 1.3, // m: ... and from here on as the world
  focusMin: 0.35, // m
  focusMax: 60, // m
  pull: 0.15, // s: time constant of the focus pull
  film: 1.35, // the aperture opens up in the opening film ...
  filmAt: 7, // m: ... on a subject from here on; closer ones close it again (down to filmMin), so the whole subject holds
  filmMin: 0.45,
  fast: 0.7, // ... and closes a little at speed, so rings stay readable in a swing
  fastFrom: 8, // m/s
  fastTo: 18,
  cutMove: 3, // m in one frame = a cut (warp, respawn, a new shot): the lens starts on the new subject, no pull
  overlayOrder: 850, // renderOrder from which a depthTest-less object is a screen overlay
});

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Signed blur radius (fraction of the picture height) of something `dist` m away with the lens at `focus` m. P: {k, far, near, hand}. */
export function cocOf(dist, focus, P) {
  const d = 1 / focus - 1 / Math.max(dist, 1e-3);
  const m = Math.max(0, Math.abs(d) - DOF_TUNE.dead) * P.k;
  if (d >= 0) return Math.min(m, P.far);
  return -Math.min(m * DOF_TUNE.front, P.hand + (P.near - P.hand) * sstep(DOF_TUNE.handAt, DOF_TUNE.handTo, dist));
}

/**
 * The lens for this frame. s: {mode, tier, xr, reduced, film, subject (m, 0 = autofocus), speed, lite}. Writes k / far / near / hand / taps into `out`; returns false = off.
 */
export function dofLens(s, out) {
  const P = s.mode === 'off' ? null : DOF[s.mode] || DOF.low;
  out.k = out.far = out.near = out.hand = out.taps = 0;
  if (!P || s.xr || s.reduced || (s.tier !== 'high' && s.tier !== 'quest')) return false;
  const film = s.film ? DOF_TUNE.film * (s.subject > 0 ? clamp(s.subject / DOF_TUNE.filmAt, DOF_TUNE.filmMin, 1) : 1) : 1;
  const open = film * (1 - (1 - DOF_TUNE.fast) * sstep(DOF_TUNE.fastFrom, DOF_TUNE.fastTo, s.speed || 0));
  out.k = P.k * open;
  out.far = P.far * Math.min(open, 1.2);
  out.near = P.near * Math.min(open, 1.2);
  out.hand = P.hand;
  out.taps = s.tier === 'high' && !s.lite ? P.taps : 24; // a small disc needs no more
  return true;
}

/** Drawn after the lens, always sharp: the screen overlays, and what is marked userData.sharp. */
export function isOverlay(o) {
  if (o.userData && o.userData.sharp === true) return true;
  return o.renderOrder >= DOF_TUNE.overlayOrder;
}

const VERT = 'varying vec2 vUv;\nvoid main() {\n  vUv = position.xy * 0.5 + 0.5;\n  gl_Position = vec4( position.xy, 0.0, 1.0 );\n}\n';

const COC = /* glsl */ `
uniform highp sampler2D tDepth;
uniform highp sampler2D tFocus;
uniform vec4 uLens;   // k, far, near, hand
uniform vec2 uNF;     // camera near, far
float dioptre( float z ) { // 1 / view distance, straight from the depth buffer
  return ( uNF.y - z * ( uNF.y - uNF.x ) ) / ( uNF.x * uNF.y );
}
float cocAt( float z, float f ) {
  float v = dioptre( z );
  float d = f - v;
  float m = max( 0.0, abs( d ) - ${DOF_TUNE.dead} ) * uLens.x;
  if ( d >= 0.0 ) return min( m, uLens.y );
  return -min( m * ${DOF_TUNE.front}, mix( uLens.w, uLens.z, smoothstep( ${DOF_TUNE.handAt}, ${DOF_TUNE.handTo}, 1.0 / v ) ) );
}
`;

// display colour <-> light: the sRGB curve and an invertible shoulder, so a flame weighs what a flame weighs when it is spread over a disc
const LIGHT = /* glsl */ `
#define DOF_SH 0.9
vec3 toLight( vec3 c ) {
  c = mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) );
  return c / ( 1.0 - DOF_SH * max( c.r, max( c.g, c.b ) ) );
}
vec3 toDisplay( vec3 c ) {
  c /= 1.0 + DOF_SH * max( c.r, max( c.g, c.b ) );
  return mix( c * 12.92, 1.055 * pow( max( c, 1e-6 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
}
`;

const FOCUS_FRAG = /* glsl */ `
uniform highp sampler2D tDepth;
uniform highp sampler2D tPrev;
uniform vec2 uNF;
uniform vec4 uPull;   // k of this frame (1 = cut), aspect, radius (of the height), dioptres of a named subject (0 = find one)
varying vec2 vUv;
#define N 21
float dioptre( float z ) { return ( uNF.y - z * ( uNF.y - uNF.x ) ) / ( uNF.x * uNF.y ); }
void main() {
  float prev = texture2D( tPrev, vec2( 0.5 ) ).r;
  float d[ N ];
  for ( int i = 0; i < N; i ++ ) {
    float r = sqrt( float( i ) / float( N - 1 ) ) * uPull.z;
    float a = float( i ) * 2.39996323;
    d[ i ] = dioptre( texture2D( tDepth, vec2( 0.5 ) + r * vec2( cos( a ) / uPull.y, sin( a ) ) ).r );
  }
  float best = d[ 0 ];
  float top = -1.0;
  for ( int i = 0; i < N; i ++ ) {
    float s = 0.0;
    float sig = 0.02 + 0.12 * d[ i ];
    for ( int j = 0; j < N; j ++ ) {
      float e = ( d[ i ] - d[ j ] ) / sig;
      s += exp( - e * e ) * ( 1.6 - float( j ) / float( N ) ); // the very middle counts most
    }
    float h = ( d[ i ] - prev ) / sig;
    s *= 1.0 + 0.2 * exp( - h * h ) + 0.25 * clamp( d[ i ], 0.0, 1.0 ); // keep the subject; a near one beats the wall behind it
    if ( s > top ) { top = s; best = d[ i ]; }
  }
  if ( uPull.w > 0.0 ) best = uPull.w;
  best = clamp( best, ${(1 / DOF_TUNE.focusMax).toFixed(6)}, ${(1 / DOF_TUNE.focusMin).toFixed(6)} );
  float f = prev > 0.0 ? mix( prev, best, uPull.x ) : best;
  gl_FragColor = vec4( f, best, 0.0, 1.0 );
}
`;

const PRE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;  // of the full-size picture
varying vec2 vUv;
${COC}
${LIGHT}
void main() {
  float f = texture2D( tFocus, vec2( 0.5 ) ).r;
  vec3 l[ 4 ];
  float c[ 4 ];
  float e[ 4 ];
  float lo = 1.0;
  float hi = -1.0;
  for ( int i = 0; i < 4; i ++ ) {
    vec2 o = vec2( float( i - ( i / 2 ) * 2 ), float( i / 2 ) ) - 0.5;
    vec2 uv = vUv + uTexel * o;
    c[ i ] = cocAt( texture2D( tDepth, uv ).r, f );
    l[ i ] = toLight( texture2D( tScene, uv ).rgb );
    // the next pixel out: where a sharper, nearer thing begins, this one already holds some of its colour (antialiasing)
    e[ i ] = min( cocAt( texture2D( tDepth, uv + uTexel * vec2( o.x * 2.0, 0.0 ) ).r, f ), cocAt( texture2D( tDepth, uv + uTexel * vec2( 0.0, o.y * 2.0 ) ).r, f ) );
    lo = min( lo, c[ i ] );
    hi = max( hi, c[ i ] );
  }
  float cc = - lo > hi ? lo : hi;
  vec3 sum = vec3( 0.0 );
  float wt = 0.0;
  for ( int i = 0; i < 4; i ++ ) {
    float k = abs( cc ) + 1e-4;
    float w = 1.0 - smoothstep( 0.25, 0.6, abs( c[ i ] - cc ) / k ); // only what is as soft as this texel colours it: no glow around sharp things
    w *= mix( 1.0, 0.02, step( 0.0, cc ) * smoothstep( 0.25, 0.6, ( c[ i ] - e[ i ] ) / k ) );
    w = ( w + 1e-5 ) / ( 1.0 + max( l[ i ].r, max( l[ i ].g, l[ i ].b ) ) ); // no fireflies
    sum += l[ i ] * w;
    wt += w;
  }
  gl_FragColor = vec4( sum / wt, cc );
}
`;

const BOKEH_FRAG = /* glsl */ `
uniform sampler2D tPre;
uniform vec4 uRad;    // largest radius, 1 / aspect, one half-size texel (of the height), 0
varying vec2 vUv;
void main() {
  vec4 c0 = texture2D( tPre, vUv );
  float mg = uRad.z * 1.5;
  // a sharp texel carries the soft background AROUND it, not its own colour: the composite never shows it there, but its soft neighbours at full
  // size filter from it, and would get a glowing outline
  float own = smoothstep( uRad.z * 0.5, uRad.z * 2.0, abs( c0.a ) );
  vec4 bg = vec4( c0.rgb, 1.0 ) * ( 0.002 + 0.6 * own );
  vec4 fg = vec4( 0.0 );
  // a fixed turn per pixel hides the pattern of the taps (the composite's small filter then melts it)
  float a0 = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  vec2 dir = vec2( cos( a0 ), sin( a0 ) );
  const mat2 turn = mat2( -0.73736888, 0.67549029, -0.67549029, -0.73736888 );
  for ( int i = 0; i < TAPS; i ++ ) {
    dir = turn * dir;
    float r = sqrt( ( float( i ) + 0.5 ) / float( TAPS ) ) * uRad.x;
    vec4 s = texture2D( tPre, vUv + dir * r * vec2( uRad.y, 1.0 ) );
    // behind the focus: a neighbour spreads this far only if it AND this pixel are that soft
    float b = clamp( ( max( mix( s.a, min( c0.a, s.a ), own ), 0.0 ) - r + mg ) / mg, 0.0, 1.0 ) * step( uRad.z * mix( 2.0, 0.5, own ), s.a );
    // in front of it: a soft neighbour spreads over anything
    float n = clamp( ( - s.a - r + mg ) / mg, 0.0, 1.0 ) * step( uRad.z, - s.a );
    bg += vec4( s.rgb, 1.0 ) * b;
    fg += vec4( s.rgb, 1.0 ) * n;
  }
  bg.rgb /= bg.a;
  fg.rgb /= max( fg.a, 1e-4 );
  // coverage of the near field: the share of the disc it fills, against the share a full field of this pixel's radius would fill
  float rn = max( - c0.a, uRad.z * 2.0 ) / uRad.x;
  float al = clamp( fg.a / ( float( TAPS ) * clamp( rn * rn, 0.04, 1.0 ) * 0.8 ), 0.0, 1.0 );
  gl_FragColor = vec4( mix( bg.rgb, fg.rgb, al ), al );
}
`;

const OUT_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBokeh;
uniform vec2 uHalf;   // one half-size texel
uniform vec4 uRad;
uniform vec4 uFilm;   // LOOK.uFilmK: grain in x, time in w
uniform float uShow;  // 1 = debug view of the blur radius
varying vec2 vUv;
${COC}
${LIGHT}
void main() {
  vec3 c = texture2D( tScene, vUv ).rgb;
  float f = texture2D( tFocus, vec2( 0.5 ) ).r;
  float coc = cocAt( texture2D( tDepth, vUv ).r, f );
  vec4 b = 0.25 * ( texture2D( tBokeh, vUv + uHalf * vec2( 0.6, 0.6 ) ) + texture2D( tBokeh, vUv + uHalf * vec2( -0.6, 0.6 ) )
    + texture2D( tBokeh, vUv + uHalf * vec2( 0.6, -0.6 ) ) + texture2D( tBokeh, vUv + uHalf * vec2( -0.6, -0.6 ) ) );
  float far = smoothstep( uRad.z * 0.4, uRad.z * 1.8, coc );
  float al = far + b.a - far * b.a;
  if ( al > 0.002 ) {
    vec3 s = toDisplay( mix( toLight( c ), b.rgb, al ) );
    float g = fract( sin( dot( gl_FragCoord.xy + uFilm.w * vec2( 37.0, 17.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
    float l = dot( s, vec3( 0.2126, 0.7152, 0.0722 ) );
    s *= 1.0 + g * uFilm.x * 0.5 * al * smoothstep( 0.05, 0.3, l );
    c = s + g * al * ( 1.6 / 255.0 );
  }
  if ( uShow > 0.5 ) c = coc > 0.0 ? vec3( 0.0, coc / uLens.y, 0.1 ) : vec3( - coc / uLens.z, 0.0, 0.1 );
  gl_FragColor = vec4( c, 1.0 );
}
`;

export class DepthOfField {
  /** @param {THREE.WebGLRenderer} renderer */
  constructor(renderer) {
    this.r = renderer;
    this.gain = surfaceSwitch('dof'); // ?dof=0
    this.active = false; // this frame goes through the lens
    this.held = false; // the drawn look has the frame (inkStyle.js): a drawing is sharp all over
    this.lens = { k: 0, far: 0, near: 0, hand: 0, taps: 0 };
    this.stats = { passes: 0, overlays: 0, width: 0, height: 0 };
    this.show = false; // debug: the blur radius in false colour
    this._in = { mode: 'low', tier: 'high', xr: false, reduced: false, film: false, subject: 0, speed: 0, lite: false };
    this._speed = 0;
    this._dt = 0;
    this._cut = true;
    this._pos = new THREE.Vector3(1e9, 0, 0);
    this._dir = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._size = new THREE.Vector2();
    this._over = []; // this frame's overlays, lowest renderOrder first (reused)
    this._flip = 0;
    this._built = false;
    this._half = null; // can the GPU draw into half-float targets? asked once
  }

  /** After the game moved the camera: decide whether, and how far, the lens is open this frame. */
  update(dt, game, tier, lite) {
    const s = (game && game.settings) || null;
    const i = this._in;
    i.mode = s && DOF_MODES.indexOf(s.depthOfField) >= 0 ? s.depthOfField : 'low';
    i.tier = tier;
    i.xr = !!(this.r.xr && this.r.xr.isPresenting);
    i.reduced = !!(s && s.reducedEffects);
    i.film = !!(game && game.opening);
    i.subject = i.film && game.opening.s ? game.opening.s.cam.focus || 0 : 0; // the film names its subject (sim/openingCinematic.js); play uses the autofocus
    i.lite = !!lite;
    const p = game && game.player;
    const v = p && game.state === 'playing' ? Math.sqrt((p.vx || 0) * (p.vx || 0) + (p.vy || 0) * (p.vy || 0) + (p.vz || 0) * (p.vz || 0)) : 0;
    this._speed += (v - this._speed) * (1 - Math.exp(-4 * Math.min(dt || 0, 0.1)));
    i.speed = this._speed;
    this._dt = dt || 0;
    const was = this.active;
    this.active = this.gain > 0 && !this.held && dofLens(i, this.lens) && this._supported();
    if (!this.active && was) this._free(); // switched off or into a headset: give the memory back
    if (this.active && !was) this._cut = true;
  }

  _supported() {
    if (this._half === null) {
      const e = this.r.extensions;
      this._half = !!(e && (e.has('EXT_color_buffer_float') || e.has('EXT_color_buffer_half_float')));
    }
    return this._half;
  }

  _build() {
    if (this._built) return;
    this._built = true;
    const near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const depth = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.rtScene = new THREE.WebGLRenderTarget(4, 4, { samples: 4, depthTexture: depth, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' });
    this.rtScene.isXRRenderTarget = true; // the canvas' own programs: same tone mapping, same colour, nothing recompiles
    this.rtScene.texture.name = 'dof.scene';
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rtPre = new THREE.WebGLRenderTarget(4, 4, half);
    this.rtBokeh = new THREE.WebGLRenderTarget(4, 4, half);
    this.rtFocus = [new THREE.WebGLRenderTarget(1, 1, { ...half, ...near }), new THREE.WebGLRenderTarget(1, 1, { ...half, ...near })];
    const lens = { value: new THREE.Vector4() };
    const nf = { value: new THREE.Vector2(0.05, 400) };
    const rad = { value: new THREE.Vector4() };
    const focus = { value: null };
    const tDepth = { value: depth };
    const tScene = { value: this.rtScene.texture };
    this.u = { lens, nf, rad, focus, pull: { value: new THREE.Vector4(1, 1, 0.045, 0) }, prev: { value: null }, texel: { value: new THREE.Vector2() }, half: { value: new THREE.Vector2() }, show: { value: 0 } };
    const make = (name, frag, uniforms, defines) => new THREE.ShaderMaterial({ name, vertexShader: VERT, fragmentShader: frag, uniforms, defines: defines || {}, depthTest: false, depthWrite: false, toneMapped: false, fog: false, blending: THREE.NoBlending });
    this.mats = {
      focus: make('dof.focus', FOCUS_FRAG, { tDepth, tPrev: this.u.prev, uNF: nf, uPull: this.u.pull }),
      pre: make('dof.pre', PRE_FRAG, { tScene, tDepth, tFocus: focus, uLens: lens, uNF: nf, uTexel: this.u.texel }),
      bokeh: make('dof.bokeh', BOKEH_FRAG, { tPre: { value: this.rtPre.texture }, uRad: rad }, { TAPS: 48 }),
      out: make('dof.out', OUT_FRAG, { tScene, tDepth, tFocus: focus, tBokeh: { value: this.rtBokeh.texture }, uLens: lens, uNF: nf, uHalf: this.u.half, uRad: rad, uFilm: LOOK.uFilmK, uShow: this.u.show }),
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g, this.mats.focus);
    this.quad.frustumCulled = false;
    this.quadCam = new THREE.Camera();
  }

  _fit() {
    const s = this.r.getDrawingBufferSize(this._size);
    const w = Math.max(2, s.x);
    const h = Math.max(2, s.y);
    if (this.stats.width === w && this.stats.height === h) return;
    this.stats.width = w;
    this.stats.height = h;
    const hw = Math.ceil(w / 2);
    const hh = Math.ceil(h / 2);
    this.rtScene.setSize(w, h);
    this.rtPre.setSize(hw, hh);
    this.rtBokeh.setSize(hw, hh);
    this.u.texel.value.set(1 / w, 1 / h);
    this.u.half.value.set(1 / hw, 1 / hh);
    this._cut = true;
  }

  /** Overlays among the top-level objects and the camera's own children (that is where the game keeps them). */
  _collect(list) {
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o.visible || !isOverlay(o)) continue;
      let k = this._over.length;
      this._over.push(o);
      for (; k > 0 && this._over[k - 1].renderOrder > o.renderOrder; k--) this._over[k] = this._over[k - 1];
      this._over[k] = o;
    }
  }

  _pass(mat, target) {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.quad, this.quadCam);
    this.stats.passes++;
  }

  /** The frame, in place of renderer.render(scene, camera). */
  render(scene, camera) {
    const r = this.r;
    this._build();
    this._fit();
    const st = this.stats;
    st.passes = 0;
    const over = this._over;
    over.length = 0;
    this._collect(camera.children);
    this._collect(scene.children);
    st.overlays = over.length;
    // a cut (warp, respawn, the next shot of the film): the lens is on its new subject at once
    camera.getWorldPosition(this._p);
    camera.getWorldDirection(this._d);
    if (this._p.distanceTo(this._pos) > DOF_TUNE.cutMove || this._d.dot(this._dir) < 0.6) this._cut = true;
    this._pos.copy(this._p);
    this._dir.copy(this._d);
    const L = this.lens;
    const u = this.u;
    const asp = st.width / st.height;
    u.lens.value.set(L.k, L.far, L.near, L.hand);
    u.nf.value.set(camera.near, camera.far);
    u.rad.value.set(Math.max(L.far, L.near), 1 / asp, u.half.value.y, 0);
    u.pull.value.set(this._cut ? 1 : 1 - Math.exp(-Math.min(this._dt, 0.1) / DOF_TUNE.pull), asp, 0.045, this._in.subject > 0 ? 1 / this._in.subject : 0);
    u.show.value = this.show ? 1 : 0;
    if (this.mats.bokeh.defines.TAPS !== L.taps) {
      this.mats.bokeh.defines.TAPS = L.taps;
      this.mats.bokeh.needsUpdate = true;
    }
    const clear = r.autoClear;
    try {
      for (let i = 0; i < over.length; i++) over[i].visible = false;
      r.setRenderTarget(this.rtScene);
      r.render(scene, camera);
    } finally {
      for (let i = 0; i < over.length; i++) over[i].visible = true;
      r.setRenderTarget(null);
    }
    try {
      const a = this._flip;
      this._flip = 1 - a;
      u.prev.value = this.rtFocus[a].texture;
      u.focus.value = this.rtFocus[1 - a].texture;
      this._pass(this.mats.focus, this.rtFocus[1 - a]);
      this._cut = false;
      this._pass(this.mats.pre, this.rtPre);
      this._pass(this.mats.bokeh, this.rtBokeh);
      this._pass(this.mats.out, null);
      r.autoClear = false;
      for (let i = 0; i < over.length; i++) r.render(over[i], camera);
    } finally {
      r.autoClear = clear;
      r.setRenderTarget(null);
      over.length = 0;
    }
  }

  /** Debug / tests: the distance the lens is focused at now (m), read back from the GPU (slow). */
  readFocus() {
    if (!this._built) return null;
    const b = new Uint16Array(4);
    this.r.readRenderTargetPixels(this.rtFocus[this._flip], 0, 0, 1, 1, b);
    const v = THREE.DataUtils.fromHalfFloat(b[0]);
    return v > 0 ? 1 / v : null;
  }

  _free() {
    if (!this._built) return;
    this._built = false;
    for (const t of [this.rtScene, this.rtPre, this.rtBokeh, this.rtFocus[0], this.rtFocus[1]]) {
      if (t.depthTexture) t.depthTexture.dispose();
      t.dispose();
    }
    for (const k in this.mats) this.mats[k].dispose();
    this.quad.geometry.dispose();
    this.stats.width = this.stats.height = 0;
    this.stats.passes = this.stats.overlays = 0;
    this._cut = true;
  }

  dispose() {
    this.active = false;
    this._free();
  }
}
