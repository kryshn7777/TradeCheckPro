/* THE LANTERN — render/subsurface.js
 * SUBSURFACE SCATTERING: light does not stop at the surface of flesh, horn, wax or a roach's wing case. It goes in, spreads, and comes out again,
 * red the farthest, blue hardly at all (docs/abyssal-tether-3d/plans/SUBSURFACE.md).
 *
 * Two things a lit body does because of it, both inside the light loop, for every point light (lantern, lamps, the creature's own glow):
 *   1. it goes ROUND: the edge between light and dark is soft and turns red before it turns black, the more the smaller the part is
 *      (a finger, a lip, a brow ridge: a lot; a back: nothing);
 *   2. it goes THROUGH: a thin part with a light behind it glows (fingers, tusk tips, ears, wing cases, a candle under its flame).
 * Both are measured in metres: `d` = how far red, green and blue travel in the stuff, against how thick the body is right here. The thickness
 * comes from the geometry: bakeThin() writes 1 / (local radius) per vertex once at load (attribute aThin), smoothed, no texture, no fetch.
 *
 * Cost: one interpolated float and ~25 instructions per point light on the materials that ask for it, nothing on the others; no texture
 * unit, no pass, no draw call. uSssK.x = 0 (the low tier, `?sss=0`) skips it with one branch, and never recompiles.
 */
import * as THREE from 'three';

/** uSssK: x gain (0 = off), y how strongly it goes through, z what of the lantern's shadow the light coming through respects. */
export const SSS = { uSssK: { value: new THREE.Vector4(0, 1.6, 1, 0) } };
export const SSS_TIERS = Object.freeze({ low: 0, quest: 1, high: 1 });

/** What bodies are made of. d: how far red / green / blue go (m); tint: what is left of white light that went through. */
export const STUFF = Object.freeze({
  skin: Object.freeze({ d: [0.022, 0.0065, 0.003], tint: [1, 0.3, 0.16] }),
  flesh: Object.freeze({ d: [0.13, 0.026, 0.013], tint: [1, 0.17, 0.08] }), // the Mason's: a body three times our size, thin and wet: deeper than real flesh on purpose, or nobody sees it
  bone: Object.freeze({ d: [0.04, 0.024, 0.012], tint: [1, 0.7, 0.4] }), // bone, horn, teeth
  wax: Object.freeze({ d: [0.045, 0.025, 0.011], tint: [1, 0.68, 0.34] }),
  chitin: Object.freeze({ d: [0.009, 0.003, 0.001], tint: [1, 0.36, 0.08] }),
});

/** Per frame: the tier and the `?sss=` gain. */
export function driveSubsurface(tier, gain = 1) {
  const t = SSS_TIERS[tier];
  SSS.uSssK.value.x = (t === undefined ? 1 : t) * gain;
}

/** The softened light / dark edge for n.l and k = d / radius (0..1): reference of the GLSL (tests). Never more light in than out. */
export function wrapOf(nl, k) {
  const w = 0.5 * Math.min(1, Math.max(0, k));
  return Math.min(1, Math.max(0, (nl + w) / ((1 + w) * (1 + w))));
}
/** What comes out on the far side of a part of radius r (m) for a mean path d (m). */
export const throughOf = (r, d) => Math.exp((-1.6 * r) / Math.max(d, 1e-6));

/**
 * 1 / (local radius in metres) per vertex, from how fast the normals open along the edges (convex only: a hollow is not thin), averaged with
 * the neighbours twice. Vertices split by uv seams share one value. `unit` = metres per position unit (reliefMaps.skinUnit for a skinned mesh).
 * Adds the attribute `aThin` (float) once; returns it.
 */
