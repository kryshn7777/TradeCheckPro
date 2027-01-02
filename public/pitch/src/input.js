/** PITCH - input.js: keyboard and mouse, touch, gamepad: all become the same few wishes. */
export class Input {
  constructor(canvas, ui) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouse = { l: false, r: false }; // (held)
    this.look = [0, 0];
    this.once = new Set(); // pressed since the last frame
    this.sens = 1;
    this.touch = { x: 0, y: 0, on: new Set() };
    this.active = false;
    this.kind = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys';
    const map = { KeyF: 'lamp', KeyG: 'flare', KeyQ: 'flare', Space: 'jump', Escape: 'pause', KeyP: 'pause', KeyR: 'cell', KeyB: 'cell', KeyT: 'suit', KeyE: 'take' };
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (map[e.code]) this.once.add(map[e.code]);
      if (this.active && ['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault();
      this.kind = 'keys';
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => (this.keys.clear(), (this.mouse.l = this.mouse.r = false)));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      if (!this.active || this.kind === 'touch') return;
      if (!document.pointerLockElement) return void this.lock();
      if (e.button === 0) {
        this.once.add('hook');
        this.mouse.l = true;
      }
      if (e.button === 2) {
        this.once.add('take');
        this.mouse.r = true;
      }
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.l = false;
      if (e.button === 2) this.mouse.r = false;
    });
    addEventListener('mousemove', (e) => {
      if (!document.pointerLockElement) return;
      // (some browsers send one wild jump after the pointer is caught)
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.look[0] += e.movementX * 0.0021;
      this.look[1] += e.movementY * 0.0021;
    });
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.active && this.kind === 'keys') this.once.add('pause');
    });
    this.pads(ui);
  }

  lock() {
    if (this.kind === 'touch' || document.pointerLockElement) return;
    const p = this.canvas.requestPointerLock?.();
    p?.catch?.(() => {});
  }

  free() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** touch: a stick under the left thumb, look with the right, buttons beside it */
  pads(ui) {
    const el = ui.touch;
    let stick = null;
    let eye = null;
    const start = (e) => {
      this.kind = 'touch';
      ui.setKind('touch');
      for (const t of e.changedTouches) {
        const b = t.target.closest?.('[data-b]');
        if (b) {
          const k = b.dataset.b;
          this.touch.on.add(k);
          b.classList.add('on');
          b._id = t.identifier;
          if (['hook', 'jump', 'flare', 'lamp', 'cell', 'suit', 'pause'].includes(k)) this.once.add(k);
          if (k === 'grip') this.once.add('take');
        } else if (t.clientX < innerWidth * 0.42 && !stick) {
          stick = { id: t.identifier, x: t.clientX, y: t.clientY };
          ui.stick(stick.x, stick.y, 0, 0);
        } else if (!eye) eye = { id: t.identifier, x: t.clientX, y: t.clientY };
      }
      if (this.active) e.preventDefault();
    };
    const move = (e) => {
      for (const t of e.changedTouches) {
        if (stick?.id === t.identifier) {
          let x = (t.clientX - stick.x) / 52;
          let y = (t.clientY - stick.y) / 52;
          const l = Math.hypot(x, y);
          if (l > 1.35) {
            x *= 1.35 / l;
            y *= 1.35 / l;
          }
          this.touch.x = x;
          this.touch.y = y;
          ui.stick(stick.x, stick.y, x, y);
        } else if (eye?.id === t.identifier) {
          this.look[0] += (t.clientX - eye.x) * 0.0052;
          this.look[1] += (t.clientY - eye.y) * 0.0052;
          eye.x = t.clientX;
          eye.y = t.clientY;
        }
      }
      if (this.active) e.preventDefault();
    };
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (stick?.id === t.identifier) {
          stick = null;
          this.touch.x = this.touch.y = 0;
          ui.stick(null);
        }
        if (eye?.id === t.identifier) eye = null;
        for (const b of el.querySelectorAll('[data-b]'))
          if (b._id === t.identifier) {
            this.touch.on.delete(b.dataset.b);
            b.classList.remove('on');
            b._id = null;
          }
      }
    };
    for (const o of [el, this.canvas]) {
      o.addEventListener('touchstart', start, { passive: false });
      o.addEventListener('touchmove', move, { passive: false });
      o.addEventListener('touchend', end);
      o.addEventListener('touchcancel', end);
    }
  }

  gamepad(o, dt) {
    const p = navigator.getGamepads?.()?.[0];
    if (!p) return;
    const dz = (v) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84);
    const b = p.buttons.map((x) => x.pressed || x.value > 0.4);
    const hit = (i, k) => {
      if (b[i] && !this.pb?.[i]) this.once.add(k);
    };
    hit(7, 'hook');
    hit(0, 'jump');
    hit(2, 'flare');
    hit(3, 'lamp');
    hit(8, 'cell');
    hit(12, 'cell');
    hit(13, 'suit');
    hit(6, 'take');
    hit(9, 'pause');
    this.pb = b;
    const x = dz(p.axes[0]);
    const y = dz(p.axes[1]);
    if (x || y) {
      o.fz = x;
      o.fx = -y;
    }
    o.run ||= b[10];
    o.up ||= b[0];
    o.down ||= b[1];
    o.crouch ||= b[1];
    o.grip ||= b[6];
    o.pull ||= b[7];
    this.look[0] += dz(p.axes[2]) * Math.abs(dz(p.axes[2])) * dt * 3.4;
    this.look[1] += dz(p.axes[3]) * Math.abs(dz(p.axes[3])) * dt * 2.4;
    if (b.some(Boolean) || x || y) this.kind = 'pad';
  }

  /** the wishes of this frame */
  read(dt) {
    const k = (...c) => c.some((q) => this.keys.has(q));
    const T = this.touch;
    const o = {
      fx: (k('KeyW', 'ArrowUp') ? 1 : 0) - (k('KeyS', 'ArrowDown') ? 1 : 0) - T.y,
      fz: (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0) + T.x,
      run: k('ShiftLeft', 'ShiftRight') || Math.hypot(T.x, T.y) > 1.2,
      crouch: k('KeyC') || T.on.has('down'),
      up: k('Space') || T.on.has('jump'),
      down: k('KeyC') || T.on.has('down'),
      pull: this.mouse.l || T.on.has('hook'), // (the launcher's trigger, held)
      grip: this.mouse.r || k('KeyE') || T.on.has('grip'),
    };
    this.gamepad(o, dt);
    o.fx = Math.max(-1, Math.min(1, o.fx));
    o.fz = Math.max(-1, Math.min(1, o.fz));
    for (const w of ['jump', 'hook', 'flare', 'lamp', 'cell', 'suit', 'take', 'pause']) o[w] = this.once.has(w);
    this.once.clear();
    o.look = [this.look[0] * this.sens, this.look[1] * this.sens];
    this.look = [0, 0];
    return o;
  }
}
