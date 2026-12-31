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
import { STUFF, attachSubsurface, varyBone } from '../subsurface.js';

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
    uDeep: { value: 0 }, // 0..1 how deep the player has been (Creature3D.deep): the eyes burn redder and harder the further down
    uLife: { value: new THREE.Vector4(0, 1, 0, 0) }, // v3: breath (phase), how much of the living motion is wanted, blink 0..1, roused 0..1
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
  float mCap = uFogCap;
  #if defined( TONE_MAPPING ) && defined( AT_DREAD )
  if ( uInkVR[ 0 ].x + uInkVR[ 0 ].w > 0.0 ) mCap *= 0.45; // in the drawing it stands black before the haze
  #endif
  gl_FragColor.rgb = mix( mPreFog, fogColor, min( mFog, mCap ) ) + totalEmissiveRadiance * uGlowPierce * mFog;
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
uniform float uDeep;
uniform vec4 uLife;
uniform float uThroat;
uniform vec3 uThroatPos;`;

/** Vertex layer of the close-up relief: what the part is made of (_MASK: r flesh, g bone and teeth, b hair (0 at the scalp .. 1 at the tip), a skin). */
const MASON_LAYER = `( _mask.g > 0.5 ? ${REL.BONE}.0 : _mask.b > 0.02 ? -1.0 : ${REL.LEATHER}.0 )`;
/** It breathes: the ribs swell and sink in a wave that runs down the column, the temples beat; the hair is never quite still. Metres at rest. */
const LIFE = `
{
  float mBr = sin( uLife.x - max( vRest.z - 1.0, 0.0 ) * 0.33 );
  float mSoft = max( _mask.r, _mask.a );
  float mRib = smoothstep( 1.4, 3.0, vRest.z );
  transformed += normal * ( uLife.y * mSoft * ( mRib * 0.045 * mBr + ( 1.0 - mRib ) * 0.007 * sin( uLife.x * 4.0 + vRest.y * 2.0 ) ) / uRest.w );
  float mH = _mask.b * _mask.b * uLife.y;
  if ( mH > 0.001 ) transformed += vec3( sin( uEye.w * 1.7 + vRest.x * 3.1 + vRest.y * 1.3 ), 0.0, sin( uEye.w * 1.3 + vRest.z * 2.7 + vRest.y * 1.6 ) ) * ( 0.055 * mH / uRest.w );
}`;

/**
 * Design v3 (build_mason_sculpt.py): physically based as baked. Dead skin, meat, bone, teeth and hair carry their own colour and roughness in the atlas, with a tangent-space normal map from the sculpt; this adds the occlusion under the lantern itself (a crevice a map calls
 * dark must not light up like a wall), the wet film on the meat, its ember, the close-up relief, and the fog / near-eye rules of the older design.
 * @param {number} unit metres per position unit (skinUnit)
 */
export function patchMasonBody(mat, U, unit = 1) {
  mat.userData.masonUniforms = U;
  mat.side = THREE.FrontSide; // every part is a closed volume
  mat.defines = { ...mat.defines, AT_DREAD: 'atDread( atDc, atDn, atDv, mAo, vMasonMask )' }; // the stylized look (inkShade.js)
  mat.metalness = 1;
  mat.roughness = 1;
  if (mat.normalScale) mat.normalScale.multiplyScalar(1.05);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _mask;\nvarying vec4 vMasonMask;\nvarying vec3 vRest;\nuniform vec4 uRest;\nuniform vec4 uLife;\nuniform vec4 uEye;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvMasonMask = _mask;\nvRest = position * uRest.w + uRest.xyz;` + LIFE);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', PARS + '\nvarying vec3 vRest;\nfloat mAo = 1.0;')
      .replace('#include <clipping_planes_fragment>', NEAR_DISSOLVE)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
