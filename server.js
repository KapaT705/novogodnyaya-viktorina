// Новогодняя викторина. Запуск: node server.js (или двойной клик по «Запустить игру.command»).
// Зависимостей нет: только Node.js и голос macOS.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const QUESTIONS = require('./questions');
const qr = require('./qr');
const stress = require('./voice/stress');
const awards = require('./awards');

const PORT0 = +process.env.PORT || 2027;
const SPEED = +process.env.SPEED || 1;          // ускорение времени для автотестов
const QUIET = !!process.env.QUIET;              // не открывать браузер и не озвучивать
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const VOICE_DIR = path.join(DATA_DIR, 'voice');
const USED_FILE = path.join(DATA_DIR, 'used.json'), TITLES_FILE = path.join(DATA_DIR, 'titles.json');
fs.mkdirSync(VOICE_DIR, { recursive: true });

const MAX_PLAYERS = 10, FACES = 10;
const ROUNDS = [
  { title: 'Кто первый?', kind: 'buzz', count: 9, mix: { all: 1, retro: 2, mill: 2, mid: 2, teen: 2 }, mult: 1, rules: 'Жмите кнопку первыми и выбирайте ответ. Ошибка отнимает очки.' },
  { title: 'Отвечают все', kind: 'all', count: 8, mix: { all: 4, retro: 1, mill: 1, mid: 1, teen: 1 }, mult: 1, rules: 'Теперь отвечает каждый. Дочитаю вопрос, и появятся варианты. За ошибку не штрафую, а самому быстрому плюс пятьдесят.' },
  { title: 'Всё вдвойне', kind: 'buzz', count: 8, mix: { all: 0, retro: 2, mill: 2, mid: 2, teen: 2 }, mult: 2, rules: 'Снова кто первый, но очки двойные. И штрафы тоже!' },
];
const PER_GAME = ROUNDS.reduce((s, r) => s + r.count, 0);
const T = { think: 15000, resume: 9000, answer: 12000, all: 14000 };

const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* ---------- Голос ---------- */
const VERDICT = {
  yes: ['Верно!', 'Точно!', 'Браво!', 'В яблочко!', 'Так и есть!'],
  no: ['Мимо!', 'Увы, нет!', 'Не угадали!', 'Ой, нет!'],
  who: ['Кто ещё?', 'Кто знает?', 'Шанс для остальных!'],
  late: ['Время вышло!', 'Не успели!'],
  none: ['Никто? Ну вы даёте.', 'Тишина в зале. Бывает.', 'Эх, а я в вас верил.'],
};
// Играет первый голос в списке, остальные в запасе.
const VOICES = [
  { title: '6. Другой актёр, дед', speaker: 'aidar', pitch: 'medium', rate: 'fast', deep: 0.88, room: true },
  { title: '1. Тёплый дед', speaker: 'eugene', pitch: 'medium', rate: 'medium', deep: 0.92, room: true },
  { title: '2. Сказочный бас', speaker: 'eugene', pitch: 'medium', rate: 'fast', deep: 0.84, room: true },
  { title: '3. Обычный ведущий', speaker: 'eugene', pitch: 'medium', rate: 'medium', deep: 1, room: false },
  { title: '4. Плавная речь', speaker: 'eugene', pitch: 'medium', rate: 'medium', deep: 0.95, room: true, single: false },
  { title: '5. Другой актёр', speaker: 'aidar', pitch: 'medium', rate: 'medium', deep: 1, room: false },
];
const VOICE_FILE = path.join(DATA_DIR, 'voice.json');
let voiceNo = 0;
try { voiceNo = JSON.parse(fs.readFileSync(VOICE_FILE, 'utf8')) % VOICES.length || 0; } catch {}
const voices = new Map(); // голос + текст -> { file, ready, ms }
const guessMs = t => 500 + t.length * 72;

function wavMs(file) {
  const b = fs.readFileSync(file), rate = b.readUInt32LE(28);
  for (let p = 12; p + 8 <= b.length;) {
    const size = b.readUInt32LE(p + 4);
    if (b.toString('latin1', p, p + 4) === 'data') return Math.min(size, b.length - p - 8) / rate * 1000;
    p += 8 + size + (size % 2);
  }
  throw new Error('bad wav');
}

