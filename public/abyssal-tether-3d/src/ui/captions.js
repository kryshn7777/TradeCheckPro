/* ABYSSAL TETHER 3D — captions.js
 * WP-UX: subtitle-style captions for the sounds that warn you (VRC Accessibility.1; the threat in this game is largely
 * heard before it is seen). Pure (no three.js, no DOM): the mapping from bus events to caption lines, and a small
 * allocation-free tracker that keeps at most three lines alive and tells the UI which way each sound came from.
 *
 * Sources (all already on the bus; payload fields used are listed in captionForEvent):
 *   creature:clip {name,event,x,y,z}       the rig's clip events: wind-up, strike, roar, knocks, breathing, snaps ...
 *   creature:call / attack / burst / strike / sighting / retreat / step   the sim events (fallback when no rig clip)
 *   dresser:tick / hum / measure / saw     THE DRESSER (sim/dresser3d.js): [Ticking] [Humming] [Scraping] [Sawing]
 *   holdfast:twitch / inhale / close / tear / crush / knock   THE HOLDFAST (sim/holdfast3d.js): [Knuckles cracking]
 *                                          [A wet breath in the wall] [Stone fingers close on your hand] ...
 *   platform:crumble / strain, squall:warn / on, rope:slip, rope:jolt, rope:catch, grapple:break, climb:strain / slip, health:low, lantern:low, trigger:rumble / debris
 *
 * A caption is a short bracketed description like a film's "[stone grinding, rising]", with a kind icon (shape, not colour),
 * a direction (8 sectors around the head plus above / below) and a severity 0..2 for emphasis. Lines of the same `group`
 * within `cd` seconds collapse into one (a rig clip and the sim event that sounds at the same moment are one caption).
 */

import { SFX_CAPTIONS, SFX_CAPTION_EVENTS } from '../audio/sfxBank.js'; // the designed SFX's captions (plans/SFX_DESIGN.md)

const TTL = 3.2;
const MAX_LINES = 3;
const DIR_REFRESH = 0.15;

/** A caption whose words come from the data (CHAPTER II's director: the phase lines, the sighting): one frozen rule per distinct text. */
const _dyn = new Map();
function dynRule(text, kind) {
  if (typeof text !== 'string' || !text) return null;
  let r = _dyn.get(text);
  if (!r) {
    r = R(text, kind === 'sighting' ? 'creature' : 'world', kind === 'chime' ? 0 : 1, `c2-${kind || 'x'}`, kind === 'chime' ? 2 : 6, kind === 'phase' ? 5 : TTL);
    _dyn.set(text, r);
  }
  return r;
}

/** Caption kinds → the shape drawn next to the line. */
export const KIND_SHAPE = { creature: 'diamond', world: 'square', player: 'circle', status: 'triangle' };

const R = (text, kind, sev, group, cd, ttl) => Object.freeze({ text, kind, sev, group, cd, ttl: ttl || TTL });

