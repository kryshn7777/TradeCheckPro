/**
 * PITCH - grade.js: the colour of the whole picture, after the lens: old dirt. A little less colour, the shadows toward mud, the middle toward ochre, the
 * lights toward old paper. Little of it: one should feel it, not see it. What has a strong colour of its own (blood, its eyes, the glow on the roof) keeps most of it.
 * One function for the screen (post.js) and the headset (vr/look.js). In: what the film curve gives, 0..1, before the screen's own curve. Black stays black: in the
 * headset every glow and every speck of dust goes through here on its own, and would bring its own grey square.
 */
export const GRADE = /* glsl */ `
vec3 dirt(vec3 c){
  float l = dot(c, vec3(.2126, .7152, .0722)), hi = max(c.r, max(c.g, c.b)), own = smoothstep(.62, .95, (hi - min(c.r, min(c.g, c.b))) / (hi + .004));
  vec3 g = mix(vec3(l), c, .86) * mix(mix(vec3(1.08, .995, .74), vec3(1.08, 1., .78), smoothstep(0., .12, l)), vec3(1.03, 1., .88), smoothstep(.2, .85, l));
  return mix(g, c, own * .75);
}`;
