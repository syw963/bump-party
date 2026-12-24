// BUMP PARTY 규칙 · 물리. 서버(server.js), 시험 도구(tools/botsim.js), 혼자 연습 페이지(public/practice.html)가 같이 써요.
// 여기에는 통신이 없고 계산만 있어요. 판(world) 하나에 차(car)들이 올라가 있고, step()을 부르면 1/120초씩 흘러가요.
// 좌표: x는 큰 화면 오른쪽, z는 큰 화면 아래쪽(카메라 쪽). 차 머리 방향 = (sin yaw, cos yaw). 거리는 m, 시간은 초.
'use strict';

// ---------- 숫자 (해 보면서 여기만 고치면 돼요) ----------
const P = {
  H: 1 / 120,        // 계산 간격
  R: 1.0,            // 차 반지름 (둥근 범퍼카)
  VMAX: 11,          // 최고 속도
  ACC: 24,           // 가속
  BRAKE: 24,         // 스틱을 다른 쪽으로 꺾었을 때 줄어드는 빠르기
  COAST: 10,         // 스틱을 놓았을 때 줄어드는 빠르기
  TURN: 6.3,         // 차 머리가 스틱 방향으로 도는 빠르기 (rad/s, 1초에 한 바퀴)
  TURN_SLOW: 0.4,    // 급하게 꺾는 동안 속도 목표가 이 비율까지 내려감 (돌면서 조금 느려짐)
  GRIP: 6,           // 접지: 가는 방향이 차 머리 쪽으로 따라오는 빠르기 (카트는 10). 낮을수록 옆으로 미끄러짐
  DEAD: 0.15,        // 스틱을 이만큼은 밀어야 먹힘
  DASH_V: 17,        // 돌진 속도
  DASH_T: 0.35,      // 돌진이 이어지는 시간
  DASH_CD: 2.5,      // 다시 쓸 수 있을 때까지
  DASH_M: 1.4,       // 돌진 중 무게 (배)
  DASH_TURN: 0.25,   // 돌진 중에는 방향이 이만큼만 먹힘
  DASH_SNAP: 0.5,    // 돌진을 누르는 순간 스틱 쪽으로 머리를 이만큼(rad)까지 바로 맞춰 줌
  E: 0.6,            // 튕김 (카트는 0.3)
  STAG: 0.3,         // 휘청: 맞은 뒤 조작이 안 먹히는 시간
  STAG_DASH: 0.45,   // 돌진에 맞았을 때의 휘청
  STAG_MIN_DV: 2.5,  // 이보다 약하게 부딪히면 휘청이지 않음
  STAG_FULL_DV: 8,   // 이만큼 세게 맞으면 휘청 시간을 다 채움 (약하면 그만큼 짧음)
  STAG_TURN: 0.3,    // 휘청이는 동안 차 머리가 도는 정도
  SLIDE: 12,         // 휘청이는 동안 미끄러지며 줄어드는 빠르기
  KO_T: 4,           // 떨어지기 전 이 시간 안에 마지막으로 부딪힌 사람이 '밀어낸 사람'
  FALL_G: 30,        // 떨어지는 빠르기
  RESPAWN: 1.2,      // 대기실에서 떨어지면 이만큼 뒤에 되돌아옴
  TEAM_PUSH: 0.5,    // 팀전: 같은 팀에게 받혔을 때 밀리는 정도 (0이면 안 밀림, 1이면 튕김만 없이 다 밀림)
};

// 원판: 바깥 고리부터 한 겹씩 떨어짐. RINGS[k] = 고리가 k번 떨어진 뒤의 반지름
const RINGS = [18, 15, 12, 9.5, 7.5, 6, 4.5];
const DROP_AT = [20, 40, 55, 70, 82, 94]; // 8명 기준, k번째 고리가 떨어지는 시각
const FINAL_AT = 105;    // 이때부터는 계속 줄어듦
const FINAL_RATE = 0.25; // 1초에 이만큼
const WARN = 3;          // 떨어지기 전 경고 시간
const COUNT = 3;         // 출발 전 카운트다운
const LOBBY_R = 12;      // 대기실 원판 크기
const SPAWN_K = 0.6;     // 출발 자리: 반지름의 이 비율 지점
// 인원에 따라 시작 크기가 다름: 7~8명 18m, 5~6명 15m, 3~4명 12m, 2명 9.5m (시간표의 그 줄부터 시작)
const startRing = (n) => (n >= 7 ? 0 : n >= 5 ? 1 : n >= 3 ? 2 : 3);

