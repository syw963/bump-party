// BUMP PARTY 서버: 줄어드는 원판 위에서 범퍼카로 서로 밀어내기. 컴퓨터는 큰 화면(서버 · 판정), 폰은 조작기.
// - 메인 화면(이 컴퓨터): http://localhost:PORT/host
// - 폰: http://<컴퓨터 주소>:PORT/  (터치만 쓰니까 카트 · 펜싱 터치 모드처럼 웹소켓으로 주고받음)
// - 판정은 전부 서버가 함. 폰은 스틱 방향과 '돌진을 눌렀다'만 보냄. 규칙 · 물리 숫자는 sim.js에 모여 있어요.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const { WebSocketServer } = require('ws');
const qrcode = require('qrcode-generator');
const S = require('./sim.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
let port = Number(process.env.PORT) || 3004;
const MAX_PLAYERS = 8;
const TICK_MS = 1000 / 60;
const OVER_S = 6;           // 승자를 보여 주는 시간. 그 뒤 대기실로
const GONE_MS = 30000;      // 끊긴 폰을 이만큼 기다렸다가 뺌

const COLORS = ['#2f8bff', '#ff3d5a', '#3ddc5b', '#ffc21a', '#b05cff', '#ff8a1a', '#1fd6c8', '#ff5cc8'];

// ---------- 허브(party-hub) ----------
// 허브로 켜지면 HUB_URL이 넘어옴. 로그인은 허브에서 하고, 여기는 폰이 가져온 표(token)를 허브에 물어 누구인지 앎.
const HUB_URL = process.env.HUB_URL || null, HUB_PORT = Number(process.env.HUB_PORT) || 0, HUB_DIR = process.env.HUB_DIR || null;
function hubWho(token, cb) {
  if (!HUB_URL || typeof token !== 'string' || token.length < 10 || token.length > 100) return cb(null);
  let done = false; const fin = (v) => { if (!done) { done = true; cb(v); } };
  const req = http.get(HUB_URL + '/api/who?t=' + encodeURIComponent(token), (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => { try { const j = JSON.parse(b); fin(typeof j.id === 'string' ? j.id : null); } catch { fin(null); } }); });
  req.on('error', () => fin(null)); req.setTimeout(3000, () => { req.destroy(); fin(null); });
}

// ---------- 네트워크 주소 ----------
const isV4 = (a) => a.family === 'IPv4' || a.family === 4;
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces() || {})) for (const a of list || []) if (isV4(a) && !a.internal && !a.address.startsWith('169.254.')) out.push({ name, address: a.address });
  const rank = (n) => (n === 'en0' ? 0 : /^en\d+$/.test(n) ? 1 : /^(eth|wl)/.test(n) ? 2 : 3);
  return out.sort((a, b) => rank(a.name) - rank(b.name));
}
function joinUrl() {
  const lan = lanAddresses();
  return `http://${process.env.HOST_IP || (lan[0] && lan[0].address) || 'localhost'}:${HUB_PORT || port}/`; // (허브로 켰으면 QR은 허브 주소)
}
function isLocal(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (!a) return false;
  if (a === '127.0.0.1' || a === '::1') return true;
  for (const list of Object.values(os.networkInterfaces() || {})) for (const i of list || []) if (i.address === a) return true;
  return false;
}

// ---------- 사람 · 봇 ----------
// 사람도 봇도 참가자 목록에 똑같이 들어가요 (봇은 연결만 없음). 참가자 id = 판 위의 차 id.
const players = new Map(); // key(폰이 만든 비밀 값) → { key, id, name, color, ws, up, acct, bot, lostAt }
const world = S.createWorld();
const settings = { bots: 0 };
const hosts = new Set();
let nextId = 1, botSeq = 0;
let lastResult = null;      // 직전 라운드 결과 (대기실에서 보여 줌)
const byId = (id) => { for (const p of players.values()) if (p.id === id) return p; return null; };
const cleanName = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
const validKey = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(k);
const humans = () => { let n = 0; for (const p of players.values()) if (!p.bot) n++; return n; };
function freeColor() { const used = new Set([...players.values()].map((p) => p.color)); return COLORS.find((c) => !used.has(c)) || COLORS[nextId % COLORS.length]; }
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }

