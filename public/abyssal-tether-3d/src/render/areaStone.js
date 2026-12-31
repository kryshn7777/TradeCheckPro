/* THE LANTERN — render/areaStone.js   (docs/abyssal-tether-3d/plans/AREAS.md)
 * Every area of the shaft has its own stone. The level's stone materials read two texture arrays (photo scans, one layer per material; layers and
 * the table of areas: data/areas.js) instead of one brick and one flagstone for all of it:
 *   map        sampler2DArray  rgb colour, a roughness          normalMap  sampler2DArray  xy normal, z height
 * The fragment knows its area by its height, takes the wall's or the floor's layer, and where a broad ragged noise says so the facing has come off
 * and the layer under it shows, sunk and shaded along the edge. One layer is read per fragment, whatever shows.
 *
 *   AREA                     shared uniforms (one object for every material)
 *   setAreas(level)          the areas of this level
 *   placeholderSet()         flat layers of the right mean colour, for the programs' first compile
 *   loadAreaSet(entry, abs, loadKtx)  -> { map, normalMap, tileMeters, heightM, full }   a small strip at once, `full`: a promise of the arrays
 *   areaPatch(mode)          the GLSL edits of materials.js patchMaterial   mode: 'solid' (walls and floors) | 'dress' (carved stone)
 */
import * as THREE from 'three';
import { AREAS, DRESSED, JOINTS, LAYERS } from '../data/areas.js';
import { buildNoisePack } from './surfaceNoise.js';

const N = 8; // most areas of a level
const vec4s = () => Array.from({ length: N }, () => new THREE.Vector4());
const vec3s = () => Array.from({ length: N }, () => new THREE.Vector3(1, 1, 1));
/** uv unit of the level's stone: 1 = this many metres (materials.js DEFAULT_TILE); a layer's own tile is relative to it. */
export const AREA_TILE = 4;

export const AREA = {
  uArYa: { value: new THREE.Vector4(-1e9, -1e9, -1e9, -1e9) }, // bottom (m) of areas 0..3
  uArYb: { value: new THREE.Vector4(-1e9, -1e9, -1e9, -1e9) }, // 4..7 (the last one has none)
  uArW: { value: vec4s() }, // wall: layer, layer under it, threshold of the noise under which that shows, 0
  uArF: { value: vec4s() }, // floor, the same; w: the layer of every underside
  uArWt: { value: vec3s() }, // tints
  uArFt: { value: vec3s() },
  uArDt: { value: vec3s() }, // carved stone
  uArFj: { value: vec4s() }, // the drawn joints of the stylized look (data/areas.js JOINTS): floor, wall, what is under a wall's facing
  uArWj: { value: vec4s() },
  uArUj: { value: vec4s() },
  uArL: { value: LAYERS.map((l) => new THREE.Vector2(AREA_TILE / l.tile, l.relief)) }, // per layer: repeat, relief (m)
};

/** GLSL of the noise the facing breaks along (0..1): walls and floors in their own metric uv. Its twin below gives the thresholds. */
const breakAt = (uv, lod) => {
  const t = (m, o) => (lod ? `textureLod( uMacroMap, ${uv} * ${m} + ${o}, 0.0 ).r` : `texture2D( uMacroMap, ${uv} * ${m} + ${o} ).r`);
  return `( ${t('0.137', 'vec2( 0.37, 0.61 )')} * 0.62 + ${t('0.71', 'vec2( 0.11, 0.29 )')} * 0.38 )`;
};
let _quant = null;
/** The value of that noise below which a share `p` of a surface lies. */
export function breakThreshold(p) {
  if (!_quant) {
    const S = 128;
    const px = buildNoisePack(S);
    const v = [];
    for (let i = 0; i < 4096; i++) {
      const a = px[((i * 7919) % (S * S)) * 4] / 255;
      const b = px[((i * 104729 + 37) % (S * S)) * 4] / 255;
      v.push(a * 0.62 + b * 0.38);
    }
    _quant = v.sort((x, y) => x - y);
  }
  if (!(p > 0)) return -1;
  return p >= 1 ? 2 : _quant[Math.floor(p * _quant.length)];
}

