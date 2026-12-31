#!/usr/bin/env python3
"""THE LANTERN: the voice engine (docs/abyssal-tether-3d/plans/VO_DIRECTION.md).

ZONOS3-Mini (Zyphra, November 2026; model Apache-2.0, runtime MIT), its native CPU server, acting performance.json line by line: a whole
line is spoken in ONE breath by one voice, with pause marks where the script pauses, an emphasis span on every *stressed* word, and the
line's mood (performance.json `moods`) steering the delivery. Nothing is glued together from phrases, no synthetic breath is added.

A take is a (text, voice, controls, seed): the same seed gives the same take. `audition()` renders a line with several seeds and judges each
(does a listener, Whisper, hear exactly the words of the script and nothing after them; does it fit its slot; is it the same person as in
the other lines; is there life in it) and the winners are kept in takes.json, so a build renders each line once.

  python3 performer.py --fetch            clone + build the engine, download the pinned models (about 3 GB) into voice/.cache/zonos3
  python3 performer.py --audition 5       five seeds for every line without a take (--only a,b: these lines, again)
  python3 performer.py --table            what is in takes.json
Needs git, cmake, a C++ compiler and cargo for --fetch; ffmpeg; and requirements.txt (faster-whisper only for --audition).
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.environ.get('AT3D_ZONOS_DIR') or os.path.join(HERE, '.cache', 'zonos3')  # the engine's checkout
TAKES = os.path.join(HERE, 'takes.json')
SR = 44100
PORT = int(os.environ.get('AT3D_ZONOS_PORT', '1919'))
HF = 'https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/main/'
ENGINE = {
    'name': 'ZONOS3-Mini (ggml, PTQ)',
    'licence': 'Apache-2.0 (model and voices: Zyphra/ZONOS3-Mini); runtime MIT (github.com/Zyphra/ZONOS3-Mini)',
    'repo': 'https://github.com/Zyphra/ZONOS3-Mini',
    'commit': '9d9dfaae33f8b8303f22966e7b047fb976f261b2',
}
# pause marks the model was trained on, by the silence they stand for (s)
PAUSE = ((0.25, '\ue003'), (0.5, '\ue004'), (1.0, '\ue005'))
EMPHASIS = {'emphasis_nv_nodur.emphasis': 4.0, 'mood.arousal': 1.0}


def die(msg):
    print('performer: ' + msg, file=sys.stderr)
    sys.exit(1)


# ---- the script -> what the engine gets ------------------------------------------------------------------------------------------
def pause_mark(ms, scale=1.0):
    """The mark for a written pause; the punctuation before it already holds about 0.2 s."""
    s = ms / 1000.0 * scale - 0.17
    if s < 0.09:
        return ''
    return min(PAUSE, key=lambda p: abs(p[0] - s))[1]


def merge(*dicts):
    out = {}
    for d in dicts:
        for k, v in (d or {}).items():
            out[k] = round(out.get(k, 0) + v, 3)
    return {k: v for k, v in out.items() if abs(v) > 1e-6}


def flat_spans(spans):
    """The engine takes no overlapping spans: cut them at every border and add up what lies on top of each other."""
    cuts = sorted({v for s in spans for v in (s['start'], s['end'])})
    out = []
    for a, b in zip(cuts, cuts[1:]):
        c = {}
        for s in spans:
            if s['start'] <= a and s['end'] >= b:
                c = merge(c, s['controls'])
        if c:
            out.append({'start': a, 'end': b, 'controls': c})
    return out


def compose(perf, speaker, line, tight=0):
    """(text, controls, control_spans) of one line. tight 0..4: how hard it is pressed to fit its slot (pauses first, then pace)."""
    cast = perf['cast'][speaker]
    mood = perf['moods'].get(line.get('mood', 'plain'))
    if mood is None:
        die(f"unknown mood {line.get('mood')!r}")
    scale = (1.0, 0.7, 0.4, 0.0, 0.0)[tight]
    text = ''
    spans = []
    for it in line['take']:
        if isinstance(it, (int, float)):
            text = text.rstrip(' ') + pause_mark(it, scale)
            continue
        p = {'t': it} if isinstance(it, str) else it
        if 'cut' in p:
            text += ('' if not text or text.endswith(' ') else ' ') + p['cut']
            continue
        if text and not text.endswith(' '):
            text += ' '
        a = len(text)
        for k, part in enumerate(re.split(r'\*([^*]+)\*', p['t'])):
            if k % 2:
                spans.append({'start': len(text), 'end': len(text) + len(part), 'controls': dict(EMPHASIS)})
            text += part
        pace = {}
        if abs(p.get('speed', 1) - 1) > 0.02:
            pace['delivery.tempo'] = round(max(-3.0, min(3.0, (p['speed'] - 1) * 22)), 2)
        if p.get('trail'):
            pace['delivery.loud'] = -1.5
        if pace:
            spans.append({'start': a, 'end': len(text), 'controls': pace})
    controls = merge(cast.get('controls'), mood, line.get('controls'))
    pace = (line.get('speed', 1) - 1) * 14 + (0, 0, 0.8, 2.0, 3.2)[tight]
    if abs(pace) > 0.1:
        controls = merge(controls, {'delivery.tempo': round(max(-3.0, min(3.0, pace)), 2)})
    return text, controls, flat_spans(spans)


# ---- the engine ----------------------------------------------------------------------------------------------------------------------
class Engine:
    """The native server on this machine (started when it is not running yet; stopped again only if we started it)."""

    def __init__(self, decoder='full'):
        import numpy as np
        self.np = np
        self.url = f'http://127.0.0.1:{PORT}'
        self.proc = None
        self.decoder = decoder
        if not self.alive():
            self.start()
        with urllib.request.urlopen(self.url + '/v2/speakers', timeout=20) as r:
            v = json.load(r)
        v = v.get('speakers', v) if isinstance(v, dict) else v
        self.voices = {s['label']: s['id'] for s in v}

    def alive(self):
        try:
            urllib.request.urlopen(self.url + '/v2/capabilities', timeout=2).read()
            return True
        except (urllib.error.URLError, OSError):
            return False

    def start(self):
        d = os.path.join(CACHE, 'servers', 'ggml')
        exe = os.path.join(d, 'build', 'zonos3-server')
        if not os.path.exists(exe):
            die('no engine: run voice/performer.py --fetch first (or build_voices.py --no-ai for recordings only)')
        dec = 'zac.gguf' if self.decoder == 'full' else 'zac-keep2.gguf'
        env = dict(os.environ, OMP_NUM_THREADS=os.environ.get('OMP_NUM_THREADS', '4'), OMP_WAIT_POLICY='passive')
        # one lane: several at once fight for the same cores and stall
        self.proc = subprocess.Popen(
            [exe, 'gguf/backbone-ptq-edit.gguf', '--zac', 'gguf/' + dec, '--tts-default-voices-dir', 'gguf/voices', '--port', str(PORT), '--batch', '1',
             '--zac-threads', '1' if dec != 'zac.gguf' else '3', '--laci-heads', 'en_us=../../assets/laci_heads/zonos3_mini_heads.json'],
            cwd=d, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(240):
            if self.alive():
                return
            if self.proc.poll() is not None:
                die('the engine stopped while starting')
            time.sleep(0.5)
        die('the engine did not start')

    def close(self):
        if self.proc:
            self.proc.terminate()
            self.proc.wait(20)
            self.proc = None

    def say(self, text, voice, controls, spans, seed):
        """One take: float32 mono at 44.1 kHz."""
        if voice not in self.voices:
            die(f'no voice {voice!r} (have {", ".join(sorted(self.voices))})')
        body = {'text': text, 'stream': False, 'format': 'pcm', 'language': 'en_us', 'speaker_mode': 'embedding', 'speaker_embedding_id': self.voices[voice], 'seed': seed}
        if controls:
            body['controls'] = controls
        if spans:
            body['control_spans'] = spans
        r = urllib.request.Request(self.url + '/v2/generate', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(r, timeout=3600) as f:
                return self.np.frombuffer(f.read(), dtype='<f4').copy()
        except urllib.error.HTTPError as e:
            raise RuntimeError(e.read().decode()[:400]) from e


# ---- judging a take ------------------------------------------------------------------------------------------------------------------
ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
TENS = '_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split()
SAME = {'millimeter': 'millimetre', 'meters': 'metres', 'meter': 'metre', 'dessa': 'dessa', 'desa': 'dessa', 'dess': 'dessa', 'seoul': 'soll', 'sol': 'soll', 'soul': 'soll', 'sole': 'soll', 'thomas': 'tomash', 'tomas': 'tomash',
        'tamash': 'tomash', 'renn': 'wren', 'ren': 'wren', 'rin': 'wren', 'wrenn': 'wren', 'grading': 'grating', 'ok': 'okay', 'elyas': 'elias', 'alias': 'elias', 'lamplit': 'lamp lit', 'ellias': 'elias',
        # words that only a spelling tells apart
        'saul': 'soll', 'sol': 'soll', 'sole': 'soll', 'soul': 'soll', 'soles': 'soll', 'saulle': 'soll', 'ren': 'wren', 'rin': 'wren', 'elijah': 'elias', 'alias': 'elias', 'ilias': 'elias', 'tomas': 'tomash', 'thomas': 'tomash', 'tomasz': 'tomash', 'tamash': 'tomash', 'odesa': 'odessa', 'dr': 'doctor', 'mr': 'mister', 'tic': 'tick', 'tik': 'tick',
        'write': 'right', 'red': 'read', 'reds': 'reads', 'too': 'to', 'two': 'to', 'hall': 'haul', 'wait': 'weight', 'their': 'there', "they're": 'there', 'knot': 'not', 'hole': 'whole', 'four': 'for', 'your': "you're",
        'hear': 'here', 'stares': 'stairs', 'knew': 'new', 'one': 'won', 'by': 'buy', 'bye': 'buy', 'ringpoints': 'ring points', 'hm': '', 'ah': '', 'uh': '', 'oh': '', 'grate': 'great',
        'paul': 'pawl', 'paw': 'pawl', 'wix': 'wicks', 'route': 'root', 'wrights': 'rights', 'writes': 'rights', 'sync': 'sink'}


def num_words(n):
    if n < 20:
        return ONES[n]
    if n < 100:
        return TENS[n // 10] + (' ' + ONES[n % 10] if n % 10 else '')
    if n < 1000:
        return ONES[n // 100] + ' hundred' + (' ' + num_words(n % 100) if n % 100 else '')
    if 1100 <= n < 2000 and n % 100:
        return num_words(n // 100) + ' ' + num_words(n % 100)
    return num_words(n // 1000) + ' thousand' + (' ' + num_words(n % 1000) if n % 1000 else '')


def norm_words(s):
    s = s.lower().replace('%', ' percent ').replace('’', "'")
    s = re.sub(r'(\d+):(\d\d)', lambda m: num_words(int(m[1])) + ' ' + num_words(int(m[2])), s)
    s = re.sub(r'(\d+)\.(\d+)', lambda m: num_words(int(m[1])) + ' point ' + ' '.join(ONES[int(c)] for c in m[2]), s)
    s = re.sub(r'\d+', lambda m: ' ' + num_words(int(m[0])) + ' ', s.replace(',', ' '))
    out = []
    for w in re.sub(r"[^a-z' ]", ' ', s).split():
        w = SAME.get(w.strip("'"), w.strip("'"))
        out += w.replace("'", '').split()  # (signal's and signals sound the same)
    return out


def word_errors(want, got):
    """Edits between two word lists, after joining what is only spelt apart ('up link' / 'uplink')."""
    a, b = norm_words(want), norm_words(got)
    if ''.join(a) == ''.join(b):
        return 0
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def pitch_track(np, x):
    """Voiced pitch (Hz), one value per 10 ms, by autocorrelation."""
    n, h = int(0.04 * SR), int(0.01 * SR)
    w = np.hanning(n)
    rms = np.sqrt(np.mean(x ** 2)) + 1e-9
    out = []
    for i in range(0, len(x) - n, h):
        s = x[i:i + n]
        if np.sqrt(np.mean(s ** 2)) < 0.35 * rms:
            continue
        s = (s - s.mean()) * w
        X = np.fft.rfft(s, 4 * n)
        r = np.fft.irfft(np.abs(X) ** 2)[:n]
        r = r / (r[0] + 1e-12)
        a, b = int(SR / 420), int(SR / 62)
        k = a + int(np.argmax(r[a:b]))
        if r[k] > 0.45:
            out.append(SR / k)
    return np.array(out)


def edges(np, x):
    """Seconds of the first and last sound."""
    n = int(0.01 * SR)
    if len(x) < 2 * n:
        return 0.0, len(x) / SR
    e = np.sqrt(np.mean(x[:len(x) // n * n].reshape(-1, n) ** 2, axis=1))
    on = np.nonzero(e > e.max() * 10 ** (-42 / 20))[0]
    return (on[0] * 0.01, (on[-1] + 1) * 0.01) if len(on) else (0.0, len(x) / SR)


class Judge:
    def __init__(self):
        import numpy as np
        from faster_whisper import WhisperModel
        self.np = np
        self.m = WhisperModel('small.en', device='cpu', compute_type='int8', cpu_threads=int(os.environ.get('AT3D_ASR_THREADS', '3')))

    def hear(self, x):
        p = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-ar', '16000', '-f', 'f32le', '-'], input=x.astype('<f4').tobytes(), capture_output=True, check=True)
        seg, _ = self.m.transcribe(self.np.frombuffer(p.stdout, dtype='<f4').copy(), beam_size=3, language='en', condition_on_previous_text=False)
        seg = list(seg)
        return ' '.join(s.text.strip() for s in seg), (sum(s.avg_logprob for s in seg) / len(seg) if seg else -9.0)

    def look(self, x, want):
        """What can be measured of a take: words heard, length, pitch, liveliness."""
        np = self.np
        heard, lp = self.hear(x)
        a, b = edges(np, x)
        f = pitch_track(np, x)
        med = float(np.median(f)) if len(f) else 0.0
        spread = float(np.std(12 * np.log2(np.clip(f, 1, None) / med))) if len(f) else 0.0
        return {'err': word_errors(want, heard), 'heard': heard, 'lp': round(lp, 3), 'd': round(b - a, 2), 'f0': round(med, 1), 'st': round(spread, 2)}


def score(m, max_s, home, want_spread):
    """Lower is better. A wrong or extra word costs more than anything else can win back."""
    import math
    s = 4.0 * m['err']
    over = m['d'] + 0.1 - max_s
    if over > 0:
        s += 3 + 6 * over
    if home and m['f0']:
        s += 0.35 * max(0.0, abs(12 * math.log2(m['f0'] / home)) - 1.0)
    s += 0.18 * abs(m['st'] - want_spread)
    s += 1.2 * max(0.0, -m['lp'] - 0.2)
    return round(s, 3)


# ---- takes ----------------------------------------------------------------------------------------------------------------------------
def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def load_takes():
    try:
        return load(TAKES)
    except (OSError, ValueError):
        return {'about': 'Written by voice/performer.py --audition: the chosen take of every AI line (its seed) and what was measured of it.', 'takes': {}}


def save_take(lid, rec):
    """Adds one take under a lock (two auditions may run side by side)."""
    import fcntl
    with open(TAKES + '.lock', 'w') as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        t = load_takes()
        t['takes'][lid] = rec
        save_takes(t)


def save_takes(t):
    rows = ',\n'.join(f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}' for k, v in sorted(t['takes'].items()))
    with open(TAKES + '.part', 'w', encoding='utf-8') as f:
        f.write('{\n ' + json.dumps('about') + ': ' + json.dumps(t['about']) + ',\n "takes": {\n' + rows + '\n }\n}\n')
    os.replace(TAKES + '.part', TAKES)


def take_key(perf, speaker, line, tight):
    """What a take depends on, except its seed: a changed script, voice or mood makes the stored take stale."""
    text, controls, spans = compose(perf, speaker, line, tight)
    return hashlib.sha256(json.dumps([ENGINE['commit'], perf['cast'][speaker]['voice'], text, controls, spans], sort_keys=True).encode()).hexdigest()[:12]


def spoken(line):
    """The words of a take, without marks (false starts included: they are heard)."""
    said = [it if isinstance(it, str) else it.get('t') or it.get('cut') for it in line['take'] if isinstance(it, (str, dict))]
    return ' '.join(s.replace('*', '').replace('\u2014', ' ') for s in said if s)


def all_lines():
    """{id: (speaker, line, max_s)} of the radio and the opening, from the two scripts."""
    import csv
    perf = load(os.path.join(HERE, 'performance.json'))
    out = {}
    with open(os.path.join(HERE, 'lines.csv'), newline='', encoding='utf-8') as f:
        for r in csv.DictReader(f):
            if r['id'] in perf['lines'] and r['speaker'] in perf['cast']:
                out[r['id']] = (r['speaker'], perf['lines'][r['id']], float(r['max_s']))
    for lid, l in load(os.path.join(HERE, 'opening_performance.json'))['lines'].items():
        out[lid] = (l['speaker'], l, float(l['max_s']))
    return perf, out


def audition(ids, n, minutes, part=(0, 1), first=1):
    perf, lines = all_lines()
    takes = load_takes()
    eng = Engine('small')
    judge = Judge()
    t0 = time.time()
    todo = [i for k, i in enumerate(lines) if (i in ids if ids else True) and k % part[1] == part[0]]
    done = 0
    try:
        for lid in todo:
            sp, line, max_s = lines[lid]
            cast = perf['cast'][sp]
            old = takes['takes'].get(lid)
            if old and not ids and old['key'] == take_key(perf, sp, line, old['tight']):
                continue
            if minutes and time.time() - t0 > minutes * 60:
                break
            want = spoken(line)
            best = None
            tight = 0
            tried = 0
            seed = first
            if first > 1 and old and old['key'] == take_key(perf, sp, line, old['tight']):  # more seeds: the take it has stays unless one beats it
                best = dict(old, err=word_errors(want, old['heard']))
                best['score'] = score(best, max_s, cast.get('f0'), cast.get('spread', 2.5) + perf['spread'].get(line.get('mood', 'plain'), 0))
                tight = old['tight']
            while tried < n * 2:
                text, controls, spans = compose(perf, sp, line, tight)
                try:
                    x = eng.say(text, cast['voice'], controls, spans, seed)
                except RuntimeError as e:  # this seed ran away: it counts as a try, the next seed goes on
                    tried += 1
                    seed += 1
                    if best is None and tried >= n * 2:
                        die(f'{lid}: no take came out ({e})')
                    continue
                m = judge.look(x, want)
                m.update(seed=seed, tight=tight, score=score(m, max_s, cast.get('f0'), cast.get('spread', 2.5) + perf['spread'].get(line.get('mood', 'plain'), 0)))
                tried += 1
                seed += 1
                if best is None or m['score'] < best['score']:
                    best = m
                if m['d'] + 0.1 > max_s and tight < 4 and best['d'] + 0.1 > max_s:
                    tight += 1  # does not fit: shorter pauses, then a quicker pace
                    continue
                if tried >= n and (best['err'] == 0 or tried >= n * 2):
                    break
                if tried >= max(2, n - 2) and best['score'] < 0.35:
                    break
            best['key'] = take_key(perf, sp, line, best['tight'])
            takes['takes'][lid] = best
            save_take(lid, best)
            done += 1
            print(f"{lid:<14} {sp:<6} {best['d']:5.2f}/{max_s:.1f} s  F0 {best['f0']:5.0f}  st {best['st']:.1f}  err {best['err']}  score {best['score']:.2f}  seed {best['seed']} of {tried} tight {best['tight']}"
                  + (f"  heard: {best['heard']}" if best['err'] else ''), flush=True)
    finally:
        eng.close()
    left = sum(1 for i in lines if i not in takes['takes'])
    print(f'audition: {done} lines in {(time.time() - t0) / 60:.1f} min, {left} without a take')


def take_wav(lid, t, perf, speaker, line, engine):
    """The file of a chosen take with the full decoder (kept in the engine's folder: a rebuild renders only what changed). engine(): the Engine."""
    import soundfile as sf
    d = os.path.join(CACHE, 'takes')
    path = os.path.join(d, f"{lid}-{t['key']}-{t['seed']}.wav")
    if not os.path.exists(path):
        os.makedirs(d, exist_ok=True)
        text, controls, spans = compose(perf, speaker, line, t['tight'])
        x = engine().say(text, perf['cast'][speaker]['voice'], controls, spans, t['seed'])
        sf.write(path + '.part', x, SR, subtype='FLOAT', format='WAV')
        os.replace(path + '.part', path)
    return path


def render(part=(0, 1)):
    perf, lines = all_lines()
    takes = load_takes()['takes']
    eng = []

    def engine():
        if not eng:
            eng.append(Engine('full'))
        return eng[0]

    try:
        for k, (lid, (sp, line, _m)) in enumerate(lines.items()):
            t = takes.get(lid)
            if k % part[1] == part[0] and t and t['key'] == take_key(perf, sp, line, t['tight']):
                take_wav(lid, t, perf, sp, line, engine)
                print(lid, flush=True)
    finally:
        if eng:
            eng[0].close()


def fetch():
    """Clone the pinned engine, build it, download what the build needs. Asks nothing, overwrites nothing that is already there."""
    d = os.path.join(CACHE, 'servers', 'ggml')
    if not os.path.isdir(CACHE):
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        subprocess.run(['git', 'clone', '--recursive', ENGINE['repo'], CACHE], check=True)
        subprocess.run(['git', '-C', CACHE, 'checkout', ENGINE['commit']], check=True)
        subprocess.run(['git', '-C', CACHE, 'submodule', 'update', '--init', '--recursive'], check=True)
    pins = load(os.path.join(HERE, 'zonos_models.json'))
    for rel, pin in pins['files'].items():
        want = pin['sha256']
        dest = os.path.join(d, rel)
        if os.path.exists(dest) and sha256(dest) == want:
            continue
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        print('fetch:', rel)
        with urllib.request.urlopen(HF + pin['from'], timeout=300) as r, open(dest + '.part', 'wb') as f:
            while True:
                b = r.read(1 << 20)
                if not b:
                    break
                f.write(b)
        if sha256(dest + '.part') != want:
            os.remove(dest + '.part')
            die(f'{rel} does not match its pinned sha256: refusing to use it')
        os.replace(dest + '.part', dest)
    if not os.path.exists(os.path.join(d, 'build', 'zonos3-server')):
        subprocess.run(['cmake', '-B', 'build', '-DCMAKE_BUILD_TYPE=Release'], cwd=d, check=True)
        subprocess.run(['cmake', '--build', 'build', '-j'], cwd=d, check=True)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--fetch', action='store_true')
    ap.add_argument('--audition', type=int, metavar='N', help='N seeds for every line that has no take yet')
    ap.add_argument('--only', help='comma-separated line ids (auditioned again)')
    ap.add_argument('--minutes', type=float, default=0, help='stop after this many minutes (the rest: next run)')
    ap.add_argument('--part', default='0/1', help='k/n: only every n-th line, from k (several at once, each with its own AT3D_ZONOS_PORT)')
    ap.add_argument('--first', type=int, default=1, help='the first seed to try (above 1: the take a line already has stays unless a new one is better)')
    ap.add_argument('--render', action='store_true', help='render the chosen takes with the full decoder (with --part: several at once), for build_voices.py')
    ap.add_argument('--table', action='store_true')
    a = ap.parse_args()
    if a.fetch:
        fetch()
    if a.audition:
        audition(set(a.only.split(',')) if a.only else None, a.audition, a.minutes, tuple(int(v) for v in a.part.split('/')), a.first)
    if a.render:
        render(tuple(int(v) for v in a.part.split('/')))
    if a.table:
        for k, v in sorted(load_takes()['takes'].items()):
            print(k, v)


if __name__ == '__main__':
    main()
