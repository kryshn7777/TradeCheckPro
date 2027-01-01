/**
 * PITCH - mason-jaws.js: spikes on the Mason's tusks, and two more mandibles, smaller than those at its cheeks. They come up through its chin from below, one through
 * each half of the broken jaw, and close before its mouth. Nothing new is loaded: all of it is grown from its own tusks (their horn, their bake, their wear), and becomes
 * part of its skin: same mesh, same material, no draw call more. Each of the small ones has two joints (mason-fear.js moves them).
 */
import * as THREE from 'three';

/** in the head's frame (x right, y up, z back; metres before SIZE): where a root sits, how big, how it lies; where the second joint is (share of the length) */
export const PALP = { root: [0.56, -1.0, -1.0], size: 0.56, roll: -58, lift: 27, toe: -13, joint: 0.42, thick: 1.5 };
export const PALPS = ['palp_R_0', 'palp_R_1', 'palp_L_0', 'palp_L_1'];
const D = Math.PI / 180;

/** every vertex of `geo` that hangs on bone `j` (all of it: a tusk is stiff), and the faces between them */
function pick(geo, j) {
  const { skinIndex: I, skinWeight: W } = geo.attributes;
  const map = new Map();
  for (let v = 0; v < I.count; v++) for (let k = 0; k < 4; k++) if (I.getComponent(v, k) === j && W.getComponent(v, k) > 0.6) map.set(v, map.size);
  const tris = [];
  const ix = geo.index;
  for (let i = 0; i < ix.count; i += 3) {
    const t = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)];
    if (t.every((v) => map.has(v))) tris.push(...t.map((v) => map.get(v)));
  }
  return { verts: [...map.keys()], tris };
}

/**
 * Some fingertips of the model hang on the finger next to them (the index's last joint on the thumb): nobody sees it while a hand hardly moves, everybody when it
 * counts. A piece of a finger that is not joined to the rest of it goes to the finger it is joined to. Returns how many corners were wrong.
 */
export function mendFingers(g) {
  let wrong = 0;
  const done = new Set();
  g.scene.traverse((m) => {
    if (!m.isSkinnedMesh || done.has(m.geometry)) return;
    done.add(m.geometry);
    const bones = m.skeleton.bones.map((b) => b.userData.name || b.name);
    const P = m.geometry.attributes.position;
    const { skinIndex: I, skinWeight: W } = m.geometry.attributes;
    // corners in the same place are one (the picture on the skin has seams, the skin has none)
    const key = new Map();
    const node = [];
    const at = new Int32Array(P.count).fill(-1);
    for (let c = 0; c < P.count; c++) {
      let b = 0;
      for (let k = 1; k < 4; k++) if (W.getComponent(c, k) > W.getComponent(c, b)) b = k;
      const f = /^arm_(\d)_f(\d)[ab]$/.exec(bones[I.getComponent(c, b)]);
      if (!f) continue;
      const k = [P.getX(c), P.getY(c), P.getZ(c)].map((x) => x.toFixed(5)).join();
      if (!key.has(k)) key.set(k, node.push({ of: f[1] + f[2], hand: f[1], near: new Set(), all: [], part: -1 }) - 1);
      at[c] = key.get(k);
      node[at[c]].all.push(c);
    }
    const ix = m.geometry.index;
    for (let i = 0; i < ix.count; i += 3)
      for (let k = 0; k < 3; k++) {
        const a = at[ix.getX(i + k)];
        const b = at[ix.getX(i + ((k + 1) % 3))];
        if (a >= 0 && b >= 0 && a !== b) node[a].near.add(b), node[b].near.add(a);
      }
    // what hangs together of each finger
    const parts = [];
    node.forEach((n, i) => {
      if (n.part >= 0) return;
      const p = { of: n.of, hand: n.hand, list: [i], by: {} };
      n.part = parts.push(p) - 1;
      for (let k = 0; k < p.list.length; k++)
        for (const j of node[p.list[k]].near) {
          const o = node[j];
          if (o.of !== n.of) p.by[o.of] = (p.by[o.of] || 0) + 1;
          else if (o.part < 0) (o.part = n.part), p.list.push(j);
        }
    });
    for (const p of parts) {
      const most = Math.max(...parts.filter((q) => q.of === p.of).map((q) => q.list.length));
      const to = Object.entries(p.by).filter(([k]) => k[0] === p.hand).sort((a, b) => b[1] - a[1])[0];
      if (p.list.length === most || !to) continue;
      let bone = bones.indexOf(`arm_${p.hand}_f${to[0][1]}b`);
      if (bone < 0) bone = bones.indexOf(`arm_${p.hand}_f${to[0][1]}a`);
      for (const i of p.list)
        for (const c of node[i].all) {
          I.setXYZW(c, bone, 0, 0, 0);
          W.setXYZW(c, 1, 0, 0, 0);
          wrong++;
        }
    }
    I.needsUpdate = W.needsUpdate = true;
  });
  return wrong;
}

