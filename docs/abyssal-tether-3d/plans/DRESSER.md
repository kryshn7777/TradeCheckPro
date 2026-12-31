# THE DRESSER (Chapter I build): rules, numbers and the health corridor

The owner's brief: "New creature. Whatever works and makes things scary." FUTURE_STORY_PLAN §4 item 2, cut down to the game as it is today
(Chapter I, S1-S8; no Sounder, Harpoon, Biosign, Echo, comms or bandages).

**The idea.** The inverse of the Mason. The Mason hunts only while you are hurt (≤ 35 %, a 14 s scent window); the Dresser hunts only
while you are **whole**, because only whole bodies dress into good blocks ("DRESS THE OLD STONE WITH CARE. IT WAS SOMEONE."). At full
health the Dresser is after you, at low health the Mason, and in between neither: you live in a health corridor, and health regeneration
is the Dresser's clock.


**Surface (v3.1).** Same model, new skin, all of it in the shader (`dresserView.js`, nothing to download): the section's wet film no longer makes the wool shine like
satin; wool, leather, rusted iron and the mask's glaze have their own relief up close (`reliefMaps.js`, Chapter I); and he is bloodied like the Mason and the
Usher (`BLOOD_BODY`): it runs from the slits and the sewn mouth down the white mask, over the mantle, and the hem and the chisels have stood in it. Painted in the
bind pose, so it stays where it dried. Still one draw; 11 of 16 texture units.

## Code

| Piece | File |
|---|---|
| Sim (pure, Node, deterministic, allocation-free per frame) | `src/sim/dresser3d.js` (`Dresser3D`, `DRESSER_TUNING`, `DRESSER_DIFF`, `cuttable`) |
| Section data | `src/data/level-data-3d.js`: `sections[i].creature.dresser = { active, walkMul?, measureRange?, wholeBy?, by? }` |
| Wiring, `?dresser=` switch, haptics, `'dressed'` kill, debug API | `src/game.js` (`_updateDresser`, `AT3D.debug.dresser`), `src/sim/config3d.js` (`dresserMode`) |
| View (one skinned mesh per LOD: the v2 GLB, the procedural model as its fallback) | `src/render/dresserView.js` |
| The v2 model (Blender, baked: `assets/models/dresser.glb`) | `tools/abyssal-tether-3d/build_dresser.py` (README: "The Dresser v2"), `previews/dresser_sheet.png` |
| The cut ring | `src/sim/level3d.js` (`anchor.cut`), `src/render/levelView.js` (a sawn ring sprung open, bright clean iron) |
| Chalk health text | `src/render/lowHealthText.js` (`LINES_CHALK`, `LINES_MEASURE`), fed by `src/render/healthFx.js` |
| Sound, captions, death line | `src/audio/audio3d.js` (`_onDresser*`), `src/ui/captions.js` (`[Ticking] [Humming] [Scraping] [Sawing]`), `src/ui/ui3d.js` + `game.js` (`dressed`) |
| Tests | `tools/abyssal-tether-3d/tests/creature/dresser.mjs` (in `npm run test:at3d`): the sim, the procedural fallback, the v2 LOD table, the GLB's budget and skeleton contract read from its JSON, its path in the view (parsed in Node) |

## Rules and numbers (Normal / Nightmare / Abyss)

- **Where:** S3 Broken Gallery (Normal: walks at 0.85x, measures from 14 m), S4 Listening Vault, S5 The Gullet Stair (since
  2026-10-29, CREATURE_PACING.md: Normal 0.9x and 14 m, so that a whole player is hunted there and a cut or a bite brings the Mason to
  the keystone), S6 The Two Descents (THE CORRIDOR, 1.1x). None in S1, S2, S7, S8. Sandbox and the menu's attract flight: never.
- **The gate:** whole at hp ≥ **0.75 / 0.70 / 0.65**; no longer whole below that minus **5 points** (0.70 / 0.65 / 0.60). Not whole it is
  **SPOILED**: it stops, turns its mask away and folds its arms; it never measures, cuts or dresses; it steps back if you come within 7 m.
  It also **yields to the Mason**: while the Mason has your scent (its gate armed, or withdrawing) or makes its staged S4 pass, the
  Dresser does not hunt and leaves play (at once if you are not looking at it, else when you look away, at most 10 s), and re-enters
  out of sight when the Mason is gone. One big creature at a time.
