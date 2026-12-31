# The stylized look (ink outlines, paint, light in steps)

Request: "The game still looks awful maybe add a stylized shader with outlines and shading (should be reversible)".

## Switching it

- **Settings, Display, Look**: Stylized (default) or Realistic. Takes effect at once, in a run or on the title, and is saved.
- **O** on a keyboard toggles it. In a headset: the Display page of the settings on the wrist menu ("Living flame" moved to the Assist page to make room).
- `?style=ink` / `?style=real` in the address wins over the saved setting.

Stored as `settings.artStyle` (`'ink'` | `'real'`). The realistic look (`DARK_REALISM_LOOK.md`) was not changed: with `real` every frame is drawn exactly as before.
It is a separate switch from `settings.look` / `?look=`, which picks the light and film numbers under it.

## What it does (flat screen: `src/render/inkStyle.js`)

The realistic frame is the drawing's model. Nothing in the world knows about it.

1. The scene is drawn into a buffer, with its depth.
2. **Paint**: each pixel takes the calmest of the eight (six on the middle tier) wedges around it. Stone, cloth and skin turn into brush strokes, edges stay hard. The low
   tier skips this.
3. **Ink**: lines from the depth alone. `1 / distance` is a flat plane on the screen for every flat surface, whatever its slant, so its bends are corners and its jumps are
   outlines. There are no false lines on floors seen at a low angle. Lines sit on the far side of a shape, so ropes and chains are never eaten; they are thicker on near
   things and end where the haze takes over.
