#!/usr/bin/env python3
"""PITCH - app/icon/make.py: the icons out of one picture of the game (a 1600x1200 shot of it in the daylight at the end).   python3 make.py SHOT.jpg"""
import os, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
shot = Image.open(sys.argv[1]).convert('RGB')
x, y, n = 402, 62, 690
im = np.asarray(shot.crop((x, y, x + n, y + n)).resize((1024, 1024), Image.LANCZOS)).astype(np.float32) / 255
im = np.clip(im * 1.25, 0, 1) ** .74  # (small, and on a bright desktop: lighter than in the cave)
red = np.clip(im[..., 0] - im[..., 1] - .08, 0, 1)
im[..., 0] = np.clip(im[..., 0] + red * .55, 0, 1)
v = np.linspace(-1, 1, 1024)
r = np.hypot(*np.meshgrid(v, v))
im *= (1 - .75 * np.clip((r - .72) / .6, 0, 1) ** 1.3)[..., None]
big = Image.fromarray((im * 255).astype(np.uint8))
for k in (1024, 512, 192):
    big.resize((k, k), Image.LANCZOS).save(f'{HERE}/icon-{k}.png', optimize=True)
mask = Image.new('RGB', (512, 512), (4, 5, 6))
mask.paste(big.resize((430, 430), Image.LANCZOS), (41, 41))
mask.save(f'{HERE}/icon-maskable-512.png', optimize=True)
# (for the small ones only its face)
near = big.crop((190, 130, 830, 770))
near.resize((256, 256), Image.LANCZOS).save(f'{HERE}/icon.ico', sizes=[(k, k) for k in (16, 24, 32, 48, 64, 128, 256)])
