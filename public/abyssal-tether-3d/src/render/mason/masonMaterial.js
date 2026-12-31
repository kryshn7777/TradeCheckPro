/* ABYSSAL TETHER 3D — mason/masonMaterial.js
 * Shader patch for the rigged Mason's three atlas materials (MeshStandardMaterial from the GLB: baked albedo / tangent normal /
 * ORM). Adds, on top of the standard lighting (the lantern lights it like everything else):
 *   - the radial fog curve of the level (atFogFactor when materials.js installed it), a fog CAP for the far sighting (a dark
 *     silhouette against the haze, not a fogged-out blur) and a little emissive glint that pierces the fog;
 *   - MATTE STONE (THE LANTERN art pass): the blocks are the dressed dead under centuries of soot, not lacquer. Stone (_MASK.r = 0)
 *     gets a roughness floor (0.86), a damped direct specular, no cool rim, a lifted albedo with the baked AO crushing the cavities, and
 *     no metal (env reflection ~0.14 instead of the glTF default 0.55); only the flesh / sinew discs between the blocks (_MASK.r = 1)
 *     keep a wet film (roughness down to 0.32) and the grazing rim;
 *   - the near-eye dissolve: fragments closer than ~1.3 m to the eye dither away (interleaved gradient noise), so the crown can
 *     never fill the headset or clip the near plane;
 *   - a faint cold ambient (x albedo) + a grazing fresnel rim so the mostly unlit mass keeps its form and its outline against the haze;
 *   - the sensory glow level and the stone ramp live in uniforms (no recompiles).
 * `reduced` (settings.reducedEffects) drops the wet film.
 * SEAM EMBER (matte only): the flesh / sinew between the blocks (_MASK.r) smoulders where it is deepest (baked AO), pulsed by the
 * view's heartbeat and listening (uEmber.rgb = colour x level, kept well under the red eyes; 0 with reducedEffects).
 */
import * as THREE from 'three';
import { REL, attachRelief } from '../reliefMaps.js';

export function makeMasonUniforms() {
  return {
    uFogCap: { value: 1 },
    uGlowPierce: { value: 0.3 },
    uWet: { value: 1 },
    uNear: { value: new THREE.Vector2(0.55, 1.3) }, // dissolve starts at x metres, fully solid beyond y
    uTint: { value: new THREE.Color(1, 1, 1) },
    uAmb: { value: new THREE.Color(0.12, 0.15, 0.17) }, // a faint cold ambient so the unlit mass keeps its form (x albedo)
    uRim: { value: new THREE.Color(0, 0, 0) }, // grazing rim: off for the Mason (no cool sheen: the lantern alone shapes it); the skitterlings set their own
    uStone: { value: new THREE.Vector4(0.95, 0.7, 0.86, 0.3) }, // stone (the re-baked atlas is already lit-stone value; was 1.8 / 0.35 on the black v2 bake): albedo lift, cavity floor (x AO), roughness floor, direct specular kept
    uEmber: { value: new THREE.Color(0, 0, 0) }, // seam ember radiance (masonRigView sets it per frame)
    uEye: { value: new THREE.Vector4(0.8, 10, 1, 0) }, // v3 eyes: glow, metres to the camera, head scale, time
    uThroat: { value: 0 }, // v3: how far the face stands open (0..1): the throat's own light
    uThroatPos: { value: new THREE.Vector3() }, // ... where it burns (world)
    uRest: { value: new THREE.Vector4(0, 0, 0, 1) }, // v3: position attribute -> the head's own frame at rest (offset, metres per unit)
    uAoLo: { value: 0.15 }, // the ORM's AO floor (packed lo + (1 - lo) x ao): the shader reads the raw occlusion back
  };
}

/**
 * @param {object} [opts] opts.matte = false keeps the old all-over wet look (the skitterlings' crimson chitin, skitterMaterial.js).
 */
