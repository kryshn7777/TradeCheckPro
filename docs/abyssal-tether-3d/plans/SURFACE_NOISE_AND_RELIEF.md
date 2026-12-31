# Surfaces of Chapter I: noise, relief, mirror, statues, wind

> "I need PBR materials, GPU instancing, roughness, normal and procedural noise for almost every object depending on their purpose. Add wind particles to the
> camera. Basically we are x10 the graphics from before. After all I need to make the models much more detailed like the windows and statues."

Chapter I only: Chapter II switches all of it off through one uniform each (`driveNoise`, `driveRelief`, `PlanarReflection.update`, `heroesOn`), so it can be
turned on there by dropping the `chapter === 2` test and re-measuring its budget.

| What | Where | Switch |
| --- | --- | --- |
| Procedural noise on stone and iron: hewn relief, wandering joints, damp run-off, rust, hairline cracks, drifted dust, moving mist | `surfaceNoise.js`, spliced into `materials.js` | `?noise=0` |
| Relief: 12 materials (iron, steel, brass, wood, bone, cloth, leather, stone, paint, rope, chitin, ceramic) as normal + height + wear + roughness + metal, triplanar, close up | `reliefMaps.js` (`REL`, `attachRelief`) | `?relief=0` |
| A true mirror in the wet floor under you | `planarReflection.js` | `?planar=0` |
| Sculpted saints, atlases and tracery windows | `heroPlan.js` (placement), `heroView.js` (one batched draw, three levels), `heroes.glb` from `build_heroes.py` / `statue_sculpt.py` | `?heroes=0` |
| Many different props in one draw, only the near ones cost anything | `windowPack.js` | |
| Wind: streaks and flakes past the eyes, lit by the lantern, turning with gusts, squalls and your own fall | `windGusts.js` | reduced effects |
| The characters: Mason v3, Usher v2, Dresser v3.1, the hunter roach | `mason_sculpt.py`, `usher_sculpt.py`, `dresserView.js`, `skitterlingModel.js` | |

## Rules

* **No new texture units on the level's programs.** The noise pack took the old macro noise's sampler; the relief is ONE texture array for every object. The busiest
  program uses 13 of the 16 units a headset guarantees.
* **What a thing is made of decides its layer**, not what it is: `attachRelief(mat, { layer, metalLayer })`; a model with several materials gives a GLSL expression
  per vertex (`expr`, see `facilityKit.js`, `dresserView.js`).
* **Off means off**: strength 0 is one uniform branch.
* Deterministic (seeds, never `Math.random`), nothing allocated per frame.

## Floors: what the mirror taught

* The section's reflection probe is a painted room (windows as bright panels, lamps as discs). Read sharp by a wet floor it showed as **a white box with corners**. The
  mirror now replaces it entirely where it reaches; elsewhere the probe is read blurred with its highlights rolled off.
* three.js sizes glow sprites from the canvas' height alone. In the smaller, wider mirror picture they were three times too wide: flat discs. `pointScale` gives them
  the angular size they have on screen.
* On Quest the picture is 384 px: the trifles are left out (`SKIP_LITE`), the Mason and the statues are their far models (`mirrorLod`), and it is not redrawn in the
  same frame as the shadow map.

## Quest budget (<= 150 calls, <= 350 k triangles, both eyes, shadow map and mirror included)

Measured in the running game, quest tier, the Mason 6 to 10 m away in view, the worst of four directions at each section's start. Both eyes = 2 x the main picture +
the shadow map + the mirror. Desktop camera (70 degrees, 16:9), a little wider than one eye of the headset. **Not measured on a headset.**

| Section | Before: calls / triangles | After: calls / triangles (mirror and shadow in turns) |
| --- | --- | --- |
| S1 | 145 / 426 k | 128 / 329 k |
| S2 | 153 / 512 k | 130 / 313 k |
| S3 | 160 / 328 k | 132 / 238 k |
| S4 | 167 / 487 k | 128 / 256 k |
| S5 | 140 / 319 k | 118 / 196 k |
| S6 | 138 / 379 k | 118 / 188 k |
| S7 | 149 / 327 k | 115 / 182 k |
| S8 | 117 / 292 k | 104 / 184 k |

In the single frame after a jump to another place the mirror and the shadow map may still coincide (S1: 144 calls, 360 k).

What brought it down: the Mason's 64 k model is for the desktop, the headset draws his 22 k one at every range (side by side they differ only within 3 m); the mirror
rules above. The desktop is unchanged.

## Tests

`tests/render/test-surface-maps.mjs` (noise, relief, mirror), `tests/render/test-heroes-wind.mjs` (windows, statues, packs, wind), `test-surface.mjs`, `test-mason-v3.mjs`,
`test-usher-view.mjs`, `test-glb-usher.mjs`, `creature/skitterlings.mjs`.
