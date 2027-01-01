/** PITCH - note.js: the sheet of paper in the Lost Camp. What it says: places.js, NOTE (also shown as text while you look at it). */
import * as THREE from 'three';
import { NOTE } from './places.js';

const WIDE = 0.26; // m (a little larger than life: it has to be read)
const LONG = 0.368;
/** where it lies, once the camp is there */
export const where = { at: null };

/** on: [what, x, y, z, turned how far]: the stool it lies on */
export function sheet([, x, y, z, a], renderer) {
  const g = new THREE.PlaneGeometry(WIDE, LONG, 12, 16);
  const p = g.attributes.position;
  // not flat: folded twice, and its corners come up
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [(p.getX(i) / WIDE) * 2, (p.getY(i) / LONG) * 2];
    p.setZ(i, 0.004 + 0.005 * Math.abs(u) + 0.006 * Math.abs(v) + 0.016 * Math.max(0, u * v) ** 3 + 0.002 * Math.sin(u * 5 + v * 3));
  }
  g.computeVertexNormals();
  const map = new THREE.TextureLoader().load('assets/note.webp', (t) => renderer?.initTexture(t));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, color: new THREE.Color(0.62, 0.6, 0.56), roughness: 0.93, metalness: 0, side: THREE.DoubleSide }));
  m.rotation.set(-Math.PI / 2, 0, a + 0.3);
  m.position.set(x, y + 0.447, z);
  m.receiveShadow = true;
  m.userData.keep = true;
  m.name = 'note';
  where.at = m.position;
  return m;
}

/** are you looking at it? */
export function reads(eye, dir, cave) {
  const q = where.at;
  if (!q) return false;
  const [dx, dy, dz] = [q.x - eye.x, q.y - eye.y, q.z - eye.z];
  const l = Math.hypot(dx, dy, dz);
  return l < 2.1 && (dx * dir.x + dy * dir.y + dz * dir.z) / l > 0.86 && !cave.blocked(eye.x, eye.y, eye.z, q.x, q.y + 0.12, q.z);
}
export const says = NOTE.text.join('<br>');
