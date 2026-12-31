/* THE LANTERN (ABYSSAL TETHER 3D) — render/heroView.js
 * The carvings that carry a wall: the niche saints, the atlas figures under the ledges and the gothic windows of Chapter I.
 *
 * They are sculpted as volumes (tools/abyssal-tether-3d/statue_sculpt.py: 0.8-1.7 million triangles each) and baked by build_heroes.py to
 *   heroes.glb          each model at three levels of detail (saint 9.0 / 2.6 / 0.7 k triangles, atlas 7 / 2 / 0.6, window 7.6 / 2.2 / 0.5)
 *   heroes_normal.webp  object-space normals of the sculpt (folds, faces, chisel strokes, cracks, every crooked quarry of the glass)
 *   heroes_mask.webp    R occlusion, G what it is made of (stone / iron and lead / glass), B wear (worn edges up, hollows down)
 *
 *   - ONE draw call per eye for all of them: GPU instancing over several models (THREE.BatchedMesh, WEBGL_multi_draw). Every model is on
 *     the GPU once; an instance is a matrix, a tint and one packed number (how far a window's jambs are stretched, how it is lit from behind).
 *   - which instances are drawn, and at which level, is chosen here from the distance in the piece's own heights, under a triangle budget
 *     per tier; nothing is uploaded while the choice stays the same.
 *   - full PBR: the baked normal + occlusion, stone with the shared relief (reliefMaps.js) and stains, leaded glass that mirrors the lantern,
 *     iron bars; the level's own lighting, wetness, haze and grade (patchMaterial).
 * The placements come from the level's dressing plan (levelView.heroList, also restored from the level cache), so they stand where the old
 * kit saints and box lancets stood, with the same colliders. Chapter II keeps its own dressing. `?heroes=0` brings the old pieces back.
 */
import * as THREE from 'three';
import { patchMaterial } from './materials.js';
import { REL, attachRelief } from './reliefMaps.js';
import { noisePackTexture } from './surfaceNoise.js';
import { HERO_KINDS, HERO_STRETCH, HERO_WINDOW, heroGlow } from './heroPlan.js';

export const HEROES_URL = new URL('../../assets/models/heroes.glb', import.meta.url).href;
export const HEROES_NORMAL_URL = new URL('../../assets/textures/heroes_normal.webp', import.meta.url).href;
export const HEROES_MASK_URL = new URL('../../assets/textures/heroes_mask.webp', import.meta.url).href;

/** Per tier: distance (in the piece's own heights) up to which level 0 / level 1 is drawn, the triangle budget, the range (m), the smallest level. */
export const HERO_TIERS = {
  low: { near: 0, mid: 1.4, tris: 7000, range: 70, best: 1 },
  quest: { near: 1.0, mid: 2.6, tris: 22000, range: 110, best: 0 },
  high: { near: 2.4, mid: 6.5, tris: 90000, range: 170, best: 0 },
};
const HYST = 1.12; // a level is kept until its distance is 12 % past the switch
const BEHIND = Math.cos((100 * Math.PI) / 180); // cut only what is well behind the head (no pop at the edge of a quick turn)

/**
 * The level of detail (0..2, or -1 for not drawn) of every item; pure. items: [{ x, y, z, r, h, lod }] (centre, bounding radius, height, the
 * level it has now), tris(item, lod) -> triangles. Writes item.next and returns the triangles chosen. fx, fz: the head's horizontal heading
 * (0, 0: no culling behind). `order` is a scratch array.
 */
export function chooseLods(items, eye, fx, fz, T, tris, order) {
  order.length = 0;
  for (const it of items) {
    it.next = -1;
    const dx = it.x - eye.x;
    const dy = it.y - eye.y;
    const dz = it.z - eye.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const out = Math.max(0, d - it.r * 0.6);
    if (out > T.range) continue;
    if ((fx !== 0 || fz !== 0) && d > it.r + 3) {
      const h = Math.sqrt(dx * dx + dz * dz);
      if (h > it.r + 1 && (dx * fx + dz * fz) / h < BEHIND) continue;
    }
    it.k = out / it.h;
    order.push(it);
  }
  order.sort((a, b) => a.k - b.k);
  let sum = 0;
  let left = order.length;
  for (const it of order) {
    left--;
    let l = it.k < T.near * (it.lod === 0 ? HYST : 1) ? 0 : it.k < T.mid * (it.lod >= 0 && it.lod <= 1 ? HYST : 1) ? 1 : 2;
    if (l < T.best) l = T.best;
    // the budget: what is left must still draw everything behind this one at the far level
    while (l < 2 && sum + tris(it, l) + left * 700 > T.tris) l++;
    it.next = l;
    sum += tris(it, l);
  }
  return sum;
}