// ---- rules (frozen constants: the tracker never builds strings per event) --------------------------------------------
const ATTACK = 'attack';
export const RULES = Object.freeze({
  windup: R('[Stone grinding, rising]', 'creature', 2, ATTACK, 1.4),
  lunge: R('[It lunges]', 'creature', 2, ATTACK, 1.4),
  strikeHit: R('[Heavy impact]', 'creature', 2, 'strike', 1.2),
  strikeMiss: R('[It strikes, just missing]', 'creature', 2, 'strike', 1.2),
  surge: R('[It surges toward you]', 'creature', 2, 'surge', 2.5),
  roar: R('[Deep roar]', 'creature', 2, 'roar', 3),
  snap: R('[Sharp stone clack]', 'creature', 1, 'snap', 1.5),
  knock: R('[Three slow knocks]', 'creature', 2, 'knock', 4),
  breathe: R('[Slow breathing, close]', 'creature', 1, 'breathe', 4),
  shiver: R('[Plates grinding]', 'creature', 1, 'shiver', 4),
  probe: R('[Tapping, very close]', 'creature', 2, 'probe', 3),
  recoil: R('[Loose stone rattles]', 'creature', 0, 'recoil', 2),
  portal: R('[A portal slams shut]', 'creature', 2, 'strike', 1.2),
  callNear: R('[A call, close]', 'creature', 2, 'call', 3),
  callFar: R('[A distant call]', 'creature', 1, 'call', 3),
  vast: R('[Something vast passes]', 'creature', 1, 'sighting', 4, 4),
  retreat: R('[It withdraws]', 'creature', 0, 'retreat', 4),
  // MASON_SIGHT.md: it sees your light (the notice beat), and the near radius where nothing heals
  notice: R('[It sees your light]', 'creature', 2, 'notice', 3),
  // MASON_BODY_SIGHT_LEASH.md: up close it sees YOU (any lantern); outrun it and it strains after you, tears, and falls back
  noticeBody: R('[It sees you]', 'creature', 2, 'notice', 3),
  leash: R('[It strains after you, then falls back]', 'creature', 1, 'leash', 3, 4),
  noRecovery: R('[No recovery this close]', 'creature', 0, 'norecovery', 8),
  steps: R('[Scraping, closing in]', 'creature', 1, 'steps', 5),
  skitSteps: R('[Fast skittering, close]', 'creature', 1, 'skitter', 4),
  // MASON SNAKE ATTACK (masonAttackGlue.js 'mason:attack'): the coil's rattle, THE LOCK (the dodge deadline), the lunge, the dash
  masonRattle: R('[STONE RATTLING]', 'creature', 1, 'mason-rattle', 4),
  masonLock: R('[IT LOCKS ON]', 'creature', 2, 'mason-lock', 0.8, 1.6),
  masonLunge: R('[LUNGE]', 'creature', 2, 'mason-lunge', 0.8, 1.6),
  masonSurge: R('[IT SURGES]', 'creature', 2, 'surge', 2.5),
  // MASON_PATTERN.md: the false blow, the leap, gone, back
  masonFeint: R('[JAWS SNAP SHORT]', 'creature', 2, 'mason-feint', 0.8, 1.6),
  masonCrouch: R('[IT PRESSES FLAT]', 'creature', 2, 'mason-crouch', 2),
  masonLeap: R('[IT LEAPS]', 'creature', 2, 'mason-leap', 2),
  masonGone: R('[It is gone]', 'creature', 1, 'mason-gone', 4, 4),
  masonAmbush: R('[A SHRIEK OF STONE]', 'creature', 2, 'mason-ambush', 3),
  // TETHERS.md: it is on a rope
  ropePanic: R('[IT WAILS]', 'creature', 2, 'mason-rope', 1.5, 2.2),
  ropeHeave: R('[IT SCREAMS AND PULLS]', 'creature', 2, 'mason-rope', 1.5, 2.2),
  ropeStill: R('[It goes still. It looks at you]', 'creature', 2, 'mason-rope', 1.5, 3),
  ropeBite: R('[It gnaws the rope]', 'creature', 2, 'mason-rope', 0.5, 2.2),
  ropeRage: R('[A HOLLOW ROAR. THE ROPE CREAKS]', 'creature', 2, 'mason-rope', 0.5, 2.4),
  ropeTorn: R('[THE ROPE PARTS]', 'creature', 2, 'mason-torn', 0.5, 2),
  ropeSlam: R('[IT HITS THE WALL]', 'creature', 2, 'mason-slam', 1, 2),
  crack: R('[BONES CRACK]', 'creature', 1, 'mason-crack', 6, 1.6),
  drip: R('[SOMETHING DRIPS]', 'creature', 1, 'mason-drip', 4, 1.8),
  dripYou: R('[SOMETHING WARM DRIPS ON YOU]', 'player', 2, 'mason-drip', 1.5, 2.2),
  masonLift: R('[STONE FINGERS CLOSE ON SOMETHING]', 'creature', 2, 'mason-lift', 1, 2),
  masonThrow: R('[IT THROWS IT]', 'creature', 2, 'mason-lift', 0.4, 1.6),
  looseMason: R('[IT IS STRUCK. IT SCREAMS]', 'creature', 2, 'mason-slam', 1, 2),
  hitThrown: R('[YOU ARE STRUCK]', 'player', 2, 'hit', 0.9),
  skitLunge: R('[Something small lunges]', 'creature', 2, 'skitlunge', 1.4),
  skitBite: R('[A sharp bite]', 'creature', 2, 'skitstrike', 1.2),
  skitMiss: R('[Small jaws snap, missing]', 'creature', 1, 'skitstrike', 1.2),
  // THE DRESSER (sim/dresser3d.js): the line, the work-song, the chalk beside you while it measures, the saw at your ring
  dTick: R('[Ticking]', 'creature', 1, 'dtick', 6),
  dHum: R('[Humming]', 'creature', 1, 'dhum', 8),
  dScrape: R('[Scraping]', 'creature', 2, 'dscrape', 3),
  dStep: R('[Heavy footfalls]', 'creature', 1, 'dstep', 7),
  dSaw: R('[Sawing]', 'creature', 2, 'dsaw', 2),
  // the death scenes (sim/deathScene.js): the collapse (a fall) and the devour (the Mason)
  dthFall: R('[A heavy fall]', 'creature', 2, 'dth', 1),
  dthRing: R('[Ringing in the ears]', 'creature', 1, 'dthring', 3, 4),
  dthHeart: R('[A heartbeat, slowing]', 'creature', 1, 'dthheart', 3, 4),
  dthBreath: R('[A faint breath]', 'creature', 1, 'dthbreath', 3),
  dthBlow: R('[A crushing blow]', 'creature', 2, 'dth', 1),
  dthEyes: R('[Something opens its eyes]', 'creature', 2, 'dtheyes', 2),
  dthBreathe: R('[Slow, wet breathing, very close]', 'creature', 2, 'dthbreathe', 3, 4),
  dthGape: R('[Jaws stretching wide]', 'creature', 2, 'dthgape', 3),
  dthLunge: R('[It lunges]', 'creature', 2, 'dthlunge', 1.4),
  dthBite: R('[A crunch of bone]', 'creature', 2, 'dthbite', 1.4),
  dthChew: R('[Wet chewing]', 'creature', 2, 'dthchew', 3, 4),
  dthSwallow: R('[A swallow]', 'creature', 1, 'dthswallow', 3),
  dthSwarm: R('[Small jaws, everywhere]', 'creature', 2, 'dth', 1.4),
  dthSigh: R('[A last, long breath]', 'creature', 1, 'dthbreath', 3),
  dthDark: R('[A low pressure builds]', 'creature', 1, 'dthdark', 4, 4),
  // the swarm skitterlings (sim/roaches.js; 'roach' is only their code name): low priority, long cooldowns, never push another line off (low: true)
  roachSkit: Object.freeze({ ...R('[Dry ticking, close]', 'world', 0, 'roachskit', 20), low: true }),
  roachScatter: Object.freeze({ ...R('[Tiny legs scattering]', 'world', 0, 'roachscat', 10), low: true }),
  roachSquish: Object.freeze({ ...R('[A wet crunch]', 'world', 0, 'roachsquish', 3), low: true }),
  roachBurst: Object.freeze({ ...R('[Skittering pours out of the wall]', 'world', 1, 'roachburst', 8), low: true }),
  // the jetpack (sim/jetpack3d.js)
  windWhoosh: R('[Wind whooshing past]', 'world', 0, 'whoosh', 6),
  jetOn: R('[Jetpack roaring]', 'creature', 1, 'jet', 2),
  jetDry: R('[The tank coughs and dies]', 'creature', 1, 'jetdry', 2),
  jetEmpty: R('[A dry click: no fuel]', 'creature', 1, 'jetempty', 2),
  jetCan: R('[Fuel sloshing in a can]', 'creature', 0, 'jetcan', 2),
  jetLow: R('[Two beeps: fuel low]', 'creature', 1, 'jetlow', 4),
  // THE HOLDFAST (sim/holdfast3d.js): the wall's hand
  hfCrack: R('[Knuckles cracking]', 'creature', 1, 'hfcrack', 3),
  hfBreath: R('[A wet breath in the wall]', 'creature', 2, 'hfbreath', 4),
  hfClose: R('[Stone fingers close on your hand]', 'creature', 2, 'hfclose', 2),
  hfTear: R('[Something tears out of the wall]', 'creature', 2, 'hftear', 2),
  hfCrush: R('[Bones grinding in your glove]', 'creature', 2, 'hftear', 2),
  hfKnock: R('[Three knocks inside the wall]', 'creature', 1, 'hfknock', 4),
  // CHAPTER II: the Usher (sim/usher3d.js) and the Evening (sim/lampholdDirector.js); the wording is data/chapter2-text.js usher.captions
  uListen: R('[Breath through a pipe]', 'creature', 1, 'ulisten', 3),
  uCoil: R('[Hum rising]', 'creature', 2, 'ucoil', 2),
  uCommit: R('[Hum jumps]', 'creature', 2, 'ucoil', 1),
  uWhip: R('[Throat whips]', 'creature', 2, 'uwhip', 1.2),
  uRecoil: R('[A long breath out]', 'creature', 0, 'urecoil', 3),
  uSnuff: R('[A lamp goes out]', 'world', 1, 'usnuff', 2.5),
  uBlow: R('[Iron breaks]', 'world', 2, 'ublow', 1.5),
  uSeat: R('[A chair is drawn. Someone sits]', 'creature', 2, 'useat', 10, 6),
  uGreatBell: R('[A great bell tolls]', 'world', 2, 'ugreat', 4),
  creak: R('[Iron groans]', 'world', 1, 'creak', 1),
  crash: R('[Iron crashes down]', 'world', 2, 'crash', 1.5),
  shutter: R('[A shutter slams]', 'world', 2, 'shutter', 5),
  lastLamp: R('[Every lamp goes out]', 'world', 2, 'lastlamp', 10, 6),
  knockDoor: R('[Three knocks. A door opens]', 'world', 1, 'knockdoor', 4),
  grind: R('[Stone grinding in the walls]', 'world', 2, 'grind', 8, 5),
  stopAll: R('[Every machine stops]', 'world', 2, 'stopall', 10, 5),
  crumble: R('[Stone crumbling]', 'world', 1, 'crumble', 1.2),
  rumble: R('[Deep rumble]', 'world', 1, 'rumble', 4),
  debris: R('[Rubble falling]', 'world', 1, 'debris', 3),
  sealOpen: R('[Iron grating grinds open]', 'world', 1, 'seal', 3),
  sealLocked: R('[Iron grating, locked]', 'world', 1, 'seal', 6),
  // LEVEL_FUN_PLAN P3: the verbs
  bell: R('[A bell tolls]', 'world', 1, 'bell', 2),
  ratchet: R('[A ratchet clacks]', 'world', 0, 'ratchet', 0.8),
  lampCatch: R('[A lamp catches]', 'world', 0, 'lamp', 1),
  // LEVEL_FUN_PLAN P4: the rockfall lane's telegraph (the stones themselves are the existing `debris` caption)
  laneWarn: R('[Rocks rattle above]', 'world', 1, 'rockfall', 3),
  // LEVEL_FUN_PLAN P6: the S6 wind squall's telegraph and its gust; a crumbling span's first groan underfoot
  squallWarn: R('[Wind rising from below]', 'world', 1, 'squall', 6),
  squall: R('[A gust pushes you]', 'world', 0, 'squall', 6),
  strain: R('[Stone groaning underfoot]', 'world', 2, 'crumble', 2),
  // LEVEL_FUN_PLAN P5: the Mason as the key (the S5 keystone), the Masons' rests, the S7 survive floor
  stoneCrack: R('[Stone cracks]', 'world', 2, 'breach', 1.2),
  keystone: R('[The keystone gives way]', 'world', 2, 'breach', 2),
  nookScrape: R('[Stone scraping at the opening]', 'creature', 2, 'nook', 4),
  nookSpent: R('[It forces the opening]', 'creature', 2, 'nook', 4),
  bolt: R('[An iron bolt slides back below]', 'world', 1, 'bolt', 2),
  boltsHold: R('[The bolts below go still]', 'world', 0, 'bolt', 4),
  slip: R('[Rope slipping]', 'player', 1, 'slip', 1.5),
  jolt: R('[Rope snaps taut]', 'player', 1, 'jolt', 1.2),
  ropeCatch: R('[You gasp]', 'player', 1, 'catch', 2),
  anchorBreak: R('[Anchor breaks]', 'world', 2, 'break', 1),
  gripWeak: R('[Grip failing]', 'player', 1, 'grip', 3),
  gripLost: R('[Grip lost]', 'player', 2, 'grip', 1.5),
  heart: R('[Heartbeat pounding]', 'player', 1, 'heart', 8),
  lantern: R('[Lantern dimming]', 'player', 0, 'lantern', 12),
  nvOn: R('[Goggles whine up]', 'player', 0, 'nv', 0.8),
  nvOff: R('[Goggles whine down]', 'player', 0, 'nv', 0.8),
  // HIT FEEDBACK (hitFeedbackGlue.js, plans/HIT_FEEDBACK.md): 'player:hit' and its ring ('hit:ring')
  hit: R('[Hit]', 'player', 2, 'hit', 0.9),
  hitRing: R('[High-pitched ringing]', 'player', 1, 'hitring', 2.5),
  hitBite: R('[Skitterling bite]', 'creature', 2, 'skitstrike', 1.2),
});