export function patchMasonMaterial(mat, U, opts = {}) {
  const matte = opts.matte !== false;
  mat.userData.masonUniforms = U;
  // dielectric stone: the shared reflection probe sizes envMapIntensity from these factors (lighting.js applyLookTo): 0.14, not 0.55
  if (matte && !/Emissive/i.test(mat.name || '')) {
    mat.metalness = 0;
    mat.roughness = 1;
  }
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    const fogExpr = /atFogFactor/.test(THREE.ShaderChunk.fog_pars_fragment)
      ? 'float mFog = atFogFactor( vFogDepth );'
      : `#ifdef FOG_EXP2
  float mFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
  float mFog = smoothstep( fogNear, fogFar, vFogDepth );
  #endif`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _mask;\nvarying vec4 vMasonMask;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMasonMask = _mask;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vMasonMask;
uniform float uFogCap;
uniform float uGlowPierce;
uniform float uWet;
uniform vec2 uNear;
uniform vec3 uTint;
uniform vec3 uAmb;
uniform vec3 uRim;
uniform vec4 uStone;
uniform vec3 uEmber;
uniform float uAoLo;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
{
  float mD = length( vViewPosition );
  float mNf = smoothstep( uNear.x, uNear.y, mD );
  if ( mNf < 0.999 ) {
    float mIgn = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    if ( mNf < mIgn ) discard;
  }
}`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
  float mFr = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmb;
${
  matte
    ? `  reflectedLight.directSpecular *= mix( uStone.w, 1.0, vMasonMask.r ); // dry stone: the lantern's highlight is a dull sheen
  reflectedLight.directSpecular += uRim * ( mFr * mFr * mFr ) * 0.5 * vMasonMask.r;`
    : '  reflectedLight.directSpecular += uRim * ( mFr * mFr * mFr ) * ( 0.45 + 0.55 * vMasonMask.g );'
}
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb *= uTint;
${matte ? '' : '#if 0'}
{
  // stone: lift the near-black albedo toward weathered stone, crush the baked cavities (AO packed 0.4 + 0.6 ao)
  float mAo = 1.0;
#ifdef USE_AOMAP
  mAo = smoothstep( uAoLo, 1.0, texture2D( aoMap, vAoMapUv ).r );
#endif
  diffuseColor.rgb *= mix( uStone.x * mix( uStone.y, 1.0, mAo ), 1.0, vMasonMask.r );
}
${matte ? '' : '#endif'}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        matte
          ? `#include <roughnessmap_fragment>
roughnessFactor = mix( max( roughnessFactor, uStone.z ), roughnessFactor, vMasonMask.r );
roughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.32 ), clamp( vMasonMask.r * uWet, 0.0, 1.0 ) );`
          : '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.22 ), clamp( vMasonMask.g * uWet, 0.0, 1.0 ) );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        matte
          ? `#include <emissivemap_fragment>
{
  // seam ember: only the flesh, only where it is deep in the joint
  float mOcc = 1.0;
#ifdef USE_AOMAP
  mOcc = clamp( ( texture2D( aoMap, vAoMapUv ).r - uAoLo ) / ( 1.0 - uAoLo ), 0.0, 1.0 );
#endif
  totalEmissiveRadiance += uEmber * vMasonMask.r * ( 1.0 - smoothstep( 0.2, 0.65, mOcc ) );
}`
          : '#include <emissivemap_fragment>',
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
vec3 mPreFog = gl_FragColor.rgb;
#endif
#include <fog_fragment>
#ifdef USE_FOG
{
  ${fogExpr}
  gl_FragColor.rgb = mix( mPreFog, fogColor, min( mFog, uFogCap ) ) + totalEmissiveRadiance * uGlowPierce * mFog;
}
#endif`,
      );
  };
  mat.customProgramCacheKey = () => (matte ? 'mason-rig-v5' : 'mason-rig-v3') + (/atFogFactor/.test(THREE.ShaderChunk.fog_pars_fragment) ? '-rf' : '');
}

const fogExpr = () =>
  /atFogFactor/.test(THREE.ShaderChunk.fog_pars_fragment)
    ? 'float mFog = atFogFactor( vFogDepth );'
    : `#ifdef FOG_EXP2
  float mFog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
  float mFog = smoothstep( fogNear, fogFar, vFogDepth );
  #endif`;
