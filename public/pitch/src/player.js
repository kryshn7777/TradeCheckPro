/**
 * PITCH - player.js: a body in a cave: walk, crouch, jump, hold on to rock, hang on a rope that lies round corners, swing, fall and be hurt by it.
 * No three.js: plain numbers against the cave's distance field, so that the tests can play it.
 */
export const P = {
  r: 0.32, tall: 1.72, low: 1.0, eye: 0.14, walk: 3.3, run: 5.0, sneak: 1.5, jump: 4.7, g: 13.5, air: 5.5,
  near: 13, reach: 32, tap: 0.14, draw: 1.05, ropeMax: 36, up: 3.6, down: 5.2, swing: 7.5, hand: 1.18, grip: 0.8, climb: 1.75, breath: 9, fallFree: 10.5, fallHurt: 8.5,
};
const N = { x: 0, y: 0, z: 0 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class Player {
  constructor(cave) {
    this.cave = cave;
    this.x = this.y = this.z = 0; // the feet
    this.vx = this.vy = this.vz = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.h = P.tall;
    this.eyeY = 0;
    this.health = 100;
    this.hurt = 0;
    this.wind = P.breath; // how long the hands still hold
    this.ground = false;
    this.late = 0; // s of grace left after the feet lost the rock
    this.gn = { x: 0, y: 1, z: 0 };
    this.rope = null; // { pts: [hook, bend, ...] each {x,y,z}, len }
    this.hook = null; // on its way: { ox,oy,oz, dx,dy,dz, t, max, v, hit, back (it found nothing and is pulled in again) }
    this.power = null; // the launcher's trigger is held: 0..1, how hard it will throw
    this.hold = false;
    this.swim = 0;
    this.step = 0;
    this.sinceHurt = 99;
    this.events = []; // what happened in the last update, and what was done to it just before
    this.told = 0;
    this.calls = 0;
    this.hand = null; // in a headset: where the launcher is and points { x,y,z, dx,dy,dz }
  }

  emit(t, o) {
    this.events.push({ t, ...o });
  }

  place(x, y, z, yaw = this.yaw) {
    // stand on whatever is under this point
    const d = this.cave.ray(x, y + 0.6, z, 0, -1, 0, 9, 0.25);
    this.x = x;
    this.y = y + 0.6 - (d === Infinity ? 0.6 : d) - 0.25;
    this.z = z;
    this.vx = this.vy = this.vz = 0;
    this.yaw = yaw;
    this.pitch = 0;
    this.rope = this.hook = this.power = null;
    this.hold = false;
    this.wind = P.breath;
    for (let i = 0; i < 8; i++) this.collide(0);
    this.eyeY = this.y + this.h - P.eye;
  }

  look(dx, dy) {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - dy, -1.52, 1.52);
  }

  dir(o = {}) {
    const c = Math.cos(this.pitch);
    o.x = -Math.sin(this.yaw) * c;
    o.y = Math.sin(this.pitch);
    o.z = -Math.cos(this.yaw) * c;
    return o;
  }

  damage(n, why, dir) {
    if (this.health <= 0 || n <= 0) return;
    this.health = Math.max(0, this.health - n);
    this.hurt = Math.min(1, this.hurt + 0.35 + n / 60);
    this.sinceHurt = 0;
    this.emit('hurt', { n, why, dir });
    if (this.health <= 0) {
      this.rope = this.hook = this.power = null;
      this.emit('dead', { why });
    }
  }

  /** how far it throws (m), pulled so hard (0..1) */
  range(k = this.power ?? 0) {
    return P.near + (P.reach - P.near) * k;
  }

  /** what the hook would bite: { x, y, z, d, need: how hard one has to pull for it, 0..1 } or null */
  aim() {
    const h = this.hand;
    const d = h ? { x: h.dx, y: h.dy, z: h.dz } : this.dir();
    const [x, y, z] = h ? [h.x, h.y, h.z] : [this.x, this.eyeY, this.z];
    const t = this.cave.ray(x, y, z, d.x, d.y, d.z, P.reach, 0.02);
    return t === Infinity ? null : { x: x + d.x * t, y: y + d.y * t, z: z + d.z * t, d: t, need: clamp((t - P.near) / (P.reach - P.near), 0, 1) };
  }

  /** the trigger, once in every picture. Pressed: it lets go of the rope, or begins to draw; the longer it is held, the further it throws when it is let go */
  trigger(press, held, dt) {
    if (this.health <= 0) return void (this.power = null);
    if (press) {
      if (this.rope || (this.hook && !this.hook.back)) return this.letGo(true);
      this.hook = null;
      this.power = this.drawn = 0;
      this.emit('draw');
    } else if (this.power === null) return;
    if (!held) return this.fire(this.power);
    const was = this.power;
    this.drawn += dt;
    this.power = clamp((this.drawn - P.tap) / P.draw, 0, 1);
    if (this.power === 1 && was < 1) this.emit('full');
  }

  /** k: how hard, 0..1 */
  fire(k = 1) {
    this.power = null;
    if (this.health <= 0) return;
    if (this.rope || (this.hook && !this.hook.back)) return this.letGo(true);
    const h = this.hand;
    const d = h ? { x: h.dx, y: h.dy, z: h.dz } : this.dir();
    const far = this.range(k);
    const at = this.aim();
    const a = at && at.d <= far + 0.05 ? at : null;
    this.hook = { ox: h ? h.x : this.x, oy: h ? h.y : this.eyeY - 0.25, oz: h ? h.z : this.z, dx: d.x, dy: d.y, dz: d.z, t: 0, hit: a, max: a ? a.d : far, v: 46 + 46 * k };
    this.emit('throw', { k });
  }

  letGo(loud) {
    if (!this.rope && !this.hook) return;
    this.rope = this.hook = null;
    if (loud) this.emit('letgo');
  }

  collide(dt) {
    const c = this.cave;
    this.ground = false;
    this.touch = false;
    let hit = 0;
    const n = this.h > 1.3 ? 3 : 2;
    for (let it = 0; it < 3; it++) {
      let any = false;
      for (let k = 0; k < n; k++) {
        const oy = P.r + ((this.h - 2 * P.r) * k) / (n - 1);
        const d = c.normal(this.x, this.y + oy, this.z, N);
        if (d >= P.r) {
          if (k === 0 && d < P.r + 0.06) this.touch = true;
          if (k === 0 && d < P.r + 0.06 && N.y > 0.6 && this.vy <= 0.5 && this.vy > -2) this.ground = true;
          continue;
        }
        any = this.touch = true;
        const push = Math.min(P.r - d, 0.3);
        const floor = k === 0 && N.y > 0.6;
        if (floor && it === 0 && this.vy <= 0.5) {
          this.ground = true;
          this.gn.x = N.x;
          this.gn.y = N.y;
          this.gn.z = N.z;
        }
        if (floor) this.y += push / Math.max(N.y, 0.6); // stand, do not slide
        else {
          this.x += N.x * push;
          this.y += N.y * push;
          this.z += N.z * push;
        }
        const vn = this.vx * N.x + this.vy * N.y + this.vz * N.z;
        if (vn < 0) {
          hit = Math.max(hit, -vn);
          if (floor) this.vy = Math.max(this.vy, 0); // feet hold on a slope: they do not slide
          else {
            this.vx -= N.x * vn;
            this.vy -= N.y * vn;
            this.vz -= N.z * vn;
          }
        }
      }
      if (!any) break;
    }
    if (hit > 3.2) this.emit('land', { v: hit, ground: this.ground });
    if (hit > P.fallFree && dt > 0) this.damage((hit - P.fallFree) * P.fallHurt, 'fall');
  }

  /** the rope lies against the rock and round its corners */
  wrap() {
    const c = this.cave;
    const R = this.rope;
    const hx = this.x;
    const hy = this.y + P.hand;
    const hz = this.z;
    let a = R.pts.at(-1);
    if (R.pts.length > 1) {
      const b = R.pts.at(-2);
      // free again: the bend's own corner no longer lies between
      const ux = hx - a.x;
      const uy = hy - a.y;
      const uz = hz - a.z;
      if (ux * a.nx + uy * a.ny + uz * a.nz > -0.02 * Math.hypot(ux, uy, uz) && !c.blocked(b.x, b.y, b.z, hx, hy, hz, 0.01)) {
        R.pts.pop();
        a = b;
      }
    }
    if (R.pts.length < 9 && c.blocked(a.x, a.y, a.z, hx, hy, hz, 0.0)) {
      // the last free place on the way back from the hand to the rock that is in the way
      const dx = a.x - hx;
      const dy = a.y - hy;
      const dz = a.z - hz;
      const l = Math.hypot(dx, dy, dz);
      const t = c.ray(hx, hy, hz, dx / l, dy / l, dz / l, l, 0.05);
      if (t < l - 0.25 && t > 0.3) {
        let x = hx + (dx / l) * t;
        let y = hy + (dy / l) * t;
        let z = hz + (dz / l) * t;
        // round the bulge towards the side the rope came from
        let g = c.normal(x, y, z, N);
        for (let i = 0; i < 12 && c.blocked(a.x, a.y, a.z, x, y, z, 0); i++) {
          x += N.x * 0.1 + (dx / l) * 0.06;
          y += N.y * 0.1 + (dy / l) * 0.06;
          z += N.z * 0.1 + (dz / l) * 0.06;
          g = c.normal(x, y, z, N);
          if (g < 0.05) {
            x += N.x * (0.06 - g);
            y += N.y * (0.06 - g);
            z += N.z * (0.06 - g);
          }
        }
        const p = R.pts.at(-1);
        if (Math.hypot(x - p.x, y - p.y, z - p.z) > 0.3) {
          // the side the bend opens to
          const e = 1 / (Math.hypot(p.x - x, p.y - y, p.z - z) || 1);
          const f = 1 / (Math.hypot(hx - x, hy - y, hz - z) || 1);
          R.pts.push({ x, y, z, nx: (x - p.x) * e + (x - hx) * f, ny: (y - p.y) * e + (y - hy) * f, nz: (z - p.z) * e + (z - hz) * f });
          this.emit('scrape', { x, y, z });
        }
      }
    }
  }

  fixed() {
    let s = 0;
    const p = this.rope.pts;
    for (let i = 1; i < p.length; i++) s += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y, p[i].z - p[i - 1].z);
    return s;
  }

  /** i: { fx, fz (-1..1, forward and right), run, crouch, jump (pressed), up, down (held: 0..1), grip (held) }; a headset adds tall (how high you stand) and hang (a hand on the rock: how fast it pulls you, m/s) */
  update(dt, i) {
    this.events.splice(0, this.told); // (what came from outside since then is still to be heard)
    this.sinceHurt += dt;
    this.hurt = Math.max(0, this.hurt - dt * 0.55);
    if (this.health > 0 && this.sinceHurt > 7) this.health = Math.min(100, this.health + dt * 3.2);
    const n = Math.max(1, Math.ceil(dt / 0.009));
    for (let k = 0; k < n; k++) this.tick(dt / n, i, k === 0);
    this.told = this.events.length;
    // the eye comes after the body, softly: steps are not felt as blows
    const e = this.y + this.h - P.eye;
    this.eyeY += (e - this.eyeY) * (1 - Math.exp(-dt * (Math.abs(e - this.eyeY) > 0.5 || !this.ground ? 40 : 16)));
  }

  tick(dt, i, first) {
    const c = this.cave;
    const dead = this.health <= 0;
    const s = Math.sin(this.yaw);
    const o = Math.cos(this.yaw);
    let wx = dead ? 0 : -s * i.fx + o * i.fz;
    let wz = dead ? 0 : -o * i.fx - s * i.fz;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) {
      wx /= wl;
      wz /= wl;
    }
    // crouch: down at once, up only where there is room
    const want = i.tall ?? (i.crouch || dead ? P.low : P.tall);
    if (want < this.h) this.h = Math.max(want, this.h - dt * 6);
    else if (want > this.h && c.dist(this.x, this.y + this.h + 0.02, this.z) > P.r * 0.55) this.h = Math.min(want, this.h + dt * 5);

    // water
    const w = c.water.find((q) => this.y < q.y && this.y > q.y - 6 && Math.hypot(this.x - q.c[0], this.z - q.c[1]) < q.r);
    const deep = w ? w.y - this.y : 0;
    if (first && deep > 0.12 !== this.swim > 0.12) this.emit('water', { in: deep > 0.12, v: Math.hypot(this.vx, this.vy, this.vz), deep });
    this.swim = deep;

    // the hook on its way
    if (this.hook) {
      const h = this.hook;
      h.t += dt * (h.back ? -Math.max(34, h.max * 2.6) : h.v);
      if (h.back && h.t <= 0) this.hook = null;
      if (!h.back && h.t >= h.max) {
        if (h.hit) {
          const a = h.hit;
          c.normal(a.x, a.y, a.z, N);
          this.rope = { pts: [{ x: a.x + N.x * 0.05, y: a.y + N.y * 0.05, z: a.z + N.z * 0.05, nx: N.x, ny: N.y, nz: N.z }], len: Math.min(P.ropeMax, Math.hypot(a.x - this.x, a.y - this.y - P.hand, a.z - this.z) + 0.05), t: 0 };
          this.emit('bite', { x: a.x, y: a.y, z: a.z });
          this.hook = null;
        } else {
          h.back = true; // (nothing there: it drops, and the line pulls it in)
          this.emit('miss');
        }
      }
    }

    // holding on to the rock with the hands
    let gd = 9;
    if (i.grip && !dead && this.wind > 0.05) gd = c.normal(this.x, this.y + 1.05, this.z, N);
    const was = this.hold;
    this.hold = gd < P.grip && (!this.ground || i.fx > 0.1 || was) && N.y < 0.82;
    if (i.hang && !dead && this.wind > 0.05) {
      // a hand of flesh and blood on the rock: where it pulls, there you go
      this.hold = true;
      this.wind -= dt * 0.55;
      if (this.wind <= 0.05) this.emit('slip');
      this.vx = i.hang.x;
      this.vy = i.hang.y;
      this.vz = i.hang.z;
    } else if (this.hold) {
      if (!was) this.emit('grip');
      this.wind -= dt * (N.y < -0.45 ? 1.7 : 1);
      if (this.wind <= 0.05) this.emit('slip');
      // on the rock: forward is up (or along where you look, on a ceiling)
      const d = this.dir();
      let ux = -N.x * N.y;
      let uy = 1 - N.y * N.y;
      let uz = -N.z * N.y;
      let ul = Math.hypot(ux, uy, uz);
      if (ul < 0.35) {
        const dn = d.x * N.x + d.y * N.y + d.z * N.z;
        ux = d.x - N.x * dn;
        uy = d.y - N.y * dn;
        uz = d.z - N.z * dn;
        ul = Math.hypot(ux, uy, uz) || 1;
      } else if (d.y < -0.75 && i.fx > 0) {
        ux = -ux;
        uy = -uy;
        uz = -uz;
      }
      ux /= ul;
      uy /= ul;
      uz /= ul;
      const rx = o - N.x * (o * N.x - s * N.z);
      const ry = -N.y * (o * N.x - s * N.z);
      const rz = -s - N.z * (o * N.x - s * N.z);
      const f = i.fx * P.climb;
      const r = i.fz * P.climb;
      const pull = (gd - 0.42) * 7;
      const k = 1 - Math.exp(-dt * 14);
      this.vx += (ux * f + rx * r - N.x * pull - this.vx) * k;
      this.vy += (uy * f + ry * r - N.y * pull - this.vy) * k;
      this.vz += (uz * f + rz * r - N.z * pull - this.vz) * k;
      this.step += dt * Math.hypot(f, r);
      if (this.step > 0.85) {
        this.step = 0;
        this.emit('hand');
      }
      if (i.jump && first) {
        this.hold = false;
        const d2 = this.dir();
        this.vx = N.x * 2.2 + d2.x * 3.4;
        this.vy = 4.4;
        this.vz = N.z * 2.2 + d2.z * 3.4;
        this.wind = Math.max(0, this.wind - 1);
        this.emit('jump');
      }
    } else {
      if (this.ground) this.wind = Math.min(P.breath, this.wind + dt * 5);
      if (deep > 1.15) {
        // afloat
        const k = Math.exp(-dt * 2.6);
        this.vx = this.vx * k + wx * dt * 6;
        this.vz = this.vz * k + wz * dt * 6;
        this.vy = this.vy * k + clamp((deep - 1.3) * 9, -3, 6) * dt + (i.up ? 7 : i.crouch ? -5 : 0) * dt;
        this.wind = Math.min(P.breath, this.wind + dt);
      } else if (this.ground) {
        const slow = deep > 0.3 ? 0.6 : 1;
        const v = (this.h < 1.4 ? P.sneak : i.run ? P.run : P.walk) * slow;
        const k = 1 - Math.exp(-dt * 11);
        this.vx += (wx * v - this.vx) * k;
        this.vz += (wz * v - this.vz) * k;
        const sp = Math.hypot(this.vx, this.vz);
        this.step += sp * dt;
        if (this.step > (i.run ? 2.0 : 1.45) * (this.h < 1.4 ? 0.7 : 1) && sp > 0.5) {
          this.step = 0;
          this.emit('step', { v: sp, wet: deep > 0.05 });
        }
        if (i.jump && first && !dead) {
          this.vy = P.jump;
          this.ground = false;
          this.late = 0;
          this.emit('jump');
        }
      } else {
        const a = this.rope ? P.swing : P.air;
        this.vx += wx * a * dt;
        this.vz += wz * a * dt;
        const sp = Math.hypot(this.vx, this.vz);
        const cap = this.rope ? 15 : Math.max(5.2, sp - dt * 2);
        if (sp > cap) {
          this.vx *= cap / sp;
          this.vz *= cap / sp;
        }
      }
      if (deep <= 1.15) this.vy -= P.g * dt;
      this.vy = Math.max(this.vy, -38);
    }

    const wasGround = this.ground;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;

    if (this.rope) {
      const R = this.rope;
      R.t += dt;
      this.wrap();
      const a = R.pts.at(-1);
      const fix = this.fixed();
      let dx = this.x - a.x;
      let dy = this.y + P.hand - a.y;
      let dz = this.z - a.z;
      let d = Math.hypot(dx, dy, dz) || 1e-6;
      const all = fix + d;
      if (i.up && !dead) R.len = Math.max(fix + 0.9, Math.min(R.len, all + 0.05) - P.up * dt * +i.up);
      else if (i.down) R.len = Math.min(P.ropeMax, Math.max(R.len, all) + P.down * dt * +i.down * (this.ground ? 0 : 1));
      else if (this.ground && !this.taut) R.len = Math.min(P.ropeMax, Math.max(R.len, all + 0.05)); // on your feet it pays out by itself
      R.reel = i.up ? 1 : i.down ? -1 : 0;
      const free = Math.max(0.6, R.len - fix);
      this.taut = d > free - 0.02;
      if (d > free) {
        dx /= d;
        dy /= d;
        dz /= d;
        const over = d - free;
        this.x -= dx * over;
        this.y -= dy * over;
        this.z -= dz * over;
        const vn = this.vx * dx + this.vy * dy + this.vz * dz;
        if (vn > 0) {
          if (vn > 6) this.emit('catch', { v: vn });
          this.vx -= dx * vn;
          this.vy -= dy * vn;
          this.vz -= dz * vn;
        }
        if (i.up) {
          // pulled up: along the rope, not against it
          const v = this.vx * dx + this.vy * dy + this.vz * dz;
          const add = Math.min(0, -P.up * +i.up - v);
          this.vx += dx * add;
          this.vy += dy * add;
          this.vz += dz * add;
        }
        const q = Math.exp(-dt * 0.28);
        this.vx *= q;
        this.vz *= q;
      }
      if (all > P.ropeMax + 1.5) this.letGo(true);
    } else this.taut = false;

    const y0 = this.yWas ?? this.y;
    this.collide(dt);
    this.yWas = this.y;
    // wedged between slopes, or on a rough one: that is standing, too
    this.rest = this.touch && Math.abs(this.y - y0) < dt * 0.5 && this.vy < 0.5 ? (this.rest || 0) + dt : 0;
    if (this.rest > 0.07) this.ground = true;
    // downhill the feet stay down
    if (wasGround && !this.ground && this.vy <= 0.2 && this.vy > -3 && !this.hold && !(this.rope && this.taut)) {
      const d = c.ray(this.x, this.y + P.r + 0.05, this.z, 0, -1, 0, 0.45, P.r - 0.02);
      if (d < 0.42) {
        this.y -= Math.max(0, d - 0.05);
        this.ground = true;
        this.vy = Math.min(this.vy, 0);
      }
    }
    // a moment's grace at an edge, so that a late jump still counts
    if (this.ground) this.late = 0.11;
    else if ((this.late -= dt) > 0 && this.vy <= 0.5 && this.vy > -2 && !this.hold && !(this.rope && this.taut)) this.ground = true;
    if (this.ground && this.vy < 0) this.vy = Math.max(this.vy, -0.5);
  }
}

/** where one wakes in each room: the first place of its way where a body can stand and be well */
export function wakes(cave) {
  const p = new Player(cave);
  const none = { fx: 0, fz: 0 };
  return cave.rooms.map((r, k) => {
    for (const g of r.guide) {
      if (!(cave.ray(g[0], g[1] + 0.3, g[2], 0, -1, 0, 8, 0.2) < 8)) continue;
      p.health = 100;
      p.place(g[0], g[1], g[2]);
      for (let i = 0; i < 90; i++) p.update(1 / 60, none);
      if (cave.roomAt(p.x, p.y + 1, p.z) === k && p.ground && p.health === 100 && p.swim < 0.5 && Math.abs(p.y - g[1]) < 4 && cave.dist(p.x, p.y + 0.9, p.z) > 0.25) return [p.x, p.y + 0.05, p.z];
    }
    return r.guide[1];
  });
}
