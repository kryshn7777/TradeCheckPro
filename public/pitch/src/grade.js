/**
 * PITCH - grade.js: the colour of the whole picture, after the lens, as a good camera would have it in a cave with one torch.
 *   dark    little colour left (neither an eye nor a camera sees much of it there), and a breath of cold: the torch is the only warm thing down here
 *   middle  the stone as it is, with a little old dirt in it
 *   light   toward white, not toward yellow; and steeper, so that the wall in the full beam keeps its marks
 * What has a strong colour of its own (blood, its eyes, the glow on the roof) keeps most of it, a little denser, as on film.
 * One function for the screen (post.js) and the headset (vr/look.js). In: what the film curve gives, 0..1, before the screen's own curve. Black stays black: in the
 * headset every glow and every speck of dust goes through here on its own, and would bring its own grey square.
 */
export const TONE = {
  dark: { tint: [0.915, 1.003, 1.115], colour: 0.46 },
  middle: { tint: [1.04, 1, 0.9], colour: 0.87, from: 0, to: 0.16 }, // (from, to: how bright it has to be for that)
  light: { tint: [1.005, 1, 0.98], colour: 0.72, from: 0.25, to: 0.9 },
  own: { keep: 0.75, dense: 0.1 },
  // brightness, by brightness (red is bright though it weighs little): [as it is in the dark, and then what comes to it, from where to where]
  curve: [0.86, [0.2, 0.01, 0.3], [-0.1, 0.3, 0.55], [0.16, 0.52, 0.8]],
};
const f = (x) => x.toFixed(4);
const v = (a) => `vec3(${a.map(f).join(', ')})`;
const { dark, middle, light, own, curve } = TONE;

export const GRADE = /* glsl */ `
vec3 grade(vec3 c){
  float l = dot(c, vec3(.2126, .7152, .0722)), hi = max(c.r, max(c.g, c.b)), own = smoothstep(.62, .95, (hi - min(c.r, min(c.g, c.b))) / (hi + .004));
  float a = smoothstep(${f(middle.from)}, ${f(middle.to)}, l), b = smoothstep(${f(light.from)}, ${f(light.to)}, l);
  vec3 g = mix(vec3(l), c, mix(mix(${f(dark.colour)}, ${f(middle.colour)}, a), ${f(light.colour)}, b)) * mix(mix(${v(dark.tint)}, ${v(middle.tint)}, a), ${v(light.tint)}, b);
  g = mix(g, c * (1. - ${f(own.dense)} * own * (1. - smoothstep(.5, .95, hi))), own * ${f(own.keep)});
  l = mix(l, hi, own);
  return g * (${f(curve[0])}${curve.slice(1).map(([k, x, y]) => ` + ${f(k)} * smoothstep(${f(x)}, ${f(y)}, l)`).join('')});
}`;