/** a geometry with more corners: copies of its corners `from` (the caller moves them), and the faces `tris` between those (0: the first copy) */
function widen(src, from, tris) {
  const n = src.attributes.position.count;
  const geo = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(src.attributes)) {
    const w = a.itemSize;
    const T = name === 'position' ? Float32Array : (a.isInterleavedBufferAttribute ? a.data.array : a.array).constructor;
    const o = new THREE.BufferAttribute(new T((n + from.length) * w), w, name === 'position' ? false : a.normalized);
    for (let v = 0; v < n + from.length; v++) for (let k = 0; k < w; k++) o.setComponent(v, k, a.getComponent(v < n ? v : from[v - n], k));
    geo.setAttribute(name, o);
  }
  const ix = [];
  for (let i = 0; i < src.index.count; i++) ix.push(src.index.getX(i));
  for (const i of tris) ix.push(n + i);
  geo.setIndex(new THREE.BufferAttribute(n + from.length > 65535 ? new Uint32Array(ix) : new Uint16Array(ix), 1));
  geo.userData = src.userData;
  return geo;
}

/** the middle line of a tusk in its own frame, its root at 0 (t: 0..1 from there to the point; s: 1 the right one, -1 the left) */
const middle = (s, t) => [s * 1.62 * Math.sin(Math.min(1, t * 1.5) * 1.57) * (1 - 0.35 * Math.max(0, t - 0.6) * 2.5), -1.2 * t * t, -4.8 * t];
/** ... and where it really runs (measured on the model, every tenth of it: x, y) */
const HORN = [[0.3, 0], [0.75, -0.06], [1.07, -0.19], [1.25, -0.35], [1.36, -0.53], [1.37, -0.72], [1.33, -0.89], [1.23, -1.04], [1.07, -1.12], [0.9, -1.16], [0.7, -1.21]];
const horn = (s, t) => {
  const i = Math.min(9, Math.floor(t * 10));
  const k = t * 10 - i;
  return [0, 1].map((a) => (a ? 1 : s) * (HORN[i][a] + (HORN[i + 1][a] - HORN[i][a]) * k)).concat(-4.8 * t);
};
/** what grows on it: where (t), which way round (degrees: 0 in towards the other tusk, 90 up, 180 out), how long (m, before SIZE), how far it leans (to the point, -: back to the root) */
export const SPIKES = [
  [0.2, -8, 0.5, 0.25], [0.3, 6, 0.74, 0.35], [0.39, -5, 0.46, 0.4], [0.48, 4, 0.7, 0.45], [0.57, -6, 0.42, 0.5], [0.66, 5, 0.56, 0.6], [0.75, -3, 0.34, 0.7], [0.83, 4, 0.3, 0.8],
  [0.25, -48, 0.34, -0.4], [0.42, -55, 0.4, -0.5], [0.6, -50, 0.3, -0.5], [0.24, 72, 0.3, 0.5], [0.36, 110, 0.44, 0.7], [0.5, 84, 0.32, 0.6], [0.31, 168, 0.36, 0.8], [0.45, 200, 0.28, 0.9], [0.63, 128, 0.26, 0.9],
];

