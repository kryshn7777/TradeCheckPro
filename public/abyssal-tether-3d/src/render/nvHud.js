/* THE LANTERN — nvHud.js
 * The instrument panel inside the night vision goggles: how you are doing, readable at a glance in the picture you are looking through.
 *
 *   NvHud(camera)
 *   .update(dt, nv, opts)   nv null = goggles off (the panel is not drawn). opts = { xr, aspect, reduced, health, fx }
 *                           health: Health3D (hp 0..1, low, heartbeatRate, dead); fx: HealthFx (ecgCanvas + ecgFrame: the wrist's trace)
 *   .mesh, .canvas, .state  the quad, its picture and what it says ({ hp, bpm, cell, low, cellLow }: tests read this)
 *   .dispose()
 *
 * One quad in camera space, at the top of the view: a heart that beats at your pulse, HEALTH in percent, a ten-part bar, the heart's trace (copied
 * from the ECG canvas the wrist screen shows, so the two never disagree) and the goggles' cell. Under the low-health line the panel turns
 * from phosphor green to red and says LOW (text and shape, never the colour alone). Redrawn at most 15 times a second and only when something
 * on it changed; nothing is allocated per frame.
 */

import * as THREE from 'three';

export const NV_HUD = Object.freeze({
  w: 512, // canvas px
  h: 150,
  hz: 15, // redraws per second at most
  order: 884, // over the health vignette (880), under the death fade (900)
  xr: Object.freeze({ z: -1.25, y: 0.42, w: 0.54 }), // metres before the eyes in a headset: ~18 degrees up, 23 degrees wide
  flat: Object.freeze({ y: 0.75, tallY: 0.38, h: 0.24, maxW: 0.92 }), // on a screen: centre / height in half-heights (under the short messages; on an upright phone under the corner box), widest share of the width
});
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const PAL = {
  ok: { ink: '#d9ffe4', bar: '#8dffb0', dim: 'rgba(141,255,176,.20)', back: 'rgba(2,16,7,.62)', edge: 'rgba(141,255,176,.55)' },
  mid: { ink: '#fff2c4', bar: '#ffd257', dim: 'rgba(255,210,87,.20)', back: 'rgba(18,13,2,.64)', edge: 'rgba(255,210,87,.6)' },
  low: { ink: '#ffe0da', bar: '#ff5a46', dim: 'rgba(255,90,70,.24)', back: 'rgba(26,3,2,.70)', edge: 'rgba(255,90,70,.8)' },
};

export class NvHud {
  constructor(camera) {
    this.camera = camera;
    this.state = { hp: 100, bpm: 60, cell: 100, low: false, cellLow: false, dead: false };
    this.canvas = document.createElement('canvas');
    this.canvas.width = NV_HUD.w;
    this.canvas.height = NV_HUD.h;
    this._g = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
    this.geometry = new THREE.PlaneGeometry(1, NV_HUD.h / NV_HUD.w);
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'nightVisionPanel';
    this.mesh.renderOrder = NV_HUD.order;
    this.mesh.frustumCulled = false;
    this.mesh.visible = true; // until the first update: compiled with the scene
    this.mesh.position.set(0, 0.5, -1);
    camera.add(this.mesh);
    this._acc = 1;
    this._frame = -1; // the ECG frame on the panel
    this._key = -1;
    this._beat = 0;
    this.redraws = 0;
    this._draw(null, 1);
  }

  /** Where the panel is: a fixed place before the eyes in a headset, a fixed place of the picture on a screen of any shape. */
  _place(xr, aspect) {
    const m = this.mesh;
    if (xr) {
      const p = NV_HUD.xr;
      m.position.set(0, p.y, p.z);
      m.scale.setScalar(p.w);
      m.rotation.x = Math.atan2(p.y, -p.z);
      return;
    }
    const p = NV_HUD.flat;
    const half = Math.tan(((this.camera.fov || 70) * Math.PI) / 360) / (this.camera.zoom || 1); // at 1 m
    const w = Math.min((p.h * half * NV_HUD.w) / NV_HUD.h, p.maxW * 2 * half * aspect);
    m.position.set(0, (aspect < 0.95 ? p.tallY : p.y) * half, -1);
    m.scale.setScalar(w);
    m.rotation.x = 0;
  }