// Нейросеть живёт в отдельном процессе; если с ней беда, читает системный голос.
const PY = path.join(__dirname, 'voice', 'env', 'bin', 'python'), SAY = path.join(__dirname, 'voice', 'say.py');
let brain = null, job = null, jobTimer = null;
const jobs = [];
function startBrain() {
  if (QUIET || !fs.existsSync(PY)) return;
  const me = brain = spawn(PY, ['-I', SAY], { stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = '';
  me.stdin.on('error', () => {});
  me.stdout.on('data', d => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (line === 'ready') continue;
      if (line !== 'ok') console.error('Голос:', job && job.text, line);
      if (job) finishJob(line === 'ok');
    }
  });
  const gone = () => { if (brain !== me) return; brain = null; console.error('Нейроголос остановился, читает системный.'); if (job) { clearTimeout(jobTimer); const j = job; job = null; jobs.unshift(j); } pump(); };
  me.on('error', gone); me.on('exit', gone);
}
function finishJob(ok) { clearTimeout(jobTimer); const j = job; job = null; j.done(ok); pump(); }
function pump() {
  if (job || !jobs.length) return;
  job = jobs.shift();
  if (brain) {
    brain.stdin.write(JSON.stringify({ ...job.voice, text: stress(job.text), file: job.tmp }) + '\n');
    jobTimer = setTimeout(() => brain && brain.kill('SIGKILL'), 40000);
  } else {
    fs.writeFileSync(job.full + '.fallback', ''); // при следующем запуске переозвучим
    execFile('say', ['-v', 'Milena', '-o', job.tmp, '--data-format=LEI16@22050', '--', job.text], { timeout: 20000 }, err => finishJob(!err));
  }
}
for (const f of fs.readdirSync(VOICE_DIR)) if (f.endsWith('.fallback')) for (const x of [f, f.replace('.fallback', '')]) fs.rmSync(path.join(VOICE_DIR, x), { force: true });

function voice(text, urgent = false, no = voiceNo) {
  const V = VOICES[no], key = [V.speaker, V.pitch, V.rate, V.deep, V.room, V.single, stress(text)].join('|');
  if (voices.has(key)) {
    const v = voices.get(key), q = urgent ? jobs.findIndex(j => j.full.endsWith(v.file)) : -1;
    if (q > 0) jobs.unshift(jobs.splice(q, 1)[0]);
    return v;
  }
  const file = crypto.createHash('sha1').update(key).digest('hex') + '.wav', full = path.join(VOICE_DIR, file);
  const v = { file, ms: 0, ready: null };
  voices.set(key, v);
  if (QUIET) { v.ready = Promise.resolve(false); return v; }
  try { v.ms = wavMs(full); v.ready = Promise.resolve(true); return v; } catch {}
  v.ready = new Promise(resolve => {
    const j = { text, voice: V, full, tmp: full + '.tmp.wav', done: ok => {
      try { if (!ok) throw 0; v.ms = wavMs(j.tmp); fs.renameSync(j.tmp, full); resolve(true); } catch { voices.delete(key); resolve(false); }
    } };
    urgent ? jobs.unshift(j) : jobs.push(j);
    pump();
  });
  return v;
}
// Имя может быть латиницей или с цифрой: голос понимает только кириллицу.
const LAT = { sh: 'ш', ch: 'ч', zh: 'ж', ya: 'я', yu: 'ю', a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'дж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'и', z: 'з' };
const DIGIT = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const sayName = p => p.name.toLowerCase().replace(/sh|ch|zh|ya|yu|[a-z]/g, m => LAT[m]).replace(/\d/g, d => ` ${DIGIT[d]} `).replace(/[^а-яё \-]/g, '').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase()) || 'Игрок';

function allLines() {
  return [...ROUNDS.flatMap((R, i) => [roundLine(i), R.say || R.rules]), ...Object.values(VERDICT).flat(), 'Посмотрим на счёт.', BYE, HELLO, ...awards.lines,
    ...QUESTIONS.flatMap(q => [q.spoken, q.comment, q.spokenRight])];
}
const roundLine = i => `Раунд ${['первый', 'второй', 'третий'][i]}. ${ROUNDS[i].title}`;
const BYE = 'С Новым годом! С новым счастьем!', HELLO = 'Здравствуйте, мои дорогие! Ну что, проверим, кто тут самый умный?';

let say = { seq: 0, files: [], text: '' };
function speak(...lines) {
  let ms = 0;
  const files = lines.map(t => { const v = voice(t, true); ms += (v.ms || guessMs(t)) + 120; return v.file; });
  say = { seq: say.seq + 1, files, text: lines.join(' ') };
  if (tvPlays()) { tvSound.get(tvSound.say(files)).catch(() => {}); ms += 500; } // телевизору нужно чуть больше времени на старт
  return ms;
}

/* ---------- Состояние ---------- */
let seqId = 0;
const players = [];               // { token, id, name, face, score, delta, bot, streams:Set, lastSeen }
const hosts = new Set();
let g = { phase: 'lobby' };
let paused = false;
let timer = null;                 // { fn, left, started, total, h }

const online = p => p.bot || p.streams.size > 0 || Date.now() - p.lastSeen < 5000;
const captain = () => players.find(p => !p.bot && online(p));
const byId = id => players.find(p => p.id === id);

function arm() { timer.started = Date.now(); timer.h = setTimeout(fire, timer.left / SPEED); }
function fire() { const t = timer; if (!t) return; clearTimeout(t.h); timer = null; t.fn(); push(); }
function wait(ms, fn, total = ms) { if (timer) clearTimeout(timer.h); timer = { fn, left: ms, total }; if (!paused) arm(); }
function stopTimer() { if (timer) clearTimeout(timer.h); timer = null; }
const left = () => (!timer ? 0 : paused ? timer.left : Math.max(0, timer.left - (Date.now() - timer.started) * SPEED));