const NONE = { f: null, w: null, u: null };
/** Uniforms from the level: its chapter and its sections (their yBottom). */
export function setAreas(level) {
  const list = AREAS[level && level.chapter === 2 ? 2 : 1];
  // KNOWN: a Level3D has no `chapter` (its data has), so the line above gives level 2 the stones of level 1. Left alone until level 2 is worked on
  // again: its own list was never looked at in the game. The joints ask the data: level 2 has none.
  const joints = JOINTS[(level && level.data && level.data.chapter) || 1];
  const secs = (level && level.sections) || [];
  const y = Array.from({ length: N }, (_, i) => (i < secs.length - 1 && i < list.length - 1 && Number.isFinite(secs[i].yBottom) ? secs[i].yBottom : -1e9));
  AREA.uArYa.value.set(y[0], y[1], y[2], y[3]);
  AREA.uArYb.value.set(y[4], y[5], y[6], y[7]);
  for (let i = 0; i < N; i++) {
    const a = list[Math.min(i, list.length - 1)];
    AREA.uArW.value[i].set(a.wall[0], a.wall[1], breakThreshold(a.wall[2]), 0);
    AREA.uArF.value[i].set(a.floor[0], a.floor[1], breakThreshold(a.floor[2]), a.ceil);
    AREA.uArWt.value[i].fromArray(a.wallTint);
    AREA.uArFt.value[i].fromArray(a.floorTint);
    AREA.uArDt.value[i].fromArray(a.dress);
    const j = joints ? joints[Math.min(i, joints.length - 1)] : NONE;
    // the lines are lost where a noise is low: its threshold for the share asked for
    for (const [u, v] of [[AREA.uArFj, j.f], [AREA.uArWj, j.w], [AREA.uArUj, j.u]]) {
      if (v) u.value[i].set(v[0], v[1], v[2], breakThreshold(v[3]));
      else u.value[i].set(1, 1, 0, 0);
    }
  }
  return list;
}

const DECL = `#if defined( TONE_MAPPING ) && defined( STANDARD )
#define AT_PEN_STONE
float atPenStone = 0.0;
#endif
uniform vec4 uArFj[ ${N} ];
uniform vec4 uArWj[ ${N} ];
uniform vec4 uArUj[ ${N} ];
uniform vec4 uArYa;
uniform vec4 uArYb;
uniform vec4 uArW[ ${N} ];
uniform vec4 uArF[ ${N} ];
uniform vec3 uArWt[ ${N} ];
uniform vec3 uArFt[ ${N} ];
uniform vec3 uArDt[ ${N} ];
uniform vec2 uArL[ ${LAYERS.length} ];
`;
/**
 * The stylized look's masonry (data/areas.js JOINTS): every slab a tone of its own, and its joints in pen. The pen goes to atPenStone (inkShade.js: over the
 * picture, never through the paint). A joint is as wide as a real one near by and never under a pixel; on a far wall the blocks double in size before their
 * joints run together, on a far floor they fade out. Returns the middle of the slab, in the units of vAtUv.
 */
