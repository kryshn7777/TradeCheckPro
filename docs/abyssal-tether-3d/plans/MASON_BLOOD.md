# The Mason's blood

Blood runs from its lower jaw all the time. When it hangs over you without a sound, the drops are the only warning.

| Part | File |
|---|---|
| Strands, drops, stains | `src/sim/masonOoze.js` |
| The pools on the floor, a fluid | `src/sim/bloodPool.js` |
| Drawing: strands and drops, stains (two draw calls) | `src/render/oozeView.js` |
| Drawing: the pools (one draw call, two triangles per wet cell) | `src/render/bloodPoolView.js` |
| Wiring, haptics (`?ooze=off`) | `src/oozeGlue.js` |
| Sounds: the drip, the drop on you, the cracking neck | `src/audio/oozeSfx.js` |

## What happens

- Eleven strands hang from places on the two halves of its jaw. They swing with the head, grow, tear and drip. The mouth opening, a blow and a wound throw more.
- A drop leaves a stain where it lands, on floors and walls. Stains grow, run together and fade after 75 seconds.
- Over you (`masonPattern.js`, mode `above`): the first drops land beside you, the next ones nearer, and after about seven seconds they land on you, with a buzz in both hands and the caption "[SOMETHING WARM DRIPS ON YOU]". Look up and it drops.

## On the floor

Request: "The blood from the Mason needs to be poured on the floor. It passes through now, make a low resolution fluid simulation."

- **Strands stop at the floor.** One that reaches it lies on it and pours into the pool there. An open mouth pours in streams.
- **Pools are a fluid:** shallow water made thick, on up to five patches of floor, each 44 x 44 cells of 12 cm, 30 steps a second. A cell knows the height of the stone under it.
  Blood runs to the lower neighbour, the faster the deeper it is, until a film of 2.4 mm is left.
- So it spreads with tongues along the unevenness of the stone, stops at walls, runs down steps, and at an edge it drips to the ledge below and makes a pool there.
- Blood on a wall: half of it reaches the floor under it.
- It dries (a film in about a minute and a half), the mark stays 45 seconds longer. The oldest pool makes room for a new one.
- Cost: about 0.06 ms a frame on the test machine, no garbage. Drawn from a small texture of the depths, read smoothly, so no grid shows.

Tests: `tools/abyssal-tether-3d/tests/creature/ooze.mjs`.