function setPaused(v) {
  if (v === paused || g.phase === 'lobby' || g.phase === 'final') return;
  if (v) { if (timer) { timer.left = left(); clearTimeout(timer.h); } paused = true; }
  else { paused = false; if (timer) arm(); bots(); }
}

/* ---------- Ход игры ---------- */
function readUsed() { try { return JSON.parse(fs.readFileSync(USED_FILE, 'utf8')); } catch { return []; } }
function saveUsed(list) { try { fs.writeFileSync(USED_FILE, JSON.stringify(list)); } catch {} }

function start() {
  if (!players.length) return;
  let used = readUsed();
  // Каждому поколению поровну; если у кого-то вопросы кончились, его список начинается заново.
  const deck = {};
  for (const group of Object.keys(ROUNDS[0].mix)) {
    const need = ROUNDS.reduce((n, R) => n + R.mix[group], 0), mine = QUESTIONS.filter(q => q.group === group);
    let fresh = mine.filter(q => !used.includes(q.id));
    if (fresh.length < need) { used = used.filter(id => !mine.some(q => q.id === id)); fresh = mine; }
    deck[group] = shuffle(fresh).slice(0, need);
  }
  const rounds = ROUNDS.map(R => shuffle(Object.entries(R.mix).flatMap(([group, n]) => deck[group].splice(0, n))).map(q => {
    const options = shuffle(q.options);
    return { ...q, options, right: options.indexOf(q.options[0]) };
  }).sort((a, b) => a.value - b.value));
  players.forEach(p => { p.score = 0; p.delta = 0; p.st = awards.freshStats(); p.title = ''; });
  paused = false;
  g = { phase: 'start', used, rounds, r: -1, qi: 0, n: 0 };
  nextRound();
}

function nextRound() {
  g.r++; g.qi = -1;
  if (g.r >= ROUNDS.length) return startAwards();
  const R = ROUNDS[g.r];
  g.phase = 'round'; g.q = null;
  wait(speak(roundLine(g.r), R.rules) + 1200, nextQuestion);
}

function nextQuestion() {
  const R = ROUNDS[g.r];
  g.qi++;
  if (g.qi >= g.rounds[g.r].length) {
    if (g.r === 0) players.forEach(p => { p.st.rank1 = 1 + players.filter(x => x.score > p.score).length; });
    if (g.r === ROUNDS.length - 1) return startAwards();
    g.phase = 'scores'; g.q = null;
    return wait(speak('Посмотрим на счёт.') + 6000, nextRound);
  }
  const q = g.rounds[g.r][g.qi];
  Object.assign(g, { q, n: g.n + 1, value: q.value * R.mult, tried: new Set(), dead: [], answering: null, answers: new Map(), winner: null });
  g.used.push(q.id); saveUsed(g.used);
  players.forEach(p => { p.delta = 0; });
  if (R.kind === 'all') { // сначала вопрос дочитывают, потом у всех разом появляются варианты
    g.phase = 'read';
    return wait(speak(q.spoken), () => { g.phase = 'all'; wait(T.all, closeAll); bots(); });
  }
  g.phase = 'buzz';
  wait(speak(q.spoken) + T.think, () => reveal('none'));
  bots();
}

function buzz(p, n) {
  if (g.phase !== 'buzz' || paused || n !== g.n || g.tried.has(p.id)) return;
  g.resume = Math.max(left(), T.resume);
  g.phase = 'answer'; g.answering = p.id; p.st.buzz++;
  speak(`${sayName(p)}!`);
  wait(T.answer, () => miss(p, null));
  bots();
}

function addScore(p, d) { p.score += d; p.delta += d; }

const hit = p => { const s = p.st; s.right++; s.by[g.q.group]++; s.r[g.r]++; s.run = Math.max(s.run, ++s.now); };
function miss(p, i) {
  p.st.now = 0;
  p.st.lost += g.value; i === null ? p.st.late++ : p.st.wrong++;
  addScore(p, -g.value);
  g.tried.add(p.id); g.answering = null;
  if (i !== null) g.dead.push(i);
  const more = players.some(x => online(x) && !g.tried.has(x.id)) && g.dead.length < g.q.options.length - 1;
  if (!more) return reveal('no');
  g.phase = 'buzz';
  speak(pick(i === null ? VERDICT.late : VERDICT.no), pick(VERDICT.who));
  wait(g.resume, () => reveal('none'));
  bots();
}

function answer(p, i, n) {
  if (paused || n !== g.n || !Number.isInteger(i) || i < 0 || i >= g.q.options.length) return;
  if (g.phase === 'answer' && g.answering === p.id && !g.dead.includes(i)) {
    if (i !== g.q.right) return miss(p, i);
    hit(p);
    addScore(p, g.value); g.winner = p.id; g.answering = null;
    return reveal('yes');
  }
  if (g.phase === 'all' && !g.answers.has(p.id)) {
    g.answers.set(p.id, i);
    maybeCloseAll();
  }
}

