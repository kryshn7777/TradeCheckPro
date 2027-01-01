#!/usr/bin/env python3
"""PITCH - crawl.py: what the Mason sounds like when it moves (public/pitch/assets/sfx/crawl_*.ogg).   python3 tools/pitch/crawl.py
Made from the recordings The Lantern has already (pack.bin, all CC0: breaking bones and carrots, a pick on stone, a pan dragged over a floor, wet meat):
  crawl_slow   twelve claws feeling their way: three or four quick ticks, a scrape, a wait              (a loop)
  crawl_fast   the same claws at a run, one after another down the body, in spurts like an insect's     (a loop)
  crawl_body   what it drags behind: grit, and something wet                                            (a loop)
  crawl_throat four times the dry rattle it makes when it stands still and listens
A loop is written round a ring, so it has no seam. Needs numpy, scipy and ffmpeg."""
import json
import os
import struct
import subprocess

import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt, resample

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
PACK = os.path.join(HERE, '../../public/abyssal-tether-3d/assets/audio/sfx/pack.bin')
OUT = os.path.join(HERE, '../../public/pitch/assets/sfx')
R = np.random.default_rng(41)


def pack():
    b = open(PACK, 'rb').read()
    n = struct.unpack('<I', b[4:8])[0]
    h = json.loads(b[8:8 + n])

    def take(at, size):
        p = subprocess.run(['ffmpeg', '-v', 'error', '-i', '-', '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], input=b[8 + n + at:8 + n + at + size], stdout=subprocess.PIPE, check=True)
        return np.frombuffer(p.stdout, np.float32).astype(float)
    return {k: [take(t[0], t[1]) for t in h['slots'][k]] for k in ('whip', 'bone_crack', 'pick_stone', 'knock', 'stone_drag', 'squish', 'chew', 'pebbles', 'step_grit')}


S = pack()
band = lambda x, lo=None, hi=None, n=2: sosfilt(butter(n, [lo, hi] if lo and hi else (lo or hi), 'band' if lo and hi else 'hp' if lo else 'lp', fs=SR, output='sos'), x)


def speed(x, k):
    return resample(x, max(8, int(len(x) / k)))


def grain(x, sec, at=None):
    n = min(len(x), int(sec * SR))
    a = int((R.random() if at is None else at) * (len(x) - n))
    g = x[a:a + n].copy()
    f = min(n // 2, int(.006 * SR))
    g[:f] *= np.linspace(0, 1, f)
    g[-f:] *= np.linspace(1, 0, f)
    return g / (np.abs(g).max() + 1e-9)


def hit(x):
    """the attack of a recording: from just before its loudest moment"""
    i = int(np.argmax(np.abs(x)))
    return x[max(0, i - int(.0015 * SR)):]


class Claw:
    """one leg: always the same nail on the same foot, so that the ear can count them"""
    def __init__(self, i):
        src = [('whip', 1.5), ('bone_crack', 1.35), ('pick_stone', .95), ('knock', 1.9)][i % 4]
        x = S[src[0]][R.integers(len(S[src[0]]))]
        self.x = band(speed(hit(x), src[1] * R.uniform(.82, 1.25)), 420, 9500)
        self.long = R.uniform(.022, .05)
        self.pitch = R.uniform(.9, 1.1)

    def tick(self, hard):
        n = int(.16 * SR)
        x = speed(self.x, self.pitch * R.uniform(.95, 1.06))[:n]
        x = x * np.exp(-np.arange(len(x)) / SR / (self.long * (.7 + .6 * hard)))
        return x / (np.abs(x).max() + 1e-9) * hard

    def scrape(self, sec, hard):
        x = band(speed(grain(S['stone_drag'][R.integers(2)], sec * 1.7), 1.7), 1500, 9000)
        t = np.linspace(0, 1, len(x))
        return x / (np.abs(x).max() + 1e-9) * np.sin(np.pi * t ** .6) * hard


def ring(sec):
    return np.zeros(int(sec * SR))


def put(o, x, at):
    i = (int(at * SR) + np.arange(len(x))) % len(o)
    np.add.at(o, i, x)


def slow(sec=9.0):
    o = ring(sec)
    legs = [Claw(i) for i in range(12)]
    t, leg = 0., 0
    while t < sec - .35:
        for k in range(R.integers(2, 6)):  # a few legs, one after the other
            c = legs[leg % 12]
            leg += 1
            put(o, c.tick(R.uniform(.45, 1)), t)
            if R.random() < .4:
                put(o, c.scrape(R.uniform(.09, .24), R.uniform(.1, .24)), t + .012)
            t += R.uniform(.05, .125)
        t += R.choice([.16, .22, .3, .62], p=[.35, .3, .25, .1]) * R.uniform(.85, 1.2)
    return o


def fast(sec=7.0):
    o = ring(sec)
    legs = [Claw(i) for i in range(12)]
    t = 0.
    while t < sec - .2:
        end = min(sec - .1, t + R.uniform(.7, 1.9))  # a spurt
        cyc = R.uniform(.34, .42)
        p = 0
        while t < end:
            push = .55 + .45 * np.sin(np.pi * min(1, (end - t) / .35) / 2)
            c = legs[(p * 5) % 12]  # the wave runs down the body, left and right in turn
            put(o, c.tick(R.uniform(.4, 1) * push), t + R.normal(0, .006) if t > .02 else t)
            if R.random() < .18:
                put(o, c.scrape(R.uniform(.05, .11), R.uniform(.1, .22)), t)
            t += cyc / 12 * (1 + .35 * np.sin(p * .55))
            p += 1
        t += R.uniform(.05, .17)
    return o


def body(sec=8.0):
    o = ring(sec)
    t = 0.
    while t < sec:
        n = R.uniform(.5, 1.1)
        g = speed(grain(S['stone_drag'][R.integers(2)], min(.9, n * .45)), .45)
        g = band(g, 90, 2400)
        put(o, g * np.sin(np.pi * np.linspace(0, 1, len(g))) * R.uniform(.5, 1), t)
        t += n * R.uniform(.35, .6)
    for _ in range(int(sec * 5)):
        g = band(speed(grain(S['pebbles'][R.integers(3)] if R.random() < .5 else S['step_grit'][R.integers(4)], .12), R.uniform(.8, 1.2)), 900, 8000)
        put(o, g * np.exp(-np.arange(len(g)) / SR / .04) * R.uniform(.05, .2), R.uniform(0, sec))
    for _ in range(int(sec * 2.4)):
        k = 'squish' if R.random() < .7 else 'chew'
        g = band(speed(grain(S[k][R.integers(len(S[k]))], .28), R.uniform(.5, .72)), 130, 3600)
        put(o, g * np.sin(np.pi * np.linspace(0, 1, len(g)) ** .5) * R.uniform(.25, .7), R.uniform(0, sec))
    return o


def throat(k):
    """a dry rattle: single clicks in a wet pipe, slower and slower, with a breath under it"""
    sec = [1.5, 1.1, 1.9, 1.3][k]
    n = int((sec + .5) * SR)
    o = np.zeros(n)
    t, f0 = .03, [34, 27, 30, 40][k]
    c = [band(hit(x), 200, 7000)[:int(.03 * SR)] for x in S['bone_crack'] + S['whip']]
    while t < sec:
        u = t / sec
        x = speed(c[R.integers(len(c))], R.uniform(.7, 1.0))
        x = x * np.exp(-np.arange(len(x)) / SR / .007)
        x = x / (np.abs(x).max() + 1e-9) * (.35 + .65 * np.sin(np.pi * min(1, u * 1.15)) ** .6) * R.uniform(.6, 1)
        i = int(t * SR)
        o[i:i + len(x)] += x[:n - i]
        rate = f0 * (1 - u) ** .8 + 7
        t += 1 / rate * R.uniform(.75, 1.35)
    air = band(R.normal(0, 1, n), 350, 2600) * np.interp(np.arange(n) / SR, [0, .12, sec * .6, sec + .3, sec + .5], [0, .05, .035, .012, 0])
    x = o + air
    y = .5 * x
    for f, q, g in ((310, 5, 1.3), (760, 7, 1.0), (1340, 8, .7), (2650, 7, .3)):
        y += g * sosfilt(butter(1, [f * (1 - .5 / q), f * (1 + .5 / q)], 'band', fs=SR, output='sos'), x) * 3
    return y


def write(name, x, loud, loop=False, kbps=64):
    x = sosfiltfilt(butter(2, 60, 'hp', fs=SR, output='sos'), np.tile(x, 3))[len(x):2 * len(x)] if loop else band(x, 60)
    w = 2400
    e = np.sqrt(np.convolve(band(x, 250) ** 2, np.ones(w) / w, 'same'))
    x = x * 10 ** (loud / 20) / np.percentile(e, 97)
    top = 10 ** (-1 / 20)
    x = np.where(np.abs(x) > .6, np.sign(x) * (.6 + (top - .6) * np.tanh((np.abs(x) - .6) / (top - .6))), x)
    p = os.path.join(OUT, f'{name}.ogg')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libopus', '-b:a', f'{kbps}k', '-map_metadata', '-1', p], input=x.astype(np.float32).tobytes(), check=True)
    on = np.abs(band(x, 1500))
    f = int(.005 * SR)
    v = on[:len(on) // f * f].reshape(-1, f).max(1)
    hits = int(((v[1:] > .12) & (v[1:] > v[:-1] * 2.2)).sum())
    print(f'{name:16s} {len(x) / SR:4.1f} s  peak {np.abs(x).max():.2f}  ticks {hits / (len(x) / SR):4.1f}/s  {os.path.getsize(p) / 1024:.0f} KB')


os.makedirs(OUT, exist_ok=True)
write('crawl_slow', slow(), -17, True)
write('crawl_fast', fast(), -15, True)
write('crawl_body', body(), -19, True)
for i in range(4):
    write(f'crawl_throat{i}', throat(i), -16)