#ifdef USE_AOMAP
mAo = clamp( ( texture2D( aoMap, vAoMapUv ).r - uAoLo ) / ( 1.0 - uAoLo ), 0.0, 1.0 );
#endif
diffuseColor.rgb *= uTint * mix( vec3( 0.42, 0.24, 0.22 ), vec3( 1.0 ), smoothstep( 0.04, 0.55, mAo ) ); // what lies deep goes red before it goes black`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = max( roughnessFactor * mix( 1.0, 0.72, max( vMasonMask.r, vMasonMask.a * 0.45 ) * uWet ), 0.16 );`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmb * mAo;
reflectedLight.directSpecular *= mix( 0.25, 1.0, smoothstep( 0.1, 0.6, mAo ) ); // no highlight at the bottom of a hole
{ // skin and meat pass a little light on: what leaves the shadow's edge has been through blood
  float mSk = clamp( vMasonMask.r + vMasonMask.a * 0.35, 0.0, 1.0 ) * mAo;
  float mE = max( reflectedLight.directDiffuse.r, max( reflectedLight.directDiffuse.g, reflectedLight.directDiffuse.b ) );
  float mAl = max( diffuseColor.r, max( diffuseColor.g, diffuseColor.b ) ) + 0.02;
  float mT = clamp( mE / mAl * 3.0, 0.0, 1.0 );
  reflectedLight.directDiffuse *= mix( vec3( 1.0 ), mix( vec3( 1.7, 0.62, 0.55 ), vec3( 1.0 ), mT ), mSk );
}`,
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
  mat.customProgramCacheKey = () => 'mason-rig-v9' + (/atFogFactor/.test(THREE.ShaderChunk.fog_pars_fragment) ? '-rf' : '');
  attachRelief(mat, { expr: MASON_LAYER, slope: 0.55, wear: 0.0, cav: 0.35, rm: 0, unit });
  // the lantern gets into it: skin and lips go red round their edge and glow with the light behind them, tusks and teeth like old horn
  attachSubsurface(mat, { stuff: STUFF.flesh, mask: 'clamp( vMasonMask.r + vMasonMask.a * 0.8, 0.0, 1.0 ) * ( 0.35 + 0.65 * mAo )', vary: varyBone('vMasonMask.g * mAo') });
}

/**
 * Design v3's eyes: a dead man's, too large. The UV is the plane the eye looks through, so the iris sits where the bone points. Near, they are wet
 * yellowed balls, bloodshot, with a dull red iris and a pupil shrunk to a pinprick that opens to a black hole before it strikes; one is blind,
 * clouded over (_MASK.g). They blink with a membrane that comes across from the corner. Only rage lights them from inside; from afar the whole
 * ball does: two red points in the dark. _MASK.r = the big ones, _MASK.b = a number of its own for each.
 */
export function patchMasonEye(mat, U) {
  mat.userData.masonUniforms = U;
  mat.side = THREE.FrontSide;
  mat.roughness = 0.07;
  // the stylized look: one burns, one is dead and white; the pupil a hole in both
  mat.defines = {
    ...mat.defines,
    AT_DREAD:
      'mix( mix( vec3( 1.0, 0.03, 0.015 ), mix( vec3( 1.0, 0.42, 0.2 ), vec3( 1.0, 0.03, 0.015 ), eFar ), eIn ), vec3( 0.86, 0.84, 0.76 ), eBlind * ( 1.0 - 0.8 * eFar ) ) * ( 1.0 - ePup * eIn * ( 1.0 - eFar ) ) * ( 1.0 - 0.9 * eLid ) * smoothstep( 0.95, 0.5, eR )',
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 _mask;\nvarying vec4 vMasonMask;\nvarying vec2 vEyeUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMasonMask = _mask;\nvEyeUv = uv * 2.0 - 1.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        PARS +
          `
