# Голос Деда Мороза: читает из stdin строки JSON и пишет wav.
# deep < 1 опускает тембр вместе с голосом, как у крупного человека; room добавляет лёгкое эхо комнаты.
import json, os, shutil, subprocess, sys, warnings, wave
warnings.filterwarnings('ignore')
from xml.sax.saxutils import escape
import numpy as np
import torch
torch.set_num_threads(3)
here = os.path.dirname(os.path.abspath(__file__))
model = torch.package.PackageImporter(os.path.join(here, 'v5_2_ru.pt')).load_pickle('tts_models', 'model')
model.to(torch.device('cpu'))
SR = 48000
FFMPEG = shutil.which('ffmpeg') or shutil.which('ffmpeg', path='/opt/homebrew/bin:/usr/local/bin')

def polish(a, deep, room):
    if FFMPEG:
        f = ['apad=pad_dur=0.12', f'asetrate={int(SR * deep)}', f'aresample={SR}', 'highpass=f=65', 'equalizer=f=170:t=q:w=0.9:g=3', 'equalizer=f=3200:t=q:w=1:g=2',
             'acompressor=threshold=0.12:ratio=2.5:attack=8:release=120:makeup=1.5']
        if room: f.append('aecho=0.9:0.9:23|37|53:0.10|0.07|0.05')
        r = subprocess.run([FFMPEG, '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-af', ','.join(f), '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-'],
                           input=a.astype('<f4').tobytes(), stdout=subprocess.PIPE)
        if r.returncode == 0 and r.stdout: a = np.frombuffer(r.stdout, '<f4').copy()
    # Одинаковая громкость у всех реплик: считаем только по речи, без пауз
    n = SR // 50
    e = np.sqrt((a[:len(a) // n * n].reshape(-1, n) ** 2).mean(1))
    a = a * (0.13 / max(float(np.sqrt((e[e > e.max() * 0.1] ** 2).mean())), 1e-4))
    return np.where(np.abs(a) > 0.7, np.sign(a) * (0.7 + 0.28 * np.tanh((np.abs(a) - 0.7) / 0.28)), a)

print('ready', flush=True)
for line in sys.stdin:
    try:
        j = json.loads(line)
        ssml = '<speak><prosody rate="%s" pitch="%s">%s</prosody></speak>' % (j['rate'], j['pitch'], escape(j['text']))
        # В тексте все «ё» уже на месте: иначе модель читает «все» как «всё»
        a = model.apply_tts(ssml_text=ssml, speaker=j['speaker'], sample_rate=SR, put_yo=False, put_yo_homo=False,
                            stress_single_vowel=j.get('single', True)).float().numpy()
        a = polish(a, j.get('deep', 1), j.get('room', False))
        with wave.open(j['file'], 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes((np.clip(a, -1, 1) * 32767).astype('<i2').tobytes())
        print('ok', flush=True)
    except Exception as e:
        print('err ' + repr(e).replace('\n', ' ')[:300], flush=True)
