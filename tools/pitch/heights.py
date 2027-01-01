#!/usr/bin/env python3
"""PITCH - heights.py: what the scans say about height, for light.mjs.   python3 tools/pitch/heights.py WORK     (writes WORK/heights.bin)
Eleven pictures of 1024 x 1024 (four cliffs, then the seven of close-up stone, in the order of src/rock.js), each as the part of its relief that a mesh of
seven-centimetre triangles can hold and the ten-centimetre lattice of bake.py could not (anything finer would not be bumps but folds: it is left to the pictures of the normals): metres, 32 bit."""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from field import RELIEF, SPAN

W = sys.argv[1]
CLIFFS = ['marble_cliff_05', 'marble_cliff_06', 'dark_rock_02', 'marble_cliff_04']
CLOSE = [('marble_rock_01', 2, .09), ('rock_face_03', 2.7, .12), ('lichen_rock', 2, .08), ('rocky_trail', 2, .09), ('ganges_river_pebbles', 2.16, .09), ('mossy_rock', 3, .10), ('gray_rocks', 1.8, .16)]


def read(n):
    Image.MAX_IMAGE_PIXELS = None
    h = np.asarray(Image.open(f'{W}/tex/{n}_disp.png')).astype(np.float64)
    h = h if h.ndim == 2 else h[..., 0]
    k = h.shape[0] // 1024
    return h.reshape(1024, k, 1024, k).mean((1, 3))


o = []
for i, n in enumerate(CLIFFS):
    h = read(n)
    h = np.clip((h - h.mean()) / h.std(), -2.6, 2.4) * RELIEF[i]
    px = 1024 / SPAN[i]
    o.append(.75 * (gaussian_filter(h, .07 * px, mode='wrap') - .8 * gaussian_filter(h, .24 * px, mode='wrap')))
for n, span, high in CLOSE:
    h = read(n)
    lo, hi = np.percentile(h, [.5, 99.5])
    h = np.clip((h - lo) / (hi - lo), 0, 1) * high
    px = 1024 / span
    o.append(gaussian_filter(h, .042 * px, mode='wrap') - h.mean())
for n, h in zip(CLIFFS + [c[0] for c in CLOSE], o):
    print(f'{n:22s} std {h.std() * 100:.1f} cm, from {h.min() * 100:.1f} to {h.max() * 100:.1f}')
np.array(o, np.float32).tofile(f'{W}/heights.bin')
