"""Original 120 bpm disco cue for the Disco Ball Drop reel (22 s).

Synthesised from scratch (no samples), timed to disco.html:
  0–4    pad swell + arpeggio under the crest      4–14  groove, a hit on every number
  12–14  snare roll and riser                      14    impact as the ball smashes
  14–22  full groove with stabs and a lead hook
Usage: python3 music-disco.py out.wav
"""
import sys
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
from scipy.io import wavfile

FS = 44100
DUR = 22.0
BEAT = 0.5
N = int(DUR * FS)
rng = np.random.default_rng(3)
L = np.zeros(N); R = np.zeros(N)


def hz(m): return 440.0 * 2 ** ((m - 69) / 12)
def tt(d): return np.arange(int(d * FS)) / FS


def add(sig, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * FS))
    if i >= N: return
    sig = sig[:N - i]
    L[i:i + len(sig)] += sig * gain * np.sqrt(0.5 * (1 - pan))
    R[i:i + len(sig)] += sig * gain * np.sqrt(0.5 * (1 + pan))


def lp(x, f, o=2): return sosfilt(butter(o, f, 'low', fs=FS, output='sos'), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, 'high', fs=FS, output='sos'), x)
def bp(x, a, b): return sosfilt(butter(2, [a, b], 'band', fs=FS, output='sos'), x)


def saw(f, d, detune=0.0):
    t = tt(d); out = np.zeros_like(t)
    for k in (-1, 1) if detune else (0,):
        ph = (f * (1 + k * detune)) * t + rng.random()
        out += 2 * (ph % 1) - 1
    return out / (2 if detune else 1)


def env(d, a=0.005, r=0.1, s=1.0):
    t = tt(d); e = np.minimum(1, t / max(a, 1e-4)) * s
    tail = np.clip((d - t) / r, 0, 1)
    return e * tail


def kick():
    t = tt(0.45)
    f = 50 + 110 * np.exp(-t * 28)
    return np.sin(2 * np.pi * np.cumsum(f) / FS) * np.exp(-t * 7) + 0.3 * np.exp(-t * 300) * rng.uniform(-1, 1, len(t))


def clap():
    t = tt(0.25); n = rng.uniform(-1, 1, len(t))
    e = sum(np.exp(-np.clip(t - o, 0, None) * 60) * (t >= o) for o in (0, 0.011, 0.022)) + 0.6 * np.exp(-t * 14)
    return bp(n, 900, 3500) * e


def hat(open_=False):
    d = 0.22 if open_ else 0.05; t = tt(d)
    return hp(rng.uniform(-1, 1, len(t)), 7000) * np.exp(-t * (14 if open_ else 80))


def bass(m, d):
    s = saw(hz(m), d) * env(d, 0.003, 0.03)
    return lp(s, 900) * np.exp(-tt(d) * 3)


def chord(ms, d, bright=3000, a=0.01, r=0.15, det=0.004):
    s = sum(saw(hz(m), d, det) for m in ms) / len(ms)
    return lp(s, bright) * env(d, a, r)


def snare():
    t = tt(0.2)
    return (bp(rng.uniform(-1, 1, len(t)), 1500, 8000) * np.exp(-t * 22)
            + 0.4 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30))


# A minor disco: Am – F – C – G, one bar (2 s) each
PROG = [(57, [69, 72, 76]), (53, [65, 69, 72]), (48, [64, 67, 72]), (55, [62, 67, 71])]

# ---- intro 0–4: pad swell + filtered arpeggio ----
for b in range(2):
    root, ch = PROG[b]
    pad = chord(ch, 2.2, bright=1400, a=0.8, r=0.6, det=0.006)
    add(pad, b * 2, 0.42)
    for k in range(16):
        m = ch[k % 3] + (12 if k % 4 == 3 else 0)
        add(lp(saw(hz(m), 0.12) * env(0.12, 0.002, 0.08), 1200 + 300 * k), b * 2 + k * 0.125, 0.2, pan=0.4 * np.sin(k))
# crest shimmer
t = tt(2.0); add(sum(np.sin(2 * np.pi * hz(m) * t) for m in (88, 93, 96)) * np.exp(-t * 2) * 0.3, 1.6, 0.25)
# whoosh as the ball drops (3.0)
t = tt(1.0); add(bp(rng.uniform(-1, 1, len(t)), 300, 3000) * np.sin(np.pi * t) ** 2, 3.0, 0.3)

