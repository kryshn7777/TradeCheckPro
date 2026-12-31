# Areas: real stone, its own light, real distance

Request: "The problem is the game feels like it has no depth. All areas look the same blue tiles with polished surfaces. Faking realism so hard but
nah." and "PBR materials".

What was wrong: the whole shaft was built of one painted brick and one painted flagstone; a wet film lay on nearly everything; the picture was graded
toward one cold blue; the fog closed 16 m away, so nothing stood in front of anything.

## Stone
Every area has its own walls, floors, undersides and carved stone (`src/data/areas.js`), from 18 photo scans with full PBR sets (Poly Haven, CC0):

| Level 1 | walls (under them) | floor | light |
| --- | --- | --- | --- |
| 1 The Threshold | pale castle stone (dark rubble) | mossy cobbles, earth | grey daylight from above |
| 2 The Long Swing | broken red brick (old stone) | flagstones | amber lamps |
| 3 Broken Gallery | plaster falling off brick | dirty tiles | sick green |
| 4 The Listening Vault | black cave rock | split rock, water | cyan |
| 5 The Gullet Stair | red strata | worn brick | ember red from below |
| 6 The Two Descents | dark rubble | flagstones, earth | grey, rust |
| 7 The Hollow Nave | pale cathedral blocks | granite | moonlight from one side |
| 8 The Last Throat | big yellow stones | dry earth | gold haze |

Level 2 has seven of its own in the same table.

How it is drawn (`src/render/areaStone.js`): two texture arrays, `areas_a` (colour, roughness) and `areas_n` (normal, height), 18 layers of 1024 px.
The fragment knows its area from its height and its layer from the way it faces. Where a broad ragged noise says so the facing has come off and the
layer under it shows. One layer is read per fragment, whatever shows; no extra draw call, two texture units instead of six. Small strips
(0.6 MB) are there at the start; the arrays (39 MB, about 50 MB on the GPU) load behind the menu, are kept by the service worker after that, and are not
part of the first download, which fell from 79 to 60 MB.

Polish: stone keeps the roughness that was scanned. A wet film only where the table says there is water (the vault, traces elsewhere).

    /opt/props/venv/bin/python tools/abyssal-tether-3d/areas/build_areas.py --work DIR      downloads the scans, evens them out, writes the masters
    KTX2_TOOLS=... node tools/abyssal-tether-3d/areas/encode_areas.mjs --work DIR           encodes and joins the arrays

## Light
Each section has one lamp colour, its opposite in the dark, pools of light with gaps between them, and cold fill lights without a visible lamp. The
fog is thinner (1.6 times the sight) and coloured by the area. All baked light (lightmaps, the grids for moving things, the air) was made again with
the set pieces throwing shadows, the candles giving light and the new stone colouring what bounces (`tools/abyssal-tether-3d/bake/areaScene.mjs`).

## The player's soft shadow
`src/render/bodyShadow.js`: the posed body as ten capsules; for each point of the floor how much of the light they cover. Sharp at the feet, wide and
faint from the head, turned away from the lamps that see the player. One quad, no shadow map, no texture. The carried lantern keeps its own shadow.
