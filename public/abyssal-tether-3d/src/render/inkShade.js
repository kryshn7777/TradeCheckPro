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
  mud: Object.freeze([0.25, 0.6]), // up to this saturation a middle tone is mud and takes the place's own colour, from this one on it has one
  deep: 0.125, // the darkest a wall near you gets: the colour of the shadow at this lightness, so only ink is black ...
  deepFar: Object.freeze([7, 34, 0.3]), // ... from here (m) on less of it, down to this share there: what is far away stays in the dark
  near: Object.freeze([0.75, 1.5]), // your own hands and what they hold keep their colours (m)
  calm: Object.freeze([6, 26, 0.62]), // far stone: the light in it goes softer from step to step (a scan's grain no longer turns into black and white dots)
  pen: 0.6, // how much of the alpha the stone's joints use: 1 = nothing drawn, 1 - pen = a full line, 0 = the Mason (which draws itself, see atDread)
  mark: 0.3, // ... and this: a thing to take or to use (markMaterial)
  pool: Object.freeze([0.22, 0.66]), // drawn light (drawnLight.js) works in full up to this lightness and no longer from this one
  gold: Object.freeze([1, 0.83, 0.42]),
  goldFar: Object.freeze([32, 48]), // its edge fades from here to there (m)
});
/** The Mason in this look: no pen on it. A mass of black, and what one hard light from below picks out of it: bone, dead skin, meat. */
export const DREAD_INK = Object.freeze({
  key: Object.freeze([-0.52, -0.46, 0.72]), // the light, seen from the eye: low, from the lantern's side
  black: Object.freeze([0.006, 0.004, 0.008]),
  skin: Object.freeze([Object.freeze([0.13, 0.125, 0.165]), Object.freeze([0.72, 0.68, 0.62])]), // half lit, lit
  bone: Object.freeze([Object.freeze([0.46, 0.41, 0.36]), Object.freeze([0.97, 0.92, 0.82])]),
  meat: Object.freeze([Object.freeze([0.26, 0.004, 0.01]), Object.freeze([0.78, 0.02, 0.018])]),
  at: Object.freeze([0.2, 0.44]), // how much light it takes for the first and the second
});

/** INK_VR: the look's shared uniform, six vec4 (one array: three's uniform clones keep a typed array by reference).
 *  [0] headset strength, strokes 0/1, pen in pixels, flat screen 0/1 (the stone hands its joints to the full-screen pass in its alpha)
 *  [1] what the shadows lean to (luminance 1) and how much, [2] the lit side, [3] the haze of the distance (as the screen shows it) and how much,
 *  [4].x how dark it gets high above the eye, .y how much of the coloured dark is gone with the lantern (drawnLight.js), [5] the colour between light and shadow (luminance 1) and how much of it */
export const INK_VR = new Float32Array(24);
/** The drawn light (drawnLight.js): the lantern's circle and the INK_POOLS nearest pools, each two vec4: middle, 1 / radius^2; colour x strength.
 *  Nearest first: a headset reads INK_POOLS_VR of them. */
export const INK_POOLS = 10;
export const INK_POOLS_VR = 5;
export const INK_LIT = new Float32Array((INK_POOLS + 1) * 8);

