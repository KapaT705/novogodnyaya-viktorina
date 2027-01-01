# Собирает музыку для игры. Все мелодии старинные, в общественном достоянии.
# python render.py [имя трека ...]
import os, re, sys, wave
import numpy as np
SR = 44100
OUT = os.path.dirname(os.path.abspath(__file__))
STEP = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
def midi(n):
    m = re.fullmatch(r'([A-G])([#b]?)(\d)', n); return 12 * (int(m[3]) + 1) + STEP[m[1]] + {'#': 1, 'b': -1, '': 0}[m[2]]
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
T = lambda s: np.arange(int(SR * s)) / SR
def tone(m, dur, parts, attack=.004):
    t, f = T(dur), hz(m); x = np.zeros_like(t)
    for r, a, d in parts:
        if f * r < 15000: x += a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / d)
    n = int(SR * attack); x[:n] *= np.linspace(0, 1, n); k = int(SR * .03); x[-k:] *= np.linspace(1, 0, k)
    return x
celesta = lambda m: tone(m, 1.9, [(1, 1, .6), (2, .28, .35), (4, .22, .14), (6.3, .05, .05)])
glock = lambda m: tone(m, 1.8, [(1, .8, .5), (2.76, .3, .2), (5.4, .12, .08)], .002)
pizz = lambda m: tone(m, .8, [(1, 1, .24), (2, .5, .15), (3, .28, .09), (4, .14, .06), (5, .07, .04)], .005)
guitar = lambda m: tone(m, .7, [(1, .8, .2), (2, .45, .14), (3, .3, .1), (4, .16, .07), (5, .1, .05), (6, .05, .04)], .003)
def pad(m, dur):
    t, f = T(dur + .5), hz(m); x = np.zeros_like(t)
    for det in (-.0025, 0, .003):
        for h, a in ((1, 1), (2, .35), (3, .16), (4, .06)): x += a * np.sin(2 * np.pi * f * (1 + det) * h * t + h * det * 900)
    return x / 3 * np.minimum(1, t / .25) * np.minimum(1, (t[-1] - t) / .5)
rng = np.random.default_rng(2027)
def band(x, lo, hi):
    F = np.fft.rfft(x); q = np.fft.rfftfreq(len(x), 1 / SR); F[(q < lo) | (q > hi)] = 0; return np.fft.irfft(F, len(x))
def sleigh():
    t = T(.28); x = band(rng.normal(size=len(t)), 5000, 11000) * .5
    for f in rng.uniform(4200, 8200, 9): x += .22 * np.sin(2 * np.pi * f * t + rng.uniform(0, 6))
    return x * np.minimum(1, t / .006) * np.exp(-t / .065)
SL = [sleigh() for _ in range(5)]
t_ = T(.2); BRUSH = band(rng.normal(size=len(t_)), 1500, 7000) * np.minimum(1, t_ / .012) * np.exp(-t_ / .05)
t_ = T(.3); KICK = np.sin(2 * np.pi * (52 * t_ + 3.2 * (1 - np.exp(-t_ / .03)))) * np.exp(-t_ / .1)
t_ = T(.07); BLOCK = (np.sin(2 * np.pi * 1050 * t_) + .5 * np.sin(2 * np.pi * 1620 * t_)) * np.exp(-t_ / .014)

class Mix:
    def __init__(s, dur, loop): s.n = int(dur * SR); s.loop = loop; s.dry = np.zeros((s.n, 2)); s.wet = np.zeros((s.n, 2))
    def put(s, at, x, g, pan=0., rev=.3):
        i = (int(max(0, at) * SR) + np.arange(len(x)))
        if s.loop: i %= s.n
        else: k = i < s.n; i, x = i[k], x[k]
        st = np.outer(x * g, [np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)])
        np.add.at(s.dry, i, st); np.add.at(s.wet, i, st * rev)
    def save(s, name, level):
        t = T(1.6); ir = np.stack([band(rng.normal(size=len(t)), 250, 6500) * np.exp(-t / .38) * np.minimum(1, t / .015) for _ in 'LR'], 1); ir /= np.sqrt((ir ** 2).sum(0))
        n = s.n if s.loop else s.n + len(ir)    # у петель эхо заворачивается в начало: шва нет
        w = np.fft.irfft(np.fft.rfft(s.wet, n, axis=0) * np.fft.rfft(ir, n, axis=0), n, axis=0)[:s.n]
        x = s.dry + w
        if not s.loop: k = int(SR * 1.5); x[-k:] *= np.linspace(1, 0, k)[:, None] ** 1.5
        x *= level / np.sqrt((x ** 2).mean()); x = np.where(np.abs(x) > .6, np.sign(x) * (.6 + .35 * np.tanh((np.abs(x) - .6) / .35)), x)
        with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as f:
            f.setnchannels(2); f.setsampwidth(2); f.setframerate(SR); f.writeframes((x * 32767).astype('<i2').tobytes())
        print(f'{name}: {s.n / SR:.1f} с, пик {np.abs(x).max():.2f}', flush=True)

