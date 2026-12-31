/* ABYSSAL TETHER 3D — mason/masonLegs.js
 * The Mason's legs: the 10 sim-driven LEAD legs (analytic 2-bone IK from the rendered flank to the sim's planted hook, the iron
 * metatarsus keeps its wrong-way back-bend because shank + metatarsus + grapnel are one rigid lower assembly) and the 26
 * FOLLOWER legs (a metachronal gait: one phase clock advances with the DISTANCE travelled (stride length ~ the leg's reach), every
 * leg owns a phase offset (the wave runs tail to head, the two sides in antiphase); a leg lifts when the clock crosses its offset,
 * swings for a time set by the speed, plants and then stays exactly where it landed until the next lift; an overextended foot is
 * re-planted at once so nothing ever slides). Writes world matrices straight into the leg Bones (the skin reads
 * bone.matrixWorld x boneInverse), allocation-free: typed scratch arrays and scalar maths only.
 *
 * MASON_BODY.md: the claw has a wrist (the IK solves to the wrist; the claw hangs from it: flat on the stone it stands on, trailing when the leg
 * peels off, open and reaching before it comes down). A foot that finds no stone where it wants to stand feels for it at other places; a slow
 * step feels the stone first; on a wall a claw slips now and then and is set again. `mood` (masonDread.js) is what the body feels: braced legs
 * dig in wider, one after the other; the forelegs come off the stone, open towards you and close on the blow (or hold what it throws); the legs
 * at a wound curl up; on a rope they scrabble.
 *
 * Rest frame (glTF): the leg template is a LEFT leg (x < 0) relative to its vertebra bone's head; right legs mirror x. Every bone
 * is identity-oriented at rest, so a bone's world matrix is [R*s | its head's world position].
 */
import { clamp, frame, frameMap, setWorld, solve2 } from './masonPose.js';

const hash = (n) => {
  const s = Math.sin(n * 91.7 + 47.3) * 43758.5453;
  return s - Math.floor(s);
};

