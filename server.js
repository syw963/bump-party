// BUMP PARTY 서버: 줄어드는 원판 위에서 범퍼카로 서로 밀어내기. 컴퓨터는 큰 화면(서버 · 판정), 폰은 조작기.
// - 메인 화면(이 컴퓨터): http://localhost:PORT/host
// - 폰: http://<컴퓨터 주소>:PORT/  (터치만 쓰니까 카트 · 펜싱 터치 모드처럼 웹소켓으로 주고받음)
// - 판정은 전부 서버가 함. 폰은 스틱 방향과 '돌진을 눌렀다'만 보냄. 규칙 · 물리 숫자는 sim.js에 모여 있어요.
// - 스틱은 빠른 길(허브의 link/server.js)로 계속 되풀이해 보냄: 하나가 사라져도 0.03초 뒤 새 값이 옴. 나머지(참가 · 돌진 · 상태)는 웹소켓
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
const OVER_MS = 3500;       // 라운드 승자를 보여 주는 시간
const BOARD_MS = 5500;      // 라운드 사이 점수판
const FINAL_MS = 14000;     // 최종 결과. 그 뒤 대기실로
const SLOW_MS = 1000, SLOW_K = 0.3; // 마지막 밀어내기는 이만큼 느린 화면으로
const GONE_MS = 30000;      // 끊긴 폰을 이만큼 기다렸다가 뺌
// 점수: 나보다 먼저 떨어진 사람 수 + 라운드 1등 3점 + 밀어낸 사람 한 명에 2점
const PTS_WIN = 3, PTS_KO = 2;
const LEVELS = ['easy', 'normal', 'hard'], ROUNDS = [3, 5, 7];
// 팀전: 끝까지 남은 팀이 그 라운드를 이겨요(1승). 정해 둔 라운드 안에서 가장 많이 이긴 팀이 우승이고, 승부가 정해지면 거기서 끝나요 (5라운드면 먼저 3승).
const TEAM_NS = [0, 2, 3, 4]; // 0 = 개인전

// ---------- 기록 (허브 계정별) ----------
// 허브로 들어온 사람만 계정 아이디로 쌓임 (손님 · 봇은 안 쌓임). 사람이 둘 이상인 경기를 끝까지 했을 때만 셈.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const REC_FILE = path.join(DATA_DIR, 'records.json');
let records = {};
try { const v = JSON.parse(fs.readFileSync(REC_FILE, 'utf8')); if (v && typeof v === 'object') records = v; } catch { /* 처음 */ }
let recTimer = null;
function saveRecords() {
  clearTimeout(recTimer);
  recTimer = setTimeout(() => {
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(REC_FILE + '.tmp', JSON.stringify(records, null, 1)); fs.renameSync(REC_FILE + '.tmp', REC_FILE); }
    catch (e) { console.log('  기록 저장 실패: ' + e.message); }
  }, 300);
}
const okAcct = (id) => typeof id === 'string' && id && id !== '__proto__' && id !== 'constructor';
function rec(acct) { // games 경기 수 · wins 우승 · kos 밀어낸 사람 · rw 라운드 1등 · best 한 경기 최고 점수
  if (!okAcct(acct)) return null;
  if (!Object.prototype.hasOwnProperty.call(records, acct)) records[acct] = { games: 0, wins: 0, kos: 0, rw: 0, best: 0 };
  return records[acct];
}
const recOut = (acct) => { const r = okAcct(acct) && Object.prototype.hasOwnProperty.call(records, acct) ? records[acct] : null; return r ? { games: r.games, wins: r.wins, kos: r.kos } : null; };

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