// 봇 수 맞추기 (대기실에서만). 사람이 들어와 자리가 모자라면 봇이 빠져요.
function syncBots() {
  if (world.mode !== 'lobby') return;
  const bots = [...players.values()].filter((p) => p.bot);
  const want = Math.max(0, Math.min(settings.bots, MAX_PLAYERS - humans()));
  while (bots.length > want) { const b = bots.pop(); players.delete(b.key); S.removeCar(world, b.id); }
  while (bots.length < want) {
    const id = nextId++; botSeq++;
    const b = { key: 'bot:' + id, id, name: '봇 ' + botSeq, color: freeColor(), ws: null, up: true, acct: null, bot: true, lostAt: 0 };
    players.set(b.key, b); bots.push(b);
    S.addCar(world, id, { bot: 'normal' });
  }
  if (!bots.length) botSeq = 0;
}
function dropPlayer(p) {
  players.delete(p.key); S.removeCar(world, p.id);
  if (p.ws) { p.ws.player = null; send(p.ws, { t: 'you', id: null }); }
  syncBots(); pushAll();
}

// ---------- 진행 ----------
let lastReal = Date.now(), acc = 0;
function tick() {
  const now = Date.now();
  acc += Math.min(0.1, (now - lastReal) / 1000); lastReal = now;
  while (acc >= S.P.H) { acc -= S.P.H; S.step(world); }
  if (world.ev.length) { events(world.ev); world.ev.length = 0; }
  if (world.mode === 'over' && world.overT >= OVER_S) backToLobby();
  hostFrame();
  for (const p of players.values()) if (p.ws) phoneState(p);
}
setInterval(tick, TICK_MS);

function backToLobby() {
  for (const p of [...players.values()]) if (!p.bot && !p.up && Date.now() - p.lostAt > GONE_MS) { players.delete(p.key); S.removeCar(world, p.id); }
  S.toLobby(world); syncBots(); pushAll();
}
function startRound() {
  if (world.mode !== 'lobby' || world.cars.length < 2) return;
  lastResult = null;
  S.startRound(world);
  console.log(`  라운드 시작: ${world.cars.length}명 (원판 ${world.R}m)`);
  pushAll();
}
// 판에서 일어난 일을 큰 화면(연출 · 소리)과 해당 폰(번쩍임)에 알림
function events(list) {
  const out = [];
  for (const e of list) {
    out.push(e);
    if (e.k === 'hit') { for (const id of [e.a, e.b]) { const p = byId(id); if (p && p.ws && e.pow >= 2) send(p.ws, { t: 'fx', k: 'hit', pow: e.pow, dash: e.dash }); } }
    else if (e.k === 'dash') { const p = byId(e.id); if (p && p.ws) send(p.ws, { t: 'fx', k: 'dash', cd: S.P.DASH_CD }); }
    else if (e.k === 'fall') { const p = byId(e.id); if (p && p.ws) send(p.ws, { t: 'fx', k: 'fall' }); }
    else if (e.k === 'over') {
      const w = byId(e.winner);
      lastResult = { winner: w ? w.name : null, color: w ? w.color : null, draw: e.draw, rows: world.cars.filter((c) => c.place > 0).sort((a, b) => a.place - b.place).map((c) => { const p = byId(c.id), by = byId(c.by); return { id: c.id, name: p ? p.name : '?', color: p ? p.color : '#888', place: c.place, kos: c.kos, by: by ? by.name : null }; }) };
      console.log(`  라운드 끝: ${w ? w.name : '?'} 승 (${Math.round(world.t)}초)`);
      pushAll();
    } else if (e.k === 'go') pushAll();
  }
  if (out.length && hosts.size) { const s = JSON.stringify({ t: 'ev', e: out }); for (const ws of hosts) send(ws, s); }
}