/**
 * THE KNOCKER (sim/knocker3d.js): '[A brass knocking, to your left]' with the side worded from the head's yaw when the knocking
 * starts (and again at the third bar). Low severity, one group with a cooldown longer than its life: it never stacks.
 */
const KNOCK_SIDES = Object.freeze(['ahead', 'ahead to your right', 'to your right', 'behind you, right', 'behind you', 'behind you, left', 'to your left', 'ahead to your left']);
export const KNOCKER_RULES = Object.freeze({
  dir: Object.freeze(KNOCK_SIDES.map((w) => R(`[A brass knocking, ${w}]`, 'world', 0, 'knocker', 4.5))),
  near: R('[A brass knocking, close by]', 'world', 0, 'knocker', 4.5),
  any: R('[A brass knocking]', 'world', 0, 'knocker', 4.5),
  lost: R('[A faint clack, far below]', 'world', 0, 'knocker-lost', 3),
});

/** THE SOLDIERS' WEAPONS (sim/weapons3d.js, plans/SOLDIER_WEAPONS.md): the fuse, the blast, the Mason hurt, a hunter killed. */
export const WEAPON_RULES = Object.freeze({
  fuse: R('[A fuse hissing]', 'world', 1, 'fuse', 2.4, 2.4),
  blast: R('[A blast]', 'world', 2, 'blast', 0.6),
  flee: R('[It screams and flees up the shaft]', 'creature', 1, 'frighten', 3, 4),
  stagger: R('[It recoils, screaming]', 'creature', 1, 'frighten', 2),
  squish: R('[A wet crunch]', 'creature', 0, 'squish', 1.5),
});