export function bakeThin(geo, unit = 1, passes = 2) {
  if (!geo || !geo.attributes || !geo.attributes.position || !geo.attributes.normal) return null;
  if (geo.attributes.aThin) return geo.attributes.aThin;
  const P = geo.attributes.position;
  const N = geo.attributes.normal;
  const n = P.count;
  const px = new Float32Array(n * 3);
  const nx = new Float32Array(n * 3);
  let ext = 0;
  for (let i = 0; i < n; i++) {
    px[i * 3] = P.getX(i) * unit;
    px[i * 3 + 1] = P.getY(i) * unit;
    px[i * 3 + 2] = P.getZ(i) * unit;
    ext = Math.max(ext, Math.abs(px[i * 3]), Math.abs(px[i * 3 + 1]), Math.abs(px[i * 3 + 2]));
    const x = N.getX(i);
    const y = N.getY(i);
    const z = N.getZ(i);
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    nx[i * 3] = x / l;
    nx[i * 3 + 1] = y / l;
    nx[i * 3 + 2] = z / l;
  }
  // weld by position (and only then by the normal: a hard edge keeps its two sides apart)
  const q = Math.max(ext * 2e-5, 1e-6);
  const id = new Int32Array(n);
  const seen = new Map();
  let m = 0;
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(px[i * 3] / q)},${Math.round(px[i * 3 + 1] / q)},${Math.round(px[i * 3 + 2] / q)},${Math.round(nx[i * 3] * 3)},${Math.round(nx[i * 3 + 1] * 3)},${Math.round(nx[i * 3 + 2] * 3)}`;
    let w = seen.get(k);
    if (w === undefined) {
      w = m++;
      seen.set(k, w);
    }
    id[i] = w;
  }
  const ix = geo.index;
  const tri = ix ? ix.count : n;
  const sum = new Float32Array(m);
  const wt = new Float32Array(m);
  const at = (i) => (ix ? ix.getX(i) : i);
  const edge = (a, b, fn) => {
    const dx = px[b * 3] - px[a * 3];
    const dy = px[b * 3 + 1] - px[a * 3 + 1];
    const dz = px[b * 3 + 2] - px[a * 3 + 2];
    const l2 = dx * dx + dy * dy + dz * dz;
    if (l2 < 1e-12) return;
    fn(((nx[b * 3] - nx[a * 3]) * dx + (nx[b * 3 + 1] - nx[a * 3 + 1]) * dy + (nx[b * 3 + 2] - nx[a * 3 + 2]) * dz) / l2);
  };
  const eachEdge = (fn) => {
    for (let t = 0; t + 2 < tri; t += 3) {
      const a = at(t);
      const b = at(t + 1);
      const c = at(t + 2);
      fn(a, b);
      fn(b, c);
      fn(c, a);
    }
  };
  // the larger principal curvature is what makes a part thin (a finger is straight along its length): weight each edge by how much it bends
  eachEdge((a, b) =>
    edge(a, b, (c) => {
      const v = c > 0 ? Math.min(c, 2000) : 0;
      const w = 0.02 + v;
      sum[id[a]] += v * w;
      wt[id[a]] += w;
      sum[id[b]] += v * w;
      wt[id[b]] += w;
    }),
  );
  let cur = new Float32Array(m);
  for (let i = 0; i < m; i++) cur[i] = wt[i] > 0 ? sum[i] / wt[i] : 0;
  for (let p = 0; p < passes; p++) {
    const nxt = Float32Array.from(cur);
    wt.fill(1);
    eachEdge((a, b) => {
      nxt[id[a]] += cur[id[b]];
      nxt[id[b]] += cur[id[a]];
      wt[id[a]]++;
      wt[id[b]]++;
    });
    for (let i = 0; i < m; i++) nxt[i] /= wt[i];
    cur = nxt;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = cur[id[i]];
  const attr = new THREE.BufferAttribute(out, 1);
  geo.setAttribute('aThin', attr);
  return attr;
}

const f1 = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const v3 = (a) => `vec3( ${a.map(f1).join(', ')} )`;

/** `vary` for an atlas that also holds teeth, bone or horn: m = GLSL float, how much of the fragment is that. */
export const varyBone = (m, k = 0.8) => `  {
    float atSsB = clamp( ${m}, 0.0, 1.0 );
    atSsD = mix( atSsD, ${v3(STUFF.bone.d)}, atSsB );
    atSsT = mix( atSsT, ${v3(STUFF.bone.tint)}, atSsB );
    atSsM = max( atSsM, atSsB * ${f1(k)} );
  }`;

/** Declared after <common>. */
const FRAG_DECL = `
varying float vThin;
uniform vec4 uSssK;
vec3 atSsC = vec3( 0.0 ), atSsAdd = vec3( 0.0 ), atSsD = vec3( 0.0 ), atSsT = vec3( 0.0 );
float atSsM = 0.0, atSsThin = 0.0;
// one point light: col as it arrives, sha as it is after the shadows, vis what of it reaches the far side of this part
void atSubsurface( const in vec3 col, const in vec3 sha, const in float vis, const in vec3 L, const in vec3 N, const in vec3 V ) {
  float nl = dot( N, L );
  vec3 w = 0.5 * clamp( atSsD * atSsThin, 0.0, 1.0 );
  vec3 soft = clamp( ( nl + w ) / ( ( 1.0 + w ) * ( 1.0 + w ) ), 0.0, 1.0 );
  float inShade = smoothstep( 0.25, -0.1, nl ); // where the body turns away its own shadow starts: the light that went round it is not in it
  atSsAdd += max( soft - max( nl, 0.0 ), 0.0 ) * mix( sha, col * vis, inShade );
  vec3 far = exp( - 1.6 / ( max( atSsThin, 0.5 ) * max( atSsD, vec3( 1e-5 ) ) ) );
  float eye = clamp( dot( V, - normalize( L + N * 0.3 ) ), 0.0, 1.0 );
  atSsAdd += col * vis * far * atSsT * ( ( 0.35 * clamp( - nl, 0.0, 1.0 ) + 1.1 * eye * eye * eye ) * uSssK.y );
}
`;

/** The hook in the light loop (materials.js puts it into three's lights_fragment_begin, behind AT_SSS, before and after the shadows). */
export const SSS_LOOP_PRE = '\n#ifdef AT_SSS\n\t\tatSsC = directLight.color;\n#endif'; // (no declaration here: three unrolls the loop into one scope)
/** isLantern / shadowFn: GLSL. The shadow map says a finger shades its own far side; the light through it is asked for 9 cm nearer the light. */
export const sssLoopPost = (isLantern, shadowFn) => `
#ifdef AT_SSS
		if ( atSsM > 0.004 && dot( atSsC, vec3( 1.0 ) ) > 0.002 ) {
			float atSsV = 1.0;
	#ifdef AT_LSHADOW
			if ( ${isLantern} && dot( geometryNormal, directLight.direction ) < 0.25 ) atSsV = mix( 1.0, ${shadowFn}( geometryPosition + directLight.direction * 0.09, directLight.direction, pointLight.position ), uSssK.z );
	#endif
			atSubsurface( atSsC, directLight.color, atSsV, directLight.direction, geometryNormal, geometryViewDir );
		}
