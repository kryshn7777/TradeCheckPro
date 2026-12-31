/* THE LANTERN — render/bloodPoolView.js
 * MASON_BLOOD.md: draws the blood on the floor (sim/bloodPool.js): one draw call for all pools, two triangles per wet cell.
 *
 * The depth of every cell goes to a small texture (44 x 44 per patch) that is read smoothly, so the coarse grid shows as round, running edges:
 *   realistic look   dark, thick, a mirror of the light beside your eye; thin at the rim, a dull brown mark where it has dried
 *   stylized look    pure red, a black line round it, white glints (written like the Mason itself: the page prints nothing over it, inkShade.js)
 *
 *   new BloodPoolView(scene, pool)   .update()   .dispose()
 */
import * as THREE from 'three';
import { POOL } from '../sim/bloodPool.js';
import { INK_VR } from './inkShade.js';

const N = POOL.n;
const W = N * POOL.patches;
const MAX = 5200; // cells drawn

/** Transparent, and what it covers counts as "drawn already" for the page of the stylized look (inkStyle.js reads the picture's alpha). */
export const bloodBlend = () => ({
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
});

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aCell; // the corner of the cell, its place in the texture (cell number, whole)
varying vec2 vC;
varying vec3 vW;
void main() {
  vec2 c = vec2( mod( aCell.w, ${W.toFixed(1)} ), floor( aCell.w / ${W.toFixed(1)} ) );
  vC = c + position.xz;
  vW = vec3( aCell.x + position.x * ${POOL.cell.toFixed(4)}, aCell.y, aCell.z + position.z * ${POOL.cell.toFixed(4)} );
  vec4 mvPosition = viewMatrix * vec4( vW, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;
const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uPool; // r: the root of the depth, g: the mark on the stone
uniform vec4 uInkVR[ 6 ];
uniform float uT;
varying vec2 vC;
varying vec3 vW;
const vec2 SZ = vec2( ${W.toFixed(1)}, ${N.toFixed(1)} );
float h2( vec2 p ) { return fract( sin( dot( p, vec2( 41.3, 289.1 ) ) ) * 45758.5 ); }
float n2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f *= f * ( 3.0 - 2.0 * f );
  return mix( mix( h2( i ), h2( i + vec2( 1.0, 0.0 ) ), f.x ), mix( h2( i + vec2( 0.0, 1.0 ) ), h2( i + 1.0 ), f.x ), f.y );
}
void main() {
  vec2 uv = vC / SZ;
  vec2 t = texture2D( uPool, uv ).rg;
  float grain = n2( vW.xz * 9.0 ) * 0.62 + n2( vW.xz * 27.0 ) * 0.38 - 0.5;
  float e = t.r + grain * 0.13;
  float px = max( fwidth( e ), 1e-3 );
  float wet = smoothstep( 0.14 - px, 0.14 + px, e );
  float mark = smoothstep( 0.3, 0.75, t.g + grain * 0.7 ) * 0.8;
  float a = max( wet, mark );
  if ( a < 0.02 ) discard;
  vec3 V = cameraPosition - vW;
  float d = length( V );
  V /= d;
  // it bulges at its rim and lies flat inside, with a slow shiver
  vec2 g = vec2( texture2D( uPool, uv + vec2( 0.7, 0.0 ) / SZ ).r - texture2D( uPool, uv - vec2( 0.7, 0.0 ) / SZ ).r, texture2D( uPool, uv + vec2( 0.0, 0.7 ) / SZ ).r - texture2D( uPool, uv - vec2( 0.0, 0.7 ) / SZ ).r );
  vec2 q = vW.xz * 4.0 + 0.35 * sin( uT * 0.7 + vW.zx * 3.0 );
  vec3 n = normalize( vec3( - g.x * 1.5 + ( n2( q ) - 0.5 ) * 0.2, 1.0, - g.y * 1.5 + ( n2( q + 7.0 ) - 0.5 ) * 0.2 ) );
  // what it mirrors: no place in particular, light and dark over you that slides as you move
  vec3 r = reflect( - V, n );
  vec2 k = r.xz / ( abs( r.y ) + 0.22 );
  float sky = n2( k * 2.1 + 3.0 ) * 0.7 + n2( k * 5.3 ) * 0.3;
  float s = max( dot( n, normalize( normalize( V + vec3( 0.25, 0.3, 0.1 ) ) + V ) ), 0.0 );
  float deep = smoothstep( 0.2, 0.75, t.r );
  if ( uInkVR[ 0 ].x + uInkVR[ 0 ].w > 0.0 ) {
    float ps = fwidth( sky ) + 0.004;
    vec3 c = mix( vec3( 0.74, 0.025, 0.025 ), vec3( 0.42, 0.0, 0.015 ), smoothstep( 0.44 + ps, 0.44 - ps, sky ) );
    c = mix( c, vec3( 0.98, 0.84, 0.78 ), smoothstep( 0.73 - ps, 0.73 + ps, sky ) * wet );
    float rim = smoothstep( 0.012, 0.012 + px, abs( e - 0.17 ) - 0.02 - px * 0.8 );
    c = mix( vec3( 0.02, 0.0, 0.012 ), c, mix( 1.0, rim, wet ) );
    c = mix( vec3( 0.3, 0.02, 0.03 ), c, wet );
    c = mix( c, uInkVR[ 3 ].rgb * 0.5, ( 1.0 - exp( - max( d - 14.0, 0.0 ) / 60.0 ) ) * uInkVR[ 3 ].a );
    gl_FragColor = vec4( c, max( wet, mark * 0.85 ) );
    return;
  }
  float lit = 0.1 + 1.0 * exp( - d / 11.0 );
  vec3 c = mix( vec3( 0.24, 0.011, 0.009 ), vec3( 0.085, 0.002, 0.003 ), deep ) * lit;
  float fres = pow( 1.0 - max( dot( n, V ), 0.0 ), 5.0 );
  c += ( vec3( 0.95, 0.68, 0.56 ) * pow( s, 420.0 ) + vec3( 0.6, 0.34, 0.27 ) * smoothstep( 0.45, 0.85, sky ) * ( 0.2 + 0.8 * fres ) + vec3( 0.12, 0.09, 0.09 ) * fres ) * exp( - d / 10.0 );
  c = mix( vec3( 0.13, 0.03, 0.02 ) * lit, c, wet );
  gl_FragColor = vec4( c, max( wet * 0.97, mark * 0.8 ) );
  #include <fog_fragment>
}
`;

export class BloodPoolView {
  constructor(scene, pool) {
    this.scene = scene;
    this.pool = pool;
    this.stats = { cells: 0, tris: 0 };
    this.data = new Uint8Array(W * N * 2);
    this.tex = new THREE.DataTexture(this.data, W, N, THREE.RGFormat, THREE.UnsignedByteType);
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.unpackAlignment = 1;
    this.tex.name = 'blood-pools';
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.cells = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aCell', this.cells);
    g.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      name: 'blood-pool',
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPool: { value: null }, uT: { value: 0 } }]),
      vertexShader: VERT,
      fragmentShader: FRAG,
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
      ...bloodBlend(),
    });
    this.material.uniforms.uPool.value = this.tex;
    this.material.uniforms.uInkVR = { value: INK_VR };
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.name = 'mason-pools';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 6; // over the stains
    this.mesh.visible = false;
    scene.add(this.mesh);
    this._sig = -1;
  }

  update() {
    const P = this.pool.patches;
    const D = this.data;
    let sig = this.pool.changed * 7919;
    let any = false;
    for (const p of P) {
      sig = (sig * 31 + p.version) | 0;
      if (!p.on) continue;
      any = true;
      for (let j = 0; j < N; j++) {
        let o = j * N;
        let t = (j * W + p.k * N) * 2;
        for (let i = 0; i < N; i++, o++, t += 2) {
          const d = p.D[o];
          D[t] = d > 0 ? Math.min(255, Math.sqrt(d * 28) * 255) : 0; // (36 mm = full)
          D[t + 1] = p.S[o] * 255;
        }
      }
    }
    this.mesh.visible = any && this.stats.cells > 0;
    if (!any) {
      this._sig = -1;
      this.stats.cells = 0;
      return;
    }
    this.tex.needsUpdate = true;
    this.material.uniforms.uT.value = this.t || 0;
    if (sig !== this._sig) {
      this._sig = sig;
      this._lay(P);
    }
  }

  /** The cells to draw: wet ones and all round them (the edge of the blood runs between two cells), each at the height of its stone. */
  _lay(P) {
    const A = this.cells.array;
    let n = 0;
    for (const p of P) {
      if (!p.on) continue;
      const { G, S } = p;
      for (let j = Math.max(1, p.lo[1] - 1); j <= Math.min(N - 2, p.hi[1] + 1); j++) {
        for (let i = Math.max(1, p.lo[0] - 1); i <= Math.min(N - 2, p.hi[0] + 1); i++) {
          const o = j * N + i;
          const g = G[o];
          if (g !== g || g > 900 || g < -900 || n >= MAX) continue;
          if (!(S[o] > 0)) {
            let near = false;
            for (let b = -N; b <= N && !near; b += N) for (let a = -1; a <= 1; a++) if (S[o + a + b] > 0 && Math.abs(G[o + a + b] - g) < 0.06) near = true;
            if (!near) continue;
          }
          const q = n * 4;
          A[q] = p.ox + i * POOL.cell;
          A[q + 1] = g + 0.007;
          A[q + 2] = p.oz + j * POOL.cell;
          A[q + 3] = j * W + p.k * N + i;
          n++;
        }
      }
    }
    this.mesh.geometry.instanceCount = n;
    this.cells.clearUpdateRanges();
    this.cells.addUpdateRange(0, n * 4);
    this.cells.needsUpdate = true;
    this.stats.cells = n;
    this.stats.tris = n * 2;
    this.mesh.visible = n > 0;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.tex.dispose();
  }
}
