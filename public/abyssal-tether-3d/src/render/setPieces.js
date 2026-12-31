/* THE LANTERN — render/setPieces.js
 * The furniture of the place: every set piece of the level (data/set-pieces.js: altars, tombs, ward beds, the crowned statue, the stores of
 * Expedition 41 ...) with scanned and sculpted detail (colour, normal, roughness, metal, occlusion maps), in ONE draw call.
 *
 *   MODELS   assets/models/set_pieces.bin (build_props.py): each kind in three levels of detail (~2,600 / 760 / 210 triangles), 20 bytes a vertex,
 *            the occlusion between the things of a piece baked into the vertices. One atlas for everything: props_albedo.ktx2 (colour, alpha = metal)
 *            and props_nr.ktx2 (normal x, y, roughness): two texture units. A headset drops the top mip level (4096 -> 2048 px).
 *   WINDOW   A level has ~390 pieces; the GPU holds only the ones around you: a fixed pool of vertex slots, one size per level of detail. The nearest
 *            pieces get the finest slots; a piece is written (in world space) once, when it comes near, a few thousand vertices a frame at most.
 *            The index buffer is the list of what is drawn: resident, in front of the eye, and within the tier's triangle budget.
 *   LIGHT    the level's lit patch (haze light, lamps, lantern, its shadow map). They cast into the lantern's cached static shadow map with a coarser
 *            level of detail (a second mesh over the same vertices, never drawn by the eye). Flames shine; a soft glow stands round each (one more call).
 *
 *   new SetPiecesView(game)   .load()   .update(dt, game)   .dispose()   .stats
 */
import * as THREE from 'three';
import { getKTX2Loader, patchMaterial } from './materials.js';
import { SET_KINDS } from '../sim/setPieceKinds.js';
import { INK_PALETTES } from '../data/areas.js';

const url = (p) => new URL('../../assets/' + p, import.meta.url).href;
export const SET_FILES = Object.freeze({ model: url('models/set_pieces.bin'), albedo: url('textures/props_albedo.ktx2'), nr: url('textures/props_nr.ktx2') });

/**
 * What each tier affords. slots: how many pieces at each level of detail are held; near: from which distance (m, to the piece's edge) a level is
 * wanted; tris: the most one eye draws; cast: how many throw a finer shadow; write: vertices written a frame; glow: flames with a halo.
 */
export const SET_TIERS = Object.freeze({
  low: { slots: [1, 5, 10], near: [3.5, 11, 24], tris: 8000, cast: 0, castR: 0, write: 2500, glow: 10 },
  quest: { slots: [2, 9, 18], near: [5.5, 13, 34], tris: 12500, cast: 3, castR: 9, write: 3600, glow: 20 },
  high: { slots: [12, 34, 80], near: [15, 38, 90], tris: 95000, cast: 14, castR: 16, write: 16000, glow: 60 },
});

/** The binary: { kinds: { name: [[v0, vn, i0, in] x 3] }, pos, nor, uv, set, index } (views into one buffer, nothing copied). */
export function parseSetPieces(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x50534c54) throw new Error('set_pieces.bin: not a set piece file');
  const n = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, n)));
  const at = 8 + n;
  const size = at + head.verts * head.stride + head.indices * 2;
  if (head.stride !== 20 || buffer.byteLength < size) throw new Error('set_pieces.bin: cut short');
  return { kinds: head.kinds, verts: head.verts, i16: new Int16Array(buffer, at, head.verts * 10), i8: new Int8Array(buffer, at, head.verts * 20), u8: new Uint8Array(buffer, at, head.verts * 20), u16: new Uint16Array(buffer, at, head.verts * 10), index: new Uint16Array(buffer, at + head.verts * 20, head.indices) };
}

const FLAME = [1.0, 0.42, 0.1];
/** Where the cloth lies in the atlas [u0, v0, u1, v1] (v from the top): the banner's, the tarpaulin's. The stylized look dyes it in the area's own colour. */
const CLOTH = [[0.75, 0.25, 1, 0.375], [0, 0.25, 0.25, 0.5]];
/** The colour that belongs to one area alone (data/areas.js `accent`), linear, 0..255; none (level 2): no dye. */
export function accentOf(chapter, section) {
  const l = INK_PALETTES[chapter];
  const p = l && l[Math.max(0, Math.min(l.length - 1, section | 0))];
  if (!p || !p.accent) return null;
  return [1, 3, 5].map((i) => Math.round(255 * Math.pow(parseInt(p.accent.slice(i, i + 2), 16) / 255, 2.2)));
}

