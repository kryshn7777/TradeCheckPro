#!/usr/bin/env python3
"""PITCH - voice.py: the voice of someone the Mason has taken, as it repeats it from the dark (public/pitch/assets/sfx/lost_*.ogg).

The words are spoken by the speech engine of The Lantern (tools/abyssal-tether-3d/voice/performer.py, ZONOS3-Mini, Apache-2.0; build_voices.py --fetch-only gets
it), several takes each, the one a speech recogniser understands best. Then it is done to them what a throat does that was not made for words: the pitch wanders,
a second, lower throat says the same a little too slowly, a syllable sticks, and it ends in a breath drawn backwards.

  python3 tools/pitch/voice.py [takes] [which lines, by number]
"""
import os
import subprocess
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'abyssal-tether-3d', 'voice'))
import performer  # noqa: E402

OUT = os.path.join(HERE, '..', '..', 'public', 'pitch', 'assets', 'sfx')
SR = 44100
WOMAN, MAN = 'Savannah en American F 1', 'Wyatt en American M 1'
AFRAID = {'emotions.scared': 7, 'mood.arousal': 0.6}
WHISPER = {'delivery.whisper': 3, 'emotions.scared': 4}
CALM = {'emotions.serene': 1.5, 'mood.arousal': -0.5, 'delivery.tempo': -0.7}
LINES = [
    ('Hello? Is somebody there?', WOMAN, AFRAID),
    ('Please. Turn off the light.', WOMAN, WHISPER),
    ("Don't look at me.", MAN, CALM),
    ('Help me. Please help me.', WOMAN, AFRAID),
    ("I'm right behind you.", MAN, CALM),
    ("It's all right. Come down here.", WOMAN, CALM),
]

def wow(x, by, hz, rng):
    """the pitch wanders: read at a pace that is never steady"""
    n = len(x)
    t = np.arange(int(n * 1.06)) / SR
    p = rng.uniform(0, 6.28, 3)
    v = 1 + by * (np.sin(6.283 * hz * t + p[0]) + 0.6 * np.sin(6.283 * hz * 2.7 * t + p[1]) + 0.35 * np.sin(6.283 * hz * 7.3 * t + p[2]))
    at = np.cumsum(v)
    return np.interp(at[at < n - 1], np.arange(n), x)

def wrong(x, seed):
    rng = np.random.default_rng(seed)
    x = x / (np.abs(x).max() + 1e-9)
    loud = np.abs(x) > 0.03
    a, b = np.argmax(loud), len(x) - np.argmax(loud[::-1])
    x = x[max(0, a - 400):b + 2000]
    # a syllable sticks: the loudest place of the last half, three times over, each fainter
    half = len(x) // 2
    e = np.convolve(np.abs(x), np.ones(2200) / 2200, 'same')
    k = half + int(np.argmax(e[half:]))
    w = int(0.085 * SR)
    s = x[max(0, k - w // 2):k + w // 2] * np.hanning(w if k >= w // 2 else k + w // 2)[:len(x[max(0, k - w // 2):k + w // 2])]
    one = wow(x, 0.022, 0.9, rng)
    two = np.interp(np.arange(0, len(x) - 1, 0.77), np.arange(len(x)), x)
    two = wow(two, 0.03, 1.4, rng)
    n = int(max(len(one), len(two)) + 1.1 * SR)
    y = np.zeros(n)
    y[:len(one)] += 0.8 * one
    y[int(0.03 * SR):int(0.03 * SR) + len(two)] += 0.5 * two
    at = len(one) + int(0.05 * SR)
    for i in range(3):
        y[at:at + len(s)] += s * (0.5 - 0.13 * i)
        at += int(0.105 * SR) + 300 * i
    # the breath goes the wrong way
    m = int(0.5 * SR)
    air = np.diff(rng.standard_normal(m + 1)) * np.linspace(0, 1, m) ** 2.2 * 0.05
    y[at:at + m] += air[:len(y[at:at + m])]
    y = np.tanh(y * 1.6)
    return y / np.abs(y).max() * 0.85

def main():
    takes = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    only = [int(v) for v in sys.argv[2:]] or range(len(LINES))
    eng = performer.Engine()
    judge = performer.Judge()
    try:
        for i in only:
            text, who, how = LINES[i]
            best = None
            for seed in range(1, takes + 1):
                x = eng.say(text, who, how, [], seed)
                heard, _ = judge.hear(x)
                bad = performer.word_errors(text, heard) if heard else 9

                print(i, seed, f'{len(x) / SR:.1f}s', bad, heard, flush=True)
                if best is None or bad < best[0]:
                    best = (bad, x)
                if bad == 0:
                    break
            y = wrong(best[1].astype(np.float64), 100 + i)
            out = os.path.join(OUT, f'lost_{i}.ogg')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-af', 'highpass=f=90,lowpass=f=7500', '-ar', '24000', '-c:a', 'libopus', '-b:a', '32k', '-fflags', '+bitexact', out],
                           input=y.astype('<f4').tobytes(), check=True)
            print('wrote', out, os.path.getsize(out), flush=True)
    finally:
        eng.close()

if __name__ == '__main__':
    main()