// 팀전: 판의 teams가 팀 수(0이면 개인전), 차의 team이 팀 번호(0부터). 2팀이면 빨강 · 파랑, 3 · 4팀이면 초록 · 노랑까지
const TEAMS = [{ name: '빨강', color: '#ff3d5a' }, { name: '파랑', color: '#2f8bff' }, { name: '초록', color: '#3ddc5b' }, { name: '노랑', color: '#ffc21a' }];
// 같은 팀 안에서 차를 구별하는 색: 팀 색 그대로 · 밝게 · 어둡게 · 아주 밝게 (다섯째부터는 되풀이)
const SHADES = [null, [255, 0.42], [0, 0.32], [255, 0.64]];
function teamShade(t, k) {
  const n = parseInt(TEAMS[t % TEAMS.length].color.slice(1), 16), m = SHADES[((k % 4) + 4) % 4];
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(m ? v + (m[0] - v) * m[1] : v).toString(16).padStart(2, '0')).join('');
}
const mates = (w, a, b) => w.teams > 0 && a.team >= 0 && a.team === b.team; // 같은 팀인지

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

// ---------- 판 ----------
function createWorld() {
  return {
    mode: 'lobby',     // lobby(대기실, 자유 주행) → count(카운트다운) → play → over(승자 표시) → lobby
    t: 0,              // 라운드 시계 (count 동안은 -3 → 0)
    off: 0,            // 시간표에서 몇 초 지점부터 시작했는지
    ring: 2, R: LOBBY_R, nextR: LOBBY_R,
    warn: 0,           // 다음 고리가 떨어지기까지 남은 시간 (경고 중일 때만, 아니면 0)
    toDrop: 0,         // 다음 고리까지 남은 시간 (화면 표시용)
    final: false,      // 마지막 단계 (계속 줄어드는 중)
    cars: [], out: [], // out: 떨어진 순서
    n0: 0,             // 이번 라운드에 출발한 차 수
    winner: null, draw: false, overT: 0,
    teams: 0,          // 팀 수 (0이면 개인전)
    winTeams: [],      // 팀전에서 이 라운드를 이긴 팀 (같이 떨어지면 둘 이상)
    ev: [],            // 이번에 일어난 일 (서버가 읽고 비움)
  };
}
function addCar(w, id, opt) {
  const c = {
    id, bot: opt && opt.bot ? newBot(opt.bot) : null, team: opt && opt.team >= 0 ? opt.team : -1,
    x: 0, z: 0, y: 0, vx: 0, vz: 0, vy: 0, yaw: 0,
    ix: 0, iz: 0, wantDash: false, // 입력: 스틱(-1~1), 돌진을 눌렀는지
    brake: false,                  // 몰던 폰이 갑자기 조용해짐 → 설 때까지 브레이크 (서버만 켬. 새 스틱 값이 오면 서버가 끔)
    dashFrom: null,                // 돌진을 누른 순간의 스틱과 늦게 온 시간(초): { x, z, late } (서버만 넣음. 없으면 지금 스틱을 씀)
    dashT: 0, cd: 0, stag: 0,
    alive: true, falling: false, fallT: 0, wait: false, // wait: 라운드 도중에 들어와서 다음 판을 기다림
    hitBy: null, hitAt: -99, place: 0, kos: 0, by: null,
  };
  if (w.mode === 'lobby') spawnLobby(w, c); else { c.alive = false; c.wait = true; c.y = -99; }
  w.cars.push(c);
  return c;
}
function removeCar(w, id) { const i = w.cars.findIndex((c) => c.id === id); if (i >= 0) w.cars.splice(i, 1); }
const getCar = (w, id) => w.cars.find((c) => c.id === id) || null;
function resetCar(c) { c.vx = c.vz = c.vy = 0; c.y = 0; c.dashT = 0; c.cd = 0; c.stag = 0; c.alive = true; c.falling = false; c.fallT = 0; c.wait = false; c.hitBy = null; c.hitAt = -99; c.wantDash = false; c.brake = false; c.dashFrom = null; c.by = null; }
function spawnLobby(w, c) {
  resetCar(c);
  for (let k = 0; k < 20; k++) { // 다른 차와 겹치지 않는 자리
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * w.R * 0.6;
    c.x = Math.sin(a) * r; c.z = Math.cos(a) * r;
    if (!w.cars.some((o) => o !== c && o.alive && Math.hypot(o.x - c.x, o.z - c.z) < 2.6)) break;
  }
  c.yaw = Math.atan2(-c.x, -c.z);
}
function toLobby(w) {
  w.mode = 'lobby'; w.t = 0; w.off = 0; w.ring = 2; w.R = w.nextR = LOBBY_R; w.warn = 0; w.toDrop = 0; w.final = false; w.out = []; w.winner = null; w.draw = false; w.winTeams = [];
  for (const c of w.cars) { c.alive = false; }
  for (const c of w.cars) spawnLobby(w, c);
}
function startRound(w) {
  const n = w.cars.length; if (n < 2) return false;
  if (w.teams && new Set(w.cars.map((c) => c.team)).size < 2) return false; // 팀전은 두 팀 이상 있어야 함
  w.mode = 'count'; w.t = -COUNT; w.ring = startRing(n); w.off = w.ring > 0 ? DROP_AT[w.ring - 1] : 0;
  w.R = RINGS[w.ring]; w.final = false; w.out = []; w.n0 = n; w.winner = null; w.draw = false; w.overT = 0; w.winTeams = [];
  const a0 = Math.random() * Math.PI * 2, r = w.R * SPAWN_K;
  const order = w.cars.slice().sort(() => Math.random() - 0.5); // 자리는 매 판 섞음
  if (w.teams) { // 팀전: 같은 팀끼리 나란히 서서 출발 (팀 안의 순서와 팀이 서는 쪽은 매 판 섞임)
    const rot = Math.floor(Math.random() * w.teams), key = (c) => (c.team + rot + w.teams) % w.teams;
    order.sort((a, b) => key(a) - key(b));
  }
  order.forEach((c, k) => {
    resetCar(c); c.place = 0; c.kos = 0;
    const a = a0 + (k / n) * Math.PI * 2;
    c.x = Math.sin(a) * r; c.z = Math.cos(a) * r; c.yaw = Math.atan2(-c.x, -c.z); // 가운데를 보고 섬
    if (c.bot) c.bot.t = 0.2 + Math.random() * 0.4; // 봇마다 출발 반응이 조금씩 다름
  });
  schedule(w);
  w.ev.push({ k: 'count' });
  return true;
}
// 지금 시각의 원판 크기 · 경고
function schedule(w) {
  const ts = Math.max(0, w.t) + w.off;
  if (w.mode === 'play') {
    while (w.ring < RINGS.length - 1 && ts >= DROP_AT[w.ring]) { w.ring++; w.ev.push({ k: 'drop', ring: w.ring, R: RINGS[w.ring] }); }
  }
  const last = w.ring >= RINGS.length - 1;
  if (last && ts >= FINAL_AT) { w.final = true; w.R = Math.max(0, RINGS[w.ring] - (ts - FINAL_AT) * FINAL_RATE); w.nextR = Math.max(0, w.R - 1.5); w.warn = 0; w.toDrop = 0; return; }
  w.R = RINGS[w.ring];
  w.toDrop = (last ? FINAL_AT : DROP_AT[w.ring]) - ts;
  w.nextR = last ? w.R : RINGS[w.ring + 1];
  const warn = w.toDrop <= WARN ? w.toDrop : 0;
  if (warn > 0 && w.warn === 0 && w.mode === 'play') w.ev.push({ k: 'warn', final: last });
  w.warn = warn;
}
// 곧 없어질 자리까지 뺀 '안전한 반지름' (봇 · 폰 경고가 씀)
function safeR(w) { return w.mode !== 'play' ? w.R : w.final ? w.R - 1.5 : w.warn > 0 ? w.nextR : w.R; }

