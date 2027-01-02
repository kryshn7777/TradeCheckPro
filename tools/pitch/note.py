#!/usr/bin/env python3
"""PITCH - note.py: the sheet in the Lost Camp (public/pitch/assets/note.webp): squared paper out of a pocket, folded twice, wet once, written on by hand.
python3 tools/pitch/note.py FONT.ttf     (a handwriting font, e.g. Nothing You Could Do, OFL). What it says: public/pitch/src/places.js, NOTE."""
import os, re, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
src = open(f'{HERE}/../../public/pitch/src/places.js').read()
TEXT = re.findall(r"'((?:[^'\\]|\\.)*)'", re.search(r"text: \[(.*?)\],\n", src, re.S).group(1))
W, H = 724, 1024
rng = np.random.default_rng(4)


def cloud(n, soft):
    a = Image.fromarray((rng.random((n * H // W + 1, n)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC).filter(ImageFilter.GaussianBlur(soft))
    a = np.asarray(a, float)
    return (a - a.min()) / (np.ptp(a) + 1e-6)


paper = np.ones((H, W, 3)) * [212, 203, 178]
paper *= (0.86 + 0.14 * cloud(5, 12) + 0.07 * (cloud(160, .6) - .5))[..., None]
# the squares
for k in range(0, H, 34):
    paper[k:k + 2] = paper[k:k + 2] * .86 + np.array([120, 140, 170]) * .1
for k in range(8, W, 34):
    paper[:, k:k + 2] = paper[:, k:k + 2] * .86 + np.array([120, 140, 170]) * .1
# where it was folded: a dark side, a light side, worn in the middle
y, x = np.mgrid[:H, :W].astype(float)
for d in (y - H * .5 - 4 * np.sin(x / 90), x - W * .5 - 3 * np.sin(y / 120)):
    paper *= (1 - .2 * np.exp(-((d - 3) / 4) ** 2) + .1 * np.exp(-((d + 4) / 5) ** 2) - .05 * np.exp(-(d / 30) ** 2))[..., None]
im = Image.fromarray(np.clip(paper, 0, 255).astype(np.uint8))

ink = Image.new('L', (W * 2, H * 2), 0)
g = ImageDraw.Draw(ink)
size = 76
font = ImageFont.truetype(sys.argv[1], size)
yy = 120
for p, t in enumerate(TEXT):
    line, out = '', []
    for w in t.split():
        if g.textlength(f'{line} {w}', font=font) > W * 2 - 250 and line:
            out.append(line)
            line = w
        else:
            line = f'{line} {w}'.strip()
    out.append(line)
    for l in out:
        xx = 110 + rng.normal(0, 9)
        slope = rng.normal(-.012, .008)
        last = p == len(TEXT) - 1
        for w in l.split():
            # (a hand that shakes; the last lines pressed hard)
            tile = Image.new('L', (int(g.textlength(w, font=font)) + 60, size * 2 + 40), 0)
            q = ImageDraw.Draw(tile)
            q.text((30, 40), w, fill=int(215 + 40 * last), font=font, stroke_width=3 if last else 2)
            tile = tile.rotate(rng.normal(1, 1.3), Image.BICUBIC)
            at = (int(xx) - 30, int(yy + slope * (xx - 110) + rng.normal(0, 3)) - 40)
            ink.paste(255, at, tile)
            xx += g.textlength(f'{w} ', font=font) * 1.02
        yy += size * 1.5
    yy += size * .62
if yy > H * 2 - 40:
    raise SystemExit(f'too much to say: {yy}')
a = np.asarray(ink.resize((W, H), Image.LANCZOS), float) / 255 * (.72 + .28 * cloud(60, 1))
paper = np.asarray(im, float)
paper = paper * (1 - a[..., None] * .93) + np.array([26, 28, 44]) * a[..., None] * .93
# it got wet: rings with a dark rim; the ink ran there. Dirt from fingers, and something else
for cx, cy, r in ((.86, .9, 190), (.1, .62, 120), (.7, .06, 90)):
    d = np.hypot(x - cx * W, y - cy * H) / r + .25 * (cloud(9, 8) - .5)
    paper *= (1 - .13 * (d < 1) * np.clip(d, 0, 1) ** 2 - .22 * np.exp(-((d - 1) * 16) ** 2))[..., None] ** np.array([.8, 1, 1.35])
for cx, cy, r, c in ((.9, .42, 40, (70, 52, 36)), (.93, .5, 34, (70, 52, 36)), (.07, .93, 52, (72, 12, 8)), (.16, .96, 30, (72, 12, 8)), (.05, .85, 24, (72, 12, 8))):
    d = np.hypot(x - cx * W, (y - cy * H) * .7) / r
    m = np.clip(1.25 - d + .9 * (cloud(70, 1.2) - .5), 0, 1) ** 1.5 * .8
    paper = paper * (1 - m[..., None]) + np.array(c) * m[..., None]
edge = np.minimum(np.minimum(x, W - x), np.minimum(y, H - y))
paper *= (1 - .35 * np.exp(-edge / 9) - .12 * np.exp(-edge / 60))[..., None]
o = f'{HERE}/../../public/pitch/assets/note.webp'
Image.fromarray(np.clip(paper, 0, 255).astype(np.uint8)).save(o, quality=82, method=6)
print(len(TEXT), 'lines', os.path.getsize(o) // 1000, 'kB')
