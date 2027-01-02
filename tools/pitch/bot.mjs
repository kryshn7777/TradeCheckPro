/**
 * A robot that goes down the whole cave with the real player: it walks, throws the hook, lets out rope, swings, climbs. It proves that the way
 * is there and that a fall is survivable where it should be. node bot.mjs [v] [from room]
 */
import { fileURLToPath } from 'node:url';
import { Player, P } from '../../public/pitch/src/player.js';
import { loadCave, loadNav } from './node-cave.mjs';

/** yields the wishes for the next frame of 1/60 s; whoever runs it moves the player (also in the page: it uses nothing but its arguments) */
export function* robot(c, way, p, P, { from = 0, minutes = 25, log = () => {} } = {}) {
  const W = [];
  for (let i = 0; i < way.length; i += 3) W.push([way[i], way[i + 1], way[i + 2]]);
  W.push([c.goal[0], c.goal[1] + 0.9, c.goal[2]]);
  const g0 = from ? c.rooms[from].guide[0] : c.spawn;
  p.place(g0[0], g0[1] + 0.3, g0[2]);
  let k = 0;
  if (from) k = W.reduce((b, w, i) => (Math.hypot(w[0] - g0[0], w[1] - g0[1], w[2] - g0[2]) < Math.hypot(W[b][0] - g0[0], W[b][1] - g0[1], W[b][2] - g0[2]) ? i : b), 0);
  const i = { fx: 0, fz: 0 };
  const R = { ok: false, deaths: 0, hurts: 0, hooks: 0, hard: 0, pulled: 0, t: 0, rooms: {}, stuck: [], minHealth: 100 };
  let seen = 0; // time since progress
  let cool = 0;
  let safe = { x: p.x, y: p.y, z: p.z, k };
  const dist = (w) => Math.hypot(w[0] - p.x, w[1] - p.y - 0.9, w[2] - p.z);
  const clear = (w) => {
    const x = w[0] - p.x;
    const y = w[1] - p.y - 1.1;
    const z = w[2] - p.z;
    const l = Math.hypot(x, y, z);
    return l < 0.1 || c.ray(p.x, p.y + 1.1, p.z, x / l, y / l, z / l, l, 0.05) >= l;
  };
  /** the best place to hook: seen from here, above the way ahead */
  const anchor = (T, high, most = P.reach) => {
    let best = null;
    const back = Math.atan2(-(T[0] - p.x), -(T[2] - p.z));
    for (let a = 0; a < 16; a++)
      for (const e of [0.35, 0.7, 1.0, 1.25, 1.45]) {
        p.yaw = back + (a / 16) * Math.PI * 2;
        p.pitch = e;
        const h = p.aim();
        if (!h || h.d < 1.6 || h.d > most) continue;
        const up = h.y - p.y - 1;
        const s = Math.hypot(h.x - T[0], h.z - T[2]) * 1.2 + (high ? -Math.min(up, 12) * 0.5 : Math.abs(up - 4) * 0.25) + h.d * 0.05;
        if (up > 0.7 && (!best || s < best.s)) best = { s, yaw: p.yaw, pitch: e, up, need: h.need };
      }
    return best;
  };
  while (R.t < minutes * 60) {
    const dt = 1 / 60;
    R.t += dt;
    seen += dt;
    cool -= dt;
    // how far along the way
    for (let q = Math.min(W.length - 1, k + 7); q >= k; q--)
      if (dist(W[q]) < 1.7 && clear(W[q])) {
        if (q === W.length - 1) {
          R.ok = true;
          return R;
        }
        k = q + 1;
        seen = 0;
        break;
      }
    let t = k;
    while (t < Math.min(W.length - 1, k + 3) && clear(W[t + 1])) t++;
    const T = W[t];
    const dx = T[0] - p.x;
    const dz = T[2] - p.z;
    const flat = Math.hypot(dx, dz);
    const rise = T[1] - p.y - 0.9;
    Object.assign(i, { fx: 0, fz: 0, up: false, down: false, jump: false, crouch: false, grip: false, run: false });
    if (cool <= 0) {
      p.yaw = Math.atan2(-dx, -dz) + (seen > 4 ? Math.sin(R.t * 1.3) * 0.9 : 0);
      p.pitch = 0;
    }
    if (flat > 0.3) i.fx = Math.min(1, flat);
    // is there a drop right ahead?
    const n = Math.max(flat, 0.01);
    const ax = p.x + (dx / n) * Math.min(flat, 0.9);
    const az = p.z + (dz / n) * Math.min(flat, 0.9);
    const drop = c.ray(ax, p.y + 0.6, az, 0, -1, 0, 30, 0.1) - 0.6;
    const under = c.ray(p.x, p.y + 0.3, p.z, 0, -1, 0, 30, 0.1) - 0.3;
    if (p.rope) {
      if (p.ground && !(drop > 3.2 && rise < -2) && rise < 1.4 && p.rope.t > 0.5) p.letGo();
      else if (rise < -0.3) i.down = p.vy > -5.5;
      else if (rise > 0.5) i.up = true;
      if (p.rope && (P.ropeMax - p.rope.len < 0.4 || (seen > 6 && p.rope.t > 5))) {
        // at its end, or it hangs badly: a new hook from here
        const a = under < 3 ? null : anchor(T, rise > 0, P.near); // (hanging in the air there is no time to draw it)
        p.letGo();
        if (a) {
          p.yaw = a.yaw;
          p.pitch = a.pitch;
          p.fire(a.need);
          R.hooks++;
          R.pulled = Math.max(R.pulled, a.need);
          if (a.need > 0) R.hard++;
          cool = 0.45;
        }
      }
    } else if (!p.hook && cool <= 0) {
      const falls = !p.ground && p.vy < -6 && under > 2.5;
      if (falls || (p.ground && ((drop > 3.4 && rise < -1.5) || rise > 1.2 || seen > 5))) {
        const a = anchor(T, rise > 0, falls ? P.near : P.reach); // (no time to draw it, while falling)
        if (a) {
          p.yaw = a.yaw;
          p.pitch = a.pitch;
          p.fire(a.need);
          R.hooks++;
          R.pulled = Math.max(R.pulled, a.need);
          if (a.need > 0) R.hard++;
          R.t += a.need > 0 ? P.tap + P.draw * a.need : 0;
          cool = 0.45;
          if (seen > 5) seen = 3;
        }
      } else if (p.ground && seen > 1.2 && Math.sin(R.t * 9) > 0.98) i.jump = true;
    } else if (p.ground) i.fx = 0;
    // low places
    const head = c.dist(p.x - Math.sin(p.yaw) * 0.5, p.y + 1.45, p.z - Math.cos(p.yaw) * 0.5);
    if (head < 0.32 && p.ground) i.crouch = true;
    if (p.swim > 1) i.up = rise > 0;
    yield i;
    R.minHealth = Math.min(R.minHealth, p.health);
    for (const e of p.events) if (e.t === 'hurt') R.hurts++;
    const room = c.rooms[c.roomAt(p.x, p.y + 1, p.z)].id;
    if (!(room in R.rooms)) {
      R.rooms[room] = +R.t.toFixed(0);
      log(`${room} at ${R.t.toFixed(0)} s, ${(-p.y).toFixed(0)} m, health ${p.health.toFixed(0)}`);
    }
    if (p.ground && p.health > 0 && seen < 0.5) safe = { x: p.x, y: p.y, z: p.z, k };
    if (p.health <= 0 || seen > 45) {
      if (p.health > 0) {
        R.stuck.push([room, k, ...[p.x, p.y, p.z].map((v) => +v.toFixed(1)), 'to', ...T.map((v) => +v.toFixed(1))]);
        log(`stuck ${JSON.stringify(R.stuck.at(-1))} rope ${!!p.rope} ground ${p.ground} rise ${rise.toFixed(1)}`);
        // helped past it, so that the rest is tried too
        k = Math.min(W.length - 1, k + 2);
        p.place(W[k][0], W[k][1] - 0.6, W[k][2]);
        safe = { x: p.x, y: p.y, z: p.z, k };
      } else {
        R.deaths++;
        log(`dead in ${room} at ${[p.x, p.y, p.z].map((v) => v.toFixed(1))}`);
        p.place(safe.x, safe.y + 0.2, safe.z);
        k = safe.k;
      }
      p.health = 100;
      seen = 0;
      if (R.deaths + R.stuck.length > 14) return R;
    }
  }
  return R;
}

export function descend(c, way, { each = null, ...o } = {}) {
  const p = new Player(c);
  const r = robot(c, way, p, P, o);
  for (;;) {
    const s = r.next();
    if (s.done) return s.value;
    p.update(1 / 60, s.value);
    each?.(p, 1 / 60);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const c = loadCave();
  const t = performance.now();
  const r = descend(c, loadNav().way, { log: process.argv[2] ? console.log : undefined, from: +(process.argv[3] || 0) });
  console.log(JSON.stringify(r), `${((performance.now() - t) / 1000).toFixed(1)} s`);
}
