// Автотест: 10 виртуальных телефонов играют по сети с ускорением. Запуск: node test.js
// Части независимы (свой сервер, порт и папка) и идут одновременно.
const PARTS = ['game1', 'game2', 'game3', 'repeat', 'edge', 'silent', 'bots'], PART = process.argv[2];
if (!PART) {
  const cp = require('child_process');
  Promise.all(PARTS.map(p => new Promise(done => cp.spawn(process.execPath, [__filename, p], { stdio: 'inherit' }).on('exit', done))))
    .then(codes => { const ok = codes.every(c => c === 0); console.log(ok ? 'ВСЁ ПРОШЛО' : 'ЕСТЬ ОШИБКИ'); process.exit(ok ? 0 : 1); });
  return;
}
const { spawn } = require('child_process'), http = require('http'), os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
const PORT = 2990 + PARTS.indexOf(PART), DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-'));
const RIGHT = new Map(require('./questions').map(q => [q.text, q.options[0]]));
const IP = Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address || '127.0.0.1';
const srv = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, PORT, SPEED: 25, QUIET: 1, DATA_DIR: DIR }, stdio: ['ignore', 'pipe', 'inherit'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const post = (b, host = IP) => fetch(`http://${host}:${PORT}/api`, { method: 'POST', body: JSON.stringify(b) }).then(r => r.json());
function listen(q, on, host = IP) {
  const req = http.get(`http://${host}:${PORT}/events?${q}`, res => { let buf = ''; res.on('error', () => {}); res.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const m = buf.slice(0, i); buf = buf.slice(i + 2); if (m.startsWith('data: ')) on(JSON.parse(m.slice(6))); else if (m.includes('kicked')) on(null); } }); });
  req.on('error', () => {}); return req;
}
const stat = { buzz: 0, races: 0, leaks: 0, drops: 0, questions: new Set(), perGame: [] };
function phone(p) {
  let acted = '';
  p.req = listen('token=' + p.token, s => {
    if (!s) { p.kicked = true; return; }
    p.s = s;
    if (s.phase !== 'reveal' && ('right' in s || 'comment' in s)) stat.leaks++;
    if (JSON.stringify(s).includes(p.token)) stat.leaks++;
    if (s.phase === 'read' && s.q.options) stat.leaks++;
    if (s.paused || p.idle) return;
    const key = s.phase + s.n + (s.dead || []).length + s.answering;
    if (key === acted) return;
    if (s.phase === 'buzz' && !s.players.find(x => x.id === s.me).tried && Math.random() < .5) { acted = key; stat.buzz++; post({ token: p.token, do: 'buzz', n: s.n }); }
    if ((s.phase === 'answer' && s.answering === s.me) || (s.phase === 'all' && s.mine === null)) {
      acted = key; if (Math.random() < .1) return;
      const right = s.q.options.indexOf(RIGHT.get(s.q.text)), free = [0, 1, 2, 3].filter(i => !s.dead.includes(i));
      post({ token: p.token, do: 'answer', n: s.n, i: Math.random() < .5 ? right : free[Math.floor(Math.random() * free.length)] });
    }
  });
}
(async () => {
  await new Promise(r => srv.stdout.once('data', r));
  const ps = [];
  for (let i = 0; i < 10; i++) { const r = await post({ do: 'join', name: i < 2 ? 'Дима' : 'Игрок ' + i + '<b>' }); ps.push({ token: r.token }); phone(ps[i]); }
  assert((await post({ do: 'join', name: 'Лишний' })).error, '11-й игрок не должен пройти');
  let tv; const seen = [], cards = new Map();
  const tvReq = listen('host=1', s => { tv = s; if (s.q) { stat.questions.add(s.q.text); } if (s.award && s.award.id) cards.set(s.award.i, s.award); seen.push(s.phase); }, '127.0.0.1');
  await sleep(200);
  for (const line of require('./awards').lines) assert(!/[0-9A-Za-z]/.test(line), line);
  for (const x of require('./questions')) for (const line of [x.spoken, x.comment, x.spokenRight]) assert(!/[0-9A-Za-z]/.test(line), 'голос не прочитает: ' + line);
  await post({ do: 'skip', token: ps[0].token });
  assert.equal(new Set(tv.players.map(p => p.name)).size, 10); assert.equal(new Set(tv.players.map(p => p.face)).size, 10);
  assert(!JSON.stringify(tv).includes(ps[0].token));
  // Экран открывается и с телевизора в сети, но управлять с него нельзя
  let far; const farReq = listen('host=1', s => { far = s; });
  for (const x of ['start', 'bot', 'skip', 'lobby']) await post({ do: x });
  await post({ do: 'kick', id: tv.players[0].id }); await sleep(100);
  assert.equal(far.phase, 'lobby', 'чужой экран не управляет'); assert.equal(far.players.length, 10); farReq.destroy();
  await post({ do: 'start', token: ps[5].token }); await sleep(100); assert.equal(tv.phase, 'lobby', 'не капитан не может начать');

  if (PART.startsWith('game')) {
    await post({ do: 'start', token: ps[0].token });
    const chaos = setInterval(() => { const p = ps[1 + Math.floor(Math.random() * 9)]; if (p.kicked) return; stat.drops++; p.req.destroy(); setTimeout(() => !p.kicked && phone(p), 60); }, 250);
    await sleep(900);
    await post({ do: 'pause', token: ps[0].token }); await sleep(80);
    const a = tv; assert(a.paused); await sleep(700); assert.equal(tv.phase, a.phase, 'на паузе ничего не идёт'); assert.equal(tv.n, a.n);
    await post({ do: 'pause', token: ps[0].token });
    const t0 = Date.now(); while (tv.phase !== 'final') { assert(Date.now() - t0 < 60000, 'игра зависла: ' + tv.phase); await sleep(50); }
    clearInterval(chaos); await sleep(150);
    const own = [...cards.values()].filter(c => c.kind === 'personal'), gen = [...cards.values()].filter(c => c.kind === 'generation');
    assert.equal(own.length, tv.players.length, 'титул есть у каждого'); assert.equal(new Set(own.map(c => c.id)).size, own.length); const all = own.flatMap(c => c.titles.map(t => t.title)); assert.equal(new Set(all).size, all.length, 'титулы не повторяются'); assert(own.every(c => c.titles.length >= 1 && c.titles.length <= 2));
    assert(gen.length >= 3 && new Set(gen.map(c => c.group)).size === gen.length); assert(tv.players.every(p => p.title));
    if (PART === 'game1') console.log([...cards.values()].map(c => `  ${c.name}: ${c.titles.map(t => t.title + (t.why ? ` (${t.why})` : '')).join(' + ')}`).join('\n'));
    assert.equal(stat.questions.size, 25);
    const by = {}; for (const x of require('./questions')) if (stat.questions.has(x.text)) by[x.group] = (by[x.group] || 0) + 1;
    assert.deepEqual(by, { all: 5, retro: 5, mill: 5, mid: 5, teen: 5 }, 'поколениям поровну');
    console.log(`[${PART}] ${((Date.now() - t0 + 900) * 25 / 60000).toFixed(1)} мин в реальном темпе; счёт: ${tv.players.map(p => p.score).sort((x, y) => y - x).join(' ')}`);
  }
  if (PART === 'repeat') { // три игры подряд, пролистывая вопросы
  ps.forEach(p => { p.idle = true; });
  for (let game = 1; game <= 4; game++) {
    await post({ do: 'start' }, '127.0.0.1'); await sleep(20);
    for (let i = 0; tv.phase !== 'final'; i++) { assert(i < 500, 'не долистали'); await post({ do: 'skip' }, '127.0.0.1'); await sleep(8); }
    assert.equal(stat.questions.size, game * 25, 'вопросы не повторяются три игры');
  }
  }

  if (PART === 'edge') {
  // Гонка: все жмут в одну миллисекунду, отвечает ровно один
  ps.forEach(p => { p.idle = true; });
  await post({ do: 'start' }, '127.0.0.1');
  while (tv.phase !== 'buzz') await sleep(5);
  await Promise.all(ps.map(p => post({ token: p.token, do: 'buzz', n: tv.n }))); await sleep(30);
  assert.equal(tv.phase, 'answer');
  const who = ps.find(p => p.s.me === tv.answering), other = ps.find(p => p !== who && p !== ps[0]);
  await post({ token: other.token, do: 'answer', n: tv.n, i: 0 }); await sleep(20); assert.equal(tv.players.find(p => p.id === other.s.me).score, 0, 'чужой ответ не считается');
  await post({ token: who.token, do: 'leave' }); await sleep(30);
  assert.equal(tv.phase, 'buzz', 'отвечающий вышел, вопрос вернулся'); assert.equal(tv.players.length, 9);
  await post({ do: 'buzz', token: other.token, n: tv.n - 1 }); await sleep(20); assert.equal(tv.phase, 'buzz', 'старое нажатие не считается');
  // Второй раунд: пока вопрос читают, вариантов нет и ответить нельзя
  for (let i = 0; tv.phase !== 'read'; i++) { assert(i < 200, 'нет второго раунда'); await post({ do: 'skip' }, '127.0.0.1'); await sleep(8); }
  assert(!tv.q.options, 'варианты видны раньше времени');
  await post({ token: other.token, do: 'answer', n: tv.n, i: 0 });
  assert.equal(tv.phase, 'read');
  while (tv.phase === 'read') await sleep(5);
  assert.equal(tv.phase, 'all'); assert.equal(tv.q.options.length, 4); assert(tv.players.every(p => !p.done), 'ранний ответ засчитался');
  await post({ token: other.token, do: 'answer', n: tv.n, i: 0 }); await sleep(20); assert(tv.players.find(p => p.id === other.s.me).done);
  for (const bad of ['{}', 'x', '[]', '{"do":"answer","i":99}']) await fetch(`http://${IP}:${PORT}/api`, { method: 'POST', body: bad });
  }
  if (PART === 'silent') {
  // Все молчат: игра сама доходит до конца
  ps.forEach(p => { p.idle = true; }); await post({ do: 'start' }, '127.0.0.1'); await sleep(50);
  const t1 = Date.now(); while (tv.phase !== 'final') { assert(Date.now() - t1 < 60000, 'без ответов зависла'); await sleep(50); }
  }
  if (PART === 'bots') {
  await post({ do: 'lobby' }, '127.0.0.1'); for (const p of tv.players) await post({ do: 'kick', id: p.id }, '127.0.0.1');
  for (let i = 0; i < 4; i++) await post({ do: 'bot' }, '127.0.0.1');
  await sleep(50); assert.equal(tv.players.length, 4); await post({ do: 'start' }, '127.0.0.1');
  const t2 = Date.now(); while (tv.phase !== 'final') { assert(Date.now() - t2 < 60000, 'боты зависли'); await sleep(50); }
  assert(tv.players.some(p => p.score !== 0));
  }
  assert.equal(stat.leaks, 0, 'ответы не утекают на телефоны');
  console.log(`[${PART}] ок, нажатий: ${stat.buzz}, обрывов связи: ${stat.drops}`);
  srv.kill(); process.exit(0);
})().catch(e => { console.error(`[${PART}] ОШИБКА:`, e.message); srv.kill(); process.exit(1); });
