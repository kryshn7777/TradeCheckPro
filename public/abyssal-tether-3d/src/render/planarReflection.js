/* THE LANTERN (ABYSSAL TETHER 3D) — render/planarReflection.js
 * A true mirror for the flat wet things: the pools and puddles, and the wet film on the floor you are standing over
 * (docs/abyssal-tether-3d/plans/SURFACE_NOISE_AND_RELIEF.md, "Planar reflections").
 *
 * The shared reflection probe (envProbe.js) is one blurred picture of a notional shaft: a puddle under a lamp showed a glow somewhere, never
 * THAT lamp, that chain, that arch upside down. Here the scene is rendered once more from the eye mirrored in the floor, and every lit
 * surface that lies in that plane and is smooth enough reads it instead of the probe (materials.js LIGHTS_MAPS_LIT, AT_PLANAR).
 *
 *   ONE plane    the floor under the head (a ray straight down, up to REACH m): the ledge you stand on, or the one you are about to land on.
 *                Surfaces at other heights keep the probe. A change of floor fades out, moves, fades in.
 *   ONE picture  rendered from the centre eye, also in VR. A surface looks its reflection up by the reflected RAY's hit point (the shaft box
 *                the probe already uses), not by its own screen position: so each eye gets its own parallax, ripples and stone relief bend the
 *                picture by the right amount, and a picture that is a frame old is not visibly late.
 *   no compiles  a render to a texture normally makes three.js build a second, un-tone-mapped variant of every program. The target poses as an
 *                XR target with the canvas's own colour space, so the very same programs are used; the shader undoes the display encoding and
 *                the ACES curve (an exact per-channel inverse of the fit) to get light back.
 *   cheap pass   no hands, body, UI, particles or beams; parallax, detail normals, bevels, relief, shadows and the probe are switched off
 *                for the pass through their own uniforms (the branches are skipped); everything below the floor is clipped by an oblique
 *                near plane, which also culls it.
 *   when         Chapter I, tiers `quest` (384 px, every 2nd frame, off from governor level 2) and `high` (1024 px, every frame), only while
 *                the section is wet, a floor is in reach and the eye can see it. `?planar=0` turns it off.
 */

import * as THREE from 'three';
import { NOISE } from './surfaceNoise.js';
import { RELIEF } from './reliefMaps.js';

/** uPlK: x strength (0 = off: one branch), y the plane's height, z blur (mip levels at roughness 1), w gain (1 / exposure). */
export const PLANAR = {
  uPlMap: { value: null },
  uPlM: { value: new THREE.Matrix4() },
  uPlK: { value: new THREE.Vector4(0, 0, 6, 1) },
};

export const PLANAR_TIERS = Object.freeze({
  low: null,
  quest: Object.freeze({ size: 384, every: 2, maxGov: 1, lite: true }), // lite: what 384 blurred pixels cannot show is left out
  high: Object.freeze({ size: 1024, every: 1, maxGov: 3 }),
});
export const PLANAR_TUNE = Object.freeze({
  reach: 13, // m below the eye a floor still gets the mirror
  minWet: 0.08, // section wetness (materials.js LOOK.uWet) below which nothing on the floor is smooth enough
  eps: 0.02, // the clip plane sits this far above the floor (m)
  fade: 7, // 1/s
  lookUp: 0.72, // sin of the view pitch above which no floor is in the picture
});

