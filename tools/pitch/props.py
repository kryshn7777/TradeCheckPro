#!/usr/bin/env python3
"""PITCH - props.py: the things people left (fetch.py's WORK/prop) into public/pitch/assets/prop, their pictures as WebP.   python3 tools/pitch/props.py WORK [name ...]
Small things get small pictures; what is there already is only made smaller if it is still a JPEG."""
import json, os, shutil, sys
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/pitch/assets/prop')
SMALL = {'medical_box', 'vintage_flashlight', 'modified_thermos', 'folding_wooden_stool', 'picke_dirty_01', 'garden_gloves_01', 'pot_enamel_01'}

# how dirty: they lay in a cave for a week. Mud in patches, a film of it all over, and what is muddy does not shine
DIRT = {'medical_box': .85, 'vintage_flashlight': .6, 'modified_thermos': .8, 'folding_wooden_stool': .6, 'picke_dirty_01': .5, 'garden_gloves_01': .9, 'pot_enamel_01': .75, 'metal_jerrycan': .6,
        'rubber_boots': .7, 'old_military_crate': .45}


def mud(n, much, seed):
    rng = np.random.default_rng(seed)
    a = np.zeros((n, n))
    for k, w in ((5, 1), (11, .7), (27, .5), (64, .35), (n // 3, .25)):
        a += w * np.asarray(Image.fromarray((rng.random((k, k)) * 255).astype(np.uint8)).resize((n, n), Image.BICUBIC), float) / 255
    a = (a - a.min()) / np.ptp(a)
    return np.clip(.16 * much + np.clip((a - .62 + .3 * much) * 4.5, 0, 1) * .85 * much, 0, .92)[..., None]


def soil(p, kind, name):
    if name not in DIRT:
        return p
    v = np.asarray(p, float)
    m = mud(p.width, DIRT[name], sum(map(ord, name)))
    if kind == 'diff':
        v = v * .86
        v = v * (1 - m) + (np.array([86, 70, 52]) * (.72 + .28 * mud(p.width, 1, 5))) * m
    elif kind == 'arm':
        v = v * (1 - m) + np.array([225, 232, 0]) * m
    return Image.fromarray(np.clip(v, 0, 255).astype(np.uint8))


def one(src, name):
    dst = os.path.join(OUT, name)
    os.makedirs(f'{dst}/textures', exist_ok=True)
    g = json.load(open(f'{src}/{name}.gltf'))
    old = set()
    for im in g.get('images', []):
        if im['uri'].endswith('.webp'):
            continue
        p = Image.open(f'{src}/{im["uri"]}').convert('RGB')
        if name in SMALL:
            p = p.resize((512, 512), Image.LANCZOS)
        was = im['uri']
        p = soil(p, 'diff' if '_diff' in was else 'arm' if '_arm' in was else '', name)
        im['uri'] = os.path.splitext(was)[0].replace('_1k', '') + '.webp'
        im.pop('mimeType', None)
        p.save(f'{dst}/{im["uri"]}', quality=92 if '_nor' in was else 86, method=6)
        old.add(was)
    for was in old:  # (two materials may share a picture)
        if os.path.exists(f'{dst}/{was}'):
            os.remove(f'{dst}/{was}')
    for b in g['buffers']:
        if os.path.abspath(src) != os.path.abspath(dst):
            shutil.copyfile(f'{src}/{b["uri"]}', f'{dst}/{b["uri"]}')
    json.dump(g, open(f'{dst}/{name}.gltf', 'w'), separators=(',', ':'))
    print(name, round(sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(dst) for f in fs) / 1e6, 2), 'MB')


if __name__ == '__main__':
    for n in sys.argv[2:] or sorted(os.listdir(f'{sys.argv[1]}/prop')):
        one(f'{sys.argv[1]}/prop/{n}', n)
