// Звук для телевизора: голос, музыка и эффекты уходят ему лёгкими mp3, играет он их сам.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFile } = require('child_process');
const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(f => fs.existsSync(f));
const MUSIC = ['jingle', 'elochka', 'halls', 'wish', 'think', 'all', 'final_round'];
// Те же звуки, что в public/tv.html: частота, начало, длина, форма, громкость
const FX = {
  silence: [[440, 0, .3, 'triangle', 0]],
  buzz: [[196, 0, .35, 'square', .22], [147, .02, .4, 'sawtooth', .16]],
  yes: [523, 659, 784, 1047].map((f, i) => [f, i * .09, .5, 'triangle', .32]),
  no: [330, 277, 208].map((f, i) => [f, i * .16, .34, 'sawtooth', .15]),
  join: [[784, 0, .2, 'triangle', .25], [1175, .1, .35, 'triangle', .25]],
  round: [392, 523, 659, 784].map((f, i) => [f, i * .12, .4, 'square', .1]),
  win: [523, 523, 523, 698, 880, 1047].map((f, i) => [f, [0, .15, .3, .45, .7, .95][i], .8, 'triangle', .34]),
};
const WAVE = { square: x => (x < .5 ? 1 : -1), sawtooth: x => 2 * x - 1, triangle: x => 1 - 4 * Math.abs(x - .5) };
function synth(notes) {
  const R = 44100, N = Math.ceil((Math.max(...notes.map(n => n[1] + n[2])) + .1) * R), out = new Float32Array(N);
  for (const [f, at, len, type, vol] of notes) for (let i = 0; i < len * R; i++) {
    const t = i / R, env = t < .012 ? t / .012 : vol ? Math.pow(.0008 / vol, (t - .012) / (len - .012)) : 0;
    out[Math.floor(at * R) + i] += WAVE[type](f * t % 1) * vol * env;
  }
  const b = Buffer.alloc(44 + N * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + N * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(R, 24); b.writeUInt32LE(R * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(N * 2, 40);
  out.forEach((x, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x * 1.6)) * 32000), 44 + i * 2));
  return b;
}

module.exports = ({ dir, music, slides, voices }) => {
  fs.mkdirSync(dir, { recursive: true });
  const making = new Map(), says = new Map();
  const make = (name, args) => { // готовый файл берём с диска, новый кодируем один раз
    const full = path.join(dir, name);
    if (fs.existsSync(full)) return Promise.resolve(full);
    if (!making.has(name)) making.set(name, (async () => {
      const a = await args(), tmp = `${full}.${process.pid}.tmp`;
      await new Promise((ok, no) => execFile(FFMPEG, ['-v', 'error', '-y', ...a, '-f', 'mp3', tmp], { timeout: 20000 }, e => (e ? no(e) : ok())));
      fs.renameSync(tmp, full); return full;
    })().finally(() => making.delete(name)));
    return making.get(name);
  };
  const say = files => { // несколько фраз подряд склеиваем, чтобы между ними не было лишних пауз
    const id = crypto.createHash('sha1').update(files.join()).digest('hex').slice(0, 20);
    says.delete(id); says.set(id, files); if (says.size > 60) says.delete(says.keys().next().value);
    return `say-${id}.mp3`;
  };
  async function get(name) {
    let m;
    if ((m = /^fx-(\w+)\.mp3$/.exec(name)) && Object.hasOwn(FX, m[1])) return make(name, async () => { const w = path.join(dir, `${m[1]}.wav`); fs.writeFileSync(w, synth(FX[m[1]])); return ['-i', w, '-b:a', '96k']; });
    if ((m = /^music-(\w+)\.mp3$/.exec(name)) && MUSIC.includes(m[1])) return make(name, async () => ['-i', path.join(music, `${m[1]}.wav`), '-b:a', '128k']);
    if (/^slides-[\d.]+\.mp3$/.test(name)) return make(name, async () => ['-i', slides(), '-vn', '-b:a', '128k']);
    if ((m = /^say-(\w+)\.mp3$/.exec(name)) && says.has(m[1])) return make(name, async () => {
      const files = await voices(says.get(m[1])); if (!files.length) throw new Error('нет голоса');
      return [...files.flatMap(f => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}:a]apad=pad_dur=0.12[a${i}];`).join('')}${files.map((_, i) => `[a${i}]`).join('')}concat=n=${files.length}:v=0:a=1,volume=1.5,alimiter=limit=0.95`, '-b:a', '80k'];
    });
    throw new Error('нет такого звука');
  }
  return { ok: !!FFMPEG, say, get, warm: () => FFMPEG && [...Object.keys(FX).map(k => `fx-${k}.mp3`), ...MUSIC.map(k => `music-${k}.mp3`)].reduce((p, n) => p.then(() => get(n)).catch(() => {}), Promise.resolve()) };
};
