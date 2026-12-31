/* THE LANTERN — bake/set_piece_scenes.mjs: what stands on every floor of both chapters, as wishes for plan_set_pieces.mjs.
 *
 *   floor id: 'wish; wish; ...'      wish = kind [side N|E|S|W] [numbers] [q0..q3] [L lift] [x scale] [far]
 *     with a side     its back to that wall; the number is the place along it, -1..1 (x or z grows to the right)
 *     without         standing free at (u, v), -1..1 of the floor's half sizes; q = where its front looks (0 +z, 1 +x, 2 -z, 3 -x)
 *     L 5             hangs 5 m over the floor (kinds that hang on a wall)       x1.4  scaled       far  on the wall across the drop (up to 16 m)
 * The planner takes the nearest place that takes nothing away from the player.
 */
const CH1 = {
  // I: THE THRESHOLD. The last camp of Expedition 41: their stores, their winch, the shrine they asked for luck at.
  's1-threshold': 'winch .62 -.3 q0; crates W -.3; rack S -.62; trunks S .5; barrels E .55; banner S -.05; lectern -.62 -.2; ladder E -.3 L.4; gibbet N .55 far L3',
  's1-sill': 'statue .55 -.45 q0; altar N -.45; candles -.8 -.35; pew -.3 .55 q2; barrels N .55; graves W .2; banner N -.45 L2.1; shrouds N .1',
  's1-pocket': 'scaffold N .1; sled .45 .1; tarp E .1; shoring N -.55; bench -.35 .2; rubble N .75; cart -.75 .3; banner E -.4',
  // II: they fell back here, and held out behind furniture
  's2-landing': 'barricade -.2 -.75; shelf N .3; crates E -.55; cot -.7 .5; brazier .72 .75; banner N -.5; chains 0 0',
  's2-far': 'altar N 0; candles -.35 -.6; candles .35 -.6; lectern .05 -.3 q2; pew -.55 .1 q0; pew -.55 .42 q0; pew .5 .12 q0; pew .5 .44 q0; pew .52 .74 q0; banner N -.6; banner N .62; doors W .55',
  's2-floor-a': 'column -.55 -.55; column -.55 .55; column .55 -.55; column .55 .55; stump 0 -.62; scaffold N -.25; crates N .35; barrels N .55; tarp E -.55; cart .72 .1; shoring S -.4; rubble S 0; idol .2 .62; rack S .45; trunks S .7; gibbet E .3 L2.6; gibbet N .02 L3; banner E -.2; banner E .72; winch -.75 0; brazier .25 -.2; barricade -.3 .3; shrouds E .55; graves S -.75',
  's2-floor-b': 'statue .15 -.6 q0; bones -.75 .1; tomb -.55 -.3 q0; tomb -.1 -.45 q0; candles -.3 -.72; ossuary N .2; graves W .4; banner N -.55; brazier .6 -.6; shelf W -.45; opened -.45 .5; shrouds N .7',
  's2-low': 'pipes W -.62; pipes W -.2; barrels N 0; rubble S -.4; trunks W .5; cabinet W .25; shelf S .5; growth W .78; cot .35 .7; barricade .2 -.6',
  's2-pier-w': 'crates N 0; barrels S 0',
  's2-pier-n': 'tarp W 0; brazier .5 .5',
  's2-pier-s': 'trunks E 0; graves W 0',
  // III: the Masons' yard: blocks, and what they are cut from
  's3-landing': 'bench -.45 -.62 q1; rack E -.6; bench -.4 .45 q1; sled .2 .75 q2; shelf E .5; shrouds E -.25; rubble N .2; scaffold E .15; chains 0 -.4; chains 0 .5; trunks S 0; cart -.3 -.25',
  's3-shelf': 'statue .72 .1 q3; sled -.4 -.6; scaffold W .1; column .5 -.6; idol .1 .7; rack N -.4; rubble N .45; bench -.3 .3',
  // IV: the reading room: they were catalogued
  's4-landing': 'clock S -.92; statue .62 -.62 q0; shelf S -.75; shelf S -.5; shelf S -.25; shelf S .05; lectern -.4 -.05; dinner .05 -.35; cabinet E -.55; trunks E -.1; candles -.65 .2; pew -.6 -.5; chains -.5 0; banner E .4; doors S .4; shelf E .75',
  's4-catwalk': 'barricade 0 -.75; crates W -.4; barrels E .3; winch .2 .7; brazier -.6 .2; chains 0 0; tarp E -.35; rubble W .55',
  's4-cradle': 'bier .5 -.4; candles -.6 -.6; brazier .6 .65; graves W .3; chains 0 0',
  's4-shelf': 'altar E 0; candles .55 -.6; candles .55 .6; banner E -.6; banner E .6; pew -.3 -.55 q1; pew -.3 .55 q1; shrouds N -.4',
  's4-plinth': 'tomb -.45 -.35 q0; candles .55 -.6; graves E .4; brazier -.6 .7',
  // V: something else moved in
  's5-landing': 'wheelchair -.3 .4 q2; graves N .2; shrouds E -.65; brazier -.6 -.35; pipes E .3; growth S .3; cot .2 .72; gibbet E -.2 L2.5; chains 0 .4; cabinet E .62',
  's5-step1': 'shrouds N -.4; candles .3 -.6; banner W 0; crates N .55; growth W .6; pipes N .1',
  's5-step2': 'doors S 0; trunks W -.4; brazier .5 .3; growth S .6; barrels W .3; shoring W 0; gibbet S -.5',
  's5-step3': 'bones -.4 -.5; growth S .4; gibbet E 0 L2.5; shelf S -.3; shrouds E -.2; barricade -.5 .2; cabinet E .5',
  's5-step4': 'barricade -.3 -.4; crates N 0; barrels E -.3; growth E .4; banner E 0; graves N .5',
  's5-step5': 'altar N .1; candles -.35 -.6; candles .5 -.6; banner N -.5; growth W .5; ossuary N .7',
  's5-step6': 'growth S -.3; growth W .6; shrouds W -.2; brazier .5 .2; pipes W -.65; gibbet S .4',
  's5-mouth-w': 'growth N 0; growth S 0; shrouds W 0',
  's5-mouth-e': 'growth N 0; shrouds E 0; graves S 0',
  's5-mouth-n': 'growth W 0; idol .4 0',
  's5-mouth-s': 'growth E 0; rubble W 0',
  // VI: the rooms they lived in, one below the other: beds, surgery, yard, chapel, ossuary
  's6-fork': 'column -.7 -.65; column .7 -.65; column -.7 .65; column .7 .65; idol .1 -.65; brazier -.35 -.6; brazier .4 .62; barricade -.1 .75; crates W 0; trunks E 0; chains .3 0',
  's6-safe1': 'gbed .72 -.45 q0; wheelchair .3 .35 q3; clock N .22; cot -.8 -.45 q0; cot -.6 -.45 q0; cot -.4 -.45 q0; cot -.2 -.45 q0; cabinet W .1; trunks E .1; candles .05 -.7; shelf N .3; dinner .55 -.1; doors N .6; banner N .02 L1.9; barrels E .6',
  's6-safe2': 'wheelchair .1 -.35 q1; clock E .5; table -.6 .1 q2; table -.2 .15 q2; cabinet S -.8; cabinet S -.45; shelf W -.2; brazier .25 .55; cot .6 .3 q2; cot .78 .3 q2; pipes S .1; shrouds E -.3; rack S .45; gibbet W .3 L2.6',
  's6-safe3': 'sled -.7 -.2 q0; sled .15 -.25 q0; bench -.35 -.4 q0; rack N -.1; crates E -.2; rubble W .5; scaffold N .55; column .8 .5; idol -.1 .62; tarp N -.6; cart .5 .45',
  's6-safe4': 'altar S 0; candles -.2 .55; candles .2 .55; lectern .02 .22 q0; pew -.45 -.1 q0; pew -.45 .15 q0; pew .45 -.1 q0; pew .45 .15 q0; pew -.72 .05 q0; pew .72 .05 q0; banner S -.4; banner S .4; graves W .5; doors E .4',
  's6-safe5': 'bones -.6 -.6; bones .6 -.55; statue 0 .2 q2; ossuary N -.62; ossuary N -.32; ossuary N .32; ossuary N .62; tomb -.35 .3 q3; tomb .35 .3 q1; candles 0 -.6; graves E .3; opened .75 -.1; shrouds W .3; brazier -.1 .55',
  // VII: the hall under the bells: the ones who mattered
  's7-landing': 'statue 0 -.62 q0; statue 0 .66 q2; column -.8 -.6; column -.4 -.6; column .4 -.6; column .8 -.6; column -.8 .6; column -.4 .6; column .4 .6; column .8 .6; tomb -.6 -.62 q0; tomb -.2 -.62 q0; tomb .2 -.62 q0; tomb .6 -.62 q0; tomb -.6 .62 q2; tomb .2 .62 q2; opened -.2 .62 q2; bier .6 .62 q2; brazier -.5 -.15; brazier .5 -.15; candles -.5 .2; candles .5 .2; idol -.85 0; graves .88 0; bell .7 .15; chandelier -.72 .1',
  's7-perch': 'bier -.4 -.35; candles .6 -.6; graves W .5',
  's7-floor-w': 'stump 0 -.4; graves W .3; growth W -.2; rubble N 0; idol 0 .5; shrouds W .6; column -.3 -.75; column -.3 .75; bell .1 .1',
  's7-floor-e': 'column .3 -.75; column .3 .75; opened 0 -.3; graves E .4; growth E 0; shrouds E -.4; cart 0 .4; rubble S 0',
  's7-floor-n': 'graves N -.3; idol .3 0; stump -.4 0; brazier .6 .3; shrouds N .4',
  's7-floor-s': 'tomb -.4 0; growth S .3; rubble S -.2; graves S .7; barricade .5 0',
  // VIII: the still lamp's keepers
  's8-landing': 'statue .3 -.6 q0; bones .1 .6; ossuary N -.55; ossuary N -.2; ossuary N .5; altar E -.1; candles .7 -.55; candles .7 .5; shrouds N .15; graves -.75 .4; brazier -.55 -.5; opened -.2 .5; banner E .6',
  's8-step1-w': 'graves W 0; brazier 0 .5; tomb 0 -.5; chains 0 0',
  's8-step1-e': 'tomb 0 .4; candles 0 -.5; shrouds E 0; chains 0 0',
  's8-step1-n': 'bier 0 0; candles .4 0; graves N -.5; stump .7 0',
  's8-step1-s': 'opened -.4 0; brazier .4 0; graves S .7',
  's8-step2-w': 'growth W -.3; stump 0 .4; shrouds W .5; bell 0 0',
  's8-step2-e': 'growth E .3; idol 0 -.4; bier 0 .4',
  's8-step2-n': 'graves N 0; growth N .5; cart -.4 0',
  's8-step2-s': 'column -.5 0; column .5 0; tomb 0 0; shrouds S .7',
  's8-floor': 'statue -.12 -.7 q0; statue .12 .7 q2; bones -.6 .5; column -.72 -.72; column .72 -.72; column -.72 .72; column .72 .72; opened -.55 -.2; tomb .6 .2; growth W .3; growth E -.4; shrouds W -.5; stump .3 -.75; graves E .5; idol -.3 .72; brazier -.35 -.6; brazier .35 .6; ossuary W 0; ossuary E .1; rubble N .5; bell .62 -.3; banner W -.75; banner E .75; gibbet N -.4 L3; gibbet S .4 L3',
  's8-chamber-floor': 'candles -.35 .5; candles .35 .5; candles -.6 0; candles .6 0; pew -.6 -.35 q0; pew .6 -.35 q0; banner W .1; banner E .1; ossuary W .65; ossuary E .65; graves W -.7; shrouds E -.7',
};