function maybeCloseAll() {
  if (g.phase !== 'all' || paused || !g.answers.size) return;
  if (players.every(p => g.answers.has(p.id) || !online(p))) closeAll();
}

function closeAll() {
  let first = true, any = false;
  for (const [id, i] of g.answers) {
    const p = byId(id);
    if (!p) continue;
    if (i !== g.q.right) { p.st.wrong++; p.st.now = 0; continue; }
    hit(p); if (first) p.st.first++;
    addScore(p, g.value + (first ? 50 : 0));
    if (first) g.winner = id;
    first = false; any = true;
  }
  reveal(any ? 'yes' : 'none');
}

function reveal(kind) {
  g.phase = 'reveal'; g.answering = null; g.verdict = kind;
  const right = g.q.spokenRight;
  const lines = kind === 'yes' ? (g.answers.size ? [right] : [pick(VERDICT.yes)]) : [pick(kind === 'no' ? VERDICT.no : VERDICT.none), right];
  wait(speak(...lines, g.q.comment) + 2200, nextQuestion);
}

function startAwards() {
  if (!players.length) return finish();
  let shown = [];
  try { shown = JSON.parse(fs.readFileSync(TITLES_FILE, 'utf8')); } catch {}
  shown = new Set(shown);
  g.phase = 'awards'; g.q = null; g.cards = awards.ceremony(players, shuffle, ROUNDS.reduce((n, R) => n + R.mix.retro, 0), shown); g.at = -1;
  try { fs.writeFileSync(TITLES_FILE, JSON.stringify([...shown])); } catch {}
  nextAward();
}
function nextAward() {
  const c = g.cards[++g.at];
  if (!c) return finish();
  if (c.kind === 'intro') return wait(speak(awards.INTRO) + 700, nextAward);
  const p = byId(c.id), name = `${sayName(c)}!`;
  if (p && c.kind === 'personal') p.title = c.titles.map(t => t.title).join(' · ');
  const [one, two] = c.titles, ms = t => (voice(t, true).ms || guessMs(t)) + 120;
  const say1 = c.kind === 'generation' ? [`${one.title}!`, name, one.note] : [name, `${one.title}!`, one.note];
  c.second = Math.round(say1.reduce((n, t) => n + ms(t), 0) / SPEED); // когда показать второй титул
  wait(speak(...say1, ...(two ? [`${two.title}!`, two.note] : [])) + 2000, nextAward);
}

function finish() {
  stopTimer();
  g.phase = 'final'; g.q = null;
  const top = Math.max(...players.map(p => p.score));
  const win = players.filter(p => p.score === top).map(sayName);
  if (!win.length) return;
  speak(win.length === 1 ? `Побеждает ${win[0]}!` : `Ничья! Побеждают ${win.slice(0, -1).join(', ')} и ${win.at(-1)}!`, BYE);
}

function skip() { if (timer && !paused) fire(); }
function toLobby() { stopTimer(); paused = false; g = { phase: 'lobby' }; players.forEach(p => { p.score = 0; p.delta = 0; p.title = ''; }); }

/* ---------- Игроки ---------- */
function cleanName(raw) {
  const base = [...String(raw || '').replace(/[^\p{L}\p{N} \-.!]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, 12).join('') || 'Гость';
  let name = base;
  for (let i = 2; players.some(p => p.name.toLowerCase() === name.toLowerCase()); i++) name = `${base} ${i}`;
  return name;
}
const freeFace = from => { for (let i = 0; i < FACES; i++) { const f = (from + i) % FACES; if (!players.some(p => p.face === f)) return f; } return from % FACES; };

function join(name, bot = false) {
  if (players.length >= MAX_PLAYERS) return null;
  const p = { token: crypto.randomUUID(), id: ++seqId, name: cleanName(name), face: freeFace(crypto.randomInt(FACES)), score: 0, delta: 0, st: awards.freshStats(), title: '', bot, streams: new Set(), lastSeen: Date.now() };
  players.push(p);
  voice(`${sayName(p)}!`, true); voice(`Побеждает ${sayName(p)}!`, true);
  return p;
}

function leave(p) {
  const i = players.indexOf(p);
  if (i < 0) return;
  players.splice(i, 1);
  for (const s of p.streams) { s.write('event: kicked\ndata: 1\n\n'); s.end(); }
  if (!players.length) return toLobby();
  if (g.phase === 'answer' && g.answering === p.id) { g.answering = null; g.phase = 'buzz'; wait(g.resume, () => reveal('none')); bots(); }
  maybeCloseAll();
}

/* Боты: чтобы проверить игру в одиночку */
const BOT_NAMES = ['Бабушка', 'Батя', 'Тётя Оля', 'Дима', 'Лена', 'Дедушка', 'Сосед', 'Кум', 'Внучка', 'Кот'];
function bots() {
  const n = g.n, phase = g.phase, who = g.answering, tries = g.tried ? g.tried.size : 0;
  const guess = () => (Math.random() < 0.6 ? g.q.right : pick([0, 1, 2, 3].filter(i => !g.dead.includes(i))));
  for (const p of players.filter(x => x.bot)) {
    let ms = 0;
    if (phase === 'buzz') { if (g.tried.has(p.id) || Math.random() < 0.35) continue; ms = 4500 + Math.random() * 11000; }
    else if (phase === 'answer') { if (who !== p.id) continue; ms = 2000 + Math.random() * 3500; }
    else if (phase === 'all') { if (g.answers.has(p.id)) continue; ms = 3500 + Math.random() * 9000; }
    else continue;
    setTimeout(() => {
      if (g.n !== n || g.phase !== phase || g.answering !== who || g.tried.size !== tries || !players.includes(p)) return;
      if (phase === 'buzz') buzz(p, n); else answer(p, guess(), n);
      push();
    }, ms / SPEED);
  }
}

/* ---------- Сеть ---------- */
function lanIp() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.filter(a => a.family === 'IPv4' && !a.internal).map(a => ({ name, ip: a.address })));
  const score = a => (/^en0$/.test(a.name) ? 4 : /^en/.test(a.name) ? 3 : /^bridge/.test(a.name) ? 2 : 0) + (/^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.ip) ? 10 : 0);
  return (all.sort((a, b) => score(b) - score(a))[0] || { ip: '127.0.0.1' }).ip;
}
let port = PORT0, url = '', qrRows = [];
function refreshUrl() {
  const next = `http://${lanIp()}:${port}/`;
  if (next === url) return false;
  url = next; qrRows = qr(url);
  return true;
}

