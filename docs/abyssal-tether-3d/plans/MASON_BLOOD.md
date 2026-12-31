# The Mason's blood

Blood runs from its lower jaw all the time. When it hangs over you without a sound, the drops are the only warning.

| Part | File |
|---|---|
| Strands, drops, stains | `src/sim/masonOoze.js` |
| Drawing (two draw calls, about 2,000 triangles at most) | `src/render/oozeView.js` |
| Wiring, haptics (`?ooze=off`) | `src/oozeGlue.js` |
| Sounds: the drip, the drop on you, the cracking neck | `src/audio/oozeSfx.js` |

## What happens

- Eleven strands hang from places on the two halves of its jaw. They swing with the head, grow, tear and drip. The mouth opening, a blow and a wound throw more.
- A drop leaves a stain where it lands, on floors and walls. Stains grow, run together and fade after 75 seconds.
- Over you (`masonPattern.js`, mode `above`): the first drops land beside you, the next ones nearer, and after about seven seconds they land on you, with a buzz in both hands and the caption "[SOMETHING WARM DRIPS ON YOU]". Look up and it drops.

Tests: `tools/abyssal-tether-3d/tests/creature/ooze.mjs`.