/** Where else a foot looks for stone, in shares of the reach: [out, down, forward] from the place it wanted. */
const SEEK = [
  [-0.12, 0.34, 0],
  [0.3, -0.1, 0.12],
  [-0.05, 0.1, 0.42],
  [-0.05, 0.1, -0.42],
  [-0.4, 0.5, 0.05],
  [0.42, -0.62, 0],
];
const FREE_POINTS = 3; // the legs of these first points are the ones that come up at you

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function len(a) {
  return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
}
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a) {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Rest geometry of one side of the template leg: lengths and the two rest frames (row-major 3x3) of the 2-bone chain. */
function makeProto(chain, mirror) {
  const m = (p) => (mirror ? [-p[0], p[1], p[2]] : [p[0], p[1], p[2]]);
  const H = m(chain.hip);
  const K = m(chain.knee);
  const A = m(chain.ankle);
  const T = m(chain.toe);
  const X = m(chain.tip);
  const up0 = sub(K, H);
  const lo0 = sub(T, K); // the shank and the metatarsus, to the wrist
  const ha0 = sub(X, T); // the claw
  const D0 = sub(X, H);
  const kd = dot(up0, D0) / dot(D0, D0);
  const q0 = [up0[0] - D0[0] * kd, up0[1] - D0[1] * kd, up0[2] - D0[2] * kd];
  const N0 = norm(cross(norm(D0), norm(q0)));
  const a = len(up0);
  const b = len(lo0);
  const Fu = new Float64Array(9);
  const Fl = new Float64Array(9);
  const u = norm(up0);
  const l = norm(lo0);
  frame(Fu, u[0], u[1], u[2], N0[0], N0[1], N0[2]);
  frame(Fl, l[0], l[1], l[2], N0[0], N0[1], N0[2]);
  const Fh = new Float64Array(9);
  const w = norm(ha0);
  frame(Fh, w[0], w[1], w[2], N0[0], N0[1], N0[2]);
  return { H, K, A, T, X, a, b, h: len(ha0), Fu, Fl, Fh, offA: sub(A, K), offT: sub(T, K), offX: sub(X, K), total: a + len(sub(X, K)), hip: H };
}

export const GAIT_MASON = { delta: 0.1, duty: 0.7, strideK: 0.8, minDur: 0.24, maxDur: 0.8, minStep: 0.12, maxDisp: 0.62, lift: 0.13 };
export const GAIT_SKITTER = { delta: 0.15, duty: 0.55, strideK: 1.15, minDur: 0.09, maxDur: 0.4, minStep: 0.1, maxDisp: 0.62, lift: 0.14 };

/**
 * @param {Object<string, THREE.Bone>} bones  name → Bone
 * @param {object} meta  glTF extras.mason (chain, legs)
 * @param {object} [gait]  GAIT_MASON / GAIT_SKITTER
 * @param {number} [size]  creature size (follower reach scales with it)
 */
export class MasonLegs {
  constructor(bones, meta, gait, size) {
    this.gait = gait || GAIT_MASON;
    this.size = size || 1;
    this.cycle = 0; // gait phase in cycles (advanced by the view: distance / stride)
    this.stride = this.gait.strideK * 7 * this.size; // metres per cycle
    this.onSlip = null; // (x, y, z, nx, ny, nz) -> void: a claw has scraped down the stone and lost it there
    this.onLand = null; // (x, y, z, side, weight, lead) -> void: a foot has just planted (dust, audio hooks)
    this.loadL = 0;
    this.loadR = 0;
    this.protos = { '-1': makeProto(meta.chain, false), '1': makeProto(meta.chain, true) };
    this.legs = [];
    this.lead = [];
    const total = this.protos['-1'].total;
    this.restTotal = total;
    for (const lg of meta.legs) {
      const side = lg.side < 0 ? -1 : 1;
      const proto = this.protos[String(side)];
      const bs = lg.bones.map((n) => bones[n]);
      if (bs.some((b) => !b)) continue;
      // lower-assembly bones with their rest offsets from the knee: lead [knee, ankle, toe], follower [knee, toe]
      const lower = lg.kind === 'lead' ? [bs[1], bs[2], bs[3]] : [bs[1], bs[2]];
      const off = lg.kind === 'lead' ? [[0, 0, 0], proto.offA, proto.offT] : [[0, 0, 0], proto.offT];
      const L = {
        name: lg.name,
        side,
        point: lg.point,
        kind: lg.kind,
        simLimb: lg.simLimb,
        proto,
        upper: bs[0],
        lower,
        off,
        reach: 8.6 - (lg.point - 2) * 0.24,
        // foothold state (followers)
        fx: 0,
        fy: 0,
        fz: 0,
        ox: 0,
        oy: 0,
        oz: 0,
        tx: 0,
        ty: 0,
        tz: 0,
        step: -1,
        dur: 0.3,
        placed: false,
        thr: 1,
        hipX: 0,
        hipY: 0,
        hipZ: 0,
        tap: 0,
        wasPlanted: true,
        phi: -lg.point * this.gait.delta + (side > 0 ? 0.5 : 0), // gait phase offset (cycles): rear legs lift first, sides in antiphase
        lastCyc: 0,
        // the stone under it (its normal), the claw's direction (wrist -> tip)
        nx: 0,
        ny: 0,
        nz: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        haveW: false,
        px: 0, // where the foot was last frame
        py: 0,
        pz: 0,
        // a leg off the stone: how much, the foot from the hip and its speed
        r: 0,
        free: false,
        qx: 0,
        qy: 0,
        qz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        air: false, // it stands on nothing: it paws
        airT: 0,
        feels: 0, // 0: a plain step, 1: this step feels the stone first
        slip: 0,
        br: 0, // how wide it was last set
        sc: hash(lg.point * 2 + (side > 0 ? 1 : 0)) * 0.4,
        n: 0, // steps taken (for the chance of each)
        seed: lg.point * 2 + (side > 0 ? 1 : 0),
        cx: 0,
        cy: 0,
        cz: 0,
        tapN: -1,
        tapT: 0,
      };
      L.thr = 0.34 + 0.012 * lg.point + 0.05 * (((lg.point * 7 + (side > 0 ? 3 : 0)) % 5) / 4); // desynchronised thresholds, rear legs a touch later
      this.legs.push(L);
      if (lg.kind === 'lead') this.lead[lg.simLimb] = L;
    }
    this._ik = new Float64Array(7);
    this._fu = new Float64Array(9);
    this._fl = new Float64Array(9);
    this._r = new Float64Array(9);
    this._fh = new Float64Array(9);
    this._rh = new Float64Array(9);
    this._phase = 0;
    this.solids = [];
    this._hit = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
    this.stats = { stepping: 0, planted: 0, slide: 0, slideLead: 0, free: 0, air: 0, slips: 0, feels: 0 };
    this.t = 0;
    this._probe = 0;
  }

  /** Forgets every follower foothold (teleport, respawn, first frame): they re-plant where they should be. */
  reset() {
    for (const L of this.legs) {
      L.placed = L.free = L.air = L.haveW = false;
      L.step = -1;
      L.r = L.slip = L.tapT = 0;
      L.lastCyc = Math.floor(this.cycle - L.phi);
    }
  }

  /**
   * One frame. F = spine frames (pos, fwd, up, right per sim point, 12 floats each), S = per-point uniform scale (world metres
   * per kit metre), limbs = body.limbs, level = for foothold probes (optional), freeze = hold every leg exactly where it is,
   * mood = masonDread.js (optional).
   */
  update(dt, F, S, limbs, level, freeze, lodFar, speed, mood) {
    const M = mood || null;
    if (dt > 0) this.t += dt;
    let nFree = 0;
    let nAir = 0;
    const legs = this.legs;
    let nStep = 0;
    let nPlanted = 0;
    let starts = 0;
    let swL = 0;
    let swR = 0;
    let totL = 0;
    let totR = 0;
    let slide = 0;
    let slideLead = 0;
    const ik = this._ik;
    for (let li = 0; li < legs.length; li++) {
      const L = legs[li];
      if (lodFar && L.kind !== 'lead' && L.point % 2 === 1) continue; // not drawn at LOD1
      const o = L.point * 12;
      const s = S[L.point];
      const side = L.side;
      const P = L.proto;
      // hip on the rendered flank (rest hip is relative to the vertebra bone's head)
      const hx = P.H[0] * s;
      const hy = P.H[1] * s;
      const hz = P.H[2] * s;
      const rx = F[o + 9];
      const ry = F[o + 10];
      const rz = F[o + 11];
      const ux = F[o + 6];
      const uy = F[o + 7];
      const uz = F[o + 8];
      const bx = -F[o + 3];
      const by = -F[o + 4];
      const bz = -F[o + 5];
      const HX = F[o] + rx * hx + ux * hy + bx * hz;
      const HY = F[o + 1] + ry * hx + uy * hy + by * hz;
      const HZ = F[o + 2] + rz * hx + uz * hy + bz * hz;
      L.hipX = HX;
      L.hipY = HY;
      L.hipZ = HZ;
      let tx;
      let ty;
      let tz;
      let reach;
      // where the claw should point (wrist -> tip)
      let cx = -ux;
      let cy = -uy;
      let cz = -uz;
      let cw = 14; // 1/s
      if (L.kind === 'lead') {
        const sim = limbs && limbs[L.simLimb];
        if (!sim) {
          this._hide(L);
          continue;
        }
        tx = sim.foot.x;
        ty = sim.foot.y;
        tz = sim.foot.z;
        reach = sim.reach || L.reach;
        if (sim.planted) nPlanted++;
        else {
          nStep++;
          if (side < 0) swL++;
          else swR++;
        }
        if (side < 0) totL++;
        else totR++;
        if (dt > 0 && !sim.planted) {
          // in the air: the claw trails behind the wrist, and opens as the foot slows down onto the stone
          const k = clamp(0.07 / Math.max(dt, 0.004), 0, 8);
          cx -= (tx - L.px) * k;
          cy -= (ty - L.py) * k;
          cz -= (tz - L.pz) * k;
        }
        // two feeling taps on a surface before it plants (the leg_probe clip, procedurally)
        if (sim.planted && !L.wasPlanted) {
          L.tap = 0.8;
          if (this.onLand) this.onLand(sim.foot.x, sim.foot.y, sim.foot.z, side, 1, 1);
        }
        L.wasPlanted = sim.planted;
        if (L.tap > 0) {
          const k = 0.8 - L.tap;
          L.tap -= dt > 0 ? Math.min(dt, 0.1) : 0;
          const bump = Math.max(0, Math.sin(((k - 0.12) / 0.2) * Math.PI)) * (k > 0.12 && k < 0.32 ? 1 : 0) + Math.max(0, Math.sin(((k - 0.43) / 0.2) * Math.PI)) * (k > 0.43 && k < 0.63 ? 1 : 0);
          const lift = bump * 0.35 * reach * 0.1;
          tx += ux * lift;
          ty += uy * lift;
          tz += uz * lift;
        }
      } else {
        reach = L.reach * this.size;
        const off = M ? this._free(L, dt, HX, HY, HZ, F, o, reach, level, M) : 0;
        const r = off ? 1 : this._follower(L, dt, HX, HY, HZ, F, o, s, level, freeze, speed, M);
        if (off) nFree++;
        else if (L.air) nAir++;
        if (r === 1 || r === 2) {
          nStep++;
          if (side < 0) swL++;
          else swR++;
        } else nPlanted++;
        if (side < 0) totL++;
        else totR++;
        if (r === 2) starts++;
        tx = L.fx;
        ty = L.fy;
        tz = L.fz;
        if (off) {
          cx = L.cx;
          cy = L.cy;
          cz = L.cz;
          cw = 9 + 26 * M.reach;
        } else {
          if (!L.air && (L.nx || L.ny || L.nz)) {
            cx = -L.nx;
            cy = -L.ny;
            cz = -L.nz;
          }
          if (L.step >= 0) {
            // it peels off heel first (the claw hangs back), swings through and comes down open, points first
            const gx = L.tx - L.ox;
            const gy = L.ty - L.oy;
            const gz = L.tz - L.oz;
            const gl = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
            const q = (L.step < 0.45 ? -1.15 * Math.sin((L.step / 0.45) * Math.PI * 0.75) : 0.8 * Math.sin(((L.step - 0.45) / 0.55) * Math.PI)) / gl;
            cx += gx * q;
            cy += gy * q;
            cz += gz * q;
          } else if (M && !freeze) {
            // the swelling that runs up the body lifts each leg as it passes, and sets it down again: tak
            const n = M.tap[L.point];
            if (L.tapN < 0) L.tapN = n;
            if (n !== L.tapN) {
              L.tapN = n;
              if (L.tapT <= 0) L.tapT = 0.22;
            }
            if (L.tapT > 0) {
              const was = L.tapT;
              L.tapT -= dt;
              const k = L.tapT > 0 ? L.tapT / 0.22 : 0;
              const h = Math.sin(Math.PI * Math.pow(1 - k, 1.7)) * reach * 0.075;
              tx -= cx * h;
              ty -= cy * h;
              tz -= cz * h;
              if (was > 0 && L.tapT <= 0 && this.onLand) this.onLand(tx, ty, tz, side, 0.3, 0);
            }
          }
        }
      }
      // leg scale: the leg spans the sim's reach (+4 % so planted knees stay bent)
      const sl = clamp((reach * 1.04) / P.total, 0.5 * this.size, 1.9);
      const a0 = P.a * sl;
      const b0 = P.b * sl;
      let px = ux * 1.0 + rx * side * 0.7 - F[o + 3] * 0.2;
      let py = uy * 1.0 + ry * side * 0.7 - F[o + 4] * 0.2;
      let pz = uz * 1.0 + rz * side * 0.7 - F[o + 5] * 0.2;
      const pl = Math.sqrt(px * px + py * py + pz * pz) || 1;
      px /= pl;
      py /= pl;
      pz /= pl;
      // the claw turns towards where it should point, at its own pace
      {
        const l = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
        const k = L.haveW && dt > 0 ? 1 - Math.exp(-dt * cw) : 1;
        L.wx += (cx / l - L.wx) * k;
        L.wy += (cy / l - L.wy) * k;
        L.wz += (cz / l - L.wz) * k;
        const wl = Math.sqrt(L.wx * L.wx + L.wy * L.wy + L.wz * L.wz);
        if (wl < 0.2) {
          L.wx = cx / l;
          L.wy = cy / l;
          L.wz = cz / l;
        } else {
          L.wx /= wl;
          L.wy /= wl;
          L.wz /= wl;
        }
        L.haveW = true;
        L.px = tx;
        L.py = ty;
        L.pz = tz;
      }
      const hl = P.h * sl;
      solve2(ik, HX, HY, HZ, tx - L.wx * hl, ty - L.wy * hl, tz - L.wz * hl, a0, b0, px, py, pz, 1.18);
      const gx = ik[4] + L.wx * hl - tx;
      const gy = ik[5] + L.wy * hl - ty;
      const gz = ik[6] + L.wz * hl - tz;
      const gap = Math.sqrt(gx * gx + gy * gy + gz * gz);
      L.gap = gap;
      // only planted feet count as a slide (a raised foot may fall short of its lifted target mid-swing)
      if (L.kind === 'lead') {
        if (limbs && limbs[L.simLimb] && limbs[L.simLimb].planted && gap > slideLead) slideLead = gap;
      } else if (L.step < 0 && !L.free && !L.air && gap > slide) slide = gap;
      const KX = ik[0];
      const KY = ik[1];
      const KZ = ik[2];
      const str = ik[3];
      const sc = sl * str;
      // bend-plane normal from the solved chain: D x q (q = the knee's side, made perpendicular to D)
      let dX = ik[4] - HX;
      let dY = ik[5] - HY;
      let dZ = ik[6] - HZ;
      const dl = Math.sqrt(dX * dX + dY * dY + dZ * dZ) || 1;
      dX /= dl;
      dY /= dl;
      dZ /= dl;
      let qx = KX - HX;
      let qy = KY - HY;
      let qz = KZ - HZ;
      const qd = qx * dX + qy * dY + qz * dZ;
      qx -= dX * qd;
      qy -= dY * qd;
      qz -= dZ * qd;
      const ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
      let nx;
      let ny;
      let nz;
      if (ql < 1e-4) {
        nx = ux;
        ny = uy;
        nz = uz;
      } else {
        qx /= ql;
        qy /= ql;
        qz /= ql;
        nx = dY * qz - dZ * qy;
        ny = dZ * qx - dX * qz;
        nz = dX * qy - dY * qx;
      }
      // upper bone
      let ax = KX - HX;
      let ay = KY - HY;
      let az = KZ - HZ;
      let al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      ax /= al;
      ay /= al;
      az /= al;
      frame(this._fu, ax, ay, az, nx, ny, nz);
      frameMap(this._r, this._fu, sc, sc, sc, P.Fu);
      setWorld(L.upper.matrixWorld.elements, this._r, HX, HY, HZ);
      // lower assembly (shank + metatarsus, one rigid piece), then the claw on its wrist
      let lx = ik[4] - KX;
      let ly = ik[5] - KY;
      let lz = ik[6] - KZ;
      let ll = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1;
      lx /= ll;
      ly /= ll;
      lz /= ll;
      frame(this._fl, lx, ly, lz, nx, ny, nz);
      frameMap(this._r, this._fl, sc, sc, sc, P.Fl);
      const r = this._r;
      const last = L.lower.length - 1;
      for (let j = 0; j <= last; j++) {
        const f = L.off[j];
        const ox = r[0] * f[0] + r[1] * f[1] + r[2] * f[2];
        const oy = r[3] * f[0] + r[4] * f[1] + r[5] * f[2];
        const oz = r[6] * f[0] + r[7] * f[1] + r[8] * f[2];
        if (j === last && frame(this._fh, L.wx, L.wy, L.wz, nx, ny, nz)) {
          frameMap(this._rh, this._fh, sl, sl, sl, P.Fh);
          setWorld(L.lower[j].matrixWorld.elements, this._rh, KX + ox, KY + oy, KZ + oz);
        } else setWorld(L.lower[j].matrixWorld.elements, r, KX + ox, KY + oy, KZ + oz);
      }
    }
    this.stats.stepping = nStep;
    this.stats.planted = nPlanted;
    this.stats.slide = slide;
    this.stats.slideLead = slideLead;
    this.stats.free = nFree;
    this.stats.air = nAir;
    this.loadL = totL ? swL / totL : 0;
    this.loadR = totR ? swR / totR : 0;
    this._probe = starts;
  }

  _hide(L) {
    const e = L.upper.matrixWorld.elements;
    e.fill(0);
    e[15] = 1;
    e[13] = -1e5;
    for (const b of L.lower) {
      const f = b.matrixWorld.elements;
      f.fill(0);
      f[15] = 1;
      f[13] = -1e5;
    }
  }

  /**
   * Follower foothold. Returns 0 planted, 1 stepping, 2 stepping (just started).
   */
  _follower(L, dt, HX, HY, HZ, F, o, s, level, freeze, speed, M) {
    const g = this.gait;
    const reach = L.reach * this.size;
    const ux = F[o + 6];
    const uy = F[o + 7];
    const uz = F[o + 8];
    const rx = F[o + 9];
    const ry = F[o + 10];
    const rz = F[o + 11];
    const fx = F[o + 3];
    const fy = F[o + 4];
    const fz = F[o + 5];
    // the ideal foothold: out to the side, down toward the surface, a little forward
    const wide = M ? M.brace[L.point] : 0; // (braced: further out)
    const out = reach * (0.46 + 0.17 * wide) * L.side;
    const down = this.hug * 0.92 + reach * 0.12;
    const ix = HX + rx * out - ux * down + fx * reach * 0.06;
    const iy = HY + ry * out - uy * down + fy * reach * 0.06;
    const iz = HZ + rz * out - uz * down + fz * reach * 0.06;
    if (!L.placed || dt <= 0) {
      this._probeSurface(L, level, HX, HY, HZ, ix, iy, iz, ux, uy, uz, reach);
      L.fx = L.tx;
      L.fy = L.ty;
      L.fz = L.tz;
      L.placed = true;
      L.step = -1;
      L.lastCyc = Math.floor(this.cycle - L.phi);
      return 0;
    }
    if (freeze && L.step < 0) return 0;
    if (L.step >= 0) {
      if (freeze) return 1; // a raised leg stays raised
      L.step += dt / L.dur;
      if (L.air) {
        // nothing to stand on there: it comes along with the body (the foot has no hold)
        L.tx = ix;
        L.ty = iy;
        L.tz = iz;
      }
      if (L.step >= 1) {
        L.step = -1;
        L.fx = L.tx;
        L.fy = L.ty;
        L.fz = L.tz;
        L.airT = 0.25 + 0.5 * hash(L.seed + L.n * 1.7);
        if (L.air) return 0;
        if (this.onLand) this.onLand(L.fx, L.fy, L.fz, L.side, wide > 0.5 ? 1 : 0.4 + 0.6 * Math.min(1, speed / 6), 0);
        // on a wall or a ceiling, now and then, the claw does not hold
        if (level && L.ny < 0.5 && speed < 5 && hash(L.seed * 3.1 + L.n * 7.7) < 0.07) {
          L.slip = 0.26;
          this.stats.slips++;
        }
        return 0;
      }
      const k = L.step;
      let e;
      let lift;
      let tuck = 0;
      let jx = 0; // beside the place it will take, while it feels for it
      let jy = 0;
      let jz = 0;
      if (L.feels) {
        // slowly: over to it, a touch beside it, up, a touch nearer, and only then its weight
        const q = k < 0.5 ? k / 0.5 : 1;
        e = q * q * (3 - 2 * q);
        const near = k < 0.5 ? 1 : k < 0.72 ? 1 - ((k - 0.5) / 0.22) * 0.45 : 0.55 * (1 - (k - 0.72) / 0.28);
        const a = L.seed * 2.4 + L.n;
        const d = reach * 0.13 * near * q;
        jx = (rx * Math.cos(a) + fx * Math.sin(a)) * d;
        jy = (ry * Math.cos(a) + fy * Math.sin(a)) * d;
        jz = (rz * Math.cos(a) + fz * Math.sin(a)) * d;
        lift = k < 0.5 ? Math.sin(Math.PI * Math.pow(q, 0.7)) * g.lift * 1.15 : 0.05 * Math.abs(Math.sin(((k - 0.5) / 0.25) * Math.PI)) * (k < 0.75 ? 1 : 0.6);
        lift *= reach;
      } else {
        // it hangs back, then whips forward past the place, and is drawn back down onto it
        const q = clamp((k - 0.06) / 0.72, 0, 1);
        e = q * q * (3 - 2 * q) * 1.07;
        if (k > 0.78) e = 1.07 - 0.07 * ((k - 0.78) / 0.22);
        lift = Math.sin(Math.PI * Math.pow(k, 0.72)) * reach * g.lift;
        tuck = Math.sin(Math.PI * k) * reach * 0.06 * -L.side;
      }
      L.fx = L.ox + (L.tx - L.ox) * e + ux * lift + rx * tuck + jx;
      L.fy = L.oy + (L.ty - L.oy) * e + uy * lift + ry * tuck + jy;
      L.fz = L.oz + (L.tz - L.oz) * e + uz * lift + rz * tuck + jz;
      return 1;
    }
    let go = false;
    let urgent = false;
    let quick = 1;
    if (L.air) {
      // it stands on nothing: it paws the air, comes along with the body, and looks for stone again
      const t = this.t * 2.3 + L.seed * 1.7;
      const p = reach * 0.09;
      const k = 1 - Math.exp(-dt * 9);
      L.fx += (ix + (rx * Math.cos(t) + fx * Math.sin(t * 1.3) + ux * 0.6 * Math.sin(t * 0.7)) * p - L.fx) * k;
      L.fy += (iy + (ry * Math.cos(t) + fy * Math.sin(t * 1.3) + uy * 0.6 * Math.sin(t * 0.7)) * p - L.fy) * k;
      L.fz += (iz + (rz * Math.cos(t) + fz * Math.sin(t * 1.3) + uz * 0.6 * Math.sin(t * 0.7)) * p - L.fz) * k;
      L.airT -= dt;
      if (L.airT > 0) return 1;
      L.airT = 0.3 + 0.5 * hash(L.seed + L.n++ * 1.7);
      this._probeSurface(L, level, HX, HY, HZ, ix, iy, iz, ux, uy, uz, reach);
      if (L.air) return 1;
      L.ox = L.fx;
      L.oy = L.fy;
      L.oz = L.fz;
      L.step = 0;
      L.dur = 0.3;
      L.feels = 0;
      return 2;
    }
    if (L.slip > 0) {
      // the claw scrapes down the stone
      L.slip -= dt;
      const v = -L.ny; // gravity along the stone
      const q = dt * 2.6 * (1 - L.slip / 0.3);
      L.fx -= L.nx * v * q;
      L.fy += (-1 - L.ny * v) * q;
      L.fz -= L.nz * v * q;
      if (L.slip <= 0) {
        go = urgent = true;
        quick = 0.55;
        if (this.onLand) this.onLand(L.fx, L.fy, L.fz, L.side, 1, 0);
        if (this.onSlip) this.onSlip(L.fx, L.fy, L.fz, L.nx, L.ny, L.nz);
      }
    }
    const dx = L.fx - ix;
    const dy = L.fy - iy;
    const dz = L.fz - iz;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    // the gait clock crossing this leg's offset lifts it (if the body has actually carried it somewhere); a foot dragged past
    // its limit lifts at once whatever the clock says (nothing ever slides)
    const cyc = Math.floor(this.cycle - L.phi);
    if (cyc !== L.lastCyc) {
      L.lastCyc = cyc;
      if (d > g.minStep * reach && speed > 0.12) go = true;
    }
    const hx = L.fx - HX;
    const hy = L.fy - HY;
    const hz = L.fz - HZ;
    if (d > g.maxDisp * reach || hx * hx + hy * hy + hz * hz > reach * reach * 1.06 * 1.06) {
      go = true; // dragged past the limit of the leg: lift at once
      urgent = true;
    }
    if (M && !go) {
      if (Math.abs(wide - L.br) > 0.5 && this._canStep(L)) {
        go = urgent = true; // it digs in (or comes in again)
        quick = 0.7;
      } else if (M.scrabble > 0.1) {
        L.sc -= dt * M.scrabble;
        if (L.sc <= 0) {
          L.sc = 0.12 + 0.5 * hash(L.seed * 5.3 + L.n * 3.9);
          go = urgent = true;
          quick = 0.5;
        }
      }
    }
    if (go && (urgent || this._canStep(L))) {
      // swing time from the speed (a stride ~ one cycle of the clock); aim ahead so the foot lands where the body will have carried it
      let dur = clamp((this.stride * (1 - g.duty)) / Math.max(speed, 0.6), g.minDur, g.maxDur) * (urgent ? 0.8 : 1) * quick;
      if (quick < 1) dur = Math.min(dur, 0.42 * quick);
      const hs = hash(L.seed * 1.9 + ++L.n * 5.1);
      L.feels = !urgent && level && speed < 2.4 && hs < 0.4 ? 1 : 0;
      if (L.feels) {
        dur *= 1.6;
        this.stats.feels++;
      }
      L.br = wide;
      const lead = quick < 1 && speed < 1 ? 0 : reach * 0.2 + clamp(speed, 0, 16) * dur * 0.9;
      const sx = M && M.scrabble > 0.1 ? (hs - 0.5) * reach * 0.5 : 0;
      const sz = M && M.scrabble > 0.1 ? (hash(L.n * 2.7 + L.seed) - 0.5) * reach * 0.6 : 0;
      const ld0 = lead + sz;
      this._probeSurface(L, level, HX, HY, HZ, ix + fx * ld0 + rx * sx, iy + fy * ld0 + ry * sx, iz + fz * ld0 + rz * sx, ux, uy, uz, reach);
      // the landing spot must be within the leg's reach of where the hip will be then
      const lx = L.tx - HX - fx * speed * dur;
      const ly = L.ty - HY - fy * speed * dur;
      const lz = L.tz - HZ - fz * speed * dur;
      const ld = Math.sqrt(lx * lx + ly * ly + lz * lz);
      const lim = reach * 0.97;
      if (ld > lim) {
        const k = lim / ld;
        L.tx = HX + fx * speed * dur + lx * k;
        L.ty = HY + fy * speed * dur + ly * k;
        L.tz = HZ + fz * speed * dur + lz * k;
      }
      L.ox = L.fx;
      L.oy = L.fy;
      L.oz = L.fz;
      L.step = 0;
      L.dur = dur;
      return 2;
    }
    return 0;
  }

  _canStep(L) {
    // a neighbour on the same side (or the opposite leg of this segment) already lifted: wait (no two adjacent legs in the air)
    const legs = this.legs;
    for (let i = 0; i < legs.length; i++) {
      const M = legs[i];
      if (M === L || M.step < 0) continue;
      const dp = M.point - L.point;
      if (dp === 0) return false; // never both feet of one pair in the air
    }
    return true;
  }

  /**
   * A leg that has left the stone: up and open towards you, on you at the blow, on the thing it throws, feeling down at you, curled at a wound.
   * The foot is a point on a spring from the hip. Returns 1 while it is off (L.fx.. the foot, L.cx.. where the claw points), 0 when it walks.
   */
  _free(L, dt, HX, HY, HZ, F, o, reach, level, M) {
    const fore = L.point <= FREE_POINTS;
    const s = L.side;
    const grab = M.grab && fore && ((M.gx - HX) * F[o + 9] + (M.gy - HY) * F[o + 10] + (M.gz - HZ) * F[o + 11]) * s > -0.5;
    const feel = L.point === 2 && !grab ? M.feel : 0;
    const fl = M.flinch[L.point];
    const want = grab ? 1 : Math.max(fore ? M.raise : 0, feel, fl > 0.3 ? 1 : 0);
    L.r += (want - L.r) * (dt > 0 ? 1 - Math.exp(-dt * (want > L.r ? 5 + 3 * hash(L.seed) + 6 * fl : 6)) : 0);
    if (!L.free) {
      if (L.r < 0.16 || !L.placed || dt <= 0) return 0;
      L.free = true;
      L.qx = L.fx - HX;
      L.qy = L.fy - HY;
      L.qz = L.fz - HZ;
      L.vx = F[o + 6] * 1.5;
      L.vy = F[o + 7] * 1.5;
      L.vz = F[o + 8] * 1.5;
      L.step = -1;
    } else if (L.r < 0.1 && want < 0.1) {
      // down again
      L.free = false;
      const ox = reach * 0.46 * s;
      const dn = this.hug * 0.92 + reach * 0.12;
      this._probeSurface(L, level, HX, HY, HZ, HX + F[o + 9] * ox - F[o + 6] * dn, HY + F[o + 10] * ox - F[o + 7] * dn, HZ + F[o + 11] * ox - F[o + 8] * dn, F[o + 6], F[o + 7], F[o + 8], reach);
      L.ox = L.fx;
      L.oy = L.fy;
      L.oz = L.fz;
      L.step = 0;
      L.dur = 0.34;
      L.feels = 0;
      L.lastCyc = Math.floor(this.cycle - L.phi);
      return 0;
    }
    const ux = F[o + 6];
    const uy = F[o + 7];
    const uz = F[o + 8];
    const rx = F[o + 9] * s; // away from the body
    const ry = F[o + 10] * s;
    const rz = F[o + 11] * s;
    let dx = M.aimX - HX;
    let dy = M.aimY - HY;
    let dz = M.aimZ - HZ;
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= dl;
    dy /= dl;
    dz /= dl;
    const t = this.t;
    const a = L.seed * 2.1;
    let gx;
    let gy;
    let gz;
    let w = 7;
    if (grab) {
      // round the thing, one claw above and one below
      const k = 0.42 * (L.seed % 4 < 2 ? 1 : -1);
      gx = M.gx - HX + ux * k + rx * 0.25;
      gy = M.gy - HY + uy * k + ry * 0.25;
      gz = M.gz - HZ + uz * k + rz * 0.25;
      w = 13;
      L.cx = M.gx - HX - L.qx;
      L.cy = M.gy - HY - L.qy;
      L.cz = M.gz - HZ - L.qz;
    } else {
      // open: half way to you, high and wide, each one moving by itself
      const m1 = Math.sin(t * 1.7 + a);
      const m2 = Math.sin(t * 2.6 + a * 1.9);
      const f = reach * (0.5 + 0.07 * m1);
      const up = reach * (0.36 - 0.06 * L.point + 0.06 * m2);
      const wd = reach * (0.3 + 0.05 * Math.sin(t * 1.2 + a * 0.7));
      gx = dx * f + ux * up + rx * wd;
      gy = dy * f + uy * up + ry * wd;
      gz = dz * f + uz * up + rz * wd;
      L.cx = dx + (rx * 0.5 - ux * 0.35) * (0.7 + 0.5 * m2);
      L.cy = dy + (ry * 0.5 - uy * 0.35) * (0.7 + 0.5 * m2);
      L.cz = dz + (rz * 0.5 - uz * 0.35) * (0.7 + 0.5 * m2);
      const k = M.reach;
      if (k > 0.02) {
        // the blow: they shut on the place you are standing in
        const r = Math.min(reach * 0.98, dl);
        gx += (dx * r + rx * reach * 0.05 - gx) * k;
        gy += (dy * r + ry * reach * 0.05 - gy) * k;
        gz += (dz * r + rz * reach * 0.05 - gz) * k;
        L.cx += (dx - rx * 0.6 - L.cx) * k;
        L.cy += (dy - ry * 0.6 - L.cy) * k;
        L.cz += (dz - rz * 0.6 - L.cz) * k;
        w += 24 * k;
      }
      if (feel > 0.02 && feel >= M.raise) {
        // hanging over you: a leg comes down out of the dark, slowly, and feels about for you
        const r = Math.min(reach * (0.3 + 0.66 * feel), dl - 2);
        const c = reach * 0.13 * feel;
        const c1 = Math.cos(t * 0.8 + a) * c;
        const c2 = Math.sin(t * 1.1 + a) * c;
        gx = dx * r + rx * (0.25 + c1) + F[o + 3] * c2;
        gy = dy * r + ry * (0.25 + c1) + F[o + 4] * c2;
        gz = dz * r + rz * (0.25 + c1) + F[o + 5] * c2;
        w = 3.2;
        L.cx = dx + rx * 0.5 * Math.sin(t * 2.1 + a);
        L.cy = dy + ry * 0.5 * Math.sin(t * 2.1 + a);
        L.cz = dz + rz * 0.5 * Math.sin(t * 2.1 + a);
      }
      if (M.clench > 0.05) {
        // the last moment before it: they tremble
        const q = M.clench * reach * 0.006 * Math.sin(t * 67 + a);
        gx += ux * q;
        gy += uy * q;
        gz += uz * q;
      }
      if (fl > 0.3) {
        // hurt: curled against the body
        gx = rx * reach * 0.3 + ux * reach * 0.16;
        gy = ry * reach * 0.3 + uy * reach * 0.16;
        gz = rz * reach * 0.3 + uz * reach * 0.16;
        L.cx = -rx - ux * 0.4;
        L.cy = -ry - uy * 0.4;
        L.cz = -rz - uz * 0.4;
        w = 16;
      }
    }
    const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (gl > reach) {
      gx *= reach / gl;
      gy *= reach / gl;
      gz *= reach / gl;
    }
    const n = dt > 0 ? Math.max(1, Math.ceil(dt / 0.012)) : 0;
    const h = n ? dt / n : 0;
    for (let i = 0; i < n; i++) {
      L.vx += (w * w * (gx - L.qx) - 1.35 * w * L.vx) * h;
      L.vy += (w * w * (gy - L.qy) - 1.35 * w * L.vy) * h;
      L.vz += (w * w * (gz - L.qz) - 1.35 * w * L.vz) * h;
      L.qx += L.vx * h;
      L.qy += L.vy * h;
      L.qz += L.vz * h;
    }
    L.fx = HX + L.qx;
    L.fy = HY + L.qy;
    L.fz = HZ + L.qz;
    L.nx = L.ny = L.nz = 0;
    return 1;
  }

  /**
   * Surface foothold near (ix,iy,iz): a ray from the hip toward it against the level's structural solids; when there is no stone (or only the
   * edge-on side of something), it feels for the best other place in reach (SEEK). None at all: L.air.
   */
  _probeSurface(L, level, HX, HY, HZ, ix, iy, iz, ux, uy, uz, reach) {
    L.tx = ix;
    L.ty = iy;
    L.tz = iz;
    L.nx = ux;
    L.ny = uy;
    L.nz = uz;
    L.air = false;
    if (!level || typeof level.querySolids !== 'function') return;
    const B = this._hit;
    const list = level.querySolids(HX - reach * 1.25, HY - reach * 1.25, HZ - reach * 1.25, HX + reach * 1.25, HY + reach * 1.25, HZ + reach * 1.25, this.solids);
    if (this._ray(list, HX, HY, HZ, ix, iy, iz, reach) && B.nx * ux + B.ny * uy + B.nz * uz > 0.35) {
      this._take(L);
      return;
    }
    // its own frame: out to the side, forward
    let sx = ix - HX;
    let sy = iy - HY;
    let sz = iz - HZ;
    const d = sx * ux + sy * uy + sz * uz;
    sx -= ux * d;
    sy -= uy * d;
    sz -= uz * d;
    const l = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
    sx /= l;
    sy /= l;
    sz /= l;
    const wx = uy * sz - uz * sy;
    const wy = uz * sx - ux * sz;
    const wz = ux * sy - uy * sx;
    let best = Infinity;
    for (let i = -1; i < SEEK.length; i++) {
      const q = i < 0 ? null : SEEK[i];
      const a = q ? q[0] * reach : 0;
      const b = q ? q[1] * reach : 0;
      const c = q ? q[2] * reach : 0;
      if (!this._ray(list, HX, HY, HZ, ix + sx * a - ux * b + wx * c, iy + sy * a - uy * b + wy * c, iz + sz * a - uz * b + wz * c, reach)) continue;
      const face = B.nx * ux + B.ny * uy + B.nz * uz;
      const cost = Math.sqrt((B.x - ix) * (B.x - ix) + (B.y - iy) * (B.y - iy) + (B.z - iz) * (B.z - iz)) + reach * 0.3 * (1 - face);
      if (cost < best) {
        best = cost;
        this._take(L);
      }
    }
    if (best === Infinity) L.air = true;
  }

  _take(L) {
    const B = this._hit;
    L.tx = B.x;
    L.ty = B.y;
    L.tz = B.z;
    L.nx = B.nx;
    L.ny = B.ny;
    L.nz = B.nz;
  }

  /** From the hip through a place, as far as the leg reaches; the stone it meets into this._hit. */
  _ray(list, HX, HY, HZ, ix, iy, iz, reach) {
    let dx = ix - HX;
    let dy = iy - HY;
    let dz = iz - HZ;
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= dl;
    dy /= dl;
    dz /= dl;
    let best = Math.min(reach * 1.25, dl * 1.5 + 1);
    let on = null;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.active === false || b.kind === 'grate' || b.kind === 'crumble') continue;
      const h = castBox(HX, HY, HZ, dx, dy, dz, b, best);
      if (h >= 0 && h < best) {
        best = h;
        on = b;
      }
    }
    if (!on || best < 0.05) return false; // (a hip inside the stone has no hold)
    const B = this._hit;
    const x = HX + dx * best;
    const y = HY + dy * best;
    const z = HZ + dz * best;
    B.x = x - dx * 0.05;
    B.y = y - dy * 0.05;
    B.z = z - dz * 0.05;
    // the face the ray came in through
    B.nx = B.ny = B.nz = 0;
    let m = Infinity;
    if (dx > 0 && Math.abs(x - on.minX) < m) {
      m = Math.abs(x - on.minX);
      B.nx = -1;
    } else if (dx < 0 && Math.abs(x - on.maxX) < m) {
      m = Math.abs(x - on.maxX);
      B.nx = 1;
    }
    const ey = Math.abs(y - (dy > 0 ? on.minY : on.maxY));
    if (dy && ey < m) {
      m = ey;
      B.nx = 0;
      B.ny = dy > 0 ? -1 : 1;
    }
    const ez = Math.abs(z - (dz > 0 ? on.minZ : on.maxZ));
    if (dz && ez < m) {
      B.nx = B.ny = 0;
      B.nz = dz > 0 ? -1 : 1;
    }
    return true;
  }
}
MasonLegs.prototype.hug = 3.2;