/** The knocker's caption for a source at (x, z) heard from `head` {x,z,yaw,ok} (null / not ok: no side). Pure. */
export function knockerCaption(head, x, z) {
  if (!head || head.ok === false || !finite(head.x) || !finite(head.z) || !finite(head.yaw) || !finite(x) || !finite(z)) return KNOCKER_RULES.any;
  const sec = sectorOf(head.x, head.z, head.yaw, x, z);
  return sec < 0 ? KNOCKER_RULES.near : KNOCKER_RULES.dir[sec];
}

const ROPE_RULES = Object.freeze({ panic: RULES.ropePanic, heave: RULES.ropeHeave, still: RULES.ropeStill, bite: RULES.ropeBite, rage: RULES.ropeRage });
export const MASON_PATTERN_RULES = { feint: RULES.masonFeint, crouch: RULES.masonCrouch, leap: RULES.masonLeap, gone: RULES.masonGone, ambush: RULES.masonAmbush };
export const DEATH_BEAT_RULES = Object.freeze({
  drop: RULES.dthFall,
  rest: RULES.dthRing,
  lidsStart: RULES.dthHeart,
  flutter: RULES.dthBreath,
  strike: RULES.dthBlow,
  eyes: RULES.dthEyes,
  breath: RULES.dthBreathe,
  gape: RULES.dthGape,
  lungeStart: RULES.dthLunge,
  bite: RULES.dthBite,
  chew: RULES.dthChew,
  swallow: RULES.dthSwallow,
  splat: RULES.dthSwarm,
  lidsShut: RULES.dthSigh,
  dark: RULES.dthDark,
});