// ---------- 한 칸 진행 ----------
function step(w) {
  const h = P.H;
  w.t += h;
  if (w.mode === 'count' && w.t >= 0) { w.mode = 'play'; w.ev.push({ k: 'go' }); }
  if (w.mode === 'play') schedule(w);
  if (w.mode === 'over') w.overT += h;
  const frozen = w.mode === 'count' || w.mode === 'over';
  for (const c of w.cars) {
    if (c.falling) { fallStep(w, c, h); continue; }
    if (!c.alive) continue;
    if (c.bot && !frozen) botThink(w, c, h);
    carStep(w, c, h, frozen);
  }
  // 차끼리 충돌. 계산 순서가 늘 같으면 여럿이 뭉쳤을 때 뒤 번호 차가 조금 유리해져서, 매번 순서를 뒤집음
  const L = (w.flip = !w.flip) ? w.cars.slice().reverse() : w.cars;
  for (let i = 0; i < L.length; i++) { const a = L[i]; if (!a.alive) continue; for (let j = i + 1; j < L.length; j++) { const b = L[j]; if (b.alive) collide(w, a, b); } }
  // 가장자리
  for (const c of L) {
    if (!c.alive) continue;
    const r = Math.hypot(c.x, c.z);
    if (r <= w.R) continue;
    if (w.mode === 'over' || w.mode === 'count') { const k = w.R / r; c.x *= k; c.z *= k; c.vx = c.vz = 0; continue; } // (승자는 더 안 떨어짐)
    fall(w, c);
  }
  if (w.mode === 'play') checkOver(w);
}

