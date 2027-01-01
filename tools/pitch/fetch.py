#!/usr/bin/env python3
"""PITCH - fetch.py: the scans the cave is made of (Poly Haven, CC0) into a work folder.   python3 tools/pitch/fetch.py WORK
Textures: colour, normal (GL), ao/rough/metal and height at 2k. Rocks: only their shape (the cave's own material goes on them). Props: glTF at 1k."""
import json, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

TEX = ['marble_cliff_05', 'marble_cliff_06', 'dark_rock_02', 'marble_cliff_04', 'marble_rock_01', 'rock_face_03', 'lichen_rock', 'rocky_trail', 'ganges_river_pebbles', 'mossy_rock', 'gray_rocks']
ROCKS = ['boulder_01', 'rock_07', 'rock_09', 'namaqualand_boulder_02', 'namaqualand_boulder_03', 'namaqualand_boulder_04', 'namaqualand_boulder_05', 'namaqualand_boulder_06',
         'rock_face_01', 'rock_face_02', 'namaqualand_cliff_01', 'namaqualand_cliff_02', 'mountainside', 'stone_01', 'rock_moss_set_01', 'namaqualand_rocks_01', 'moon_rock_01', 'moon_rock_05']
PROPS = ['Lantern_01', 'fern_02', 'metal_jerrycan', 'old_military_crate', 'vintage_radio_transceiver', 'rubber_boots', 'medical_box', 'vintage_flashlight', 'modified_thermos', 'folding_wooden_stool',
         'picke_dirty_01', 'garden_gloves_01', 'pot_enamel_01']
W = sys.argv[1]
UA = {'User-Agent': 'curl/8'}


def get(url, dst):
    if os.path.exists(dst) and os.path.getsize(dst):
        return
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
        data = r.read()
    with open(dst, 'wb') as f:
        f.write(data)


def one(job):
    kind, n = job
    get(f'https://api.polyhaven.com/files/{n}', f'{W}/api/{n}.json')
    d = json.load(open(f'{W}/api/{n}.json'))
    if kind == 'tex':
        for key, out in (('Diffuse', 'diff'), ('nor_gl', 'nor'), ('arm', 'arm'), ('Displacement', 'disp')):
            if key in d:
                f = d[key]['2k']
                e = 'png' if 'png' in f and key == 'Displacement' else 'jpg'
                get(f[e]['url'], f'{W}/tex/{n}_{out}.{e}')
            else:
                print('no', key, n)
    else:
        g = d['gltf']['1k']['gltf']
        get(g['url'], f'{W}/{kind}/{n}/{n}.gltf')
        for rel, f in g['include'].items():
            if kind == 'prop' or rel.endswith('.bin'):
                get(f['url'], f'{W}/{kind}/{n}/{rel}')
    return n


jobs = [('tex', n) for n in TEX] + [('rock', n) for n in ROCKS] + [('prop', n) for n in PROPS]
with ThreadPoolExecutor(8) as ex:
    for n in ex.map(one, jobs):
        print(n, flush=True)