function view(p) {
  const cap = captain(), v = {
    phase: g.phase, paused, left: left(), total: timer ? timer.total : 0, speed: SPEED,
    players: players.map(x => ({ id: x.id, name: x.name, face: x.face, score: x.score, delta: x.delta, title: x.title, on: online(x), bot: x.bot,
      done: g.phase === 'all' && g.answers.has(x.id), tried: (g.phase === 'buzz' || g.phase === 'answer') && g.tried.has(x.id), cap: x === cap })),
  };
  if (g.r >= 0 && g.r < ROUNDS.length) { const R = ROUNDS[g.r]; v.round = { i: g.r, title: R.title, rules: R.rules, kind: R.kind, mult: R.mult }; v.n = g.n; v.of = PER_GAME; }
  if (g.phase === 'awards') v.award = { ...g.cards[g.at], i: g.at };
  if (g.q) {
    v.q = { cat: g.q.cat, group: g.q.group, text: g.q.text, value: g.value };
    v.dead = g.dead; v.answering = g.answering;
    // Варианты видны, когда кто-то уже нажал: иначе кнопка превращается в угадайку.
    if (g.phase !== 'read' && (g.phase !== 'buzz' || g.tried.size)) v.q.options = g.q.options;
    if (g.phase === 'reveal') { v.right = g.q.right; v.comment = g.q.comment; v.winner = g.winner; v.verdict = g.verdict; }
    if (p) { v.mine = g.answers.has(p.id) ? g.answers.get(p.id) : null; }
  }
  if (p) v.me = p.id;
  else { v.url = url; v.qr = qrRows; v.say = say; v.max = MAX_PLAYERS; v.voice = VOICES[voiceNo].title; }
  return v;
}
const send = (res, v) => res.write(`data: ${JSON.stringify(v)}\n\n`);
function push() {
  mirror.nudge(); soundWake();
  for (const h of hosts) send(h, view(null));
  for (const p of players) if (p.streams.size) { const v = view(p); for (const s of p.streams) send(s, v); }
}

// Экран можно открыть и на телевизоре в домашней сети; управлять игрой с него нельзя.
const isHome = req => /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$/.test(req.socket.remoteAddress || '');
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mp4': 'video/mp4', '.wav': 'audio/wav', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };

