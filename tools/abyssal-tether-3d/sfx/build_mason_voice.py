"""THE LANTERN: the Mason's voice, built out of recordings of people and animals (all CC0, from Freesound by way of FSD50K).

    python build_mason_voice.py RAW_DIR            writes public/abyssal-tether-3d/assets/audio/sfx/mason_*.mp3
    python build_mason_voice.py RAW_DIR --wav DIR  also keeps the WAV files (to listen, to measure)

Owner: "the current one sounds machine, I need something like the Sealed Vessel's roar". What that kind of roar is made of (none of it is taken from
that game): a voice with nothing inside it. A held human scream, far too low for a human throat, hoarse, hardly any note in it; under it a wet
animal growl that tears it up; over it air; all of it hollow, as if the throat were a stone pipe; it is drawn in before it comes out, and the shaft
goes on with it after it has stopped.

The deeper you are the lower, the longer, the louder and the more of them there are: three steps (0 up top, 1 the middle, 2 far down).
"""
import argparse
import os
import subprocess
import sys

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt, sosfiltfilt

SR = 44100
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '../../../public/abyssal-tether-3d/assets/audio/sfx'))

# id: (what it is, who recorded it, start s, end s)
SOURCES = {
    'long': (104033, 'Scream_aaa-1.aif', 'RutgerMuller', 0.4, 4.9),
    'hiss': (104032, 'Scream5_Hissy.aif', 'RutgerMuller', 0.15, 3.0),
    'hiss2': (104029, 'Scream2_Hissy.aif', 'RutgerMuller', 0.05, 2.2),
    'shriek': (433735, 'TiffanyMarzVO_Shrieker_Screeching_Scream', 'Voices_Of_Marz', 1.8, 4.4),
    'growl': (276577, 'Dragons Dying Breath', 'MickBoere', 1.3, 5.8),
    'beast': (326743, 'Beast Roar from raw to finish.wav', 'cylon8472', 0.3, 1.8),
    'roar': (410343, 'Roar.wav', 'waxsocks', 1.4, 4.6),
    'inhale': (394732, 'inhale', 'inseedee', 0.25, 1.7),
}


def load(raw, key):
    n, _, _, a, b = SOURCES[key]
    x, sr = sf.read(os.path.join(raw, f'{n}.wav'), dtype='float64', always_2d=True)
    x = x.mean(1)
    if sr != SR:
        x = resample_poly(x, SR, sr)
    x = x[int(a * SR) : int(b * SR)]
    f = int(0.03 * SR)
    x[:f] *= np.linspace(0, 1, f)
    x[-f * 4 :] *= np.linspace(1, 0, f * 4)
    return x / (np.abs(x).max() + 1e-9)


def band(x, lo=None, hi=None, order=2):
    if lo:
        x = sosfilt(butter(order, lo, 'hp', fs=SR, output='sos'), x)
    if hi:
        x = sosfilt(butter(order, hi, 'lp', fs=SR, output='sos'), x)
    return x


def throat(x, semis, bend=0.0, wow=0.0, seed=0):
    """Played slower: pitch and throat go down together (a bigger animal, not a shifted voice). bend: semitones it sags by at the end."""
    n = len(x)
    rng = np.random.default_rng(seed)
    r = 2 ** (semis / 12)
    m = int(n / r * 1.25)
    u = np.linspace(0, 1, m)
    w = np.interp(u, np.linspace(0, 1, 14), rng.normal(0, wow, 14)) if wow else 0
    step = 2 ** ((semis + bend * u**1.6 + w) / 12)
    at = np.cumsum(step)
    return np.interp(at[at < n - 1], np.arange(n), x)


def drive(x, k):
    y = np.tanh(k * x + 0.18 * k * x * x) / np.tanh(k)
    return y - y.mean()


def env(x, ms):
    e = sosfiltfilt(butter(1, 1000 / ms / 2, 'lp', fs=SR, output='sos'), np.abs(x))
    return np.maximum(e, 0)


def level(x, slow=220):
    """Evens it out: the scream is held, not performed."""
    e = env(x, slow)
    return x / (e + 0.12 * e.max())


def pipe(x, f, q, g):
    """A stone pipe for a throat: a few broad resonances and the hollow between them."""
    y = 0.32 * x
    for fi, qi, gi in zip(f, q, g):
        w = fi / qi
        y = y + gi * sosfilt(butter(1, [max(30, fi - w / 2), fi + w / 2], 'bp', fs=SR, output='sos'), x)
    return y


