# The Mason's body

Everything here is computed each frame from where you are and what it is about to do. It is added to the recorded clips of the head (breathing, chewing, the roar).

| Part | File |
|---|---|
| The gaze, the tilting head, the sections, the mood | `src/render/mason/masonDread.js` |
| The legs | `src/render/mason/masonLegs.js` |
| Wiring | `src/masonAttackGlue.js`, `src/render/masonRigView.js` |

## The head

It looks at you in darts: it holds still, then jumps after you when you have moved about 3 degrees off its gaze. While it stares, the head tips over to one side in small steps, with a crack for each. On the lock (your last moment to dodge) it is upright again at once and does not move.

## The sections

- When the head has found you, each section turns its flank to you, one after the other down to the tail.
- Before a blow, a swelling runs from the tail to the head, faster as the blow comes near. The legs of each section tap as it passes.
- On the lock the whole body clenches. The blow goes through it like a whip. A wound runs outwards from where it was hit.

## The legs

- The claw has its own wrist: flat on the stone it stands on, trailing when the leg lifts, open before it lands.
- A foot that finds no stone where it wants to stand tries six other places in reach. If there is none, the leg paws the air and looks again.
- Slow steps feel the stone first. On walls and ceilings a claw slips now and then and is set again.
- Before a blow the legs dig in wider, one after another. The forelegs come up open towards you, follow you, and shut on you at the blow.
- They hold what the Mason throws, curl up beside a wound, and scrabble when it is on a rope.
- When it hangs over you, one long leg slowly comes down and feels about for you.

The ten legs that carry its weight in the simulation keep their exact footholds. The other 26 do everything described above. All of this is only what you see: the timing and the reach of its blows are unchanged.

Tests: `tools/abyssal-tether-3d/tests/creature/body.mjs`, `tests/render/test-creature-motion.mjs`.
