// Для старых браузеров телевизоров: невидимый Chrome на Mac рисует экран, телевизор получает готовые картинки.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ready = () => fs.existsSync(CHROME);

// Старый: Chrome до 70, встроенный браузер Android, Safari до 13
function isOld(ua = '') {
  const c = /Chrom(?:e|ium)\/(\d+)/.exec(ua); if (c) return +c[1] < 70;
  const v = /Version\/(\d+).*Safari/.exec(ua); return /Android/.test(ua) ? !/Firefox/.test(ua) : !!v && +v[1] < 13;
}

// Невидимый Chrome с одной вкладкой: cmd(метод, параметры) и on(событие)
function browser(dir, on = () => {}) {
  fs.mkdirSync(dir, { recursive: true });
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--window-size=1280,720', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const close = () => { process.off('exit', close); proc.kill(); };
  process.on('exit', close);
  return new Promise((resolve, reject) => {
    const fail = e => { clearTimeout(t); close(); reject(e instanceof Error ? e : new Error('Chrome не запустился')); };
    const t = setTimeout(fail, 20000); let log = '';
    proc.on('error', fail); proc.on('exit', fail);
    proc.stderr.on('data', d => {
      if (log === null) return;
      const m = /DevTools listening on (ws:\S+)/.exec(log += d); if (!m) return;
      log = null;
      const ws = new WebSocket(m[1]), wait = new Map(); let id = 0, sessionId;
      const cmd = (method, params = {}) => new Promise((ok, no) => { wait.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
      ws.onerror = fail;
      ws.onclose = () => { for (const [, no] of wait.values()) no(new Error('Chrome закрылся')); wait.clear(); };
      ws.onmessage = e => {
        const r = JSON.parse(e.data), w = wait.get(r.id);
        if (w) { wait.delete(r.id); r.error ? w[1](new Error(r.error.message)) : w[0](r.result); } else if (r.method) on(r.method, r.params, cmd);
      };
      ws.onopen = async () => {
        try {
          const { targetId } = await cmd('Target.createTarget', { url: 'about:blank' });
          ({ sessionId } = await cmd('Target.attachToTarget', { targetId, flatten: true }));
          await cmd('Page.enable');
          clearTimeout(t); resolve({ cmd, close, proc, js: async expression => (await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value });
        } catch (e) { fail(e); }
      };
    });
  });
}

// Слайды: по картинке на каждый, пересобираются, только если файл презентации изменился
let building = null;
function slides(src, dataDir) {
  const dir = path.join(dataDir, 'slides'), info = path.join(dir, 'info.json');
  const stamp = String(fs.statSync(src).mtimeMs);
  try { const i = JSON.parse(fs.readFileSync(info, 'utf8')); if (i.stamp === stamp) return Promise.resolve({ dir, ...i }); } catch {}
  return building ||= (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const b = await browser(path.join(dataDir, 'chrome-slides'));
    try {
      await b.cmd('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
      await b.cmd('Page.navigate', { url: require('url').pathToFileURL(src).href });
      for (let i = 0; i < 100 && !(await b.js(`document.readyState==='complete'&&!!document.querySelector('#stage section')`)); i++) await sleep(100);
      await b.js(`Promise.race([document.fonts.ready.then(()=>1),new Promise(r=>setTimeout(r,8000))])`);
      const count = await b.js(`document.getElementById('hint').style.display='none',document.querySelectorAll('#stage section').length`);
      for (let i = 0; i < count; i++) {
        await b.js(`show(${i});Promise.all([...document.querySelectorAll('section.on img')].map(x=>x.decode().catch(()=>0))).then(()=>{document.getAnimations().forEach(a=>{try{a.finish()}catch(e){}});return document.fonts.ready}).then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1)))))`);
        const { data } = await b.cmd('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
        fs.writeFileSync(path.join(dir, `${i + 1}.jpg`), Buffer.from(data, 'base64'));
      }
      const m = /data:audio\/[\w.+-]+;base64,([A-Za-z0-9+/=]+)/.exec(fs.readFileSync(src, 'utf8'));
      if (m) fs.writeFileSync(path.join(dir, 'music.m4a'), Buffer.from(m[1], 'base64'));
      const i = { stamp, count, music: !!m };
      fs.writeFileSync(info, JSON.stringify(i));
      return { dir, ...i };
    } finally { b.close(); }
  })().finally(() => { building = null; });
}

// Живой экран игры по кускам: слабый телевизор не успевает разбирать полные кадры, поэтому шлём только то, что изменилось.
// s Дед Мороз, m вопрос, t часы, c карточки игроков: x, y, ширина, высота на экране 1280 на 720
const PARTS = { s: [0, 150, 394, 462], m: [394, 0, 886, 612], t: [0, 0, 394, 150], c: [0, 612, 1280, 108] };
const CALM = '.flake{display:none!important} #rays,.bulb{animation:none!important}'; // снег, лучи и гирлянда меняют сразу весь экран, для телевизора это дорого
let live = null, asked = 0, hot = 0, idle = () => false, changed = () => {};
const pics = {}, seen = new Map(), waiting = new Set(), beats = [];
const nudge = () => { hot = Date.now() + 1300; }; // в игре что-то произошло: вопрос и счёт обновляем каждый кадр
const wake = () => { for (const w of [...waiting]) w(); };
async function snap(b, part) {
  const [x, y, width, height] = PARTS[part];
  const { data } = await b.cmd('Page.captureScreenshot', { format: 'jpeg', quality: part === 's' ? 62 : 74, optimizeForSpeed: true, clip: { x, y, width, height, scale: 1 } });
  const buf = Buffer.from(data, 'base64'), old = pics[part];
  if (old && old.buf.equals(buf)) return;
  pics[part] = { buf, ver: (old ? old.ver : Date.now() % 1e6) + 1 };
  if (part === 't' || part === 'c') changed(); else wake();
}
function startLive(url, dataDir) {
  if (live) return;
  const me = live = { b: null };
  const stop = () => { if (live === me) live = null; if (me.b) me.b.close(); };
  (async () => {
    const b = me.b = await browser(path.join(dataDir, 'chrome-game'));
    b.proc.on('exit', stop);
    await b.cmd('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await b.cmd('Page.navigate', { url });
    for (let i = 0; i < 100 && !(await b.js(`document.readyState==='complete'&&!!document.getElementById('off')`)); i++) await sleep(100);
    // звук здесь не слышен, но губы двигаются в такт
    await b.js(`initAudio(); ready = true; document.getElementById('off').remove(); if (S) { prev = S; tune(); } document.head.insertAdjacentHTML('beforeend', ${JSON.stringify(`<style>${CALM}</style>`)}); 1`);
    for (let n = 0; live === me; n++) {
      if (Date.now() - asked > 60000) break; // никто не смотрит
      if (idle()) { await sleep(60); continue; }
      const t = Date.now(), busy = t < hot;
      await snap(b, 's');
      if (busy || n % 4 === 0) await snap(b, 'm');
      if (n % (busy ? 4 : 12) === 1) { await snap(b, 'c'); await snap(b, 't'); }
      await sleep(Math.max(5, 60 - (Date.now() - t)));
    }
    stop();
  })().catch(e => { if (live === me) console.error('Экран для телевизора остановился:', e.message); stop(); });
}
const touch = (url, dataDir) => { asked = Date.now(); startLive(url, dataDir); };
// Кусок s или m: ответ приходит, как только он новее того, что телевизор уже видел
function frame(req, res, id, part) {
  let done = false, late = false; const key = `${id}-${part}`;
  if (part === 's') { beats.push(Date.now()); while (beats.length > 300) beats.shift(); }
  const send = () => {
    const p = pics[part];
    if (done || (!late && (!p || idle() || seen.get(key) === p.ver))) return;
    done = true; waiting.delete(send); clearTimeout(t);
    if (!p) { res.writeHead(503); return res.end(); }
    seen.delete(key); seen.set(key, p.ver); if (seen.size > 40) seen.delete(seen.keys().next().value);
    picture(res, p.buf);
  };
  const t = setTimeout(() => { late = true; send(); }, 5000);
  waiting.add(send); req.on('close', () => { done = true; waiting.delete(send); clearTimeout(t); });
  send();
}
const picture = (res, buf) => { if (!buf) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'Content-Length': buf.length }); res.end(buf); };
const pic = (res, part) => picture(res, pics[part] && pics[part].buf);
const version = part => (pics[part] ? pics[part].ver : 0);
const fps = () => Math.round(beats.filter(t => Date.now() - t < 5000).length / 5); // сколько кадров в секунду успевает телевизор
const setup = o => { idle = o.idle; changed = o.changed; };

// Страница для телевизора работает в браузерах десятилетней давности. Что на ней показывать, решает пульт на Mac.
const tvPage = () => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Экран телевизора</title><meta name="viewport" content="width=device-width">
<style>html,body{margin:0;padding:0;background:#000}img{position:fixed;left:0;top:0;border:0;-webkit-user-select:none}#m{position:fixed;left:0;top:45%;width:100%;text-align:center;color:#fff;font:28px Arial,sans-serif}
#f{position:fixed;right:24px;top:24px;z-index:9;padding:18px 28px;background:#ffcf4a;color:#1c2340;font:bold 26px Arial,sans-serif;border-radius:12px;cursor:pointer;-webkit-user-select:none}</style></head>
<body><div id="m">Загружаю…</div><div id="f">Включить звук и весь экран</div><script>
var P=${JSON.stringify(PARTS)},box={},id=Math.random().toString(36).slice(2),q=0,Z=1,L=0,O=0;
function el(z){var e=document.createElement('img');e.style.zIndex=z;document.body.appendChild(e);return e}
box.s=[el(1),el(2)];box.m=[el(1),el(2)];box.t=[el(1)];box.c=[el(1)];var deck=[el(5),el(5)],dk=0;deck[0].style.display=deck[1].style.display='none';
function put(e,x,y,w,h){var a=Math.round(L+x*Z),b=Math.round(O+y*Z);e.style.left=a+'px';e.style.top=b+'px';e.style.width=Math.round(L+(x+w)*Z)-a+'px';e.style.height=Math.round(O+(y+h)*Z)-b+'px'}
function fit(){var W=window.innerWidth,H=window.innerHeight,p,i;Z=Math.min(W/1280,H/720);L=(W-1280*Z)/2;O=(H-720*Z)/2;document.body.style.height=(H+300)+'px';
for(p in box)for(i=0;i<box[p].length;i++)put(box[p][i],P[p][0],P[p][1],P[p][2],P[p][3]);put(deck[0],0,0,1280,720);put(deck[1],0,0,1280,720)}
function hide(){window.scrollTo(0,1)} // в старых браузерах прокрутка прячет адресную строку
function isFull(){return !!(document.fullscreenElement||document.webkitFullscreenElement||document.webkitCurrentFullScreenElement||document.webkitIsFullScreen)}
function full(){var d=document.documentElement,f=d.requestFullscreen||d.webkitRequestFullscreen||d.webkitRequestFullScreen||d.mozRequestFullScreen;hide();if(f&&!isFull()){try{var p=f.call(d);if(p&&p['catch'])p['catch'](function(){})}catch(e){}}}
var btn=document.getElementById('f'),bt,heard=false;
function button(ms){btn.style.display=isFull()&&heard?'none':'block';clearTimeout(bt);if(heard)bt=setTimeout(function(){btn.style.display='none'},ms)}
btn.onclick=function(e){if(e.stopPropagation)e.stopPropagation();var h=window.innerHeight;unlock();full();
setTimeout(function(){var ok=isFull()||window.innerHeight>h+20;btn.innerHTML=!heard?'Звук не включился, нажмите ещё раз':ok?'На весь экран':'Звук есть, а полный экран этот браузер не умеет';button(ok?0:6000);if(heard&&!ok)setTimeout(function(){btn.innerHTML='На весь экран'},6200)},1500)};
document.onmousemove=function(){if(btn.style.display==='none')button(5000)};
document.addEventListener('fullscreenchange',function(){button(isFull()?0:5000)},false);document.addEventListener('webkitfullscreenchange',function(){button(isFull()?0:5000)},false);
button(20000);
function tell(d){new Image().src='/t/do?d='+d+'&q='+(+new Date())}
function loop(p){var k=0,t;function next(){var e=box[p][k];clearTimeout(t);t=setTimeout(next,12000);
e.onload=function(){clearTimeout(t);document.getElementById('m').style.display='none';e.style.zIndex=2;box[p][1-k].style.zIndex=1;k=1-k;t=setTimeout(next,p==='s'?12:40)};
e.onerror=function(){clearTimeout(t);t=setTimeout(next,1000)};e.src='/t/frame?p='+p+'&c='+id+'&q='+(++q)}next()}
var vt=-1,vc=-1,dn='',ahead;
function rare(p,v){var e=box[p][0],n=new Image();n.onload=function(){e.src=n.src};n.src='/t/pic?p='+p+'&v='+v+'&c='+id}
function look(s){if(s.t!==vt){vt=s.t;if(vt)rare('t',vt)}if(s.c!==vc){vc=s.c;if(vc)rare('c',vc)}
if(s.deck===dn)return;dn=s.deck;if(!dn){deck[0].style.display=deck[1].style.display='none';return}
var e=deck[dk],o=deck[1-dk],me=dn;dk=1-dk;e.onload=function(){if(me!==dn)return;document.getElementById('m').style.display='none';e.style.display='block';e.style.zIndex=6;o.style.zIndex=5;if(s.next){ahead=new Image();ahead.src='/p/'+s.next}};e.src='/p/'+dn}
window.onresize=fit;fit();setTimeout(hide,500);
document.onclick=function(e){if(!heard)unlock();button(5000);tell(e.clientX<window.innerWidth/4?'prev':'next')};
document.onkeydown=function(e){var c=e.keyCode,d=c===49||c===97?'slides':c===50||c===98?'game':c===13||c===32||c===34||c===39||c===40||c===23?'next':c===33||c===37||c===38?'prev':'';if(!d)return;if(!heard)unlock();full();tell(d);if(e.preventDefault)e.preventDefault()};
loop('s');loop('m');
/* Звук. Старый браузер разрешает его только после нажатия, поэтому три проигрывателя заводятся тишиной прямо в нажатии. */
var M=new Audio(),V=new Audio(),F=new Audio(),st=null,want='',songs=['jingle','elochka','halls','wish'],song=0,talk=false,first=true,lastSay=0,lastFx=0,talkT;
function go(a){try{var p=a.play();if(p&&p['catch'])p['catch'](function(){})}catch(e){}}
function file(n){return '/t/a/'+n+'.mp3'}
function unlock(){var all=[M,V,F],i;for(i=0;i<3;i++){all[i].src=file('fx-silence');go(all[i])}want='';F.addEventListener('playing',ok,false);F.addEventListener('ended',ok,false)}
function ok(){F.removeEventListener('playing',ok,false);F.removeEventListener('ended',ok,false);if(heard)return;heard=true;btn.innerHTML='На весь экран';tell('ear');button(5000)}
function level(){if(!st)return 0;var v=talk?(st.party?0.2:0.16):st.low?0.18:st.party?0.6:0.45;return Math.min(1,v*st.vol)}
setInterval(function(){var d=level()-M.volume;if(Math.abs(d)>.005)try{M.volume=Math.max(0,Math.min(1,M.volume+(d<0?Math.max(d,-.09):Math.min(d,.03))))}catch(e){}},60);
function music(){if(!heard||!st)return;var w=st.music;if(w===want)return;want=w;if(!w){M.pause();return}M.loop=w!=='songs';M.src=file(w==='songs'?'music-'+songs[song%4]:w);go(M)}
M.addEventListener('ended',function(){if(want==='songs'){song++;want='';setTimeout(music,600)}},false);
function hush(){talk=false;clearTimeout(talkT)}
V.addEventListener('ended',hush,false);V.addEventListener('error',hush,false);
function apply(s){var old=st;st=s;look(s);
if(first||!heard||!s.on){lastSay=s.say.seq;lastFx=s.fx.seq;first=false}
if(old&&old.on&&!s.on){V.pause();hush()}
music();
if(s.fx.seq>lastFx){lastFx=s.fx.seq;if(s.fx.name){F.src=file('fx-'+s.fx.name);F.volume=.6;go(F)}}
if(s.say.seq>lastSay){lastSay=s.say.seq;if(s.say.url){V.src='/t/a/'+s.say.url;V.volume=1;talk=true;clearTimeout(talkT);talkT=setTimeout(hush,30000);go(V)}else{V.pause();hush()}}}
var lone=true;function listen(){var x=new XMLHttpRequest(),over=false;function again(ms){if(over)return;over=true;setTimeout(listen,ms)}
x.open('GET','/t/sound?c='+id+(lone?'&f=1':'')+'&q='+(+new Date()),true);lone=false;x.timeout=12000;
x.onreadystatechange=function(){if(x.readyState!==4)return;if(x.status===200){try{apply(JSON.parse(x.responseText))}catch(e){}again(10)}else{lone=true;again(1000)}};
x.ontimeout=function(){lone=true;again(500)};x.send()}
listen();
</script></body></html>`;
module.exports = { browser, ready, isOld, slides, frame, pic, touch, version, nudge, fps, setup, tvPage };