/** The material: the level's lit patch with the atlas read in its own packing. */
export function setPieceMaterial(albedo, nr, time) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1, map: albedo, normalMap: nr, envMapIntensity: 1 });
  mat.name = 'set-pieces';
  patchMaterial(mat, { lit: true, grade: true, wetK: 0.55, wetMin: 0.04 });
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uSetT = time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aSet;\nattribute vec4 aDye;\nvarying vec4 vSet;\nvarying vec4 vDye;\n').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSet = aSet;\n  vDye = aDye;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vSet;\nvarying vec4 vDye;\nuniform float uSetT;\n')
      .replace(
        '#include <map_fragment>',
        `vec4 atPA = texture2D( map, vMapUv ); // colour, metal
  vec3 atPN = texture2D( normalMap, vNormalMapUv ).xyz; // normal x, y, roughness
  // no two of a kind are alike: some are paler, some sootier
  float atTone = vSet.y * 2.0 * ( 0.78 + 0.44 * vSet.w );
  float atDye = uInkVR[ 0 ].x + uInkVR[ 0 ].w > 0.0 ? step( 0.02, max( vDye.r, max( vDye.g, vDye.b ) ) ) : 0.0;
  if ( atDye > 0.0 ) { // cloth: its own folds, stains and gold thread, in the colour of the place
    float atHi = max( atPA.r, max( atPA.g, atPA.b ) );
    atPA.rgb = mix( vDye.rgb * 1.5 * clamp( atHi * 3.2, 0.35, 1.25 ), atPA.rgb * 1.4, vDye.a * smoothstep( 0.3, 0.6, atPA.g / max( atPA.r, 1e-3 ) ) * smoothstep( 0.1, 0.25, atPA.g ) );
  }
  diffuseColor.rgb *= atPA.rgb * mix( vec3( 1.0 ), vec3( 1.05, 1.0, 0.92 ), vSet.w ) * atTone * vSet.x;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 1.0, atPN.z, 0.4 + 0.6 * vSet.x );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = atPA.a * 0.85;')
      .replace(
        '#include <normal_fragment_maps>',
        `{
    vec3 atPm = vec3( ( atPN.xy * 2.0 - 1.0 ) * vec2( 1.0, - 1.0 ) * normalScale, 0.0 );
    atPm.z = sqrt( max( 1.0 - dot( atPm.xy, atPm.xy ), 0.03 ) );
    normal = normalize( tbn * atPm );
  }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  totalEmissiveRadiance += vDye.rgb * ( 0.16 * atDye * clamp( dot( atPA.rgb, vec3( 1.2 ) ), 0.3, 1.0 ) ); // (a colour you find again, also where no light falls)
  if ( vSet.z > 0.02 ) { // a flame (1) or live coal (~0.3)
    float atF = 0.8 + 0.2 * sin( uSetT * 11.0 + vSet.w * 40.0 ) * sin( uSetT * 5.3 + vSet.w * 17.0 );
    totalEmissiveRadiance += vec3( ${FLAME.map((v) => v.toFixed(3)).join(', ')} ) * 3.2 * atF * vSet.z * vSet.z;
    if ( vSet.z > 0.5 ) diffuseColor.rgb = vec3( 0.0 );
  }`,
      );
  };
  mat.customProgramCacheKey = () => key.call(mat) + '|set';
  return mat;
}

const GLOW_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 iAt;
uniform float uSetT;
varying vec2 vQ;
varying float vK;
void main() {
  vec3 right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
  vec3 up = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
  float h = fract( sin( dot( iAt.xyz, vec3( 12.99, 78.23, 37.71 ) ) ) * 43758.5 );
  float f = 0.86 + 0.14 * sin( uSetT * 9.0 + h * 60.0 ) * sin( uSetT * 4.1 + h * 23.0 );
  vQ = position.xy * 2.0;
  vK = f * iAt.w;
  vec3 toEye = normalize( cameraPosition - iAt.xyz );
  vec4 mvPosition = viewMatrix * vec4( iAt.xyz + toEye * 0.12 + ( right * position.x + up * position.y ) * 1.5 * sqrt( iAt.w ), 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;
const GLOW_FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
varying vec2 vQ;
varying float vK;
void main() {
  float r2 = dot( vQ, vQ );
  if ( r2 > 1.0 ) discard;
  float g = 1.0 - r2;
  float a = ( 0.05 * g * g + 0.3 * exp( - r2 * 90.0 ) ) * vK;
  #ifdef USE_FOG
    a *= 1.0 - atFogFactor( vFogDepth );
  #endif
  gl_FragColor = vec4( vec3( ${FLAME.map((v) => v.toFixed(3)).join(', ')} ) * a, 0.0 );
}
`;

const _cam = new THREE.Vector3();
const _fwd = new THREE.Vector3();

export class SetPiecesView {
  constructor(game) {
    this.game = game;
    this.scene = game.renderer.scene;
    this.level = game.level;
    this.list = ((this.level && this.level.setPieces) || []).concat((this.level && this.level.wayPieces) || []);
    this.ready = this.loading = this.failed = false;
    this.error = null;
    this.data = null;
    this.mesh = this.caster = this.glow = null;
    this.time = { value: 0 };
    this.stats = { pieces: this.list.length, drawn: 0, tris: 0, resident: 0, writes: 0, casters: 0, castTris: 0, glows: 0, verts: 0, bytes: 0 };
    this._last = new THREE.Vector3(1e9, 1e9, 1e9);
    this._near = [];
    this._sig = '';
    this._sigCast = '';
  }

  /** Fetches the models and the atlas in the background (idempotent). */
  async load() {
    if (this.loading || this.ready || this.failed || !this.list.length) return;
    this.loading = true;
    try {
      const [buf, tex] = await Promise.all([fetch(SET_FILES.model).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('set_pieces.bin ' + r.status)))), this._textures()]);
      if (this._dead) {
        for (const t of tex) t.dispose();
        return;
      }
      this.build(parseSetPieces(buf), tex[0], tex[1]);
    } catch (err) {
      this.error = err;
      this.failed = true;
    }
    this.loading = false;
  }

  async _textures() {
    const ktx = await getKTX2Loader();
    const one = async (u, srgb) => {
      let t = null;
      if (ktx) t = await ktx.loadAsync(u).catch(() => null);
      const packed = !!t;
      if (!t) {
        t = await new THREE.TextureLoader().loadAsync(u.replace('.ktx2', '.jpg'));
        t.flipY = false;
      }
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      const r = this.game.renderer;
      t.anisotropy = Math.min(8, (r.materials && r.materials.maxAniso) || 4);
      if (packed && this.tier !== 'high' && t.mipmaps && t.mipmaps.length > 2 && t.mipmaps[0].width > 2048) {
        t.mipmaps.shift(); // a quarter of the memory; at arm's length still 2-4 texels a millimetre-wide crack
        t.image = { width: t.mipmaps[0].width, height: t.mipmaps[0].height };
      }
      t.needsUpdate = true;
      return t;
    };
    return Promise.all([one(SET_FILES.albedo, true), one(SET_FILES.nr, false)]);
  }

  get tier() {
    const t = this.game.renderer && this.game.renderer.qualityTier;
    return SET_TIERS[t] ? t : 'quest';
  }

  /** From parsed models and two textures (also the tests). */
  build(data, albedo, nr) {
    this.data = data;
    this.chapter = this.game.chapter === 2 ? 2 : 1;
    this.textures = [albedo, nr];
    const T = (this.T = SET_TIERS[this.tier]);
    // the pieces: their middle and how far they reach
    this.items = [];
    for (const p of this.list) {
      const k = SET_KINDS[p[0]];
      const L = data.kinds[p[0]];
      if (!k || !L) continue;
      const s = p[6] || 1;
      const q = p[4] & 3;
      const cy = k.at === 'under' ? -k.h / 2 : k.h / 2;
      const cz = k.d / 2;
      const dx = [0, 1, 0, -1][q];
      const dz = [1, 0, -1, 0][q];
      this.items.push({ p, L, s, q, x: p[1] + dx * cz * s, y: p[2] + cy * s, z: p[3] + dz * cz * s, r: 0.5 * Math.hypot(k.w, k.h, k.d) * s, slot: [-1, -1, -1], d: 0, want: -1, dye: accentOf(this.chapter, this.level.sectionIndexAt ? this.level.sectionIndexAt(p[2] - (k.at === 'face' ? k.lift : 0) - 0.5) : 0), lights: k.lights || [] });
    }
    // the pool: slots of one size per level of detail
    const cap = [0, 0, 0];
    const icap = [0, 0, 0];
    for (const name of new Set(this.items.map((i) => i.p[0]))) data.kinds[name].forEach((l, j) => ((cap[j] = Math.max(cap[j], l[1])), (icap[j] = Math.max(icap[j], l[3]))));
    this.slots = [[], [], []];
    let n = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < T.slots[j]; i++, n += cap[j]) this.slots[j].push({ base: n, item: -1 });
    const pos = (this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const nor = (this.nor = new THREE.BufferAttribute(new Int8Array(n * 4), 4, true));
    const uv = (this.uv = new THREE.BufferAttribute(new Uint16Array(n * 2), 2, true));
    const set = (this.set = new THREE.BufferAttribute(new Uint8Array(n * 4), 4, true));
    const dye = (this.dye = new THREE.BufferAttribute(new Uint8Array(n * 4), 4, true));
    const geo = new THREE.BufferGeometry();
    for (const [k, a] of [['position', pos], ['normal', nor], ['uv', uv], ['aSet', set], ['aDye', dye]]) geo.setAttribute(k, a.setUsage(THREE.DynamicDrawUsage));
    const index = (this.index = new THREE.BufferAttribute(new Uint32Array(Math.ceil(T.tris * 3 + Math.max(...icap))), 1).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(index).setDrawRange(0, 0);
    this.material = setPieceMaterial(albedo, nr, this.time);
    const ls = this.game.renderer.lanternShadow;
    if (ls && typeof ls.attach === 'function') ls.attach(this.material);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'set-pieces';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
    this.scene.add(this.mesh);
    if (T.cast && ls && typeof ls.addCaster === 'function') {
      const g2 = new THREE.BufferGeometry();
      g2.setAttribute('position', pos);
      this.indexCast = new THREE.BufferAttribute(new Uint32Array(T.cast * icap[1] + T.slots[2] * icap[2]), 1).setUsage(THREE.DynamicDrawUsage);
      g2.setIndex(this.indexCast).setDrawRange(0, 0);
      this.caster = new THREE.Mesh(g2, this.material);
      this.caster.name = 'set-pieces-shadow';
      this.caster.frustumCulled = false;
      this.caster.matrixAutoUpdate = false;
      this.caster.visible = false;
      ls.addCaster(this.caster, 'static');
      this.caster.layers.disable(0); // the eye never sees it
      this.scene.add(this.caster);
    }
    this._buildGlow(T.glow);
    this.stats.verts = n;
    this.stats.bytes = n * 28 + index.array.byteLength;
    this.ready = true;
    this._last.set(1e9, 1e9, 1e9);
  }

  _buildGlow(max) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.glowAt = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    g.setAttribute('iAt', this.glowAt);
    g.instanceCount = 0;
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog]);
    uniforms.uSetT = this.time;
    const m = new THREE.ShaderMaterial({ uniforms, vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, fog: true });
    this.glow = new THREE.Mesh(g, m);
    this.glow.name = 'set-pieces-glow';
    this.glow.frustumCulled = false;
    this.glow.matrixAutoUpdate = false;
    this.glow.renderOrder = 6;
    this.glow.visible = false;
    this.scene.add(this.glow);
  }

  /** Writes a piece into a slot, in world space. */
  _write(id, j, slot) {
    const it = this.items[id];
    const [v0, vn] = it.L[j];
    const { i16, i8, u8, u16 } = this.data;
    const P = this.pos.array;
    const N = this.nor.array;
    const U = this.uv.array;
    const S = this.set.array;
    const Y = this.dye.array;
    const dye = it.dye;
    const c = [1, 0, -1, 0][it.q];
    const s = [0, 1, 0, -1][it.q];
    const k = it.s / 4096;
    const [, px, py, pz, , seed] = it.p;
    const tone = ((Math.imul((seed | 0) + 7, 2654435761) >>> 24) & 255) | 0;
    for (let i = 0; i < vn; i++) {
      const a = (v0 + i) * 10;
      const b = a * 2;
      const o = slot.base + i;
      const x = i16[a] * k;
      const z = i16[a + 2] * k;
      P[o * 3] = px + x * c + z * s;
      P[o * 3 + 1] = py + i16[a + 1] * k;
      P[o * 3 + 2] = pz - x * s + z * c;
      const nx = i8[b + 8];
      const nz = i8[b + 10];
      N[o * 4] = nx * c + nz * s;
      N[o * 4 + 1] = i8[b + 9];
      N[o * 4 + 2] = -nx * s + nz * c;
      U[o * 2] = u16[a + 6];
      U[o * 2 + 1] = u16[a + 7];
      S[o * 4] = u8[b + 16];
      S[o * 4 + 1] = u8[b + 17];
      S[o * 4 + 2] = u8[b + 18];
      S[o * 4 + 3] = tone;
      let c0 = -1;
      if (dye) for (let q = 0; q < CLOTH.length; q++) if (u16[a + 6] > CLOTH[q][0] * 65535 && u16[a + 6] < CLOTH[q][2] * 65535 && u16[a + 7] > CLOTH[q][1] * 65535 && u16[a + 7] < CLOTH[q][3] * 65535) c0 = q;
      for (let q = 0; q < 3; q++) Y[o * 4 + q] = c0 < 0 ? 0 : dye[q];
      Y[o * 4 + 3] = c0 === 0 ? 255 : 0; // (gold thread on the banners)
    }
    for (const a of [this.pos, this.nor, this.uv, this.set, this.dye]) {
      a.addUpdateRange(slot.base * a.itemSize, vn * a.itemSize);
      a.needsUpdate = true;
    }
    if (slot.item >= 0) this.items[slot.item].slot[j] = -1;
    slot.item = id;
    it.slot[j] = this.slots[j].indexOf(slot);
    this.stats.writes++;
    return vn;
  }

  /** Which pieces are near, and which level of detail each deserves (again after a metre of travel). */
  _rank() {
    const T = this.T;
    const near = this._near;
    near.length = 0;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      it.want = it.cast = -1;
      it.d = Math.max(0, Math.hypot(it.x - this._last.x, it.y - this._last.y, it.z - this._last.z) - it.r * 0.6);
      if (it.d < T.near[2]) near.push(i);
    }
    near.sort((a, b) => this.items[a].d - this.items[b].d);
    const left = T.slots.slice();
    let cast = T.cast;
    for (const i of near) {
      const it = this.items[i];
      // near ones that throw a shadow also keep the coarser form that throws it
      if (T.cast && it.d < T.castR) {
        const c = cast > 0 && left[1] > 0 ? 1 : left[2] > 0 ? 2 : -1;
        if (c === 1) cast--;
        it.cast = c;
        if (c > 0) left[c]--;
      }
      let j = it.d < T.near[0] ? 0 : it.d < T.near[1] ? 1 : 2;
      if (j === it.cast) {
        it.want = j;
        continue;
      }
      while (j < 3 && left[j] <= 0) j++;
      if (j > 2) j = it.cast; // all taken: its shadow form will do
      else left[j]--;
      it.want = j;
    }
  }

  /** A slot of level j for a newcomer: a free one, or the one whose piece is least needed. */
  _slot(j) {
    let best = null;
    let worst = -1;
    for (const s of this.slots[j]) {
      if (s.item < 0) return s;
      const it = this.items[s.item];
      if (it.want === j || it.cast === j) continue;
      if (it.d > worst) {
        worst = it.d;
        best = s;
      }
    }
    return best;
  }

  update(dt, game) {
    this.time.value = (this.time.value + (dt || 0)) % 1000;
    if (!this.ready) return;
    const r = game.renderer;
    const cam = r && r.camera;
    if (!cam) return;
    cam.getWorldPosition(_cam);
    cam.getWorldDirection(_fwd);
    const T = this.T;
    if (_cam.distanceToSquared(this._last) > 0.8) {
      this._last.copy(_cam);
      this._rank();
    }
    // write what is wanted and not there yet: the nearest first, a few thousand vertices a frame
    let room = T.write;
    for (const a of [this.pos, this.nor, this.uv, this.set, this.dye]) a.clearUpdateRanges();
    for (const i of this._near) {
      if (room <= 0) break;
      const it = this.items[i];
      for (const j of [it.want, it.cast]) {
        if (j < 0 || it.slot[j] >= 0 || room <= 0) continue;
        const s = this._slot(j);
        if (s) room -= this._write(i, j, s);
      }
    }
    this._draw(cam, r);
  }

  _draw(cam, r) {
    const T = this.T;
    const xr = !!(r.renderer && r.renderer.xr && r.renderer.xr.isPresenting);
    // half the widest angle of the view and a little more: turning the head never shows a hole
    const half = xr ? 1.25 : Math.atan(Math.tan(((cam.fov || 70) * Math.PI) / 360) * Math.hypot(1, cam.aspect || 1.7)) + 0.12;
    let sig = '';
    let tris = 0;
    let drawn = 0;
    const out = this.index.array;
    const pick = (this._pick = this._pick || []);
    pick.length = 0;
    for (const i of this._near) {
      const it = this.items[i];
      let j = it.want;
      if (j < 0 || it.slot[j] < 0) j = it.slot[1] >= 0 ? 1 : it.slot[0] >= 0 ? 0 : it.slot[2] >= 0 ? 2 : -1;
      if (j < 0) continue;
      const dx = it.x - _cam.x;
      const dy = it.y - _cam.y;
      const dz = it.z - _cam.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > it.r + 0.6) {
        const a = Math.acos(Math.min(1, Math.max(-1, (dx * _fwd.x + dy * _fwd.y + dz * _fwd.z) / d)));
        if (a > half + Math.asin(Math.min(1, it.r / d))) continue;
      }
      let t = it.L[j][3] / 3;
      if (tris + t > T.tris) {
        while (j < 2 && (tris + t > T.tris || it.slot[j] < 0)) {
          j++;
          t = it.L[j][3] / 3;
        }
        if (tris + t > T.tris || it.slot[j] < 0) continue;
      }
      tris += t;
      drawn++;
      pick.push(i * 4 + j);
      sig += i * 4 + j + ',' + it.slot[j] + ';';
    }
    if (sig !== this._sig) {
      this._sig = sig;
      let n = 0;
      for (const q of pick) {
        const it = this.items[q >> 2];
        n = this._copy(it.L[q & 3], this.slots[q & 3][it.slot[q & 3]].base, out, n);
      }
      this._upload(this.mesh, this.index, n);
      this.stats.drawn = drawn;
      this.stats.tris = tris;
    }
    this._drawShadow(r);
    this._drawGlow();
  }

  _copy(L, base, out, n) {
    const ix = this.data.index;
    for (let i = L[2], e = L[2] + L[3]; i < e; i++) out[n++] = ix[i] + base;
    return n;
  }

  _upload(mesh, attr, n) {
    mesh.visible = n > 0;
    mesh.geometry.setDrawRange(0, n);
    if (!n) return;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, n);
    attr.needsUpdate = true;
  }

  _drawShadow(r) {
    if (!this.caster) return;
    let sig = '';
    for (const i of this._near) {
      const it = this.items[i];
      if (it.cast > 0 && it.slot[it.cast] >= 0) sig += i + ':' + it.cast + ',' + it.slot[it.cast] + ';';
    }
    if (sig === this._sigCast) return;
    this._sigCast = sig;
    let n = 0;
    let c = 0;
    for (const i of this._near) {
      const it = this.items[i];
      if (!(it.cast > 0 && it.slot[it.cast] >= 0) || n + it.L[it.cast][3] > this.indexCast.array.length) continue;
      n = this._copy(it.L[it.cast], this.slots[it.cast][it.slot[it.cast]].base, this.indexCast.array, n);
      c++;
    }
    this._upload(this.caster, this.indexCast, n);
    this.stats.casters = c;
    this.stats.castTris = n / 3;
    if (r.lanternShadow && typeof r.lanternShadow.touchStatic === 'function') r.lanternShadow.touchStatic();
  }

  _drawGlow() {
    if (this._glowAt === this._last.x + this._last.y * 7 + this._last.z * 13) return;
    this._glowAt = this._last.x + this._last.y * 7 + this._last.z * 13;
    const A = this.glowAt.array;
    const max = A.length / 4;
    let n = 0;
    for (const i of this._near) {
      const it = this.items[i];
      const c = [1, 0, -1, 0][it.q];
      const s = [0, 1, 0, -1][it.q];
      for (const l of it.lights) {
        if (n >= max) break;
        const x = l[0] * it.s;
        const z = l[2] * it.s;
        A[n * 4] = it.p[1] + x * c + z * s;
        A[n * 4 + 1] = it.p[2] + l[1] * it.s;
        A[n * 4 + 2] = it.p[3] - x * s + z * c;
        A[n * 4 + 3] = l[3];
        n++;
      }
    }
    this.glow.geometry.instanceCount = n;
    this.glow.visible = n > 0;
    this.glowAt.needsUpdate = true;
    this.stats.glows = n;
  }

  dispose() {
    this._dead = true;
    for (const m of [this.mesh, this.caster, this.glow]) {
      if (!m) continue;
      if (m.parent) m.parent.remove(m);
      m.geometry.dispose();
    }
    if (this.material) this.material.dispose();
    if (this.glow) this.glow.material.dispose();
    for (const t of this.textures || []) if (t && t.dispose) t.dispose();
    this.ready = false;
  }
}
