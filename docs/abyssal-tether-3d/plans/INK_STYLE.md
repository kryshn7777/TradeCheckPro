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
2. **Paint**: each pixel takes the calmest of the eight (five on the middle tier) wedges around it. Stone, cloth and skin turn into brush strokes, edges stay hard. The low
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
- **Openings into nothing** (`patchVoid`): the sky dome shows three rows of arcades, one paler than the other, where there was a flat rectangle.
- **Waterfalls** (`waterView.js`): strands with hard edges and gaps, ragged sides, foam where they land. They were pale bars.

The realistic look has none of this (the same uniforms are 0). In a headset the joints, colours and distance work inside the materials; the extra cost is two
noise reads per stone pixel, four on floors. **Not measured on a real Quest.**
