# Pitch: the demo (postponed)

Pitch as a free demo for Steam (PC) and the Meta store (VR). Built so far: the torch's battery, and a Mason that notices you only by your light (`tools/pitch/README.md`).
The suit and its heat vision are left out for now. Everything else here is the list for when work on it goes on.

**The idea in one line:** your suit hides you, your torch guides you, and both run out.

## Two batteries

| | Torch | Thermal suit |
| --- | --- | --- |
| Lasts (first guess) | 4 minutes | 5 minutes |
| Running low | flickers, turns yellow | beeps, its lights flicker, you hear your own breath |
| Empty | dark, but for flares and the faint light of the suit | the Mason sees your heat, and comes |
| The battery in the world | small, a white light that blinks | bigger, a green light that blinks |

- You carry two spares of each. To change one takes two seconds; in VR you push it in with your hand.
- **Suit on:** the Mason crawls past you. It hears loud noise and notices a torch that shines on it.
- **Suit low:** its head turns towards you.
- **Suit empty:** it sees you from far away. You get away with a new battery and by getting out of its sight, or through a hole that is too narrow for it.
- **The scare:** a small screen (your wrist in VR, a corner of the picture on a PC) shows you how *it* sees you: a warm shape in the cold.

## Camps

- Four more small camps besides the Lost Camp. About 30 places where a battery can lie, about 10 of them used in a run, by chance.
- Always one of each kind within two rooms, so nobody is stuck.
- The suit always runs out for the first time in the Crystal Chamber.

## Story

- One line at the start: "A team went down. You were sent to bring them back."
- One note in the Lost Camp.
- **The end:** you see daylight. The suit dies. The Mason smashes the ledge. A river, a waterfall, a huge dark hall. One pair of eyes opens, then dozens. Black. "Wishlist now"
  (Steam on a PC, the Meta store in VR). The fall is short, and made so that it does not make anyone sick in VR.

## Order of work

1. Batteries, the suit, their displays
2. How it sees you (heat vision)
3. Camps, and batteries placed by chance
4. The end, and the wishlist card
5. Repairs: crystals that look like planks on "Low", the wall in the Lost Camp that is too bright; balance
6. You play it on the website
7. Packaging: a Windows app for Steam, an app for the Meta store

## The stores (look these up again before starting, they change)

- **Steam:** a demo has its own app ID, tied to the full game. The full game needs a public "coming soon" page: allow at least 7 working days for the review, and the page has to be up for
  at least 2 weeks before a release. Voices and art made with AI have to be declared.
- **Meta:** takes web games that run in VR, packaged with `@meta-quest/bubblewrap-cli`. They need a web domain of their own (a project page on github.io cannot serve
  `/.well-known/assetlinks.json`). Hand it in at least 2 weeks early. No clear rule about demos was found.
- Check that the name "Pitch" is free.