# ---- groove 4–14 and 14–22 ----
for bar in range(2, 11):
    t0 = bar * 2.0
    if t0 >= DUR: break
    root, ch = PROG[bar % 4]
    full = t0 >= 14
    for beat in range(4):
        tb = t0 + beat * BEAT
        if 13.5 <= tb < 14: continue                       # gap before the smash
        add(kick(), tb, 0.9)
        if beat % 2: add(clap(), tb, 0.45, pan=0.1)
        add(hat(True), tb + BEAT / 2, 0.16, pan=0.3)
        for s in (0, 2):
            add(hat(), tb + s * BEAT / 4, 0.09, pan=-0.3)
        # octave bass on eighths
        for e in range(2):
            if 13.5 <= tb + e * 0.25 < 14: continue
            add(bass(root - 12 + 12 * e, 0.22), tb + e * 0.25, 0.42)
    if not full:
        add(chord(ch, 2.0, bright=1800, a=0.3, r=0.3), t0, 0.12)
    else:
        for o in (0.25, 0.75, 1.25, 1.75):                 # offbeat brass-ish stabs
            add(chord([m + 12 for m in ch], 0.18, bright=5000, det=0.008), t0 + o, 0.17, pan=0.2)
        add(chord(ch, 2.0, bright=2500, a=0.05, r=0.3, det=0.007), t0, 0.12)

# a hit on every countdown number (4..13)
for n in range(10):
    tn = 4 + n
    t = tt(0.5); ping = sum(np.sin(2 * np.pi * hz(m) * t) for m in (81 + (n % 2) * 2, 88)) * np.exp(-t * 7)
    add(ping, tn, 0.10, pan=(-0.3 if n % 2 else 0.3))

# snare roll + riser 12–14
k = 0
for i in range(32):
    tr = 12 + 1.5 * (1 - (1 - i / 32) ** 1.4)
    add(snare(), tr, 0.10 + 0.25 * i / 32, pan=0)
t = tt(1.5)
noise = rng.uniform(-1, 1, len(t))
riser = np.zeros_like(noise)
for j in range(6):                                          # stepped high-pass sweep
    seg = slice(j * len(t) // 6, (j + 1) * len(t) // 6)
    riser[seg] = hp(noise, 400 + 1600 * j)[seg]
riser *= (t / 1.5) ** 2
add(riser, 12.0, 0.35)
f = 200 + 1800 * (t / 1.5) ** 2
add(np.sin(2 * np.pi * np.cumsum(f) / FS) * (t / 1.5) ** 2, 12.0, 0.06)

# impact at 14: sub drop + glassy crash
t = tt(2.5)
boom = np.sin(2 * np.pi * np.cumsum(30 + 90 * np.exp(-t * 6)) / FS) * np.exp(-t * 1.6)
crash = hp(rng.uniform(-1, 1, len(t)), 3000) * np.exp(-t * 2.2)
glass = sum(np.sin(2 * np.pi * hz(m) * t + rng.random() * 6) * np.exp(-t * (3 + rng.random() * 4)) for m in rng.integers(88, 108, 24)) / 8
add(boom, 14.0, 1.0); add(crash, 14.0, 0.35); add(glass, 14.0, 0.25, pan=0.2)

# lead hook 15.5–22 (square-ish, Am)
HOOK = [(0, 76, .25), (.25, 79, .25), (.5, 81, .5), (1, 79, .25), (1.25, 76, .25), (1.5, 74, .5),
        (2, 72, .25), (2.25, 74, .25), (2.5, 76, .75), (3.5, 72, .25), (3.75, 74, .25)]
for rep in range(2):
    for o, m, d in HOOK:
        tb = 15.5 + rep * 4 + o * 1.0
        if tb >= DUR - 0.3: continue
        t = tt(d * 0.95)
        sq = np.sign(np.sin(2 * np.pi * hz(m) * t)) * 0.5 + np.sin(2 * np.pi * hz(m + 12) * t) * 0.3
        add(lp(sq, 3500) * env(d * 0.95, 0.01, 0.05) * (1 + 0.1 * np.sin(2 * np.pi * 6 * t)), tb, 0.12, pan=-0.15)

# ---- mix: short reverb, glue, fades ----
ir_t = tt(1.2); ir = rng.uniform(-1, 1, len(ir_t)) * np.exp(-ir_t * 5)
ir = lp(ir, 5000) * 0.06
L = L + fftconvolve(L, ir)[:N]; R = R + fftconvolve(R, np.roll(ir, 400))[:N]
mix = np.stack([L, R], 1)
mix /= np.max(np.abs(mix))
mix = np.tanh(mix * 1.5) / np.tanh(1.5)        # gentle glue, not distortion
fade = np.ones(N); fi = int(0.05 * FS); fo = int(1.2 * FS)
fade[:fi] = np.linspace(0, 1, fi); fade[-fo:] = np.linspace(1, 0, fo)
mix *= fade[:, None]
mix /= np.max(np.abs(mix)) / 0.89
wavfile.write(sys.argv[1], FS, (mix * 32767).astype(np.int16))
print('wrote', sys.argv[1])
