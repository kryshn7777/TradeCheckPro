# Pitch

A cave-exploration demo on its own page (`public/pitch/`, live under `/TradeCheckPro/pitch/`). It shares nothing with The Lantern but the Mason,
the gloves, the recorded sounds and three.js, which it loads from `public/abyssal-tether-3d`. The Lantern's main menu has a button that leads here, and
every menu here has one that leads back.

- **The descent**: ten rooms, about 255 m from top to bottom. Only the room you are in and its neighbours are loaded.
- **The end** (`src/end.js`): there is daylight; the torch dies; something comes into the light. The ledge breaks, a river takes you (the room `river`), and it falls into the last hall (`hall`),
  where eyes open in the dark, one pair after the other. Both falls happen behind closed eyes and nothing ever turns your head, for those who wear a headset. `crowd.mjs` makes the others: some have
  bodies, most are only eyes. The last card leads to the shop that stands in `src/store.js`; without one it has no button. Nobody walks to these two rooms (`after: 1` in `cave.py`).
- **Who was here before** (`src/places.js`, only numbers and words): four small camps besides the Lost Camp, a note in that one which you read by your torch (`src/note.js`), and 33 places where a
  battery can lie. One of every three is taken, by chance, so no two runs are alike and none is unfair: 11 batteries, never more than 80 m apart.
- **Real stone**: the walls are whole scanned cliffs at their true size. `bake.py` cuts their relief into the cave's shape, `src/rock.js` lays the same
  pictures over it in the same place, and a second scan, taken from an arm's length, over that. The small pictures load first, the 2k ones after the start.
- **No picture is stretched, none comes round again** (`src/grit.js`, for the screen and the headset): two small cubes of noise, made when the game starts, hold the grain of stone and the
  way it breaks in all three directions. Where the rock turns away from a scan, and for all dripstone, it is made of them instead, in the scans' own colours; they also give the
  grain close by. On the ground a scan is laid from two places, each turned its own way, the higher stone over the lower.
- **Filmed by a camera on your chest** (`src/bodycam.js`, a setting; on a screen only): hands and torch go where you look, the camera follows a moment later, feels every step, leans and
  breathes ("Camera shake" says how much; none of it for those who ask their system for less motion). Its lens (`LENS` in `src/post.js`) sees 85 degrees and bends them, so the middle stays as large as it was; the
  corners are dark and round, strong light runs out to white, the eye adapts slowly, fast turns blur. No grain. The dot marks where you aim, which is not always the middle.
- **One shape for everything**: `cave.py` describes the rooms, `field.py` turns them into a distance field, `bake.py` makes from that field the rock you
  see, the light and occlusion on it, what you bump into, and the places the Mason can crawl to.
- **The Mason bleeds** (`src/blood.js`): blood hangs in strands from its jaw, drips, pours while it roars and flies when it strikes. Where it lands the rock itself turns red
  (`GORE` in `src/rock.js`), and what a hollow cannot hold runs on downhill.
- **It lives by your light** (`src/mason-mind.js`): with the torch off the Mason goes its way along the walls and does not notice you, however near it comes. A lit torch nearby makes it
  stop and turn its head towards you; put the light out in time and it goes on, otherwise it hunts for as long as there is light, and searches a few seconds after that.
- **It climbs on its own legs** (`src/mason-legs.js`): all 36 look for a hold of their own in the rock as they swing forward. A hold has to be within reach of that leg's bones, face the
  claw, and have rock around it rather than a gap; the claw goes some seven centimetres in and stays where it is until the leg lifts again. One of a pair holds on while the other
  steps. The body hangs on the legs that stand: it is pulled along in heaves, sags away from the wall and leans with them. Step sounds and falling grit come from where a claw strikes.
- **The torch runs on batteries** (`src/battery.js`): 170 s each, weaker and yellow in the last quarter. You carry three spares at most; R changes one (in a headset: hold the torch hand's
  trigger), and for a second and a half you stand in the dark. Eleven lie in the cave, each with a small light that blinks (`src/spares.js`).
- **Afraid to lift the torch** (`src/mason-fear.js`): what the Mason does because you look at it. Found by the light it stops dead and only its eyes move; as long as you
  hold the light on it, it stays and shows you things with its hands; look away and it comes. Now and then the torch fails, and when it is back the Mason is nearer or in
  another pose. Its head leans as yours does, half a second late. Cramps run down its body and burst. `src/mason-jaws.js` grows spikes on its big mandibles, two small ones out of its chin, and puts
  a few fingertips of the model back on the right finger. The big ones stand half closed, their points on you; they open wide only before it strikes. Lost voices (`assets/sfx/lost_*.ogg`) call from the dark.
- **Graded like a camera's picture** (`src/grade.js`): one colour grade for the screen and the headset. The dark is pale and a little cold, the stone keeps its colour and a little old
  dirt, light goes toward white. The numbers are in `TONE`.
- **The cave comes loose** (`src/debris.js`): stones break off the roof, bounce, roll and break; grit and dust follow. Roars, blows and time set it off. `src/shake.js` is what goes
  through you then: on a screen the view trembles (a setting); in a headset the view never moves by itself, there the hands feel it and the torch fails.
- **The waterfall is a fluid** (`src/water-sim.js`, drawn by `src/fall.js`): up to 2,400 parcels of water that drag each other along on their way down, and shallow water on the real rock
  below. About 0.7 ms a step. `fall.mjs` cuts the floor it runs on out of the baked rooms.
- **No grain**: nothing in the picture is made with visible noise, and nothing is drawn finer than the picture can show. Scans are read a little wider than one point of the picture, where
  bumps turn within one point their shine is spread (`lights_physical_fragment` in `src/rock.js`, `rough` in `src/vr/look.js`), and there is no film grain over it.
