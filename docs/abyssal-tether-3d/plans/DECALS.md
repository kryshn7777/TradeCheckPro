# Cracks and marks

Request: "Let's add some cracks in walls and floors / Make some decals".

## The atlas
`tools/abyssal-tether-3d/build_decals.py` paints 16 marks into one 4 x 4 atlas (colour + coverage, and a normal map so cracks are cut in and salt
stands proud): crack, shatter, leak, moss, blood, soot, claws, crater, spall, open joints, craze, salt, tally marks, drag marks, damp, a broken slab.

    /opt/props/venv/bin/python tools/abyssal-tether-3d/build_decals.py --work DIR [--dry --sheet FILE]
    KTX2_TOOLS=... node tools/abyssal-tether-3d/encode_ktx2.mjs --work DIR --sets decals

## In the level
`src/render/levelView.js`: `DECAL_TYPES` says how likely each mark is on a wall and on a floor and how much it belongs to wet areas. The marks are
drawn from the seed of the level, never hang over an edge, and share one material.

## What the run leaves
`src/freshMarks.js`: a grenade leaves a crater in broken stone, a bullet a chip, a heavy thrown block a dent; the Mason breaks the floor where it
lands, slams or strikes and leaves claw marks where a leg slips. 32 at most, the oldest goes first, one draw call, gone with a new run.

Test: `tests/render/test-fresh-marks.mjs`.