function file(req, res, full) {
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404); return res.end(); }
    const head = { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || ''); // Safari требует Range для видео и звука
    if (m && +m[1] < buf.length) {
      const a = +m[1], b = Math.min(m[2] ? +m[2] : buf.length - 1, buf.length - 1);
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${buf.length}`, 'Content-Length': b - a + 1 });
      return res.end(buf.subarray(a, b + 1));
    }
    res.writeHead(200, { ...head, 'Content-Length': buf.length });
    res.end(buf);
  });
}

function stream(req, res, p) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  req.socket.setNoDelay(true);
  res.write('retry: 800\n\n');
  const set = p ? p.streams : hosts;
  set.add(res);
  res.on('error', () => {});
  req.on('close', () => {
    set.delete(res);
    if (p) { p.lastSeen = Date.now(); setTimeout(() => { maybeCloseAll(); push(); }, 5200); }
  });
  if (p) push(); else send(res, view(null));
}

function api(req, res, m) {
  const reply = o => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  const p = players.find(x => x.token === m.token);
  const admin = isLocal(req) || (p && p === captain());
  if (m.do === 'show' && isLocal(req)) { pultAt = Date.now(); if (m.d) steer(m.d, m.n); return reply(showState()); }
  if (m.do === 'join') {
    if (p) return reply({ token: p.token });
    const np = join(m.name);
    if (np) { if (g.phase === 'lobby') speak(`Здравствуй, ${sayName(np)}!`); push(); }
    return reply(np ? { token: np.token } : { error: `Уже ${MAX_PLAYERS} игроков, мест нет` });
  }
  if (p) {
    p.lastSeen = Date.now();
    if (m.do === 'buzz') buzz(p, m.n);
    if (m.do === 'answer') answer(p, m.i, m.n);
    if (m.do === 'face') p.face = freeFace(p.face + 1);
    if (m.do === 'leave') leave(p);
  }
  if (m.do === 'hello' && g.phase === 'lobby' && isHome(req)) speak(HELLO);
  if (admin) {
    if (m.do === 'start' && (g.phase === 'lobby' || g.phase === 'final')) start();
    if (m.do === 'pause') setPaused(!paused);
    if (m.do === 'skip' && isLocal(req)) skip(); // только с Mac: с телефона случайно обрывали озвучку
    if (m.do === 'nextq' && isLocal(req)) jumpToNext();
    if (m.do === 'voice' && isLocal(req)) {
      voiceNo = (voiceNo + 1) % VOICES.length; try { fs.writeFileSync(VOICE_FILE, JSON.stringify(voiceNo)); } catch {}
      if (g.phase === 'lobby' || g.phase === 'final') speak(HELLO);
      allLines().forEach(t => voice(t));
    }
    if (m.do === 'lobby') toLobby();
    if (m.do === 'bot' && g.phase === 'lobby') join(BOT_NAMES.find(n => !players.some(x => x.name === n)) || 'Бот', true);
    if (m.do === 'kick') { const k = byId(m.id); if (k) leave(k); }
  }
  push();
  reply({ ok: !!p || admin });
}

// Файл презентации не меняется: для пульта телевизора добавляем на лету недостающее.
// Путь к файлу можно записать в data/presentation.txt, иначе берём presentation.html рядом с игрой.
let SLIDES = process.env.SLIDES || path.join(__dirname, 'presentation.html');
if (!process.env.SLIDES) try { SLIDES = path.resolve(__dirname, fs.readFileSync(path.join(DATA_DIR, 'presentation.txt'), 'utf8').trim()) || SLIDES; } catch {}
const REMOTE = `<script>(function(){
  var K={13:'Enter',32:'Space',33:'PageUp',34:'PageDown',37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown'};
  function press(c){window.dispatchEvent(new KeyboardEvent('keydown',{code:c,cancelable:true}))}
  window.addEventListener('keydown',function(e){if(e.isTrusted&&!e.code&&K[e.keyCode]){e.preventDefault();e.stopImmediatePropagation();press(K[e.keyCode])}},true);
  window.addEventListener('click',function(e){var d=document.documentElement;
    if(!document.fullscreenElement&&d.requestFullscreen){var p=d.requestFullscreen();if(p&&p.catch)p.catch(function(){})}
    if(e.clientX<innerWidth/4){e.stopPropagation();press('ArrowLeft')}},true);
})()</script>`;
function slides(res) {
  fs.readFile(SLIDES, 'utf8', (err, html) => {
    res.writeHead(err ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(err ? 'Файл презентации не найден' : html.replace('<head>', () => '<head>' + REMOTE));
  });
}

// Звук: играет либо Mac, либо сам телевизор (out = 'tv'), выбирается на пульте.
const sound = { out: 'mac', ready: false, music: true, vol: 1 };
const tvSound = require('./sound')({
  dir: path.join(DATA_DIR, 'tv-sound'), music: path.join(__dirname, 'music'), slides: () => path.join(DATA_DIR, 'slides', 'music.m4a'),
  voices: async files => (await Promise.all(files.map(async f => { const v = [...voices.values()].find(x => x.file === f); if (v) await v.ready; const full = path.join(VOICE_DIR, f); return fs.existsSync(full) ? full : null; }))).filter(Boolean),
});
let earAt = 0, bed = 'think', fxNow = { seq: 0, name: '' }, was = null;
const ears = new Map(), listening = new Set();
const tvPlays = () => sound.out === 'tv' && sound.ready && Date.now() - earAt < 12000;
function soundEvents() { // те же правила, что в sounds() на экране игры
  const b = { phase: g.phase, people: players.length, card: g.phase === 'awards' ? g.at : -1 }, a = was; was = b;
  if (!a) return;
  let n = b.people > a.people ? 'join' : b.card > 0 && b.card !== a.card ? 'round' : '';
  if (a.phase !== b.phase) n = { answer: 'buzz', round: 'round', final: 'win', reveal: g.verdict === 'yes' ? 'yes' : 'no', buzz: a.phase === 'answer' ? 'no' : '' }[b.phase] || n;
  if (n) fxNow = { seq: fxNow.seq + 1, name: n };
}
function soundState() {
  const party = g.phase === 'lobby' || g.phase === 'final', deckOn = show.mode === 'slides';
  if (g.r >= 0 && g.r < ROUNDS.length) bed = ['think', 'all', 'final_round'][g.r];
  const on = tvPlays();
  const slide = n => (deckOn && deck && n <= deck.count ? `${n}.jpg?v=${deck.stamp}` : '');
  return JSON.stringify({ t: mirror.version('t'), c: mirror.version('c'), deck: slide(show.n), next: slide(show.n + 1), on, vol: sound.vol, music: !on || !sound.music ? '' : deckOn ? (deck && deck.music ? `slides-${deck.stamp}` : '') : party ? 'songs' : `music-${bed}`, party: party && !deckOn, low: !deckOn && paused,
    say: { seq: say.seq, url: on && !deckOn && say.files.length ? tvSound.say(say.files) : '' }, fx: { seq: fxNow.seq, name: deckOn ? '' : fxNow.name } });
}
function soundWake() { soundEvents(); for (const w of [...listening]) w(); }
function listenSound(req, res, id, fresh) { // ответ приходит, как только звук должен измениться
  earAt = tvAt = Date.now(); if (fresh) ears.delete(id);
  let done = false, late = false;
  const send = () => {
    if (done) return; const s = soundState(); if (!late && ears.get(id) === s) return;
    done = true; listening.delete(send); clearTimeout(t); ears.delete(id); ears.set(id, s); if (ears.size > 20) ears.delete(ears.keys().next().value);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(s);
  };
  const t = setTimeout(() => { late = true; send(); }, 5000);
  listening.add(send); req.on('close', () => { done = true; listening.delete(send); clearTimeout(t); });
  send();
}
function soundCommand(d) {
  if (d === 'ear') { if (!sound.ready) { sound.ready = true; sound.out = 'tv'; } } // на телевизоре нажали кнопку
  else if (d === 'out') sound.out = sound.out === 'tv' ? 'mac' : 'tv';
  else if (d === 'music') sound.music = !sound.music;
  else if (d === 'loud' || d === 'quiet') { sound.music = true; sound.vol = Math.min(2, Math.max(.15, sound.vol * (d === 'loud' ? 1.25 : .8))); }
  else return false;
  soundWake(); return true;
}

// Телевизор со старым браузером получает готовые картинки, а что показывать, решает пульт на Mac (/pult).
const mirror = require('./mirror');
let show = { mode: 'game', n: 1 }, deck = null, pultAt = 0, tvAt = 0, held = false;
const loadDeck = () => { if (!mirror.ready() || !fs.existsSync(SLIDES)) return Promise.resolve(null); return mirror.slides(SLIDES, DATA_DIR).then(d => { deck = d; soundWake(); return d; }, e => { console.error('Презентация не открылась:', e.message); return null; }); };
mirror.setup({ idle: () => show.mode === 'slides' && !!deck, changed: () => soundWake() });
function setMode(mode) {
  if (mode === show.mode) return;
  show.mode = mode;
  if (mode === 'slides') { held = !paused; setPaused(true); held = held && paused; loadDeck(); } // игра подождёт
  else if (held) { held = false; setPaused(false); }
  soundWake(); push();
}
function steer(d, n) {
  if (soundCommand(d)) return;
  if (d === 'slides' || d === 'game') return setMode(d);
  if (show.mode !== 'slides' || !deck) return;
  const to = d === 'next' ? show.n + 1 : d === 'prev' ? show.n - 1 : d === 'slide' ? +n : 0;
  if (Number.isInteger(to) && to >= 1 && to <= deck.count) { show.n = to; soundWake(); }
}
function jumpToNext() { // сразу к следующему вопросу; вне вопроса просто на шаг дальше
  if (!timer || paused) return;
  const q = g.q; skip();
  for (let i = 0; q && g.q === q && timer && i < 15; i++) skip();
}
const showState = () => ({ ...show, count: deck ? deck.count : 0, stamp: deck ? deck.stamp : '', music: !!(deck && deck.music), slides: fs.existsSync(SLIDES), tv: Date.now() - tvAt < 8000, fps: mirror.fps(), sound: { ...sound, plays: tvPlays(), can: tvSound.ok }, url: `${url}t2` });
function oldTv(req, res, u) {
  const p = u.pathname;
  if (p === '/pult') { if (!isLocal(req)) { res.writeHead(403); res.end(); } else file(req, res, path.join(__dirname, 'public', 'pult.html')); return true; }
  if (!/^\/(p|t)(2|\/.*)?$/.test(p)) return false;
  if (!isHome(req)) { res.writeHead(403); res.end(); return true; }
  const m = /^\/p\/(\d+\.jpg|music\.m4a)$/.exec(p);
  if (m) { file(req, res, path.join(DATA_DIR, 'slides', m[1])); return true; }
  if (p === '/t/frame') { tvAt = Date.now(); mirror.touch(`http://localhost:${port}/tv`, DATA_DIR); mirror.frame(req, res, u.searchParams.get('c'), u.searchParams.get('p') === 'm' ? 'm' : 's'); return true; }
  if (p === '/t/pic') { mirror.pic(res, u.searchParams.get('p') === 'c' ? 'c' : 't'); return true; }
  if (p === '/t/sound') { listenSound(req, res, u.searchParams.get('c'), u.searchParams.get('f') === '1'); return true; }
  const au = /^\/t\/a\/([\w.-]+\.mp3)$/.exec(p);
  if (au) { tvSound.get(au[1]).then(full => file(req, res, full), () => { res.writeHead(404); res.end(); }); return true; }
  if (p === '/t/do') { const d = u.searchParams.get('d'); if (['next', 'prev', 'slides', 'game', 'ear'].includes(d)) steer(d); res.writeHead(204); res.end(); return true; }
  const old = mirror.isOld(req.headers['user-agent']);
  if (p.length === 2) console.log(`  Открыт экран ${p}${old ? ' (старый браузер, показываю картинками)' : ''}: ${req.headers['user-agent']}`);
  if (!mirror.ready() || !(p.endsWith('2') || (old && p.length === 2))) return false;
  if (Date.now() - pultAt > 10000) setMode(p[1] === 'p' ? 'slides' : 'game'); // пульт закрыт: показываем то, что открыли
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(mirror.tvPage());
  return true;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'POST' && u.pathname === '/api') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 2000) req.destroy(); });
    req.on('end', () => { let m; try { m = JSON.parse(body); } catch {} if (!m || typeof m !== 'object') { res.writeHead(400); return res.end(); } api(req, res, m); });
    return;
  }
  if (u.pathname === '/events') {
    if (u.searchParams.has('host')) { if (isHome(req)) return stream(req, res, null); res.writeHead(403); return res.end(); }
    const p = players.find(x => x.token === u.searchParams.get('token'));
    if (!p) { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); return res.end('event: kicked\ndata: 1\n\n'); }
    return stream(req, res, p);
  }
  const vm = /^\/voice\/([0-9a-f]{40}\.wav)$/.exec(u.pathname);
  if (vm) {
    const v = [...voices.values()].find(x => x.file === vm[1]);
    return void (v ? v.ready : Promise.resolve(true)).then(() => file(req, res, path.join(VOICE_DIR, vm[1])));
  }
  if (/^\/music\/[a-z_]+\.wav$/.test(u.pathname)) return file(req, res, path.join(__dirname, u.pathname));
  if (oldTv(req, res, u)) return;
  if (u.pathname === '/p') { if (isHome(req)) return slides(res); res.writeHead(403); return res.end(); }
  const pages = { '/': 'play.html', '/tv': 'tv.html', '/t': 'tv.html', '/faces.js': 'faces.js', '/awake.mp4': 'awake.mp4' };
  if (pages[u.pathname]) return file(req, res, path.join(__dirname, 'public', pages[u.pathname]));
  res.writeHead(404); res.end();
});
server.keepAliveTimeout = 65000;

