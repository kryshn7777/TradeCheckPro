/* THE LANTERN — render/inkStyle.js   (docs/abyssal-tether-3d/plans/INK_STYLE.md)
 * THE STYLIZED LOOK on the flat screen: an inked, painted picture made out of the finished realistic one. Nothing in the world knows about it, so it is
 * one switch: settings.artStyle 'ink' | 'real' (key O on a keyboard, ?style=ink / ?style=real). In a headset the same look is made inside the materials
 * instead (inkShade.js installInk): there is no room for a full-screen pass there.
 *
 * One frame:
 *   1. the scene goes into `rtScene` (its colour as the screen would show it, and its depth), like the lens does it (depthOfField.js).
 *   2. PAINT: every pixel takes the calmest of the eight wedges around it, so stone, cloth and skin melt into brush strokes while edges stay hard.
 *      In the alpha: INK. The inverse distance is a flat plane on the screen for every flat surface, whatever its slant; where it bends there is a corner
 *      and where it jumps there is an outline. No lines on bare floors, no lines lost at grazing angles. Lines sit on the far side of a shape (a rope or
 *      a chain is never eaten), are thick on near things, thin on far ones, and end where the haze takes over.
 *   3. PRESS (to the canvas): the light in steps; between two steps the border breaks into hatching strokes that lie ON the walls and floors (they are
 *      drawn in world space, so they do not slide with the view); clearer colour, cool shadows, then the ink.
 *   4. the overlays (fades, captions, health, marks), untouched on top.
 */
import * as THREE from 'three';
import { isOverlay } from './depthOfField.js';
import { INK, INK_GLSL, INK_LIT, INK_POOLS, INK_VR, f3, resolveStyle, setPalette } from './inkShade.js';
import { INK_PALETTES } from '../data/areas.js';

