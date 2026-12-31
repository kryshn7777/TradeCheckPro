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
import { AREAS, DRESSED, LAYERS } from '../data/areas.js';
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
  uArL: { value: LAYERS.map((l) => new THREE.Vector2(AREA_TILE / l.tile, l.relief)) }, // per layer: repeat, relief (m)
};

/** GLSL of the noise the facing breaks along (0..1): walls and floors in their own metric uv. Its twin below gives the thresholds. */
const BREAK = 'texture2D( uMacroMap, vAtUv * 0.137 + vec2( 0.37, 0.61 ) ).r * 0.62 + texture2D( uMacroMap, vAtUv * 0.71 + vec2( 0.11, 0.29 ) ).r * 0.38';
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

/** Uniforms from the level: its chapter and its sections (their yBottom). */
export function setAreas(level) {
  const list = AREAS[level && level.chapter === 2 ? 2 : 1];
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
  }
  return list;
}

const DECL = `uniform vec4 uArYa;
uniform vec4 uArYb;
uniform vec4 uArW[ ${N} ];
uniform vec4 uArF[ ${N} ];
uniform vec3 uArWt[ ${N} ];
uniform vec3 uArFt[ ${N} ];
uniform vec3 uArDt[ ${N} ];
uniform vec2 uArL[ ${LAYERS.length} ];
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
float atBr = ${BREAK} - atArP.z;
if ( vAtTop < -0.7 ) atBr = 1.0;
float atLay = vAtTop < -0.7 ? uArF[ atSec ].w : atBr < 0.0 ? atArP.y : atArP.x;
atEdge = atBr < 0.0 ? mix( 0.42, 1.0, smoothstep( 0.0, 0.05, - atBr ) ) : 1.0 + 0.16 * ( 1.0 - smoothstep( 0.0, 0.02, atBr ) );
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
        .replace('#include <map_fragment>', 'vec4 atAl = textureGrad( map, vec3( vMapUv, atLay ), atGx, atGy );\n  diffuseColor.rgb *= atAl.rgb * atTint * atEdge;\n')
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