// ---------- 화면에 보낼 것 ----------
const r2 = (v) => Math.round(v * 100) / 100;
// 차 한 대: [id, x, z, 방향, 높이, 상태, 돌진 대기(0~1)]. 상태: 1 살아 있음, 2 떨어지는 중, 4 돌진 중, 8 휘청, 16 다음 판 대기
function carOut(c) { return [c.id, r2(c.x), r2(c.z), r2(c.yaw), r2(c.y), (c.alive ? 1 : 0) | (c.falling ? 2 : 0) | (c.dashT > 0 ? 4 : 0) | (c.stag > 0 ? 8 : 0) | (c.wait ? 16 : 0), r2(Math.max(0, c.cd) / S.P.DASH_CD)]; }
function hostFrame() { // 매 틱 (큰 화면은 같은 컴퓨터라 부담 없음)
  if (!hosts.size) return;
  const s = JSON.stringify({ t: 'f', m: world.mode, T: r2(world.t), R: r2(world.R), ring: world.ring, nR: r2(world.nextR), w: r2(world.warn), d: r2(world.toDrop), fin: world.final, c: world.cars.map(carOut) });
  for (const ws of hosts) send(ws, s);
}
function hostState() {
  return { t: 'state', mode: world.mode, bots: settings.bots, max: MAX_PLAYERS, url: joinUrl(), rings: S.RINGS, last: lastResult,
    players: [...players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, bot: !!p.bot, up: !!p.up, acct: p.acct })) };
}
let pushTimer = null;
function pushAll() { // 참가자 · 단계가 바뀌었을 때 (모아서)
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; const s = JSON.stringify(hostState()); for (const ws of hosts) send(ws, s); }, 30);
}
// 폰: 바뀐 게 있을 때만 보냄
function phoneState(p) {
  const c = S.getCar(world, p.id); if (!c) return;
  let alive = 0; for (const o of world.cars) if (o.alive) alive++;
  const by = byId(c.by), win = byId(world.winner);
  const danger = world.mode === 'play' && c.alive && Math.hypot(c.x, c.z) > S.safeR(world) - 0.3;
  const m = { t: 'me', mode: world.mode, alive: c.alive || (world.mode === 'lobby'), wait: c.wait, n: alive, total: world.mode === 'lobby' ? world.cars.length : world.n0,
    place: c.place, by: by ? by.name : null, kos: c.kos, danger, winner: world.mode === 'over' && win ? win.name : null, won: world.mode === 'over' && c.place === 1 };
  const s = JSON.stringify(m);
  if (s !== p.lastSent) { p.lastSent = s; send(p.ws, s); }
}

