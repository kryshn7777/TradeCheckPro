# Pitch

A small cave-exploration demo on its own page (`public/pitch/`, live under `/TradeCheckPro/pitch/`). It shares nothing with The Lantern but the Mason,
the gloves, the recorded sounds and three.js, which it loads from `public/abyssal-tether-3d`. The Lantern's main menu has a button that leads here, and
every menu here has one that leads back.

- **The descent**: ten rooms, about 255 m from top to bottom. Only the room you are in and its neighbours are loaded.
- **Real stone**: the walls are whole scanned cliffs at their true size. `bake.py` cuts their relief into the cave's shape, `src/rock.js` lays the same
  pictures over it in the same place, and a second scan, taken from an arm's length, over that. The small pictures load first, the 2k ones after the start.
- **One shape for everything**: `cave.py` describes the rooms, `field.py` turns them into a distance field, `bake.py` makes from that field the rock you
  see, the light and occlusion on it, what you bump into, and the places the Mason can crawl to.

| Do this | Command |
| --- | --- |
| Check everything (seconds, no browser) | `node tools/pitch/test.mjs` |
| Watch the robot go down | `node tools/pitch/bot.mjs v` |
| Get the scans | `python3 tools/pitch/fetch.py WORK`, then `rocks.py WORK` and `textures.mjs WORK` |
| Bake again after changing `cave.py` | `python3 tools/pitch/bake.py WORK [rooms]`, then `bake.py WORK field nav` |

In the page's address: `?q=low|medium|high` picks the picture quality, `?mason=off` takes the Mason out, `?fixed` keeps the resolution from adapting.