const LUM = [0.2126, 0.7152, 0.0722];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const NEUTRAL = { shade: ['#808080', 0], light: ['#808080', 0], haze: ['#808080', 0], mid: ['#808080', 0] };
/** From one colour to another round the wheel, not straight through its middle: teal and rust in equal parts are grey, and so was every border of two areas. */
function blend(p, q, w) {
  const a = hsv(p);
  const b = hsv(q);
  let d = ((b[0] - a[0] + 9) % 6) - 3; // the short way round ...
  if (Math.abs(d) > 2 && Math.abs(((a[0] + d / 2 + 6) % 6) - 2) < 1) d -= 6 * Math.sign(d); // ... but a long way goes through violet, never through grass
  const h = (a[0] + d * w + 6) % 6;
  const s = a[1] + (b[1] - a[1]) * w;
  const v = a[2] + (b[2] - a[2]) * w;
  return [5, 3, 1].map((n) => v - v * s * Math.max(0, Math.min(1, (n + h) % 6, 4 - ((n + h) % 6))));
}
/** [hue 0..6, saturation, value] */
function hsv(c) {
  const v = Math.max(c[0], c[1], c[2]);
  const d = v - Math.min(c[0], c[1], c[2]);
  const h = !d ? 0 : v === c[0] ? (c[1] - c[2]) / d : v === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
  return [(h + 6) % 6, v ? d / v : 0, v];
}
const SLOTS = [['shade', 4], ['light', 8], ['haze', 12], ['mid', 20]];
/** Two places' colours, the second by `w`, into the shared uniform. `k` 0 = none (through the goggles everything is green). */
export function setPalette(a, b, w, k = 1, out = INK_VR) {
  const A = a || NEUTRAL;
  const B = b || A;
  w = smooth(w, 0.35, 0.6); // (a place is itself soon after its border, not only in its middle)
  for (const [name, o] of SLOTS) {
    const p = A[name] || NEUTRAL[name];
    const q = B[name] || NEUTRAL[name];
    const c = blend(hex((p[1] > 0 ? p : q)[0]), hex((q[1] > 0 ? q : p)[0]), w); // (nothing on one side: the other's colour, less of it)
    const l = name === 'haze' ? 1 : c[0] * LUM[0] + c[1] * LUM[1] + c[2] * LUM[2];
    for (let i = 0; i < 3; i++) out[o + i] = c[i] / l;
    out[o + 3] = (p[1] + (q[1] - p[1]) * w) * k * (name === 'mid' ? 1 - 2.4 * w * (1 - w) : 1); // (what lies between two places' own colours is only hinted at)
  }
  const g = A.gloom || 0;
  out[16] = (g + ((B.gloom || 0) - g) * w) * k;
}

/**
 * What the player can take or use: a thin gold edge just inside its outline, on every side, near and far. On the flat screen the material only leaves a
 * number in the picture's alpha (INK.mark) and the press draws the edge, the same width at any distance; in a headset the material draws it. Shared level
 * materials: an instance whose `iLm` is -1 (objectivesView.js).
 */