const VERT = 'varying vec2 vUv;\nvoid main() {\n  vUv = position.xy * 0.5 + 0.5;\n  gl_Position = vec4( position.xy, 0.0, 1.0 );\n}\n';
const DIO = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 uNF; // camera near, far
float dio( vec2 uv ) { return ( uNF.y - texture2D( tDepth, uv ).r * ( uNF.y - uNF.x ) ) / ( uNF.x * uNF.y ); } // 1 / view distance
`;

const PAINT_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;
uniform vec4 uPx;   // brush radius, outline radius (px), tangent of one pixel, distance where the haze takes the lines (m)
varying vec2 vUv;
${DIO}
#ifdef BRUSH
float low = 1.0; // the lowest alpha under the brush: only where the Mason (or its blood) is near does its edge have to be looked for
vec4 dab( float turn, float r ) {
  float a = 6.2831853 * turn / float( BRUSH );
  vec4 t = textureLod( tScene, vUv + vec2( cos( a ), sin( a ) ) * uTexel * uPx.x * r, 0.0 );
  low = min( low, t.a );
  return t;
}
vec3 paint( vec3 c0 ) {
  vec3 sum = vec3( 0.0 );
  float wt = 0.0;
  vec3 first = dab( -0.25, 0.77 ).rgb; // between two wedges: both use it
  vec3 p1 = first;
  for ( int i = 0; i < BRUSH; i ++ ) {
    float n = float( i ) + 0.25;
    vec3 p0 = dab( n, 0.35 ).rgb;
    vec3 p2 = i < BRUSH - 1 ? dab( n + 0.5, 0.77 ).rgb : first;
    vec3 p3 = dab( n, 1.0 ).rgb;
    vec3 m = ( c0 * 0.5 + p0 + p1 + p2 + p3 ) / 4.5;
    vec3 s = ( c0 * c0 * 0.5 + p0 * p0 + p1 * p1 + p2 * p2 + p3 * p3 ) / 4.5 - m * m;
    float d = ( s.r + s.g + s.b ) / ( 0.0006 + dot( m, m ) ); // relative: a dark wall has strokes too
    float w = 1.0 / ( 1e-3 + d * d * d * 4.0e4 );
    sum += m * w;
    wt += w;
    p1 = p2;
  }
  return sum / wt;
}
#endif
void main() {
  vec4 t0 = texture2D( tScene, vUv );
  vec3 c0 = t0.rgb;
  float qa = t0.a;
  #ifdef BRUSH
    vec3 c = paint( c0 );
    c = mix( c, c0, smoothstep( 0.09, 0.2, abs( dot( c0 - c, vec3( 0.2126, 0.7152, 0.0722 ) ) ) ) ); // what stands out stays: writing, cracks, sparks
  #else
    vec3 c = c0;
  #endif
  // the nearest thing around here decides how thick the pen is
  float d0 = dio( vUv );
  vec2 e = uTexel * uPx.y;
  float dn = max( d0, max( max( dio( vUv + vec2( e.x, 0.0 ) ), dio( vUv - vec2( e.x, 0.0 ) ) ), max( dio( vUv + vec2( 0.0, e.y ) ), dio( vUv - vec2( 0.0, e.y ) ) ) ) );
  float w = mix( ${INK.thin.toFixed(2)}, 1.0, smoothstep( 0.03, 0.45, dn ) );
  float px = max( uPx.y * w, 0.75 );
  e = uTexel * px;
  float o = 0.0; // bends toward us and outlines, seen from the far side
  float i2 = 0.0; // bends away
  float lo = d0;
  float me = 1.0 - smoothstep( 0.1, 0.3, qa ); // the Mason draws itself (inkShade.js atDread)
  float rim = 0.0; // ... and stands out of the picture in a heavy, uneven edge
  float thick = 2.1 + 0.7 * sin( vUv.x * 83.0 + 2.0 * sin( vUv.y * 61.0 ) );
  for ( int i = 0; i < 4; i ++ ) {
    float a = 0.7853982 * float( i );
    vec2 r = vec2( cos( a ), sin( a ) ) * e;
    #ifdef BRUSH
      if ( low < 0.6 ) rim = max( rim, max( 1.0 - textureLod( tScene, vUv + r * thick, 0.0 ).a, 1.0 - textureLod( tScene, vUv - r * thick, 0.0 ).a ) );
    #endif
    float p = dio( vUv + r );
    float q = dio( vUv - r );
    lo = min( lo, min( p, q ) );
    float b = p + q - 2.0 * d0;
    o = max( o, b );
    i2 = max( i2, - b );
  }
  float k = 1.0 / ( max( d0, 1e-4 ) * uPx.z * px ); // bend as the change of slope across the pen
  float ink = smoothstep( 0.9, 2.4, o * k );
  ink = max( ink, 0.75 * smoothstep( 1.3, 3.0, i2 * k ) * step( d0 * 0.93, lo ) ); // (the near side of an outline is not a corner)
  ink = mix( ink, smoothstep( 1.6, 3.4, o * k ) * smoothstep( 0.05, 0.11, dn / max( d0, 1e-4 ) - 1.0 ), me ); // on the Mason: one limb before another, no more
  ink = max( ink, clamp( ( 1.0 - qa ) / ${INK.pen.toFixed(2)}, 0.0, 1.0 ) * step( ${(INK.mark + 0.04).toFixed(2)}, qa ) ); // the joints of the masonry (areaStone.js), drawn by the stone itself
  ink = max( ink, smoothstep( 0.72, 0.95, rim ) * ( 1.0 - me ) * step( d0, dn * 0.999 ) );
  ink *= 1.0 - smoothstep( uPx.w * 0.45, uPx.w, 1.0 / max( dn, 1e-4 ) );
  gl_FragColor = vec4( c, ink );
}
`;