def room(sec, dark, seed):
    """The shaft: a dense tail that gets darker as it dies."""
    rng = np.random.default_rng(seed)
    n = int(sec * SR)
    t = np.arange(n) / SR
    a = rng.normal(0, 1, n)
    lo = band(a, 60, dark) * np.exp(-t * 5.2 / sec)
    hi = band(a, dark, 5200) * np.exp(-t * 13 / sec) * 0.55
    y = lo + hi
    y[: int(0.012 * SR)] *= np.linspace(0, 1, int(0.012 * SR))
    return y / np.sqrt((y**2).sum())


def put(buf, x, at, g):
    a = int(at * SR)
    m = min(len(x), len(buf) - a)
    if m > 0:
        buf[a : a + m] += x[:m] * g


def shape(n, a, hold, r):
    """attack a s, held to `hold` s, release r s"""
    t = np.arange(n) / SR
    return np.minimum(1, t / a) ** 0.7 * np.where(t < hold, 1, np.exp(-(t - hold) / r))


def roar(L, deep, v, kind='roar'):
    """deep 0..2, v: which take. kind: roar (it tells you it is there) | scream (it is on you) | wail (it is tied, and does not know what that is)"""
    s = 100 * deep + 10 * v + {'roar': 0, 'scream': 1, 'wail': 2}[kind]
    down = {'roar': (-7, -9.5, -13), 'scream': (-4, -6, -8.5), 'wail': (-3, -5, -8)}[kind][deep] + (0.9 if v else 0)
    hold = {'roar': (1.5, 1.9, 2.5), 'scream': (0.75, 0.9, 1.15), 'wail': (1.5, 1.7, 1.9)}[kind][deep]
    pre = {'roar': 0.42, 'scream': 0.1, 'wail': 0.2}[kind]  # drawn in first
    att = {'roar': 0.14, 'scream': 0.025, 'wail': 0.22}[kind]
    bend = {'roar': -3.5, 'scream': -2.5, 'wail': 4.0 if v else -6.0}[kind]
    N = int((pre + hold + 3.4) * SR)
    dry = np.zeros(N)
    main = L['long' if v == 0 else 'hiss']
    sec = L['hiss' if v == 0 else 'hiss2']
    # the voices: two of them, never together; far down a third that is no longer a person at all
    parts = [(main, down, 1.0, 0.0), (sec, down - 3.2, 0.75, 0.05), (L['shriek'], down + 1.5, 0.42 if kind != 'roar' else 0.3, 0.02)]
    if deep == 2:
        parts.append((main, down - 7, 0.8, 0.09))
    for i, (x, st, g, lag) in enumerate(parts):
        y = level(throat(x, st, bend, 0.35, s + i))
        y = y / (np.percentile(np.abs(y), 98) + 1e-9)
        need = int((hold + 1.6) * SR)
        if len(y) < need:  # breathes on with its own middle
            c = int(0.12 * SR)
            a, b = y[: len(y) - c], y[len(y) // 3 :]
            f = np.linspace(0, 1, c)
            j = a.copy()
            j[-c:] = j[-c:] * (1 - f) + b[:c] * f
            y = np.concatenate([j, b[c:]])
        y = y[:need]
        put(dry, y * shape(len(y), att, hold, 0.42), pre + lag, g)
    # torn: the growl opens and shuts the scream
    gr = level(throat(L['growl'], (-3, -5, -7)[deep], 0, 0.3, s + 7), 400)
    gr = np.tile(gr / np.percentile(np.abs(gr), 98), 4)[: N]
    tear = env(gr, 9)
    tear = np.clip(tear / np.percentile(tear, 90), 0, 1.3)
    amount = {'roar': 0.62, 'scream': 0.5, 'wail': 0.3}[kind]
    dry = dry * (1 - amount + amount * tear)
    body = shape(N, att * 1.6, hold * 0.95, 0.5)
    body = np.concatenate([np.zeros(int(pre * SR)), body])[:N]
    dry += band(gr, 45, 900) * body * (0.3, 0.45, 0.62)[deep] * (0.6 if kind == 'wail' else 1)
    be = throat(L['beast' if v == 0 else 'roar'], (-4, -7, -10)[deep], -2, 0.2, s + 9)
    put(dry, be * shape(len(be), 0.06, hold, 0.4), pre + 0.03, (0.35, 0.55, 0.8)[deep])
    dry = drive(dry / (np.abs(dry).max() + 1e-9), (2.4, 3.2, 4.2)[deep] * (1.15 if kind == 'scream' else 1))
    # hollow
    k = 2 ** ((down + 7) / 24)
    dry = pipe(dry, (235 * k, 540 * k, 1150 * k, 2300 * k), (2.2, 3.0, 3.4, 2.2), (1.0, 1.15, 0.75, 0.3))
    # air
    air = band(level(throat(L['hiss2'], -2, 0, 0.2, s + 5)), 1800, 7500)
    air = np.tile(air / np.percentile(np.abs(air), 98), 5)[: N - int(pre * SR)]
    put(dry, air * shape(len(air), att, hold, 0.7), pre, 0.09 if kind != 'wail' else 0.06)
    dry = band(dry, 38, 6800)
    dry /= np.abs(dry).max() + 1e-9
    # the shaft; and the shaft backwards, before it
    ir = room((2.6, 3.2, 3.9)[deep], (900, 700, 520)[deep], s + 3)
    wet = fftconvolve(dry, ir)[:N]
    wet /= np.abs(wet).max() + 1e-9
    seg = dry[int(pre * SR) : int((pre + 0.5) * SR)][::-1]
    back = fftconvolve(seg, room(1.2, 800, s + 4))[: int(pre * SR) + 400][::-1] if pre > 0.15 else np.zeros(1)
    out = 0.8 * dry + (0.42, 0.5, 0.6)[deep] * wet
    if len(back) > 1:
        back = back / (np.abs(back).max() + 1e-9) * np.linspace(0, 1, len(back)) ** 1.4
        put(out, back, 0, 0.4)
    return out


def breath(L):
    """Before it is quite still: one long breath in, through that throat."""
    x = throat(L['inhale'], -9, 2, 0.2, 5)
    n = int(3.4 * SR)
    y = np.zeros(n)
    put(y, x * np.linspace(0.25, 1, len(x)), 0.05, 1)
    put(y, band(throat(L['growl'], -10, 0, 0.3, 6), 40, 420)[: int(1.9 * SR)] * np.linspace(0, 0.5, int(1.9 * SR)), 0.2, 0.5)
    y = pipe(y, (210, 480, 1000), (2.5, 3, 3), (1, 1, 0.6))
    y /= np.abs(y).max()
    return 0.8 * y + 0.3 * (lambda w: w / np.abs(w).max())(fftconvolve(y, room(2.4, 700, 8))[:n])


def finish(x, peak_db=-1.0, rms_db=-15.0):
    """Trims, matches the loudness of the loud part, soft-limits."""
    e = env(x, 60)
    on = np.where(e > e.max() * 10 ** (-46 / 20))[0]
    x = x[max(0, on[0] - 200) : min(len(x), on[-1] + 2000)]
    loud = np.sqrt((x[env(x, 60) > 0.35 * env(x, 60).max()] ** 2).mean())
    x = x * 10 ** (rms_db / 20) / loud
    pk = 10 ** (peak_db / 20)
    x = pk * np.tanh(x / pk)
    f = int(0.25 * SR)
    x[-f:] *= np.linspace(1, 0, f) ** 1.5
    x[:120] *= np.linspace(0, 1, 120)
    return x


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('raw')
    ap.add_argument('--wav', default='')
    ap.add_argument('--no-mp3', action='store_true')
    a = ap.parse_args()
    L = {k: load(a.raw, k) for k in SOURCES}
    made = {'mason_breath': finish(breath(L), rms_db=-19)}
    for d in range(3):
        for v in range(2):
            made[f'mason_roar{d}_{v}'] = finish(roar(L, d, v), rms_db=(-16.5, -15, -13.5)[d])
        made[f'mason_scream{d}_0'] = finish(roar(L, d, 1, 'scream'), rms_db=(-15.5, -14.5, -13.5)[d])
    made['mason_wail0_0'] = finish(roar(L, 0, 0, 'wail'), rms_db=-16)
    made['mason_wail0_1'] = finish(roar(L, 0, 1, 'wail'), rms_db=-16)
    os.makedirs(OUT, exist_ok=True)
    tmp = a.wav or os.path.join(HERE, '.work')
    os.makedirs(tmp, exist_ok=True)
    total = 0
    for k, x in made.items():
        w = os.path.join(tmp, k + '.wav')
        sf.write(w, x, SR, subtype='PCM_16')
        if not a.no_mp3:
            m = os.path.join(OUT, k + '.mp3')
            subprocess.run([FFMPEG, '-y', '-v', 'error', '-i', w, '-ac', '1', '-b:a', '96k', '-map_metadata', '-1', m], check=True)
            total += os.path.getsize(m)
        print(f'{k:18s} {len(x) / SR:5.2f} s')
    print('mp3 total', total, 'bytes')


FFMPEG = os.environ.get('FFMPEG', 'ffmpeg')
if __name__ == '__main__':
    sys.exit(main())