// ---- colour-safe status cues (settings.colorSafe): a shape and words for what colour alone says elsewhere --------------------
const S = (text, sev, group, cd) => Object.freeze({ text, kind: 'status', sev, group, cd, ttl: 3.6, status: true });
export const STATUS_RULES = Object.freeze({
  lowHealth: S('LOW HEALTH', 2, 's-health', 6),
  hazard: S('HAZARD HIT', 2, 's-hazard', 1.5),
  gripWeak: S('GRIP WEAK', 1, 's-grip', 4),
  gripLost: S('GRIP LOST', 2, 's-grip', 1.5),
  lantern: S('LANTERN LOW', 1, 's-lantern', 15),
  picked: Object.freeze([S('+ FIRST AID KIT', 0, 's-pick', 0.8), S('+ BANDAGE', 0, 's-pick', 0.8), S('+ ADRENALINE', 0, 's-pick', 0.8), S('+ BATTERY', 0, 's-pick', 0.8)]),
});

/** creature:clip rules by `${name}:${event}` ('start' is also used when the rig sends no event). */
const CLIP_RULES = Object.freeze({
  'rear_windup:start': RULES.windup,
  'strike:contact': RULES.strikeHit,
  'portal_snap:clap': RULES.portal,
  'roar_display:start': RULES.roar,
  'notice_snap:snap': RULES.snap,
  'notice_snap:start': RULES.snap,
  'knock_x3:knock': RULES.knock,
  'linger_breathe:inhale': RULES.breathe,
  'linger_breathe:start': RULES.breathe,
  'plate_shiver:start': RULES.shiver,
  'leg_probe:tap': RULES.probe,
  'recoil:clack': RULES.recoil,
});

const finite = (v) => typeof v === 'number' && isFinite(v);

// ---- THE GOLDEN MARK's blip wave (sim/hintWave.js): '[A soft golden blip, to your left]', the direction from the head's yaw when the
// wave reached the player (game.js puts sector / vert in the hint:wave:pass payload). Low priority, one group: never stacks.
const BLIP_DIR = ['ahead', 'ahead, to your right', 'to your right', 'behind you, to the right', 'behind you', 'behind you, to the left', 'to your left', 'ahead, to your left'];
const BLIP_SHORT = ['ahead', 'ahead right', 'right', 'behind right', 'behind', 'behind left', 'left', 'ahead left'];
/** The words of the blip's direction: sector 0..7 (sectorOf; -1 = on top of you), vert 1 above / -1 below / 0 level. Pure. */
export function hintBlipDirection(sector, vert) {
  const s = sector >= 0 && sector < 8 ? sector | 0 : -1;
  if (vert > 0 || vert < 0) return (vert > 0 ? 'above you' : 'below you') + (s >= 0 ? `, ${BLIP_SHORT[s]}` : '');
  return s >= 0 ? BLIP_DIR[s] : 'all around you';
}
const BLIP_RULES = [];
for (let v = -1; v <= 1; v++) for (let s = -1; s < 8; s++) BLIP_RULES.push(R(`[A soft golden blip, ${hintBlipDirection(s, v)}]`, 'world', 0, 'hintblip', 6, 3));
/** The frozen caption rule for a blip from `sector` / `vert` (no string built per event). */
export function hintBlipRule(sector, vert) {
  const s = sector >= 0 && sector < 8 ? sector | 0 : -1;
  const v = vert > 0 ? 1 : vert < 0 ? -1 : 0;
  return BLIP_RULES[(v + 1) * 9 + s + 1];
}

/**
 * The caption rule for a bus event, or null (not captioned, or below the threshold that makes it audible). Pure.
 * @param {string} type bus event name
 * @param {object} [p]  payload
 * @param {{x,z,yaw,ok}} [head] the listener's head (the knocker words its side from it)
 */
