# The Mason's attack pattern

> "Mason AI makes it float on air. Fix it and make it more menacing, give it an attack pattern." / "It appears by surprise."

- **On the stone.** Only its neck (4 links, was 7) leaves the wall when it rears; the body behind lies on the masonry with its feet planted. Measured over 72 runs: while it stalks, rises or stares 0 to 3 % of its blocks are more than 2.6 m off stone.
- **The pattern** (`sim/masonPattern.js`, one per difficulty): it comes at you from the side or from behind (`flank`), shows you a false blow (`feint`), strikes twice, leaves (`hide`), waits where you cannot see it (`lurk`), and comes out close (`ambush`). Sometimes it climbs and hangs over you (`climb`, `above`), turns its face down (`face`) and drops.
- **Quiet.** While it hides or hangs above, it makes no sound at all.
- **The deeper the faster:** up to 22 % at the bottom.
- The strike reaches 1.75 / 1.6 / 1.5 m from its point (normal / nightmare / abyss), so that stepping aside at the lock works.
- The end of the wind-up no longer snaps the head 1.1 m in one frame.

Tests: `tests/creature/strikes.mjs`, `walls.mjs`, `sight.mjs`, `tests/render/test-mason-attack.mjs`.
