# Pitch

A small cave-exploration demo on its own page (`public/pitch/`, live under `/TradeCheckPro/pitch/`). It shares nothing with The Lantern but the Mason,
the gloves, the recorded sounds and three.js, which it loads from `public/abyssal-tether-3d`. The Lantern's main menu has a button that leads here, and
every menu here has one that leads back.

- **The descent**: ten rooms, about 255 m from top to bottom. Only the room you are in and its neighbours are loaded.
- **Real stone**: the walls are whole scanned cliffs at their true size. `bake.py` cuts their relief into the cave's shape, `src/rock.js` lays the same
  pictures over it in the same place, and a second scan, taken from an arm's length, over that. The small pictures load first, the 2k ones after the start.
- **One shape for everything**: `cave.py` describes the rooms, `field.py` turns them into a distance field, `bake.py` makes from that field the rock you
  see, the light and occlusion on it, what you bump into, and the places the Mason can crawl to.

## In a headset

The same page is a VR game (`src/vr/`). On a headset's own browser it opens that way; on a PC with a headset the title has a "Play in VR" button (`?vr`).

- **One picture, no layers**: a phone chip cannot afford the screen version's eight passes twice, so `vr/look.js` gives every material its own light, shadow,
  mist and film curve, and both eyes are drawn straight to the glasses. `light.mjs` makes the rooms and the things in them lighter (`data/vr/`): three levels
  of detail for every seven-metre cell, one draw per room. 140,000 to 470,000 triangles and 40 to 80 draws for both eyes and the torch's shadow.
- **Your hands**: the launcher and the torch point for themselves. Squeeze a grip at the rock and that hand holds on while you pull yourself along; squeeze the
  torch hand at your own rope and haul. `vr/headset.js` has all of it: body, height, turning, the narrow view, what the controllers feel like.
- **Menus and hints** are sheets in the cave (`vr/panel.js`), made from the same cards as the ones on the screen. Depth, flares, health and grip are on the wrist.

| Do this | Command |
| --- | --- |
| Check everything (seconds, no browser) | `node tools/pitch/test.mjs` |
| Play it in a headset that is not there (half a minute, a browser without a screen) | `node tools/pitch/headset.mjs` |
| Watch the robot go down | `node tools/pitch/bot.mjs v` |
| Get the scans | `python3 tools/pitch/fetch.py WORK`, then `rocks.py WORK` and `textures.mjs WORK` |
| Bake again after changing `cave.py` | `python3 tools/pitch/bake.py WORK [rooms]`, then `bake.py WORK field nav` |
| The headset's rooms again, after that | `npm i --no-save meshoptimizer`, then `node tools/pitch/light.mjs [rooms] [things]` |

In the page's address: `?q=low|medium|high` picks the picture quality, `?vr` and `?vr=0` the headset version or not, `?q=vr|vrpc` its quality (a headset of its own, one on a PC), `?mason=off` takes the Mason out, `?fixed` keeps the resolution from adapting.
