#!/usr/bin/env python3
"""THE LANTERN: the photo-scanned stone of the areas (src/data/areas.js LAYERS, docs/abyssal-tether-3d/plans/AREAS.md).

Downloads the scans (Poly Haven, CC0) and writes one pair of lossless masters per layer:
  <n>_a.png  RGBA  colour (sRGB, graded to the layer's mean luminance, cavities darkened by the scan's AO), A = roughness
  <n>_n.png  RGB   tangent normal xy (GL), B = height 0..1
and a small strip of all layers (areas_small_a.webp / areas_small_n.webp) the game shows until the arrays are there.
Then: KTX2_TOOLS=... node encode_areas.mjs --work DIR

  python3 build_areas.py --work DIR [--size 1024]          needs numpy, Pillow, curl
"""
import argparse, json, os, re, subprocess
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
PUB = os.path.normpath(os.path.join(HERE, '../../../public/abyssal-tether-3d'))
Image.MAX_IMAGE_PIXELS = None
SMOOTH = {'worn_tile_floor': 0.66, 'dry_riverbed_rock': 0.72, 'dark_rock': 0.74, 'cobblestone_floor_04': 0.76}


def layers():
    s = open(os.path.join(PUB, 'src/data/areas.js')).read()
    s = s[s.index('export const LAYERS'):s.index('export const DRESSED')]
    return [(m[1], float(m[2]), float(m[3]), float(m[4]), float(m[5])) for m in re.finditer(r"\['(\w+)', ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\]", s)]


def curl(url, out=None):
    r = subprocess.run(['curl', '-s', '-f', '-A', 'texture-fetch', url] + (['-o', out] if out else []), capture_output=True, check=True)
    return r.stdout


def fetch(n, d):
    os.makedirs(d, exist_ok=True)
    want = {'Diffuse': 'alb', 'nor_gl': 'nor', 'Rough': 'rgh', 'AO': 'ao', 'Displacement': 'dsp'}
    if all(any(os.path.exists(f'{d}/{o}.{e}') for e in ('jpg', 'png')) for o in want.values()):
        return
    f = json.loads(curl('https://api.polyhaven.com/files/' + n))
    for k, o in want.items():
        q = f[k]['2k']
        e = 'png' if k == 'Displacement' and 'png' in q else 'jpg'
        curl(q[e]['url'], f'{d}/{o}.{e}')


def load(d, o, size, mode):
    p = next(f'{d}/{o}.{e}' for e in ('jpg', 'png') if os.path.exists(f'{d}/{o}.{e}'))
    im = Image.open(p)
    if im.mode.startswith('I'):  # 16 bit
        a = np.asarray(im, np.float32) / 65535
        im = Image.fromarray(a, 'F')
        return np.asarray(im.resize((size, size), Image.LANCZOS), np.float32)
    im = im.convert(mode).resize((size, size), Image.LANCZOS)
    return np.asarray(im, np.float32) / 255


def LOWPASS(S, cycles=3.2):
    f = np.hypot(np.fft.fftfreq(S)[:, None], np.fft.rfftfreq(S)[None]) * S
    return np.exp(-0.5 * (f / cycles) ** 2)


def lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def u8(a):
    return np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--work', required=True)
    ap.add_argument('--size', type=int, default=1024)
    ap.add_argument('--only', default='', help='names: only these masters are made again')
    a = ap.parse_args()
    S = a.size
    L = layers()
    K = 256
    mf = os.path.join(HERE, 'means.json')  # mean linear colour of every layer: the light bakes bounce off it
    means = json.load(open(mf)) if os.path.exists(mf) else {}
    sa = Image.new('RGBA', (K, K * len(L)))
    sn = Image.new('RGB', (K, K * len(L)))
    for i, (n, tile, relief, luma, sat) in enumerate(L):
        if a.only and n not in a.only.split(','):
            sa.paste(Image.open(f'{a.work}/{n}_a.png').convert('RGB').resize((K, K), Image.LANCZOS), (0, K * i))
            sn.paste(Image.open(f'{a.work}/{n}_n.png').resize((K, K), Image.LANCZOS), (0, K * i))
            continue
        d = f'{a.work}/src/{n}'
        fetch(n, d)
        c = lin(load(d, 'alb', S, 'RGB'))
        ao = load(d, 'ao', S, 'L')
        rg = load(d, 'rgh', S, 'L')
        no = load(d, 'nor', S, 'RGB')
        h = load(d, 'dsp', S, 'L')
        lo, hi = np.percentile(h, [0.7, 99.3])
        h = np.clip((h - lo) / max(1e-4, hi - lo), 0, 1)
        y = (c @ np.array([0.2126, 0.7152, 0.0722], np.float32))[..., None]
        c = y + (c - y) * sat
        # broad light and dark patches of a scan are what gives its repeat away on a big wall: they go (the game lays its own noise over it)
        m = y[..., 0]
        low = np.fft.irfft2(np.fft.rfft2(m) * LOWPASS(S), (S, S))
        c = c * (np.maximum(float(m.mean()), 1e-4) / np.maximum(low, 0.15 * float(m.mean())))[..., None] ** 0.8
        y = (c @ np.array([0.2126, 0.7152, 0.0722], np.float32))[..., None]
        # the scan is lit from everywhere: its cavities are put back (they are what reads as depth at a distance)
        cav = (0.35 + 0.65 * ao) * (0.72 + 0.28 * np.clip(h * 1.6, 0, 1))
        c = np.clip(c, 0, 1) * cav[..., None]
        for _ in range(3):  # (a bright scan clips a little: settle on the mean)
            m = float((c @ np.array([0.2126, 0.7152, 0.0722], np.float32)).mean())
            c = np.clip(c * (luma / m), 0, 0.92)
        # dry stone is not polished, whatever a scan says: the mean is lifted, the scan's variation stays
        rg = np.clip(rg + max(0, SMOOTH.get(n, 0.82) - float(rg.mean())), 0.45, 1)
        A = np.dstack([u8(srgb(c)), u8(rg)])
        # (the normals again from the resized picture: unit length is rebuilt in the shader)
        N = np.dstack([u8(no[..., 0]), u8(no[..., 1]), u8(h)])
        Image.fromarray(A, 'RGBA').save(f'{a.work}/{n}_a.png', compress_level=3)
        Image.fromarray(N, 'RGB').save(f'{a.work}/{n}_n.png', compress_level=3)
        sa.paste(Image.fromarray(A[..., :3]).resize((K, K), Image.LANCZOS), (0, K * i))
        sn.paste(Image.fromarray(N).resize((K, K), Image.LANCZOS), (0, K * i))
        print(f'{i:2d} {n:24s} tile {tile} m  roughness {rg.mean():.2f}  mean {luma}', flush=True)
        means[n] = [round(float(v), 4) for v in lin(np.asarray(Image.fromarray(A[..., :3]), np.float32) / 255).reshape(-1, 3).mean(0)]
    json.dump(means, open(mf, 'w'), indent=1)
    out = os.path.join(PUB, 'assets/textures')
    sa.convert('RGB').save(f'{out}/areas_small_a.webp', quality=78, method=6)
    sn.save(f'{out}/areas_small_n.webp', quality=82, method=6)


if __name__ == '__main__':
    main()
