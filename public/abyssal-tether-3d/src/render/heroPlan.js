/* THE LANTERN (ABYSSAL TETHER 3D) — render/heroPlan.js
 * What the dressing plan (levelView.js) and the view of the hero carvings (heroView.js) agree on; no three.js.
 * A placement: { kind: 'saint' | 'atlas' | 'window', m: 16 numbers, tint: [r, g, b], k?: jamb stretch, glow?: 0..1 light behind the glass,
 * negative = warm }.
 */
export const HERO_KINDS = ['saint', 'atlas', 'window'];

/** The kit parts the sculpted ones stand in for (same envelope, same origin). */
export const HERO_FOR_PART = { ch1_env_saint: 'saint', ch1_env_corbel_figure: 'atlas' };

/** The window model (tools/abyssal-tether-3d/statue_sculpt.py `window`), metres at scale 1. */
export const HERO_WINDOW = {
  width: 3.62, // over the hood mould's faces and the sill
  below: 0.31, // of the sill, under the model's origin
  spring: 4.55, // where the arch begins: everything under it is upright and may be stretched
  rise: 2.66, // from there to the top of the frame
  depth: 0.31,
  quarry: [0.2, 0.3], // the diamond panes
};
/** The layer the lantern shadow's own pass draws them from (lanternShadow.js; desktop). */
export const HERO_LAYER = 27;

/** The packed number of an instance: jamb stretch + 8 x glow code; also spliced into the lantern shadow's depth material. */
export const HERO_STRETCH = /* glsl */ `
#ifdef USE_BATCHING_COLOR
  float heroA = 1.0;
  {
    int heroS = textureSize( batchingColorTexture, 0 ).x;
    int heroJ = int( getIndirectIndex( gl_DrawID ) );
    heroA = texelFetch( batchingColorTexture, ivec2( heroJ % heroS, heroJ / heroS ), 0 ).a;
  }
  float heroG = floor( heroA / 8.0 + 1e-4 );
  float heroK = heroA - 8.0 * heroG;
  transformed.y = transformed.y < ${HERO_WINDOW.spring.toFixed(3)} ? transformed.y * ( transformed.y > 0.0 ? heroK : 1.0 ) : transformed.y + ${HERO_WINDOW.spring.toFixed(3)} * ( heroK - 1.0 );
#else
  float heroG = 0.0;
#endif
`;

const K_MIN = 0.42; // the jambs may shrink to this and grow to ...
const K_MAX = 1.75;

/**
 * Fits the window into a bay `w` wide and `h` high (m): { s: scale, k: jamb stretch, y: of the model's origin over the bay's foot } or null when
 * the bay's proportions would tear it.
 */
export function fitWindow(w, h) {
  const W = HERO_WINDOW;
  let s = w / W.width;
  const kAt = (q) => (h / q - W.below - W.rise) / W.spring;
  let k = kAt(s);
  if (k < K_MIN) {
    // a low bay: a smaller window
    s = h / (W.below + W.rise + K_MIN * W.spring);
    k = K_MIN;
    if (s * W.width < w * 0.62) return null;
  }
  if (k > K_MAX) k = K_MAX;
  return { s, k, y: W.below * s };
}

/** The glow as the integer code the shader unpacks: 0..31 brightness, + 32 warm. */
export function heroGlow(g) {
  if (!g) return 0;
  const q = Math.max(1, Math.min(31, Math.round(Math.abs(g) * 31)));
  return q + (g < 0 ? 32 : 0);
}

/** Chapter I only (Chapter II has its own dressing), unless `?heroes=0`. */
export function heroesOn(level) {
  if (typeof location !== 'undefined' && /[?&]heroes=0\b/.test(location.search || '')) return false;
  return !(level && level.data && level.data.chapter === 2);
}