4. **Press**: the light in five steps. In the shadows the border between two steps breaks into hatching strokes that lie on the walls and floors (world space: they do not
   slide with the view). Pale colours gain, strong ones (the lantern's orange) are held back, darks lean blue. Only what glows gets brighter than `top`.
5. Captions, health, marks and fades are drawn on top, untouched.

The depth of field is off while the drawing is on (a drawing is sharp all over), and so is the film grain.

## In a headset (`src/render/inkShade.js` `installInk`)

A full-screen pass costs too much on a Quest, so the same steps, colours and strokes run inside the tone mapping step of every standard material, behind one uniform
(`uInkVR.x`; 0 = the realistic picture). No extra draw calls, no second set of programs. Outlines come from two places: where a rounded surface turns away from the eye
(`ndv / fwidth(ndv)` is that distance in pixels), and the edges of the stone boxes, which know their own size. Flat-sided props without either get the steps and the strokes but
no outline.

**Not measured yet:** the frame time on a real headset. If it is too slow there, the governor and the Low setting already drop the strokes.

## The Mason draws itself (`atDread`)

Request: "The shader makes the Mason less menacing, make it more terrifying under the shader. A lot of lines on its face currently."

The steps, hatching and lines that suit masonry made its face a grey scribble. Its materials (and its blood) now carry the define `AT_DREAD`, and the tone
mapping step hands them to a drawing of their own:

- **Black first.** One hard light from below, on one side. Folds, holes, everything that turns away from the eye: black.
- **Then three things only:** bone and teeth in a warm white, meat in pure red, skin in one grey that fades out of the black.
- **Eyes:** one burning red with a black pupil in a black socket, one dead and white.
- **No lines over it.** Only where one limb passes before another. Around the whole of it runs one heavy, uneven black edge.
- **It comes out of the haze first:** the air takes half as much from it as from the walls.

On the flat screen it tells the page with its alpha (0 = drawn already; the joints of the stone use 1 to 0.4). `bloodBlend()` writes the same mark for blood, so blood
stays red in every area's colours. All colours and limits: `DREAD_INK`. The realistic look is unchanged.

## Not grey, not black

Request: "Brainstorm what can be done to improve visuals some looks so grey-ish and unable to see". All eight areas were photographed in four directions each and measured
(upper three quarters of the picture, without the hands). Two causes, five answers:

- The lamp is orange, the shadows are blue. Where the two meet they cancel each other out: **grey**. The same between two areas whose colours are opposites (teal + rust).
- The darkest shadow was black and so is the pen: an outline on black is **invisible**.

| What | Where |
|---|---|
| **A third colour per area** (`mid` in `INK_PALETTES`): a middle tone that has no colour of its own takes the place's | `atPress`, not within 0.75 to 1.5 m of the eye (your hands) |
| **Borders go round the colour wheel** (`blend`), long ways through violet, and more weakly there; a place is itself soon after its border | `setPalette` |
| **Dark things are a dark colour** (`INK.deep`): the area's shadow colour, one tone for the top of a block and one for each flank (`atSide`), so corners show without light | `atPress` |
| **Darkness by distance** (`INK.deepFar`): 30 % of it is left at 34 m. The Mason is not lifted at all: it is the only black thing in a dark room | `atPress` |
| **Calmer far stone** (`INK.calm`): the light goes softer from step to step with the distance, so the grain of a scan is no longer black and white dots | `atPress` |
| **A gold edge** on what can be taken or used: loot, weapons, knockers, fuel, climbing holds, and bells, weights and gates until they are done | `markMaterial`, see there |

Measured on the same 32 views (per cent, areas 1 to 8, then the mean):

| | before | after |
|---|---|---|
| Practically black (luminance under 0.06) | 15 21 30 38 28 40 14 16, **25** | 6 10 7 10 8 14 5 8, **8** |
| Grey (saturation under 0.25, of what is lit) | 17 2 13 11 28 31 58 14, **22** | 14 1 9 0 11 4 12 7, **7** |

Cost: 1 % of a frame (area 5, software rendering, old and new taking turns).

## What it costs, and what it no longer computes

Request: "Now reason well with images and reduce unnecessary performance consumers by looking at the new shader."

Every part of a frame was switched off on its own, timed, and the two pictures compared. Drifting dust alone changes 1 to 2 % of the pixels between two pictures of the same
thing: a part that changes no more than that is not seen. The world itself is about nine tenths of the frame (the paint and the press 7 to 9 %, all shadows 1 %), nearly all
of it the stone's own shading, so that is where the cuts are.

| Part | Share of the frame | Seen in the drawing | Now |
| --- | --- | --- | --- |
| Planar mirror (the whole place drawn a second time, 1024 px, every frame) | 54 % in the flooded area | its puddles only: black mirrors | off: they are blue water with the lamp's glint, as elsewhere |
| 8x sharpening of the noise picture, read a dozen times in every pixel | 11 % | no (soft clouds) | read plainly, in both looks |
| Steep parallax, detail grain, bevelled box edges, wisps in the haze | 5 to 8 % | no, checked 1.6 m from a wall | off while the drawing is on (`renderer3d.js` `_driveSurfaceLook`) |
| Puddle lookup in dry places | two reads a pixel | no (same result) | skipped, in both looks |
| The sky's three rings of arches, drawn first and then covered | the whole screen | no | drawn last, only where they show |
| Paint | 33 reads, now 25 (middle tier 19) | no | neighbouring wedges share a read |
| Search for the Mason's edge | 8 reads in every pixel | only at the Mason and its blood | only where the brush touched one of them |

Tried and **kept**, because the picture suffers: the roughness that calms glints (white sparks along beams without it), reflections on metal (it turns black), the noise itself,
the 4x edge smoothing (thin lines break up), the sharpening of the stone scans (costs nothing).

Frame times, old and new version in turns on the same machine, software rendering at 640 x 360 (ms; **only the ratio means something**, a graphics card weighs the parts differently):

| Area | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | headset version, areas 1 / 4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| before | 1491 | 1505 | 1624 | 3174 | 3300 | 1719 | 1495 | 1238 | 1226 / 1332 |
| after | 954 | 1208 | 1045 | 1103 | 941 | 1100 | 1113 | 946 | 813 / 980 |

(The view in area 5 stands at the border of the flooded one: the mirror was on there too.) F3 shows the frame rate in the game. **Not measured on a real graphics card or Quest.**

## Numbers

All in `INK` (`inkShade.js`). `renderer.ink.show = true` shows the lines alone; `renderer.ink.forceVR = true` shows the headset's version on the flat screen.
A failing pass switches itself off and the realistic frame is drawn instead.

## Level 1, area by area (drawn masonry, colours, distance)

A tour of all eight areas showed three weak spots. The paint melted the paving, so every floor read as sand; every area was one hue; near and far had the
same weight. All of it is data in `src/data/areas.js`, per area, for level 1 only (level 2 has no entries and stays as it was).

- **Drawn masonry** (`JOINTS`, `render/areaStone.js` `atSlab`): block sizes per floor and wall, joints in pen, a tone and a slight warmth per slab, a light
  worn lip. A floor changes its stone slab by slab, not in clouds. The joints do not go through the paint: the stone writes them into the alpha of the scene
  picture, and the pass adds them to the ink. Far floors lose their joints; on far walls the blocks double in size instead. Broken Gallery and the Nave have
  square tiles in two tones; under broken plaster there is brick.
- **Colours** (`INK_PALETTES`): the shadows lean to one hue and the lit side to another from the other side of the wheel, at the same lightness. None of it
  through the night vision goggles.
- **Distance** (`atFar`): from 9 m on things sink into the haze colour of the place, ink included; what glows shines through.
- **Openings into nothing** (`patchVoid`): a round building without top or bottom stands behind every opening: three rings of pointed arches, the near one dark
  and inked, with lit ledges, reveals and railings, the two behind it paler, a lamp in a window here and there. It is drawn on the sky dome after the fog, so
  no fog hides it, and equally light in every area (only its colour is the area's). The great hanging shapes in front of it (`patchFar`) are darker than all
  three rings and no longer stand closer than 55 m to the wall, where one of them alone filled a window.
- **Waterfalls** (`waterView.js`): strands with hard edges and gaps, ragged sides, foam where they land. They were pale bars.

The realistic look has none of this (the same uniforms are 0). In a headset the joints, colours and distance work inside the materials; the extra cost is two
noise reads per stone pixel, four on floors. **Not measured on a real Quest.**
