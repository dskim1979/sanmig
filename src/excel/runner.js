// MAKUS NEXUS AIX Excel edition runner.
// The VBA macro writes run.html = [input blocks] + [engine + this file] and opens it with
// headless Edge/Chrome (--dump-dom). This script runs the same engine as nexus-aix.html and
// replaces the page with "SANMIG_B64:<xlsx as base64>:SANMIG_END SANMIG_INFO:<summary>:SANMIG_END".
(function () {
  'use strict';
  var S = window.SANMIG;
  var unsafe = function (t) { return String(t || '').replace(/<\\([\/!])/g, '<$1'); };
  function blocks(set) {
    return Array.prototype.slice.call(document.querySelectorAll('script[type="text/plain"][data-set="' + set + '"]')).map(function (el) {
      return { name: el.getAttribute('data-name') || '', text: unsafe(el.textContent) };
    }).filter(function (b) { return b.text.trim(); });
  }
  function val(id) { var el = document.getElementById(id); return el ? unsafe(el.textContent).trim() : ''; }
  function b64(bytes) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function out(kind, payload, info) {
    var t = 'SANMIG_' + kind + ':' + payload + ':SANMIG_END';
    if (info) t += '\nSANMIG_INFO:' + info + ':SANMIG_END';
    document.documentElement.innerHTML = '<head></head><body></body>';
    var pre = document.createElement('pre');
    pre.id = 'sanmig-out';
    pre.textContent = t;
    document.body.appendChild(pre);
  }
  try {
    var mode = val('sanmig-mode') || 'plan';
    var title = val('sanmig-title') || undefined;
    var names = function (a) { return a.map(function (x) { return x.name; }); };
    var before = blocks('before');
    if (!before.length) throw new Error('이관 전 입력 시트가 비어 있습니다. "이관 전 파일 불러오기"로 collect.sh 결과를 넣으세요.');
    if (mode === 'verify') {
      var after = blocks('after');
      if (!after.length) throw new Error('이관 후 입력 시트가 비어 있습니다. "이관 후 파일 불러오기"로 작업 후 다시 수집한 결과를 넣으세요.');
      var V = S.verify(S.parse(before), S.parse(after));
      var vs = S.verifySheets(V, { title: title, inputs: { before: names(before), after: names(after) } });
      vs.forEach(function (sh) { sh.name = '완료_' + sh.name; });
      var vsum = V.summary;
      out('B64', b64(S.xlsxBytes(vs, { title: title })),
        (V.verdict === 'ok' ? '이관 완료' : V.verdict === 'warn' ? '이관 완료 (경고 있음)' : '미완료 또는 문제 있음') + ' / 통과 ' + vsum.ok + ', 경고 ' + vsum.warn + ', 실패 ' + vsum.fail);
    } else {
      var hosts = S.parse(before);
      if (!hosts.length) throw new Error('읽을 수 있는 명령 출력을 찾지 못했습니다. collect.sh 결과 전체를 넣었는지 확인하세요.');
      var A = S.analyze(hosts, { pairs: val('sanmig-pairs') });
      var P = S.plan(A);
      var sm = P.summary;
      out('B64', b64(S.xlsxBytes(S.planSheets(P, { title: title, inputs: names(before) }), { title: title })),
        '서버 ' + sm.hosts + '대, 이관 대상 ' + sm.units + '개, 신규 LUN ' + sm.lunsReady + '/' + sm.luns + ', 위험(높음) ' + sm.high + '건, 런북 ' + P.steps.length + '단계' +
        (hosts.some(function (h) { return h.missing.length; }) ? ' / 일부 수집 누락: "분석" 시트 2행 참고' : ''));
    }
  } catch (err) {
    out('ERR', String(err && err.message || err).replace(/:SANMIG_END/g, ''));
  }
})();
