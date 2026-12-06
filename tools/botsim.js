// 봇끼리만 붙여 보는 시험 (화면 없이 계산만). 라운드가 얼마나 걸리는지, 한 봇만 계속 이기지 않는지 숫자로 봐요.
//   node tools/botsim.js            → 8명으로 200판
//   node tools/botsim.js 4 500      → 4명으로 500판
//   node tools/botsim.js 8 300 hard → 모두 어려움 봇 (easy · normal · hard)
//   node tools/botsim.js 6 300 mix  → 쉬움 · 보통 · 어려움을 섞어서 (난이도별 우승 수가 나옴)
//   node tools/botsim.js knock      → 밀리는 거리 재기 (기획서의 2.7m / 8.2m 확인)
'use strict';
const S = require('../sim.js');

if (process.argv[2] === 'knock') {
  // 서 있는 차 B를 A가 받음. B는 휘청이 끝나자마자 멈추려고 함(받힌 반대쪽으로 스틱). 얼마나 밀리는지.
  for (const dash of [false, true]) {
    const w = S.createWorld(); w.R = 1e6;
    const a = S.addCar(w, 1), b = S.addCar(w, 2);
    Object.assign(a, { x: 0, z: dash ? -4 : -3, yaw: 0, vx: 0, vz: S.P.VMAX, iz: 1, ix: 0 });
    Object.assign(b, { x: 0, z: 0, yaw: Math.PI, vx: 0, vz: 0 });
    if (dash) a.wantDash = true;
    let hit = false, vmax = 0;
    for (let i = 0; i < 120 * 4; i++) {
      S.step(w);
      for (const e of w.ev) if (e.k === 'hit') hit = true;
      w.ev.length = 0;
      if (hit) { a.ix = a.iz = 0; b.ix = 0; b.iz = -1; vmax = Math.max(vmax, Math.hypot(b.vx, b.vz)); if (b.stag <= 0 && b.vz <= 0.05) break; }
    }
    console.log(`${dash ? '돌진' : '보통'}으로 받음: 받힌 차 속도 ${vmax.toFixed(1)}m/s, 밀린 거리 ${b.z.toFixed(1)}m`);
  }
  process.exit(0);
}

const n = Math.max(2, Math.min(8, Number(process.argv[2]) || 8)), rounds = Number(process.argv[3]) || 200, mode = process.argv[4] || 'normal';
const ORDER = ['easy', 'normal', 'hard'], NAME = { easy: '쉬움', normal: '보통', hard: '어려움' };
const levelOf = (i) => (mode === 'mix' ? ORDER[i % 3] : S.BOT_LEVELS[mode] ? mode : 'normal');
const byLevel = { easy: [0, 0, 0], normal: [0, 0, 0], hard: [0, 0, 0] }; // [우승, 등수 합, 참가]
const wins = new Array(n).fill(0), places = new Array(n).fill(0);
let total = 0, longest = 0, shortest = 1e9, ko = 0, self = 0, dashes = 0, hits = 0, draws = 0;
const bucket = {};
for (let k = 0; k < rounds; k++) {
  const w = S.createWorld();
  for (let i = 0; i < n; i++) S.addCar(w, i + 1, { bot: levelOf(i) });
  S.startRound(w);
  let guard = 120 * 200;
  while (w.mode !== 'over' && guard-- > 0) {
    S.step(w);
    for (const e of w.ev) { if (e.k === 'fall') { if (e.by) ko++; else self++; } else if (e.k === 'dash') dashes++; else if (e.k === 'hit') hits++; }
    w.ev.length = 0;
  }
  if (w.mode !== 'over') { console.log('! 라운드가 끝나지 않았어요'); process.exit(1); }
  const t = w.t; total += t; longest = Math.max(longest, t); shortest = Math.min(shortest, t);
  const key = Math.floor(t / 15) * 15; bucket[key] = (bucket[key] || 0) + 1;
  if (w.draw) draws++;
  for (const c of w.cars) { places[c.id - 1] += c.place; const L = byLevel[c.bot.level]; L[1] += c.place; L[2]++; if (c.id === w.winner) { wins[c.id - 1]++; L[0]++; } }
}
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
console.log(`${n}명 × ${rounds}판 (${mode === 'mix' ? '난이도 섞음' : NAME[levelOf(0)] + ' 봇'})`);
console.log(`라운드 길이: 평균 ${mmss(total / rounds)}, 가장 짧게 ${mmss(shortest)}, 가장 길게 ${mmss(longest)}`);
console.log('길이 분포: ' + Object.keys(bucket).map(Number).sort((a, b) => a - b).map((s) => `${mmss(s)}~ ${Math.round(bucket[s] / rounds * 100)}%`).join(', '));
console.log(`떨어짐: 밀려서 ${ko} (${Math.round(ko / (ko + self) * 100)}%), 혼자 ${self}. 공동 1등 ${draws}판`);
console.log(`한 판에 부딪힘 ${(hits / rounds).toFixed(1)}번, 돌진 ${(dashes / rounds).toFixed(1)}번`);
if (mode === 'mix') for (const k of ORDER) { const L = byLevel[k]; if (L[2]) console.log(`${NAME[k]}: 봇 한 대당 우승 ${(L[0] / (L[2] / rounds)).toFixed(1)}판, 평균 ${(L[1] / L[2]).toFixed(1)}등`); }
else console.log('자리별 우승 수: ' + wins.join(' ') + '  (고르면 한 봇이 유리하지 않다는 뜻)');