/** GLSL for materials.js (after three's envmap chunk; uses its reflect helpers and the probe box uProbeC / uProbeH). */
export const PLANAR_FN = `#ifdef AT_PLANAR
uniform sampler2D uPlMap;
uniform highp mat4 uPlM;
uniform vec4 uPlK;
// display picture -> light: the sRGB curve, then the inverse of three's RRTAndODTFit (a quadratic), per channel
vec3 atPlanarLight( in vec3 c ) {
	c = mix( pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), c / 12.92, vec3( lessThanEqual( c, vec3( 0.04045 ) ) ) );
	c = min( c, vec3( 0.97 ) );
	vec3 a = 1.0 - 0.983729 * c;
	vec3 b = 0.0245786 - 0.4329510 * c;
	vec3 k = 0.000090537 + 0.238081 * c;
	return ( sqrt( b * b + 4.0 * a * k ) - b ) / ( 2.0 * a ) * 0.6;
}
// rgb = the mirrored radiance, a = how much of it this point may use
vec4 atPlanar( const in vec3 viewDir, const in vec3 n, const in float rough, const in vec3 wpos ) {
	float w = uPlK.x * ( 1.0 - smoothstep( 0.05, 0.12, abs( wpos.y - uPlK.y ) ) );
	if ( w < 0.004 ) return vec4( 0.0 );
	vec3 rv = inverseTransformDirection( reflect( - viewDir, n ), viewMatrix );
	rv = normalize( vec3( rv.x, max( rv.y, 0.02 ), rv.z ) );
	float t = 9.0;
	if ( uProbeC.w > 0.5 ) {
		vec3 inv = 1.0 / ( rv + vec3( 1e-5 ) * sign( rv + vec3( 1e-9 ) ) );
		vec3 hit = max( ( uProbeC.xyz - uProbeH - wpos ) * inv, ( uProbeC.xyz + uProbeH - wpos ) * inv );
		t = clamp( min( hit.x, min( hit.y, hit.z ) ), 0.6, 30.0 );
	}
	vec4 q = uPlM * vec4( wpos + rv * t, 1.0 );
	if ( q.w <= 0.0 ) return vec4( 0.0 );
	vec2 uv = q.xy / q.w;
	vec2 e = min( uv, 1.0 - uv );
	w *= smoothstep( 0.0, 0.08, min( e.x, e.y ) );
	if ( w < 0.004 ) return vec4( 0.0 );
	return vec4( atPlanarLight( textureLod( uPlMap, uv, rough * uPlK.z ).rgb ) * uPlK.w, w );
}
#endif
`;
/** In lights_fragment_maps, after the probe (RE_IndirectSpecular): flat, smooth, in the plane -> the mirror replaces the probe. */
export const PLANAR_FRAG = `#if defined( AT_PLANAR ) && defined( RE_IndirectSpecular )
	if ( uPlK.x > 0.0 ) {
		float atPg = saturate( ( dot( nonPerturbedNormal, viewMatrix[ 1 ].xyz ) - 0.95 ) * 20.0 ) * ( 1.0 - smoothstep( 0.34, 0.66, material.roughness ) );
		if ( atPg > 0.01 ) {
			vec4 atPl = atPlanar( geometryViewDir, normalize( mix( normal, nonPerturbedNormal, 0.75 + 0.25 * atPud ) ), material.roughness, vAtW );
			radiance = mix( radiance, atPl.rgb * ( 1.0 + 5.0 * atPud + 1.2 * atWet ) * mix( 1.0, atGv.a, 0.6 ), atPl.a * atPg ); // all of it: the probe's painted windows must not shine through
		}
	}
#endif
`;

let _dummy = null;
/** A black texel: the sampler is never left empty, and never bound to the target while it is being drawn into. */
function dummyTexture() {
  if (_dummy) return _dummy;
  _dummy = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  _dummy.needsUpdate = true;
  return _dummy;
}
PLANAR.uPlMap.value = dummyTexture();

/** The eye mirrored in y = h: position, forward and up reflected (a proper rotation, so no winding flips). */
export function mirrorCamera(out, src, h) {
  const e = src.matrixWorld.elements;
  out.position.set(e[12], 2 * h - e[13], e[14]);
  out.up.set(e[4], -e[5], e[6]).normalize();
  _v.set(out.position.x - e[8], out.position.y + e[9], out.position.z - e[10]); // forward = -Z
  out.lookAt(_v);
  out.updateMatrixWorld(true);
  return out;
}
const _v = new THREE.Vector3();