// ---- LEVEL TWO: ledges 10 x 10 m down the wall of a pit, and everything the people of Lamphold carried down with them
const L2 = {
  lowering: [
    'winch .55 .6; crates W -.5; barrels N .5',
    'crates N -.4; tarp E .45; brazier -.65 .7; chains .3 .2; gibbet W 0 far L1 x1.5',
    'trunks W .4; barricade .5 -.65; rack W -.4 edge; ladder N 0 far x1.6',
    'cot -.6 -.6 q0; cot -.3 -.6 q0; trunks E .5; brazier .6 -.6; chains -.4 0',
    'cart .55 -.55; barrels W .5; crates S -.5; banner W 0 far L1 x1.6',
    'dinner -.55 .55; trunks N .5; candles .65 .65; chains 0 .3',
    'scaffold W 0 edge; tarp N .4; barrels E .5; sled .55 .55',
  ],
  doors: [
    'dinner .55 -.5; clock N -.5 edge; shelf W -.5 edge; trunks S .4; cot -.6 .6 q2; banner W 0 far x1.6',
    'pew -.55 -.6 q0; pew -.55 -.25 q0; cabinet E .5 edge; graves N .55; chains 0 0',
    'doors W .4 edge; shelf W -.5 edge; dinner .55 .55; brazier .6 -.6; gibbet N .1 far x1.5',
    'gbed -.55 -.4 q0; wheelchair .5 .35 q3; trunks N .5; candles .6 -.6; doors S .5 edge',
    'cart .55 .5; crates W -.5; doors N -.5 edge; barrels N .5; chains .3 -.3',
    'shelf N -.4 edge; shelf N .1 edge; lectern .5 -.3; pew .55 .6; trunks W .6; banner N 0 far x1.6',
    'barricade -.5 -.6; barricade .45 .6; crates E -.4; brazier -.65 .5; ladder W .2 far x1.6',
    'dinner -.5 .5; cabinet N .5 edge; trunks N -.5; candles .65 .65; doors E .5 edge',
    'graves W -.4; pew .5 -.6; shrouds S .4; candles -.6 .6; chains -.3 0',
    'doors W 0 edge; crates S .5; tarp N -.5; barrels E -.5; gibbet W .3 far x1.5',
  ],
  chandeliers: [
    'chandelier -.55 -.5; candles .65 -.65; candles .65 .65; pew -.6 .6; chains 0 0',
    'column -.7 -.7; column .7 -.7; chandelier .5 .55; trunks W .4; banner W 0 far x1.6',
    'dinner -.5 -.5; candles .65 -.5; shelf S .5 edge; chandelier .5 .5',
    'column .7 .7; column -.7 .7; idol -.3 -.65; brazier .65 -.6; chains .3 .3; gibbet N 0 far x1.5',
    'chandelier .5 -.5; altar W .3; candles -.6 -.3; candles -.6 .8; banner N 0 far x1.6',
    'pew -.5 -.6 q0; pew -.5 -.28 q0; pew .5 -.6 q0; lectern 0 .7 q2; candles .6 .65',
    'stump .55 .5; chandelier -.5 -.5; graves E -.4; chains -.4 0; ladder E 0 far x1.6',
    'column -.7 -.7; column -.7 .7; tomb .5 -.3 q0; candles .7 .5; brazier -.2 .72',
    'trunks N -.5; crates E .5; chandelier -.5 .5; cabinet N .4 edge; banner E 0 far x1.6',
    'dinner .5 .5; shelf W -.4 edge; pew -.55 .65; candles .65 -.65; chains 0 0',
    'statue -.6 .55 q2; idol .3 -.65; column .7 .7; bell -.55 .55; graves W -.5; gibbet W 0 far x1.5',
    'chandelier 0 -.62; altar E 0; candles .6 -.45; candles .6 .5; banner S 0 far x1.6',
    'barricade -.5 .65; column .7 -.7; chandelier .5 .5; shrouds W -.4; chains .2 .2',
  ],
  waking: [
    'cot -.7 -.5 q1; cot -.7 -.15 q1; cot -.7 .5 q1; cabinet E -.5 edge; candles .65 .65; chains 0 0',
    'table .55 -.35 q0; wheelchair -.5 .4 q1; cabinet W .4 edge; shrouds N -.4; brazier .65 .6; banner W 0 far x1.6',
    'bier -.55 -.3 q0; bier -.2 -.55 q0; candles .6 -.65; growth E .4; gibbet N 0 far x1.5',
    'cot .65 -.5 q3; cot .65 -.15 q3; trunks N -.4; growth W .4; shrouds S .4; chains 0 0',
    'table -.55 .3 q2; cabinet N .4 edge; shelf N -.4 edge; growth S .5; candles .65 .6',
    'shrouds W -.4; shrouds N .4; growth E .5; brazier -.65 .65; gibbet W 0 far x1.5',
    'opened .5 -.3; growth W -.4; cot -.5 .65; candles .65 .7; chains 0 0; banner E 0 far x1.6',
  ],
  tolling: [
    'bell -.55 -.5; winch .55 .6; crates W .5; chains 0 0',
    'winch -.55 .55; barrels N .5; bell .55 -.5; banner W 0 far x1.6',
    'bell .5 .5; scaffold N -.2 edge; trunks W .5; gibbet W .3 far x1.5',
    'lectern .55 -.4; pew -.5 -.55 q0; pew -.5 -.25 q0; candles .7 .6; chains .3 0',
    'bell -.5 .55; sled .5 -.45; tarp E .5; banner N 0 far x1.6',
    'graves N -.4; bier .5 -.35; candles -.65 .65; chains 0 0; gibbet N 0 far x1.5',
    'winch .5 -.5; bell -.55 .4; crates S .5; ladder W 0 far x1.6',
    'shrouds W .4; brazier .65 -.65; idol .2 .65; bell -.4 -.62; banner W 0 far x1.6',
    'opened -.5 -.25; column .7 .7; candles .65 -.65; growth S -.4; chains 0 .3',
    'bell .5 -.55; graves W .3; barrels S .5; gibbet E 0 far x1.5',
    'altar N 0; candles -.55 -.6; candles .55 -.6; pew -.5 .5 q2; pew .5 .5 q2; banner N 0 far x1.6',
    'winch -.5 -.55; bell .55 .5; crates E -.4; shrouds N .5; chains 0 0',
  ],
  snuffing: [
    'candles -.65 -.65; candles .65 -.65; candles -.65 .65; candles .65 .65; tomb -.3 -.62 q1; banner W 0 far x1.6',
    'statue -.55 .5 q2; opened .5 -.25; brazier -.65 -.65; graves W .4; chains 0 0',
    'bier -.55 -.3 q0; bier .55 -.3 q0; candles 0 -.75; brazier .2 .75; gibbet W 0 far x1.5',
    'altar W 0; candles -.55 -.6; candles -.55 .6; pew .45 -.5 q3; pew .45 .5 q3; banner N 0 far x1.6',
    'column -.7 -.7; column .7 .7; tomb .5 -.45 q0; shrouds W .5; chains .3 .3',
    'tomb -.55 -.3 q0; tomb .55 -.3 q0; brazier 0 -.75; graves S .5; gibbet N 0 far x1.5',
    'bones .55 -.45; candles -.4 -.7; candles 0 -.75; candles .4 -.7; idol -.3 .65; growth E .5; chains 0 0',
    'opened -.5 .25; column .7 -.7; graves E .5; brazier -.65 -.65; banner W 0 far x1.6',
    'shrouds N -.4; shrouds N .4; candles .65 .65; growth W .4; gibbet E 0 far x1.5',
    'altar S 0; candles -.55 .55; candles .55 .55; growth W -.4; pew -.4 -.45 q0; pew .4 -.45 q0',
    'tomb .5 .3 q2; stump -.5 -.45; brazier .65 -.65; growth S -.5; chains 0 0',
  ],
  soot: [
    'growth W -.3; shrouds N .4; brazier .65 .65; stump -.45 .5; chains 0 0',
    'bones -.4 .5; growth N .3; rubble W -.4; opened .5 .25; gibbet W 0 far x1.5',
    'growth E 0; growth S -.5; idol -.4 -.6; bell -.5 .4; chains .3 0',
    'growth W .4; column .7 -.7; graves N -.4; shrouds S .4; banner N 0 far x1.6',
    'growth N -.4; growth E .4; bier -.5 .3; candles -.65 -.65; chains 0 0',
  ],
};
const CH2 = {
  'c2-9-nave': 'pew -.8 -.45 q0; pew -.68 .45 q2; pew -.55 -.45 q0; candles -.44 -.7; pew -.3 .45 q2; lectern -.18 -.55; pew -.05 -.45 q0; candles .07 .7; pew .2 .45 q2; pew .32 -.45 q0; candles .45 -.7; pew .56 .45 q2; graves .7 -.5; chains -.7 0; chains -.35 0; chains .1 0; chains .5 0; chains .8 0',
  'c2-9-tenor-landing': 'bell -.55 -.6; candles -.65 .65; graves N .3',
  'c2-12-rim': 'altar W .3; candles -.7 -.2; candles -.7 .75; column .75 .75; column .75 -.6; tomb -.3 .7 q3; shrouds S .4',
  'c2-12-sill': 'graves W -.6; shrouds E -.6; brazier -.6 .3; barricade .5 .4',
  'c2-12-landing': 'candles -.65 -.65; brazier -.65 .65; shrouds E -.5',
  'c2-12-well-floor': 'column -.62 -.62 x1.35; column .62 -.62 x1.35; column -.62 .62 x1.35; column .62 .62 x1.35; column -.62 0 x1.35; column 0 -.62 x1.35; ossuary N -.6; ossuary N -.48; ossuary N .3; ossuary N .42; ossuary S -.5; ossuary S -.38; ossuary S .4; ossuary S .52; ossuary W -.3; ossuary W .3; shrouds N -.2; shrouds N 0; shrouds S 0; shrouds S .12; shrouds W .6; growth W -.7; growth W 0; growth N .7; growth S -.8; growth E -.6; altar W .12; candles -.88 .22; candles -.88 .03; statue .1 -.8 q0; statue -.12 .8 q2; bones -.45 .5; tomb -.75 -.75 q0; tomb .75 -.75 q0; opened -.75 .75; stump .3 -.75; stump -.3 .78; idol -.2 -.78; idol .78 -.3; bell -.78 .4; bell .4 .8; brazier -.4 -.4; brazier .4 -.4; brazier -.4 .4; graves -.8 -.2; graves E .7; rubble E -.8; rubble S .75; cart .55 .8; gibbet N -.3 L3; gibbet N .15 L3.4; gibbet S -.2 L3; gibbet W -.5 L3.2; gibbet W .45 L3; banner N -.8 L2; banner N .55 L2; banner S .25 L2; banner S -.65 L2; banner W .2 L3; pew -.68 .1 q3; pew -.68 .16 q3',
  'c2-12-lip': 'growth N 0; candles -.6 .6; shrouds W 0',
};
[['c2-1', 'lowering', 7], ['c2-2', 'doors', 10], ['c2-3', 'chandeliers', 13], ['c2-4', 'waking', 7], ['c2-9', 'tolling', 12], ['c2-12', 'snuffing', 11], ['c2-13', 'soot', 5]].forEach(([sec, set, n]) => {
  for (let i = 0; i < n; i++) CH2[`${sec}-l${i}`] = L2[set][i % L2[set].length];
});

export const SCENES = { 1: CH1, 2: CH2 };