const PRESS_FRAG = /* glsl */ `
uniform sampler2D tPaint;
uniform sampler2D tScene;
uniform vec2 uTexel;
uniform float uPx1;  // tangent of one pixel
uniform float uGold; // width of the gold edge (px)
uniform vec4 uPen;  // stroke distance (px), haze distance (m), show the ink alone, strength of the hatching
uniform mat4 uRay;  // clip -> world, of the camera
uniform vec3 uEye;
uniform vec4 uInkVR[ 6 ];
uniform vec4 uInkLit[ ${2 * (INK_POOLS + 1)} ];
#define AT_LITS ${INK_POOLS + 1}
varying vec2 vUv;
${DIO}
${INK_GLSL}void main() {
  vec4 p = texture2D( tPaint, vUv );
  vec3 c = p.rgb;
  float a = 0.25 * ( texture2D( tPaint, vUv + uTexel * vec2( 0.5, 0.5 ) ).a + texture2D( tPaint, vUv + uTexel * vec2( -0.5, 0.5 ) ).a
    + texture2D( tPaint, vUv + uTexel * vec2( 0.5, -0.5 ) ).a + texture2D( tPaint, vUv - uTexel * vec2( 0.5, 0.5 ) ).a );
  float ink = smoothstep( 0.18, 0.72, a );
  // hatching
  float h = 0.0;
  float dist = 1.0 / max( dio( vUv ), 1e-4 );
  vec4 q = uRay * vec4( vUv * 2.0 - 1.0, 1.0, 1.0 );
  vec3 w = q.xyz / q.w - uEye;
  vec3 P = uEye + w * dist; // (uRay's far point is one metre deep: see render())
  vec3 n = cross( dFdx( P ), dFdy( P ) );
  n *= sign( - dot( n, w ) ) / max( length( n ), 1e-9 );
  vec3 N = abs( n );
  if ( uPen.w > 0.0 && dist < uPen.y ) {
    vec2 s = N.y > max( N.x, N.z ) ? P.xz : N.x > N.z ? P.zy : P.xy;
    h = atStrokes( s, uPen.x, uPx1 * dist ) * uPen.w * ( 1.0 - smoothstep( uPen.y * 0.35, uPen.y, dist ) );
  }
  bool open = dist > 300.0 && uInkVR[ 3 ].a > 0.0; // the sky dome brings its picture with it (inkShade.js patchVoid)
  float tag = texture2D( tScene, vUv ).a;
  float me = 1.0 - smoothstep( 0.1, 0.3, tag ); // the Mason: it is drawn already
  if ( ! open ) c = mix( atPress( c, h, dist, atSide( N ), atPools( P, n ) ), c, me );
  c = mix( c, ${f3(INK.color)}, ink );
  if ( abs( tag - ${INK.mark.toFixed(2)} ) < 0.012 && dist < ${INK.goldFar[1].toFixed(1)} ) { // something to take or to use: gold along the inside of its outline
    float g = 0.0; // how many of its neighbours are it too (a lone one is a blend of two other things)
    for ( int i = 0; i < 8; i ++ ) {
      vec2 o = floor( vec2( cos( 0.7853982 * float( i ) ), sin( 0.7853982 * float( i ) ) ) * uGold + 0.5 );
      g += step( abs( textureLod( tScene, vUv + o * uTexel, 0.0 ).a - ${INK.mark.toFixed(2)} ), 0.012 );
    }
    if ( g > 1.5 ) c = mix( c, ${f3(INK.gold)}, clamp( ( 8.0 - g ) * 0.6, 0.0, 1.0 ) * ( 1.0 - smoothstep( ${INK.goldFar[0].toFixed(1)}, ${INK.goldFar[1].toFixed(1)}, dist ) ) );
  }
  if ( ! open ) c = mix( c, atFar( c, dist, w.y * dist ), 1.0 - 0.5 * me );
  if ( uPen.z > 0.5 ) c = vec3( 1.0 - ink );
  gl_FragColor = vec4( c, 1.0 );
}
`;

export class InkStyle {
  /** @param {THREE.WebGLRenderer} renderer */
  constructor(renderer) {
    this.r = renderer;
    this.gain = 1; // 0: a failing pass switched itself off
    this.on = false; // the style is chosen (flat or headset)
    this.drawn = false; // ... and the place has its own colours, so it draws light too (level 1; drawnLight.js)
    this.active = false; // this frame goes through the pass
    this.show = false; // debug: the ink alone
    this.forceVR = false; // debug: the headset's version on the flat screen
    this.stats = { passes: 0, width: 0, height: 0 };
    this._tier = '';
    this._size = new THREE.Vector2();
    this._over = [];
    this._built = false;
    this._m = new THREE.Matrix4();
  }

  /** Decide for this frame. tier low / quest / high; lite = the governor is saving; place = { chapter, ia, ib, w } (renderer3d.js themeAt), nv 0..1. */
  update(settings, tier, lite, place = null, nv = 0) {
    this.on = resolveStyle(settings) === 'ink';
    const was = this.active;
    const xr = !!(this.r.xr && this.r.xr.isPresenting) || this.forceVR;
    this.active = this.on && this.gain > 0 && !xr;
    INK_VR[0] = this.on && xr ? 1 : 0;
    INK_VR[1] = lite || tier === 'low' ? 0 : 1;
    INK_VR[2] = 2.2;
    INK_VR[3] = this.active ? 1 : 0;
    const pal = place && INK_PALETTES[place.chapter];
    this.drawn = this.on && !!pal;
    setPalette(pal && pal[place.ia], pal && pal[place.ib], place ? place.w : 0, 1 - nv);
    const t = lite ? 'low' : tier;
    if (this._built && (!this.active || this._tier !== t)) this._free();
    this._tier = t;
    return this.active !== was;
  }

