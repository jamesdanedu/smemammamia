"""Soundtrack for the Flip-Board reel: the site's own aegean-breeze.mp3
(original, see tools/compose-music.py) plus synthesised sound effects placed
from the event list flapboard.html exports (every flap, chime, whoosh, tear).
Usage: python3 mix-flapboard.py events.sfx.json ../../audio/aegean-breeze.mp3 out.wav
"""
import json, subprocess, sys
import numpy as np
from scipy.signal import butter, sosfilt
from scipy.io import wavfile

FS, DUR = 44100, 22.0
N = int(FS * DUR)
rng = np.random.default_rng(9)
events, music_path, out = sys.argv[1:4]


def tt(d): return np.arange(int(d * FS)) / FS
def bp(x, a, b): return sosfilt(butter(2, [a, b], 'band', fs=FS, output='sos'), x)
def hz(m): return 440 * 2 ** ((m - 69) / 12)


def flap(big=False):
    t = tt(0.06 if not big else 0.12)
    n = rng.uniform(-1, 1, len(t))
    click = bp(n, 2500, 9000) * np.exp(-t * (450 if not big else 260))
    body = bp(n, 250, 1400) * np.exp(-t * (120 if not big else 45))
    return click * 0.8 + body * (0.5 if not big else 1.4)


def bell(m, d=1.6):
    t = tt(d)
    return sum(a * np.sin(2 * np.pi * hz(m) * r * t) * np.exp(-t * k)
               for r, a, k in ((1, 1, 2.2), (2.0, 0.35, 4), (3.01, 0.15, 6), (4.2, 0.06, 9)))


def whoosh(d=0.7):
    t = tt(d); n = rng.uniform(-1, 1, len(t)); out = np.zeros_like(n)
    for j in range(8):
        s = slice(j * len(t) // 8, (j + 1) * len(t) // 8)
        out[s] = bp(n, 200 + 300 * j, 1200 + 700 * j)[s]
    return out * np.sin(np.pi * t / d) ** 2


def paper(d=0.35):
    t = tt(d); n = rng.uniform(-1, 1, len(t))
    return bp(n, 1800, 7000) * (0.4 + 0.6 * rng.random(len(t)) ** 6) * np.sin(np.pi * t / d)


def tear(d=0.6):
    t = tt(d); n = rng.uniform(-1, 1, len(t))
    crackle = (rng.random(len(t)) > 0.985) * rng.uniform(-1, 1, len(t))
    return (bp(n, 1200, 6000) * 0.5 + bp(crackle, 800, 8000) * 3) * np.minimum(1, t / 0.03) * np.exp(-t * 3)


def pop():
    t = tt(0.8)
    return (np.sin(2 * np.pi * np.cumsum(300 + 600 * np.exp(-t * 30)) / FS) * np.exp(-t * 12)
            + 0.4 * bell(96, 0.8) * np.exp(-t * 3))


fx = np.zeros(N)
def put(sig, t0, g):
    i = int(t0 * FS); sig = sig[:max(0, N - i)]; fx[i:i + len(sig)] += sig * g

for e in json.load(open(events)):
    k, t0 = e['kind'], e['t']
    if k == 'flap': put(flap(), t0 + rng.uniform(0, 0.006), 0.055)
    elif k == 'big': put(flap(True), t0, 0.55)
    elif k == 'chime1':
        for i, m in enumerate((76, 72, 67)): put(bell(m), t0 + i * 0.32, 0.22)
    elif k == 'chime2':
        for i, m in enumerate((67, 72, 76, 79)): put(bell(m), t0 + i * 0.14, 0.2)
    elif k == 'whoosh': put(whoosh(), t0, 0.35)
    elif k == 'paper': put(paper(), t0, 0.4)
    elif k == 'tear': put(tear(), t0, 0.5)
    elif k == 'pop': put(pop(), t0, 0.35)

fx = np.tanh(fx * 1.2)
raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', music_path, '-t', str(DUR), '-ac', '2', '-ar', str(FS),
                      '-f', 's16le', '-'], capture_output=True, check=True).stdout
mus = np.frombuffer(raw, np.int16).reshape(-1, 2).astype(float) / 32768
mus = np.pad(mus, ((0, max(0, N - len(mus))), (0, 0)))[:N]
env = np.ones(N); fi, fo = int(0.3 * FS), int(1.5 * FS)
env[:fi] = np.linspace(0, 1, fi); env[-fo:] = np.linspace(1, 0, fo)
mix = mus * env[:, None] * 0.55 + fx[:, None] * 0.8
mix /= max(1e-9, np.max(np.abs(mix))) / 0.89
wavfile.write(out, FS, (mix * 32767).astype(np.int16))
print('wrote', out)