/** spikes on both tusks: before growPalps (the small ones are grown from these, and have them too) */
export function growSpikes(g) {
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const hit = V();
  const skins = [];
  g.scene.traverse((o) => o.isSkinnedMesh && skins.push(o));
  const most = Math.max(...skins.map((m) => m.geometry.index.count));
  const done = new Map();
  for (const m of skins) {
    const src = m.geometry;
    if (!done.has(src)) {
      const names = m.skeleton.bones.map((b) => b.userData.name || b.name);
      const P = src.attributes.position;
      const few = src.index.count < most / 2;
      const [sides, rings] = few ? [3, 1] : [6, 3];
      const from = [];
      const tris = [];
      const put = [];
      for (const s of [1, -1]) {
        const j = names.indexOf(s > 0 ? 'tusk_R' : 'tusk_L');
        const { verts, tris: faces } = pick(src, j);
        if (!verts.length) continue;
        const un = m.skeleton.boneInverses[j];
        const pack = un.clone().invert();
        const at = verts.map((v) => V().fromBufferAttribute(P, v).applyMatrix4(un));
        const nearest = (p) => at.reduce((a, q, i) => ((q = q.distanceToSquared(p)) < a[0] ? [q, i] : a), [1e9, 0])[1];
        SPIKES.forEach(([t, round, long, lean], n) => {
          const c = V(...horn(s, t));
          const fwd = V(...horn(s, t + 0.06)).sub(V(...horn(s, t - 0.06))).normalize();
          const inn = V(-s, 0, 0).addScaledVector(fwd, s * fwd.x).normalize();
          const top = V(0, 1, 0).addScaledVector(fwd, -fwd.y).addScaledVector(inn, -inn.y).normalize();
          const a = round * D;
          const out = inn.clone().multiplyScalar(Math.cos(a)).addScaledVector(top, Math.sin(a));
          // where the horn's skin is on that side (if its middle is not quite there, the nearest of it)
          const ray = new THREE.Ray(c.clone().addScaledVector(out, 2), out.clone().negate());
          let r = -1;
          for (let i = 0; i < faces.length; i += 3) if (ray.intersectTriangle(at[faces[i]], at[faces[i + 1]], at[faces[i + 2]], false, hit)) r = Math.max(r, 2 - hit.distanceTo(ray.origin));
          if (r < 0) {
            r = 0.2;
            c.copy(at[nearest(c.clone().addScaledVector(out, 0.3))]).addScaledVector(out, -r);
          }
          const across = fwd.clone().cross(out);
          const b = long * 0.18;
          const first = from.length;
          for (let i = 0; i <= rings; i++) {
            const k = i / rings;
            // it leaves straight and bends over
            const mid = c.clone().addScaledVector(out, r - b * 0.9 + long * k * (1 - 0.18 * Math.abs(lean) * k)).addScaledVector(fwd, lean * long * 0.62 * k * k);
            const along = out.clone().addScaledVector(fwd, lean * 1.1 * k).normalize();
            const w1 = fwd.clone().addScaledVector(along, -fwd.dot(along)).normalize();
            for (let q = 0; q < (i < rings ? sides : 1); q++) {
              const f = (q / sides) * 2 * Math.PI + n;
              const o = w1.clone().multiplyScalar(Math.cos(f) * 1.35).addScaledVector(across, Math.sin(f) * 0.8);
              const p = mid.clone().addScaledVector(o, i < rings ? b * (1 - k) ** 0.8 : 0);
              // (its skin is that of the horn it grows from, a little further on with every ring)
              from.push(verts[nearest(c.clone().addScaledVector(out, r).addScaledVector(fwd, k * 0.5).addScaledVector(o, 0.1))]);
              put.push([p.applyMatrix4(pack), (i < rings ? o.normalize().addScaledVector(along, 0.35) : along.clone()).normalize()]);
            }
          }
          for (let i = 0; i < rings; i++)
            for (let q = 0; q < sides; q++) {
              const [x, y] = [first + i * sides + q, first + i * sides + ((q + 1) % sides)];
              const [u, w] = i < rings - 1 ? [x + sides, y + sides] : [first + rings * sides, first + rings * sides];
              const T = u === w ? [[x, y, u]] : [[x, y, u], [y, w, u]];
              for (const q of T) tris.push(...q);
            }
        });
      }
      const geo = from.length ? widen(src, from, tris) : src;
      const n = P.count;
      put.forEach(([p, q], i) => (geo.attributes.position.setXYZ(n + i, p.x, p.y, p.z), geo.attributes.normal.setXYZ(n + i, q.x, q.y, q.z)));
      // (the faces look outwards)
      const ix = geo.index;
      const A = V();
      const [B, C] = [V(), V()];
      for (let i = src.index.count; i < ix.count; i += 3) {
        const [x, y, z] = [0, 1, 2].map((k) => ix.getX(i + k));
        A.fromBufferAttribute(geo.attributes.position, x);
        B.fromBufferAttribute(geo.attributes.position, y).sub(A);
        C.fromBufferAttribute(geo.attributes.position, z).sub(A);
        if (B.cross(C).dot(A.fromBufferAttribute(geo.attributes.normal, x)) < 0) ix.setX(i + 1, z), ix.setX(i + 2, y);
      }
      done.set(src, geo);
    }
    m.geometry = done.get(src);
  }
}