/** Entry distance of the ray (o, d) into box b within [0, maxT], -1 when it misses (0 when the origin is inside). */
export function castBox(ox, oy, oz, dx, dy, dz, b, maxT) {
  let t0 = 0;
  let t1 = maxT;
  if (Math.abs(dx) < 1e-9) {
    if (ox < b.minX || ox > b.maxX) return -1;
  } else {
    let a = (b.minX - ox) / dx;
    let c = (b.maxX - ox) / dx;
    if (a > c) {
      const tmp = a;
      a = c;
      c = tmp;
    }
    if (a > t0) t0 = a;
    if (c < t1) t1 = c;
    if (t0 > t1) return -1;
  }
  if (Math.abs(dy) < 1e-9) {
    if (oy < b.minY || oy > b.maxY) return -1;
  } else {
    let a = (b.minY - oy) / dy;
    let c = (b.maxY - oy) / dy;
    if (a > c) {
      const tmp = a;
      a = c;
      c = tmp;
    }
    if (a > t0) t0 = a;
    if (c < t1) t1 = c;
    if (t0 > t1) return -1;
  }
  if (Math.abs(dz) < 1e-9) {
    if (oz < b.minZ || oz > b.maxZ) return -1;
  } else {
    let a = (b.minZ - oz) / dz;
    let c = (b.maxZ - oz) / dz;
    if (a > c) {
      const tmp = a;
      a = c;
      c = tmp;
    }
    if (a > t0) t0 = a;
    if (c < t1) t1 = c;
    if (t0 > t1) return -1;
  }
  return t0;
}