const VERT_DECL = /* glsl */ `
flat varying vec3 vHeroX;
flat varying vec3 vHeroY;
flat varying vec3 vHeroZ;
flat varying vec2 vHeroG;
varying vec2 vHeroP;
`;
const VERT_BODY = /* glsl */ `
${HERO_STRETCH}
  {
    mat3 heroM = mat3( modelViewMatrix );
    #ifdef USE_BATCHING
      heroM = heroM * mat3( batchingMatrix );
    #endif
    vHeroX = heroM[ 0 ] / dot( heroM[ 0 ], heroM[ 0 ] );
    vHeroY = heroM[ 1 ] / dot( heroM[ 1 ], heroM[ 1 ] );
    vHeroZ = heroM[ 2 ] / dot( heroM[ 2 ], heroM[ 2 ] );
    vHeroP = position.xy;
    float heroW = step( 31.5, heroG );
    vHeroG = vec2( ( heroG - 32.0 * heroW ) / 31.0, heroW );
  }
`;
const FRAG_DECL = /* glsl */ `
flat varying vec3 vHeroX;
flat varying vec3 vHeroY;
flat varying vec3 vHeroZ;
flat varying vec2 vHeroG;
varying vec2 vHeroP;
uniform sampler2D uHeroNz;
uniform vec3 uHeroStone;
uniform vec3 uHeroDirt;
uniform vec3 uHeroGlowC;
uniform vec3 uHeroGlowW;
float heroGlass = 0.0;
float heroIron = 0.0;
float heroAo = 1.0;
float heroWear = 0.0;
float heroGrime = 0.0;
float heroQ = 0.0;
`;
const FRAG_ALBEDO = /* glsl */ `
  {
    vec3 heroT = texture2D( aoMap, vAoMapUv ).rgb;
    heroAo = heroT.r;
    heroGlass = smoothstep( 0.7, 0.88, heroT.g );
    heroIron = smoothstep( 0.18, 0.36, heroT.g ) * ( 1.0 - heroGlass );
    heroWear = heroT.b * 2.0 - 1.0;
    // where the rain ran and where the soot stayed: long runs down the stone, broad stains across it
    float heroH = vAtW.x + vAtW.z * 0.83;
    float heroRun = texture2D( uHeroNz, vec2( heroH * 0.42, vAtW.y * 0.045 ) ).r;
    float heroBig = texture2D( uHeroNz, vec2( heroH, vAtW.y ) * 0.09 + 0.31 ).g;
    heroGrime = clamp( smoothstep( 0.4, 0.72, heroRun ) * 0.6 + smoothstep( 0.35, 0.75, heroBig ) * 0.55, 0.0, 1.0 );
    vec3 heroC = uHeroStone * ( 0.82 + 0.36 * heroBig );
    heroC *= 1.0 + 0.55 * max( heroWear, 0.0 ) * ( 1.0 - 0.5 * heroGrime ); // edges worn pale
    heroC = mix( heroC, uHeroDirt, clamp( ( 1.0 - heroAo ) * 0.62 + max( - heroWear, 0.0 ) * 0.35, 0.0, 0.8 ) ); // hollows keep their dirt
    heroC *= mix( 1.0, 0.6, heroGrime );
    // the quarries: each its own pour of glass
    vec2 heroUv = vec2( vHeroP.x / ${HERO_WINDOW.quarry[0].toFixed(2)} + vHeroP.y / ${HERO_WINDOW.quarry[1].toFixed(2)}, vHeroP.x / ${HERO_WINDOW.quarry[0].toFixed(2)} - vHeroP.y / ${HERO_WINDOW.quarry[1].toFixed(2)} );
    vec2 heroId = floor( heroUv );
    heroQ = fract( sin( dot( heroId, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    vec3 heroGl = mix( vec3( 0.018, 0.026, 0.024 ), vec3( 0.03, 0.022, 0.012 ), step( 0.8, heroQ ) );
    heroGl = mix( heroGl, vec3( 0.085, 0.078, 0.066 ), clamp( heroGrime * 0.55 + ( 1.0 - heroAo ) * 0.3, 0.0, 0.8 ) );
    diffuseColor.rgb = mix( mix( heroC, vec3( 0.085, 0.07, 0.058 ) * ( 0.7 + 0.6 * heroBig ), heroIron ), heroGl, heroGlass );
    diffuseColor.rgb *= mix( 1.0, heroAo, 0.45 );
  }
`;
const FRAG_ROUGH = /* glsl */ `
  roughnessFactor = mix( mix( 0.93 - 0.14 * max( heroWear, 0.0 ), 0.58 + 0.25 * heroGrime, heroIron ), 0.1 + 0.42 * heroGrime + 0.08 * heroQ, heroGlass );
`;
const FRAG_METAL = /* glsl */ `
  metalnessFactor = 0.6 * heroIron * ( 1.0 - 0.6 * heroGrime );
`;
const FRAG_NORMAL = /* glsl */ `
  {
    vec3 heroN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
    normal = normalize( vHeroX * heroN.x + vHeroY * heroN.y + vHeroZ * heroN.z ) * faceDirection;
  }
  vec3 heroNs = normal;
  float heroRs = roughnessFactor;
`;
/** After the shared relief: glass has no grain of its own. */
const FRAG_AFTER = /* glsl */ `
  normal = normalize( mix( normal, heroNs, max( heroGlass, 0.6 * heroIron ) ) );
  roughnessFactor = mix( roughnessFactor, heroRs, heroGlass );
`;
const FRAG_EMIT = /* glsl */ `
  vec3 heroLight = vec3( 0.0 );
  if ( vHeroG.x > 0.0 ) {
    // light behind old glass: strongest low in the middle, every quarry its own tone, grime and lead against it
    float heroY = clamp( vHeroP.y / ${(HERO_WINDOW.spring + HERO_WINDOW.rise).toFixed(2)}, 0.0, 1.0 );
    float heroF = ( 1.15 - 0.75 * heroY ) * ( 1.0 - 0.28 * abs( vHeroP.x ) );
    vec3 heroCol = mix( mix( uHeroGlowC, uHeroGlowW, vHeroG.y ), uHeroGlowW, step( 0.86, heroQ ) * 0.7 );
    heroLight = heroCol * ( vHeroG.x * heroGlass * heroF * ( 0.35 + 0.95 * heroQ ) * ( 1.0 - 0.6 * heroGrime ) * smoothstep( 0.15, 0.6, heroAo ) );
    totalEmissiveRadiance += heroLight;
  }
`;