export function captionForEvent(type, p, head) {
  const e = p || {};
  if (e.skit) {
    // WP-SKITTER: the small red hunters share the creature events, tagged skit:true
    switch (type) {
      case 'creature:attack':
        return RULES.skitLunge;
      case 'creature:burst':
        return RULES.skitSteps;
      case 'creature:strike':
        return e.hit ? RULES.skitBite : RULES.skitMiss;
      case 'creature:step':
        return finite(e.distance) && e.distance < 26 && finite(e.intensity) && e.intensity > 0.25 ? RULES.skitSteps : null;
      default:
        return null;
    }
  }
  switch (type) {
    case 'creature:clip': {
      let ev = e.event == null || e.event === 'begin' ? 'start' : String(e.event);
      if (ev === 'begin') ev = 'start';
      return CLIP_RULES[`${e.name}:${ev}`] || null;
    }
    case 'creature:attack':
      return e.gate ? null : RULES.lunge;
    case 'creature:burst':
      return RULES.surge;
    case 'creature:strike':
      return e.hit ? RULES.strikeHit : RULES.strikeMiss;
    case 'creature:call':
      return finite(e.distance) && e.distance < 28 ? RULES.callNear : RULES.callFar;
    case 'creature:sighting':
      return RULES.vast;
    case 'creature:retreat':
      return RULES.retreat;
    case 'hint:wave:pass':
      return hintBlipRule(finite(e.sector) ? e.sector : -1, finite(e.vert) ? e.vert : 0);
    case 'creature:notice':
      return e.by === 'body' ? RULES.noticeBody : RULES.notice;
    case 'creature:leash':
      return RULES.leash;
    case 'mason:attack':
      return e.phase === 'rise' || e.phase === 'stare' ? RULES.masonRattle : e.phase === 'lock' ? RULES.masonLock : e.phase === 'strike' ? RULES.masonLunge : e.phase === 'dash' ? RULES.masonSurge : MASON_PATTERN_RULES[e.phase] || null;
    case 'creature:rope':
      return ROPE_RULES[e.beat] || null;
    case 'creature:loose':
      return e.tore ? RULES.ropeTorn : null;
    case 'creature:slam':
      return RULES.ropeSlam;
    case 'mason:crack':
      return RULES.crack;
    case 'mason:drip':
      return e.above && e.near < 9 ? RULES.drip : null;
    case 'mason:drip:you':
      return e.above ? RULES.dripYou : null;
    case 'mason:lift':
      return RULES.masonLift;
    case 'mason:throw':
      return RULES.masonThrow;
    case 'loose:mason':
      return RULES.looseMason;
    case 'creature:near':
      return e.on ? RULES.noRecovery : null;
    case 'creature:step':
      return finite(e.intensity) && e.intensity > 0.5 && (!finite(e.distance) || e.distance < 38) ? RULES.steps : null;
    case 'dresser:tick':
      return e.fast || (finite(e.distance) && e.distance < 24) ? RULES.dTick : null;
    case 'dresser:hum':
      return !finite(e.distance) || e.distance < 36 ? RULES.dHum : null;
    case 'dresser:step':
      return finite(e.distance) && e.distance < 22 ? RULES.dStep : null;
    case 'death:beat':
      return DEATH_BEAT_RULES[e.beat] || null;
    case 'wind:whoosh':
      return e.strength > 0.8 ? RULES.windWhoosh : null;
    case 'roach:skitter':
      return finite(e.n) && e.n >= 2 ? RULES.roachSkit : null;
    case 'roach:scatter':
      return finite(e.n) && e.n >= 3 ? RULES.roachScatter : null;
    case 'roach:squish':
      return RULES.roachSquish;
    case 'roach:burst':
      return RULES.roachBurst;
    case 'jetpack:ignite':
      return RULES.jetOn;
    case 'jetpack:cut':
      return e.reason === 'fuel' ? RULES.jetDry : null;
    case 'jetpack:empty':
      return RULES.jetEmpty;
    case 'jetpack:can':
      return RULES.jetCan;
    case 'jetpack:low':
      return RULES.jetLow;
    case 'dresser:measure':
      return RULES.dScrape;
    case 'dresser:saw':
      return RULES.dSaw;
    case 'holdfast:twitch':
    case 'holdfast:grip':
      return RULES.hfCrack;
    case 'holdfast:inhale':
    case 'holdfast:breath':
      return RULES.hfBreath;
    case 'holdfast:close':
      return RULES.hfClose;
    case 'holdfast:tear':
      return RULES.hfTear;
    case 'holdfast:crush':
      return RULES.hfCrush;
    case 'holdfast:knock':
      return e.n === 1 ? RULES.hfKnock : null;
    case 'platform:crumble':
      return RULES.crumble;
    case 'rope:slip':
      return finite(e.intensity) && e.intensity > 0.4 ? RULES.slip : null;
    case 'rope:jolt':
      return finite(e.speed) && e.speed > 8 ? RULES.jolt : null;
    case 'rope:catch':
      return RULES.ropeCatch;
    case 'grapple:break':
      return RULES.anchorBreak;
    case 'climb:strain':
      return finite(e.level) && e.level >= 1 ? RULES.gripWeak : null;
    case 'climb:slip':
      return RULES.gripLost;
    case 'health:low':
      return RULES.heart;
    case 'lantern:low':
      return RULES.lantern;
    case 'nv:on':
      return RULES.nvOn;
    case 'nv:off':
      return e.reason === 'respawn' ? null : RULES.nvOff;
    case 'trigger:rumble':
      return RULES.rumble;
    case 'trigger:debris':
      return RULES.debris;
    case 'seal:open':
      return RULES.sealOpen;
    case 'seal:land':
      return RULES.sealLocked;
    case 'bell:ring':
      return RULES.bell;
    case 'usher:listen':
      return RULES.uListen;
    case 'usher:coil':
      return RULES.uCoil;
    case 'usher:commit':
      return RULES.uCommit;
    case 'usher:whip':
      return e.lethal === false ? null : RULES.uWhip;
    case 'usher:recoil':
      return RULES.uRecoil;
    case 'usher:snuff':
      return RULES.uSnuff;
    case 'usher:blow':
      return RULES.uBlow;
    case 'usher:seat':
      return RULES.uSeat;
    case 'evening:stroke':
      return RULES.uGreatBell;
    case 'c2:creak':
      return RULES.creak;
    case 'c2:crash':
      return RULES.crash;
    case 'c2:ratchet':
      return RULES.ratchet;
    case 'c2:shutter':
      return RULES.shutter;
    case 'c2:knock':
      return RULES.knockDoor;
    case 'c2:grind':
      return RULES.grind;
    case 'c2:stop':
      return RULES.stopAll;
    case 'lamp:all':
      return RULES.lastLamp;
    case 'c2:caption':
      return dynRule(e.text, e.kind);
    case 'objective:progress':
      if (e.verb === 'breach') return e.k < e.of ? RULES.ratchet : null; // the last one is the break (breach:break)
      return e.verb === 'haul' || e.verb === 'winch' ? RULES.ratchet : e.verb === 'lamp' ? RULES.lampCatch : e.verb === 'survive' ? RULES.bolt : null;
    case 'breach:hit':
      return RULES.stoneCrack;
    case 'breach:break':
      return RULES.keystone;
    case 'nook:warn':
      return RULES.nookScrape;
    case 'nook:spent':
      return RULES.nookSpent;
    case 'arena:pause':
      return RULES.boltsHold;
    case 'lane:warn':
      return RULES.laneWarn;
    case 'squall:warn':
      return RULES.squallWarn;
    case 'squall:on':
      return RULES.squall;
    case 'platform:strain':
      return RULES.strain;
    case 'lane:on':
      return RULES.debris;
    case 'knocker:clack':
      return e.idx === 0 ? knockerCaption(head, e.x, e.z) : null; // the start of a bar (the group's cooldown keeps it to one line)
    case 'knocker:end':
      return e.reason === 'lost' ? KNOCKER_RULES.lost : null;
    case 'grenade:throw':
      return WEAPON_RULES.fuse;
    case 'grenade:blast':
      return WEAPON_RULES.blast;
    case 'creature:frighten':
      return e.stagger ? WEAPON_RULES.stagger : WEAPON_RULES.flee;
    case 'skitter:killed':
      return WEAPON_RULES.squish;
    case 'player:hit':
      return e.source === 'skitter' ? RULES.hitBite : e.source === 'thrown' ? RULES.hitThrown : RULES.hit;
    case 'hit:ring':
      return e.source === 'skitter' ? null : RULES.hitRing;
    default:
      return SFX_CAPTIONS[type] || null;
  }
}