setInterval(() => { for (const s of [...hosts, ...players.flatMap(p => [...p.streams])]) s.write('event: ping\ndata: 1\n\n'); }, 2500);
setInterval(() => { if (refreshUrl()) push(); }, 3000); // Wi-Fi сменился: QR обновится сам

server.on('error', e => {
  if (e.code === 'EADDRINUSE' && port < PORT0 + 20) { port++; server.listen(port, '0.0.0.0'); }
  else { console.error('Не удалось запуститься:', e.message); process.exit(1); }
});
server.on('listening', () => {
  refreshUrl();
  console.log(`\n  Пульт на этом Mac:     http://localhost:${port}/pult\n  Открыть на телевизоре: ${url}t2\n  Адрес для телефонов:   ${url}\n  Только игра, на Mac:   http://localhost:${port}/tv\n\n  Не закрывайте это окно, пока играете.\n`);
  if (!QUIET) {
    if (!process.env.NO_OPEN) execFile('open', [`http://localhost:${port}/pult`], () => {});
    loadDeck(); tvSound.warm();
    startBrain();
    allLines().forEach(t => voice(t));
  }
});
if (process.env.LINES) console.log(allLines().map(stress).join('\n')); // для проверки ударений
else if (process.env.WARM) { // WARM=0…5 node server.js: заранее озвучить всё одним голосом и выйти
  startBrain();
  Promise.all(allLines().map(t => voice(t, false, +process.env.WARM).ready.then(ok => ok || console.error('НЕ ОЗВУЧЕНО:', t)))).then(r => {
    console.log(`Голос ${process.env.WARM}: ${r.filter(Boolean).length} из ${r.length}${brain ? '' : ' (системным голосом!)'}`);
    process.exit(0);
  });
} else server.listen(port, '0.0.0.0');
process.on('exit', () => brain && brain.kill());
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
