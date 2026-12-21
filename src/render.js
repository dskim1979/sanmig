// MAKUS NEXUS AIX render: Korean HTML reports (plan/runbook and post-migration verification).
// Each report is one self-contained HTML file (inline CSS/JS, no external resources).
(function (G) {
  'use strict';
  const S = G.SANMIG;
  const e = (s) => S.esc(s);
  const fmt = S.fmtMB;

  const CSS = `
:root{--bg:#f6f6f3;--fg:#1c1c1a;--mut:#6b6b65;--card:#fff;--line:#e2e1dc;--soft:#efeee9;--code:#f3f2ee;
--acc:#2f6fb3;--acc2:#9bbbe0;--ok:#25734a;--okbg:#e7f4ec;--warn:#a1620b;--warnbg:#fbf1df;--bad:#b23a2a;--badbg:#fbe9e6}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#161615;--fg:#ecebe6;--mut:#9b9a94;--card:#1f1f1d;--line:#34332f;--soft:#2a2a27;--code:#262623;
--acc:#7fb0e6;--acc2:#3d5f86;--ok:#7cc79b;--okbg:#1c2d23;--warn:#e7b562;--warnbg:#2f2717;--bad:#ee8b78;--badbg:#341f1b}}
:root[data-theme=dark]{--bg:#161615;--fg:#ecebe6;--mut:#9b9a94;--card:#1f1f1d;--line:#34332f;--soft:#2a2a27;--code:#262623;
--acc:#7fb0e6;--acc2:#3d5f86;--ok:#7cc79b;--okbg:#1c2d23;--warn:#e7b562;--warnbg:#2f2717;--bad:#ee8b78;--badbg:#341f1b}
*{box-sizing:border-box}
body{background:var(--bg);color:var(--fg);font:14px/1.6 "Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR","NanumGothic",system-ui,sans-serif;margin:0;padding:24px 16px 48px}
main{max-width:1120px;margin:auto}
h1{font-size:22px;margin:0 0 2px;letter-spacing:-.2px}
h2{font-size:17px;margin:36px 0 10px;padding-bottom:6px;border-bottom:2px solid var(--line);scroll-margin-top:56px}
h3{font-size:14.5px;margin:20px 0 8px}
.mut{color:var(--mut)}.small{font-size:12.5px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 16px;overflow-x:auto}
table{border-collapse:collapse;width:100%}
th{font-weight:600;color:var(--mut);font-size:12.5px;background:var(--soft);white-space:nowrap}
td,th{padding:6px 9px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
tr:last-child td{border-bottom:0}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.mono,td.mono{font-family:ui-monospace,Consolas,"D2Coding",monospace;font-size:12.5px;word-break:break-all}
.verdict{border-radius:10px;padding:16px 20px;margin:16px 0 8px;border:1px solid var(--line);border-left:6px solid var(--mut);background:var(--card)}
.verdict.ok{border-left-color:var(--ok);background:var(--okbg)}.verdict.warn{border-left-color:var(--warn);background:var(--warnbg)}.verdict.bad{border-left-color:var(--bad);background:var(--badbg)}
.verdict .t{font-size:19px;font-weight:700}.verdict.ok .t{color:var(--ok)}.verdict.warn .t{color:var(--warn)}.verdict.bad .t{color:var(--bad)}
.verdict ul{margin:8px 0 0;padding-left:20px}.verdict li{margin:2px 0}
.badge{display:inline-block;font-size:12px;font-weight:600;padding:0 8px;border-radius:999px;border:1px solid currentColor;white-space:nowrap;line-height:20px}
.badge.ok{color:var(--ok)}.badge.warn{color:var(--warn)}.badge.bad{color:var(--bad)}.badge.neutral{color:var(--mut)}.badge.acc{color:var(--acc)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;margin:10px 0}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px}
.kpi .l{color:var(--mut);font-size:12.5px}.kpi .v{font-size:21px;font-weight:700;font-variant-numeric:tabular-nums;margin:2px 0}
.kpi .s{color:var(--mut);font-size:12px}.kpi.ok .v{color:var(--ok)}.kpi.warn .v{color:var(--warn)}.kpi.bad .v{color:var(--bad)}
nav.top{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 0;margin:12px 0 0;display:flex;gap:4px 14px;flex-wrap:wrap;font-size:13px}
nav.top a{color:var(--acc);text-decoration:none}nav.top a:hover{text-decoration:underline}
.tools{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 10px;align-items:center}
.tools select,.tools input,button{font:inherit;padding:4px 10px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--fg)}
button{cursor:pointer}button:hover{border-color:var(--acc);color:var(--acc)}
.phase{margin:22px 0 8px;padding:10px 14px;border-radius:8px;background:var(--soft)}
.phase .pt{font-weight:700;font-size:15px}.phase .pd{color:var(--mut);font-size:13px}
.step{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 16px;margin:10px 0}
.step.down{border-left:5px solid var(--bad)}.step.warn{border-left:5px solid var(--warn)}
.step .h{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.step .no{font-weight:700;font-variant-numeric:tabular-nums;color:var(--acc)}
.step .title{font-weight:700}
.step .who{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;color:var(--mut)}
.step .why{margin:6px 0 4px;color:var(--fg)}
.step ul{margin:4px 0;padding-left:20px}
.cmdwrap{position:relative;margin:8px 0}
pre.cmd{background:var(--code);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:0;overflow-x:auto;font:12.5px/1.55 ui-monospace,Consolas,"D2Coding",monospace;white-space:pre}
pre.cmd .c{color:var(--mut)}pre.cmd .ph{color:var(--bad);font-weight:700}
.copy{position:absolute;top:6px;right:6px;font-size:12px;padding:2px 8px;opacity:.85}
details summary{cursor:pointer;color:var(--acc);margin:4px 0}
details.rb summary{color:var(--warn)}
.check{display:flex;gap:10px;align-items:flex-start;padding:6px 0;border-bottom:1px solid var(--line)}
.check:last-child{border-bottom:0}.check input{margin-top:4px;width:16px;height:16px}
.check.done label{color:var(--mut);text-decoration:line-through}
.lv{font-weight:700}.lv.high{color:var(--bad)}.lv.mid{color:var(--warn)}.lv.low{color:var(--mut)}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}
.sign{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:10px}.sign div{border:1px solid var(--line);border-radius:8px;padding:10px;min-height:70px;background:var(--card)}
footer{margin-top:36px;color:var(--mut);font-size:12px;border-top:1px solid var(--line);padding-top:10px}
.hide{display:none!important}
@media (max-width:640px){body{padding:16px 16px 40px}.sign{grid-template-columns:1fr}}
@media print{body{background:#fff;padding:0;font-size:12px}nav.top,.tools,.copy{display:none}.step,.card,.kpi,.verdict,tr{break-inside:avoid}h2{break-after:avoid}details>*{display:block}details:not([open])>summary~*{display:block}pre.cmd{white-space:pre-wrap}}
`;

  const JS = `
(function(){
  var KEY='sanmig:'+(document.body.getAttribute('data-id')||'');
  function store(){try{return JSON.parse(localStorage.getItem(KEY)||'{}')}catch(e){return {}}}
  function save(o){try{localStorage.setItem(KEY,JSON.stringify(o))}catch(e){}}
  document.querySelectorAll('.copy').forEach(function(b){b.addEventListener('click',function(){
    var t=b.parentNode.querySelector('pre').innerText;
    var done=function(){b.textContent='복사됨';setTimeout(function(){b.textContent='복사'},1200)};
    if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(done,function(){fallback(t);done()})}else{fallback(t);done()}
  })});
  function fallback(t){var a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();try{document.execCommand('copy')}catch(e){}document.body.removeChild(a)}
  var st=store();
  document.querySelectorAll('.check input').forEach(function(c){
    if(st[c.id]){c.checked=true;c.parentNode.classList.add('done')}
    c.addEventListener('change',function(){var o=store();o[c.id]=c.checked;save(o);c.parentNode.classList.toggle('done',c.checked)})
  });
  var hs=document.getElementById('hostsel');
  if(hs){hs.addEventListener('change',function(){var v=hs.value;
    document.querySelectorAll('.step').forEach(function(s){s.classList.toggle('hide',!!v&&s.getAttribute('data-host')!==v)});
    document.querySelectorAll('.phase').forEach(function(p){var n=p.getAttribute('data-phase');var any=[].some.call(document.querySelectorAll('.step[data-phase="'+n+'"]'),function(s){return!s.classList.contains('hide')});p.classList.toggle('hide',!any)});
  })}
  var dl=document.getElementById('dlhost');
  if(dl){dl.addEventListener('click',function(){
    var v=hs?hs.value:'';var out=['#!/bin/ksh','# MAKUS NEXUS AIX 런북'+(v?' - '+v:''),'# 이 파일은 참고용입니다. 한 번에 실행하지 말고 단계별로 확인하며 복사해 쓰세요.','echo "단계별로 확인하며 실행하세요"; exit 1',''];
    document.querySelectorAll('.step').forEach(function(s){if(v&&s.getAttribute('data-host')!==v)return;
      out.push('# ================================================================');
      out.push('# ['+s.getAttribute('data-no')+'] '+s.getAttribute('data-host')+' ('+s.getAttribute('data-runas')+') '+s.querySelector('.title').innerText);
      out.push('# ================================================================');
      s.querySelectorAll('pre.cmd.main').forEach(function(p){out.push(p.innerText)});out.push('')});
    var b=new Blob([out.join('\\n')],{type:'text/plain;charset=utf-8'});var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='nexus_aix_runbook'+(v?'_'+v:'')+'.txt';document.body.appendChild(a);a.click();setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},500)
  })}
  var ex=document.getElementById('expand');
  if(ex){ex.addEventListener('click',function(){var open=ex.getAttribute('data-open')!=='1';document.querySelectorAll('main details').forEach(function(d){d.open=open});ex.setAttribute('data-open',open?'1':'0');ex.textContent=open?'모두 접기':'모두 펼치기'})}
  document.querySelectorAll('[data-tsv]').forEach(function(b){b.addEventListener('click',function(){
    var rows=[];document.querySelectorAll('#'+b.getAttribute('data-tsv')+' tr').forEach(function(tr){var c=[];tr.querySelectorAll('th,td').forEach(function(td){c.push(td.innerText.replace(/\\s+/g,' ').trim())});rows.push(c.join('\\t'))});
    fallback(rows.join('\\n'));b.textContent='복사됨 (엑셀에 붙여넣기)';setTimeout(function(){b.textContent='표 복사 (엑셀용)'},1500)})});
  var vf=document.getElementById('vfilter');
  if(vf){vf.addEventListener('change',function(){var v=vf.value;document.querySelectorAll('#checks tr[data-st]').forEach(function(r){r.classList.toggle('hide',!!v&&r.getAttribute('data-st')!==v)})})}
})();`;

  const SIDE = { old: ['기존', 'warn'], new: ['신규', 'ok'], 'spare-old': ['미사용 기존', 'neutral'], internal: ['내장', 'neutral'], defined: ['Defined', 'bad'], other: ['기타', 'neutral'] };
  const KIND = { rootvg: 'rootvg', 'vios-rootvg': 'VIOS rootvg', vg: 'LVM VG', 'vios-vg': 'VIOS VG', 'shared-vg': 'PowerHA 공유 VG', caa: 'CAA 저장소', 'gpfs-fs': 'GPFS 파일시스템', 'gpfs-tb': 'GPFS tiebreaker', 'gpfs-free': 'GPFS 미사용 NSD', 'asm-dg': 'ASM 디스크그룹', 'raw-hdisk': 'Oracle raw hdisk', 'vios-map': 'VIOS 매핑' };
  const METHOD = (u) => ({
    mirror: 'extendvg → mirrorvg → syncvg → unmirrorvg → reducevg', migratepv: 'extendvg → migratepv → reducevg', cspoc: 'C-SPOC: cli_extendvg → cli_mirrorvg → cli_unmirrorvg → cli_reducevg',
  }[u.method] || (u.kind === 'vios-rootvg' ? 'extendvg → mirrorios → unmirrorios → reducevg' : u.kind === 'gpfs-fs' ? 'mmcrnsd → mmadddisk → mmchdisk empty → mmrestripefs -r → mmdeldisk → mmdelnsd'
    : u.kind === 'gpfs-tb' ? 'mmcrnsd → mmchconfig tiebreakerDisks → mmdelnsd' : u.kind === 'gpfs-free' ? 'mmdelnsd' : u.kind === 'asm-dg' ? 'ALTER DISKGROUP ADD + DROP REBALANCE' : u.kind === 'raw-hdisk' ? 'DB 중지 → dd → 링크/rendev 전환'
      : u.kind === 'caa' ? 'clmgr replace repository' : u.method || '-'));

  S.KIND_LABEL = KIND; S.SIDE_LABEL = SIDE; S.methodText = METHOD;

  function page(title, id, body, desc) {
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(title)}</title><meta name="description" content="${e(desc || '')}"><meta name="generator" content="MAKUS NEXUS AIX ${S.VERSION}"><style>${CSS}</style></head>
<body data-id="${e(id)}"><main>${body}</main><script>${JS}</script></body></html>`;
  }
  const kpi = (l, v, s, c) => `<div class="kpi ${c || ''}"><div class="l">${e(l)}</div><div class="v">${e(v)}</div><div class="s">${e(s || '')}</div></div>`;
  const badge = (t, c) => `<span class="badge ${c}">${e(t)}</span>`;
  function cmdBlock(lines, main) {
    const html = lines.map((l) => {
      if (/^\s*#/.test(l) || /^\s*--/.test(l)) return `<span class="c">${e(l)}</span>`;
      const i = l.indexOf('   # ');
      const body = i > 0 ? l.slice(0, i) : l, cm = i > 0 ? l.slice(i) : '';
      return e(body).replace(/&lt;(NEW:[^&]*?|신규[^&]*?|기존[^&]*?|VIOS[^&]*?|vhost|VTD|hdisk[^&]*?)&gt;/g, '<span class="ph">&lt;$1&gt;</span>') + (cm ? `<span class="c">${e(cm)}</span>` : '');
    }).join('\n');
    return `<div class="cmdwrap"><button class="copy" type="button">복사</button><pre class="cmd${main ? ' main' : ''}">${html}</pre></div>`;
  }
  const useText = (d) => (d.use ? S.useText(d.use) + (d.use.fs ? ' / ' + d.use.fs : '') : '');

  // ================================================================== plan report
  S.renderPlan = function (P, meta) {
    meta = meta || {};
    const A = P.A, sm = P.summary;
    const now = meta.now || new Date();
    const stamp = fmtDate(now);
    const title = meta.title || 'SAN 스토리지 이관 계획';
    const high = P.risks.filter((r) => r.level === 'high');
    const ph = A.units.some((u) => u.placeholders);
    let vc = 'ok', vt = '바로 검토를 시작할 수 있는 계획입니다';
    if (ph) { vc = 'warn'; vt = '신규 LUN이 아직 다 보이지 않아 일부 명령이 자리표시자(<NEW:…>)입니다'; }
    if (high.length) { vc = 'bad'; vt = `진행 전에 해결할 항목이 ${high.length}건 있습니다`; }
    if (!A.units.length) { vc = 'warn'; vt = '이관할 대상을 찾지 못했습니다'; }
    const adv = [];
    adv.push(`기존 스토리지: ${sm.oldStorage.join(', ') || '확인 안 됨'} → 신규 스토리지: ${sm.newStorage.join(', ') || '아직 안 보임 (LUN 요청서 참고)'}`);
    adv.push(sm.offlineUnits.length ? `다운타임이 필요한 대상: ${sm.offlineUnits.join(', ')}. 나머지는 업무 중에 옮길 수 있습니다.` : '모든 대상을 업무 중(온라인)에 옮길 수 있습니다. 재부팅 시험·드라이버 전환 같은 선택 작업만 정비 창이 필요합니다.');
    if (sm.luns) adv.push(`신규 LUN ${sm.lunsReady}/${sm.luns}개 짝이 정해졌습니다.` + (sm.lunsReady < sm.luns ? ' 나머지는 "신규 LUN 요청서"대로 할당받은 뒤 다시 수집해 넣으세요.' : ''));
    for (const r of high.slice(0, 4)) adv.push(`[높음] ${r.where}: ${r.text}`);
    if (high.length > 4) adv.push(`그 밖의 높음 ${high.length - 4}건은 "위험 요소" 표를 보세요.`);
    if (!A.units.length) adv.push('수집 결과에 기존 스토리지에서 쓰이는 디스크가 없거나 수집이 부족합니다. collect.sh 결과 전체를 넣었는지 확인하세요.');

    const b = [];
    b.push(`<header><div class="mut small">MAKUS NEXUS AIX ${e(S.VERSION)} · AIX SAN 스토리지 이관 계획서 · ${e(stamp)}</div><h1>${e(title)}</h1>
<div class="mut">${e(A.hosts.map((h) => h.name + (h.role === 'vios' ? '(VIOS)' : '')).join(', '))}</div></header>`);
    b.push(`<nav class="top"><a href="#sum">요약</a><a href="#ana">분석</a><a href="#plan">이관 계획</a><a href="#lun">LUN 요청서</a><a href="#risk">위험 요소</a><a href="#pre">사전 점검</a><a href="#run">런북</a><a href="#rb">되돌리기</a><a href="#post">사후 점검</a></nav>`);
    b.push(`<h2 id="sum">요약</h2><section class="verdict ${vc}"><div class="t">${e(vt)}</div><ul>${adv.map((x) => `<li>${e(x)}</li>`).join('')}</ul></section>`);
    b.push('<div class="grid">' + kpi('서버', sm.hosts, sm.vios ? `VIOS ${sm.vios}대 포함` : 'LPAR') + kpi('이관 대상', sm.units, 'VG·파일시스템·디스크그룹 등') +
      kpi('신규 LUN 준비', `${sm.lunsReady}/${sm.luns}`, sm.lunsReady < sm.luns ? '할당 필요' : '모두 짝 지어짐', sm.lunsReady < sm.luns ? 'warn' : 'ok') +
      kpi('기존 LUN 용량', fmt(sm.oldMB), '이관 대상 합계') + kpi('다운타임 작업', sm.downtime.length, sm.offlineUnits.length ? '필수 포함' : '선택 작업만', sm.offlineUnits.length ? 'warn' : '') +
      kpi('위험(높음)', sm.high, sm.high ? '진행 전 해결' : '없음', sm.high ? 'bad' : 'ok') + '</div>');
    if (meta.inputs && meta.inputs.length) b.push(`<p class="mut small">입력: ${e(meta.inputs.join(', '))}</p>`);

    // ---- analysis
    b.push('<h2 id="ana">현재 구성 분석</h2>');
    b.push('<div class="card"><table><tr><th>호스트</th><th>역할</th><th>OS / IOS</th><th>LPAR</th><th>경로 드라이버</th><th class="n">기존</th><th class="n">신규</th><th>구성</th><th>수집 누락</th></tr>' +
      A.hosts.map((h) => {
        const ds = Object.values(h.disks);
        const drv = S.uniq(ds.filter((d) => S.isSan(d.storage) || d.virtual).map((d) => d.driver)).join(', ');
        const conf = [h.gpfs ? 'GPFS ' + (h.gpfs.cluster || '') : '', h.ha ? 'PowerHA ' + (h.ha.cluster || '') : '', h.oracle ? 'Oracle' + (h.oracle.asm.length ? '+ASM' : '') : '', h.vios ? `vhost ${Object.keys(h.vios.vhosts).length}, NPIV ${h.vios.npiv.length}` : '', h.npivVios ? 'NPIV 클라이언트' : '', ds.some((d) => d.virtual) ? 'vSCSI 클라이언트' : ''].filter(Boolean).join(' · ');
        return `<tr><td><b>${e(h.name)}</b></td><td>${h.role === 'vios' ? 'VIOS' : 'LPAR'}</td><td class="mono">${e(h.oslevel || '-')}${h.ioslevel ? '<br>IOS ' + e(h.ioslevel) : ''}</td><td>${h.lparId != null ? e(h.lparId) : '-'}</td><td>${e(drv || '-')}${h.pkgs.sddpcm ? ' ' + badge('SDDPCM', 'warn') : ''}</td>
<td class="n">${ds.filter((d) => d.side === 'old').length}</td><td class="n">${ds.filter((d) => d.side === 'new').length}</td><td class="small">${e(conf || '-')}</td><td class="small">${h.missing.length ? `<span class="lv mid">${e(h.missing.join(', '))}</span>` : '<span class="mut">없음</span>'}</td></tr>`;
      }).join('') + '</table></div>');
    for (const h of A.hosts) {
      const ds = S.sortNat(Object.keys(h.disks)).map((n) => h.disks[n]);
      b.push(`<details${A.hosts.length <= 2 ? ' open' : ''}><summary><b>${e(h.name)}</b> 디스크 ${ds.length}개 · VG ${Object.keys(h.vgs).length}개</summary><div class="card"><table>
<tr><th>디스크</th><th class="n">크기</th><th>스토리지</th><th>구분</th><th>용도</th><th>일련번호 / UDID</th><th>reserve</th><th class="n">qdepth</th><th>경로</th><th>드라이버</th></tr>` +
        ds.map((d) => {
          const sd = SIDE[d.side] || ['?', 'neutral'];
          const en = d.paths.filter((p) => p.status === 'Enabled').length;
          const back = d.backing ? '<br><span class="mut small">← ' + d.backing.map((x) => e(x.vios + ':' + x.disk)).join(', ') + '</span>' : '';
          return `<tr><td class="mono">${e(d.name)}${d.boot || d.name === h.bootDisk ? ' ' + badge('boot', 'acc') : ''}</td><td class="n">${fmt(d.sizeMB)}</td><td class="small">${e(S.STORAGE_LABEL[d.storage] || d.storage)}${back}</td><td>${badge(sd[0], sd[1])}</td>
<td class="small">${e(useText(d) || (d.pvid ? 'PVID만 있음' : '-'))}</td><td class="mono small">${e(d.serial || (d.uid ? S.stripVscsi(d.uid) : '-'))}</td><td class="small">${e(d.reserve || '-')}</td><td class="n">${d.qd != null ? d.qd : '-'}</td>
<td class="small">${d.paths.length ? `${en}/${d.paths.length}` + (en < d.paths.length ? ' ' + badge('확인', 'warn') : '') : '-'}</td><td class="small">${e(d.driver)}</td></tr>`;
        }).join('') + '</table></div>');
      const vgs = Object.values(h.vgs);
      if (vgs.length) {
        b.push('<div class="card" style="margin-top:8px"><table><tr><th>VG</th><th>상태</th><th>유형</th><th class="n">PP</th><th class="n">전체 / 사용</th><th class="n">사본</th><th>쿼럼</th><th class="n">STALE</th><th>PV</th><th>파일시스템 / LV</th></tr>' +
          vgs.map((v) => {
            const lvs = v.lvs.map((n) => h.lvs[n]).filter(Boolean);
            const fsl = lvs.filter((l) => l.mount && l.mount !== 'N/A').map((l) => l.mount);
            const raw = lvs.filter((l) => l.oracle).map((l) => l.name);
            return `<tr><td><b>${e(v.name)}</b></td><td>${v.active ? '활성' : '<span class="mut">비활성</span>'}${v.concurrent ? ' ' + badge('ECVG', 'acc') : ''}</td><td class="small">${e(v.vgType || '-')}</td><td class="n">${v.ppMB ? v.ppMB + 'MB' : '-'}</td>
<td class="n">${v.totalPP && v.ppMB ? fmt(v.totalPP * v.ppMB) + ' / ' + fmt(v.usedPP * v.ppMB) : '-'}</td><td class="n">${v.copies || '-'}</td><td class="small">${e(v.quorum || '-')}</td><td class="n">${v.stalePP ? `<span class="lv high">${v.stalePP}</span>` : v.info ? 0 : '-'}</td>
<td class="mono small">${e(v.pvs.map((p) => p.name).join(' '))}</td><td class="small">${e(fsl.slice(0, 8).join(', '))}${fsl.length > 8 ? ' 외 ' + (fsl.length - 8) : ''}${raw.length ? '<br>Oracle raw LV: ' + e(raw.join(', ')) : ''}</td></tr>`;
          }).join('') + '</table></div>');
      }
      b.push('</details>');
    }
    // GPFS
    const gcl = {};
    for (const h of A.hosts) if (h.gpfs) (gcl[h.gpfs.clusterId || h.gpfs.cluster] = gcl[h.gpfs.clusterId || h.gpfs.cluster] || []).push(h);
    for (const hs of Object.values(gcl)) {
      const g = hs[0].gpfs;
      b.push(`<h3>GPFS 클러스터 ${e(g.cluster || '')} <span class="mut small">저장소 ${e(g.repo || '-')} · tiebreaker ${e(g.tiebreakers.join(';') || '없음')} · 노드 ${e(g.state.map((s) => s.node + '=' + s.state).join(', '))}</span></h3>`);
      b.push('<div class="card"><table><tr><th>파일시스템</th><th>마운트</th><th>복제 m/r</th><th>NSD</th><th>FG</th><th>용도</th><th>상태</th><th>장치 (노드별)</th></tr>' +
        Object.values(g.fss).flatMap((fs) => fs.disks.map((d, i) => {
          const devs = hs.map((h) => { const n = h.gpfs.nsds[d.name]; return n ? h.name + ':' + (n.devices[h.name] || '?') : ''; }).filter(Boolean).join(', ');
          return `<tr><td>${i ? '' : '<b>' + e(fs.name) + '</b>'}</td><td>${i ? '' : e(fs.mountPoint || '')}</td><td>${i ? '' : e((fs.metaRep || '-') + '/' + (fs.dataRep || '-'))}</td><td class="mono">${e(d.name)}${d.desc ? ' ' + badge('desc', 'acc') : ''}</td><td class="n">${e(d.fg)}</td><td class="small">${d.meta && d.data ? 'data+meta' : d.meta ? 'meta' : 'data'}</td><td class="small">${e((d.status || '-') + '/' + (d.avail || '-'))}</td><td class="mono small">${e(devs)}</td></tr>`;
        })).join('') + '</table></div>');
    }
    // Oracle
    for (const h of A.hosts.filter((h) => h.oracle)) {
      const o = h.oracle;
      b.push(`<h3>Oracle (${e(h.name)}) <span class="mut small">인스턴스 ${e(o.pmon.map((p) => p.sid + '(' + p.user + ')').join(', ') || '-')}</span></h3><div class="two">`);
      if (o.asm.length) b.push('<div class="card"><table><tr><th>디스크그룹</th><th>ASM 디스크</th><th>경로</th><th class="n">크기</th><th>상태</th><th>스토리지</th></tr>' + o.asm.map((a) => {
        const d = a.disk && h.disks[a.disk];
        return `<tr><td>${e(a.dg || '-')}</td><td class="mono">${e(a.name || '-')}</td><td class="mono">${e(a.path)}</td><td class="n">${fmt(a.totalMB)}</td><td class="small">${e(a.header)}</td><td>${d ? badge((SIDE[d.side] || ['?'])[0], (SIDE[d.side] || [0, 'neutral'])[1]) : '-'}</td></tr>`;
      }).join('') + '</table></div>');
      const links = o.links;
      if (links.length || o.raw.length) b.push('<div class="card"><table><tr><th>링크 / 장치</th><th>대상</th><th>소유자</th></tr>' +
        links.map((l) => { const r = o.raw.find((x) => x.path === l.target); return `<tr><td class="mono small">${e(l.path)}</td><td class="mono small">${e(l.target)}</td><td class="small">${e(r ? r.owner + ':' + r.group : '-')}</td></tr>`; }).join('') +
        o.raw.filter((r) => !links.some((l) => l.target === r.path) && !o.asm.some((a) => a.path === r.path)).map((r) => `<tr><td class="mono small">${e(r.path)}</td><td class="mono small">${e(r.disk || r.lv || '-')}</td><td class="small">${e(r.owner + ':' + r.group)}</td></tr>`).join('') + '</table></div>');
      b.push('</div>');
    }
    // PowerHA
    const hac = {};
    for (const h of A.hosts) if (h.ha) (hac[h.ha.cluster || 'cluster'] = hac[h.ha.cluster || 'cluster'] || []).push(h);
    for (const [cn, hs] of Object.entries(hac)) {
      const rgs = Object.values(hs[0].ha.rgs);
      b.push(`<h3>PowerHA 클러스터 ${e(cn)} <span class="mut small">노드 ${e(hs.map((h) => h.name).join(', '))} · CAA 저장소 ${e(hs.map((h) => h.name + ':' + h.ha.repDisks.join(',')).join(' '))}</span></h3>`);
      b.push('<div class="card"><table><tr><th>리소스 그룹</th><th>상태</th><th>VG</th></tr>' + rgs.map((r) => `<tr><td><b>${e(r.name)}</b></td><td class="small">${e(Object.entries(r.states).map(([n, s]) => n + '=' + s).join(', '))}</td><td>${e(r.vgs.join(', ') || '-')}</td></tr>`).join('') + '</table></div>');
    }
    // VIOS
    const vio = A.hosts.filter((h) => h.vios);
    if (vio.length) {
      b.push('<h3>VIOS 매핑</h3><div class="card"><table><tr><th>VIOS</th><th>vhost / vfchost</th><th>클라이언트</th><th>VTD</th><th>LUN</th><th>백엔드</th><th>구분</th></tr>' +
        vio.flatMap((v) => Object.values(v.vios.vhosts).flatMap((vh) => vh.vtds.map((t) => {
          const d = v.disks[t.backing];
          const cl = d && d.client && d.client.host ? d.client.host + ':' + d.client.disk : 'LPAR ID ' + vh.clientId;
          return `<tr><td>${e(v.name)}</td><td class="mono">${e(vh.name)}</td><td class="mono small">${e(cl)}</td><td class="mono">${e(t.vtd)}</td><td class="mono small">${e(t.lun || '')}</td><td class="mono">${e(t.backing)}</td><td>${d ? badge((SIDE[d.side] || ['?'])[0], (SIDE[d.side] || [0, 'neutral'])[1]) : '-'}</td></tr>`;
        })).concat(v.vios.npiv.map((n) => `<tr><td>${e(v.name)}</td><td class="mono">${e(n.vfchost)}</td><td class="mono small">${e((n.client || '') + ' (ID ' + n.clientId + ')')}</td><td colspan="3" class="small">NPIV · ${e(n.fc || '')} · ${e(n.status || '')}</td><td>${badge('NPIV', 'acc')}</td></tr>`))).join('') + '</table></div>');
    }
    if (A.warnings.length) b.push('<div class="card" style="margin-top:10px">' + A.warnings.map((w) => `<p class="lv mid">${e(w)}</p>`).join('') + '</div>');

    // ---- plan table
    b.push('<h2 id="plan">이관 계획</h2><p class="mut">대상별로 방법을 골랐습니다. 순서는 위에서 아래로 진행하기를 권합니다(부트 디스크 → 데이터 VG → 클러스터 자원 → DB).</p>');
    b.push('<div class="card"><table><tr><th class="n">#</th><th>대상</th><th>종류</th><th>실행 호스트</th><th>방법</th><th>업무 중</th><th class="n">용량</th><th>기존 → 신규</th></tr>' +
      A.units.map((u) => `<tr><td class="n">${u.no}</td><td><b>${e(u.title)}</b></td><td class="small">${e(KIND[u.kind] || u.kind)}</td><td class="small">${e(u.primary)}${u.hosts.length > 1 ? '<br><span class="mut">(' + e(u.hosts.join(', ')) + ')</span>' : ''}</td>
<td class="small">${e(METHOD(u))}</td><td>${u.online ? badge('가능', 'ok') : badge('다운타임', 'bad')}</td><td class="n">${fmt(u.items.reduce((a, it) => a + (it.lun.sizeMB || 0), 0))}</td>
<td class="mono small">${u.items.map((it) => e(it.label + (it.names[u.primary] && it.names[u.primary] !== it.label ? '(' + it.names[u.primary] + ')' : '')) + ' → ' + (it.pair ? `<span class="${it.pair.placeholder ? 'lv mid' : ''}">${e(it.pair.names[u.primary] || Object.values(it.pair.names)[0] || '-')}</span>` : '<span class="mut">삭제만</span>')).join('<br>')}</td></tr>`).join('') + '</table></div>');

    // ---- LUN request
    b.push('<h2 id="lun">신규 LUN 요청서 (스토리지 담당자용)</h2><p class="mut">기존 LUN 하나에 신규 LUN 하나를 같은 크기 이상으로 만듭니다. "매핑 대상"의 모든 호스트(또는 VIOS)에 같은 LUN을 매핑하세요. 공유 LUN은 호스트마다 따로 만들면 안 됩니다.</p>');
    b.push('<div class="tools"><button type="button" data-tsv="luntab">표 복사 (엑셀용)</button></div>');
    b.push('<div class="card"><table id="luntab"><tr><th class="n">#</th><th>용도</th><th>기존 LUN</th><th class="n">기존 크기</th><th class="n">신규 크기(이상)</th><th>매핑 대상 (WWPN)</th><th>상태</th></tr>' +
      P.lunReq.map((r, i) => `<tr><td class="n">${i + 1}</td><td class="small">${e(r.purpose)}</td><td class="mono small">${e(r.oldStorage)}<br>${e(r.oldSerial)}</td><td class="n">${fmt(r.oldSize)}</td><td class="n">${fmt(r.newSize)}</td>
<td class="mono small">${r.mapTo.map((h) => e(h) + (r.wwpns[h] && r.wwpns[h].length ? ': ' + e(r.wwpns[h].join(', ')) : '')).join('<br>')}</td>
<td class="small">${r.status === 'ok' ? badge('할당됨', 'ok') + '<br>' + e(r.newNames) + (r.newRealSize ? '<br>' + fmt(r.newRealSize) : '') : r.status === 'hold' ? badge('보류 (클라이언트 수집 필요)', 'warn') : badge('요청 필요', 'warn')}</td></tr>`).join('') + '</table></div>');
    if (A.spare.length) b.push(`<p class="small mut">참고: 아무 데도 쓰이지 않는 기존 스토리지 LUN — ${e(A.spare.map((s) => s.where + ' (' + fmt(s.sizeMB) + ')').join(', '))}</p>`);

    // ---- risks
    b.push('<h2 id="risk">위험 요소</h2>');
    b.push(P.risks.length ? '<div class="card"><table><tr><th>수준</th><th>위치</th><th>내용</th><th>조치</th></tr>' + P.risks.map((r) => `<tr><td><span class="lv ${r.level}">${{ high: '높음', mid: '중간', low: '낮음' }[r.level]}</span></td><td class="small">${e(r.where)}</td><td>${e(r.text)}</td><td class="small">${e(r.fix)}</td></tr>`).join('') + '</table></div>' : '<p class="mut">찾은 위험 요소가 없습니다.</p>');

    // ---- pre checklist
    b.push('<h2 id="pre">사전 점검 체크리스트</h2><p class="mut small">체크 상태는 이 브라우저에만 저장됩니다. 인쇄해서 쓰셔도 됩니다.</p><div class="card">' + P.pre.map((c) => `<div class="check"><input type="checkbox" id="${c.id}"><label for="${c.id}">${e(c.text)}</label></div>`).join('') + '</div>');

    // ---- runbook
    const hosts = S.uniq(P.steps.map((s) => s.host));
    b.push('<h2 id="run">런북 (단계별 명령)</h2>');
    b.push('<p class="mut">명령은 위에서 아래 순서대로, 각 단계의 "확인"을 본 뒤 다음으로 넘어가세요. <span class="lv high">&lt;NEW:…&gt;</span>는 아직 모르는 신규 디스크 이름입니다. 이 도구는 아무 명령도 실행하지 않습니다.</p>');
    b.push(`<div class="tools"><label>호스트 <select id="hostsel"><option value="">전체</option>${hosts.map((h) => `<option>${e(h)}</option>`).join('')}</select></label><button type="button" id="dlhost">런북 텍스트 내려받기</button><button type="button" id="expand">모두 펼치기</button></div>`);
    for (const ph of P.phases) {
      const steps = P.steps.filter((s) => s.phase === ph.no);
      if (!steps.length) continue;
      b.push(`<div class="phase" data-phase="${ph.no}"><div class="pt">${ph.no}단계. ${e(ph.title)}</div><div class="pd">${e(ph.desc)}</div></div>`);
      for (const s of steps) {
        b.push(`<div class="step${s.downtime ? ' down' : s.warn ? ' warn' : ''}" data-host="${e(s.host)}" data-phase="${s.phase}" data-no="${e(s.no)}" data-runas="${e(s.runAs)}">
<div class="h"><span class="no">${e(s.no)}</span><span class="title">${e(s.title)}</span><span class="who">${e(s.host)} · ${e(s.runAs)}</span>${s.downtime ? badge('다운타임', 'bad') : ''}${s.warn ? badge('주의', 'warn') : ''}</div>
${s.why ? `<div class="why">${e(s.why)}</div>` : ''}${s.cmds.length ? cmdBlock(s.cmds, true) : ''}
${s.verify.length ? `<div class="small"><b>확인</b><ul>${s.verify.map((v) => `<li>${e(v)}</li>`).join('')}</ul></div>` : ''}
${s.rollback.length ? `<details class="rb"><summary>되돌리기</summary>${cmdBlock(s.rollback, false)}</details>` : ''}</div>`);
      }
    }
    // ---- rollback summary
    b.push('<h2 id="rb">되돌리기 계획</h2><p class="mut">3단계까지는 기존 LUN에 데이터가 그대로 있어 언제든 되돌릴 수 있습니다. 4단계에서 기존 사본을 지운 뒤에는 다시 미러하거나 백업에서 복구해야 하고, 스토리지에서 기존 LUN 매핑을 해제한 뒤에는 LUN을 다시 매핑해야 합니다. 그래서 기존 LUN은 보존 기간 동안 지우지 않기를 권합니다.</p>');
    b.push('<div class="card"><table><tr><th>단계</th><th>호스트</th><th>작업</th><th>되돌리는 방법</th></tr>' + P.steps.filter((s) => s.rollback.length && s.phase >= 2).map((s) => `<tr><td class="n">${e(s.no)}</td><td class="small">${e(s.host)}</td><td class="small">${e(s.title)}</td><td class="mono small">${s.rollback.map(e).join('<br>')}</td></tr>`).join('') + '</table></div>');
    // ---- post checklist
    b.push('<h2 id="post">사후 점검 체크리스트</h2><div class="card">' + P.post.map((c) => `<div class="check"><input type="checkbox" id="${c.id}"><label for="${c.id}">${e(c.text)}</label></div>`).join('') + '</div>');
    b.push(`<footer>MAKUS NEXUS AIX ${e(S.VERSION)} · ${e(stamp)} · 이 보고서의 명령은 수집 결과를 바탕으로 만든 제안입니다. 현장 표준과 벤더 문서로 검토한 뒤 실행하세요.</footer>`);
    const id = 'plan-' + A.hosts.map((h) => h.name).join('-');
    return page(title, id, b.join('\n'), 'AIX SAN 스토리지 이관 분석·계획·런북');
  };

  // ================================================================== verify report
  S.renderVerify = function (V, meta) {
    meta = meta || {};
    const now = meta.now || new Date();
    const stamp = fmtDate(now);
    const title = meta.title || 'SAN 스토리지 이관 완료 보고서';
    const sm = V.summary;
    const vc = V.verdict === 'ok' ? 'ok' : V.verdict === 'warn' ? 'warn' : 'bad';
    const vt = V.verdict === 'ok' ? '이관 완료: 모든 대상이 신규 스토리지에 있고, 빠진 것이 없습니다' : V.verdict === 'warn' ? '이관 완료 (확인할 경고가 있습니다)' : `이관이 끝나지 않았거나 문제가 있습니다 (실패 ${sm.fail}건)`;
    const adv = [];
    const fails = V.checks.filter((c) => c.status === 'fail');
    for (const f of fails.slice(0, 6)) adv.push(`${f.host} · ${f.cat} · ${f.item}: ${f.detail}`);
    if (fails.length > 6) adv.push(`그 밖의 실패 ${fails.length - 6}건은 아래 표를 보세요.`);
    if (!fails.length) for (const w of V.checks.filter((c) => c.status === 'warn').slice(0, 5)) adv.push(`${w.host} · ${w.item}: ${w.detail}`);
    if (V.verdict === 'ok') adv.push('기존 LUN 매핑 해제·보존 기간·문서 갱신을 마무리하세요.');
    const b = [];
    b.push(`<header><div class="mut small">MAKUS NEXUS AIX ${e(S.VERSION)} · AIX SAN 스토리지 이관 사후 검증 · ${e(stamp)}</div><h1>${e(title)}</h1>
<div class="mut">${e(V.A0.hosts.map((h) => h.name).join(', '))} · ${e(V.A0.oldKeys.map((k) => S.STORAGE_LABEL[k] || k).join(', '))} → ${e(V.A0.newKeys.map((k) => S.STORAGE_LABEL[k] || k).join(', ') || '신규 스토리지')}</div></header>`);
    b.push(`<section class="verdict ${vc}"><div class="t">${e(vt)}</div>${adv.length ? `<ul>${adv.map((x) => `<li>${e(x)}</li>`).join('')}</ul>` : ''}</section>`);
    b.push('<div class="grid">' + kpi('비교한 서버', sm.hosts, `사후 자료 ${sm.afterHosts}대`) + kpi('확인 항목 통과', sm.ok, '', 'ok') + kpi('경고', sm.warn, '', sm.warn ? 'warn' : '') + kpi('실패', sm.fail, '', sm.fail ? 'bad' : 'ok') +
      kpi('이관 대상 객체', sm.objects, sm.objFail ? `문제 ${sm.objFail}개` : '모두 정상', sm.objFail ? 'bad' : 'ok') + '</div>');
    if (meta.inputs) b.push(`<p class="mut small">이관 전: ${e((meta.inputs.before || []).join(', '))} · 이관 후: ${e((meta.inputs.after || []).join(', '))}</p>`);
    b.push('<h2>대상별 결과 (이전 위치 → 현재 위치)</h2><div class="card"><table><tr><th>결과</th><th>호스트</th><th>종류</th><th>이름</th><th>이관 전</th><th>이관 후</th></tr>' +
      V.objects.map((o) => `<tr><td>${o.status === 'ok' ? badge('정상', 'ok') : o.status === 'warn' ? badge('경고', 'warn') : badge('실패', 'bad')}</td><td class="small">${e(o.host)}</td><td class="small">${e(o.kind)}</td><td><b>${e(o.name)}</b></td><td class="mono small">${e(o.before)}</td><td class="mono small">${e(o.after || '-')}</td></tr>`).join('') + '</table></div>');
    b.push('<h2>확인 항목</h2><div class="tools"><label>보기 <select id="vfilter"><option value="">전체</option><option value="fail">실패만</option><option value="warn">경고만</option><option value="ok">통과만</option></select></label><button type="button" data-tsv="checks">표 복사 (엑셀용)</button></div>');
    b.push('<div class="card"><table id="checks"><tr><th>결과</th><th>호스트</th><th>분류</th><th>항목</th><th>내용</th></tr>' +
      V.checks.map((c) => `<tr data-st="${c.status}"><td>${c.status === 'ok' ? badge('통과', 'ok') : c.status === 'warn' ? badge('경고', 'warn') : badge('실패', 'bad')}</td><td class="small">${e(c.host)}</td><td class="small">${e(c.cat)}</td><td>${e(c.item)}</td><td class="small">${e(c.detail)}</td></tr>`).join('') + '</table></div>');
    if (V.newErr.length) b.push('<h2>이관 후 새로 생긴 오류 로그</h2><div class="card"><table><tr><th>호스트</th><th>errpt</th></tr>' + V.newErr.map((x) => `<tr><td class="small">${e(x.host)}</td><td class="mono small">${e(x.line)}</td></tr>`).join('') + '</table></div>');
    b.push('<h2>확인 서명</h2><div class="sign"><div><div class="mut small">작업자</div></div><div><div class="mut small">스토리지 담당</div></div><div><div class="mut small">업무 담당 / 일시</div></div></div>');
    b.push(`<footer>MAKUS NEXUS AIX ${e(S.VERSION)} · ${e(stamp)} · 이관 전·후 collect.sh 결과를 비교해 만든 보고서입니다.</footer>`);
    return page(title, 'verify-' + V.A0.hosts.map((h) => h.name).join('-'), b.join('\n'), 'AIX SAN 스토리지 이관 사후 검증·완료 보고서');
  };

  function fmtDate(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