- **Entering play:** out of sight on a wall **30-44 m** away (never closer); a 4 s grace (no measure, no reach). Far behind you and out
  of sight (> 40 m, or past 64 m) or stuck where it cannot measure you for 8 s, it relocates **22-36 m** away, only where you cannot see
  it (behind masonry or outside your view cone: game.js feeds the head camera) and never from where you can see it.
- **Walking:** upright on any structural surface (the Mason's `isStructural` / `boxSurface`), its up the wall's normal; it never runs:
  **1.2 / 1.45 / 1.7 m/s**. It takes a vantage 8-13 m from you with a three-quarter view of you, or, if you cling to or stand by a wall,
  walks straight at you along it.
- **Dressing:** if its body (feet to head) comes within **1.6 m** of you while you are whole: death, cause `dressed`
  ("DRESSED. SOMEONE WILL BUILD WITH YOU.").
- **Measure:** you in sight (it must see your head *and* your feet) within **16 m** (S3 Normal 14), a rope of yours on a ring it may cut:
  for **3.0 s** it pays its line out to that ring (the higher-tension one) and chalks your outline on the wall beside you (it draws on,
  then the cut lines between the blocks). Losing sight of the whole of you for 0.25 s cancels it.
- **Cut:** then **1.0 s** of sawing on the taut line, then the ring is cut (`anchor.broken = anchor.cut = true`), every rope on it lets go
  and you fall (fall damage drops you into the corridor: the synergy). Only that ring. At most **one ring per 8 s**; after a cut it waits
  **10 / 6 / 4 s** before a new measure (cuts at least 14 / 10 / 8 s apart). Never your only anchor while you stand on a floor or ledge.
  Never a ring an objective needs (seal keys, haul and winch rings, movers). A respawn (Level3D.reset) restores the rings.
- **Counterplay:** chain a second rope to another ring before the cut (it takes only the targeted one); take a hit or a fall to drop
  below whole; break its line of sight (a pillar, a ledge); fire a hook through its body: **STAGGER 2.5 s**, the measure cancelled, once
  per **12 s** (a shot into a wall in front of it does nothing).
- **First contact:** an S3 hint ("Ticking on the walls: it measures the whole. Chain a second rope, break its sight, or hook it.").
- **Fairness:** every cut is telegraphed by 3 s of ticking + chalk + a rope buzz in that hand and 1 s of sawing; the measuring line is a
  pale thread from its hands to your ring; the chalk text in your head says it ("HOLD STILL. I AM MEASURING.").

## THE CORRIDOR (tested: `tests/creature/dresser.mjs`)

A scripted sweep 100 → 0 (a point every 0.2 s) → 100 (Normal's own regeneration) with the Mason's gate:

| hp | Dresser | Mason |
|---|---|---|
| ≥ 75 (down to 70 on the way down) | hunts | dormant |
| 35-70 down, 50-75 up after the scent | **neither** | **neither** |
| ≤ 35, and 14 s after hp is back to 50 (+ its withdraw) | waits, out of play | hunts |

Never both. **The regen clock** (Normal: 6 s, then 5 %/s): a hit to 50 % and it can see you again 6 + 25 / 5 = **11 s** later.

## The look and the sound

- A 3.2 m figure standing sideways on the wall: a tall pointed hood with a heavy lip, the split saint mask (two pale half-faces on a
  seam, the left one dropped, closed slit eyes with a faint cold glow), a dark wet robe and a chalk-dusted leather apron, mantis-held
  segmented chisel arms out of ragged sleeves, two small grey hands paying out the line, long bare feet. Idle breathing, small sudden head
  tilts, a head that turns past a person's reach; measuring: arms spread like dividers, head tilted; cutting: the chisels work the line
  like a bow saw; spoiled: mask turned away to the wall, arms folded with the blades up behind the shoulders; staggered: flung back.
- **v2 (2026-10-29, the owner: "he looks so low poly without a face")**: the model is sculpted and baked in Blender
  (`tools/abyssal-tether-3d/build_dresser.py`, `assets/models/dresser.glb`, `previews/dresser_sheet.png`) for the same 32-bone
  skeleton, so the procedural animation drives it unchanged. THE FACE: a carved porcelain-stone saint mask split on a vertical seam,
  the halves mismatched (the left one dropped 1.8 cm and turned): the serene half with a calm closed lid, an archaic smile and a
  chalked mason's mark on the brow; the wrong half with a heavier, swollen lid open a crack (more glow), a doubled crease, a hairline
  crack from the eye to the jaw, the mouth corner pulled down, a tally scratched on the temple and a nail missing at the jaw. A brow
  ridge, a long nose split by the seam, closed lids in sooted sockets with slit eyes (the glow is the ORM's blue channel), the mouth
  sewn shut with cord through drilled holes (blood at the holes), grime tears, chisel dents, a chipped seam, craquelure, iron nails
  and rust runs. The rest: a peaked wool hood with a rolled lip, a mantle over the shoulders with chalk dust, a wet robe with a
  stitched patch and frayed hem, a stitched leather apron with a pocket, a belt with two chisels in a loop, a mallet and a brass
  plumb bob on its cord, forged chisel arms (octagonal stepped bars, rivetted rings, ball joints centred on the pivots), cloth-
  wrapped small hands holding the line's spool, long bare feet with four toes.
- LODs (v2): **LOD0 22.6 k triangles** within 8 m on Quest (32 m on desktop high), **LOD1 7.6 k** to 22 m (50 m high), **LOD2
  2.2 k** beyond (still the mask: brow, nose, seam, slits from the atlas), beyond 60 m only two cold glints. One 1024 atlas
  (albedo ETC1S, normal + ORM UASTC), the GLB ~1.8 MB (lazy precache tier). It loads in the background once a run is under way;
  until then, and if it is missing or fails, the procedural model (near 8.8 k, far 3.6 k, switch 12 m on Quest) is the fallback.
  **One draw call, always**: the measuring line (a bone at its far end) and the chalk outline of you (a quad on its own bone,
  alpha-dithered from the outline texture) are merged into the skinned mesh of whichever model is shown.
- The level's lit material (lantern, baked GI, wet film, horror grade) + a cold rim, a faint pale self-light on the mask, a fog cap.
  v2 visibility: the self-light is weak up close (the carving shows) and grows with the distance (x6 by 28 m), the pale mask and
  the slits pierce the fog, a cold rim on the hood's lip and on the silhouette that grow with the distance (never inside the hood:
  the silhouette rim is masked by the baked occlusion), the landmarks' fog cap
  (0.5): the figure keeps half its own value in the haze. No extra draw call.
- Sound: the line's irregular dry tick (~0.6 s, ~0.25 s and louder while it measures), a hummed three-note work-song (G, B flat, A),
  chalk scraping beside you while it measures, a rasping saw at your ring for the last second; the cut sounds as a snapped ring.
- Health text: while it hunts you (you are whole) the head-locked line is white chalk ("YOU LOOK WHOLE", "GOOD STONE", "IT WAS SOMEONE";
  measuring: "HOLD STILL. I AM MEASURING.", "A CLEAN CUT"); never with the blood-red low-health line.

## Quest budget (measured, not on a headset)

Mock-XR, Quest tier, the dressing finished, `renderer.info` over both eyes incl. the lantern shadow pass (≤ 150 calls, ≤ 350 k
triangles). "Without": the max over 8 look directions with the Dresser out of play. "With": looking at it on a wall while it
measures (the line to a ring, the chalk outline on), at ~12 m and at ~22-29 m.

| Section | Without | With the Dresser in view | Notes |
|---|---|---|---|
| S3 | 136 calls, 238 k | 128-134 calls, 229-233 k | |
| S4 | 146 calls, 226 k | 144-148 calls, 226 k | the Mason's staged pass in the same view costs 150-154 alone: the Dresser gives way to it |
| S6 | 134 calls, 253 k | 132-140 calls, 252-261 k | with Normal's live skitterling |
| S6 + a 2nd skitterling at 9 m | | 142-150 calls, 294-302 k | |
| S6 + 2 skitterlings at 9-10 m | 148-156 calls, 328-337 k (same views) | 150-158 calls, 336-344 k | the skitterlings' cost; the Dresser adds 2 calls |

The Dresser costs **one call per eye** and 3.6 k triangles per eye (the far LOD from 12 m on Quest; 8.8 k closer).

**v2 (2026-10-29, the GLB), re-measured** the same way (`budget-lod` harness: mock-XR, Quest tier, it measures on a wall with the line
and the chalk outline on), before = the procedural model at HEAD, after = the v2 GLB; "close" ~6-7 m (v2 forced to LOD0, the worst
case: on a wall its chest is usually > 8 m from your eyes, which is LOD1), "near" ~12 m (v2 LOD1), "far" ~22-29 m (v2 LOD2):

| Section | Without (before / after) | Close: before (8.8 k) / after LOD0 (22.6 k) | Near ~12 m: before (3.6 k) / after LOD1 (7.6 k) | Far: before / after LOD2 (2.2 k) |
|---|---|---|---|---|
| S3 | 104 calls 198 k / 106 calls 195 k | 98 calls 201 k / 100 calls 231 k | 96 calls 192 k / 98 calls 203 k | 102 calls 196 k / 104 calls 196 k |
| S4 | 100 calls 182 k / 102 calls 175 k | 102 calls 191 k / 104 calls 217 k | 102 calls 182 k / 104 calls 188 k | 104 calls 182 k / 106 calls 178 k |
| S5 | 110 calls 183 k / 112 calls 185 k | 102 calls 196 k / 104 calls 225 k | 102 calls 188 k / 104 calls 197 k | 110 calls 188 k / 112 calls 187 k |
| S6 | 112 calls 199 k / 112 calls 198 k | 108 calls 216 k / 108 calls 243 k | 106 calls 206 k / 106 calls 213 k | 116 calls 206 k / 116 calls 203 k |

v2 still costs **one call per eye** (the ±2-call differences between runs are the view sampling, the same in both), 22.6 k / 7.6 k /
2.2 k triangles per eye by LOD (+45 k stereo at the worst, close to it): every view stays <= 116 calls and <= 243 k triangles
(limits 150 / 350 k), well under the Mason's 57 k LOD0 x 2 that it never shares a view with. Not measured on a headset.

## Switches

`?dresser=off` (no sim, no view), `?dresser=always` (no health gate: captures, tests), `?dresser=on` (default). `?hunt=always` (the
Mason ungated: the e2e and the capture tools) leaves the Dresser out unless a `dresser=` flag asks for it. The verify harness and the
route bots never build it, so `npm run verify:at3d` and the lightmap / GI hashes are untouched (section creature config is not hashed).

## v3: scarier, fully detailed, high LOD at distance (owner: "so poorly detailed, looks so low poly when seen from a bit of distance ... fully detailed and make his LOD high ... more threatening and powerful")

`assets/models/dresser.glb` was rebuilt (`build_dresser.py`, `previews/dresser_sheet.png`): **LOD0 47.7 k / LOD1 17.7 k / LOD2 6.5 k triangles** (v2: 22.6 k / 7.6 k / 2.2 k), 2.29 MB with meshopt + 1024 px KTX2 (still a lazy precache item). Heavier hood with an iron crown of forged points, a hunched lean, a riveted collar, three-plate pauldrons with spikes, 20 % thicker arms, longer toothed blades with hooked tips, a belt hung with a saw, spikes, chains and three cracked porcelain faces, 12 plumb-weights in the hem, a tighter grimace on the mask with iron staples and nails, rust, chalk tallies.

Distances (`render/dresserView.js LOD_DIST`, camera to chest): **desktop 48 m / 90 m** (was 12 m: the switch the owner saw), **low 5 / 18 m**, **Quest 3 / 34 m**. Quest keeps LOD1 (17.7 k, as rich as v2's LOD0) as its working level out to 34 m and the 47.7 k LOD0 only within 3 m: LOD0 costs 95 k stereo triangles, which on top of a section's 218-302 k would break the 350 k budget (`BUDGET_CH1.md`). LOD2 (6.5 k) stays a smooth silhouette (the mask, the crown, the spikes) out to the glints at `GLOW_DIST` (110 m). The eyes turn ember red while it measures or cuts, each step is a heavy footfall (`dresser:step`: a thud, a caption).

Not measured on a headset. The deep red of the eye slits is painted in the albedo and shows only at close range.
