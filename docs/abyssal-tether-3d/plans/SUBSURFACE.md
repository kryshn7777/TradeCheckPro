# Subsurface scattering

**What the player sees.** Light no longer stops at the surface of living things. It goes a little way in, and comes out again redder. Your fingers glow
round the edges in front of the lantern, the Mason's lips and brow fade to dark through red instead of through grey, candles glow under their flame,
a roach's wing cases light up when a lamp is behind it.

**How it works** (`src/render/subsurface.js`). Two terms inside the light loop, for every point light:

1. *Round the corner*: the edge between light and dark is soft and turns red before it turns black. How soft depends on the part: a finger a lot, a back not at all.
2. *Through*: a thin part with a light behind it glows in the colour of what it is made of.

Both are measured in metres: how far red, green and blue travel in the stuff (`STUFF`: skin, flesh, bone, wax, chitin) against how thick the body is at
that point. The thickness comes from the model itself: `bakeThin()` writes one number per vertex when the model loads (how sharply the surface bends
there). No texture, no extra pass, no draw call.

| Who | Stuff | Where in the code |
|---|---|---|
| The Mason | flesh, its tusks bone | `mason/masonMaterial.js`, `masonRigView.js` |
| The Usher | flesh (throat and head only, not the suit) | `usherView.js` |
| The Dresser | wax (its face and hands) | `dresserView.js` |
| Roaches | chitin: legs and wing cases against a light | `skitterlingModel.js` |
| Your hands | skin (not the gloves' metal) | `handsView.js`, `holdfastView.js` |
| Remains | bone | `remainsView.js` |
| Candles, banners, rags | wax, thin cloth | `sceneDetail.js`, `sceneDetailKit.js` |

**Cost.** One interpolated number and about 25 instructions per point light, only on the materials above. Off on the `low` tier; `?sss=0` switches it off
for a comparison (no recompiling either way).

**Rules kept.** The soft edge never makes light out of nothing (its total is the same as before: tested). Light coming through a part still respects the
lantern's shadow. Sun-like key light is left alone: only lamps and flames do this.

Test: `tools/abyssal-tether-3d/tests/render/test-subsurface.mjs`.
