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

/** Shared by the full-screen press and the materials in a headset. */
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
  // an over-bright colour goes toward white, not flat
  hi = max( c.r, max( c.g, c.b ) );
  c = mix( c, vec3( hi ), 0.5 * smoothstep( 1.0, 1.8, hi ) );
  return c;
}
`;

/**
 * The same look inside the materials, for a headset (no full-screen pass there): [strength, strokes 0/1, pen in pixels, free]. One shared array: three's
 * uniform clones keep a typed array by reference. 0 = the realistic picture, at the price of one uniform branch.
 */
export const INK_VR = new Float32Array(4);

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
uniform vec4 uInkVR;
${INK_GLSL}
#endif
`;
  C.tonemapping_fragment = `
#if defined( TONE_MAPPING )
  #ifdef STANDARD
  if ( uInkVR.x > 0.0 ) {
    vec3 atIc = sqrt( toneMapping( gl_FragColor.rgb * ${INK.exposure.toFixed(3)} ) );
    float atId = length( vViewPosition );
    float atIh = 0.0;
    vec3 atIn = nonPerturbedNormal;
    if ( uInkVR.y > 0.0 && atId < 22.0 ) {
      vec3 atIp = ( - vViewPosition - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix );
      vec3 atIw = abs( atIn * mat3( viewMatrix ) );
      vec2 atIs = atIw.y > max( atIw.x, atIw.z ) ? atIp.xz : atIw.x > atIw.z ? atIp.zy : atIp.xy;
      atIh = atStrokes( atIs, 8.0, 0.004 * atId ) * ${INK.hatch.toFixed(3)} * ( 1.0 - smoothstep( 8.0, 22.0, atId ) );
    }
    atIc = atPress( atIc, atIh );
    float atNv = abs( dot( atIn, vViewPosition ) ) / atId;
    float atInk = 1.0 - smoothstep( 0.6, 1.4, atNv / max( fwidth( atNv ), 1e-5 ) / uInkVR.z );
    #ifdef AT_PEN_LINE
      atInk = max( atInk, atPenLine );
    #endif
    atIc = mix( atIc, ${f3(INK.color)}, atInk * ( 1.0 - smoothstep( 15.0, 45.0, atId ) ) );
    gl_FragColor.rgb = atIc * atIc;
  } else
  #endif
  gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif
`;
}
