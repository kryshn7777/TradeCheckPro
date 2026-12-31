# Voice direction (VO_DIRECTION)

Requests: "Install a better Kokoro and replace the sounds and voices with better ones", "Make sure the emotions and expressions are conveyed
properly", "Finish the voices".

Every voiced line (155 on the radio and at the puzzles, 16 in the opening) is an AI placeholder that is *performed*: a script of moods, pauses
and stresses, spoken in one breath by one voice, the best of several takes. A human recording overrides any line with no code change
(`VO_SCRIPT.md` section 4). **No person has listened to these clips**: they were chosen and checked by measurement.

## The engine
ZONOS3-Mini (Zyphra; model and stock voices Apache-2.0, runtime MIT) on its native CPU server, pinned to one commit, each model file checked
against a SHA-256 (`voice/zonos_models.json`). It replaced Kokoro-82M, which can only read: its emotions were made of speed, pitch and glued-on
breaths. Here mood, whisper, loudness, age and pace are controls of the model itself, for a whole line or a single word.

    python3 voice/performer.py --fetch                      clone, build, download (about 1.2 GB, git-ignored)
    python3 voice/performer.py --audition 5                 takes for every line that has none, or whose script has changed
    python3 voice/performer.py --audition 4 --first 9 --only id,id   more takes; the old one stays unless one beats it
    python3 voice/performer.py --render --part 0/2          the chosen takes (several at once, each its own AT3D_ZONOS_PORT)
    python3 build_voices.py ; python3 voice/build_opening_vo.py      the clips and their manifests
    python3 voice/measure_emotion.py --model DIR            what a machine hears in them

## The cast
Stock voices of the model, no real person's recording. `voice/performance.json` `cast`:

| Speaker | Voice | Directed | Middle pitch |
|---|---|---|---|
| ODESSA | Savannah, American | older, a little lower: warm, has said these words before | 184 Hz |
| TICK | Jett, American | lower, more like talk than like a presenter, so the nerves read under the jokes | 142 Hz |
| MAREN | Imogen, British | two steps older, dry | 153 Hz |
| VESPER | Rupert, British | the melody taken out: the suit never means anything by it | 114 Hz |
| ELIAS | Wyatt, American | older, deeper, husky, at the microphone: he is inside the suit | 88 Hz |

## The script
`voice/performance.json` `lines` (the opening: `voice/opening_performance.json`): the moment, the emotion, a `mood` (22 of them, `moods`), a speed,
extra `controls`, and the take: phrases, pauses in ms, `*stress*`, cut-off false starts, `trail` for a phrase that dies away.

## Choosing a take
Each line is spoken with several seeds. Every take is judged: does a recogniser (Whisper small.en) hear exactly the words, does it fit its slot, is
the pitch that of the same person, is it as lively as the mood wants. A take that does not fit gives its pauses first, then its pace. The winner's
seed and its measurements are in `voice/takes.json`, so a build is repeatable. A changed script makes the stored take stale and the build refuses it.

Learned on the way: at full strength `afraid` and `bright` threw Tick's voice up by most of an octave, another person; those lines have the pitch and
the excitement taken down. A whisper at full strength swallows the ends of sentences; those lines have some voice put back.

## Do the feelings come across? (measured, not heard)

`voice/measure_emotion.py` lets a speech emotion classifier hear every clip and compares each line with the same speaker's other lines. Result for the shipped
takes: **46 of the 93 lines that were directed to a feeling have more of it than their speaker usually has.** That is about what chance would give, so as a
whole this check does not prove the emotions work. Read by mood it says more:

- Heard as written: urgent 4/4, awe 3/3, hushed 6/7, uneasy 4/5, bright 3/4.
- Not heard: Maren's curious lines 1/15 (heard as angry), Tick's and Elias's jokes 7/21 (heard as fearful).
- Odessa's warm and proud lines are heard as happy nearly every time (0.8 to 1.0); they count as misses only because all of her lines are.

The classifier hears the speaker first: nearly everything Maren says is "angry" and nearly everything Tick says "fearful", whatever the direction. Stronger
directions for the jokes and the curious lines were tried on three lines (happy 4 and 6, interested 4 and 6, content): the voices jumped to twice
their pitch (Tick 160 to about 300 Hz, Maren 160 to about 300 Hz), words went missing, and the classifier heard fear, not joy. The shipped takes stayed.
The next step here is a person's ear, or an actor.
