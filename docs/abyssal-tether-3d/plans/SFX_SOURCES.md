# Recorded sound effects

Request: "Install a better kukoru and replace the sounds and voices with better ones". This is the sounds half; the voices are in `VO_DIRECTION.md`.

Footsteps, landings, the hook, chains, straps, bag items, weapons, falling rock, creaking metal, bones and flesh are recordings now. All of them are CC0
(public domain), from Freesound.

## How it works

- `tools/abyssal-tether-3d/sfx/picks.json`: which seconds of which recording each of the 56 slots takes (144 takes). Takes of one slot come from one recording where
  it has enough, so a walk is one pair of boots.
- `sfx/build_sfx.py RAW_DIR` cuts them (rumble off, starts on the attack, a clean end, all equally loud) into `assets/audio/sfx/pack.bin` (Ogg Opus, one
  file). `--fetch-list` prints what to download. The recordings themselves are not in the repository.
- `src/audio/samplePack.js`: `SAMPLES` maps a sound of the game to a slot. The pack is fetched in the background once sound is allowed. Until it is there, and
  for everything not in the table, the synthesised sound plays. Distance, walls, echo, captions and the voice limit work as before, because the recording
  plays inside the same voice.
- `sfx/match.mjs --write` plays every name both ways in Chromium and sets the recording as loud as the sound it replaces.
- `?sfx=synth` in the address keeps the old sounds, to compare.

Chosen by a sound-text model (CLAP: does this clip sound like "a footstep of a boot on stone") plus noise floor, clipping and a clean end, **not by ear**.
A sound that fits badly is one line in `picks.json`.

Still synthesised, because no recording was good enough or because they are meant to be unreal: the heartbeat, wind, water beds, roach wings, the menu,
medals and signals, music, and the Mason's own machinery. The Mason's voice has its own recordings (`masonVoice.js`).

## The recordings