/** g: the loaded model, before anything is built from it */
export function growPalps(g) {
  const skins = [];
  const bones = {};
  g.scene.traverse((o) => {
    if (o.isSkinnedMesh) skins.push(o);
    if (o.isBone) bones[o.userData.name || o.name] = o;
  });
  const old = skins[0].skeleton;
  const at = (n) => old.bones.indexOf(bones[n]);
  // (positions are packed: the head's own inverse matrix unpacks them into the head's frame)
  const head = old.boneInverses[at('crown')];
  const unit = Math.hypot(...head.elements.slice(0, 3));
  const pack = head.clone().invert();
  const list = old.bones.slice();
  const inv = old.boneInverses.slice();
  const P = PALP;
  const E = new THREE.Vector3();
  const sides = [1, -1].map((s) => {
    const tusk = at(s > 0 ? 'tusk_R' : 'tusk_L');
    const jaw = bones[s > 0 ? 'portal_hinge_1' : 'portal_hinge_0'];
    const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(P.lift * D, s * P.toe * D, 0, 'XYZ')).multiply(new THREE.Matrix4().makeRotationZ(s * P.roll * D));
    const root = new THREE.Vector3(s * P.root[0], P.root[1], P.root[2]);
    // the joints, along the tusk's own middle line (measured: tools/abyssal-tether-3d, tusk at z -2)
    const mid = new THREE.Vector3(s * 1.4, -0.3, -2).multiplyScalar(P.size).applyMatrix4(turn);
    const made = [root, root.clone().add(mid)].map((p, k) => {
      const b = new THREE.Bone();
      b.name = PALPS[(s > 0 ? 0 : 2) + k];
      b.userData.name = b.name;
      const i = list.push(b) - 1;
      inv.push(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z).multiply(head));
      return { b, i, p };
    });
    // (the jaw's own place in the head's frame: every bone rests unturned)
    const j = new THREE.Vector3().setFromMatrixPosition(old.boneInverses[old.bones.indexOf(jaw)].clone().invert().premultiply(head));
    made[0].b.position.copy(root).sub(j);
    made[1].b.position.copy(mid);
    jaw.add(made[0].b);
    made[0].b.add(made[1].b);
    return { s, tusk, turn, root, made };
  });
  const skeleton = new THREE.Skeleton(list, inv);
  const done = new Map();
  for (const m of skins) {
    let geo = done.get(m.geometry);
    if (!geo) {
      const src = m.geometry;
      const parts = sides.map((q) => ({ ...q, ...pick(src, q.tusk) })).filter((q) => q.tris.length);
      geo = src;
      if (parts.length) {
        const n = src.attributes.position.count;
        const tris = [];
        let c = 0;
        for (const q of parts) {
          for (const i of q.tris) tris.push(c + i);
          c += q.verts.length;
        }
        geo = widen(src, parts.flatMap((q) => q.verts), tris);
        c = n;
        const A = geo.attributes;
        for (const q of parts) {
          const un = old.boneInverses[q.tusk];
          for (let k = 0; k < q.verts.length; k++) {
            const v = c + k;
            E.fromBufferAttribute(src.attributes.position, q.verts[k]).applyMatrix4(un); // in the tusk's own frame, root at 0
            const t = Math.min(1, Math.max(0, -E.z / 4.8));
            // (a little thicker for its length than the big ones)
            const line = middle(q.s, t);
            E.set(line[0] + (E.x - line[0]) * P.thick, line[1] + (E.y - line[1]) * P.thick, E.z).multiplyScalar(P.size).applyMatrix4(q.turn).add(q.root).applyMatrix4(pack);
            A.position.setXYZ(v, E.x, E.y, E.z);
            E.fromBufferAttribute(src.attributes.normal, q.verts[k]).transformDirection(q.turn);
            A.normal.setXYZ(v, E.x, E.y, E.z);
            const u = Math.min(1, Math.max(0, (t - P.joint + 0.09) / 0.18));
            A.skinIndex.setXYZW(v, q.made[0].i, q.made[1].i, 0, 0);
            A.skinWeight.setXYZW(v, 1 - u, u, 0, 0);
          }
          c += q.verts.length;
        }
      }
      done.set(src, geo);
    }
    m.geometry = geo;
    m.bind(skeleton, m.bindMatrix);
  }
  return { unit, bones: sides.flatMap((q) => q.made.map((k) => k.b)) };
}