// ---------- 메시지 ----------
function onHost(ws, m) {
  if (m.t === 'start') return startRound();
  if (m.t === 'stop') { if (world.mode !== 'lobby') { lastResult = null; backToLobby(); } return; }
  if (m.t === 'bots') { if (Number.isInteger(m.n) && m.n >= 0 && m.n < MAX_PLAYERS) { settings.bots = m.n; syncBots(); pushAll(); } return; }
  if (m.t === 'kick') { const p = byId(m.id); if (p && !p.bot && !p.up) dropPlayer(p); }
}
function onPhone(ws, m) {
  if (m.t === 'auth' && HUB_URL) return hubWho(m.hub, (id) => { ws.acct = id || null; if (ws.player) ws.player.acct = ws.acct; send(ws, { t: 'acct', ok: !!id, id: id || null }); pushAll(); });
  if (m.t === 'hello') {
    const p = validKey(m.key) ? players.get(m.key) : null;
    if (p && !p.bot) attach(ws, p); else send(ws, { t: 'you', id: null, full: humans() >= MAX_PLAYERS });
    return;
  }
  if (m.t === 'join') {
    if (!validKey(m.key) || m.key.startsWith('bot')) return;
    const name = cleanName(m.name);
    if (!name) return send(ws, { t: 'error', code: 'bad_name' });
    let p = players.get(m.key);
    if (!p) {
      if (humans() >= MAX_PLAYERS) return send(ws, { t: 'error', code: 'full' });
      if (ws.acct) for (const q of players.values()) if (q.acct === ws.acct && q.up) return send(ws, { t: 'error', code: 'acct_in_use' });
      p = { key: m.key, id: nextId++, name, color: freeColor(), ws: null, up: false, acct: ws.acct || null, bot: false, lostAt: 0 };
      players.set(m.key, p);
      syncBots();                 // (대기실이면 자리가 모자랄 때 봇이 빠짐)
      S.addCar(world, p.id);      // 라운드 중이면 다음 판부터
      console.log(`  + ${name}`);
    } else p.name = name;
    attach(ws, p); return;
  }
  const p = ws.player; if (!p) return;
  const c = S.getCar(world, p.id);
  if (m.t === 'in') { if (c) { const x = Number(m.x), z = Number(m.z); c.ix = isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0; c.iz = isFinite(z) ? Math.max(-1, Math.min(1, z)) : 0; } return; }
  if (m.t === 'dash') { if (c && c.alive) c.wantDash = true; return; }
  if (m.t === 'leave') { console.log(`  - ${p.name}`); dropPlayer(p); }
}
function attach(ws, p) {
  if (p.ws && p.ws !== ws) { p.ws.player = null; try { p.ws.close(); } catch { /* 무시 */ } }
  p.ws = ws; p.up = true; p.lastSent = ''; ws.player = p;
  if (ws.acct) p.acct = ws.acct;
  send(ws, { t: 'you', id: p.id, name: p.name, color: p.color, cd: S.P.DASH_CD });
  pushAll();
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  if (p.includes('\0')) { res.writeHead(400); return res.end(); }
  if (p === '/') return sendFile(res, path.join(PUBLIC_DIR, 'play.html'));
  if (p === '/host') {
    if (!isLocal(req.socket.remoteAddress)) { res.writeHead(302, { Location: '/' }); return res.end(); }
    return sendFile(res, path.join(PUBLIC_DIR, 'host.html'));
  }
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (p === '/hub.js') { // 허브 연결 스크립트 (허브 없이 켰으면 window.HUB = null)
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
    if (!HUB_URL) return res.end('window.HUB = null;');
    let boot = ''; try { boot = fs.readFileSync(path.join(HUB_DIR || '', 'public', 'hubboot.js'), 'utf8'); } catch { /* 허브 파일을 못 찾음 */ }
    return res.end('window.HUB_CFG = ' + JSON.stringify({ port: HUB_PORT, game: process.env.HUB_GAME || 'bump' }) + ';\n' + (boot || 'window.HUB = null;'));
  }
  if (p === '/qr.svg') {
    const qr = qrcode(0, 'M'); qr.addData(joinUrl()); qr.make();
    res.writeHead(200, { 'Content-Type': TYPES['.svg'], 'Cache-Control': 'no-store' });
    return res.end(qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true }));
  }
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  sendFile(res, file);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
wss.on('error', () => {});
wss.on('connection', (ws, req) => {
  ws.local = isLocal(req.socket.remoteAddress); ws.isAlive = true; ws.player = null; ws.role = null; ws.acct = null;
  try { req.socket.setNoDelay(true); } catch { /* 무시 */ }
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'host') { if (!ws.local) return send(ws, { t: 'error', code: 'host_local_only' }); ws.role = 'host'; hosts.add(ws); send(ws, hostState()); return; }
    if (ws.role === 'host') return onHost(ws, m);
    onPhone(ws, m);
  });
  ws.on('close', () => {
    hosts.delete(ws);
    const p = ws.player;
    if (!p || p.ws !== ws) return;
    p.ws = null; p.up = false; p.lostAt = Date.now();
    const c = S.getCar(world, p.id); if (c) { c.ix = c.iz = 0; } // (차는 그 자리에 서 있고, 밀리면 밀림)
    setTimeout(() => { // 대기실에서 계속 끊겨 있으면 뺌 (라운드 중이면 라운드가 끝날 때)
      if (p.up || players.get(p.key) !== p || world.mode !== 'lobby') return;
      console.log(`  - ${p.name} (연결 끊김)`); dropPlayer(p);
    }, GONE_MS);
    pushAll();
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; try { ws.ping(); } catch { /* 무시 */ } } }, 5000).unref();

// ---------- 시작 ----------
let tries = 0;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && tries < 10) { tries++; port++; server.listen(port, '0.0.0.0'); }
  else { console.error('서버를 켤 수 없어요:', err.message); process.exit(1); }
});
server.on('listening', () => {
  const hostUrl = `http://localhost:${port}/host`;
  console.log('');
  console.log('  BUMP PARTY 서버가 켜졌어요');
  console.log('');
  console.log(`  메인 화면 (이 컴퓨터) : ${hostUrl}`);
  console.log(`  폰 접속 주소          : ${joinUrl()}`);
  if (!lanAddresses().length) console.log('  ! 와이파이 주소를 찾지 못했어요. 와이파이에 연결돼 있는지 확인해 주세요.');
  console.log('  끄려면 Ctrl + C');
  console.log('');
  if (process.platform === 'darwin' && !process.env.NO_OPEN) exec(`open "${hostUrl}"`);
});
server.listen(port, '0.0.0.0');
