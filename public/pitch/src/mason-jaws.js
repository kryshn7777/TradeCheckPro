/**
 * PITCH - mason-jaws.js: two more mandibles for the Mason, smaller than the tusks at its cheeks. They come up through its chin from below, one through each half
 * of the broken jaw, and close before its mouth. Nothing new is loaded: they are grown from its own tusks (their horn, their bake, their wear), and become part
 * of its skin: same mesh, same material, no draw call more. Each has two joints (mason-fear.js moves them).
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
        const more = parts.reduce((a, q) => a + q.verts.length, 0);
        geo = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(src.attributes)) {
          const w = a.itemSize;
          const T = name === 'position' ? Float32Array : (a.isInterleavedBufferAttribute ? a.data.array : a.array).constructor;
          const o = new THREE.BufferAttribute(new T((n + more) * w), w, name === 'position' ? false : a.normalized);
          for (let v = 0; v < n; v++) for (let k = 0; k < w; k++) o.setComponent(v, k, a.getComponent(v, k));
          let c = n;
          for (const q of parts) for (const v of q.verts) (() => { for (let k = 0; k < w; k++) o.setComponent(c, k, a.getComponent(v, k)); c++; })();
          geo.setAttribute(name, o);
        }
        const ix = [];
        for (let i = 0; i < src.index.count; i++) ix.push(src.index.getX(i));
        let c = n;
        const A = geo.attributes;
        for (const q of parts) {
          const un = old.boneInverses[q.tusk];
          for (let k = 0; k < q.verts.length; k++) {
            const v = c + k;
            E.fromBufferAttribute(src.attributes.position, q.verts[k]).applyMatrix4(un); // in the tusk's own frame, root at 0
            const t = Math.min(1, Math.max(0, -E.z / 4.8));
            // (a little thicker for its length than the big ones)
            const line = [q.s * 1.62 * Math.sin(Math.min(1, t * 1.5) * 1.57) * (1 - 0.35 * Math.max(0, t - 0.6) * 2.5), -1.2 * t * t, E.z];
            E.set(line[0] + (E.x - line[0]) * P.thick, line[1] + (E.y - line[1]) * P.thick, E.z).multiplyScalar(P.size).applyMatrix4(q.turn).add(q.root).applyMatrix4(pack);
            A.position.setXYZ(v, E.x, E.y, E.z);
            E.fromBufferAttribute(src.attributes.normal, q.verts[k]).transformDirection(q.turn);
            A.normal.setXYZ(v, E.x, E.y, E.z);
            const u = Math.min(1, Math.max(0, (t - P.joint + 0.09) / 0.18));
            A.skinIndex.setXYZW(v, q.made[0].i, q.made[1].i, 0, 0);
            A.skinWeight.setXYZW(v, 1 - u, u, 0, 0);
          }
          for (const i of q.tris) ix.push(c + i);
          c += q.verts.length;
        }
        geo.setIndex(new THREE.BufferAttribute(n + more > 65535 ? new Uint32Array(ix) : new Uint16Array(ix), 1));
        geo.userData = src.userData;
      }
      done.set(src, geo);
    }
    m.geometry = geo;
    m.bind(skeleton, m.bindMatrix);
  }
  return { unit, bones: sides.flatMap((q) => q.made.map((k) => k.b)) };
}