- **The pools are mirrors** on a screen (`reflect` in `src/post.js`, pictures "Good" and "Best"): the cave is drawn once more, turned over at the water, and only while a pool is in sight.
- **Sound all round you** (`src/ears.js`, wants headphones): every sound has its place and stays with what makes it; rays feel for the rock round you and each wall sends back its own
  echo, from its side, as late as it is far; what sounds behind rock comes out of the opening it would really come through; wind and, now and then, something else goes round your head.
  All of it takes about a tenth of one core. If the device takes the sound away, or it gets stuck, `watch()` in `src/sound.js` brings it back; if it cannot keep up, it does with fewer voices.

## In a headset

The same page is a VR game (`src/vr/`). On a headset's own browser it opens that way; on a PC with a headset the title has a "Play in VR" button (`?vr`).

- **One picture, no layers**: a phone chip cannot afford the screen version's eight passes twice, so `vr/look.js` gives every material its own light, shadow,
  mist and film curve, and both eyes are drawn straight to the glasses. `light.mjs` makes rooms of their own for it (`data/vr/`): three levels
  of detail for every cell of 3 m, one draw per room.
- **Rock one can look at from a hand's breadth**: `relief.mjs` cuts the rock into small pieces, rounds the folds and moves every corner by the height
  the scans have there (`heights.py`). No picture is laid on walls and boulders: how they are broken, their cracks and their grain are noise that goes right through them (`rock()` in `src/grit.js`).
  Scans lie only where the ground is level. `stones.js` strews loose stones, each one of 28 shapes that were scanned (`shapes.py`) and each with its own colour. Over the ground the shader follows the line of sight down between the stones of the
  picture, for each eye by itself, and back up to the torch (parallax occlusion mapping). Levels of detail have no seam and no grain (`vr/lots.js`, `fold.mjs`): the
  coarser rock is the finer one with corners folded into their neighbours, so every corner knows where it goes, and slides there as you step back. When all of a cell's have arrived,
  the next level takes over, and it is the same surface, triangle for triangle. Full detail reaches 5.2 m from your head (14 m on a PC), twice as far as it used to. The Mason's two models do the like (`src/mason-slide.js`). `?vr&lod` paints them in colours.
- **What it costs**: nearly nine tenths of the graphics chip's work is painting the stone, pixel by pixel; triangles are about a tenth, there are 50 to 90 draw calls, no layers over
  the picture, and everything there is more than one of is instanced. So `vr/look.js` works out the light first and paints no detail where it is as good as dark, a headset of its own
  (`LITE`) reads half as many pictures for each point, rooms are unpacked on a second thread (`vr/load.js`), and everything is drawn once before the game begins, so nothing is built during play.
- **When a headset cannot keep up** it gives up the least missed first (`EASE` in `vr/headset.js`): the rim of the view, how fine the picture is, the looked-into ground, the reach of
  full detail, sharp slopes. The pause sheet shows the frame rate, and "Picture" there can be held at the best or the fastest.
- **Your hands**: the launcher and the torch point for themselves. Squeeze a grip at the rock and that hand holds on while you pull yourself along; squeeze the
  torch hand at your own rope and haul. `vr/headset.js` has all of it: body, height, turning, the narrow view, what the controllers feel like.
- **Menus and hints** are sheets in the cave (`vr/panel.js`), made from the same cards as the ones on the screen. Depth, flares, health and grip are on the wrist.

| Do this | Command |
| --- | --- |
| Check everything (seconds, no browser) | `node tools/pitch/test.mjs` |
| Play it in a headset that is not there (half a minute, a browser without a screen) | `node tools/pitch/headset.mjs` |
| Measure what each ear gets (half a minute, the same) | `node tools/pitch/ears.mjs` |
| Check the battery and the Mason in the dark (three seconds) | `node tools/pitch/dark.mjs` |
| Play the end, on the real page (half a minute; `vr`: in a headset that is not there) | `node tools/pitch/ending.mjs [vr]` |
| Make the packages for Steam and the Meta store (`docs/pitch/STORES.md`) | `node tools/pitch/pack.mjs steam` or `meta` |
| Watch the robot go down | `node tools/pitch/bot.mjs v` |
| Get the scans | `python3 tools/pitch/fetch.py WORK`, then `rocks.py WORK` and `textures.mjs WORK` |
| The things in the camps, and the note | `python3 tools/pitch/props.py WORK`, `note.py FONT.ttf`, then `light.mjs things` |
| The eyes and bodies in the last hall | `node tools/pitch/crowd.mjs` |
| A room that is new, without touching the others | `bake.py WORK room`, then `bake.py WORK field+` |
| Bake again after changing `cave.py` | `python3 tools/pitch/bake.py WORK [rooms]`, then `bake.py WORK field nav`, then `python3 tools/pitch/mend.py` (no rock may hang in the air, or be open where one sees it) |
| The shapes of the loose stones | `python3 tools/pitch/shapes.py WORK` |
| The headset's rooms again, after that | `python3 tools/pitch/heights.py WORK`, `npm i --no-save meshoptimizer`, then `WORK=... node tools/pitch/light.mjs [rooms] [things]` |
| The floor under the waterfall again, after that | `node tools/pitch/fall.mjs` |
| The Mason's crawl again (`src/crawl.js` plays it) | `python3 tools/pitch/crawl.py` |
| The lost voices again (wants ZONOS3-Mini) | `AT3D_ZONOS_DIR=... python3 tools/pitch/voice.py TAKES [lines]` |

In the page's address: `?q=low|medium|high` picks the picture quality, `?vr` and `?vr=0` the headset version or not, `?q=vr|vrpc` its quality (a headset of its own, one on a PC), `?mason=off` takes the Mason out, `?fixed` keeps the resolution from adapting.
