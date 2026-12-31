# Night vision goggles and the dark that is made on purpose

> "The levels below are so dark they cannot be seen with normal eyes because the lantern is fading. Night vision goggles are a built-in part of the character's advanced equipment. Make the levels down dark intentionally."

## Fiction

The diver's kit is the Perennial's: tether guns, a bag, a wrist display, a radio that is failing. The visor also carries a low-light mode, an image-intensifier pair that has never been needed on the surface. Below the third section the Ember (the lantern) has less and less to burn: the shaft *takes* the light. The darkness is not a bug of the lamps. It is the design: the Keepers dug a place where a naked eye is not meant to see.

## What the player gets

| | |
|---|---|
| Toggle | Desktop **N** · VR **tap Y** (a hold still recentres) · touch **NV** button |
| Look | A bright, pale green picture in which the unlit stone is visible, light phosphor grain, a soft tube rim, a warm-up bloom, and a panel with your health, pulse and the goggles' cell |
| Cost | A cell: about **2 minutes** of use, trickling back in about **3 minutes** while the goggles are off. Below 20 % the picture stutters (bounded, dips to ~55 %, never a strobe) and a toast warns. At zero they drop and refuse to start until 12 % is back |
| Sound | A thin electronic whine climbing as the tubes warm up, a quicker one down; captioned as `[Goggles whine up/down]` |
| Hint | The first time the depth darkness passes 0.18 (between the third and fourth section) a toast says how to switch them on |

They are for scouting a stretch (find the trigger, see the ledge), not for wearing all the way down: the player decides when to spend the cell and when to climb by the dim lantern.

## The dark, on purpose (`sim/nightVision3d.js`)

`DEPTH_DARK` is added to the difficulty's darkness by `foldDarkness(base, depth) = 1 - (1 - base)(1 - depth)` (neither can lighten the other, bounded at 1):

| Section | S1 | S2 | S3 | S4 | S5 | S6 | S7 | S8 |
|---|---|---|---|---|---|---|---|---|
| depth darkness | 0 | .05 | .15 | .28 | .42 | .56 | .68 | .80 |
| lantern strength and reach | 1 | 1 | .88 | .74 | .60 | .47 | .36 | .26 |
| Normal (base .3) folded | .30 | .34 | .41 | .50 | .59 | .69 | .78 | .86 |

Normal at the bottom (.86) is as dark as the Abyss difficulty is at the top (.85); Nightmare and Abyss go darker still. The menu's drifting background is not darkened. `?deepdark=0..1` scales the depth part (0 = the old levels), for testing and for a comfort setting later.

The renderer reads the section blend by height, so the darkness eases in across a section boundary with the theme instead of popping.

## How the picture is made (no post-processing pass)

> "Night light does not work apart from adding a green layer. I need the scene to get bright as well along with player health status displayed."

That was true: the tint kept only the green channel of a picture that was nearly black, so most of its light was thrown away again. Since then:

1. **The scene is really lit.** While the tubes warm up (`nv.k` 0..1; every number in `render/nightVisionLook.js`):
   - **an infrared lamp in the goggles**: light from the eye on every surface, whatever the lamps of the scene do (`materials.js` `uNvIR`: a few operations per fragment, one uniform, no shadow). A wall in a black hall appears because you look at it;
   - **gain**: the exposure of the whole picture x1.7, up to x2.6 in the darkest places (the tubes turn themselves up);
   - the darkness comes off (`dark *= 1 - 0.92 k`), the baked light x2.6 with a floor, the hemisphere has a minimum (creatures, hands and props), the haze starts farther out;
   - the film look comes off too: no crushed blacks, no dark corners.
2. **A pale phosphor tint** (0.40, 1, 0.52) instead of a pure green: 85 % of a grey picture's light passes. The tube rim only frames the picture (the corners keep 35 % on a monitor, 60 % in a headset). The grain is a third of what it was.
3. **The health panel** (`render/nvHud.js`): HEALTH in percent, a ten-part bar, the pulse with a beating heart, the heart's trace (the same canvas as the wrist screen) and the goggles' cell. Green, yellow under 60 %, red with the words HEALTH LOW under the low line. At the top of the picture (the owner's wish), under the line of the short messages. In a headset a real quad 1.25 m before the eyes, 18 degrees up, so both eyes of a headset agree on where it is (the old cell gauge was a clip-space picture, which two lenses show in two places). At most 15 redraws a second, only when something changed.
4. All programs are compiled at load (the meshes exist visible at construction), so the first toggle never hitches on Quest.

Mean brightness of the same views, goggles off / the old goggles / now (0..255): section 2 29 / 71 / 100, section 4 15 / 61 / 88, section 6 19 / 62 / 88, section 8 45 / 79 / 107. Most of the old number was the grain's green veil, not the room.

**Cost:** +3 draw calls and two full-view fragment passes of trivial shaders, only while the goggles are on or spooling; 0 otherwise. Reduced effects: no grain animation, no bloom, no band, no beating heart.

## Files

`sim/nightVision3d.js` (state, cell, depth tables) · `render/nightVisionLook.js` (every brightness number) · `render/nightVisionView.js` (the picture) · `render/nvHud.js` (the health panel) · `render/renderer3d.js` (depth + goggle lift, `depthF`) · `render/lighting.js` (`setNightVision`) · `game.js` (`_updateNightVision`, lantern fade in `_updateLantern`, views, toasts) · `input/` (`nvPressed`: N, Y tap, touch NV) · `audio/audio3d.js` + `ui/captions.js` (the whine) · `ui/ui3d.js` (controls pages) · tests `tests/bag/nightvision.mjs`, `tests/render/test-night-vision-look.mjs`.

## Not done / honest limits

- Not run on a headset. The VR tube rim, the stereo comfort of the grain and the Y-tap-versus-hold feel need a pair of eyes.
- No bag item recharges the goggles (the lantern battery only feeds the lantern). A "goggle cell" pickup is the obvious next step if the loop wants more resource tension.
- The creatures do not react to the goggles yet (an idea: the Mason's eyes bloom in the picture; a lamp or a flash whites it out for a second).
