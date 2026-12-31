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

## The spine

Request: "Mason's body curves oddly, the head goes inside its body and twists and turns, compresses and expands. Fix all."

The body used to be sampled from the trail of the head. The trail bunched up when the head hovered, jumped when it struck, and the blocks with it.
Now (`src/sim/bodySolver.js`):

1. **The shoulders are dragged.** The head pulls them on a leash (4.2 m); they only ever go forward and never turn tighter than 2.1 m. Their way is the way
   of the body (`BodyPath`). The head can hover, strike and look round without a kink in the body.
2. **The neck is one curve** from the shoulders to the head, bowed outward when the head comes back over the shoulders.
3. **It lies on the stone** and arches over what is in its way, as before; sharp bends are shared among their neighbours.
4. **`walk()` places the blocks** along the result at exactly their distance. Between two fixed ends (attack poses, tethers) `hang()` does it.
5. **In the view**, after every layer of movement, `settle()` and `settleFrames()` do the same once more: links 95 to 105 % of their length, at most 0.24 rad of roll
   from block to block, and the head looks at most 1.3 rad off its neck.

| Over simulated hunts | Before | Now |
|---|---|---|
| Length of a link | 2 % to 358 % | 98 % to 105 % |
| Sharpest bend in the body, half of the time | 87 deg | 17 deg |
| Roll from block to block, at most | 180 deg | 18 deg |
| Head inside the body | 7.4 % of the frames | 0 in the test, 0.2 % in longer runs (one case, out of your sight) |

Test: `tools/abyssal-tether-3d/tests/creature/spine.mjs`. The small hunters keep their old body.
