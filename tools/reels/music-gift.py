"""Original festive cue for the Christmas gift reel (20 s, 120 bpm, C major).

Synthesised from scratch (no samples), timed to gift.html:
  0–8    music box melody, sleigh bells, soft pad      3.3  tag flip twinkle
  6.4    ribbon zip      7.4–8  box rattle and drum roll
  8.0    the lid pops: cork pop, chimes, crash, then a disco groove with
         sleigh bells and glockenspiel to the end
Usage: python3 music-gift.py out.wav
"""
import sys
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
from scipy.io import wavfile

FS, DUR, BEAT = 44100, 20.0, 0.5
N = int(DUR * FS)
rng = np.random.default_rng(12)
L = np.zeros(N); R = np.zeros(N)


def hz(m): return 440.0 * 2 ** ((m - 69) / 12)
def tt(d): return np.arange(int(d * FS)) / FS
def lp(x, f): return sosfilt(butter(2, f, 'low', fs=FS, output='sos'), x)
def hp(x, f): return sosfilt(butter(2, f, 'high', fs=FS, output='sos'), x)
def bp(x, a, b): return sosfilt(butter(2, [a, b], 'band', fs=FS, output='sos'), x)


def add(sig, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * FS))
    if i >= N or i < 0: return
    sig = sig[:N - i]
    L[i:i + len(sig)] += sig * gain * np.sqrt(0.5 * (1 - pan))
    R[i:i + len(sig)] += sig * gain * np.sqrt(0.5 * (1 + pan))


def env(d, a=0.005, r=0.1):
    t = tt(d); return np.minimum(1, t / max(a, 1e-4)) * np.clip((d - t) / r, 0, 1)


def saw(f, d, det=0.0):
    t = tt(d)
    if not det: return 2 * ((f * t + rng.random()) % 1) - 1
    return sum(2 * ((f * (1 + k * det) * t + rng.random()) % 1) - 1 for k in (-1, 1)) / 2


def musicbox(m, d=1.2):
    t = tt(d); f = hz(m)
    return (np.sin(2 * np.pi * f * t) * np.exp(-t * 4) + 0.4 * np.sin(2 * np.pi * f * 4.0 * t) * np.exp(-t * 9)
            + 0.15 * np.sin(2 * np.pi * f * 6.3 * t) * np.exp(-t * 14))


def glock(m, d=0.9):
    t = tt(d); f = hz(m)
    return (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t * 6)) * np.exp(-t * 4.5)


def sleigh(d=0.14):
    t = tt(d)
    jing = sum(np.sin(2 * np.pi * f * t + rng.random() * 6) for f in rng.uniform(5200, 9800, 7)) / 7
    return (jing * 0.7 + hp(rng.uniform(-1, 1, len(t)), 6000) * 0.5) * np.exp(-t * 26) * np.minimum(1, t / 0.004)


def kick():
    t = tt(0.4); f = 50 + 110 * np.exp(-t * 28)
    return np.sin(2 * np.pi * np.cumsum(f) / FS) * np.exp(-t * 7)


def clap():
    t = tt(0.22); n = rng.uniform(-1, 1, len(t))
    e = sum(np.exp(-np.clip(t - o, 0, None) * 60) * (t >= o) for o in (0, 0.011, 0.022)) + 0.5 * np.exp(-t * 14)
    return bp(n, 900, 3500) * e


def snare():
    t = tt(0.18)
    return bp(rng.uniform(-1, 1, len(t)), 1500, 8000) * np.exp(-t * 24) + 0.4 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30)


def bass(m, d, pluck=False):
    s = saw(hz(m), d) * env(d, 0.003, 0.04)
    return lp(s, 700 if pluck else 950) * np.exp(-tt(d) * (9 if pluck else 3))


def chord(ms, d, bright=2500, a=0.02, r=0.2, det=0.005):
    return lp(sum(saw(hz(m), d, det) for m in ms) / len(ms), bright) * env(d, a, r)


# C – Am – F – G, one bar (2 s) each
PROG = [(48, [64, 67, 72]), (45, [64, 69, 72]), (41, [65, 69, 72]), (43, [62, 67, 71])]
# original tune: (beat offset within 4 bars, midi, length in beats)
TUNE = [(0, 76, 1), (1, 79, 1), (2, 81, 1), (3, 79, 1), (4, 76, 1), (5, 74, 1), (6, 72, 2),
        (8, 72, 1), (9, 76, 1), (10, 77, 1), (11, 81, 1), (12, 79, 2), (14, 76, 1), (15, 74, 1)]

# ---- 0–8: music box intro ----
for b in range(4):
    root, ch = PROG[b]
    add(chord(ch, 2.1, bright=1200, a=0.6, r=0.5, det=0.006), b * 2, 0.16)
    add(bass(root, 0.45, True), b * 2, 0.35); add(bass(root + 7, 0.45, True), b * 2 + 1.0, 0.28)
