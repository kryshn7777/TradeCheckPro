#!/usr/bin/env python3
"""THE LANTERN: does a line sound like what it was written to feel (docs/abyssal-tether-3d/plans/VO_DIRECTION.md)?

A speech emotion classifier (firdhokk/speech-emotion-recognition-with-openai-whisper-large-v3, Apache-2.0, trained on acted speech) hears every shipped
clip. Its raw answer leans to whatever a speaker's voice resembles, so a line is compared with the same speaker's other lines: the share it gives to
the feelings of the line's mood, against the middle of what it gives those feelings for that speaker. It is a machine's opinion, not a listener's.

  python3 measure_emotion.py --model DIR [--out FILE.json]        DIR: config.json, preprocessor_config.json, model.safetensors
"""
import argparse
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import performer  # noqa: E402

AUDIO = os.path.normpath(os.path.join(performer.HERE, '..', '..', '..', 'public', 'abyssal-tether-3d', 'assets', 'audio'))
# what a mood should be heard as (the moods left out are meant to be level: readout, plain, calm, dry, thinking)
FEEL = {
    'afraid': ('fearful', 'surprised'), 'urgent': ('fearful', 'surprised', 'angry'), 'whisper': ('fearful', 'sad'), 'hushed': ('fearful', 'sad'),
    'uneasy': ('fearful', 'surprised', 'sad'), 'breathless': ('fearful',), 'shaken': ('fearful', 'sad'), 'weary': ('sad',), 'awe': ('sad', 'surprised', 'fearful'),
    'bright': ('happy', 'surprised'), 'grin': ('happy', 'surprised'), 'proud': ('happy',), 'warm': ('happy',), 'command': ('angry', 'surprised'),
    'cold': ('angry', 'disgust'), 'resolve': ('angry', 'disgust'), 'alert': ('surprised', 'angry', 'fearful'), 'curious': ('surprised', 'happy'),
}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--model', required=True)
    ap.add_argument('--out')
    a = ap.parse_args()
    import numpy as np
    import torch
    from transformers import AutoFeatureExtractor, AutoModelForAudioClassification
    fe = AutoFeatureExtractor.from_pretrained(a.model)
    model = AutoModelForAudioClassification.from_pretrained(a.model, dtype=torch.float32).eval()
    names = [model.config.id2label[i].lower() for i in range(model.config.num_labels)]
    _, lines = performer.all_lines()
    radio = performer.load(os.path.join(AUDIO, 'voice', 'manifest.json'))['lines']
    opening = performer.load(os.path.join(AUDIO, 'opening', 'manifest.json'))['lines']
    got = {}
    for lid, (sp, line, _m) in lines.items():
        path = os.path.join(AUDIO, 'voice', radio[lid]['f']) if lid in radio else os.path.join(AUDIO, 'opening', opening[lid]['f']) if lid in opening else None
        if not path:
            continue
        p = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True, check=True)
        x = fe(np.frombuffer(p.stdout, dtype='<f4'), sampling_rate=16000, return_tensors='pt')
        with torch.inference_mode():
            pr = torch.softmax(model(**x).logits[0], -1).tolist()
        got[lid] = {'speaker': sp, 'mood': line.get('mood', 'plain'), 'p': {n: round(v, 3) for n, v in zip(names, pr)}}
        print(lid, sp, got[lid]['mood'], max(got[lid]['p'], key=got[lid]['p'].get), flush=True)
    tot = hit = 0
    moods = {}
    for lid, g in got.items():
        feel = FEEL.get(g['mood'])
        if not feel:
            continue
        others = sorted(sum(o['p'][f] for f in feel) for k, o in got.items() if o['speaker'] == g['speaker'] and k != lid and o['mood'] != g['mood'])
        mid = others[len(others) // 2] if others else 0
        g['share'] = round(sum(g['p'][f] for f in feel), 3)
        g['usual'] = round(mid, 3)
        g['ok'] = g['share'] > mid
        tot += 1
        hit += g['ok']
        moods.setdefault(g['mood'], []).append(g['ok'])
    print(f'\nemotion: {hit} of {tot} directed lines are heard with more of their feeling than the same speaker usually has')
    for m, v in sorted(moods.items()):
        print(f'  {m:<11} {sum(v)}/{len(v)}')
    for lid, g in got.items():
        if g.get('ok') is False:
            top = max(g['p'], key=g['p'].get)
            print(f"  weak: {lid:<14} {g['speaker']:<6} {g['mood']:<9} heard as {top} ({g['p'][top]:.2f}); its own feeling {g['share']:.2f}, usual {g['usual']:.2f}")
    if a.out:
        with open(a.out, 'w', encoding='utf-8') as f:
            json.dump(got, f, indent=1)


if __name__ == '__main__':
    main()