KIND = {'': (0, 4, 7), 'm': (0, 3, 7), '7': (0, 4, 7, 10), 'm7': (0, 3, 7, 10), 'M7': (0, 4, 7, 11)}
def chord(c):
    m = re.fullmatch(r'([A-G][#b]?)(.*)', c); r = midi(m[1] + '3')
    return r, sorted(55 + (r + k - 55) % 12 for k in KIND[m[2]])   # аккорд всегда под мелодией

def song(name, tune, chords, unit, bar, pickup=0, up=0):
    """tune: 'E4:2 ...' (нота:длина в восьмых), chords: по такту, внутри такта через «/»"""
    notes, p = [], -pickup
    for tok in tune.split():
        n, d = tok.split(':'); d = float(d)
        if n != 'R': notes.append((p, midi(n) + up, d))
        p += d
    bars = chords.split(); L = len(bars) * bar
    assert abs(p + pickup - L) < 1e-6 or abs(p - L) < 1e-6, (name, p, pickup, L)
    lead = pickup * unit + .1; two = 2 * L
    M = Mix(lead + two * unit + 2.6, False)
    at = lambda q: lead + q * unit + (rng.normal(0, .004) if q > 0 else 0)
    for k in range(2):
        o = k * L
        for q, m, d in notes:
            v = 1.12 if q % bar == 0 else 1
            M.put(at(o + q), celesta(m), .30 * v, -.12, .4)
            if k: M.put(at(o + q), glock(m + 12), .085 * v, .3, .5); M.put(at(o + q), guitar(m), .13 * v, .15, .3)
        for b, cs in enumerate(bars):
            cs = cs.split('/'); w = bar / len(cs)
            for j, c in enumerate(cs):
                r, v = chord(c); q = o + b * bar + j * w; low = r - 12 if r - 12 >= 38 else r
                M.put(at(q), pizz(low), .42, 0, .1)
                if bar == 8 and w == 8: M.put(at(q + 4), pizz(low + 7 if low + 7 < 55 else low - 5), .34, 0, .1)
                for m in v: M.put(at(q), pad(m, w * unit), .032 if k else .042, -.3 if m % 2 else .3, .4)
                for e in np.arange(2, w, 4 if bar == 8 else 2):
                    for z, m in enumerate(v): M.put(at(q + e) + z * .008, guitar(m), .085, .35, .25)
        for e in range(0, int(L), 2):
            M.put(at(o + e), SL[e // 2 % 5], .075 if e % bar == 0 else .05, .45, .2)
            if k and bar == 8 and e % 8 == 4 or k and bar == 6 and e % 6: M.put(at(o + e), BRUSH, .07, -.25, .2)
            if k and e % bar == 0: M.put(at(o + e), KICK, .3, 0, .05)
    r, v = chord(bars[-1].split('/')[-1])
    for z, m in enumerate([x + 12 for x in v] + [r + 36]): M.put(at(two) + z * .07, glock(m), .1, .2, .6)
    M.save(name, .13)

def bells(name, beat, drive):
    """«Щедрик»: перезвон, под который хорошо думать"""
    bars, bass = 24, ['G2', 'F2', 'Eb2', 'D2']; M = Mix(bars * 3 * beat, True)
    har = [('G3', 'Bb3', 'D4'), ('F3', 'A3', 'D4'), ('Eb3', 'G3', 'Bb3'), ('D3', 'G3', 'Bb3')]
    for b in range(bars):
        t = b * 3 * beat; part = b // 8
        for q, n in ((0, 'Bb4'), (1, 'A4'), (1.5, 'Bb4'), (2, 'G4')):
            M.put(t + q * beat, celesta(midi(n) + (12 if part == 2 else 0)), .22 * (1.15 if q == 0 else .9), -.2, .5)
            if part == 1: M.put(t + q * beat, pizz(midi({'Bb4': 'D5', 'A4': 'C5', 'G4': 'Bb4'}[n])), .10, .3, .3)
        i = b % 4; M.put(t, pizz(midi(bass[i])), .46, 0, .1)
        if part: M.put(t + 2 * beat, pizz(midi(bass[i]) + 12), .2, 0, .1)
        for n in har[i]: M.put(t, pad(midi(n), 3 * beat), .04, .3 if n[0] in 'BD' else -.3, .4)
        for q in range(3):
            M.put(t + q * beat, BLOCK, (.05 if q else .08), .4, .3)
            if drive: M.put(t + (q + .5) * beat, SL[(b + q) % 5], .03, -.4, .2)
        if drive: M.put(t, KICK, .32, 0, .05); M.put(t + 2 * beat, BRUSH, .06, -.2, .2)
    M.save(name, .11)

def swing(name, beat):
    """Лёгкий свинг для раунда «Отвечают все»"""
    prog = ['CM7', 'Am7', 'Dm7', 'G7', 'Em7', 'Am7', 'Dm7', 'G7'] * 2; M = Mix(len(prog) * 4 * beat, True); sw = .64
    walk = {'CM7': 'C2 E2 G2 A2', 'Am7': 'A2 G2 E2 C2', 'Dm7': 'D2 F2 A2 F2', 'G7': 'G2 F2 D2 B1', 'Em7': 'E2 G2 B2 G2'}
    licks = {0: [(0, 'E5'), (1 + sw, 'G5'), (3, 'A5')], 2: [(0, 'F5'), (1, 'E5'), (1 + sw, 'D5'), (3, 'A4')], 3: [(1, 'B4'), (1 + sw, 'D5'), (2 + sw, 'G5')], 5: [(0, 'C5'), (sw, 'E5'), (2, 'G5'), (2 + sw, 'E5')],
             6: [(0, 'D5'), (1 + sw, 'F5'), (3, 'A5')], 7: [(0, 'G5'), (1, 'F5'), (1 + sw, 'D5')], 8: [(0, 'E5'), (sw, 'G5'), (2, 'C6')], 10: [(0, 'A5'), (1 + sw, 'F5'), (3, 'D5')], 12: [(0, 'B5'), (1, 'G5'), (2 + sw, 'E5')], 14: [(0, 'F5'), (sw, 'A5'), (2, 'C6')], 15: [(0, 'B5'), (1 + sw, 'G5'), (3, 'D5')]}
    for b, c in enumerate(prog):
        t = b * 4 * beat; _, v = chord(c)
        for q, n in enumerate(walk[c].split()): M.put(t + q * beat, pizz(midi(n)), .42, 0, .08)
        for q in (1, 2 + sw):
            for z, m in enumerate(v): M.put(t + q * beat + z * .006, guitar(m), .085, .3, .25)
        for q, n in licks.get(b, []): M.put(t + q * beat, celesta(midi(n)), .17, -.25, .5)
        for q in range(4):
            M.put(t + q * beat, BRUSH, .075 if q % 2 else .04, -.3, .2)
            if q % 2: M.put(t + (q + sw) * beat, SL[(b + q) % 5], .028, .45, .2)
    M.save(name, .11)

JOBS = {
  'jingle': lambda: song('jingle', 'E5:2 E5:2 E5:4 E5:2 E5:2 E5:4 E5:2 G5:2 C5:3 D5:1 E5:8 F5:2 F5:2 F5:3 F5:1 F5:2 E5:2 E5:2 E5:1 E5:1 E5:2 D5:2 D5:2 E5:2 D5:4 G5:4 '
      'E5:2 E5:2 E5:4 E5:2 E5:2 E5:4 E5:2 G5:2 C5:3 D5:1 E5:8 F5:2 F5:2 F5:3 F5:1 F5:2 E5:2 E5:2 E5:1 E5:1 G5:2 G5:2 F5:2 D5:2 C5:8', 'C C C C F C D7 G C C C C F C G7 C', .152, 8),
  # Л. Бекман, «В лесу родилась ёлочка»
  'elochka': lambda: song('elochka', 'C5:1 A5:1 A5:1 G5:1 A5:1 F5:1 C5:1 C5:1 C5:1 A5:1 A5:1 Bb5:1 G5:1 C6:3 C5:1 D5:1 D5:1 Bb5:1 Bb5:1 A5:1 G5:1 F5:1 C5:1 A5:1 A5:1 G5:1 A5:1 F5:3', 'F/C7 F F/C7 F Bb F F/C7 F', .29, 4, pickup=1),
  'halls': lambda: song('halls', 'G5:3 F5:1 E5:2 D5:2 C5:2 D5:2 E5:2 C5:2 D5:1 E5:1 F5:1 D5:1 E5:3 D5:1 C5:2 B4:2 C5:4 ' * 2 + 'D5:3 E5:1 F5:2 D5:2 E5:3 F5:1 G5:2 D5:2 E5:1 F#5:1 G5:2 A5:1 B5:1 C6:2 B5:2 A5:2 G5:4 '
      'G5:3 F5:1 E5:2 D5:2 C5:2 D5:2 E5:2 C5:2 A5:1 A5:1 A5:1 A5:1 G5:3 F5:1 E5:2 D5:2 C5:4', 'C C G7/C G7/C C C G7/C G7/C G7 C/G C/Am D7/G C C F/C G7/C', .165, 8),
  'wish': lambda: song('wish', 'D5:2 G5:2 G5:1 A5:1 G5:1 F#5:1 E5:2 E5:2 E5:2 A5:2 A5:1 B5:1 A5:1 G5:1 F#5:2 D5:2 D5:2 B5:2 B5:1 C6:1 B5:1 A5:1 G5:2 E5:2 D5:1 D5:1 E5:2 A5:2 F#5:2 G5:4 '
      'D5:2 G5:2 G5:2 G5:2 F#5:4 F#5:2 G5:2 F#5:2 E5:2 D5:4 A5:2 B5:2 A5:2 G5:2 D6:2 D5:2 D5:1 D5:1 E5:2 A5:2 F#5:2 G5:4', 'G C A7 D B7 Em Am/D7 G G D A7 D G D Am/D7 G', .19, 6, pickup=2),
  'think': lambda: bells('think', .43, False),
  'final_round': lambda: bells('final_round', .345, True),
  'all': lambda: swing('all', .56),
}
for k in sys.argv[1:] or JOBS: JOBS[k]()