for o, m, d in TUNE:
    add(musicbox(m, 1.0 + d * 0.3), o * BEAT, 0.32, pan=-0.1)
    add(musicbox(m - 12, 0.8), o * BEAT, 0.08, pan=0.2)
for k in range(32):                                    # sleigh bells on eighths, building
    tb = k * 0.25 + rng.uniform(-0.004, 0.004)
    add(sleigh(), tb, (0.05 + 0.08 * k / 32) * (1.3 if k % 2 == 0 else 0.8), pan=0.35)

# tag flip twinkle (3.3) and paper flick
t = tt(0.25); add(bp(rng.uniform(-1, 1, len(t)), 2000, 7000) * np.sin(np.pi * t / 0.25) * 0.5, 3.3, 0.35)
for i, m in enumerate((84, 88, 91, 96)): add(glock(m, 0.6), 3.45 + i * 0.06, 0.12, pan=0.3)
# ribbon zip (6.4–7.2)
t = tt(0.8); z = rng.uniform(-1, 1, len(t)); zip_ = np.zeros_like(z)
for j in range(8):
    s = slice(j * len(t) // 8, (j + 1) * len(t) // 8); zip_[s] = bp(z, 600 + 500 * j, 2500 + 900 * j)[s]
add(zip_ * np.sin(np.pi * t / 0.8) ** 1.5 * (1 + 0.6 * np.sign(np.sin(2 * np.pi * 38 * t))), 6.4, 0.32)
# rattle + roll + riser into the pop (7.4–8.0)
for i in range(14):
    tr = 7.4 + 0.6 * (1 - (1 - i / 14) ** 1.5)
    add(snare(), tr, 0.08 + 0.22 * i / 14)
    t = tt(0.05); add(bp(rng.uniform(-1, 1, len(t)), 200, 1200) * np.exp(-t * 80), tr + 0.02, 0.25, pan=(-0.4 if i % 2 else 0.4))
t = tt(1.2); add(np.sin(2 * np.pi * np.cumsum(300 + 1500 * (t / 1.2) ** 2) / FS) * (t / 1.2) ** 2, 6.8, 0.05)

# ---- 8.0: the pop ----
t = tt(0.3)
add(np.sin(2 * np.pi * np.cumsum(900 * np.exp(-t * 18) + 200) / FS) * np.exp(-t * 25) + bp(rng.uniform(-1, 1, len(t)), 800, 5000) * np.exp(-t * 60), 8.0, 0.6)
t = tt(2.5)
add(hp(rng.uniform(-1, 1, len(t)), 3500) * np.exp(-t * 2.2), 8.0, 0.25)
add(np.sin(2 * np.pi * np.cumsum(32 + 80 * np.exp(-t * 6)) / FS) * np.exp(-t * 1.8), 8.0, 0.8)
for i, m in enumerate((84, 88, 91, 96, 100, 103)): add(glock(m, 1.0), 8.02 + i * 0.05, 0.14, pan=(i - 3) * 0.12)

# ---- 8–20: disco groove ----
for bar in range(4, 10):
    t0 = bar * 2.0; root, ch = PROG[bar % 4]
    for beat in range(4):
        tb = t0 + beat * BEAT
        add(kick(), tb, 0.85)
        if beat % 2: add(clap(), tb, 0.42, pan=0.1)
        for e in range(2): add(bass(root - 12 * 0 + 12 * e, 0.22), tb + e * 0.25, 0.4)
        for s in range(4): add(sleigh(), tb + s * 0.125 + rng.uniform(-0.003, 0.003), 0.10 if s % 2 == 0 else 0.06, pan=0.4)
    for o in (0.25, 0.75, 1.25, 1.75):
        add(chord([m + 12 for m in ch], 0.18, bright=4500, det=0.008), t0 + o, 0.14, pan=-0.2)
    add(chord(ch, 2.0, bright=2200, a=0.05, r=0.3, det=0.007), t0, 0.10)
for rep in range(2):                                   # the tune again, on glockenspiel
    for o, m, d in TUNE:
        tb = 8.0 + rep * 8 + o * BEAT
        if tb < DUR - 0.6: add(glock(m + 12, 0.8), tb, 0.17, pan=0.15); add(glock(m, 0.8), tb, 0.08)

# ---- mix ----
ir_t = tt(1.4); ir = lp(rng.uniform(-1, 1, len(ir_t)) * np.exp(-ir_t * 4.5), 6000) * 0.07
L = L + fftconvolve(L, ir)[:N]; R = R + fftconvolve(R, np.roll(ir, 500))[:N]
mix = np.stack([L, R], 1)
mix /= np.max(np.abs(mix)); mix = np.tanh(mix * 1.5) / np.tanh(1.5)
fade = np.ones(N); fi, fo = int(0.05 * FS), int(1.2 * FS)
fade[:fi] = np.linspace(0, 1, fi); fade[-fo:] = np.linspace(1, 0, fo)
mix *= fade[:, None]; mix /= np.max(np.abs(mix)) / 0.89
wavfile.write(sys.argv[1], FS, (mix * 32767).astype(np.int16))
print('wrote', sys.argv[1])