// ---------- 폰과 잇는 길 ----------
// 빠른 길은 허브 폴더에 있는 것을 같이 씀. 허브 없이 켰으면(LINK = null) 전부 웹소켓으로.
const LINK = (() => { try { return require(path.join(HUB_DIR, 'link', 'server.js')); } catch { return null; } })();
function fast(ws, text) { // 새것이 오면 옛것은 쓸모없는 소식 (밀려 있으면 안 보냄)
  if (LINK) return LINK.fast(ws, text);
  if (!ws || ws.readyState !== 1 || ws.bufferedAmount > 4096) return false;
  ws.send(text); return true;
}
const IN_MS = Math.max(15, Math.min(60, Number(process.env.NET_MS) || 33)); // 폰이 스틱을 보내는 간격 (가만히 밀고 있으면 이 두 배)
const SILENT_MS = 250;    // 몰던 폰이 이만큼 조용하면 브레이크 (가만히 밀고 있어도 0.066초마다 오므로, 이만큼 조용하면 끊긴 것)
const SILENT_OUT = 800;   // 다른 네트워크에서 멀리 돌아오는 폰은 한 번 사라지면 0.3~0.6초쯤 멈춤
const SILENT_WS = 450;    // 빠른 길이 안 열린 폰은 이만큼 (웹소켓은 하나만 사라져도 다시 보내느라 0.2~0.3초쯤 멈춤: 그때마다 브레이크를 밟지 않게)
const DASH_LATE_MS = 300; // 누른 지 이만큼 넘어서 온 돌진은 버림 (뒤늦게 튀어 나가 떨어지지 않게)
const ECHO_MS = 200, ECHO = '{"t":"e"}'; // 스틱을 받고 있다는 답 (1초에 5번까지) → 폰이 '연결이 약해요'를 띄울지 정함
const clock = () => performance.now();
// 폰이 보낸 글의 n은 그 폰 화면이 열린 뒤로 지난 시간(ms). (받은 때 - n)이 가장 작았던 글이 안 밀리고 온 것이니, 그보다 더 걸린 만큼이 늦은 시간.
// 폰과 이 컴퓨터의 시계가 조금씩 어긋나므로 지난 4~8초 안에서만 견줌
function lateOf(ws, n, now) {
  const C = ws.clk || (ws.clk = { at: now, min: Infinity, old: Infinity });
  if (now - C.at > 4000) { C.old = C.min; C.min = Infinity; C.at = now; }
  const d = now - n; if (d < C.min) C.min = d;
  return d - Math.min(C.min, C.old);
}

// ---------- 네트워크 주소 ----------
const isV4 = (a) => a.family === 'IPv4' || a.family === 4;
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces() || {})) for (const a of list || []) if (isV4(a) && !a.internal && !a.address.startsWith('169.254.')) out.push({ name, address: a.address });
  // 맥이 인터넷 공유로 와이파이를 직접 만들면 폰들은 bridge100(보통 192.168.2.1) 쪽에 있음 → 맨 앞. (192.168.64부터는 가상 컴퓨터가 쓰는 자리라 뺌)
  // 아이폰을 USB로 꽂은 쪽(172.20.10.x)은 다른 폰이 닿을 수 없으니 뒤로. 단, en0이면 맥이 아이폰 핫스팟에 붙은 것이라 그대로
  const rank = ({ name: n, address: a }) => (/^bridge1\d\d$/.test(n) && /^192\.168\.([2-9]|[1-5]\d|6[0-3])\./.test(a) ? 0 : n === 'en0' ? 1 : a.startsWith('172.20.10.') ? 4 : /^en\d+$/.test(n) ? 2 : /^(eth|wl)/.test(n) ? 3 : 5);
  return out.sort((a, b) => rank(a) - rank(b));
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
const settings = { bots: 0, level: 'normal', rounds: 5, teams: 0 }; // teams: 팀 수 (0이면 개인전)
const hosts = new Set();
let nextId = 1, botSeq = 0;
let lastResult = null;      // 직전 경기 결과 (대기실에서 보여 줌)
let match = null;           // 진행 중인 경기: { round, rounds, phase: 'play' | 'board' | 'final', until, score: Map(id → 점수) }
let slowUntil = 0;
const byId = (id) => { for (const p of players.values()) if (p.id === id) return p; return null; };
const cleanName = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
const validKey = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(k);
const humans = () => { let n = 0; for (const p of players.values()) if (!p.bot) n++; return n; };
function freeColor() { const used = new Set([...players.values()].map((p) => p.color)); return COLORS.find((c) => !used.has(c)) || COLORS[nextId % COLORS.length]; }
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }

