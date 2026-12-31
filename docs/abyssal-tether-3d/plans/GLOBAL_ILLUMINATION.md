# Global illumination: the light of a place

**What the player sees.** The haze has the light of the place it hangs in. Toward a lit hall it glows warm, toward a light shaft it is pale and cold, down
the pit it goes black. Walls near a lamp-lit room catch a soft glow, walls facing the dark do not. Your hands and the creatures sit in the same light. In
Chapter II the haze goes dark with the lamps when the town is put to bed.

Before, one fog colour per section covered every direction, and a flat fill lit every wall the same.

## 1. How brightly is the air lit (`bake/bake_air.mjs`)

A small volume per chapter, one cell every 3.2 m (`assets/lighting/air_ch1.bin` 300 kB, `air_ch2.bin` 50 kB; format: `src/render/airFormat.js`). Every open
cell collects what reaches it: lamps and grapple points (with shadow rays), light shafts, the cold light from above, in Chapter II the sleepers' lamps on
the walls. Then the light spreads from cell to cell through open air only: a lamp round the corner still glows round the corner, and stone stops it.

## 2. The haze (`src/render/airLight.js`)

A few times a second the CPU looks through that volume from the eye in 32 directions and folds the answer into nine colours (spherical harmonics). Every
fogged material and the sky read those nine colours in `atFogColor()`. No texture, no pass, no draw call; the same on Quest.

- They **multiply** the section's fog colour, so each section's mood, the darkness, the threat and the goggles stay in charge.
- The **place** moves the haze a little (0.62 to 1.25 x), the **directions** move it a lot. That is on purpose: a bright even haze reads as a coloured sheet
  stuck to the eye (the first version did exactly that in Chapter II).
- The same nine colours tint the ambient light of moving things, never below 60 % (they must stay readable).
- Goggles and the opening film use the old even haze (`flat`). No volume, a stale one or `air.on = false`: the shader keeps the old formula.

## 3. The walls (`bake/bake_lightmaps.mjs`, Chapter I)

Re-baked with the lit haze as the ambient light: between a wall and what it faces the haze takes a little light away and gives its own. The flat fill went
from 0.6 to 0.2 (it only keeps the deepest corners readable), bounces from three to four, more rays in every pass. The overall exposure is about the same;
shadows are deeper and lit pools brighter.

## 4. Chapter II

Its walls had no baked light at all. `bake/bake_gi.mjs --chapter 2` now bakes corners, light bounced from the lamps and the light from above
(`gi_ch2.bin`, 200 kB, loaded only in Chapter II). The baked lamp light goes out with the lamps.

## Re-baking

The game checks that a bake belongs to the level and leaves a stale one off (console warning; the tests fail). After moving solids or lamps:

```
node tools/abyssal-tether-3d/bake/bake_air.mjs                 # both chapters, seconds
node tools/abyssal-tether-3d/bake/bake_gi.mjs                  # Chapter I
node tools/abyssal-tether-3d/bake/bake_gi.mjs --chapter 2
node tools/abyssal-tether-3d/bake/bake_lightmaps.mjs           # Chapter I, a few minutes
```

Tests: `tests/render/test-air-light.mjs`, `tests/render/test-lighting.mjs`.
