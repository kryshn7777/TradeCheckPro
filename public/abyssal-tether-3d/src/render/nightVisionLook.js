/* THE LANTERN — nightVisionLook.js
 * How bright the night vision goggles make the world: every number of it, in one place (docs/abyssal-tether-3d/plans/NIGHT_VISION.md).
 * No three.js, no DOM. k is the goggles' power-up (0 off .. 1 on, sim/nightVision3d.js); every value below is what is reached at k = 1.
 *
 *   gain    the tubes amplify: the exposure of the whole picture is multiplied by this in a lit place ...
 *   gainLo  ... and by this in a black one (nvGain(k, dark): an intensifier turns itself up in the dark)
 *   ir      the goggles' own infrared lamp: light from the eye, on every surface, whatever the scene's lamps do (materials.js uNvIR).
 *           This is what makes an unlit wall appear. irFall per m² (it halves at 1 / sqrt(irFall) metres), irEdge = its least at grazing angles
 *   floor   irradiance added to the baked light everywhere;  baked = how much more of the baked light there is
 *   hemi    the least the hemisphere light may be (creatures, hands, props: the things without baked light)
 *   key     how much more of the shaft's light there is
 *   haze    how far the start of the haze is pushed out toward its end (0..1): the goggles see deeper into it
 *   grade   how much of the dark film look (crushed blacks, dark corners, grain) comes off
 */
export const NV_LOOK = Object.freeze({
  gain: 1.7,
  gainLo: 2.6,
  ir: 2.6,
  irFall: 0.0035,
  irEdge: 0.3,
  floor: 0.12,
  baked: 1.6,
  hemi: 2.2,
  key: 1.3,
  haze: 0.45,
  grade: 1,
});

/** Exposure multiplier of the picture: 1 with the goggles off. dark = 0..1, how dark the place is made (difficulty and depth). */
export function nvGain(k, dark) {
  const d = dark > 0 ? (dark < 1 ? dark : 1) : 0;
  return 1 + (NV_LOOK.gain + (NV_LOOK.gainLo - NV_LOOK.gain) * d - 1) * (k > 0 ? (k < 1 ? k : 1) : 0);
}