// ---------- 팀 ----------
// 팀전이면 화면에 보이는 색이 팀 색(같은 팀 안에서는 밝기만 다름)으로 바뀌어요. 개인전으로 돌아오면 원래 자기 색.
const colorOf = (p) => (world.teams && p.team >= 0 ? S.teamShade(p.team, p.shade) : p.color);
const carTeam = (p, t) => { p.team = t; p.lastSent = ''; const c = S.getCar(world, p.id); if (c) c.team = t; };
function putTeam(p, t) { // 팀에 넣고, 그 팀에서 아직 안 쓰는 밝기를 줌
  const used = new Set(); for (const q of players.values()) if (q !== p && q.team === t) used.add(q.shade);
  let k = 0; while (used.has(k)) k++;
  p.shade = k; carTeam(p, t);
}
function smallTeam() { const n = new Array(world.teams).fill(0); for (const p of players.values()) if (p.team >= 0 && p.team < n.length) n[p.team]++; return n.indexOf(Math.min(...n)); }
const teamsOnBoard = () => new Set(world.cars.map((c) => c.team)).size; // 차가 한 대라도 있는 팀 수
// 팀 맞추기: 사람은 고른 팀 그대로(아직 없으면 가장 적은 팀), 봇은 대기실에서는 매번 적은 팀부터 다시 채워서 균형을 맞춤
function syncTeams() {
  const n = world.teams = settings.teams, lobby = world.mode === 'lobby', all = [...players.values()];
  for (const p of all) if (!n || p.team >= n || (p.bot && lobby)) carTeam(p, -1);
  if (!n) return;
  for (const p of all) if (!p.bot && p.team < 0) putTeam(p, smallTeam());
  for (const p of all) if (p.bot && p.team < 0) putTeam(p, smallTeam());
}
function moveTeam(p) { // 다음 팀으로 옮김 (대기실에서만). 봇이 빈자리를 다시 채움
  if (world.mode !== 'lobby' || !world.teams || !p || p.bot) return;
  const t = (p.team + 1) % world.teams;
  for (const q of players.values()) if (q.bot || q === p) carTeam(q, -1);
  putTeam(p, t); syncTeams(); pushAll();
}
function shuffleTeams() { // 사람을 먼저 섞어서 고르게 나누고, 봇이 나머지를 채움
  if (world.mode !== 'lobby' || !world.teams) return;
  const all = [...players.values()], mix = (l) => l.sort(() => Math.random() - 0.5), rot = Math.floor(Math.random() * world.teams);
  for (const p of all) carTeam(p, -1);
  mix(all.filter((p) => !p.bot)).forEach((p, i) => putTeam(p, (i + rot) % world.teams));
  syncTeams(); pushAll();
}