function heroMaterial(normal, mask) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0,
    normalMap: normal,
    normalMapType: THREE.ObjectSpaceNormalMap,
    aoMap: mask,
    aoMapIntensity: 1,
    envMapIntensity: 0.7,
  });
  mat.name = 'at3dHeroes';
  patchMaterial(mat, { lit: true, grade: true, wetK: 0.9 });
  attachRelief(mat, { layer: REL.STONE, slope: 0.8, cav: 0.8, wear: 0.6, rm: 0.35 });
  const U = {
    uHeroNz: { value: noisePackTexture() },
    uHeroStone: { value: new THREE.Color(0.62, 0.6, 0.555) },
    uHeroDirt: { value: new THREE.Color(0.075, 0.066, 0.055) },
    uHeroGlowC: { value: new THREE.Color(0.55, 1.0, 0.95) },
    uHeroGlowW: { value: new THREE.Color(1.15, 0.78, 0.36) },
  };
  mat.userData.hero = U;
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    Object.assign(shader.uniforms, U);
    const put = (src, at, code) => {
      if (!src.includes(at)) throw new Error('heroes: shader anchor missing: ' + at);
      return src.replace(at, code);
    };
    let vs = put(shader.vertexShader, '#include <common>', '#include <common>\n' + VERT_DECL);
    vs = put(vs, '#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);
    let fs = put(shader.fragmentShader, '#include <common>', '#include <common>\n' + FRAG_DECL);
    fs = put(fs, '#include <map_fragment>', FRAG_ALBEDO);
    fs = put(fs, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_ROUGH);
    fs = put(fs, '#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + FRAG_METAL);
    fs = put(fs, '#include <normal_fragment_maps>', FRAG_NORMAL);
    fs = put(fs, '#include <clearcoat_normal_fragment_begin>', FRAG_AFTER + '#include <clearcoat_normal_fragment_begin>');
    fs = put(fs, '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FRAG_EMIT);
    shader.vertexShader = vs;
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => prevKey.call(mat) + '|heroes1';
  return mat;
}

/** The node transform applied to the quantised vertices (they are few): metres in the model's own frame. */
function plainGeometry(mesh) {
  mesh.updateWorldMatrix(true, false);
  const src = mesh.geometry;
  const P = src.attributes.position;
  const N = src.attributes.normal;
  const T = src.attributes.uv;
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(P.count * 3);
  const n = new Float32Array(P.count * 3);
  const t = new Float32Array(P.count * 2);
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld).toArray(p, i * 3);
    v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(n, i * 3);
    t[i * 2] = T.getX(i);
    t[i * 2 + 1] = T.getY(i);
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(t, 2));
  g.setIndex(src.index.clone());
  g.computeBoundingBox();
  return g;
}