const NEAR_DISSOLVE = `#include <clipping_planes_fragment>
{
  float mNf = smoothstep( uNear.x, uNear.y, length( vViewPosition ) );
  if ( mNf < 0.999 ) {
    float mIgn = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    if ( mNf < mIgn ) discard;
  }
}`;
const FOG_END = () => `#ifdef USE_FOG
vec3 mPreFog = gl_FragColor.rgb;
#endif
#include <fog_fragment>
#ifdef USE_FOG
{
  ${fogExpr()}
  gl_FragColor.rgb = mix( mPreFog, fogColor, min( mFog, uFogCap ) ) + totalEmissiveRadiance * uGlowPierce * mFog;
}
#endif`;
const PARS = `#include <common>
varying vec4 vMasonMask;
uniform float uFogCap;
uniform float uGlowPierce;
uniform float uWet;
uniform vec2 uNear;
uniform vec3 uTint;
uniform vec3 uAmb;
uniform vec3 uEmber;
uniform float uAoLo;
uniform vec4 uEye;
uniform float uThroat;
uniform vec3 uThroatPos;`;

/** Vertex layer of the close-up relief: what the part is made of (_MASK: r flesh, g bone and teeth, b iron, a stone). */
const MASON_LAYER = `( _mask.r > 0.5 ? ${REL.LEATHER}.0 : _mask.g > 0.5 ? ${REL.BONE}.0 : _mask.b > 0.5 ? ${REL.IRON}.0 : ${REL.STONE}.0 )`;

/**
 * Design v3 (build_mason_sculpt.py): physically based as baked. Stone, meat, bone, iron, skin, teeth and wax carry their own colour, roughness and
 * metalness in the atlas, with a tangent-space normal map from the sculpt; this adds the occlusion under the lantern itself (a crevice a map calls
 * dark must not light up like a wall), the wet film on the meat, its ember, the close-up relief, and the fog / near-eye rules of the older design.
 * @param {number} unit metres per position unit (skinUnit)
 */