// 봇 수 맞추기 (대기실에서만). 사람이 들어와 자리가 모자라면 봇이 빠져요.
function syncBots() {
  if (world.mode !== 'lobby') return;
  syncBotList(); syncTeams();
}
function syncBotList() {
  const bots = [...players.values()].filter((p) => p.bot);
  const want = Math.max(0, Math.min(settings.bots, MAX_PLAYERS - humans()));
  while (bots.length > want) { const b = bots.pop(); players.delete(b.key); S.removeCar(world, b.id); }
  while (bots.length < want) {
    const id = nextId++; botSeq++;
    const b = { key: 'bot:' + id, id, name: '봇 ' + botSeq, color: freeColor(), ws: null, up: true, acct: null, bot: true, lostAt: 0, team: -1, shade: 0 };
    players.set(b.key, b); bots.push(b);
    S.addCar(world, id, { bot: settings.level });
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
  const now = Date.now(), gap = now - lastReal;
  acc += Math.min(0.1, gap / 1000) * (now < slowUntil ? SLOW_K : 1); lastReal = now;
  const t = clock();
  for (const p of players.values()) if (p.ws && p.ws.inAt) {
    if (gap > 50) p.ws.inAt += gap; // 이 컴퓨터가 잠깐 멈췄던 시간은 폰이 조용했던 것으로 안 침 (그동안 온 스틱은 이 다음에 읽음)
    if (t - p.ws.inAt > (LINK && LINK.path(p.ws) === 'fast' ? SILENT_MS : p.ws.link && p.ws.link.out ? SILENT_OUT : SILENT_WS)) letGo(S.getCar(world, p.id));
  }
  while (acc >= S.P.H) { acc -= S.P.H; S.step(world); }
  if (world.ev.length) { events(world.ev); world.ev.length = 0; }
  if (match && world.mode === 'over' && now >= match.until) { // 승자 표시 → 점수판 → 다음 라운드 … → 최종 결과 → 대기실
    if (match.phase === 'play') {
      prune();
      const done = match.round >= match.rounds || (match.teams > 0 && S.teamDecided(match.tscore, match.rounds - match.round)); // 끝까지 했거나, 팀전 승부가 정해짐
      const last = done || world.cars.length < 2 || (match.teams > 0 && teamsOnBoard() < 2);
      match.phase = last ? 'final' : 'board'; match.until = now + (last ? FINAL_MS : BOARD_MS);
      if (last) finishMatch(done);
      pushAll();
    } else if (match.phase === 'board') {
      match.round++; match.phase = 'play'; match.until = Infinity;
      S.startRound(world);
      console.log(`  ${match.round}라운드 시작: ${world.cars.length}명 (원판 ${world.R}m)`);
      pushAll();
    } else backToLobby();
  }
  hostFrame();
  for (const p of players.values()) if (p.ws) phoneState(p);
}
setInterval(tick, TICK_MS);

// 오래 끊겨 있는 사람은 라운드 사이에 뺌
function prune() { for (const p of [...players.values()]) if (!p.bot && !p.up && Date.now() - p.lostAt > GONE_MS) { players.delete(p.key); S.removeCar(world, p.id); console.log(`  - ${p.name} (연결 끊김)`); } }
function backToLobby() {
  match = null; slowUntil = 0;
  prune();
  S.toLobby(world); syncBots(); pushAll();
}
function startMatch() {
  if (world.mode !== 'lobby' || world.cars.length < 2) return;
  if (world.teams && teamsOnBoard() < 2) return; // 팀전은 두 팀 이상에 사람이 있어야 함
  lastResult = null;
  match = { round: 1, rounds: settings.rounds, phase: 'play', until: Infinity, score: new Map(), humans: humans(), teams: world.teams,
    tscore: Array.from({ length: world.teams }, (_, i) => ({ team: i, wins: 0, kos: 0, gain: 0 })) }; // tscore: 팀별 승수 · 밀어낸 수
  S.startRound(world);
  console.log(`  경기 시작: ${world.cars.length}명, ${match.rounds}라운드${match.teams ? `, 팀전 ${match.teams}팀` : ''} (원판 ${world.R}m)`);
  pushAll();
}
// 라운드가 끝나면 점수를 더함
function scoreRound() {
  for (const s of match.score.values()) { s.gain = 0; s.place = 0; }
  for (const t of match.tscore) t.gain = 0;
  for (const c of world.cars) {
    if (!(c.place > 0)) continue; // (도중에 들어와 기다린 사람)
    const p = byId(c.id); if (!p) continue;
    let s = match.score.get(c.id);
    if (!s) { s = { id: c.id, name: p.name, color: p.color, bot: !!p.bot, acct: p.acct, team: -1, pts: 0, kos: 0, wins: 0, gain: 0, place: 0 }; match.score.set(c.id, s); }
    s.name = p.name; s.acct = p.acct; s.team = c.team;
    if (match.teams) { // 팀전: 개인 점수는 없고, 밀어낸 수와 끝까지 남은 라운드 수만 셈 (wins = 이긴 팀에서 끝까지 남은 라운드)
      s.gain = c.kos; const t = match.tscore[c.team]; if (t) t.kos += c.kos;
    } else { s.gain = (world.n0 - c.place) + (c.place === 1 ? PTS_WIN : 0) + PTS_KO * c.kos; s.pts += s.gain; }
    s.kos += c.kos; s.place = c.place; if (c.place === 1) s.wins++;
  }
  if (match.teams) for (const t of world.winTeams) if (match.tscore[t]) { match.tscore[t].wins++; match.tscore[t].gain = 1; }
}
// 팀 순위표: 승수 → 밀어낸 수 순. 팀원은 지금 참가자 기준 (나간 사람은 빠짐)
function teamTable() {
  if (!match || !match.teams) return null;
  const mem = (t) => [...players.values()].filter((p) => p.team === t).map((p) => { const s = match.score.get(p.id); return { id: p.id, name: p.name, color: colorOf(p), bot: !!p.bot, kos: s ? s.kos : 0 }; });
  return S.teamRows(match.tscore.map((t) => ({ team: t.team, name: S.TEAMS[t.team].name, color: S.TEAMS[t.team].color, wins: t.wins, kos: t.kos, gain: t.gain, members: mem(t.team) })).filter((r) => r.members.length || r.wins));
}
// 점수표: 점수 → 밀어낸 사람 → 라운드 1등 순. 점수가 같으면 같은 등수
function table() {
  if (!match) return [];
  const rows = [...match.score.values()].sort((a, b) => b.pts - a.pts || b.kos - a.kos || b.wins - a.wins);
  rows.forEach((r, i) => { r.rank = i > 0 && rows[i - 1].pts === r.pts ? rows[i - 1].rank : i + 1; });
  return rows.map((r) => ({ id: r.id, name: r.name, color: r.color, bot: r.bot, pts: r.pts, gain: r.gain, place: r.place, kos: r.kos, wins: r.wins, rank: r.rank }));
}
function finishMatch(done) {
  const team = match.teams > 0, rows = team ? teamTable() : table(), top = rows.filter((r) => r.rank === 1);
  lastResult = team
    ? { team: true, winner: top.map((r) => r.name + ' 팀').join(', ') || null, color: top[0] ? top[0].color : null, rounds: match.round, rows: rows.map((r) => ({ rank: r.rank, name: r.name + ' 팀', color: r.color, wins: r.wins })) }
    : { winner: top.map((r) => r.name).join(', ') || null, color: top[0] ? top[0].color : null, rounds: match.round, rows };
  console.log(`  경기 끝: ${lastResult.winner || '?'} 우승`);
  if (match.humans >= 2 && done) { // 사람이 둘 이상이고 끝까지 한 경기만 기록 (팀전은 우승 팀 모두 우승 1번, 최고 점수는 개인전만)
    for (const s of match.score.values()) {
      const r = s.bot ? null : rec(s.acct); if (!r) continue;
      r.games++; r.kos += s.kos; r.rw += s.wins; if (!team) r.best = Math.max(r.best, s.pts);
      if (team ? top.some((t) => t.team === s.team) : top.some((t) => t.id === s.id)) r.wins++;
    }
    saveRecords();
  }
}
// 판에서 일어난 일을 큰 화면(연출 · 소리)과 해당 폰(번쩍임)에 알림
function events(list) {
  const out = [];
  for (const e of list) {
    out.push(e);
    if (e.k === 'hit') { if (!e.mate) for (const id of [e.a, e.b]) { const p = byId(id); if (p && p.ws && e.pow >= 2) send(p.ws, { t: 'fx', k: 'hit', pow: e.pow, dash: e.dash }); } } // (같은 팀과 살짝 부딪힌 것은 폰에 안 알림)
    else if (e.k === 'dash') { const p = byId(e.id); if (p && p.ws) send(p.ws, { t: 'fx', k: 'dash', cd: S.P.DASH_CD }); }
    else if (e.k === 'fall') { const p = byId(e.id); if (p && p.ws) send(p.ws, { t: 'fx', k: 'fall' }); }
    else if (e.k === 'over') {
      const w = byId(e.winner);
      console.log(`  ${match ? match.round + '라운드' : '라운드'} 끝: ${e.teams ? e.teams.map((t) => S.TEAMS[t].name + ' 팀').join(', ') || '?' : w ? w.name : '?'} 승 (${Math.round(world.t)}초)`);
      slowUntil = Date.now() + SLOW_MS;
      if (match) { scoreRound(); match.until = Date.now() + SLOW_MS + OVER_MS; e.gain = (match.score.get(e.winner) || {}).gain || 0; }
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
  return { t: 'state', mode: world.mode, bots: settings.bots, level: settings.level, rounds: settings.rounds, max: MAX_PLAYERS, url: joinUrl(), rings: S.RINGS, last: lastResult,
    teams: world.teams, teamList: S.TEAMS.slice(0, world.teams), // 팀전이면 팀 수와 팀 이름 · 색
    match: match ? { round: match.round, rounds: match.rounds, phase: match.phase, table: table(), team: match.teams, ttable: teamTable() } : null,
    players: [...players.values()].map((p) => ({ id: p.id, name: p.name, color: colorOf(p), team: world.teams ? p.team : -1, bot: !!p.bot, up: !!p.up, acct: p.acct })) };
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
  const sc = match ? match.score.get(p.id) : null, over = world.mode === 'over';
  let rank = 0; if (sc && over) { rank = 1; for (const o of match.score.values()) if (o.pts > sc.pts) rank++; }
  const m = { t: 'me', mode: world.mode, alive: c.alive || (world.mode === 'lobby'), wait: c.wait, n: alive, total: world.mode === 'lobby' ? world.cars.length : world.n0,
    place: c.place, by: by ? by.name : null, kos: c.kos, danger, winner: over && win ? win.name : null, won: over && c.place === 1,
    round: match ? match.round : 0, rounds: match ? match.rounds : 0, phase: match ? match.phase : null, pts: sc ? sc.pts : 0, gain: sc ? sc.gain : 0, rank, allKos: sc ? sc.kos : 0,
    rec: world.mode === 'lobby' ? recOut(p.acct) : null, col: colorOf(p), tm: -1 };
  if (world.teams && c.team >= 0) { // 팀전: 내 팀, 우리 팀 · 상대에 남은 차, 우리 팀 승수와 순위
    const tm = c.team, ts = match && match.teams ? match.tscore[tm] : null;
    let ta = 0, ea = 0; for (const o of world.cars) if (o.alive) { if (o.team === tm) ta++; else ea++; }
    m.tm = tm; m.tname = S.TEAMS[tm].name; m.ta = ta; m.ea = ea; m.tw = ts ? ts.wins : 0;
    m.won = over && world.winTeams.includes(tm); m.winner = over ? world.winTeams.map((t) => S.TEAMS[t].name + ' 팀').join(' · ') || null : null;
    if (ts && over) { m.rank = 1; for (const o of match.tscore) if (o.wins > ts.wins || (o.wins === ts.wins && o.kos > ts.kos)) m.rank++; }
  }
  const s = JSON.stringify(m);
  if (s !== p.lastSent) { p.lastSent = s; send(p.ws, s); }
}

// ---------- 스틱 ----------
const unit = (v) => { v = Number(v); return isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0; };
function steer(ws, c, m) {
  if (Number.isFinite(m.n)) { // 계속 되풀이해 보내는 화면. (n이 없으면 바뀔 때만 보내는 예전 화면 → 조용해도 끊긴 것으로 안 봄)
    if (m.n <= ws.inN) return; // 더 새 값이 먼저 왔음
    const t = clock(); ws.inN = m.n; ws.inAt = t; lateOf(ws, m.n, t);
    if (t - ws.echoAt >= ECHO_MS) { ws.echoAt = t; fast(ws, ECHO); }
  }
  if (c) { c.ix = unit(m.x); c.iz = unit(m.z); c.brake = false; }
}
// 몰던 폰이 끊김: 마지막 방향으로 계속 달리면 원판 밖으로 나가 버리니 브레이크를 밟아 줌. 다음 스틱 값이 오면 바로 다시 몰 수 있음
function letGo(c) { if (c && (c.ix || c.iz)) { c.ix = c.iz = 0; c.brake = true; } }
function dash(ws, c, m) {
  if (!c || !c.alive) return;
  let from = null;
  if (Number.isFinite(m.n)) {
    const late = lateOf(ws, m.n, clock()); if (late > DASH_LATE_MS) return;
    if (m.n > ws.inN) steer(ws, c, m);  // 누른 순간의 스틱이 지금 아는 값보다 새것
    from = { x: unit(m.x), z: unit(m.z), late: late > 40 ? late / 1000 : 0 }; // 그 사이 엄지가 움직였어도 누른 순간의 방향으로
  }
  c.wantDash = true; c.dashFrom = from;
}

// ---------- 메시지 ----------
function onHost(ws, m) {
  if (m.t === 'start') return startMatch();
  if (m.t === 'stop') { if (world.mode !== 'lobby') { lastResult = null; backToLobby(); } return; }
  if (m.t === 'bots') { if (Number.isInteger(m.n) && m.n >= 0 && m.n < MAX_PLAYERS) { settings.bots = m.n; syncBots(); pushAll(); } return; }
  if (m.t === 'level') { if (LEVELS.includes(m.v)) { settings.level = m.v; for (const p of players.values()) if (p.bot) S.setBotLevel(S.getCar(world, p.id), m.v); pushAll(); } return; }
  if (m.t === 'rounds') { if (ROUNDS.includes(m.v) && world.mode === 'lobby') { settings.rounds = m.v; pushAll(); } return; }
  if (m.t === 'teams') { // 개인전(0) · 2팀 · 3팀 · 4팀. 바꾸면 모두를 고르게 다시 나눔
    if (!TEAM_NS.includes(m.n) || world.mode !== 'lobby' || m.n === settings.teams) return;
    settings.teams = m.n; for (const p of players.values()) carTeam(p, -1);
    syncTeams(); pushAll(); return;
  }
  if (m.t === 'shuffle') return shuffleTeams();
  if (m.t === 'move') return moveTeam(byId(m.id)); // 큰 화면에서 이름을 눌러 팀을 옮김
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
      p = { key: m.key, id: nextId++, name, color: freeColor(), ws: null, up: false, acct: ws.acct || null, bot: false, lostAt: 0, team: -1, shade: 0 };
      players.set(m.key, p);
      syncBots();                 // (대기실이면 자리가 모자랄 때 봇이 빠짐)
      S.addCar(world, p.id);      // 라운드 중이면 다음 판부터
      syncTeams();                // (팀전이면 가장 적은 팀으로. 차가 생긴 뒤에 다시 맞춰야 차에도 팀이 적힘)
      console.log(`  + ${name}`);
    } else p.name = name;
    attach(ws, p); return;
  }
  const p = ws.player; if (!p) return;
  const c = S.getCar(world, p.id);
  if (m.t === 'in') return steer(ws, c, m);
  if (m.t === 'dash') return dash(ws, c, m);
  if (m.t === 'team') return moveTeam(p); // 팀 바꾸기 (대기실 · 팀전일 때만)
  if (m.t === 'leave') { console.log(`  - ${p.name}`); dropPlayer(p); }
}
function attach(ws, p) {
  if (p.ws && p.ws !== ws) { if (!ws.inAt) ws.inAt = p.ws.inAt; p.ws.player = null; try { p.ws.close(4001); } catch { /* 무시 */ } } // (조용했던 시간은 이어서 셈. 4001: 같은 폰의 다른 화면이 이어받음)
  p.ws = ws; p.up = true; p.lastSent = ''; ws.player = p;
  if (ws.acct) p.acct = ws.acct;
  send(ws, { t: 'you', id: p.id, name: p.name, color: colorOf(p), cd: S.P.DASH_CD, net: IN_MS });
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
  if (p === '/sim.js') return sendFile(res, path.join(__dirname, 'sim.js')); // 혼자 연습(/practice.html)이 브라우저에서 같은 규칙을 돌림
  if (p === '/practice') { res.writeHead(302, { Location: '/practice.html' }); return res.end(); }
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
  ws.inN = ws.inAt = ws.echoAt = 0; ws.clk = null; // 마지막 스틱의 n · 온 때, 마지막 답, 늦은 시간 재기
  if (LINK) LINK.attach(ws, req); // (폰이 빠른 길로 보낸 것도 아래 'message'로 똑같이 들어옴)
  try { req.socket.setNoDelay(true); } catch { /* 무시 */ }
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    ws.isAlive = true; // (빠른 길로 오는 스틱도 살아 있다는 뜻: 웹소켓의 답만 밀려 있을 때 멀쩡한 폰을 끊지 않게)
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'host') { if (!ws.local) return send(ws, { t: 'error', code: 'host_local_only' }); ws.role = 'host'; hosts.add(ws); send(ws, hostState()); return; }
    try { if (ws.role === 'host') onHost(ws, m); else onPhone(ws, m); } catch (e) { console.error('메시지 처리 오류:', e && e.message); } // 메시지 하나가 잘못돼도 서버는 계속
  });
  ws.on('close', () => {
    hosts.delete(ws);
    const p = ws.player;
    if (!p || p.ws !== ws) return;
    p.ws = null; p.up = false; p.lostAt = Date.now();
    letGo(S.getCar(world, p.id)); // (차는 멈춰 서 있고, 밀리면 밀림)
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
