/* THE LANTERN — render/inkShade.js   (docs/abyssal-tether-3d/plans/INK_STYLE.md)
 * What the stylized look is made of, shared by its two versions: the full-screen one of the flat screen (inkStyle.js) and the one inside the materials
 * for a headset (installInk). The numbers, the light in steps, the hatching strokes.
 */
export const STYLES = Object.freeze(['ink', 'real']);
/** The look as numbers (lengths in pixels of a 1080 px high picture). */
export const INK = Object.freeze({
  exposure: 1.35, // the drawing is brighter than the photograph: its dark is made of ink
  lift: 0.7, // exponent of the light before it is cut into steps
  steps: 5,
  soft: 0.1, // half width of a step's border (0.5 = no steps)
  keep: 0.22, // how much of the light inside a step stays a gradient
  sat: Object.freeze([1.45, 0.82]), // colour of a pale surface, of one that is strong already (the lantern's orange is held back)
  top: 0.78, // the brightest a lit surface gets; only what glows goes past it
  shade: Object.freeze([0.7, 0.86, 1.2]), // the darks lean cool ...
  light: Object.freeze([1.03, 1.0, 0.95]), // ... the lights warm
  paint: 5.5, // brush radius
  line: 2, // outline radius on near things
  thin: 0.5, // share of it on far ones
  hatch: 0.62, // how far strokes reach into the next step
  gap: 9, // distance of two strokes
  color: Object.freeze([0.012, 0.01, 0.016]),
});

/** INK_VR: the look's shared uniform, five vec4 (one array: three's uniform clones keep a typed array by reference).
 *  [0] headset strength, strokes 0/1, pen in pixels, flat screen 0/1 (the stone hands its joints to the full-screen pass in its alpha)
 *  [1] what the shadows lean to (luminance 1) and how much, [2] the lit side, [3] the haze of the distance (as the screen shows it) and how much,
 *  [4].x how dark it gets high above the eye */
export const INK_VR = new Float32Array(20);

const LUM = [0.2126, 0.7152, 0.0722];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const NEUTRAL = { shade: ['#808080', 0], light: ['#808080', 0], haze: ['#808080', 0] };
/** Two places' colours, the second by `w`, into the shared uniform. `k` 0 = none (through the goggles everything is green). */
export function setPalette(a, b, w, k = 1, out = INK_VR) {
  const A = a || NEUTRAL;
  const B = b || A;
  const names = ['shade', 'light', 'haze'];
  for (let n = 0; n < 3; n++) {
    const p = A[names[n]];
    const q = B[names[n]];
    const c = hex(p[0]);
    const d = hex(q[0]);
    for (let i = 0; i < 3; i++) c[i] += (d[i] - c[i]) * w;
    const l = n < 2 ? c[0] * LUM[0] + c[1] * LUM[1] + c[2] * LUM[2] : 1;
    for (let i = 0; i < 3; i++) out[4 + n * 4 + i] = c[i] / l;
    out[7 + n * 4] = (p[1] + (q[1] - p[1]) * w) * k;
  }
  const g = A.gloom || 0;
  out[16] = (g + ((B.gloom || 0) - g) * w) * k;
}

/** The style from the settings and, overriding them, the address (?style=). */
export function resolveStyle(settings, search) {
  let q = search;
  if (q == null) {
    try {
      q = (typeof location !== 'undefined' && location.search) || '';
    } catch {
      q = '';
    }
  }
  const m = /[?&]style=(ink|real)\b/i.exec(q || '');
  if (m) return m[1].toLowerCase();
  const s = settings && settings.artStyle;
  return STYLES.indexOf(s) >= 0 ? s : 'ink';
}

const smooth = (x, a, b) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
/** Strokes are for the shadows: full in the dark, none from the middle tones up. */
const hatchAt = (t) => 1 - smooth(t, 0.3, 0.56);
/** JS twin of atPress's steps (tests, tuning): display luminance 0..1 -> the inked one, `h` = the hatching at this spot, -0.5..0.5. */
export function pressLight(l, h = 0, P = INK) {
  const t = Math.pow(Math.min(1, Math.max(0, l)), P.lift);
  const x = t * P.steps + h * P.hatch * hatchAt(t);
  const i = Math.floor(x);
  const f = x - i;
  const s = Math.min(1, Math.max(0, (f - 0.5 + P.soft) / (2 * P.soft)));
  const q = Math.max(0, i + s * s * (3 - 2 * s)) / P.steps;
  const g = q + (t - q) * P.keep;
  return g <= P.top ? g : P.top + (g - P.top) * smooth(l, 0.72, 1);
}

export const f3 = (v) => `vec3( ${v.map((x) => x.toFixed(4)).join(', ')} )`;