const SLABS = `#ifdef AT_PEN_STONE
vec3 atSlabTone = vec3( 1.0 );
vec2 atSlab( vec4 J, vec2 f, bool grow ) {
  vec4 n = texture2D( uMacroMap, vAtUv * 1.13 );
  vec2 b = abs( J.xy );
  float near = 1.0;
  if ( grow ) {
    float o = log2( 13.0 / max( min( b.x / f.x, b.y / f.y ), 0.01 ) );
    float k = clamp( ceil( o ), 0.0, 4.0 );
    b *= exp2( k );
    near = o > 0.0 ? smoothstep( 0.0, 0.25, k - o ) * smoothstep( 0.0, 0.25, 1.0 - k + o ) * step( o, 4.0 ) : smoothstep( 0.0, 0.25, - o );
  }
  vec2 c = ( vAtUv * ${AREA_TILE}.0 + ( n.rg - 0.5 ) * 0.035 * min( b.y, 1.5 ) ) / b;
  float row = floor( c.y );
  float bond = J.x > 0.0 ? 0.5 * row + 0.3 * fract( sin( row * 12.99 ) * 437.58 ) : 0.0;
  c.x += bond;
  vec2 id = floor( c );
  c -= id;
  vec2 e = min( c, 1.0 - c ) * b; // metres to the joints
  vec2 w = max( vec2( 0.008 ), f * 0.55 ) * ( 0.5 + 0.9 * n.r );
  vec2 s = smoothstep( vec2( 5.0 ), vec2( 15.0 ), b / f );
  s = mix( s, vec2( min( s.x, s.y ) ), grow ? 1.0 : 0.6 ); // (no rows of loose dashes on a wall seen from the side)
  vec2 l = ( 1.0 - smoothstep( w, w + f, e ) ) * s;
  float lost = smoothstep( -0.05, 0.02, texture2D( uMacroMap, vAtUv * 0.29 + 0.37 ).r * 0.62 + n.r * 0.38 - J.w );
  atPenStone = max( l.x, l.y ) * J.z * lost * near;
  vec2 h = fract( sin( vec2( dot( id, vec2( 127.1, 311.7 ) ), dot( id, vec2( 269.5, 183.3 ) ) ) ) * 4375.85 );
  if ( J.x < 0.0 ) h.x = 0.8 * mod( id.x + id.y, 2.0 ) + 0.2 * h.x;
  // a tone, a little warmer or cooler than its neighbour, and the worn lip that takes the light
  atSlabTone = ( J.x < 0.0 ? mix( 0.5, 1.3, h.x ) : 0.66 + 0.6 * h.x ) * mix( vec3( 1.1, 1.0, 0.86 ), vec3( 0.88, 1.0, 1.16 ), h.y );
  atSlabTone = mix( vec3( 1.0 ), atSlabTone, J.z * near * min( s.x, s.y ) );
  vec2 r = ( 1.0 - smoothstep( w + f, w * 2.0 + f * 3.0 + 0.012, e ) ) * s;
  atSlabTone *= 1.0 + 0.3 * max( r.x, r.y ) * J.z * near;
  return vec2( id.x + 0.5 - bond, id.y + 0.5 ) * b * ${1 / AREA_TILE};
}
#endif
`;
/** After the noise head, before the parallax: atLay the layer, atAS its repeat, atRel its relief, atTint, atEdge the shade under a broken edge. */
const head = (mode) => `float atArY = vAtW.y + ( texture2D( uMacroMap, vAtUv * 0.23 ).r - 0.5 ) * 2.6; // no ruler-straight border between two areas
int atSec = int( dot( vec4( lessThan( vec4( atArY ), uArYa ) ), vec4( 1.0 ) ) + dot( vec4( lessThan( vec4( atArY ), uArYb ) ), vec4( 1.0 ) ) );
float atEdge = 1.0;
${
  mode === 'dress'
    ? `float atLay = ${DRESSED}.0;
vec3 atTint = uArDt[ atSec ];
`
    : `bool atFl = vAtTop > 0.7;
vec4 atArP = atFl ? uArF[ atSec ] : uArW[ atSec ];
vec3 atTint = atFl ? uArFt[ atSec ] : uArWt[ atSec ];
float atBr = ${breakAt('vAtUv')} - atArP.z;
bool atWhole = false;
#ifdef AT_PEN_STONE
if ( uInkVR[ 0 ].x + uInkVR[ 0 ].w > 0.0 && vAtTop > -0.7 ) {
  vec2 atJf = fwidth( vAtUv ) * ${AREA_TILE}.0 + 1e-5; // metres per pixel
  vec4 atJ = atFl ? uArFj[ atSec ] : atBr < 0.0 && uArUj[ atSec ].z > 0.0 ? uArUj[ atSec ] : uArWj[ atSec ];
  if ( atJ.z > 0.0 ) {
    vec2 atJm = atSlab( atJ, atJf, ! atFl );
    if ( atFl ) { // a drawn floor changes its stone slab by slab
      atWhole = true;
      atBr = ${breakAt('atJm', true)} - atArP.z;
    }
  }
}
#endif
if ( vAtTop < -0.7 ) atBr = 1.0;
float atLay = vAtTop < -0.7 ? uArF[ atSec ].w : atBr < 0.0 ? atArP.y : atArP.x;
atEdge = atWhole ? ( atBr < 0.0 ? 0.8 : 1.0 ) : atBr < 0.0 ? mix( 0.42, 1.0, smoothstep( 0.0, 0.05, - atBr ) ) : 1.0 + 0.16 * ( 1.0 - smoothstep( 0.0, 0.02, atBr ) );
`
}vec2 atArL = uArL[ int( atLay + 0.5 ) ];
float atAS = atArL.x;
float atRel = atArL.y;
atUv0 *= atAS;
`;