  update(dt, nv, opts) {
    const o = opts || {};
    const on = !!nv;
    this.mesh.visible = on;
    if (!on) {
      this._key = -1; // the next look through the goggles starts with a fresh picture
      this._acc = 1;
      return;
    }
    const H = o.health;
    const s = this.state;
    const hp = H && H.hp >= 0 ? H.hp : 1;
    s.dead = !!(H && H.dead);
    s.hp = s.dead ? 0 : Math.max(hp > 0 ? 1 : 0, Math.round(hp * 100)); // alive is never "0 %"
    s.low = !!(H && H.low) || s.dead;
    s.bpm = s.dead ? 0 : Math.round((H && H.heartbeatRate) || 60);
    s.cell = Math.round(nv.charge * 100);
    s.cellLow = !!nv.low;
    this._beat = (this._beat + (Math.min(dt > 0 ? dt : 0, 0.1) * s.bpm) / 60) % 1;
    this._place(!!o.xr, o.aspect > 0.2 ? Math.min(o.aspect, 3) : 1);
    this.material.opacity = Math.min(1, nv.k * 1.2) * (0.8 + 0.2 * nv.level);
    this._acc += dt > 0 ? dt : 0;
    if (this._acc < 1 / NV_HUD.hz) return;
    const fx = o.fx;
    const big = !o.reduced && this._beat < 0.16 ? 1 : 0;
    const key = ((s.hp * 256 + s.cell) * 256 + s.bpm) * 8 + (s.low ? 4 : 0) + (s.cellLow ? 2 : 0) + big;
    const frame = fx && fx.ecgCanvas ? fx.ecgFrame : -1;
    if (key === this._key && frame === this._frame) return;
    this._key = key;
    this._frame = frame;
    this._acc = 0;
    this._draw(fx && fx.ecgCanvas ? fx.ecgCanvas : null, big);
  }

  _draw(ecg, big) {
    const g = this._g;
    if (!g) return;
    const s = this.state;
    const W = NV_HUD.w;
    const H = NV_HUD.h;
    const c = s.low ? PAL.low : s.hp < 60 ? PAL.mid : PAL.ok;
    g.clearRect(0, 0, W, H);
    g.fillStyle = c.back;
    g.strokeStyle = c.edge;
    g.lineWidth = s.low ? 4 : 2;
    g.beginPath();
    g.moveTo(18, 3);
    g.lineTo(W - 18, 3);
    g.lineTo(W - 3, 18);
    g.lineTo(W - 3, H - 18);
    g.lineTo(W - 18, H - 3);
    g.lineTo(18, H - 3);
    g.lineTo(3, H - 18);
    g.lineTo(3, 18);
    g.closePath();
    g.fill();
    g.stroke();
    // the heart, a size larger on the beat
    const r = big ? 17 : 14;
    const hx = 40;
    const hy = 44;
    g.fillStyle = c.bar;
    g.beginPath();
    g.moveTo(hx, hy + r);
    g.bezierCurveTo(hx - r * 1.7, hy - r * 0.1, hx - r * 0.9, hy - r * 1.35, hx, hy - r * 0.35);
    g.bezierCurveTo(hx + r * 0.9, hy - r * 1.35, hx + r * 1.7, hy - r * 0.1, hx, hy + r);
    g.fill();
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = c.ink;
    g.font = `700 21px ${MONO}`;
    g.fillText(s.dead ? 'NO PULSE' : s.low ? 'HEALTH LOW' : 'HEALTH', 72, 36);
    g.font = `600 17px ${MONO}`;
    g.fillStyle = c.bar;
    g.fillText(`${s.bpm} BPM`, 72, 60);
    g.textAlign = 'right';
    g.fillStyle = c.ink;
    g.font = `800 48px ${MONO}`;
    g.fillText(`${s.hp}%`, 306, 57);
    // ten parts: the one that is being used up is drawn as far as it is full
    const x0 = 24;
    const x1 = 306;
    const n = 10;
    const pw = (x1 - x0 - (n - 1) * 5) / n;
    for (let i = 0; i < n; i++) {
      const x = x0 + i * (pw + 5);
      const f = Math.max(0, Math.min(1, s.hp / 10 - i));
      g.fillStyle = c.dim;
      g.fillRect(x, 74, pw, 26);
      if (f > 0) {
        g.fillStyle = c.bar;
        g.fillRect(x, 74, pw * f, 26);
      }
    }
    // the heart's trace, as the wrist shows it
    if (ecg) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.drawImage(ecg, 0, 40, ecg.width, ecg.height * 0.52, 324, 16, 172, 86);
      g.restore();
    }
    // the goggles' cell
    const q = s.cellLow ? PAL.low : PAL.ok;
    g.fillStyle = q.bar;
    g.font = `700 17px ${MONO}`;
    g.textAlign = 'left';
    g.fillText(s.cellLow ? 'CELL LOW' : 'CELL', 24, 131);
    g.fillStyle = q.dim;
    g.fillRect(118, 118, 312, 12);
    g.fillStyle = q.bar;
    g.fillRect(118, 118, 312 * Math.max(0, Math.min(1, s.cell / 100)), 12);
    g.textAlign = 'right';
    g.fillText(`${s.cell}%`, 490, 131);
    this.texture.needsUpdate = true;
    this.redraws++;
  }

  dispose() {
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
