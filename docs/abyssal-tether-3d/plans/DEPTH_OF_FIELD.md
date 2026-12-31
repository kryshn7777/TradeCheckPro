# Depth of field

`src/render/depthOfField.js`. What you look at is sharp, what is nearer or farther goes soft, and flames out of focus open into discs of light.
Asked for by the owner first as "high depth of field", then "reduce depth of field and set to Low": **Low** is the default on a computer, a hint of a
lens (a far wall spreads over at most 5 pixels at 1080p; High is four times that). The photos below show High.

| The lantern in the opening film | The Mason, with the lens on its face |
|---|---|
| ![](img/dof_film.jpg) | ![](img/dof_mason.jpg) |

## Where it is on

| | |
|---|---|
| Computer, High or Quest graphics | on: `settings.depthOfField` = `low` (default), `strong` (shown as High), `off` (Settings, Display). The first version saved its default as `high`; that word is not a mode any more, so those saves land on Low too |
| Headset | never. Your eyes choose their own focus there, blur you did not make is uncomfortable, and the frame has no room for it |
| Phones and tablets (Low graphics) | never |
| Reduced effects | off |

`?dof=0` switches it off for an A/B photo. Both chapters have it.

## Rules

- **Autofocus**: the distance most of the 21 samples around the middle of the screen share. It is found on the GPU from the depth buffer, so it sees
  everything that is drawn (an item on the floor, the Mason, your own hands). It eases there in about 0.15 s; a warp, a respawn or a new shot is a cut.
- **The opening film names its subjects** (`cam.focus` in `sim/openingCinematic.js`): the cradle, the lantern, the Mason. An autofocus would look
  through the cradle's bars. The aperture is wider in the film, and closes again on close subjects so that the whole subject holds.
- **The hands and the wrist screen** blur by 0.08 % of the picture height at most (High: 0.26 %); the floor at your feet at most 0.25 % (1 %), the background 0.45 % (2 %).
- At speed (8 to 18 m/s) the aperture closes to 70 %, so rings stay readable in a swing.
- **Always sharp**: captions, title, fades, health, night vision (renderOrder 850 and up) and the target marks (`userData.sharp`). They are left out of the
  picture the lens sees and drawn on top of it. A new screen overlay needs renderOrder >= 850 and must be a child of the camera or of the scene.

## How one frame works

Scene into a 4x MSAA target with depth, focus (1x1), prefilter (half size), bokeh (half size, 24 taps on Low and 48 on High, near and far apart), composite, overlays. The
scene target carries three.js' own flag for "the canvas' programs", so tone mapping, grade and colour are the same and no material recompiles.

- Glowing outlines around sharp things were the hard part. Three causes, three cures: a texel is coloured only by pixels as soft as itself; pixels
  next to a sharper edge count for almost nothing (antialiasing has already mixed the edge into them); sharp texels of the half-size picture carry
  the soft background around them, not their own colour.
- Highlights are expanded to light before the blur and back after it, with the same invertible curve, so a flame keeps its strength in the disc.
- The film grain is put back where the blur wiped it, with a small dither against banding in the dark.
- A fault in the lens switches it off and the frame is drawn without it. Entering VR frees its memory.

## Not measured

The cost on a real graphics card. It is four small passes and an antialiased copy of the picture; here it only ran on a software renderer, which says
nothing about real hardware. When the frame governor reports missed frames (level 2) the bokeh uses half the taps.

Tests: `tests/render/test-depth-of-field.mjs`.