/** Replaces the near plane of `cam` by the world plane y = h, keeping what is above it (Lengyel's oblique frustum). */
export function obliqueNear(cam, h) {
  _pl.setFromNormalAndCoplanarPoint(_up, _v.set(0, h, 0)).applyMatrix4(cam.matrixWorldInverse);
  const p = cam.projectionMatrix.elements;
  const c = _c4.set(_pl.normal.x, _pl.normal.y, _pl.normal.z, _pl.constant);
  _q4.set((Math.sign(c.x) + p[8]) / p[0], (Math.sign(c.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
  c.multiplyScalar(2 / c.dot(_q4));
  p[2] = c.x;
  p[6] = c.y;
  p[10] = c.z + 1;
  p[14] = c.w;
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  return cam;
}
const _pl = new THREE.Plane();
const _up = new THREE.Vector3(0, 1, 0);
const _c4 = new THREE.Vector4();
const _q4 = new THREE.Vector4();
const _bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/**
 * Never in the mirror: view-locked things, screen effects and particles, and the water itself. The lamps' glows, the flames and the light shafts
 * stay in: they are what one sees in a wet floor.
 */
const SKIP = /puddle|dust|mist|spark|aim|reticle|glyph|hint|card|caption|overlay|panel|hud|menu|ghost|guide|fallcue|wisp|contact|decal|water|jetflame|targethighlight|trickle|fog|burst|gust|ropefx|hands-fx/i;

/** Left out as well on a `lite` tier: small or far things, each a draw call of its own. The Mason and the statues and windows draw their far models. */
export const SKIP_LITE = /anchorMounts|anchorGlyph|solids_crumble|seal_bars|remains-blood|knockers|weapons|pickup|climb|colossal|chainLinks|decorpack|decor_glow|HoldfastDormant|set-pieces/i;

/** The glow sprites (PointsMaterial sized in metres). */
function r3Points(scene, out) {
  scene.traverse((o) => {
    if (o.isPoints && o.material && o.material.isPointsMaterial && o.material.sizeAttenuation) out.push({ m: o.material, size: 0 });
  });
}

/**
 * three sizes such a sprite from the canvas' height alone; in this smaller, wider picture that would be several times too big (a lamp's glow became a
 * flat pale disc on the floor). The factor that gives it the angular size it has on screen.
 */
export function pointScale(canvasH, eyeTan, mirrorSize, mirrorTan) {
  return canvasH > 0 && mirrorTan > 0 ? Math.min(1, (mirrorSize / canvasH) * (eyeTan / mirrorTan)) : 1;
}

export class PlanarReflection {
  /** @param {object} r3d Renderer3D  @param {number} [gain]  the ?planar= switch (0 = off) */
  constructor(r3d, gain = 1) {
    this.r3d = r3d;
    this.gain = gain;
    this.cam = new THREE.PerspectiveCamera(75, 1, 0.08, 400);
    this.rt = null;
    this.k = 0; // eased strength
    this.h = 0; // the plane in the uniforms
    this.want = null; // the plane wanted (null = none)
    this._probeT = 0;
    this._frame = 0;
    this._ok = false; // the target holds a picture of plane h
    this._hit = {};
    this._hide = [];
    this._hideT = 0;
    this._hidden = [];
    this._save = {};
    this._levers = null;
    this._cheap = [null, null];
    this._points = [];
    this.stats = { on: false, size: 0, calls: 0, tris: 0, renders: 0, h: 0 };
  }

  _tier() {
    const t = PLANAR_TIERS[this.r3d.lighting.tier];
    if (!t || !(this.gain > 0)) return null;
    if (this.r3d.ink && this.r3d.ink.on) return null; // a second look at the whole place, more than half of the frame, for black holes in the drawing: its water is blue, with the probe's glints (docs INK_STYLE.md)
    const g = this.r3d.governor;
    return g && g.level > t.maxGov ? null : t;
  }

  /** Per frame (after the look uniforms): which floor, and how strongly. */
  update(dt, game, head, wet) {
    const T = this._tier();
    this._probeT -= dt;
    if (this._probeT <= 0) {
      this._probeT = 0.1;
      this.want = null;
      const lv = this.r3d.level;
      const e = this.r3d.camera.matrixWorld.elements;
      const chapter = (game && game.chapter) || 1;
      if (T && chapter !== 2 && lv && typeof lv.raycast === 'function' && wet > PLANAR_TUNE.minWet && -e[9] < PLANAR_TUNE.lookUp) {
        const hit = lv.raycast(head.x, head.y, head.z, 0, -1, 0, PLANAR_TUNE.reach, this._hit);
        if (hit) this.want = hit.y;
      }
    }
    const same = this.want != null && Math.abs(this.want - this.h) < 0.03;
    const step = PLANAR_TUNE.fade * dt;
    if (same) this.k = Math.min(1, this.k + step);
    else {
      this.k = Math.max(0, this.k - step);
      if (this.k <= 0 && this.want != null) {
        this.h = this.want;
        this._ok = false;
      }
    }
    const exp = this.r3d.renderer.toneMappingExposure || 1;
    PLANAR.uPlK.value.set(this._ok && T ? this.k * Math.min(1, this.gain) : 0, this.h, Math.log2((T && T.size) || 384) - 2.5, 1 / exp);
    this.stats.on = PLANAR.uPlK.value.x > 0;
    this.stats.h = this.h;
    this._hideT -= dt;
  }

  /** Collects the subtrees to leave out: maximal ones that hold no light (a missing light would change every program). */
  _collect() {
    this._hide.length = 0;
    this._points.length = 0;
    r3Points(this.r3d.scene, this._points);
    const hasLight = (o) => {
      let l = false;
      o.traverse((c) => (l = l || !!c.isLight));
      return l;
    };
    const drop = (o) => {
      if (!hasLight(o)) this._hide.push(o);
      else for (const c of o.children) drop(c);
    };
    const r3 = this.r3d;
    const g = r3._game;
    const roots = new Set([r3.rig, r3.camera, g && g.handsView && g.handsView.root, g && g.bodyView && g.bodyView.root, g && g.ui && g.ui.group]);
    const T = this._tier();
    const skip = (n) => SKIP.test(n) || (T && T.lite && SKIP_LITE.test(n));
    for (const o of r3.scene.children) {
      if (roots.has(o)) drop(o);
      else if (!o.isLight && skip(o.name || '')) drop(o);
      else for (const c of o.children) if (skip(c.name || '')) drop(c);
    }
  }

  _target(size) {
    if (this.rt && this.rt.width === size) return this.rt;
    if (this.rt) this.rt.dispose();
    const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, stencilBuffer: false });
    rt.texture.name = 'at3dPlanar';
    rt.texture.colorSpace = this.r3d.renderer.outputColorSpace;
    rt.texture.internalFormat = 'RGBA8'; // the programs encode the colour themselves (see the header): no second sRGB encode on write
    rt.isXRRenderTarget = true; // same tone mapping and output space as the canvas: the same programs
    this.rt = rt;
    this._ok = false;
    return rt;
  }

  /** Renders the mirror picture when it is due. Before the main render, like the shadow passes; not in a frame that redrew the shadow map (`busy`), if it can wait. */
  render(look, lshadow, busy = false) {
    this.stats.calls = 0;
    const T = this._tier();
    if (!T || this.want == null || Math.abs(this.want - this.h) > 0.03) return false;
    this._frame++;
    if (this._frame < (this._ok ? T.every : 0) + (busy && T.lite ? 2 : 0)) return false;
    this._frame = 0;
    const r3 = this.r3d;
    const r = r3.renderer;
    const scene = r3.scene;
    const src = r3.camera;
    const rt = this._target(T.size);
    const cam = this.cam;
    // the field: the eye's own plus a margin for bent rays (square; in XR the union of both eyes)
    const xr = r.xr.isPresenting;
    const half = xr ? 52 : Math.atan(Math.tan((src.fov * Math.PI) / 360) * Math.max(1, src.aspect)) * (180 / Math.PI) + 3;
    cam.fov = Math.min(120, half * 2);
    cam.aspect = 1;
    cam.layers.mask = src.layers.mask;
    cam.near = src.near;
    cam.far = src.far;
    cam.updateProjectionMatrix();
    mirrorCamera(cam, src, this.h);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    PLANAR.uPlM.value.multiplyMatrices(_bias, cam.projectionMatrix).multiply(cam.matrixWorldInverse); // before the oblique plane: it only bends depth
    obliqueNear(cam, this.h + PLANAR_TUNE.eps);

    if (this._hideT <= 0) {
      this._hideT = 0.7;
      this._collect();
    }
    const info = r.info.render;
    const c0 = info.calls;
    const t0 = info.triangles;
    const prevRT = r.getRenderTarget();
    const prevXr = r.xr.enabled;
    const prevAuto = r.autoClear;
    const kPl = PLANAR.uPlK.value.x;
    const hidden = this._hidden;
    hidden.length = 0;
    // the pass's levers: [vector4 holder, component] set to 0 and restored
    if (!this._levers) {
      this._levers = [
        [look.uParallaxK, 'x'], [look.uParallaxS, 'x'], [look.uDetailK, 'x'], [look.uDetailK, 'w'], [look.uBevelK, 'x'], [look.uEnvK, 'x'], [look.uFilmK, 'x'], [look.uFilmK, 'y'],
        [lshadow.uLSK, 'x'], [lshadow.uLPK, 'x'], [NOISE.uNzK, 'y'], [NOISE.uNzK, 'z'], [NOISE.uNzK, 'w'], [RELIEF.uRelK, 'x'],
      ].map(([u, c]) => ({ u, c, v: 0 }));
    }
    for (const l of this._levers) {
      l.v = l.u.value[l.c];
      l.u.value[l.c] = l.c === 'z' ? 0.01 : 0;
    }
    PLANAR.uPlK.value.x = 0;
    PLANAR.uPlMap.value = dummyTexture();
    for (const o of this._hide) {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    }
    const g = r3._game; // views with a cheaper self for the mirror: mirrorLod(true) before, (false) after
    const cheap = this._cheap;
    cheap[0] = g && g.creatureView;
    cheap[1] = r3.heroes;
    const pk = pointScale(r.domElement.height, xr ? 1 : Math.tan((src.fov * Math.PI) / 360), T.size, Math.tan((cam.fov * Math.PI) / 360));
    try {
      for (const p of this._points) {
        p.size = p.m.size;
        p.m.size *= pk;
      }
      for (const v of cheap) if (v && v.mirrorLod) v.mirrorLod(true, !!T.lite);
      r.xr.enabled = false;
      r.autoClear = true;
      r.setRenderTarget(rt);
      r.render(scene, cam);
      this._ok = true;
      this.stats.renders++;
    } finally {
      for (const p of this._points) p.m.size = p.size;
      for (const v of cheap) if (v && v.mirrorLod) v.mirrorLod(false, !!T.lite);
      for (const o of hidden) o.visible = true;
      hidden.length = 0;
      for (const l of this._levers) l.u.value[l.c] = l.v;
      r.setRenderTarget(prevRT);
      r.xr.enabled = prevXr;
      r.autoClear = prevAuto;
      PLANAR.uPlMap.value = rt.texture;
      PLANAR.uPlK.value.x = kPl;
    }
    this.stats.size = T.size;
    this.stats.calls = info.calls - c0;
    this.stats.tris = info.triangles - t0;
    return true;
  }

  /** The GL objects went with the context. */
  lost() {
    this.rt = null;
    this._ok = false;
    PLANAR.uPlMap.value = dummyTexture();
  }

  dispose() {
    if (this.rt) this.rt.dispose();
    this.lost();
  }
}
