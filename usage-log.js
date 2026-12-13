/* ============================================================
   남씨네 앱 사용기록 (가벼운 버전)
   - 모든 앱(장부앱·사장님앱·인사앱·사업일기·생산뷰어·배송앱)이 같이 씀
   - 기록은 모아뒀다가 1분에 한 번, 또는 앱을 닫을 때 한꺼번에 보냄
     → 클릭할 때마다 서버에 보내지 않으니 앱 속도에 영향 없음
   - 장부 GAS와 완전히 분리된 "사용기록 전용 GAS"로만 보냄
     → 장부 데이터 저장/불러오기와 서로 간섭하지 않음
   - LOG_URL이 비어 있으면 아무것도 하지 않음 (켜기 전까지 영향 0)
   기록하는 것: 앱 열기/닫기, 버튼·탭 클릭, 검색(떡 이름만 내용 기록),
               저장까지 걸린 시간, 에러
   기록하지 않는 것: 키 입력 내용, 고객 이름·전화번호, 화면 스크롤
   ============================================================ */
(function () {
  // ▼▼▼ 사용기록 GAS 배포 후, 주소를 여기 한 곳에만 붙여넣으세요 ▼▼▼
  var LOG_URL = 'https://script.google.com/macros/s/AKfycbzGLXt09IBiyHzECPDPflJPUpgvIHC9JOhKV7qgSowDFfOyUwv_wGT8M7E_Y2dnDme2/exec';
  // ▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲

  if (!LOG_URL || window.__usageLog) return;

  var cur = document.currentScript;
  var APP = (cur && cur.getAttribute('data-app')) ||
    (location.pathname.split('/').pop() || 'index.html').replace('.html', '');
  var QKEY = 'ul_queue', MAXQ = 400, FLUSH_MS = 60000;

  function ls(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; }
  }
  var dev = ls('ul_dev');
  if (!dev) {
    dev = (/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? '폰' : 'PC') + '-' +
      Math.random().toString(36).slice(2, 6);
    ls('ul_dev', dev);
  }
  var sid = Math.random().toString(36).slice(2, 8);

  var queue = [];
  try { queue = JSON.parse(ls(QKEY) || '[]') || []; } catch (e) { queue = []; }

  function now() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  // 숫자 4자리 이상(전화번호·주문번호 등)은 가림
  function mask(s, max) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    s = s.replace(/\d{4,}/g, function (m) { return m.length >= 10 ? '#' : '#'.repeat(Math.min(m.length, 4)); });
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  // [시각, 앱, 기기, 이벤트, 화면, 동작, 내용, 직원, 소요초, 세션]
  function log(ev, screen, action, detail, staff, secs) {
    queue.push([now(), APP, dev, ev, screen || '', action || '', detail || '', staff || '', secs == null ? '' : secs, sid]);
    if (queue.length > MAXQ) queue = queue.slice(-MAXQ);
    ls(QKEY, JSON.stringify(queue));
  }

  function flush() {
    if (!queue.length) return;
    var batch = queue.slice(0, 200);
    var body = JSON.stringify({ rows: batch });
    var ok = false;
    try {
      if (navigator.sendBeacon) ok = navigator.sendBeacon(LOG_URL, new Blob([body], { type: 'text/plain' }));
    } catch (e) { ok = false; }
    if (!ok) {
      try {
        fetch(LOG_URL, { method: 'POST', mode: 'no-cors', keepalive: true, body: body,
          headers: { 'Content-Type': 'text/plain' } });
        ok = true;
      } catch (e) { ok = false; }
    }
    if (ok) { queue = queue.slice(batch.length); ls(QKEY, JSON.stringify(queue)); }
  }

  // 지금 보고 있는 화면(탭/패널/모달) 이름
  function screenOf(el) {
    var p = el && el.closest && el.closest('[id^="panel-"], .panel, .modal, [class*="modal"], [class*="Modal"], section[id]');
    if (!p) return '';
    return (p.id || (typeof p.className === 'string' ? p.className.split(' ')[0] : '')).replace(/^panel-/, '');
  }
  // 화면 안의 담당 직원 선택값
  function staffOf(el) {
    var p = el && el.closest && el.closest('[id^="panel-"], .panel, .modal, [class*="modal"]');
    if (!p) return '';
    var s = p.querySelector('select[id$="staffName"], select.staff-select-auto, input[id$="staffName"]');
    if (!s) return '';
    if (s.tagName === 'SELECT') { var o = s.options[s.selectedIndex]; return o ? mask(o.text, 15) : ''; }
    return mask(s.value, 15);
  }

  var SAVE_RE = /(save|submit|register|confirm|complete|addOrder|finish)/i;
  var SAVE_TXT = /(저장|접수|등록|완료)/;
  var starts = {};   // 화면별 첫 입력 시각 → 저장까지 걸린 시간 계산용

  // ── 클릭: 버튼·탭·onclick 있는 것만 (빈 곳 클릭·스크롤은 기록 안 함)
  document.addEventListener('click', function (e) {
    try {
      var el = e.target.closest && e.target.closest('button, a, [onclick], [role="button"], input[type="button"], input[type="submit"]');
      if (!el) return;
      var fn = el.getAttribute('onclick') || '';
      fn = fn.split(';')[0].replace(/\(\s*(this|event)\s*\)/, '()');
      fn = fn.replace(/(['"])([^'"]{0,40})\1/g, function (m, q, v) { return q + mask(v, 20) + q; });
      fn = mask(fn, 60);
      var isBtn = /^(BUTTON|A|INPUT)$/.test(el.tagName);
      // 카드처럼 큰 영역(고객 이름이 들어있을 수 있음)은 글자 대신 함수 이름만
      var txt = isBtn ? mask(el.textContent || el.value || '', 25) : '';
      var scr = screenOf(el);
      var secs = null, staff = '';
      if (SAVE_RE.test(fn) || SAVE_TXT.test(txt)) {
        if (starts[scr]) { secs = Math.round((Date.now() - starts[scr]) / 1000); delete starts[scr]; }
        staff = staffOf(el);
      }
      log('클릭', scr, txt || fn, txt ? fn : '', staff, secs);
    } catch (err) { /* 기록 실패는 무시 — 앱 동작에 영향 주지 않음 */ }
  }, { capture: true, passive: true });

  // ── 입력 시작 시각만 메모 (입력 내용은 저장 안 함) + 검색
  var searchTimers = {};
  document.addEventListener('input', function (e) {
    try {
      var t = e.target;
      if (!t || !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      var scr = screenOf(t);
      if (!starts[scr]) starts[scr] = Date.now();
      var ph = t.getAttribute('placeholder') || '';
      if (t.tagName !== 'INPUT' || t.readOnly || ph.indexOf('검색') < 0) return;
      var key = t.id || ph;
      clearTimeout(searchTimers[key]);
      searchTimers[key] = setTimeout(function () {
        try {
          var term = (t.value || '').trim();
          if (!term) return;
          // 떡·품목·동 이름 검색만 검색어 기록, 고객/거래처 검색은 글자 수만
          var safe = /(떡|품목|동 이름)/.test(ph) && !/(이름, 전화|받는분|고인)/.test(ph);
          var box = t.closest('[id^="panel-"], .panel, .modal, [class*="modal"]');
          var empty = '';
          // ① 검색창 바로 옆 드롭다운이 비었거나 숨겨졌으면 결과 없음
          var dd = t.parentElement && t.parentElement.querySelector('[id*="ropdown"], [class*="ropdown"], [id*="uggest"], [id*="Results"]');
          if (dd && dd !== t) {
            // 이미 다른 곳을 눌렀으면(결과를 골랐을 수 있음) 판단 보류
            if (document.activeElement === t && (dd.style.display === 'none' || !dd.children.length)) empty = '결과없음';
          } else if (t.list && t.list.options) {
            // ② datalist 검색창이면 일치하는 항목 수로 판단
            var hit = 0;
            for (var i = 0; i < t.list.options.length && !hit; i++) if ((t.list.options[i].value || '').indexOf(term) >= 0) hit = 1;
            if (!hit) empty = '결과없음';
          } else if (box) { var it = box.innerText || ''; empty = (it.indexOf('결과 없') >= 0 || it.indexOf('결과가 없') >= 0) ? '결과없음' : ''; }
          log(empty ? '검색실패' : '검색', scr, t.id || mask(ph, 20), safe ? mask(term, 20) : '(' + term.length + '글자)', '', null);
        } catch (err) {}
      }, 1500);
    } catch (err) {}
  }, { capture: true, passive: true });

  // ── 에러 (같은 에러는 한 번만, 앱 한 번 열 때 최대 5개)
  var errSeen = {}, errCount = 0;
  function logErr(msg, where) {
    msg = mask(msg, 120);
    if (errSeen[msg] || errCount >= 5) return;
    errSeen[msg] = 1; errCount++;
    log('에러', '', msg, mask(where, 60), '', null);
  }
  window.addEventListener('error', function (e) {
    try {
      var tg = e.target, res = tg && tg !== window && (tg.src || tg.href);
      if (res) logErr('파일 로드 실패', String(res).split('?')[0].split('/').slice(2, 3).concat(String(res).split('?')[0].split('/').pop()).join('/'));
      else logErr(e.message || '에러', (e.filename || '').split('/').pop() + ':' + (e.lineno || ''));
    } catch (err) {}
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    try { var r = e.reason; logErr((r && (r.message || r)) || 'Promise 에러', 'promise'); } catch (err) {}
  });

  // ── 앱 열기/닫기 (안 쓰는 앱 파악용)
  var shownAt = Date.now();
  log('열기', '', document.title ? mask(document.title, 30) : APP, '', '', null);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      log('닫기', '', '', '', '', Math.round((Date.now() - shownAt) / 1000));
      flush();
    } else {
      shownAt = Date.now();
      log('다시보기', '', '', '', '', null);
    }
  });
  window.addEventListener('pagehide', flush);
  setInterval(flush, FLUSH_MS);
  setTimeout(flush, 5000); // 지난번에 못 보낸 기록이 있으면 시작 직후 전송

  window.__usageLog = { log: log, flush: flush, device: dev };
})();