export function markMaterial(mat) {
  mat.defines = { ...mat.defines, AT_MARK: '' };
  mat.needsUpdate = true;
  return mat;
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

/** Shared by the full-screen press and the materials in a headset. `uInkVR` must be declared before it (and `uInkLit`, AT_LITS: how many of it). */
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
// the three sides of a block in the dark, as one draws them: the top lightest, one flank darker than the other (n: in the world)
float atSide( vec3 n ) { n = n * n; return ( 1.25 * n.y + 1.0 * n.x + 0.68 * n.z ) / max( n.x + n.y + n.z, 1e-6 ); }
// the drawn light at a place: P, and n the way its surface looks (towards the eye)
vec3 atPools( vec3 P, vec3 n ) {
  vec3 s = vec3( 0.0 );
  for ( int i = 0; i < AT_LITS; i ++ ) {
    vec4 q = uInkLit[ 2 * i ];
    vec3 v = q.xyz - P;
    float d2 = dot( v, v );
    float k = max( 1.0 - d2 * q.w, 0.0 );
    s += uInkLit[ 2 * i + 1 ].rgb * k * k * ( 3.0 - 2.0 * k ) * smoothstep( - 0.2, 0.55, dot( n, v ) * inversesqrt( max( d2, 1e-4 ) ) );
  }
  return s / ( 1.0 + 0.6 * max( s.r, s.b ) ); // (two lights on one spot are not twice as bright)
}
// the light in steps, the colour cleaned up; c as the screen shows it, h the stroke at this spot, d its distance (m),
// side how light this side of a thing is in the dark (atSide), lit the drawn light here (atPools)
vec3 atPress( vec3 c, float h, float d, float side, vec3 lit ) {
  float L = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  float mine = smoothstep( ${INK.near[0].toFixed(2)}, ${INK.near[1].toFixed(2)}, d );
  // drawn light lifts what is dark into the middle tones, with the grain of the thing in it; what is bright already it leaves alone
  c += lit * ( 0.24 + 0.9 * L ) * ( 1.0 - smoothstep( ${INK.pool[0].toFixed(2)}, ${INK.pool[1].toFixed(2)}, L ) ) * mix( 0.3, 1.0, mine );
  L = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  float t = pow( clamp( L, 0.0, 1.0 ), ${INK.lift.toFixed(3)} );
  float x = t * ${INK.steps.toFixed(1)} + h * ( 1.0 - smoothstep( 0.3, 0.56, t ) );
  float i = floor( x );
  float qn = max( 0.0, i + smoothstep( ${(0.5 - INK.soft).toFixed(3)}, ${(0.5 + INK.soft).toFixed(3)}, x - i ) ) / ${INK.steps.toFixed(1)};
  float g = mix( qn, t, mix( ${INK.keep.toFixed(3)}, ${INK.calm[2].toFixed(3)}, smoothstep( ${INK.calm[0].toFixed(1)}, ${INK.calm[1].toFixed(1)}, d ) ) );
  g = mix( min( g, ${INK.top.toFixed(3)} ), g, smoothstep( 0.72, 1.0, L ) );
  float hi = max( c.r, max( c.g, c.b ) );
  float st = 1.0 - min( c.r, min( c.g, c.b ) ) / max( hi, 1e-3 );
  c = mix( vec3( L ), c, mix( ${INK.sat[0].toFixed(3)}, ${INK.sat[1].toFixed(3)}, smoothstep( 0.15, 0.85, st ) ) );
  c = max( c, 0.0 ) * ( g / max( L, 0.004 ) );
  c *= mix( ${f3(INK.shade)}, ${f3(INK.light)}, smoothstep( 0.1, 0.65, g ) );
  // the colours of the place: a hue of its own in the shadows, another in the light, at the same lightness
  c = mix( c, g * uInkVR[ 1 ].rgb, uInkVR[ 1 ].a * ( 1.0 - smoothstep( 0.1, 0.5, g ) ) );
  c = mix( c, g * uInkVR[ 2 ].rgb, uInkVR[ 2 ].a * smoothstep( 0.35, 0.8, g ) );
  // between the two they cancel each other out (an orange lamp in a blue shadow is grey): there the place has a third colour
  hi = max( c.r, max( c.g, c.b ) );
  st = ( hi - min( c.r, min( c.g, c.b ) ) ) / max( hi, 1e-3 );
  c = mix( c, g * uInkVR[ 5 ].rgb, uInkVR[ 5 ].a * mine * ( 1.0 - smoothstep( ${INK.mud[0].toFixed(2)}, ${INK.mud[1].toFixed(2)}, st ) ) * smoothstep( 0.1, 0.24, g ) * ( 1.0 - smoothstep( 0.5, 0.82, g ) ) );
  // a dark thing is a dark COLOUR, not a hole: black belongs to the pen and to the Mason
  float deep = ${INK.deep.toFixed(3)} * side * mix( 1.0, ${INK.deepFar[2].toFixed(2)}, smoothstep( ${INK.deepFar[0].toFixed(1)}, ${INK.deepFar[1].toFixed(1)}, d ) ) * mix( 0.55, 1.0, mine ) * ( 1.0 - uInkVR[ 4 ].y );
  c = mix( max( c, uInkVR[ 1 ].rgb * deep * min( uInkVR[ 1 ].a * 1.7, 1.0 ) + 0.35 * c ), c, smoothstep( 0.1, 0.34, g ) );
  // an over-bright colour goes toward white, not flat
  hi = max( c.r, max( c.g, c.b ) );
  c = mix( c, vec3( hi ), 0.5 * smoothstep( 1.0, 1.8, hi ) );
  return c;
}
// the Mason: c as the screen would show it, n its surface seen from the eye, nv how much it faces the eye, ao how open the place is,
// m what it is made of (_MASK: meat, bone and teeth, hair, skin)
vec3 atDread( vec3 c, vec3 n, float nv, float ao, vec4 m ) {
  float L = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) + 0.35 * c.r;
  float key = smoothstep( 0.05, 0.85, dot( n, normalize( ${f3(DREAD_INK.key)} ) ) );
  float x = L * ( 0.12 + 0.88 * key ) * smoothstep( 0.12, 0.62, ao ) * smoothstep( 0.06, 0.36, nv ); // holes, folds and every rim: black
  float bone = clamp( m.g * 1.6 - 0.2, 0.0, 1.0 );
  float meat = clamp( m.r * 1.6 - 0.2, 0.0, 1.0 ) * ( 1.0 - bone );
  float a = ${DREAD_INK.at[0].toFixed(3)} * ( 1.0 - 0.35 * bone - 0.25 * meat );
  float b = ${DREAD_INK.at[1].toFixed(3)} * ( 1.0 - 0.45 * bone - 0.3 * meat );
  vec3 lo = mix( mix( ${f3(DREAD_INK.skin[0])}, ${f3(DREAD_INK.meat[0])}, meat ), ${f3(DREAD_INK.bone[0])}, bone );
  vec3 hi = mix( mix( ${f3(DREAD_INK.skin[1])}, ${f3(DREAD_INK.meat[1])}, meat ), ${f3(DREAD_INK.bone[1])}, bone );
  vec3 o = mix( ${f3(DREAD_INK.black)}, lo, smoothstep( a, a + 0.035, x ) );
  o = mix( o, hi, smoothstep( b, b + mix( 0.34, 0.05, max( bone, meat ) ), x ) ) * ( 1.0 - 0.94 * smoothstep( 0.02, 0.15, m.b ) );
  float glow = smoothstep( 0.32, 0.62, c.r - 1.4 * max( c.g, c.b ) ) * ( 1.0 - 0.7 * smoothstep( 0.2, 0.6, x ) ); // what burns inside it
  return mix( o, vec3( 0.95, 0.045, 0.02 ) * max( c.r, 0.5 ), glow );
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
  for (const k of ['standard', 'physical']) if (T.ShaderLib[k]) Object.assign(T.ShaderLib[k].uniforms, { uInkVR: { value: INK_VR }, uInkLit: { value: INK_LIT } });
  C.tonemapping_pars_fragment += `
#ifdef STANDARD
uniform vec4 uInkVR[ 6 ];
uniform vec4 uInkLit[ ${2 * (INK_POOLS + 1)} ];
#define AT_LITS ${INK_POOLS_VR + 1}
${INK_GLSL}
#endif
`;
  C.tonemapping_fragment = `
#if defined( TONE_MAPPING )
  #ifdef STANDARD
  #ifdef AT_DREAD
  if ( uInkVR[ 0 ].x + uInkVR[ 0 ].w > 0.0 ) {
    float atDd = length( vViewPosition );
    vec3 atDn = normalize( mix( nonPerturbedNormal, normal, 0.3 ) );
    float atDv = dot( atDn, vViewPosition ) / atDd;
    vec3 atDc = sqrt( toneMapping( gl_FragColor.rgb * ( uInkVR[ 0 ].x > 0.0 ? ${INK.exposure.toFixed(3)} : 1.0 ) ) );
    atDc = AT_DREAD;
    if ( uInkVR[ 0 ].x > 0.0 ) atDc = mix( atDc, atFar( atDc, atDd, - dot( vViewPosition, vec3( viewMatrix[ 0 ].y, viewMatrix[ 1 ].y, viewMatrix[ 2 ].y ) ) ), 0.5 );
    gl_FragColor = vec4( atDc * atDc, uInkVR[ 0 ].w > 0.0 ? 0.0 : gl_FragColor.a );
  } else
  #endif
  {
  #ifdef AT_PEN_STONE
  if ( uInkVR[ 0 ].w > 0.0 ) gl_FragColor.a = 1.0 - ${INK.pen.toFixed(3)} * atPenStone;
  #endif
  #if defined( AT_MARK )
    const float atMk = 1.0;
  #elif defined( AT_LM )
    float atMk = step( vLmLayer, - 1.5 );
  #else
    const float atMk = 0.0;
  #endif
  if ( atMk * uInkVR[ 0 ].w > 0.0 ) gl_FragColor.a = ${INK.mark.toFixed(3)};
  if ( uInkVR[ 0 ].x > 0.0 ) {
    vec3 atIc = sqrt( toneMapping( gl_FragColor.rgb * ${INK.exposure.toFixed(3)} ) );
    float atId = length( vViewPosition );
    float atIh = 0.0;
    vec3 atIn = nonPerturbedNormal;
    vec3 atIp = ( - vViewPosition - viewMatrix[ 3 ].xyz ) * mat3( viewMatrix );
    vec3 atIw = atIn * mat3( viewMatrix );
    vec3 atIl = atPools( atIp, atIw );
    atIw = abs( atIw );
    if ( uInkVR[ 0 ].y > 0.0 && atId < 22.0 ) {
      vec2 atIs = atIw.y > max( atIw.x, atIw.z ) ? atIp.xz : atIw.x > atIw.z ? atIp.zy : atIp.xy;
      atIh = atStrokes( atIs, 8.0, 0.004 * atId ) * ${INK.hatch.toFixed(3)} * ( 1.0 - smoothstep( 8.0, 22.0, atId ) );
    }
    atIc = atPress( atIc, atIh, atId, atSide( atIw ), atIl );
    float atNv = abs( dot( atIn, vViewPosition ) ) / atId;
    float atRm = atNv / max( fwidth( atNv ), 1e-5 ) / uInkVR[ 0 ].z;
    float atInk = 1.0 - smoothstep( 0.6, 1.4, atRm );
    #ifdef AT_PEN_LINE
      atInk = max( atInk, atPenLine );
    #endif
    #ifdef AT_PEN_STONE
      atInk = max( atInk, atPenStone );
    #endif
    atIc = mix( atIc, ${f3(INK.color)}, atInk * ( 1.0 - smoothstep( 15.0, 45.0, atId ) ) );
    if ( atMk > 0.0 ) atIc = mix( atIc, ${f3(INK.gold)}, max( ( 1.0 - atInk ) * ( 1.0 - smoothstep( 1.6, 3.2, atRm ) ), 0.8 * smoothstep( 0.55, 0.3, atNv ) * ( 1.0 - atInk ) ) * ( 1.0 - smoothstep( ${INK.goldFar[0].toFixed(1)}, ${INK.goldFar[1].toFixed(1)}, atId ) ) );
    atIc = atFar( atIc, atId, - dot( vViewPosition, vec3( viewMatrix[ 0 ].y, viewMatrix[ 1 ].y, viewMatrix[ 2 ].y ) ) );
    gl_FragColor.rgb = atIc * atIc;
  } else gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
  }
  #else
  gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
  #endif
#endif
`;
}