export function patchMasonBody(mat, U, unit = 1) {
  mat.userData.masonUniforms = U;
  mat.side = THREE.FrontSide; // every part is a closed volume
  mat.metalness = 1;
  mat.roughness = 1;
  if (mat.normalScale) mat.normalScale.multiplyScalar(1.15);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _mask;\nvarying vec4 vMasonMask;\nvarying vec3 vRest;\nuniform vec4 uRest;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvMasonMask = _mask;\nvRest = position * uRest.w + uRest.xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', PARS + '\nvarying vec3 vRest;\nfloat mAo = 1.0;')
      .replace('#include <clipping_planes_fragment>', NEAR_DISSOLVE)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
#ifdef USE_AOMAP
mAo = clamp( ( texture2D( aoMap, vAoMapUv ).r - uAoLo ) / ( 1.0 - uAoLo ), 0.0, 1.0 );
#endif
diffuseColor.rgb *= uTint * mix( 0.42, 1.0, smoothstep( 0.05, 0.75, mAo ) );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = max( roughnessFactor * mix( 1.0, 0.72, vMasonMask.r * uWet ), 0.16 );`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmb * mAo;
reflectedLight.directSpecular *= mix( 0.25, 1.0, smoothstep( 0.1, 0.6, mAo ) ); // no highlight at the bottom of a hole`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += uEmber * vMasonMask.r * ( 1.0 - smoothstep( 0.15, 0.6, mAo ) );
if ( uThroat > 0.002 ) { // the face stands open: something burns down in the gullet, and the teeth and the meat around it catch the light by their shape
  float mIn = ( 1.0 - smoothstep( 0.9, 1.7, length( vec2( vRest.x, ( vRest.y - 0.6 ) * 0.62 ) ) ) ) * smoothstep( - 2.1, - 0.4, vRest.z ) * ( 1.0 - smoothstep( 2.2, 3.0, vRest.z ) );
  vec3 mL = ( viewMatrix * vec4( uThroatPos, 1.0 ) ).xyz + vViewPosition;
  float mD2 = dot( mL, mL );
  float mLit = max( dot( normal, mL * inversesqrt( mD2 + 1e-4 ) ), 0.0 ) / ( 0.12 + mD2 );
  float mPulse = 0.8 + 0.2 * sin( uEye.w * 5.1 );
  totalEmissiveRadiance += ( diffuseColor.rgb * vec3( 2.6, 0.24, 0.05 ) * mLit * ( 0.25 + 0.75 * mAo )
    + vec3( 0.075, 0.0015, 0.0008 ) * smoothstep( 0.7, 1.7, vRest.z ) * mAo ) * mIn * uThroat * mPulse;
}`,
      )
      .replace('#include <fog_fragment>', FOG_END());
  };
  mat.customProgramCacheKey = () => 'mason-rig-v8' + (/atFogFactor/.test(THREE.ShaderChunk.fog_pars_fragment) ? '-rf' : '');
  attachRelief(mat, { expr: MASON_LAYER, slope: 0.8, wear: 0.35, cav: 0.6, rm: 0, unit });
}

/**
 * Design v3's eyes: wet balls behind stone lids. The UV is the plane the eye looks through, so the iris sits where the bone points: a slit pupil
 * that narrows as the glow climbs, burning fibres, a dark limbal ring, a clouded, veined white. The big eyes (_MASK.r) show all of it; the small
 * ones are all iris. From afar the whole ball lights up: two red points in the dark.
 */
export function patchMasonEye(mat, U) {
  mat.userData.masonUniforms = U;
  mat.side = THREE.FrontSide;
  mat.roughness = 0.12;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _mask;\nvarying vec4 vMasonMask;\nvarying vec2 vEyeUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMasonMask = _mask;\nvEyeUv = uv * 2.0 - 1.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', PARS + '\nvarying vec2 vEyeUv;\nfloat eyVein( vec2 p ) { return abs( sin( p.x * 9.0 + 2.4 * sin( p.y * 7.0 + 1.7 * sin( p.x * 5.0 ) ) ) ); }')
      .replace('#include <clipping_planes_fragment>', NEAR_DISSOLVE)
      .replace(
        '#include <emissivemap_fragment>',
        `{
  float eR = length( vEyeUv );
  float eA = atan( vEyeUv.y, vEyeUv.x );
  float eBig = step( 0.5, vMasonMask.r );
  float eI = mix( 0.72, 0.4, eBig ); // the iris' radius
  float eGl = uEye.x;
  float eFar = smoothstep( 9.0, 26.0, uEye.y );
  float eIn = 1.0 - smoothstep( eI * 0.92, eI, eR );
  float eFib = 0.5 + 0.5 * sin( eA * 34.0 + 3.0 * sin( eA * 9.0 + 1.3 ) + eR * 9.0 );
  eFib = mix( eFib, 0.6, smoothstep( 6.0, 14.0, uEye.y ) );
  float eT = eR / eI;
  float eSlit = length( vec2( vEyeUv.x / ( eI * mix( 0.34, 0.13, clamp( eGl - 0.5, 0.0, 1.0 ) ) ), vEyeUv.y / ( eI * 0.8 ) ) );
  float ePup = 1.0 - smoothstep( 0.82, 1.05, eSlit );
  vec3 eHot = mix( vec3( 1.0, 0.16, 0.02 ), vec3( 0.95, 0.006, 0.002 ), smoothstep( 0.15, 0.75, eT ) );
  float eBody = ( 0.35 + 0.65 * eFib ) * ( 1.0 - 0.75 * smoothstep( 0.72, 1.0, eT ) );
  vec3 eEm = eHot * eBody * eIn * ( 1.0 - 0.96 * ePup * ( 1.0 - eFar ) );
  float eV = 1.0 - smoothstep( 0.0, 0.22, eyVein( vEyeUv * vec2( 1.0, 1.6 ) + 0.3 ) );
  vec3 eWhite = mix( vec3( 0.2, 0.085, 0.06 ), vec3( 0.16, 0.008, 0.008 ), max( eV, smoothstep( 0.5, 1.0, eR ) ) );
  diffuseColor.rgb = mix( eWhite, vec3( 0.03, 0.004, 0.003 ), max( eIn, 0.0 ) );
  eEm += vec3( 0.9, 0.01, 0.004 ) * ( 1.0 - eIn ) * mix( 0.05, 0.8, eFar );
  totalEmissiveRadiance = eEm * eGl * mix( 1.5, 1.9, eBig ) * mix( 1.0, 1.25, eFar );
}`,
      )
      .replace('#include <fog_fragment>', FOG_END());
  };
  mat.customProgramCacheKey = () => 'mason-eye-v1' + (/atFogFactor/.test(THREE.ShaderChunk.fog_pars_fragment) ? '-rf' : '');
}