function carStep(w, c, h, frozen) {
  if (c.cd > 0) c.cd -= h;
  if (c.stag > 0) c.stag -= h;
  let sx = frozen ? 0 : c.ix, sz = frozen ? 0 : c.iz, m = Math.hypot(sx, sz);
  if (m > 1) { sx /= m; sz /= m; m = 1; }
  const stag = c.stag > 0, hasDir = m > P.DEAD;
  // 차 머리가 스틱 방향으로 돎
  let diff = 0;
  if (hasDir) {
    const want = Math.atan2(sx, sz);
    const rate = P.TURN * (c.dashT > 0 ? P.DASH_TURN : stag ? P.STAG_TURN : 1) * h;
    c.yaw = wrap(c.yaw + clamp(wrap(want - c.yaw), -rate, rate));
    diff = wrap(want - c.yaw);
  }
  // 돌진 시작
  if (c.wantDash) {
    const from = c.dashFrom; c.wantDash = false; c.dashFrom = null;
    if (!frozen && !stag && c.cd <= 0 && c.dashT <= 0) {
      if (from) { // 폰이 누른 순간의 스틱 쪽으로. 늦게 왔으면 오는 동안 차 머리가 다른 데로 돌아간 만큼은 더 되돌려 줌
        const snap = P.DASH_SNAP + P.TURN * from.late;
        if (Math.hypot(from.x, from.z) > P.DEAD) c.yaw = wrap(c.yaw + clamp(wrap(Math.atan2(from.x, from.z) - c.yaw), -snap, snap));
        if (hasDir) diff = wrap(Math.atan2(sx, sz) - c.yaw);
      } else if (hasDir) { c.yaw = wrap(c.yaw + clamp(diff, -P.DASH_SNAP, P.DASH_SNAP)); diff = wrap(Math.atan2(sx, sz) - c.yaw); }
      c.dashT = P.DASH_T; c.cd = P.DASH_CD;
      w.ev.push({ k: 'dash', id: c.id });
    }
  }
  const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
  if (c.dashT > 0) { // 돌진: 차 머리 방향으로 정해진 속도
    c.dashT -= h;
    const vf = Math.max(c.vx * sy + c.vz * cy, P.DASH_V), k = Math.exp(-20 * h), vl = (c.vx * cy - c.vz * sy) * k;
    c.vx = vf * sy + vl * cy; c.vz = vf * cy - vl * sy;
  } else if (stag) { // 휘청: 조작이 안 먹히고 미끄러지기만 함
    const sp = Math.hypot(c.vx, c.vz);
    if (sp > 0) { const k = Math.max(0, sp - P.SLIDE * h) / sp; c.vx *= k; c.vz *= k; }
  } else {
    // 접지: 가는 방향을 차 머리 쪽으로 돌림 (빠르기는 그대로). 거꾸로 밀려 가는 중이면 돌리지 않고 아래에서 세움
    const sp = Math.hypot(c.vx, c.vz);
    if (sp > 0.05) {
      const va = Math.atan2(c.vx, c.vz), d = wrap(c.yaw - va);
      if (Math.abs(d) < 2) { const nv = va + d * (1 - Math.exp(-P.GRIP * h)); c.vx = Math.sin(nv) * sp; c.vz = Math.cos(nv) * sp; }
    }
    let vf = c.vx * sy + c.vz * cy, vl = c.vx * cy - c.vz * sy;
    const target = hasDir ? P.VMAX * m * (P.TURN_SLOW + (1 - P.TURN_SLOW) * Math.max(0, Math.cos(diff))) : 0;
    const rate = (vf < target ? P.ACC : hasDir || (c.brake && !frozen) ? P.BRAKE : P.COAST) * h;
    vf += clamp(target - vf, -rate, rate);
    vl *= Math.exp(-P.GRIP * h);
    c.vx = vf * sy + vl * cy; c.vz = vf * cy - vl * sy;
    if (c.brake && Math.hypot(c.vx, c.vz) < 0.1) c.brake = false; // 섰으면 풂 → 그 뒤로는 스틱을 놓은 차와 똑같이 밀림
  }
  c.x += c.vx * h; c.z += c.vz * h;
}

