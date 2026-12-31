#!/usr/bin/env python3
"""THE LANTERN: the recorded sound effects, cut out of CC0 field recordings and packed into one file (docs/abyssal-tether-3d/plans/SFX_SOURCES.md).

    python build_sfx.py --fetch-list            the recordings to fetch (Freesound ids, all CC0; also in the FSD50K dataset)
    python build_sfx.py RAW_DIR                 RAW_DIR/<id>.wav -> public/abyssal-tether-3d/assets/audio/sfx/pack.bin
    python build_sfx.py RAW_DIR --wav DIR       also keeps every cut as a WAV

picks.json says which seconds of which recording each slot takes. Takes of one slot come from one recording where it has enough (the same boot, the same
chain), so a walk is one pair of boots. Every cut: rumble below 30 Hz off, starts on its attack, ends in a fade, and has the same loudness (its loudest
50 ms, weighted roughly as the ear does), so the game's own levels decide what is loud (src/audio/samplePack.js).

pack.bin: 'LSFX', u32 header length, JSON { slots: { name: [[offset, bytes, seconds], ...] } }, then the Ogg Opus clips.
"""
import argparse
import json
import os
import struct
import subprocess
import sys

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

SR = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '../../../public/abyssal-tether-3d/assets/audio/sfx/pack.bin'))
LOUD = -15.0  # dBFS of the loudest 50 ms
PEAK = -1.0
KBPS = 72
HP = butter(2, 30, 'hp', fs=SR, output='sos')
EAR = np.vstack([butter(1, 250, 'hp', fs=SR, output='sos'), butter(1, 9000, 'lp', fs=SR, output='sos')])


def loudness(x):
    y = sosfilt(EAR, np.concatenate([x, np.zeros(2400)])) ** 2
    c = np.concatenate([[0], np.cumsum(y)])
    w = 2400
    return 10 * np.log10(max(1e-12, float((c[w:] - c[:-w]).max()) / w))


def cut(raw, p, longest):
    x, sr = sf.read(os.path.join(raw, f"{p['id']}.wav"), dtype='float32', always_2d=True)
    x = x.mean(1)
    a = max(0.0, p['t'] - 0.01)
    x = x[int(a * sr):int((p['t'] + min(p['d'], longest) + 0.02) * sr)]
    if sr != SR:
        g = np.gcd(sr, SR)
        x = resample_poly(x, SR // g, sr // g)
    x = sosfilt(HP, x)
    # start on the attack: 4 ms before it first comes within 26 dB of its peak
    pk = np.abs(x).max()
    on = int(np.argmax(np.abs(x) > pk * 0.05))
    x = x[max(0, on - int(0.004 * SR)):]
    fi = int(0.002 * SR)
    fo = int(min(0.25 * len(x), (0.06 if len(x) < 0.7 * SR else 0.25) * SR))
    x[:fi] *= np.linspace(0, 1, fi)
    x[-fo:] *= np.linspace(1, 0, fo) ** 2
    x = x * 10 ** ((LOUD - loudness(x)) / 20)
    top = 10 ** (PEAK / 20)
    if np.abs(x).max() > top:  # a soft ceiling: only what is over 70 % of it is bent
        k = 0.7 * top
        o = np.abs(x) > k
        x[o] = np.sign(x[o]) * (k + (top - k) * np.tanh((np.abs(x[o]) - k) / (top - k)))
    return x.astype('float32')


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('raw', nargs='?')
    ap.add_argument('--wav')
    ap.add_argument('--fetch-list', action='store_true')
    a = ap.parse_args()
    P = json.load(open(os.path.join(HERE, 'picks.json')))
    if a.fetch_list:
        for i, s in P['sources'].items():
            print(i, s['by'], s['title'], f'https://freesound.org/s/{i}/', sep='\t')
        return
    if not a.raw:
        ap.error('RAW_DIR')
    blob = b''
    slots = {}
    secs = 0
    for name, takes in P['slots'].items():
        slots[name] = []
        for i, p in enumerate(takes):
            x = cut(a.raw, p, 9)
            if a.wav:
                os.makedirs(a.wav, exist_ok=True)
                sf.write(os.path.join(a.wav, f'{name}_{i}.wav'), x, SR)
            r = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-fflags', '+bitexact', '-c:a', 'libopus', '-b:a', f'{KBPS}k',
                                '-vbr', 'on', '-application', 'audio', '-serial_offset', '1', '-f', 'ogg', '-'], input=x.tobytes(), capture_output=True)
            if r.returncode:
                sys.exit(f'{name}: ' + r.stderr.decode()[-300:])
            slots[name].append([len(blob), len(r.stdout), round(len(x) / SR, 3)])
            blob += r.stdout
            secs += len(x) / SR
    head = json.dumps({'v': 1, 'slots': slots}, separators=(',', ':')).encode()
    head += b' ' * (-len(head) % 4)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'wb') as f:
        f.write(b'LSFX' + struct.pack('<I', len(head)) + head + blob)
    n = sum(len(v) for v in slots.values())
    print(f'build_sfx: {len(slots)} slots, {n} takes, {secs:.0f} s ({secs * SR * 4 / 1048576:.1f} MB decoded), {(len(head) + len(blob)) / 1024:.0f} KB')


if __name__ == '__main__':
    main()