/** The text edits: `parallax` and `normal` of the hq chunks, and the stock chunks the arrays are read in. */
export function areaPatch(mode) {
  const arr = (s) => s.replace(/textureGrad\( normalMap, (\w+),/g, 'textureGrad( normalMap, vec3( $1, atLay ),');
  return {
    decl: DECL,
    late: mode === 'solid' ? SLABS : '',
    parallax: (s) =>
      arr(s)
        .replace('vec2 atPUv = atUv0;', head(mode) + 'vec2 atPUv = atUv0;')
        .replace('vec2 atGx = dFdx( vAtUv );\nvec2 atGy = dFdy( vAtUv );', 'vec2 atGx = dFdx( vAtUv ) * atAS;\nvec2 atGy = dFdy( vAtUv ) * atAS;')
        .replace('uHeightM * uParallaxK.w', 'atRel * uParallaxK.w')
        .replace('* atPf * uTexScale )', '* atPf * uTexScale * atAS )')
        .replace(/uDetailScale(?! \/)/g, '( uDetailScale / atAS )'),
    normal: (s) => s.replaceAll('texture2D( normalMap, vNormalMapUv )', 'textureGrad( normalMap, vec3( vNormalMapUv, atLay ), atGx, atGy )'),
    finish: (fs) =>
      fs
        .replace('#include <map_pars_fragment>', 'uniform highp sampler2DArray map;')
        .replace('#include <normalmap_pars_fragment>', THREE.ShaderChunk.normalmap_pars_fragment.replace('uniform sampler2D normalMap;', 'uniform highp sampler2DArray normalMap;'))
        .replace('#include <map_fragment>', 'vec4 atAl = textureGrad( map, vec3( vMapUv, atLay ), atGx, atGy );\n  diffuseColor.rgb *= atAl.rgb * atTint * atEdge;\n' + (mode === 'solid' ? '#ifdef AT_PEN_STONE\n  diffuseColor.rgb *= atSlabTone;\n#endif\n' : ''))
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * atAl.a;\n'),
  };
}

function arrayTexture(data, size, srgb, name) {
  const t = new THREE.DataArrayTexture(data, size, size, LAYERS.length);
  t.name = name;
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  return finish(t, srgb, true);
}
function finish(t, srgb, mips) {
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = mips;
  t.needsUpdate = true;
  return t;
}

export function placeholderSet() {
  const n = LAYERS.length;
  const a = new Uint8Array(n * 16 * 4);
  const b = new Uint8Array(n * 16 * 4);
  LAYERS.forEach((l, i) => {
    const v = Math.round(255 * (1.055 * l.luma ** (1 / 2.4) - 0.055));
    for (let k = i * 16; k < (i + 1) * 16; k++) {
      a.set([v, v, v, 214], k * 4);
      b.set([128, 128, 128, 255], k * 4);
    }
  });
  return { map: arrayTexture(a, 4, true, 'areas-flat-a'), normalMap: arrayTexture(b, 4, false, 'areas-flat-n'), tileMeters: AREA_TILE, heightM: 1 };
}

/** The strip (all layers one above the other, 256 px each) as an array texture; its colour picture has no roughness of its own. */
async function strip(url, srgb, name) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const s = bmp.width;
  const cv = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(s, s) : Object.assign(document.createElement('canvas'), { width: s, height: s });
  const g = cv.getContext('2d', { willReadFrequently: true });
  const out = new Uint8Array(s * s * 4 * LAYERS.length);
  for (let i = 0; i < LAYERS.length; i++) {
    g.setTransform(1, 0, 0, -1, 0, s); // bottom row first, like every texture here
    g.drawImage(bmp, 0, i * s, s, s, 0, 0, s, s);
    out.set(g.getImageData(0, 0, s, s).data, i * s * s * 4);
  }
  if (bmp.close) bmp.close();
  if (srgb) for (let i = 3; i < out.length; i += 4) out[i] = 212;
  return arrayTexture(out, s, srgb, name);
}

export async function loadAreaSet(entry, abs, loadKtx) {
  const wrap = (map, normalMap) => ({ map, normalMap, ormMap: null, tileMeters: AREA_TILE, heightM: 1, name: 'areas' });
  let small = null;
  try {
    const [m, n] = await Promise.all([strip(abs(entry.smallAlbedo), true, 'areas-small-a'), strip(abs(entry.smallNormal), false, 'areas-small-n')]);
    small = wrap(m, n);
  } catch (err) {
    console.warn('[AT3D] areas: no small strip', err && err.message);
  }
  const k = entry.ktx2;
  const full =
    k && loadKtx
      ? Promise.all([loadKtx(k.albedo, true), loadKtx(k.normal, false)]).then(([m, n]) => {
          if (m && n && m.isCompressedArrayTexture && n.isCompressedArrayTexture) return wrap(finish(m, true, false), finish(n, false, false));
          for (const t of [m, n]) if (t) t.dispose();
          return null;
        })
      : Promise.resolve(null);
  if (!small) {
    const f = await full;
    return f ? Object.assign(f, { full: Promise.resolve(null) }) : null;
  }
  return Object.assign(small, { full });
}
