// 범퍼 파티: 게임 상태를 보고 어떤 곡을 얼마나 긴장되게 틀지 정함. 큰 화면(host.html)과 웹 혼자 연습(practice.html)이 같이 씀.
//   BgmGame.update(v)  1초에 몇 번씩 부르면 됨. 바뀐 게 없으면 아무 일도 안 함
//     v = { mode: 'lobby' | 'count' | 'play' | 'over', phase: 'play' | 'board' | 'final', alive: 남은 차, total: 이번 라운드 차, warn: 고리가 떨어지려 함, fin: 원판이 계속 줄어듦 }
//   BgmGame.go()       '출발!' 순간에. 라운드마다 다른 절의 첫 박부터 시작
//   곡: 대기실 lobby / 경기 play · play2 번갈아(한 경기 동안은 같은 곡) / 최종 결과 result (악보는 bgm-songs.js)
(function () {
  'use strict';
  var song = Math.random() < 0.5 ? 'play' : 'play2', inMatch = false, round = 0;
  var START = { play: ['A', 'C', 'A', 'B'], play2: ['A', 'B', 'A', 'C'] }; // 라운드마다 시작하는 절
  var other = function () { return song === 'play' ? 'play2' : 'play'; };
  function begin() { if (inMatch) return; inMatch = true; round = 0; song = other(); BGM.load(song); }

  // 긴장도 0~1: 차가 줄수록 악기가 더해지고 조금씩 빨라짐. 둘만 남거나 원판이 계속 줄어들면 끝까지
  function heatOf(v) {
    if (v.fin || (v.alive <= 2 && v.total > 2)) return 1;
    return Math.min(1, 0.4 + (v.total > 2 ? 0.4 * (v.total - v.alive) / (v.total - 2) : 0) + (v.warn ? 0.15 : 0));
  }

  window.BgmGame = {
    update: function (v) {
      if (!window.BGM) return;
      if (v.mode === 'lobby') { if (inMatch) { inMatch = false; } BGM.load(other()); BGM.muffle(false); BGM.scene('lobby', { fade: 0.6 }); BGM.heat(0.3); return; }
      if (v.phase === 'final') { inMatch = false; BGM.muffle(false); BGM.scene('result', { fade: 0.3, wait: 1.9 }); BGM.heat(0.5); return; } // 우승 소리가 끝난 뒤에
      begin();
      if (v.mode === 'count') { BGM.heat(0.3); if (!round) BGM.scene(null, { fade: 0.5 }); }    // 첫 라운드를 셀 때는 조용히
      else if (v.mode === 'over') { BGM.heat(0.3); if (v.phase === 'board') BGM.muffle(true); } // 점수판이 떠 있는 동안은 먹먹하게 (다음 '출발!'에 확 트임)
      else { if (!round) this.go(); BGM.muffle(false); BGM.heat(heatOf(v)); }
    },
    go: function () {
      if (!window.BGM) return;
      begin(); BGM.muffle(false); BGM.heat(0.4);
      BGM.scene(song, { at: START[song][round++ % 4], fade: 0.06 });
    },
    heatOf: heatOf
  };
})();