  _build() {
    if (this._built) return;
    this._built = true;
    const low = this._tier === 'low';
    const brush = low ? null : { BRUSH: this._tier === 'high' ? 8 : 6 }; // (the weakest devices get the ink and the steps, not the paint)
    const depth = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    // (isXRRenderTarget + sRGB: the canvas' own programs, see depthOfField.js)
    this.rtScene = new THREE.WebGLRenderTarget(4, 4, { samples: low ? 0 : 4, depthTexture: depth, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' });
    this.rtScene.isXRRenderTarget = true;
    this.rtScene.texture.name = 'ink.scene';
    this.rtPaint = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
    const nf = { value: new THREE.Vector2(0.05, 400) };
    const texel = { value: new THREE.Vector2() };
    const tDepth = { value: depth };
    this.u = { nf, texel, px: { value: new THREE.Vector4() }, px1: { value: 0.001 }, gold: { value: 2 }, pen: { value: new THREE.Vector4() }, ray: { value: new THREE.Matrix4() }, eye: { value: new THREE.Vector3() } };
    const make = (name, frag, uniforms, defines) => new THREE.ShaderMaterial({ name, vertexShader: VERT, fragmentShader: frag, uniforms, defines: defines || {}, depthTest: false, depthWrite: false, toneMapped: false, fog: false, blending: THREE.NoBlending });
    this.mats = {
      paint: make('ink.paint', PAINT_FRAG, { tScene: { value: this.rtScene.texture }, tDepth, uNF: nf, uTexel: texel, uPx: this.u.px }, brush),
      press: make('ink.press', PRESS_FRAG, { tPaint: { value: this.rtPaint.texture }, tScene: { value: this.rtScene.texture }, tDepth, uNF: nf, uTexel: texel, uPen: this.u.pen, uGold: this.u.gold, uPx1: this.u.px1, uRay: this.u.ray, uEye: this.u.eye, uInkVR: { value: INK_VR }, uInkLit: { value: INK_LIT } }),
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(g, this.mats.paint);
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
    this.rtScene.setSize(w, h);
    this.rtPaint.setSize(w, h);
    this.u.texel.value.set(1 / w, 1 / h);
  }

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
    this.stats.passes = 0;
    const over = this._over;
    over.length = 0;
    this._collect(camera.children);
    this._collect(scene.children);
    const clear = r.autoClear;
    const exposure = r.toneMappingExposure;
    try {
      for (let i = 0; i < over.length; i++) over[i].visible = false;
      r.setRenderTarget(this.rtScene);
      r.toneMappingExposure = exposure * INK.exposure; // (the world only: the overlays keep theirs)
      r.render(scene, camera);
    } finally {
      r.toneMappingExposure = exposure;
      for (let i = 0; i < over.length; i++) over[i].visible = true;
      r.setRenderTarget(null);
    }
    const u = this.u;
    const h = this.stats.height;
    const k = h / 1080;
    const tan = (2 * Math.tan((camera.fov * Math.PI) / 360)) / (camera.zoom || 1) / h; // one pixel at 1 m
    const haze = scene.fog && scene.fog.far > 0 ? scene.fog.far : 60;
    u.nf.value.set(camera.near, camera.far);
    u.px.value.set(Math.max(1.5, INK.paint * k), Math.max(1, INK.line * k), tan, haze);
    u.px1.value = tan * 4;
    u.gold.value = Math.max(1, Math.round(3 * k));
    u.pen.value.set(Math.max(5, INK.gap * k), haze, this.show ? 1 : 0, INK.hatch);
    // the ray of a pixel, one metre deep: x and y of the clip corner at view z = -1
    const e = camera.projectionMatrixInverse.elements;
    const m = this._m.elements;
    for (let i = 0; i < 16; i++) m[i] = 0;
    m[0] = e[0];
    m[5] = e[5];
    m[12] = e[12];
    m[13] = e[13];
    m[14] = -1;
    m[15] = 1;
    u.ray.value.multiplyMatrices(camera.matrixWorld, this._m);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    try {
      this._pass(this.mats.paint, this.rtPaint);
      this._pass(this.mats.press, null);
      r.autoClear = false;
      for (let i = 0; i < over.length; i++) r.render(over[i], camera);
    } finally {
      r.autoClear = clear;
      r.setRenderTarget(null);
      over.length = 0;
    }
  }

  _free() {
    if (!this._built) return;
    this._built = false;
    this.rtScene.depthTexture.dispose();
    this.rtScene.dispose();
    this.rtPaint.dispose();
    for (const k in this.mats) this.mats[k].dispose();
    this.quad.geometry.dispose();
    this.stats.width = this.stats.height = this.stats.passes = 0;
  }

  dispose() {
    this.active = false;
    INK_VR[0] = 0;
    this._free();
  }
}