varying vec2 vEyeUv;
float eCloud( vec2 p ) { return 0.5 + 0.25 * sin( p.x * 7.0 + 2.0 * sin( p.y * 5.0 ) ) + 0.25 * sin( p.y * 9.0 + 2.3 * sin( p.x * 6.0 + 1.0 ) ); }`,
      )
      .replace('#include <clipping_planes_fragment>', NEAR_DISSOLVE)
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float eR = length( vEyeUv );
float eA = atan( vEyeUv.y, vEyeUv.x );
float eBig = step( 0.5, vMasonMask.r );
float eBlind = step( 0.5, vMasonMask.g );
float eOwn = vMasonMask.b * 40.0;
float eRage = smoothstep( 1.25, 1.8, uEye.x );
float eFar = smoothstep( 8.0, 24.0, uEye.y );
// the lid: a wet skin across the eye from the inner corner
float eB = mix( smoothstep( 0.975, 1.0, sin( uEye.w * 1.1 + eOwn ) ), uLife.z, eBig );
float eLid = smoothstep( 0.0, 0.05, eB * 2.3 - 1.12 - vEyeUv.x * mix( 1.0, - 1.0, eBlind ) + 0.12 * vEyeUv.y );
float eI = mix( 0.34, 0.2, eBig ); // small in all that white: it stares
float eW = eI * ( 1.0 + 0.012 * sin( eA * 3.0 + eOwn ) + 0.012 * sin( eA * 17.0 + 2.0 * sin( eA * 5.0 ) ) ); // not a circle: nothing on it is
float eIn = 1.0 - smoothstep( eW * 0.78, eW * 1.08, eR );
float eT = clamp( eR / eW, 0.0, 1.0 );
float eFib = 0.5 + 0.28 * sin( eA * 31.0 + 4.0 * sin( eA * 7.0 + 1.3 ) + eT * 5.0 ) + 0.22 * sin( eA * 53.0 + 3.0 * sin( eA * 4.0 ) );
eFib = mix( eFib, 0.5, smoothstep( 4.0, 11.0, uEye.y ) );
float ePup = 1.0 - smoothstep( 0.9, 1.1, eT / mix( 0.3, 0.82, eRage ) * ( 1.0 + 0.09 * sin( eA * 3.0 + 1.0 ) ) );
// the white: yellowed, its vessels burst, redder toward the lids
float eV1 = 1.0 - smoothstep( 0.0, 0.26, abs( sin( eA * 9.0 + 2.6 * sin( eR * 9.0 + eA * 3.0 ) + 1.3 * sin( eA * 17.0 + eR * 21.0 ) ) ) );
float eV2 = 1.0 - smoothstep( 0.0, 0.2, abs( sin( eA * 23.0 + 3.1 * sin( eR * 14.0 + eA * 5.0 ) ) ) );
float eV = clamp( ( eV1 * 0.7 + eV2 * 0.4 ) * smoothstep( eI * 0.9, eI + 0.2, eR ), 0.0, 1.0 ) * ( 1.0 - 0.6 * smoothstep( 5.0, 14.0, uEye.y ) );
float eC = eCloud( vEyeUv * 1.7 + eOwn );
vec3 eWhite = mix( vec3( 0.74, 0.69, 0.58 ), vec3( 0.6, 0.47, 0.38 ), eC );
eWhite = mix( eWhite, vec3( 0.42, 0.016, 0.01 ), max( eV * 0.85, smoothstep( 0.42, 0.68, eR ) * 0.9 ) );
eWhite = mix( eWhite, vec3( 0.3, 0.004, 0.003 ), uDeep * ( 0.45 + 0.5 * eV ) ); // the deeper, the more the blood has it
vec3 eIris = mix( vec3( 0.075, 0.006, 0.004 ), vec3( 0.3, 0.03, 0.012 ), eFib * eFib ) * ( 1.0 - 0.85 * smoothstep( 0.6, 1.0, eT ) );
eIris = mix( eIris, vec3( 0.002 ), ePup );
vec3 eMilk = mix( vec3( 0.62, 0.65, 0.62 ), vec3( 0.42, 0.44, 0.42 ), eC ); // blind: the iris is a shadow under the cloud
vec3 eCol = mix( mix( eWhite, eIris, eIn ), mix( eWhite, eMilk * ( 1.0 - 0.35 * smoothstep( 0.6, 0.95, eT ) * ( 1.0 - smoothstep( 0.95, 1.1, eT ) ) ), 1.0 - smoothstep( eW * 0.9, eW * 1.25, eR ) ), eBlind );
eCol = mix( eCol, vec3( 0.13, 0.05, 0.035 ) * ( 0.6 + 0.6 * eC ), eLid );
diffuseColor.rgb = eCol * ( 1.0 - 0.85 * smoothstep( 0.26, 0.66, eR ) ) * ( 1.0 - 0.6 * smoothstep( 0.02, 0.4, vEyeUv.y ) ); // it lies deep: the rim and the top are in the shadow of the socket
roughnessFactor = mix( 0.07, 0.3, eLid );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `{
  float eBody = ( 0.3 + 0.7 * eFib ) * ( 1.0 - 0.7 * smoothstep( 0.75, 1.0, eT ) );
  vec3 eRed = mix( vec3( 1.0, 0.03, 0.012 ), vec3( 1.0, 0.0, 0.0 ), uDeep );
  float eHot = uDeep * uDeep * ( 0.85 + 0.15 * sin( uEye.w * 2.3 + eOwn ) );
  float eNear = eIn * ( 1.0 - ePup ) * eBody * ( 0.012 + 0.35 * uDeep + 2.1 * eHot + 1.5 * eRage * uEye.x ) * mix( 1.0, 0.12 + 0.6 * uDeep, eBlind );
  eNear += ( 1.0 - eIn ) * eHot * ( 0.1 + 0.55 * eV ) * ( 1.0 - smoothstep( 0.3, 0.7, eR ) ); // and it glows through the vessels of the white
  float eDark = uEye.x * ( 1.0 + 1.1 * uDeep ); // from afar: the whole ball
  totalEmissiveRadiance = eRed * mix( eNear, eDark, eFar ) * ( 1.0 - eLid );
}`,
      )
      .replace('#include <fog_fragment>', FOG_END());
  };
  mat.customProgramCacheKey = () => 'mason-eye-v3' + (/atFogFactor/.test(THREE.ShaderChunk.fog_pars_fragment) ? '-rf' : '');
}
