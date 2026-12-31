# Tethers: tie one thing to another

> "Rope gun grabs objects. Press button it shoots, move pointer somewhere and release button the object gets attached (like Just Cause 3). This can be done 3 times totally and a button removes all tethers. The Mason can be attached like this, but the faster it is the easier it escapes (10 seconds at most, 3 at least), with a cooldown of 3 seconds per tether. And a button reels in objects." / "Mason must react to tether more differently the deeper."

## What it does
| | |
|---|---|
| Press | A hook flies from the left gun to what you point at (42 m). |
| Point | A mark lies where the second hook would bite: green it will, red it will not. |
| Release | The two are tied. The rope is as long as the gap plus a little slack. |
| Three at once | Then the gun refuses until one goes. |
| 3 s between shots | Also after a rope is torn. Three rings under the crosshair and three lamps on the gun show it. |
| Cut | Takes every rope down. |
| Haul | Every rope shortens. |

| | Tie | Cut all | Haul |
|---|---|---|---|
| Quest | hold X (left hand points) | X twice | hold Y while something is tied |
| Keyboard | hold Z or the middle mouse button | X | hold U (or Tab) |
| Touch | TETHER: hold, drag, let go | CUT | REEL |

## The Mason
- Held **3 to 10 seconds**: 10 s at 2 m/s or less, 3 s at 13 m/s or more, in a straight line between.
- Never more than 10 s in one go with the same ropes; a fresh rope is good for at least 3 s.
- A quick tap (both hooks in the Mason) pins it to the nearest stone.
- A rope between two walls is a snare: if it runs through it, it is caught by the middle.
- Hauled at least 2.6 m into the wall, it is slammed: one wound, stunned.

What it does about it depends on how deep you have been (`Creature3D.deep`, 0 to 1):

| Depth | On the rope | Torn loose |
|---|---|---|
| Near the top (< 0.25) | **panic**: bolts away from you, whips, wails | runs, and hides |
| Middle (< 0.5) | **heave**: throws itself at you, is snatched back, again | angry: faster for 8 s |
| Far down | **still**: stops dead and only looks, its mouth coming open; then **bite**: gnaws the rope; then **rage** | is already on its way to you |

## Its voice, its eyes
- `audio/masonVoice.js` plays recordings (`assets/audio/sfx/mason_*.mp3`), built by `tools/abyssal-tether-3d/sfx/build_mason_voice.py` from CC0 recordings of people screaming and animals growling. Three voices by depth: lower, longer, about 7 dB louder from top to bottom. The old synthesised call sounds only until the clips are there.
- The eyes get redder and burn harder with depth (`uDeep` in `masonMaterial.js`), and so does the light it throws on the walls (`auxShadowLogic.js`).

## Where
`sim/tethers3d.js` (rules), `sim/creature3d.js` (`bindRope`, `_ropeBeat`, `ROPE_BEATS`), `tetherGlue.js` (input, gauge, haptics), `render/tethersView.js` (ropes, hooks, mark, lamps: 3 to 7 draw calls while in use, none otherwise), `audio/tetherSfx.js`. `?ties=off` turns it off. Test: `tests/creature/tethers.mjs`. The camera never shakes (VR comfort).

## Sound sources (Freesound, CC0, by way of the FSD50K set)
| id | title | by |
|---|---|---|
| 104033, 104032, 104029 | Scream_aaa-1, Scream5_Hissy, Scream2_Hissy | RutgerMuller |
| 433735 | Shrieker screeching scream | Voices_Of_Marz |
| 276577 | Dragons Dying Breath | MickBoere |
| 326743 | Beast Roar from raw to finish | cylon8472 |
| 410343 | Roar | waxsocks |
| 394732 | inhale | inseedee |

## Not done yet
Loose objects to tie and haul (crates, barrels, urns), and puzzles that need it.