/**
 * What stands behind a hole in the masonry: a round building without a top or a bottom, storey on storey of pointed arches, three rings of it, each paler
 * than the one before it. Drawn on the sky dome, over the fog, so no fog hides it: ink round every arch, light on one side of every pier and on the
 * ledges, a lamp still burning in a window here and there. At rest in the world, too far away to come closer.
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
uniform vec4 uInkVR[ 6 ];
// one ring: n bays around it, storeys of height p (tangent of the view's elevation), px the size of a pixel.
// x how much stone there is, y the light on it, z the ink, w a lamp behind the opening
vec4 atRing( vec2 q, float n, float p, float shift, float px ) {
  vec2 c = vec2( q.x * n + shift, q.y / p + shift * 0.37 );
  c.y += 0.5 * mod( floor( c.x / 5.0 ), 2.0 );
  vec2 id = floor( c );
  c -= id;
  float a = px * max( n * 0.159, 1.0 / p ); // a pixel in the size of a bay
  float x = abs( c.x - 0.5 );
  float top = 0.8 - 0.42 * pow( x / 0.32, 1.7 ); // a pointed arch
  float f = min( ( 0.32 - x ) * 0.8, min( ( top - c.y ) * 0.62, ( c.y - 0.12 ) * 1.4 ) ); // inside it: how far from the stone
  float r = fract( sin( dot( id, vec2( 91.7, 37.3 ) ) + shift * 11.0 ) * 43.7 );
  float walled = step( r, 0.1 ); // some were closed long ago
  float open = smoothstep( - a, a, f - 0.035 ) * ( 1.0 - walled ); // (behind the reveal: the wall is thick)
  float rail = 1.0 - smoothstep( 0.012, 0.012 + a, abs( c.y - 0.31 ) );
  float post = ( 1.0 - smoothstep( 0.008, 0.008 + a, abs( fract( c.x * 9.0 ) - 0.5 ) / 9.0 ) ) * step( c.y, 0.31 );
  open *= 1.0 - max( rail, post );
  float lit = smoothstep( 0.0, a, f ) * step( c.x, 0.5 ) * 0.9; // the reveal that faces the light
  lit = max( lit, smoothstep( 0.93 - a, 0.93, c.y ) ); // the ledge of the storey
  lit = max( lit, 0.7 * smoothstep( 0.41, 0.41 + a, x ) * step( 0.5, c.x ) * step( c.y, 0.9 ) ); // the shaft on the pier
  lit = max( lit, 0.35 * ( 1.0 - smoothstep( 0.012, 0.012 + a, abs( f + 0.055 ) ) ) ); // the moulding over the arch
  float w = 0.009;
  float ink = 1.0 - smoothstep( w, w + a, abs( f ) );
  ink = max( ink, 1.0 - smoothstep( w, w + a, abs( f - 0.035 ) ) );
  ink = max( ink, 1.0 - smoothstep( w, w + a, abs( c.y - 0.92 ) ) );
  ink = max( ink, 0.7 * ( 1.0 - smoothstep( w * 0.6, w * 0.6 + a, abs( x - 0.41 ) ) ) );
  ink *= 1.0 - 0.8 * smoothstep( 0.12, 0.35, a ); // (too fine to draw: a tone, no lines)
  float lamp = step( 0.965, r ) * ( 1.0 - smoothstep( 0.0, 0.5, length( vec2( x * 1.4, c.y - 0.36 ) ) ) );
  return vec4( 1.0 - open, lit, ink, lamp );
}`,
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
  if ( ( uInkVR[ 0 ].x + uInkVR[ 0 ].w ) * uInkVR[ 3 ].a > 0.0 ) { // (only where data/areas.js gives the place a haze: level 1)
    vec3 atD = normalize( vAtDir );
    float atHz = max( length( atD.xz ), 0.05 );
    vec2 atQ = vec2( atan( atD.x, atD.z ) / 6.2831853 + 0.5, atD.y / atHz );
    float atPx = length( fwidth( atD ) ) * 0.7 / atHz;
    vec3 atAir = mix( gl_FragColor.rgb, uInkVR[ 3 ].rgb, max( uInkVR[ 3 ].a, 0.85 ) );
    atAir *= 0.62 / max( max( atAir.r, max( atAir.g, atAir.b ) ), 0.2 ); // as light in every place: only its colour is the place's
    vec3 atLt = mix( atAir, uInkVR[ 2 ].rgb * 0.62, 0.35 );
    vec3 atC = atAir * 1.45;
    vec3 atGlow = vec3( 1.0, 0.78, 0.42 );
    vec4 atR = atRing( atQ, 120.0, 0.115, 0.31, atPx );
    atC = mix( atC, atAir * mix( 1.02, 1.2, atR.y ) * ( 1.0 - 0.2 * atR.z ), atR.x );
    atR = atRing( atQ, 76.0, 0.19, 0.17, atPx );
    atC = mix( mix( atC, atGlow, atR.w ), atAir * mix( 0.58, 0.92, atR.y ) * ( 1.0 - 0.5 * atR.z ), atR.x );
    atR = atRing( atQ, 44.0, 0.34, 0.0, atPx );
    atC = mix( mix( atC, atGlow, atR.w ), mix( atAir * 0.27, atLt * 0.8, atR.y * 0.75 ) * ( 1.0 - 0.85 * atR.z ), atR.x );
    atC = mix( atC, atAir * 0.5, smoothstep( 1.2, 3.0, abs( atQ.y ) ) );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, atC * ( 1.0 - 0.55 * uInkVR[ 4 ].x * smoothstep( 0.3, 1.5, atQ.y ) ), smoothstep( 0.0, 0.3, uInkVR[ 3 ].a ) );
  }`,
      );
  };
}

/** The great shapes that hang in front of it (materials.js `colossal`): nearer, so darker; drawn already, so the page neither prints nor hazes them again. */
export function patchFar(mat) {
  const was = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, r) => {
    if (was) was.call(mat, shader, r);
    shader.uniforms.uInkVR = { value: INK_VR };
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 uInkVR[ 6 ];').replace(
      /\}\s*$/,
      `  if ( ( uInkVR[ 0 ].x + uInkVR[ 0 ].w ) * uInkVR[ 3 ].a > 0.0 ) {
    vec3 atAir = uInkVR[ 3 ].rgb * 0.62 / max( max( uInkVR[ 3 ].r, max( uInkVR[ 3 ].g, uInkVR[ 3 ].b ) ), 0.2 );
    gl_FragColor = vec4( mix( gl_FragColor.rgb, atAir * mix( 0.1, 0.42, smoothstep( 50.0, 260.0, 1.0 / gl_FragCoord.w ) ), smoothstep( 0.0, 0.3, uInkVR[ 3 ].a ) ), uInkVR[ 0 ].w > 0.0 ? 0.0 : gl_FragColor.a );
  }
}`,
    );
  };
  mat.customProgramCacheKey = () => (key ? key.call(mat) : '') + '-far';
}