/** The colour-safe status cue for a bus event, or null. Pure. */
export function statusForEvent(type, p) {
  const e = p || {};
  switch (type) {
    case 'health:low':
      return STATUS_RULES.lowHealth;
    case 'health:damage':
      return e.cause === 'hazard' || e.cause === 'rockfall' ? STATUS_RULES.hazard : null;
    case 'climb:strain':
      return finite(e.level) && e.level >= 1 ? STATUS_RULES.gripWeak : null;
    case 'climb:slip':
      return STATUS_RULES.gripLost;
    case 'lantern:low':
      return STATUS_RULES.lantern;
    case 'pickup:collect':
      return finite(e.kind) && e.kind >= 0 && e.kind < 4 ? STATUS_RULES.picked[e.kind | 0] : null;
    default:
      return null;
  }
}

/** Every bus event the tracker listens to. */
export const CAPTION_EVENTS = Object.freeze([
  'usher:listen',
  'usher:coil',
  'usher:commit',
  'usher:whip',
  'usher:recoil',
  'usher:snuff',
  'usher:blow',
  'usher:seat',
  'evening:stroke',
  'c2:creak',
  'c2:crash',
  'c2:ratchet',
  'c2:shutter',
  'c2:grind',
  'c2:knock',
  'c2:stop',
  'lamp:all',
  'c2:caption',
  'creature:clip',
  'creature:attack',
  'creature:burst',
  'creature:strike',
  'creature:call',
  'creature:sighting',
  'creature:retreat',
  'creature:notice',
  'creature:leash',
  'mason:attack',
  'creature:near',
  'creature:step',
  'dresser:tick',
  'dresser:hum',
  'dresser:step',
  'death:beat',
  'wind:whoosh',
  'roach:skitter',
  'roach:scatter',
  'roach:squish',
  'roach:burst',
  'jetpack:ignite',
  'jetpack:cut',
  'jetpack:empty',
  'jetpack:can',
  'jetpack:low',
  'dresser:measure',
  'dresser:saw',
  'holdfast:twitch',
  'holdfast:grip',
  'holdfast:inhale',
  'holdfast:breath',
  'holdfast:close',
  'holdfast:tear',
  'holdfast:crush',
  'holdfast:knock',
  'platform:crumble',
  'rope:slip',
  'rope:jolt',
  'rope:catch',
  'grapple:break',
  'climb:strain',
  'climb:slip',
  'health:low',
  'lantern:low',
  'nv:on',
  'nv:off',
  'trigger:rumble',
  'trigger:debris',
  'seal:open',
  'seal:land',
  'bell:ring',
  'objective:progress',
  'lane:warn',
  'lane:on',
  'squall:warn',
  'squall:on',
  'platform:strain',
  'breach:hit',
  'breach:break',
  'nook:warn',
  'nook:spent',
  'arena:pause',
  'health:damage',
  'pickup:collect',
  'hint:wave:pass',
  'creature:rope', // TETHERS.md
  'creature:loose',
  'creature:slam',
  'mason:crack', // MASON_BODY.md
  'mason:drip', // MASON_BLOOD.md
  'mason:drip:you',
  'mason:lift', // LOOSE_OBJECTS.md
  'mason:throw',
  'loose:mason',
  'knocker:clack',
  'knocker:end',
  'grenade:throw',
  'grenade:blast',
  'creature:frighten',
  'skitter:killed',
  'player:hit',
  'hit:ring',
  ...SFX_CAPTION_EVENTS,
]);

/** Direction sector names (0 = straight ahead, clockwise). */
export const SECTOR_NAMES = Object.freeze(['ahead', 'ahead right', 'right', 'behind right', 'behind', 'behind left', 'left', 'ahead left']);

/**
 * Sector (0..7, 0 = ahead, clockwise from above) of a source at (sx, sz) seen from a head at (hx, hz) looking along `yaw`
 * (three.js yaw: forward = (−sin yaw, −cos yaw)). −1 when the source is (nearly) on top of the head.
 */
