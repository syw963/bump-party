// 접속 비밀번호 확인 — GitHub Pages처럼 웹에 올렸을 때만 걸려요.
//  - 내 컴퓨터(localhost)나 같은 와이파이 주소(192.168.x.x 등)로 열면 그냥 통과해요. 게임 서버(node server.js)로 하는 경기는 그대로예요.
//  - 비밀번호는 gate-config.js에 "암호화된 값"으로만 들어 있어요. 바꿀 때는 gate-admin.html을 쓰세요.
//  - 한 번 맞게 넣으면 그 기기(브라우저)에 저장돼서 다시 묻지 않아요. 비밀번호가 바뀌면 다시 물어요.
//  - 주의: 공개 저장소의 정적 페이지라, 소스를 직접 받아 가는 사람까지 막지는 못해요. "접속 조건" 정도의 잠금이에요.
(function () {
  'use strict';
  var SALT = 'kart-party:';      // 카트 파티와 같은 방식으로 암호화 → 같은 비밀번호를 쓸 수 있어요 (gate-config.js의 hash가 같으면 같은 비밀번호)
  var KEY = 'bump-gate-pw';
  var KART_KEY = 'kart-gate-pw';  // 같은 웹 주소(아이디.github.io)의 카트 연습에서 이미 넣은 비밀번호가 맞으면 다시 묻지 않음

  // ---------- SHA-256 (http 주소에서도 되도록 직접 계산) ----------
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function sha256(bytes) { // 바이트 배열 → 16진수 글자 64개
    var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var len = bytes.length, total = ((len + 9 + 63) >> 6) << 6, m = new Uint8Array(total), w = new Array(64), i, j;
    for (i = 0; i < len; i++) m[i] = bytes[i];
    m[len] = 0x80;
    var bits = len * 8;
    m[total - 4] = bits >>> 24; m[total - 3] = bits >>> 16; m[total - 2] = bits >>> 8; m[total - 1] = bits;
    m[total - 5] = Math.floor(len / 0x20000000);
    for (i = 0; i < total; i += 64) {
      for (j = 0; j < 16; j++) w[j] = (m[i + j * 4] << 24) | (m[i + j * 4 + 1] << 16) | (m[i + j * 4 + 2] << 8) | m[i + j * 4 + 3];
      for (j = 16; j < 64; j++) {
        var x = w[j - 15], y = w[j - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7];
      for (j = 0; j < 64; j++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var t1 = (k + S1 + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + k) | 0;
    }
    var out = '';
    for (i = 0; i < 8; i++) out += ('0000000' + (h[i] >>> 0).toString(16)).slice(-8);
    return out;
  }
  function utf8(s) {
    if (window.TextEncoder) return new TextEncoder().encode(s);
    var e = unescape(encodeURIComponent(s)), a = new Uint8Array(e.length);
    for (var i = 0; i < e.length; i++) a[i] = e.charCodeAt(i);
    return a;
  }

  // ---------- 비밀번호 ----------
  function clean(pw) { // 앞뒤 빈칸은 버리고, 한글은 기기마다 같은 모양으로 맞춤
    pw = String(pw == null ? '' : pw).replace(/^\s+|\s+$/g, '');
    return pw.normalize ? pw.normalize('NFC') : pw;
  }
  function hashOf(pw) { return sha256(utf8(SALT + clean(pw))); }
  function config() { return window.BUMP_GATE || null; }
  function ok(pw) { var c = config(); return !!(c && c.hash && hashOf(pw) === String(c.hash).toLowerCase()); }
  function read(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function saved() { var a = read(KEY), b; if (a && ok(a)) return a; b = read(KART_KEY); return b && ok(b) ? b : a; } // 범퍼 쪽에 저장한 것, 아니면 카트 쪽
  function save(pw) { try { localStorage.setItem(KEY, clean(pw)); return true; } catch (e) { return false; } }
  function forget() { try { localStorage.removeItem(KEY); } catch (e) { /* 저장을 못 쓰는 브라우저 */ } }

  // ---------- 어디서 열었나 ----------
  function isLocal() { // 내 컴퓨터 · 같은 와이파이로 연 것이면 true
    var h = location.hostname;
    if (location.protocol === 'file:' || h === '' || h === 'localhost' || h === '[::1]') return true;
    if (h.indexOf('.') < 0 || /\.local$/.test(h)) return true; // 컴퓨터 이름으로 연 경우
    return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h);
  }
  function needed() { // 비밀번호를 물어야 하는 곳인가
    var c = config();
    if (isLocal()) return false;
    if (c && c.on === false) return false; // 설정에서 잠금을 꺼 둠
    return true; // 설정을 못 읽었을 때도 잠가 둠
  }

  var src = (document.currentScript && document.currentScript.src) || '';
  var base = src.replace(/[^\/]*$/, ''); // 이 파일이 있는 폴더

  function check() { // 잠긴 페이지 맨 위에서 부름: 통과 못 하면 비밀번호 화면으로 보냄
    if (!needed() || ok(saved())) return;
    document.documentElement.style.visibility = 'hidden';
    location.replace(base + 'gate.html?next=' + encodeURIComponent(location.href));
  }

  window.BumpGate = { hashOf: hashOf, clean: clean, ok: ok, saved: saved, save: save, forget: forget, needed: needed, isLocal: isLocal, config: config, check: check, base: base };

  // 설정 파일은 늘 새로 받아 와요(비밀번호를 바꾸면 바로 적용되게). 그 다음에 확인을 돌려요.
  document.write('<script src="' + base + 'gate-config.js?t=' + Date.now() + '"><\/script>' +
    (window.BUMP_GATE_NO_CHECK ? '' : '<script>BumpGate.check();<\/script>'));
})();