| Freesound | title | by | used for |
|---|---|---|---|
| [39473](https://freesound.org/s/39473/) | 0129_Walking on Metal 1.wav | hello_flowers | step_metal |
| [46654](https://freesound.org/s/46654/) | carbine debris.wav | cognito perceptu | rock_fall |
| [48980](https://freesound.org/s/48980/) | Metal Door Slam_SoundSmith.wav | Lunardrive | metal_slam |
| [50623](https://freesound.org/s/50623/) | water_splash_10shots.wav | vibe_crc | pebbles |
| [76888](https://freesound.org/s/76888/) | Small bowl.wav | airtaxi | bell_soft |
| [90801](https://freesound.org/s/90801/) | Ripping Paper.wav | fotoshop | tape |
| [103998](https://freesound.org/s/103998/) | Wood_Knocks.aif | RutgerMuller | knock |
| [121546](https://freesound.org/s/121546/) | tap dripping in sink.wav | odilonmarcenaro | drip |
| [127197](https://freesound.org/s/127197/) | fast simple chop 5.aif | dave.des | whoosh_big |
| [137252](https://freesound.org/s/137252/) | Keys.wav | xenognosis | chain_small |
| [141680](https://freesound.org/s/141680/) | Tins and Bottles being thrown into box_onto floor.aif | DJ Burnham | box |
| [144159](https://freesound.org/s/144159/) | BreakingNeck.wav | cinevid | bone_crack |
| [144184](https://freesound.org/s/144184/) | pan scraping.wav | lolamadeus | stone_drag |
| [156996](https://freesound.org/s/156996/) | Freewheel clicks.wav | donkpow | gun_click |
| [162260](https://freesound.org/s/162260/) | Railgun - Extremely LOUD Cannon | qubodup | explosion |
| [164649](https://freesound.org/s/164649/) | Lock rattle 1.wav | Adam_N | grate_rattle |
| [166550](https://freesound.org/s/166550/) | spray burst + fire.wav | Nic3_one | inject |
| [170501](https://freesound.org/s/170501/) | Footsteps, Tile, Male Tennis Shoes, Fast Pace.wav | SpliceSound | step_stone |
| [174941](https://freesound.org/s/174941/) | Snapping Carrot.wav | ABouch | whip |
| [177959](https://freesound.org/s/177959/) | CrashingMetalAndGlass.wav | Sclolex | metal_crash |
| [183451](https://freesound.org/s/183451/) | Wood Crack 4 | corkscr3w | bone_crack |
| [188209](https://freesound.org/s/188209/) | Individual child gasps.wav | SpliceSound | gasp |
| [194433](https://freesound.org/s/194433/) | Gong2_96Khz24bit.wav | psuess | gong |
| [202072](https://freesound.org/s/202072/) | härg9.0.wav | harleto | monster_breath |
| [209393](https://freesound.org/s/209393/) | Kung Fu punch 2 | peridactyloptrix | punch |
| [209772](https://freesound.org/s/209772/) | Metal Boom | Johnnyfarmer | grate_rattle |
| [218894](https://freesound.org/s/218894/) | human grunts 2 | Halgrimm | grunt |
| [234237](https://freesound.org/s/234237/) | Eating Juicy Meat.wav | ProductionNow | chew, squish |
| [245204](https://freesound.org/s/245204/) | Machette drawn from a sheath | Mafon2 | slice |
| [249159](https://freesound.org/s/249159/) | RatchetStrap_Tightening.wav | MHockett | strap |
| [249911](https://freesound.org/s/249911/) | footsteps in a water puddle | hintringer | step_wet |
| [249931](https://freesound.org/s/249931/) | pressing a light toggle switch | hintringer | battery |
| [254971](https://freesound.org/s/254971/) | Penny Drop x3 | dauser | plastic_drop |
| [256307](https://freesound.org/s/256307/) | Short Ripping Sound | Kodack | tape |
| [262583](https://freesound.org/s/262583/) | Ripping Cloth | sampson021 | cloth |
| [263595](https://freesound.org/s/263595/) | swoosh.wav | PorkMuncher | whoosh |
| [263619](https://freesound.org/s/263619/) | metal on concrete | zaneclampett | chain_drop, grate_rattle |
| [264042](https://freesound.org/s/264042/) | easy breathing 7/14.mp3 | Jeffreys2 | monster_breath |
| [276968](https://freesound.org/s/276968/) | My First Recorded Explosion.wav | hoffy1138 | explosion |
| [320330](https://freesound.org/s/320330/) | jump into water splash sound.wav | NIkhill Kumar | splash |
| [336630](https://freesound.org/s/336630/) | shell crunch - wide 08.wav | Anthousai | squash |
| [337731](https://freesound.org/s/337731/) | Eating, crunching | mrmunk | bite |
| [339184](https://freesound.org/s/339184/) | squeak_01.wav | joedeshon | metal_creak |
| [340566](https://freesound.org/s/340566/) | Metallic_Smash.wav | mickyman5000 | metal_crash |
| [346694](https://freesound.org/s/346694/) | Body fall_02.wav | Adam_N | body_fall |
| [346905](https://freesound.org/s/346905/) | Revolver calibre 38 - dois disparos | reishugo | revolver |
| [347944](https://freesound.org/s/347944/) | Knocking on wooden door | grizzlypwn | knock |
| [348244](https://freesound.org/s/348244/) | PUNCH-BOXING-01.wav | newagesoup | punch |
| [351312](https://freesound.org/s/351312/) | Sledgehammer Hitting Spike | petebuchwald | metal_hit |
| [353233](https://freesound.org/s/353233/) | Ship Bell Single Ring | Sojan | bell_soft |
| [364702](https://freesound.org/s/364702/) | Walk Gravel | alegemaate | step_grit |
| [366083](https://freesound.org/s/366083/) | wind up car.wav | simone_ds | clock_wind |
| [366086](https://freesound.org/s/366086/) | Huge Explosion Part 3 - Long Crash | benjaminharveydesign | rock_fall |
| [366897](https://freesound.org/s/366897/) | Flashlight clicking.wav | Marissrar | battery |
| [369293](https://freesound.org/s/369293/) | Drinking_Water.wav | georgisound | gulp |
| [369981](https://freesound.org/s/369981/) | Stone dropping to ground_northern87 | northern87 | pick_stone |
| [370710](https://freesound.org/s/370710/) | Vomiting on the ground - Remixed | Podsburgh | splat |
| [376195](https://freesound.org/s/376195/) | toy ratchet.wav | monotraum | ratchet |
| [378311](https://freesound.org/s/378311/) | gas burner | 13F_Panska_Koprivikova_Klara | flame |
| [378799](https://freesound.org/s/378799/) | BELL.wav | kgeshev | bell_big |
| [386255](https://freesound.org/s/386255/) | Pneumatic drill - Fama x41 - Start 4 | ldezem | air_gun |
| [394099](https://freesound.org/s/394099/) | Whip Crack Swish | deleted_user_6479820 | whip |
| [395361](https://freesound.org/s/395361/) | Hit 1 | ihitokage | punch |
| [401198](https://freesound.org/s/401198/) | GettingCloserThumps.wav | eardeer | body_fall |
| [403644](https://freesound.org/s/403644/) | Wood_Bones_Break_Quick_Dry - 02.wav | LamaMakesMusic | bone_crack |
| [405043](https://freesound.org/s/405043/) | metal clips and climbing gear handling ext rattling strap dummy victim to gurney for air lift rescue.flac | kyles | gears |
| [406197](https://freesound.org/s/406197/) | door metal big heavy close kinda slam thud echo offmic.wav | kyles | metal_slam |
| [406660](https://freesound.org/s/406660/) | Pill bottles open, pour out, close_quieter.wav | tlcolbe | pills |
| [414515](https://freesound.org/s/414515/) | Big Firecracker | Kinoton | jet |
| [423792](https://freesound.org/s/423792/) | Little Whoosh 1 | ch_ase | whoosh_big |
| [427365](https://freesound.org/s/427365/) | Man Breathing | balloonhead | sigh |
| [431533](https://freesound.org/s/431533/) | Ballisong Click | supersound23 | clip |