// 원 두 개가 겹치면 반씩 물러나고, 무게에 따라 튕김 (돌진 중인 차가 더 무거움)
function collide(w, a, b) {
  const dx = a.x - b.x, dz = a.z - b.z, d2 = dx * dx + dz * dz, D = 2 * P.R;
  if (d2 >= D * D) return;
  const d = Math.sqrt(d2) || 1e-4, nx = d2 > 1e-8 ? dx / d : 1, nz = d2 > 1e-8 ? dz / d : 0, pen = D - d;
  a.x += nx * pen * 0.5; a.z += nz * pen * 0.5; b.x -= nx * pen * 0.5; b.z -= nz * pen * 0.5;
  const vn = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
  if (vn >= 0) return;
  // 팀전: 스스로 몰다가 같은 팀과 부딪히면 살짝만 밀림. 상대에게 맞고 휘청이며 날아온 차는 같은 팀도 그대로 밀어냄 (뭉쳐 있으면 같이 날아감)
  const friend = mates(w, a, b);
  if (friend) {
    const ua = -(a.vx * nx + a.vz * nz), ub = b.vx * nx + b.vz * nz; // 서로에게 다가가던 속도. 휘청이는 쪽이 날아온 쪽일 때만 그대로 밀어냄
    if (!((a.stag > 0 && ua >= ub) || (b.stag > 0 && ub >= ua))) return bump(w, a, b, nx, nz, -vn / 2);
  }
  const aD = a.dashT > 0, bD = b.dashT > 0, ma = aD ? P.DASH_M : 1, mb = bD ? P.DASH_M : 1;
  const J = -(1 + P.E) * vn / (1 / ma + 1 / mb), dva = J / ma, dvb = J / mb;
  a.vx += nx * dva; a.vz += nz * dva; b.vx -= nx * dvb; b.vz -= nz * dvb;
  // 휘청: 돌진으로 받은 쪽은 휘청이지 않고(돌진만 끝남), 받힌 쪽은 더 오래 휘청임
  stagger(a, dva, aD, bD); stagger(b, dvb, bD, aD);
  a.dashT = 0; b.dashT = 0;
  if (Math.max(dva, dvb) >= 1.5) { if (friend) passHit(w, a, b); else { a.hitBy = b.id; a.hitAt = w.t; b.hitBy = a.id; b.hitAt = w.t; } }
  if (Math.max(dva, dvb) >= 1) w.ev.push({ k: 'hit', a: a.id, b: b.id, pow: Math.round(Math.max(dva, dvb) * 10) / 10, dash: aD || bD, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
}
// 같은 팀끼리는 서로 '밀어낸 사람'이 되지 않음. 상대에게 맞고 날아와 같은 팀을 민 것이면, 그 상대가 둘 다 밀어낸 것으로 봄
function passHit(w, a, b) {
  if (a.hitAt > b.hitAt && w.t - a.hitAt <= P.KO_T) { b.hitBy = a.hitBy; b.hitAt = a.hitAt; }
  else if (b.hitAt > a.hitAt && w.t - b.hitAt <= P.KO_T) { a.hitBy = b.hitBy; a.hitAt = b.hitAt; }
}
// 같은 팀끼리 (둘 다 휘청이지 않을 때): 튕기지도 휘청이지도 않아요. 달려든 쪽은 그 자리에서 멈추고, 받힌 쪽은 조금만(TEAM_PUSH) 밀려요.
// 돌진으로 같은 팀을 받으면 돌진만 날려요.
function bump(w, a, b, nx, nz, dv) {
  soft(a, nx, nz, dv); soft(b, -nx, -nz, dv);
  a.dashT = 0; b.dashT = 0;
  if (dv < 1.5) return;
  passHit(w, a, b);
  w.ev.push({ k: 'hit', a: a.id, b: b.id, pow: Math.round(dv * 10) / 10, dash: false, mate: true, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
}
function soft(c, dx, dz, dv) { // (dx, dz): 상대에게서 멀어지는 방향. 다가가던 속도는 그대로 깎고, 그 너머로 밀리는 몫만 줄임
  const stop = clamp(-(c.vx * dx + c.vz * dz), 0, dv), add = stop + (dv - stop) * P.TEAM_PUSH;
  c.vx += dx * add; c.vz += dz * add;
}
function stagger(c, dv, meDash, otherDash) {
  if (dv < P.STAG_MIN_DV || (meDash && !otherDash)) return;
  const t = (otherDash ? P.STAG_DASH : P.STAG) * clamp(dv / P.STAG_FULL_DV, 0.35, 1);
  if (t > c.stag) c.stag = t;
}

function fall(w, c) {
  c.alive = false; c.falling = true; c.fallT = 0; c.vy = 0; c.dashT = 0;
  if (w.mode !== 'play') return; // 대기실: 점수 없이 곧 되돌아옴
  const by = w.t - c.hitAt <= P.KO_T ? getCar(w, c.hitBy) : null;
  c.by = by ? by.id : null;
  if (by) by.kos++;
  c.place = w.n0 - w.out.length; // 먼저 떨어질수록 큰 등수
  w.out.push(c.id);
  w.ev.push({ k: 'fall', id: c.id, by: c.by, place: c.place });
}
function fallStep(w, c, h) {
  c.fallT += h; c.vy -= P.FALL_G * h; c.y += c.vy * h; c.x += c.vx * h; c.z += c.vz * h;
  if (w.mode === 'lobby' && c.fallT >= P.RESPAWN) spawnLobby(w, c);
  else if (c.y < -60) { c.falling = false; c.vx = c.vz = c.vy = 0; }
}
function checkOver(w) {
  const alive = w.cars.filter((c) => c.alive);
  if (w.teams) { // 팀전: 한 팀만 남으면 끝. 남은 차는 모두 1등
    const left = new Set(alive.map((c) => c.team));
    if (left.size > 1) return;
    if (left.size === 1) { w.winTeams = [...left]; w.winner = alive[0].id; for (const c of alive) c.place = 1; }
    else { // 남은 팀들이 같은 순간에 다 떨어짐: 그 팀들이 같이 이김
      const a = getCar(w, w.out[w.out.length - 1]), same = a ? w.cars.filter((c) => c.falling && c.place > 0 && c.fallT === a.fallT) : [];
      w.winTeams = [...new Set(same.map((c) => c.team))]; w.winner = a ? a.id : null; w.draw = w.winTeams.length > 1;
      for (const c of same) c.place = 1;
    }
  } else {
    if (alive.length > 1) return;
    if (alive.length === 1) { w.winner = alive[0].id; alive[0].place = 1; }
    else { // 마지막 둘이 같이 떨어짐: 나중에 떨어진 쪽이 이김 (같은 순간이면 공동 1등)
      const a = getCar(w, w.out[w.out.length - 1]), b = getCar(w, w.out[w.out.length - 2]);
      w.winner = a ? a.id : null; if (a) a.place = 1;
      if (a && b && b.fallT === a.fallT) { w.draw = true; b.place = 1; }
    }
  }
  w.mode = 'over'; w.overT = 0; w.warn = 0;
  w.ev.push({ k: 'over', winner: w.winner, draw: w.draw, teams: w.teams ? w.winTeams.slice() : null });
}

// ---------- 팀전 승부 (서버와 혼자 연습이 같이 씀) ----------
// 라운드를 이긴 팀이 1승. 정해 둔 라운드 안에서 가장 많이 이긴 팀이 우승이고, 같으면 밀어낸 수, 그것도 같으면 공동 우승.
function teamRows(ts) { // ts: [{ team, wins, kos, … }] → 순위순으로 세우고 rank를 붙임
  const rows = ts.slice().sort((a, b) => b.wins - a.wins || b.kos - a.kos);
  rows.forEach((r, i) => { r.rank = i > 0 && rows[i - 1].wins === r.wins && rows[i - 1].kos === r.kos ? rows[i - 1].rank : i + 1; });
  return rows;
}
// 남은 라운드(left)를 다른 팀이 다 이겨도 1등이 안 바뀌면 true → 거기서 경기를 끝냄 (5라운드면 먼저 3승)
function teamDecided(ts, left) {
  const w = ts.map((t) => t.wins).sort((a, b) => b - a);
  return w.length < 2 || w[0] > w[1] + left;
}

// ---------- 봇 ----------
// 사람과 똑같은 차를 똑같은 입력(스틱 방향, 돌진)으로 몰아요. react초마다 한 번씩만 판단해서 사람처럼 늦게 반응해요.
// 순서: ① 가장자리 · 곧 떨어질 고리면 가운데로 ② (어려움) 날아오는 돌진 피하기 ③ 좋은 상대 고르기 ④ 그 상대의 안쪽으로 돌아가 밀기 ⑤ 돌진
// 팀전에서는 같은 팀을 노리지 않고, 돌진 길에 같은 팀이 있으면 쏘지 않아요.
// react: 판단 간격(초) · aim: 조준 오차(도) · margin: 가장자리에서 이만큼 안쪽이면 물러남 · care: 돌진 전에 '빗나가면 떨어지나'를 따져 보는 비율
// edgeW: 가장자리에 선 상대를 얼마나 골라 노리는지 · noise: 상대 고르기가 흐트러지는 정도 · wild: 아무 때나 돌진할 확률 · dodge: 돌진을 피하는지
// pushT: (팀전) 상대와 붙어서 밀기만 한 지 이만큼 지나면 그대로 돌진
const BOT_LEVELS = {
  easy: { react: 0.4, aim: 25, margin: 2.0, look: 0.3, dashMin: 2.5, dashMax: 7.5, dashAim: 0.55, dashRoom: 8.5, care: 0.35, edgeW: 4, noise: 3, wild: 0.05, dodge: 0, pushT: 3 },
  normal: { react: 0.25, aim: 12, margin: 2.6, look: 0.45, dashMin: 2.8, dashMax: 6.5, dashAim: 0.3, dashRoom: 8.5, care: 1, edgeW: 6, noise: 0, wild: 0, dodge: 0, pushT: 2.5 },
  hard: { react: 0.12, aim: 5, margin: 2.8, look: 0.5, dashMin: 2.8, dashMax: 6.8, dashAim: 0.22, dashRoom: 8.5, care: 1, edgeW: 9, noise: 0, wild: 0, dodge: 1, pushT: 1.6 },
};
function newBot(level) {
  const L = BOT_LEVELS[level] || BOT_LEVELS.normal;
  return { L, level: BOT_LEVELS[level] ? level : 'normal', t: 0, dt: 0, push: 0, target: null, aggr: 0.85 + Math.random() * 0.3, careful: 0.85 + Math.random() * 0.3 }; // 봇마다 성격이 조금 다름
}
function setBotLevel(c, level) { if (c && c.bot) c.bot = newBot(level); }
function botThink(w, c, h) {
  const b = c.bot, L = b.L;
  b.t -= h; if (b.t > 0) return;
  const since = b.dt || L.react; // 지난 판단 뒤로 흐른 시간
  b.t = b.dt = L.react * (0.8 + Math.random() * 0.4);
  const wasPush = b.push; b.push = 0;
  const Rs = safeR(w), r = Math.hypot(c.x, c.z);
  const px = c.x + c.vx * L.look, pz = c.z + c.vz * L.look, margin = L.margin * b.careful;
  // ① 살기
  if (r > 0.3 && (Math.hypot(px, pz) > Rs - margin || r > Rs - margin * 0.7)) { c.ix = -c.x / r; c.iz = -c.z / r; return; }
  // ② 피하기 (어려움): 돌진으로 나를 향해 오는 차가 있으면 옆으로 비킴 (둘 중 가운데에 가까워지는 쪽)
  if (L.dodge) for (const e of w.cars) {
    if (e === c || !e.alive || e.dashT <= 0 || mates(w, c, e)) continue;
    const dx = c.x - e.x, dz = c.z - e.z, dist = Math.hypot(dx, dz), ev = Math.hypot(e.vx, e.vz);
    if (dist > 7 || ev < 1 || (e.vx * dx + e.vz * dz) / (ev * dist) < 0.9) continue;
    const sxp = e.vz / ev, szp = -e.vx / ev, side = Math.hypot(c.x + sxp * 3, c.z + szp * 3) < Math.hypot(c.x - sxp * 3, c.z - szp * 3) ? 1 : -1;
    c.ix = sxp * side; c.iz = szp * side; b.t = Math.min(b.t, 0.2);
    return;
  }
  // ③ 노릴 상대: 가장자리에 가깝고, 내가 그 상대보다 안쪽에 있을수록 좋음
  let best = null, bs = -1e9, bAlign = 0, bDist = 0;
  for (const e of w.cars) {
    if (e === c || !e.alive || mates(w, c, e)) continue;
    const dx = e.x - c.x, dz = e.z - c.z, dist = Math.hypot(dx, dz) || 1e-3, re = Math.hypot(e.x, e.z);
    const ox = re > 0.5 ? e.x / re : dx / dist, oz = re > 0.5 ? e.z / re : dz / dist; // 그 상대 자리에서 바깥 방향
    const align = (dx * ox + dz * oz) / dist; // 1이면 내가 밀면 곧장 바깥으로 나감
    const s = L.edgeW / (Math.max(0, Rs - re) + 1.5) + 2 * align - dist * 0.08 + (b.target === e.id ? 0.5 : 0) + (L.noise ? Math.random() * L.noise : 0);
    if (s > bs) { bs = s; best = e; bAlign = align; bDist = dist; }
  }
  if (!best) { if (r > 2) { c.ix = -c.x / r * 0.4; c.iz = -c.z / r * 0.4; } else { c.ix = c.iz = 0; } return; }
  b.target = best.id;
  // ④ 밀기: 줄이 맞으면 곧장, 아니면 상대의 안쪽 자리로 돌아 들어감
  const re = Math.hypot(best.x, best.z);
  let tx, tz;
  if (bAlign > 0.35 || bDist < 2.6 || re < 2) { tx = best.x + best.vx * 0.25; tz = best.z + best.vz * 0.25; }
  else { const k = Math.max(0, re - 4) / re; tx = best.x * k; tz = best.z * k; }
  const err = (Math.random() * 2 - 1) * L.aim * Math.PI / 180;
  const ang = Math.atan2(tx - c.x, tz - c.z) + err;
  c.ix = Math.sin(ang); c.iz = Math.cos(ang);
  // ⑤ 돌진: 거리 · 방향이 맞고, 빗나가도 떨어지지 않을 때만 (쉬움은 가끔 따져 보지 않고, 아무 때나 쓰기도 함)
  const off = Math.abs(wrap(Math.atan2(best.x - c.x, best.z - c.z) - c.yaw));
  // 팀전: 붙어서 밀기만 하는 싸움이 pushT를 넘기면 그 자리에서 돌진. 개인전은 다른 차가 끼어들어 풀리지만, 팀전은 두 팀이 맞붙은 채 굳기 쉬움
  if (w.teams && bDist < 2.7 && bAlign > 0.3 && off < 0.6 && Math.hypot(c.vx, c.vz) < 3) b.push = wasPush + since;
  if (c.cd <= 0 && c.stag <= 0) {
    const sy0 = Math.sin(c.yaw), cy0 = Math.cos(c.yaw);
    if (b.push > L.pushT * b.careful && Math.hypot(c.x + sy0 * 1.5, c.z + cy0 * 1.5) < Rs - 0.4) { c.wantDash = true; b.push = 0; }
    else if (L.wild && Math.random() < L.wild && off < 1) c.wantDash = true;
    else if (bAlign > 0.2 && bDist >= L.dashMin && bDist <= L.dashMax * b.aggr && off < L.dashAim) {
      const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
      const room = (d) => Math.hypot(c.x + sy * d, c.z + cy * d) < Rs - 0.4;
      const clear = Math.random() > L.care || !mateAhead(w, c, bDist);
      if (clear && (Math.random() > L.care || room(L.dashRoom) || (off < 0.15 && bDist < 5 && room(bDist + 2.5)))) c.wantDash = true;
    }
  }
}
// 팀전: 내 차 앞 dist 안의 돌진 길에 같은 팀 차가 있는지
function mateAhead(w, c, dist) {
  if (!w.teams) return false;
  const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
  for (const e of w.cars) {
    if (e === c || !e.alive || !mates(w, c, e)) continue;
    const dx = e.x - c.x, dz = e.z - c.z, f = dx * sy + dz * cy;
    if (f > 0 && f < dist && Math.abs(dx * cy - dz * sy) < 2 * P.R + 0.3) return true;
  }
  return false;
}

const API = { P, RINGS, DROP_AT, FINAL_AT, FINAL_RATE, WARN, COUNT, LOBBY_R, startRing, createWorld, addCar, removeCar, getCar, startRound, toLobby, step, safeR, BOT_LEVELS, setBotLevel, TEAMS, teamShade, teamRows, teamDecided };
if (typeof module === 'object' && module.exports) module.exports = API; // 서버 · 시험 도구 (Node)
else globalThis.BumpSim = API;                                           // 혼자 연습 페이지 (브라우저, public/practice.html)