/** Shared by the full-screen press and the materials in a headset. `uInkVR` must be declared before it. */
export const INK_GLSL = /* glsl */ `
// strokes on the surface: a triangle wave across them, -0.5..0.5. Their distance is px pixels whatever the slant (so a floor seen at a low angle never
// turns to moire), in sizes that double, faded from one to the next; lim bounds it where the surface breaks off
float atStrokes( vec2 p, float px, float lim ) {
  const vec2 dir = vec2( 0.8, 0.6 );
  float s = clamp( px * fwidth( dot( p, dir ) ), lim * 0.25, lim * 12.0 );
  float l = log2( s );
  float f = fract( l );
  s = exp2( floor( l ) );
  p += 0.5 * s * vec2( sin( p.y * 0.21 / s + p.x * 0.13 / s ), sin( p.x * 0.17 / s ) ); // a hand, not a ruler
  float x = dot( p, dir ) / s;
  return mix( abs( fract( x ) - 0.5 ) * 2.0 - 0.5, abs( fract( x * 0.5 ) - 0.5 ) * 2.0 - 0.5, smoothstep( 0.25, 0.75, f ) );
}
// the light in steps, the colour cleaned up; c as the screen shows it, h the stroke at this spot
vec3 atPress( vec3 c, float h ) {
  float L = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  float t = pow( clamp( L, 0.0, 1.0 ), ${INK.lift.toFixed(3)} );
  float x = t * ${INK.steps.toFixed(1)} + h * ( 1.0 - smoothstep( 0.3, 0.56, t ) );
  float i = floor( x );
  float qn = max( 0.0, i + smoothstep( ${(0.5 - INK.soft).toFixed(3)}, ${(0.5 + INK.soft).toFixed(3)}, x - i ) ) / ${INK.steps.toFixed(1)};
  float g = mix( qn, t, ${INK.keep.toFixed(3)} );
  g = mix( min( g, ${INK.top.toFixed(3)} ), g, smoothstep( 0.72, 1.0, L ) );
  float hi = max( c.r, max( c.g, c.b ) );
  float st = 1.0 - min( c.r, min( c.g, c.b ) ) / max( hi, 1e-3 );
  c = mix( vec3( L ), c, mix( ${INK.sat[0].toFixed(3)}, ${INK.sat[1].toFixed(3)}, smoothstep( 0.15, 0.85, st ) ) );
  c = max( c, 0.0 ) * ( g / max( L, 0.004 ) );
  c *= mix( ${f3(INK.shade)}, ${f3(INK.light)}, smoothstep( 0.1, 0.65, g ) );
  // the colours of the place: a hue of its own in the shadows, another in the light, at the same lightness
  c = mix( c, g * uInkVR[ 1 ].rgb, uInkVR[ 1 ].a * ( 1.0 - smoothstep( 0.1, 0.5, g ) ) );
  c = mix( c, g * uInkVR[ 2 ].rgb, uInkVR[ 2 ].a * smoothstep( 0.35, 0.8, g ) );
  // an over-bright colour goes toward white, not flat
  hi = max( c.r, max( c.g, c.b ) );
  c = mix( c, vec3( hi ), 0.5 * smoothstep( 1.0, 1.8, hi ) );
  return c;
}
// far things sink into the colour of the air, ink and all; what glows shines through
// (up: metres over the eye; the dark gathers under the ceilings)
vec3 atFar( vec3 c, float d, float up ) {
  float k = ( 1.0 - exp( - max( d - 9.0, 0.0 ) / 42.0 ) ) * uInkVR[ 3 ].a;
  float dull = 1.0 - smoothstep( 0.6, 1.0, max( c.r, max( c.g, c.b ) ) );
  return mix( c, uInkVR[ 3 ].rgb, k * dull ) * ( 1.0 - uInkVR[ 4 ].x * dull * smoothstep( 3.0, 30.0, up ) );
}
`;

/**
 * Puts the headset's version into every MeshStandardMaterial's tone mapping step, whatever else patches the material. Once, before the first one compiles.
 * Outlines here: `ndv / fwidth(ndv)` is the distance in pixels to where a surface turns away from the eye (a hand, a chain link, the Mason), and the
 * unit-box stone knows its own edges (materials.js BEVEL_FRAG -> atPenLine).
 */