export function sectorOf(hx, hz, yaw, sx, sz) {
  const dx = sx - hx;
  const dz = sz - hz;
  if (dx * dx + dz * dz < 1) return -1;
  const fwd = -Math.sin(yaw) * dx - Math.cos(yaw) * dz;
  const right = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
  const a = Math.atan2(right, fwd);
  return ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
}

function makeLine() {
  return { on: false, rule: null, text: '', kind: 'world', sev: 0, group: '', age: 0, ttl: 0, hasSrc: false, sx: 0, sy: 0, sz: 0, sector: -1, vert: 0, near: false };
}

/**
 * Keeps the live caption lines. `lines` is a fixed array of three slots (allocation-free); `rev` changes whenever the
 * visible text or a direction changes, so the UI repaints only then.
 */
export class CaptionTracker {
  /** @param {{captions?: () => boolean, status?: () => boolean}} [opts] which kinds are wanted right now (settings.captions / settings.colorSafe) */
  constructor(opts) {
    this.wantCaptions = (opts && opts.captions) || (() => true);
    this.wantStatus = (opts && opts.status) || (() => true);
    this.lines = [];
    for (let i = 0; i < MAX_LINES; i++) this.lines.push(makeLine());
    this.rev = 0;
    this.clock = 0;
    this._groups = Object.create(null); // group -> clock of its last caption
    this._dirT = 0;
    this._head = null; // the last head pose update() was given (the knocker words its side from it)
    this._offs = [];
  }

  /** Subscribes to the bus (returns an unsubscribe). Call once. */
  attach(bus) {
    if (!bus || typeof bus.on !== 'function') return () => {};
    for (const type of CAPTION_EVENTS) {
      const off = bus.on(type, (p) => this.push(type, p));
      if (typeof off === 'function') this._offs.push(off);
    }
    return () => this.detach();
  }

  detach() {
    for (const off of this._offs) off();
    this._offs.length = 0;
  }

  clear() {
    for (const l of this.lines) l.on = false;
    this._groups = Object.create(null);
    this.rev++;
  }

  /** Feeds one bus event. Returns the (last) line it produced / refreshed, or null. */
  push(type, p) {
    let out = null;
    if (this.wantCaptions()) {
      const rule = captionForEvent(type, p, this._head);
      if (rule) out = this._take(rule, type, p) || out;
    }
    if (this.wantStatus()) {
      const rule = statusForEvent(type, p);
      if (rule) out = this._take(rule, type, p) || out;
    }
    return out;
  }

  _take(rule, type, p) {
    const last = this._groups[rule.group];
    if (last !== undefined && this.clock - last < rule.cd) return null;
    this._groups[rule.group] = this.clock;
    // The same sentence already up: refresh it. Otherwise take a free slot, else the oldest least-severe one.
    let slot = null;
    for (const l of this.lines) if (l.on && l.rule === rule) slot = l;
    if (!slot) for (const l of this.lines) if (!l.on) { slot = l; break; }
    if (!slot && rule.low) return null; // a low-priority caption (the swarm skitterlings) never pushes another line off
    if (!slot) {
      let worst = -1;
      for (const l of this.lines) {
        const score = (2 - l.sev) * 100 + l.age;
        if (score > worst) {
          worst = score;
          slot = l;
        }
      }
    }
    slot.on = true;
    slot.rule = rule;
    slot.text = rule.text;
    slot.kind = rule.kind;
    slot.sev = rule.sev;
    slot.group = rule.group;
    slot.age = 0;
    slot.ttl = rule.ttl;
    let e = p || {};
    if (e.data && finite(e.data.x) && finite(e.data.y) && finite(e.data.z)) e = e.data; // level triggers carry the source in data
    else if (type.indexOf('trigger:') === 0) e = {}; // ... otherwise x/z are the player's own
    slot.hasSrc = finite(e.x) && finite(e.y) && finite(e.z);
    if (slot.hasSrc) {
      slot.sx = e.x;
      slot.sy = e.y;
      slot.sz = e.z;
    }
    slot.sector = -2; // direction not computed yet
    this._dirT = 0;
    this.rev++;
    return slot;
  }

  /** Ages the lines and refreshes their directions from the head pose {x,y,z,yaw,ok}. */
  update(dt, head) {
    this.clock += dt;
    if (head) this._head = head;
    let any = false;
    for (const l of this.lines) {
      if (!l.on) continue;
      l.age += dt;
      if (l.age >= l.ttl) {
        l.on = false;
        this.rev++;
        continue;
      }
      any = true;
    }
    if (!any) return;
    this._dirT -= dt;
    if (this._dirT > 0) return;
    this._dirT = DIR_REFRESH;
    for (const l of this.lines) {
      if (!l.on) continue;
      let sector = -1;
      let vert = 0;
      let near = false;
      if (l.hasSrc && head && head.ok) {
        sector = sectorOf(head.x, head.z, head.yaw, l.sx, l.sz);
        const dy = l.sy - head.y;
        vert = dy > 6 ? 1 : dy < -6 ? -1 : 0;
        const dx = l.sx - head.x;
        const dz = l.sz - head.z;
        near = dx * dx + dy * dy + dz * dz < 144;
      }
      if (sector !== l.sector || vert !== l.vert || near !== l.near) {
        l.sector = sector;
        l.vert = vert;
        l.near = near;
        this.rev++;
      }
    }
  }
}