#endif`;

/**
 * Lets light into a MeshStandardMaterial (idempotent; chains like attachRelief). Its geometry needs bakeThin().
 * @param {THREE.MeshStandardMaterial} mat
 * @param {{ stuff?: object, mask?: string, vary?: string, thin?: string, gain?: number, decl?: string }} o  stuff: a STUFF; mask: GLSL float, how much of the
 *   fragment is that stuff (default 1); vary: GLSL that may change atSsD / atSsT / atSsM / atSsThin per fragment (another stuff in the same
 *   atlas); thin: GLSL float instead of the baked thinness (1 / m); gain: on the whole effect
 */
export function attachSubsurface(mat, o = {}) {
  if (!mat || !mat.isMeshStandardMaterial || (mat.userData && mat.userData.sss)) return false;
  const S = o.stuff || STUFF.skin;
  mat.userData.sss = { stuff: S, gain: o.gain || 1 };
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (shader, renderer) {
    if (typeof prev === 'function') prev.call(mat, shader, renderer);
    const fs = shader.fragmentShader;
    const anchor = '#include <lights_physical_fragment>'; // before the loop, in every variant of it
    if (!fs.includes(anchor) || !/#include <lights_fragment_begin>|atSsC/.test(fs) || !fs.includes('#include <lights_fragment_end>') || !shader.vertexShader.includes('#include <begin_vertex>')) return;
    shader.uniforms.uSssK = SSS.uSssK;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + (o.thin ? '' : 'attribute float aThin;\n') + 'varying float vThin;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n  vThin = ${o.thin ? '0.0' : 'aThin'};\n#ifdef USE_INSTANCING\n  vThin /= max( length( instanceMatrix[ 0 ].xyz ), 1e-4 );\n#endif`);
    shader.fragmentShader =
      '#define AT_SSS\n' +
      fs
        .replace('#include <common>', '#include <common>\n' + FRAG_DECL)
        .replace(
          anchor,
          `${anchor}
if ( uSssK.x > 0.0 ) {
  atSsD = ${v3(S.d)};
  atSsT = ${v3(S.tint)};
  atSsThin = ${o.thin || 'vThin'};
  atSsM = ${o.mask || '1.0'};
${o.vary || ''}
}`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
if ( atSsM > 0.004 ) reflectedLight.directDiffuse += atSsAdd * mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.5, 0.2 ) ) + 0.03 ), 0.35 ) * ( atSsM * uSssK.x * ${(((o.gain || 1) * 1) / Math.PI).toFixed(4)} );`,
        );
  };
  const tag = `|sss:${S.d.join()}:${S.tint.join()}:${o.mask || ''}:${o.vary || ''}:${o.thin || ''}:${o.gain || 1}`;
  mat.customProgramCacheKey = function () {
    return prevKey.call(mat) + tag;
  };
  mat.needsUpdate = true;
  return true;
}