export class HeroView {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.scene = scene;
    this.ready = false;
    this.mesh = null;
    this.items = [];
    this.lods = {}; // kind -> [{ id, tris }]
    this.stats = { items: 0, shown: 0, tris: 0, lod: [0, 0, 0] };
    this._order = [];
    this._list = null;
    this._n = 0;
    this._eye = new THREE.Vector3(1e9, 0, 0);
    this._dir = new THREE.Vector3();
    this._h = new THREE.Vector2(9, 9);
    this._tier = '';
    this._m = new THREE.Matrix4();
    this._c = new THREE.Vector4();
    this._tris = (it, l) => this.lods[it.kind][l].tris;
  }

  /** Loads the GLB and the two maps; resolves to true when the pieces can be drawn. createLoader: () -> Promise<GLTFLoader>. */
  load(createLoader, aniso = 4) {
    const tl = new THREE.TextureLoader();
    const tex = (url) =>
      new Promise((res, rej) => tl.load(url, res, undefined, () => rej(new Error('heroes: ' + url)))).then((t) => {
        t.flipY = false; // the atlas and the UVs both count from the top, like a glTF texture
        t.colorSpace = THREE.NoColorSpace;
        t.anisotropy = aniso;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.needsUpdate = true;
        return t;
      });
    const glb = createLoader().then((loader) => new Promise((res, rej) => loader.load(HEROES_URL, res, undefined, rej)));
    return Promise.all([glb, tex(HEROES_NORMAL_URL), tex(HEROES_MASK_URL)]).then(([gltf, normal, mask]) => {
      this.setModels(gltf.scene, normal, mask);
      return true;
    });
  }

  /** Builds the batch from the parsed models (also the tests). */
  setModels(root, normal, mask) {
    const found = new Map();
    root.traverse((o) => {
      if (o.isMesh) found.set(o.name, o);
    });
    const geos = [];
    let nv = 0;
    let ni = 0;
    for (const kind of HERO_KINDS) {
      for (let l = 0; l < 3; l++) {
        const mesh = found.get(`hero_${kind}_lod${l}`);
        if (!mesh) throw new Error(`heroes.glb: no hero_${kind}_lod${l}`);
        const g = plainGeometry(mesh);
        geos.push([kind, l, g]);
        nv += g.attributes.position.count;
        ni += g.index.count;
      }
    }
    this.material = heroMaterial(normal, mask);
    this.maps = [normal, mask];
    const mesh = new THREE.BatchedMesh(256, nv, ni, this.material);
    mesh.name = 'heroes';
    mesh.frustumCulled = false;
    mesh.perObjectFrustumCulled = false; // chosen once per frame here, for both eyes and the mirror
    mesh.sortObjects = false;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    for (const [kind, l, g] of geos) {
      const id = mesh.addGeometry(g);
      const row = this.lods[kind] || (this.lods[kind] = []);
      row[l] = { id, tris: g.index.count / 3, box: g.boundingBox };
      g.dispose();
    }
    this.mesh = mesh;
    this.scene.add(mesh);
    this.ready = true;
    this._list = null;
  }

  /** Takes over the level's list of placements (it grows while the level is being dressed; a new level brings a new array). */
  _sync(list) {
    if (list === this._list && list.length === this._n) return false;
    if (list !== this._list) {
      for (let i = 0; i < this.items.length; i++) this.mesh.setVisibleAt(i, false);
      this._used = 0;
      this.items.length = 0;
      this._list = list;
      this._n = 0;
    }
    const mesh = this.mesh;
    if (list.length > mesh.maxInstanceCount) mesh.setInstanceCount(Math.max(list.length, mesh.maxInstanceCount * 2));
    for (let i = this._n; i < list.length; i++) {
      const P = list[i];
      const row = this.lods[P.kind];
      this._m.fromArray(P.m);
      const id = i < mesh.instanceCount ? i : mesh.addInstance(row[2].id);
      mesh.setGeometryIdAt(id, row[2].id);
      mesh.setMatrixAt(id, this._m);
      const k = P.k != null ? P.k : 1;
      mesh.setColorAt(id, this._c.set(P.tint[0], P.tint[1], P.tint[2], k + 8 * heroGlow(P.glow)));
      mesh.setVisibleAt(id, false);
      const e = P.m;
      const b = row[0].box;
      const sy = Math.hypot(e[4], e[5], e[6]);
      const sx = Math.hypot(e[0], e[1], e[2]);
      const top = P.kind === 'window' ? b.max.y + HERO_WINDOW.spring * (k - 1) : b.max.y;
      const cy = (b.min.y + top) / 2;
      const cz = (b.min.z + b.max.z) / 2;
      this.items.push({
        kind: P.kind,
        x: e[12] + e[4] * cy + e[8] * cz,
        y: e[13] + e[5] * cy + e[9] * cz,
        z: e[14] + e[6] * cy + e[10] * cz,
        h: (top - b.min.y) * sy,
        r: 0.5 * Math.hypot((top - b.min.y) * sy, (b.max.x - b.min.x) * sx),
        lod: -1,
        next: -1,
        k: 0,
      });
    }
    this._n = list.length;
    this.stats.items = list.length;
    return true;
  }

  /**
   * Once per frame. list: levelView.heroList; tier: the quality tier's name; far: the haze's end (m).
   */
  update(list, camera, tier, far) {
    if (!this.ready || !camera) return;
    if (!list || !list.length) {
      this.mesh.visible = false;
      return;
    }
    const fresh = this._sync(list);
    const T = HERO_TIERS[tier] || HERO_TIERS.quest;
    camera.getWorldPosition(this._dir);
    const ex = this._dir.x;
    const ey = this._dir.y;
    const ez = this._dir.z;
    camera.getWorldDirection(this._dir);
    const flat = Math.hypot(this._dir.x, this._dir.z);
    const steep = flat < 0.75; // looking well up or down: "behind" means nothing
    const fx = steep ? 0 : this._dir.x / flat;
    const fz = steep ? 0 : this._dir.z / flat;
    const E = this._eye;
    const moved = (ex - E.x) ** 2 + (ey - E.y) ** 2 + (ez - E.z) ** 2 > 0.16;
    const turned = Math.abs(fx - this._h.x) + Math.abs(fz - this._h.y) > 0.06;
    if (!fresh && !moved && !turned && tier === this._tier) return;
    E.set(ex, ey, ez);
    this._h.set(fx, fz);
    this._tier = tier;
    const range = far > 0 ? Math.min(T.range, far + 12) : T.range;
    this._T = this._T || {};
    Object.assign(this._T, T, { range });
    const tris = chooseLods(this.items, E, fx, fz, this._T, this._tris, this._order);
    const S = this.stats;
    S.lod[0] = S.lod[1] = S.lod[2] = 0;
    let shown = 0;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.next !== it.lod) {
        if (it.next >= 0) {
          this.mesh.setGeometryIdAt(i, this.lods[it.kind][it.next].id);
          if (it.lod >= 0) this.mesh.setVisibleAt(i, false); // flags the draw list as changed (a geometry change alone does not)
        }
        this.mesh.setVisibleAt(i, it.next >= 0);
        it.lod = it.next;
      }
      if (it.lod >= 0) {
        S.lod[it.lod]++;
        shown++;
      }
    }
    S.shown = shown;
    S.tris = tris;
    this.mesh.visible = shown > 0;
  }

  /** The floor's mirror (planarReflection.js): on a `lite` tier everything in it is the far model. on = before its pass, off = after. */
  mirrorLod(on, lite) {
    if (!this.mesh || !lite) return;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.lod < 0 || it.lod === 2) continue;
      this.mesh.setGeometryIdAt(i, this.lods[it.kind][on ? 2 : it.lod].id);
      this.mesh.setVisibleAt(i, false); // off and on: flags the draw list as changed
      this.mesh.setVisibleAt(i, true);
    }
  }

  dispose() {
    if (!this.mesh) return;
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
    for (const t of this.maps) t.dispose();
    this.mesh = null;
    this.ready = false;
  }
}