export function installInk(T) {
  const C = T.ShaderChunk;
  if (C.tonemapping_pars_fragment.indexOf('uInkVR') >= 0) return;
  for (const k of ['standard', 'physical']) if (T.ShaderLib[k]) T.ShaderLib[k].uniforms.uInkVR = { value: INK_VR };
  C.tonemapping_pars_fragment += `
#ifdef STANDARD
uniform vec4 uInkVR[ 5 ];
${INK_GLSL}
#endif
`;
  C.tonemapping_fragment = `
#if defined( TONE_MAPPING )
  #ifdef STANDARD
  #ifdef AT_PEN_STONE
  if ( uInkVR[ 0 ].w > 0.0 ) gl_FragColor.a = 1.0 - atPenStone;
  #endif
  if ( uInkVR[ 0 ].x > 0.0 ) {
    vec3 atIc = sqrt( toneMapping( gl_FragColor.rgb * ${INK.exposure.toFixed(3)} ) );
    float atId = length( vViewPosition );
    float atIh = 0.0;
    vec3 atIn = nonPerturbedNormal;
    if ( uInkVR[ 0 ].y > 0.0 && atId < 22.0 ) {
      vec3 atIp = ( - vViewPosition - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix );
      vec3 atIw = abs( atIn * mat3( viewMatrix ) );
      vec2 atIs = atIw.y > max( atIw.x, atIw.z ) ? atIp.xz : atIw.x > atIw.z ? atIp.zy : atIp.xy;
      atIh = atStrokes( atIs, 8.0, 0.004 * atId ) * ${INK.hatch.toFixed(3)} * ( 1.0 - smoothstep( 8.0, 22.0, atId ) );
    }
    atIc = atPress( atIc, atIh );
    float atNv = abs( dot( atIn, vViewPosition ) ) / atId;
    float atInk = 1.0 - smoothstep( 0.6, 1.4, atNv / max( fwidth( atNv ), 1e-5 ) / uInkVR[ 0 ].z );
    #ifdef AT_PEN_LINE
      atInk = max( atInk, atPenLine );
    #endif
    #ifdef AT_PEN_STONE
      atInk = max( atInk, atPenStone );
    #endif
    atIc = mix( atIc, ${f3(INK.color)}, atInk * ( 1.0 - smoothstep( 15.0, 45.0, atId ) ) );
    atIc = atFar( atIc, atId, - dot( vViewPosition, vec3( viewMatrix[ 0 ].y, viewMatrix[ 1 ].y, viewMatrix[ 2 ].y ) ) );
    gl_FragColor.rgb = atIc * atIc;
  } else
  #endif
  gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif
`;
}

/**
 * What stands behind a hole in the masonry: storeys of pointed arches, three rows deep, each paler than the one before it, down and up without an end.
 * Drawn on the sky dome in the colour of its haze, so it belongs to the place; at rest in the world, too far away to come closer.
 */
export function patchVoid(mat) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uInkVR = { value: INK_VR };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAtDir;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vAtDir = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAtDir;
uniform vec4 uInkVR[ 5 ];
// one row of arches: n of them around, storeys of height p (tangent of the view's elevation); 1 = stone, 0 = open
float atArcade( vec2 q, float n, float p, float shift ) {
  vec2 c = vec2( q.x * n + shift, q.y / p + shift * 0.37 );
  float col = floor( c.x );
  c.y += 0.5 * mod( floor( c.x / 5.0 ), 2.0 );
  c = fract( c );
  float x = abs( c.x - 0.5 );
  float top = 0.86 - 0.42 * pow( x / 0.36, 1.7 ); // a pointed arch
  float open = step( x, 0.36 ) * step( c.y, top ) * step( 0.07, c.y );
  open *= 1.0 - step( abs( c.y - 0.3 ), 0.012 ); // a rail
  return 1.0 - open * step( 0.12, fract( sin( col * 91.7 + shift ) * 43.7 ) );
}`,
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
  if ( ( uInkVR[ 0 ].x + uInkVR[ 0 ].w ) * uInkVR[ 3 ].a > 0.0 ) { // (only where data/areas.js gives the place a haze: level 1)
    vec3 atD = normalize( vAtDir );
    float atHz = max( length( atD.xz ), 0.05 );
    vec2 atQ = vec2( atan( atD.x, atD.z ) / 6.2831853 + 0.5, atD.y / atHz );
    float atV = 1.5;
    atV = mix( atV, 1.2, atArcade( atQ, 130.0, 0.115, 0.31 ) );
    atV = mix( atV, 0.95, atArcade( atQ, 84.0, 0.19, 0.17 ) );
    atV = mix( atV, 0.72, atArcade( atQ, 52.0, 0.33, 0.0 ) );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, uInkVR[ 3 ].rgb, uInkVR[ 3 ].a ) * mix( atV, 0.9, smoothstep( 1.0, 2.6, abs( atQ.y ) ) ) * ( 1.0 - uInkVR[ 4 ].x * smoothstep( 0.1, 0.7, atQ.y ) );
  }`,
      );
  };
}
