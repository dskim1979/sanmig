#!/usr/bin/env node
// 케이스별 작업 절차 PPT (docs/nexus-aix-procedures.pptx) 생성기.
// 프로젝트 자체는 외부 패키지가 없으므로, 이 스크립트를 돌릴 때만 pptxgenjs가 필요합니다:
//   npm install --no-save pptxgenjs && node tools/make-deck.js
// 명령 예시는 MAKUS NEXUS AIX 엔진이 예제 환경(test/fixtures)에 대해 만든 런북에서 가져왔습니다.
'use strict';
const path = require('path');
const pptxgen = require('pptxgenjs');

const OUT = path.join(__dirname, '..', 'docs', 'nexus-aix-procedures.pptx');
const THEME = {
  name: 'MAKUS NEXUS AIX',
  headFontFace: '맑은 고딕',
  bodyFontFace: '맑은 고딕',
  colors: {
    dk1: '1E262C', lt1: 'FFFFFF', dk2: '1F2A33', lt2: 'EEF2F3',
    accent1: '0F7C7A', accent2: 'C77D00', accent3: 'B23A2A', accent4: '2E7D4F', accent5: '5B6B7F', accent6: '9DB0B8',
    hlink: '0F7C7A', folHlink: '5B6B7F',
  },
};
const HEX = THEME.colors;
const MONO = 'Consolas';

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = 'SAN 스토리지 이관 케이스별 작업 절차';
pres.subject = 'AIX / VIOS / GPFS / Oracle / PowerHA SAN 스토리지 이관 절차';
pres.author = 'MAKUS NEXUS AIX';
const C = pres.SchemeColor;
const SH = pres.ShapeType;
const W = 13.333, MX = 0.6, CW = W - 2 * MX;

// ------------------------------------------------------------------ layouts
pres.defineSlideMaster({
  title: 'DARK',
  background: { color: HEX.dk2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: MX, y: 2.35, w: CW, h: 1.4, fontSize: 40, bold: true, color: C.background1, valign: 'bottom', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'sub', type: 'body', x: MX, y: 3.95, w: CW, h: 1.2, fontSize: 18, color: C.accent6, valign: 'top', margin: 0 }, text: '' } },
  ],
});
pres.defineSlideMaster({
  title: 'CONTENT',
  background: { color: HEX.lt1 },
  margin: [0.5, 0.6, 0.6, 0.6],
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: MX, y: 0.35, w: 10.0, h: 0.75, fontSize: 30, bold: true, color: C.text1, valign: 'middle', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'msg', type: 'body', x: MX, y: 1.12, w: CW, h: 0.5, fontSize: 16, color: C.accent5, valign: 'top', margin: 0 }, text: '' } },
    { text: { text: 'MAKUS NEXUS AIX · SAN 스토리지 이관 작업 절차', options: { x: MX, y: 7.05, w: 6, h: 0.3, fontSize: 10, color: C.accent5, margin: 0 } } },
  ],
  slideNumber: { x: 12.2, y: 7.05, w: 0.55, h: 0.3, fontSize: 10, color: C.accent5, align: 'right' },
});

// ------------------------------------------------------------------ fit checks (no renderer here, so estimate)
const warnings = [];
const charW = (ch, pt) => (/[ᄀ-ᇿ㄰-㆏가-힣　-〿＀-￯]/.test(ch) ? 1.0 : 0.55) * pt / 72;
const monoW = (ch, pt) => (/[ᄀ-ᇿ㄰-㆏가-힣]/.test(ch) ? 1.0 : 0.55) * pt / 72;
function wrapLines(text, pt, width, mono) {
  let lines = 0;
  for (const para of String(text).split('\n')) {
    let w = 0, n = 1;
    for (const ch of para) { w += (mono ? monoW : charW)(ch, pt); if (w > width) { n++; w = (mono ? monoW : charW)(ch, pt); } }
    lines += n;
  }
  return lines;
}
function fit(label, paras, w, h) {
  // paras: [{text, pt, mono, after}] ; returns used height
  let used = 0;
  for (const p of paras) used += wrapLines(p.text, p.pt, w, p.mono) * p.pt * 1.2 / 72 + (p.after || 0) / 72;
  if (used > h) warnings.push(`${label}: 약 ${used.toFixed(2)}in 필요, 상자 ${h.toFixed(2)}in`);
  return used;
}

// ------------------------------------------------------------------ building blocks
let slideNo = 0;
const objName = (k) => `${k}_${slideNo}_${Math.random().toString(36).slice(2, 7)}`;

function content(section, title, msg, notes) {
  slideNo++;
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: section });
  s.addText(title, { placeholder: 'title' });
  if (msg) {
    s.addText(msg, { placeholder: 'msg' });
    fit(`[${slideNo}] 메시지`, [{ text: msg, pt: 16 }], CW, 0.5);
  }
  fit(`[${slideNo}] 제목`, [{ text: title, pt: 30 }], 10.0, 0.75);
  if (notes) s.addNotes(notes);
  return s;
}

function badge(s, kind) {
  const map = { online: ['업무 중 진행', C.accent4], down: ['다운타임 필요', C.accent3], ccr: ['CCR이면 업무 중', C.accent2], option: ['선택 · 재부팅 필요', C.accent2] };
  const [t, col] = map[kind];
  s.addText(t, { x: 10.85, y: 0.5, w: 1.88, h: 0.45, shape: SH.roundRect, rectRadius: 0.22, fill: { color: col }, color: C.background1, fontSize: 14, bold: true, align: 'center', valign: 'middle', margin: 0, objectName: objName('badge') });
}

function flow(s, steps, y = 1.78, h = 0.62) {
  const gap = 0.06, w = (CW - gap * (steps.length - 1)) / steps.length;
  steps.forEach((t, i) => {
    const label = typeof t === 'string' ? t : t.t;
    const hot = typeof t === 'object' && t.hot;
    s.addText(label, {
      x: MX + i * (w + gap), y, w, h, shape: i === 0 ? SH.homePlate : SH.chevron,
      fill: { color: hot ? C.accent2 : i < steps.length ? C.accent1 : C.accent1 }, color: C.background1,
      fontSize: 14, bold: true, align: 'center', valign: 'middle', margin: [0, 0.18, 0, 0.18], fontFace: /^[\x00-\x7f]+$/.test(label) ? MONO : undefined,
      objectName: objName('flow'),
    });
    fit(`[${slideNo}] 흐름 "${label}"`, [{ text: label, pt: 14, mono: /^[\x00-\x7f]+$/.test(label) }], w - 0.55, h);
  });
}

function code(s, lines, x, y, w, h, title) {
  const runs = [];
  if (title) runs.push({ text: title, options: { fontFace: THEME.bodyFontFace, fontSize: 12, bold: true, color: C.accent6, breakLine: true } });
  lines.forEach((l, i) => {
    const isComment = /^\s*(#|--)/.test(l);
    const cut = l.indexOf('   #');
    const last = i === lines.length - 1;
    if (!isComment && cut > 0) {
      runs.push({ text: l.slice(0, cut), options: { color: C.background2 } });
      runs.push({ text: l.slice(cut), options: { color: C.accent6, breakLine: !last } });
    } else runs.push({ text: l || ' ', options: { color: isComment ? C.accent6 : C.background2, breakLine: !last } });
  });
  s.addText(runs, { x, y, w, h, shape: SH.roundRect, rectRadius: 0.08, fill: { color: C.text2 }, fontFace: MONO, fontSize: 12, valign: 'top', margin: [0.14, 0.18, 0.14, 0.18], lineSpacingMultiple: 1.0, objectName: objName('code') });
  fit(`[${slideNo}] 명령 상자`, [title ? { text: title, pt: 12 } : null].filter(Boolean).concat(lines.map((l) => ({ text: l || ' ', pt: 12, mono: true }))), w - 0.36, h - 0.28);
}

function card(s, title, items, x, y, w, h, tone) {
  const fills = { check: C.background2, back: 'FBF1E0', warn: 'FBE9E6' };
  const heads = { check: C.accent1, back: C.accent2, warn: C.accent3 };
  const runs = [{ text: title, options: { bold: true, fontSize: 15, color: heads[tone] || C.accent1, breakLine: true, paraSpaceAfter: 4 } }];
  items.forEach((t, i) => runs.push({ text: t, options: { bullet: { indent: 14 }, fontSize: 14, color: C.text1, breakLine: i < items.length - 1, paraSpaceAfter: 4 } }));
  s.addText(runs, { x, y, w, h, shape: SH.roundRect, rectRadius: 0.08, fill: { color: fills[tone] || C.background2 }, valign: 'top', margin: [0.14, 0.18, 0.12, 0.18], objectName: objName('card') });
  fit(`[${slideNo}] 카드 "${title}"`, [{ text: title, pt: 15, after: 4 }].concat(items.map((t) => ({ text: t, pt: 14, after: 4 }))), w - 0.36 - 0.2, h - 0.26);
}

// standard case slide: flow on top, commands left, check + rollback right
function caseSlide(o) {
  const s = content('케이스별 절차', o.title, o.msg, o.notes);
  badge(s, o.mode);
  flow(s, o.flow);
  const top = 2.6, bottom = 6.85;
  code(s, o.code, MX, top, 7.35, bottom - top, o.codeTitle);
  const rx = MX + 7.35 + 0.3, rw = W - MX - rx;
  // 확인 카드는 내용에 맞추고 나머지를 되돌리기 카드에 줌
  const need = (items, title) => [{ text: title, pt: 15, after: 4 }].concat(items.map((t) => ({ text: t, pt: 14, after: 4 })))
    .reduce((a, p) => a + wrapLines(p.text, p.pt, rw - 0.56, false) * p.pt * 1.2 / 72 + p.after / 72, 0) + 0.36;
  const total = bottom - top - 0.2;
  const ch = Math.min(total - need(o.rollback, '되돌리기'), Math.max(need(o.check, '확인'), total / 2));
  card(s, '확인', o.check, rx, top, rw, ch, 'check');
  card(s, '되돌리기', o.rollback, rx, top + ch + 0.2, rw, bottom - top - ch - 0.2, 'back');
  return s;
}

function table(s, rows, x, y, w, colW, opts = {}) {
  const head = rows[0].map((t) => ({ text: t, options: { bold: true, color: HEX.lt1, fill: { color: HEX.dk2 }, fontSize: 14 } }));
  const body = rows.slice(1).map((r, i) => r.map((t) => (typeof t === 'object' ? t : { text: t, options: { fill: { color: i % 2 ? HEX.lt2 : HEX.lt1 } } })));
  s.addTable([head].concat(body), {
    x, y, w, colW, fontSize: opts.fontSize || 14, color: HEX.dk1, valign: 'middle', margin: [0.05, 0.1, 0.05, 0.1],
    border: { type: 'solid', pt: 0.75, color: 'D5DDE0' }, rowH: opts.rowH, objectName: objName('table'),
  });
}

// ================================================================== slides
// 1. title
pres.addSection({ title: '개요' });
slideNo++;
{
  const s = pres.addSlide({ masterName: 'DARK', sectionTitle: '개요' });
  s.addText('SAN 스토리지 이관\n케이스별 작업 절차', { placeholder: 'title' });
  s.addText('AIX 7.x · VIOS 3.x · GPFS 5.x · Oracle(raw, ASM) · PowerHA\nMAKUS NEXUS AIX 런북 기준 · 실제 명령은 MAKUS NEXUS AIX가 서버별로 만들어 줍니다', { placeholder: 'sub' });
  s.addNotes('이 자료는 AIX 환경의 SAN 스토리지 이관을 환경(케이스)별로 어떤 순서와 명령으로 진행하는지 정리한 것입니다. 명령 예시는 MAKUS NEXUS AIX가 예제 환경에 대해 만든 런북에서 가져왔고, 실제 디스크 이름은 서버마다 다르므로 작업 때는 MAKUS NEXUS AIX가 만든 런북을 쓰세요.');
}

// 2. how MAKUS NEXUS AIX fits
{
  const s = content('개요', '작업 흐름: 수집에서 완료 보고서까지', '서버에서는 조회만 하고, 바꾸는 명령은 런북을 보고 사람이 직접 실행합니다',
    '전체 흐름입니다. collect.sh는 조회만 합니다. 신규 LUN이 매핑되기 전에도 계획과 LUN 요청서를 만들 수 있고, 매핑 후 다시 수집하면 런북의 디스크 이름이 확정됩니다.');
  const steps = [
    ['1', '수집', 'collect.sh를 모든 LPAR·VIOS·클러스터 노드에서 실행'],
    ['2', '계획', 'MAKUS NEXUS AIX에 결과를 넣어 분석, 계획, 위험, LUN 요청서'],
    ['3', 'LUN 할당', '스토리지 담당이 요청서대로 생성·조닝·매핑'],
    ['4', '런북 확정', 'cfgmgr 후 다시 수집 → 실제 디스크 이름으로'],
    ['5', '작업', '런북대로 단계마다 확인하며 실행'],
    ['6', '완료 보고', '다시 수집 → 이관 전·후 비교 보고서'],
  ];
  const w = 1.88, gap = (CW - 6 * w) / 5;
  steps.forEach(([n, t, d], i) => {
    const x = MX + i * (w + gap);
    s.addText(n, { x: x + w / 2 - 0.42, y: 2.1, w: 0.84, h: 0.84, shape: SH.ellipse, fill: { color: i === 4 ? C.accent2 : C.accent1 }, color: C.background1, fontSize: 24, bold: true, align: 'center', valign: 'middle', margin: 0, objectName: objName('step') });
    if (i < 5) s.addShape(SH.line, { x: x + w / 2 + 0.5, y: 2.52, w: w + gap - 1.0, h: 0, line: { color: HEX.accent6, width: 1.5, endArrowType: 'triangle' }, objectName: objName('arrow') });
    s.addText(t, { x, y: 3.12, w, h: 0.45, fontSize: 18, bold: true, color: C.text1, align: 'center', margin: 0, objectName: objName('steptitle') });
    s.addText(d, { x, y: 3.62, w, h: 1.3, fontSize: 14, color: C.accent5, align: 'center', valign: 'top', margin: 0, objectName: objName('stepdesc') });
    fit(`[${slideNo}] 단계 설명 ${n}`, [{ text: d, pt: 14 }], w, 1.3);
  });
  s.addText([
    { text: '서버에서 실행하는 것: ', options: { bold: true, color: C.text1 } },
    { text: 'ksh collect.sh > /tmp/nexus_aix_$(hostname).txt 2>&1', options: { fontFace: MONO, color: C.accent1 } },
    { text: '   (VIOS는 padmin → oem_setup_env 후)', options: { color: C.accent5 } },
  ], { x: MX, y: 5.45, w: CW, h: 0.9, shape: SH.roundRect, rectRadius: 0.08, fill: { color: C.background2 }, fontSize: 15, valign: 'middle', margin: [0.1, 0.25, 0.1, 0.25], objectName: objName('collect') });
}

// 3. five phases
{
  const s = content('개요', '모든 케이스에 공통인 5단계', '3단계까지는 기존 LUN에 데이터가 그대로 있어 언제든 되돌릴 수 있습니다',
    '런북은 다섯 단계로 나뉩니다. 핵심은 3단계까지는 기존 LUN이 손대지 않은 채 남아 있다는 점입니다. 4단계부터 기존 사본을 떼어 내므로 3단계 확인을 모두 마친 뒤 진행합니다.');
  const ph = [
    ['1', '사전 점검·백업', '아무것도 바꾸지 않습니다. 상태 확인, 구성·데이터 백업', C.accent1],
    ['2', '신규 LUN 할당·인식', 'cfgmgr, 일련번호 확인, 속성(reserve, queue_depth) 설정', C.accent1],
    ['3', '데이터 이전', '미러·리밸런스·복사. 업무 중 진행이 기본', C.accent1],
    ['4', '기존 디스크 분리', '기존 사본 제거, 장치 삭제, 매핑 해제. 되돌리기 어려워짐', C.accent2],
    ['5', '사후 확인', '다시 수집해 이관 전·후 비교, 완료 보고서', C.accent4],
  ];
  const y0 = 1.95, rh = 0.88;
  ph.forEach(([n, t, d, col], i) => {
    const y = y0 + i * (rh + 0.08);
    s.addText(n, { x: MX, y, w: rh, h: rh, shape: SH.ellipse, fill: { color: col }, color: C.background1, fontSize: 24, bold: true, align: 'center', valign: 'middle', margin: 0, objectName: objName('ph') });
    s.addText(t, { x: MX + 1.1, y, w: 3.4, h: rh, fontSize: 20, bold: true, color: C.text1, valign: 'middle', margin: 0, objectName: objName('phtitle') });
    s.addText(d, { x: MX + 4.6, y, w: 5.6, h: rh, fontSize: 16, color: C.accent5, valign: 'middle', margin: 0, objectName: objName('phdesc') });
    fit(`[${slideNo}] 단계 ${n}`, [{ text: d, pt: 16 }], 5.6, rh);
  });
  s.addText('되돌리기 쉬움', { x: 11.1, y: y0 + 0.05, w: 1.6, h: 0.4, fontSize: 12, bold: true, color: C.accent4, align: 'center', margin: 0, objectName: objName('lbl') });
  s.addText('되돌리기 어려움', { x: 11.1, y: y0 + 4 * (rh + 0.08) + 0.45, w: 1.6, h: 0.4, fontSize: 12, bold: true, color: C.accent3, align: 'center', margin: 0, objectName: objName('lbl') });
  s.addShape(SH.line, { x: 11.9, y: y0 + 0.5, w: 0, h: 3.75, line: { color: HEX.accent6, width: 2, endArrowType: 'triangle' }, objectName: objName('arrow') });
}

// 4. case chooser
{
  const s = content('개요', '케이스 고르기', '디스크가 무엇으로 쓰이는지에 따라 방법이 정해집니다. MAKUS NEXUS AIX가 자동으로 고릅니다',
    '자기 환경이 어느 케이스인지 이 표로 찾습니다. 한 서버에 여러 케이스가 섞여 있으면(rootvg + 데이터 VG + ASM 등) 런북에 모두 들어갑니다. 다운타임이 꼭 필요한 것은 raw hdisk 복사와 비 CCR GPFS의 tiebreaker 교체뿐입니다.');
  const on = (t) => ({ text: t, options: { color: HEX.accent4, bold: true } });
  const off = (t) => ({ text: t, options: { color: HEX.accent3, bold: true } });
  table(s, [
    ['#', '케이스', '방법', '업무 중'],
    ['1', '일반 LVM VG', 'extendvg → mirrorvg → unmirrorvg → reducevg', on('가능')],
    ['2', 'rootvg', '1번 + bosboot, bootlist, 재부팅 시험', on('가능')],
    ['3', 'GPFS 파일시스템', 'mmadddisk → mmchdisk empty → mmrestripefs -r → mmdeldisk', on('가능')],
    ['4', 'GPFS tiebreaker', 'mmcrnsd → mmchconfig tiebreakerDisks', on('CCR이면 가능')],
    ['5', 'Oracle raw LV', '들어 있는 VG를 1번처럼 미러', on('가능')],
    ['6', 'Oracle raw hdisk', 'DB 중지 → dd 복사 → 링크/rendev 전환', off('다운타임')],
    ['7', 'Oracle ASM', 'ALTER DISKGROUP ADD + DROP, REBALANCE', on('가능')],
    ['8', 'PowerHA 공유 VG', 'C-SPOC cli_extendvg, cli_mirrorvg …', on('가능')],
    ['9', 'PowerHA CAA 저장소', 'clmgr replace repository', on('가능')],
    ['10', 'VIOS vSCSI 클라이언트', 'VIOS mkvdev → LPAR 미러 → VIOS rmvdev', on('가능')],
    ['11', 'VIOS 자체 rootvg', 'mirrorios → unmirrorios', on('가능')],
    ['12', 'NPIV LPAR', 'LPAR에서 1·2번과 같음 (VIOS 변경 없음)', on('가능')],
    ['13', 'SDDPCM → AIXPCM', 'manage_disk_drivers (선택)', off('재부팅')],
  ], MX, 1.75, CW, [0.55, 3.0, 6.9, 1.68], { fontSize: 13, rowH: 0.36 });
}

// ------------------------------------------------------------------ common phases
pres.addSection({ title: '공통 절차' });
{
  const s = content('공통 절차', '1단계 사전 점검·백업', '아무것도 바꾸지 않는 단계입니다. 백업 파일은 서버 밖에 보관하세요',
    '1단계는 상태 확인과 백업입니다. 오류 로그나 경로 문제가 있으면 이관 전에 먼저 해결합니다. 환경별 백업은 표와 같고, MAKUS NEXUS AIX 런북 1단계에 서버별로 들어갑니다.');
  table(s, [
    ['환경', '백업 명령'],
    ['LPAR rootvg', 'mksysb -i /backup/<host>.mksysb'],
    ['데이터 VG', 'savevg -r -i -f /backup/<host>_<vg>.savevg <vg>   (구조만)'],
    ['VIOS', 'viosbr -backup -file nexus_aix_before\nbackupios -file /home/padmin/backup/<vios>.mksysb -mksysb'],
    ['GPFS', 'mmbackupconfig <fs> -o /tmp/nexus_aix_<fs>.mmbackupconfig'],
    ['Oracle ASM', 'su - grid -c "asmcmd md_backup /tmp/nexus_aix_asm_md.bkp -G DATA"'],
    ['PowerHA', 'clmgr add snapshot nexus_aix_before'],
  ].map((r, i) => (i ? [r[0], { text: r[1], options: { fontFace: MONO, fontSize: 12, fill: { color: i % 2 ? HEX.lt1 : HEX.lt2 } } }] : r)), MX, 1.8, 8.0, [1.9, 6.1], { fontSize: 14 });
  card(s, '상태 점검 (문제가 있으면 먼저 해결)', [
    'errpt에 디스크·FC PERM 오류 없음',
    'lspath에 Enabled가 아닌 경로 없음',
    'lsvg <vg> STALE PPs 0',
    'GPFS mmgetstate -a 모두 active',
    'PowerHA clRGinfo 정상, DB 백업(RMAN) 일정 확인',
  ], MX + 8.3, 1.8, CW - 8.3, 4.6, 'check');
}
{
  const s = content('공통 절차', '2단계 신규 LUN 할당·인식', '공유 LUN은 모든 노드에 같은 LUN으로, 크기는 기존 이상으로 매핑합니다',
    '스토리지 담당에게는 MAKUS NEXUS AIX의 LUN 요청서를 그대로 전달합니다. 서버에서는 cfgmgr 후 일련번호로 새 LUN을 확인하고, 아직 아무도 쓰지 않는 디스크이므로 속성을 바로 바꿀 수 있습니다.');
  code(s, [
    'cfgmgr                     # VIOS는 cfgdev',
    'lspv | grep -w None        # 새 디스크',
    'lsmpio -ql hdisk5 | grep -E "Vendor|Capacity|Serial"',
    'lspath -l hdisk5           # 경로 수·상태',
    '',
    '# 속성 (쓰기 전이라 바로 적용)',
    'chdev -l hdisk5 -a reserve_policy=no_reserve',
    'chdev -l hdisk5 -a queue_depth=32',
    'chdev -l hdisk5 -a algorithm=shortest_queue',
    'chdev -l hdisk5 -a pv=yes  # LVM용 PVID',
    '',
    '# VIOS(padmin)',
    'chdev -dev hdisk4 -attr reserve_policy=no_reserve',
  ], MX, 1.8, 6.5, 5.05);
  table(s, [
    ['속성', '기준'],
    ['reserve_policy', '공유 디스크(GPFS, PowerHA, RAC, 듀얼 VIOS)는 no_reserve'],
    ['queue_depth', '기존 디스크 값 이상'],
    ['algorithm', 'AIXPCM은 shortest_queue (공유 디스크에서 fail_over 피함)'],
    ['hcheck_interval', 'vSCSI 클라이언트 디스크는 60'],
    ['ODM', '"Other FC SCSI Disk"로 보이면 벤더 ODM 설치 후 rmdev, cfgmgr'],
  ], MX + 6.8, 1.8, CW - 6.8, [1.75, CW - 6.8 - 1.75], { fontSize: 13 });
}

// ------------------------------------------------------------------ cases
pres.addSection({ title: '케이스별 절차' });
caseSlide({
  title: '케이스 1. 일반 LVM VG', mode: 'online',
  msg: '신규 LUN에 미러를 만든 뒤 기존 사본을 떼어 냅니다. 업무 중에 진행합니다',
  flow: ['extendvg', 'mirrorvg', 'syncvg', { t: 'STALE 0 확인', hot: true }, 'unmirrorvg', 'reducevg', 'rmdev'],
  code: [
    '# 3단계 (예: datavg, 기존 hdisk1 → 신규 hdisk5)',
    'extendvg datavg hdisk5',
    'mirrorvg -s datavg hdisk5',
    'nohup syncvg -P 8 -v datavg > /tmp/syncvg.log 2>&1 &',
    'lsvg datavg | grep STALE      # 0 이 될 때까지',
    '',
    '# 4단계',
    'unmirrorvg datavg hdisk1',
    'lspv -l hdisk1                # 비어 있어야 함',
    'reducevg datavg hdisk1',
    'chvg -Qy datavg               # 원래 쿼럼이 켜져 있었다면',
    'rmdev -dl hdisk1',
  ],
  check: ['STALE PPs: 0', 'lsvg -p datavg에 신규 디스크만', 'lsvg -l datavg 모든 LV open/syncd', 'PV당 PP 한도 초과면 chvg -t 먼저 (런북에 포함)'],
  rollback: ['3단계 중: unmirrorvg datavg hdisk5 → reducevg datavg hdisk5', '4단계 후: 기존 LUN 재매핑 → 다시 mirrorvg'],
  notes: '가장 기본 절차입니다. mirrorvg -s로 미러만 만들고 syncvg를 병렬(-P 8)로 돌립니다. VG가 이미 두 벌 미러라 세 번째 사본을 못 만들면 MAKUS NEXUS AIX는 migratepv 방식을 고릅니다. 일반(비 scalable) VG는 PV당 PP 한도에 걸리면 chvg -t로 먼저 늘립니다.',
});
caseSlide({
  title: '케이스 2. rootvg', mode: 'online',
  msg: '일반 VG 절차에 부트 이미지, 부트 리스트, 덤프·페이징 확인과 재부팅 시험이 더해집니다',
  flow: ['extendvg', 'mirrorvg', { t: 'bosboot', hot: true }, 'bootlist', 'unmirrorvg', 'chpv -c', 'reducevg'],
  code: [
    'extendvg rootvg hdisk4',
    'mirrorvg -s rootvg hdisk4',
    'syncvg -P 8 -v rootvg',
    'bosboot -ad /dev/hdisk4',
    'bootlist -m normal hdisk4 hdisk0',
    'shutdown -Fr                  # 정비 창: 미러 상태로 부팅 시험',
    '',
    '# 4단계 (bootinfo -b = hdisk4 확인 후)',
    'unmirrorvg rootvg hdisk0',
    'chpv -c hdisk0                # 기존 디스크 부트 레코드 삭제',
    'reducevg rootvg hdisk0',
    'bosboot -ad /dev/hdisk4',
    'bootlist -m normal hdisk4',
    'chvg -Qy rootvg               # 쿼럼 원복',
  ],
  check: ['bootlist -m normal -o = 신규 디스크', '미러 상태 재부팅 후 bootinfo -b = 신규', 'hd6, lg_dumplv가 신규 디스크에', 'lsps -a, sysdumpdev -l 위치 확인'],
  rollback: ['4단계 전: bootlist -m normal hdisk0 → unmirrorvg rootvg hdisk4', '부팅 실패: SMS에서 기존 디스크로 부팅 (기존 LUN 보존 중)'],
  notes: 'rootvg는 데이터 이동은 일반 VG와 같지만 부트 관련 작업이 더 있습니다. 미러 직후와 기존 디스크 제거 후 두 번 bosboot와 bootlist를 맞춥니다. 재부팅 시험은 기존 디스크를 빼기 전, 미러가 살아 있을 때 합니다. 신규 디스크로 못 올라와도 bootlist 두 번째인 기존 디스크로 부팅되므로 안전합니다. 4단계를 시작한 뒤에는 되돌릴 디스크가 없습니다.',
});
caseSlide({
  title: '케이스 3. GPFS 파일시스템', mode: 'online',
  msg: '신규 NSD를 추가하고 기존 NSD를 비운 뒤 삭제합니다. 파일시스템은 마운트된 채로 진행합니다',
  flow: ['스탠자', 'mmcrnsd', 'mmadddisk', { t: 'empty', hot: true }, 'restripe -r', 'mmdeldisk', 'mmdelnsd'],
  code: [
    "cat > /tmp/gpfs01_nsd.stanza <<'EOF'",
    '%nsd: device=/dev/hdisk8 nsd=gpfs01_n01',
    '  servers=gpfsn1,gpfsn2 usage=dataAndMetadata',
    '  failureGroup=1 pool=system',
    'EOF',
    'mmcrnsd -F /tmp/gpfs01_nsd.stanza -v yes',
    'mmadddisk gpfs01 -F /tmp/gpfs01_nsd.stanza -v yes',
    'mmchdisk gpfs01 empty -d "nsd01;nsd02"   # 6027-000 경고: 복제 1이면 무시',
    'mmrestripefs gpfs01 -r -N gpfsn1,gpfsn2',
    'mmdf gpfs01                   # 기존 NSD 사용량 → 0',
    '# 4단계',
    'mmdeldisk gpfs01 "nsd01;nsd02" -N gpfsn1,gpfsn2',
    'mmdelnsd "nsd01;nsd02"',
  ],
  check: ['모든 노드에서 신규 LUN 인식, no_reserve', '신규 LUN ≤ pool 최대 디스크 크기 (mmdf)', 'usage, failureGroup, pool은 기존 NSD와 같게', 'mmlsdisk -L에서 desc가 신규 NSD에'],
  rollback: ['비우기 중: mmchdisk gpfs01 resume -d "nsd01;nsd02" → 신규 NSD mmdeldisk', 'mmdeldisk 후: 백업에서 복구'],
  notes: 'NSD 스탠자는 기존 NSD의 서버 목록, 용도, failure group, pool을 그대로 복사합니다. mmchdisk empty로 기존 디스크에 새 블록이 쓰이지 않게 한 뒤 mmrestripefs -r로 옮깁니다. 복제(m2/r2)가 있으면 failure group을 기존과 같게 맞춰야 복제가 유지됩니다. 끝나고 균형이 필요하면 mmrestripefs -b를 선택으로 돌립니다. 실제 클러스터(GPFS 5.x, 4노드)에서 시험 파일시스템으로 이 순서를 끝까지 해 보았고 데이터가 그대로였습니다. pool에 넣을 수 있는 디스크 크기는 mmcrfs 때 정해지므로(mmdf 첫 줄 "Maximum disk size allowed") 신규 LUN을 크게 받으면 mmadddisk가 실패합니다. 기본 복제가 1이면 비우기 때 나오는 6027-000 경고는 무시해도 됩니다.',
});
caseSlide({
  title: '케이스 4. GPFS tiebreaker 디스크', mode: 'ccr',
  msg: 'quorum tiebreaker로 쓰는 NSD를 신규 LUN으로 바꿉니다. CCR 저장소면 업무 중에 가능합니다',
  flow: ['NSD 생성', 'tiebreaker 지정', 'mmgetstate', '기존 mmdelnsd'],
  code: [
    'mmlscluster | grep -i "repository type"   # CCR 확인',
    'mmlsconfig tiebreakerDisks',
    '',
    "cat > /tmp/tb_nsd.stanza <<'EOF'",
    '%nsd: device=/dev/hdisk14 nsd=tb_n01 servers=gpfsn1,gpfsn2',
    'EOF',
    'mmcrnsd -F /tmp/tb_nsd.stanza -v yes',
    'mmchconfig tiebreakerDisks="tb_n01"',
    'mmgetstate -a',
    '',
    '# CCR이 아니면(서버 기반) 클러스터를 내리고 변경',
    '#   mmshutdown -a ; mmchconfig ... ; mmstartup -a',
    'mmdelnsd "tb01"',
  ],
  check: ['mmlsconfig tiebreakerDisks = 신규 NSD', '모든 노드 active', 'tiebreaker 개수(1 또는 3)는 기존과 같게'],
  rollback: ['기존 NSD 삭제 전: mmchconfig tiebreakerDisks="tb01"'],
  notes: 'tiebreaker 디스크 교체입니다. CCR 저장소를 쓰는 GPFS 5.x 클러스터는 온라인으로 바꿀 수 있고, 서버 기반 저장소면 mmshutdown -a가 필요해 다운타임이 생깁니다. MAKUS NEXUS AIX는 mmlscluster 결과로 이를 구분해 런북에 반영합니다.',
});
caseSlide({
  title: '케이스 5. Oracle raw LV', mode: 'online',
  msg: 'raw LV가 든 VG를 일반 VG처럼 미러로 옮깁니다. LV 이름과 장치 파일이 그대로라 DB 설정은 바뀌지 않습니다',
  flow: ['권한 기록', 'extendvg', 'mirrorvg', 'syncvg', 'unmirrorvg', 'reducevg', '권한 확인'],
  code: [
    'ls -l /dev/r* | grep oracle > /tmp/raw_before.txt',
    '',
    'extendvg oravg hdisk10 hdisk11',
    'mirrorvg -s oravg hdisk10 hdisk11',
    'nohup syncvg -P 8 -v oravg > /tmp/syncvg.log 2>&1 &',
    'lsvg oravg | grep STALE',
    '',
    '# 4단계',
    'unmirrorvg oravg hdisk1 hdisk2',
    'reducevg oravg hdisk1 hdisk2',
    '',
    'ls -l /dev/r* | grep oracle | diff - /tmp/raw_before.txt',
  ],
  check: ['/dev/r<lv> 소유자·권한이 이관 전과 같음', '동기화 중 I/O 부하: 한산한 시간에', 'DBA에게 작업 시간 공지'],
  rollback: ['케이스 1과 같음 (unmirrorvg 신규 → reducevg)'],
  notes: 'Oracle이 raw LV를 쓰더라도 LV는 그대로이고 그 밑의 PV만 바뀌므로 DB 쪽 변경은 없습니다. 다만 미러 동기화 동안 디스크 부하가 생기므로 업무가 한산한 시간에 진행하고, 장치 파일 권한이 유지되는지 이관 전후를 비교합니다.',
});
caseSlide({
  title: '케이스 6. Oracle raw hdisk', mode: 'down',
  msg: 'DB가 hdisk를 직접 쓰면 미러가 안 되므로, DB를 멈추고 dd로 복사한 뒤 장치를 바꿉니다',
  flow: [{ t: 'DB 중지', hot: true }, 'dd 복사', 'cksum 비교', '링크/rendev', '권한', { t: 'DB 기동', hot: true }],
  code: [
    '# DBA: shutdown immediate 확인 후',
    'dd if=/dev/rhdisk3 of=/dev/rhdisk12 bs=1024k',
    'dd if=/dev/rhdisk3  bs=1024k count=20480 | cksum',
    'dd if=/dev/rhdisk12 bs=1024k count=20480 | cksum',
    '',
    '# 링크로 쓰는 경우',
    'ln -sf /dev/rhdisk12 /oradata/ORCL/redo01.log',
    '# 장치 이름을 직접 쓰는 경우',
    'rendev -l hdisk3 -n hdisk3old',
    'rendev -l hdisk12 -n hdisk3',
    '',
    '# 새 장치 파일 권한 (링크면 rhdisk12, rendev면 rhdisk3)',
    'chown oracle:dba /dev/rhdiskN ; chmod 660 /dev/rhdiskN',
  ],
  check: ['두 cksum 값이 같음 (count = 기존 크기 MB)', 'DB 기동 후 alert log 오류 없음', 'v$logfile, v$datafile 경로 정상'],
  rollback: ['링크를 기존 장치로: ln -sf /dev/rhdisk3 …', 'rendev 원복 후 DB 기동 (기존 디스크는 그대로)'],
  notes: '유일하게 다운타임이 꼭 필요한 케이스입니다. 신규 LUN은 기존 이상 크기여야 하고, cksum은 기존 크기만큼만 비교합니다. DB가 링크로 장치를 가리키면 링크만 바꾸고, 장치 이름을 직접 쓰면 rendev로 이름을 맞바꿉니다. 기존 디스크는 건드리지 않으므로 되돌리기가 쉽습니다. 가능하면 RMAN 이관이나 ASM 전환도 DBA와 검토하세요.',
});
caseSlide({
  title: '케이스 7. Oracle ASM 디스크그룹', mode: 'online',
  msg: '디스크 추가와 기존 디스크 제거를 한 문장으로 실행해 리밸런스를 한 번만 돌립니다',
  flow: ['rendev·권한', '빈 디스크 확인', 'ADD + DROP', { t: 'REBALANCE', hot: true }, 'FORMER 확인', 'rmdev'],
  code: [
    'rendev -l hdisk14 -n asm_data05',
    'lquerypv -h /dev/asm_data05 80 10   # 모두 0',
    'chown grid:asmadmin /dev/rasm_data05',
    'chmod 660 /dev/rasm_data05',
    '',
    '-- su - grid ; sqlplus / as sysasm',
    'ALTER DISKGROUP DATA',
    "  ADD DISK '/dev/rasm_data05' NAME DATA_0004",
    '  DROP DISK DATA_0000',
    '  REBALANCE POWER 8;',
    'SELECT operation, state, est_minutes',
    '  FROM v$asm_operation;',
    'SELECT path, header_status FROM v$asm_disk;',
  ],
  check: ['v$asm_operation이 비면 완료', '기존 디스크 header_status = FORMER', 'asm_diskstring이 새 이름 포함', 'NORMAL/HIGH면 failgroup 지정'],
  rollback: ['리밸런스 중: ALTER DISKGROUP DATA UNDROP DISKS;', '끝난 뒤: 기존 디스크를 다시 ADD'],
  notes: 'ASM은 ADD와 DROP을 한 문장에 넣어야 데이터가 한 번만 움직입니다. 새 장치 이름은 기존 규칙(asm_dataNN)에 맞추고 grid:asmadmin 660으로 바꿉니다. RAC처럼 여러 노드가 공유하면 모든 노드에서 같은 이름과 no_reserve가 필요합니다. 투표 디스크가 있는 디스크그룹이면 crsctl query css votedisk로 위치도 확인합니다.',
});
caseSlide({
  title: '케이스 8. PowerHA 공유 VG', mode: 'online',
  msg: '공유 VG는 반드시 C-SPOC(cli_*)으로 바꿔야 대기 노드의 ODM도 함께 바뀝니다',
  flow: ['모든 노드 인식', 'no_reserve·PVID', 'cli_extendvg', 'cli_mirrorvg', 'cli_unmirrorvg', 'cli_reducevg', 'verify·sync'],
  code: [
    '# 모든 노드',
    'cfgmgr',
    'chdev -l hdisk4 -a reserve_policy=no_reserve',
    'chdev -l hdisk4 -a pv=yes',
    '',
    '# 활성 노드',
    'CSPOC=/usr/es/sbin/cluster/cspoc',
    '$CSPOC/cli_extendvg appvg hdisk4',
    '$CSPOC/cli_mirrorvg -s appvg hdisk4',
    '$CSPOC/cli_syncvg -P 8 -v appvg',
    '$CSPOC/cli_unmirrorvg appvg hdisk2',
    '$CSPOC/cli_reducevg appvg hdisk2',
    'clmgr verify cluster ; clmgr sync cluster',
  ],
  check: ['대기 노드 lspv에 신규 디스크가 appvg로', 'clmgr verify 오류 없음', '가능하면 페일오버 시험'],
  rollback: ['cli_unmirrorvg appvg hdisk4 → cli_reducevg', '일반 extendvg/mirrorvg 금지 (ODM 불일치)'],
  notes: '노드마다 hdisk 번호가 다를 수 있으므로 PVID로 같은 디스크인지 확인합니다. MAKUS NEXUS AIX는 노드별 이름을 일련번호로 맞춰 줍니다. 일반 LVM 명령으로 바꾸면 대기 노드 ODM이 달라져 페일오버 때 VG를 못 올릴 수 있습니다.',
});
caseSlide({
  title: '케이스 9. PowerHA CAA 저장소 디스크', mode: 'online',
  msg: 'caavg_private 디스크를 clmgr로 교체합니다. 클러스터는 계속 동작합니다',
  flow: ['모든 노드 인식', 'add repository', 'replace repository', 'lscluster 확인', '기존 rmdev'],
  code: [
    'lspv | grep caavg_private',
    'clmgr query repository',
    '',
    'clmgr add repository hdisk6      # 백업 저장소로 등록',
    'clmgr replace repository hdisk6',
    '',
    'clmgr query repository',
    'lscluster -d | grep -E "hdisk|Type"',
    'lscluster -m | grep -i state',
  ],
  check: ['모든 노드에서 같은 LUN, VG 없음', '크기 512MB 이상', 'lscluster -d에 신규 디스크만'],
  rollback: ['기존 디스크 삭제 전: clmgr replace repository <기존 hdisk>'],
  notes: 'CAA 저장소 디스크는 VG처럼 미러하지 않고 clmgr로 교체합니다. 신규 디스크는 모든 노드에 매핑돼 있어야 하고 어떤 VG에도 속하지 않아야 합니다.',
});

// VIOS vSCSI: two slides
caseSlide({
  title: '케이스 10-1. VIOS vSCSI: VIOS에서 매핑', mode: 'online',
  msg: '두 VIOS 모두에 같은 신규 LUN을 같은 vhost로 매핑합니다. padmin으로 실행합니다',
  flow: ['cfgdev', 'chkdev', 'no_reserve', 'mkvdev', 'lsmap'],
  code: [
    '# vios1, vios2 둘 다 (padmin)',
    'cfgdev',
    'chkdev -dev hdisk4 -verbose | grep -E "IDENTIFIER|PHYS2VIRT"',
    'chdev -dev hdisk4 -attr reserve_policy=no_reserve',
    '',
    'mkvdev -vdev hdisk4 -vadapter vhost0 -dev n_vtd_l10_rvg',
    'lsmap -vadapter vhost0',
  ],
  check: ['두 VIOS의 백엔드가 같은 일련번호', 'PHYS2VIRT_CAPABLE: YES', 'vhost는 기존 VTD와 같은 어댑터', 'VIOS 1대만 매핑하면 경로가 줄어 사후 검증 실패'],
  rollback: ['rmvdev -vtd n_vtd_l10_rvg (두 VIOS 모두)'],
  notes: 'vSCSI 클라이언트는 VIOS가 LUN을 대신 보여 주므로 VIOS 쪽 매핑이 먼저입니다. 듀얼 VIOS는 두 VIOS 모두 no_reserve여야 클라이언트 MPIO가 동작합니다. 새 VTD 이름은 기존 이름 앞에 n_을 붙입니다.',
});
caseSlide({
  title: '케이스 10-2. VIOS vSCSI: LPAR 이관과 정리', mode: 'online',
  msg: 'LPAR에서 새 가상 디스크로 미러를 옮긴 뒤, VIOS에서 기존 매핑을 지웁니다',
  flow: ['LPAR cfgmgr', 'qd·hcheck', 'LPAR 미러', 'LPAR 기존 제거', 'VIOS rmvdev', 'VIOS rmdev'],
  code: [
    '# LPAR (root)',
    'cfgmgr ; lspv | grep -w None',
    'lspath -l hdisk2              # vscsi0, vscsi1',
    '# 새 hdisk 확인 → collect.sh 재수집 → <NEW:> 채워짐',
    'chdev -l hdisk2 -a queue_depth=32 -a hcheck_interval=60',
    'extendvg rootvg hdisk2 ; mirrorvg -s rootvg hdisk2',
    'bosboot -ad /dev/hdisk2 ; bootlist -m normal hdisk2',
    'unmirrorvg rootvg hdisk0 ; reducevg rootvg hdisk0',
    'rmdev -dl hdisk0',
    '',
    '# VIOS (padmin), LPAR에서 지운 뒤',
    'rmvdev -vtd vtd_l10_rvg',
    'rmdev -dev hdisk2',
  ],
  check: ['LPAR lspath: 두 경로 모두 Enabled', 'queue_depth = VIOS 백엔드 값', 'lsmap에 신규 VTD만'],
  rollback: ['LPAR: unmirrorvg 신규 → reducevg', 'VIOS: 기존 VTD 지우기 전이면 그대로 유지'],
  notes: '실제 장비(AIX 7.2 + VIOS 3.1)에서 1GB 시험 VG로 이 순서를 끝까지 해 보았고 데이터 체크섬이 그대로였습니다. 새 가상 디스크 이름은 lscfg 위치 코드 끝의 L8x 번호로 VIOS lsmap의 LUN과 맞춰 찾습니다. LPAR 쪽은 케이스 1, 2와 같습니다. vSCSI 디스크의 기본 queue_depth는 3이라 VIOS 백엔드 값에 맞추고 hcheck_interval을 60으로 둡니다. 기존 VTD와 백엔드 디스크는 LPAR에서 기존 디스크를 지운 뒤에 VIOS에서 지웁니다.',
});
caseSlide({
  title: '케이스 11. VIOS 자체 rootvg', mode: 'online',
  msg: 'SAN 부팅 VIOS는 mirrorios로 옮깁니다. -defer로 자동 재부팅을 막습니다',
  flow: ['viosbr·backupios', 'extendvg -f', 'mirrorios -defer', 'unmirrorios', 'reducevg', 'bootlist·bosboot'],
  code: [
    '# padmin',
    'viosbr -backup -file nexus_aix_before',
    'backupios -file /home/padmin/backup/vios2.mksysb -mksysb',
    'extendvg -f rootvg hdisk5',
    'mirrorios -defer -f hdisk5',
    'lsvg -lv rootvg',
    '# 4단계',
    'unmirrorios hdisk0',
    'reducevg rootvg hdisk0',
    'bootlist -mode normal hdisk5',
    'oem_setup_env',
    'bosboot -ad /dev/hdisk5',
    'exit',
  ],
  check: ['bootlist -mode normal -ls = 신규 디스크', '재부팅은 VIOS 한 대씩', '다른 VIOS 경로 정상 확인 후'],
  rollback: ['4단계 전: bootlist -mode normal hdisk0 → unmirrorios hdisk5'],
  notes: 'VIOS 자신의 rootvg가 SAN에 있을 때입니다. 내장 디스크 부팅 VIOS는 해당 없습니다. 재부팅 시험은 반드시 한 대씩, 클라이언트 LPAR의 경로가 다른 VIOS로 정상인지 확인하고 진행합니다.',
});
caseSlide({
  title: '케이스 12. NPIV LPAR', mode: 'online',
  msg: 'LPAR가 신규 LUN을 직접 봅니다. VIOS에서 바꿀 것은 없고 LPAR 절차는 케이스 1, 2와 같습니다',
  flow: ['WWPN 쌍 조닝', 'LPAR cfgmgr', '케이스 1·2 절차', '기존 LUN 해제'],
  code: [
    '# HMC: 가상 WWPN 쌍 (활성 + LPM용)',
    'lshwres -m <관리 시스템> -r virtualio --rsubtype fc \\',
    '  --level lpar -F lpar_name,wwpns',
    '',
    '# VIOS (확인만)',
    'lsmap -all -npiv',
    '',
    '# LPAR',
    'cfgmgr',
    'lsmpio -ql hdisk2 | grep -E "Vendor|Capacity|Serial"',
    'lspath -l hdisk2',
    '# 이후 케이스 1(데이터 VG), 2(rootvg)',
  ],
  check: ['WWPN 쌍 두 개 모두 조닝·매핑', 'lspath 모든 경로 Enabled', 'LPM 대상이면 이동 시험'],
  rollback: ['케이스 1·2와 같음'],
  notes: 'NPIV는 LPAR에 가상 FC 포트 WWPN이 두 개씩 있습니다. 두 번째는 LPM(라이브 파티션 이동) 때 쓰이므로 둘 다 조닝하지 않으면 LPM이 실패합니다. MAKUS NEXUS AIX LUN 요청서에 LPAR별 WWPN이 들어갑니다.',
});
caseSlide({
  title: '케이스 13. SDDPCM → AIXPCM 전환', mode: 'option',
  msg: '기존 스토리지가 SDDPCM이면 이관 뒤 AIX 기본 PCM으로 바꿉니다. 재부팅이 필요한 선택 작업입니다',
  flow: ['드라이버 확인', 'manage_disk_drivers', { t: '재부팅', hot: true }, 'installp -u', '속성 재확인'],
  code: [
    'manage_disk_drivers -l',
    'lslpp -l | grep -i sddpcm        # 패키지 이름 확인',
    '',
    'manage_disk_drivers -d IBMSVC -o AIX_AAPCM',
    '#   DS8000이면 -d 2107DS8K',
    'shutdown -Fr',
    '',
    'lsdev -Cc disk                   # MPIO IBM ... FC Disk',
    'installp -u devices.sddpcm.72.rte',
    'lsattr -El hdisk4 -a reserve_policy \\',
    '  -a queue_depth -a algorithm',
  ],
  check: ['모든 디스크가 AIXPCM으로 표시', 'reserve, queue_depth, algorithm 다시 맞춤', 'lspath 모든 경로 Enabled'],
  rollback: ['manage_disk_drivers -d IBMSVC -o NO_OVERRIDE → 재부팅 (SDDPCM 제거 전)'],
  notes: 'SDDPCM은 최신 AIX에서 지원이 끝나 AIXPCM으로 바꾸기를 권합니다. 드라이버가 바뀌면 디스크 속성 기본값이 바뀌므로 재부팅 후 다시 확인합니다. 이관 작업과 같은 정비 창에 묶어도 되고 따로 해도 됩니다.',
});

// ------------------------------------------------------------------ cleanup & finish
pres.addSection({ title: '마무리' });
{
  const s = content('마무리', '4단계 기존 디스크 정리 순서', '위에서 아래 순서를 지켜야 장치가 다시 생기거나 경로 오류가 나지 않습니다',
    '정리는 안쪽부터 바깥쪽 순서입니다. LPAR에서 디스크를 지우고, VIOS에서 VTD와 백엔드 디스크를 지우고, 마지막에 스토리지에서 매핑을 해제합니다. 해제 후 cfgmgr로 기존 디스크가 다시 생기지 않는지 확인합니다.');
  const items = [
    ['VG·NSD·ASM에서 기존 디스크 제거', 'reducevg, mmdeldisk, ASM FORMER 확인'],
    ['LPAR에서 장치 삭제', 'lspv로 VG None 확인 → rmdev -dl hdiskN'],
    ['VIOS에서 VTD·백엔드 삭제', 'rmvdev -vtd 기존VTD → rmdev -dev hdiskN'],
    ['스토리지에서 매핑 해제', '런북의 "해제" 목록 일련번호만. "유지" 목록(미수집 LPAR용)은 건드리지 않음. LUN은 보존'],
    ['장치 재확인', 'cfgmgr / cfgdev 후 Defined·Missing 경로 없음'],
    ['보존 기간 후 LUN 삭제', '스토리지 담당과 일정 합의'],
  ];
  items.forEach(([t, d], i) => {
    const y = 1.85 + i * 0.8;
    s.addText(String(i + 1), { x: MX, y, w: 0.6, h: 0.6, shape: SH.ellipse, fill: { color: i === 3 ? C.accent2 : C.accent1 }, color: C.background1, fontSize: 18, bold: true, align: 'center', valign: 'middle', margin: 0, objectName: objName('n') });
    s.addText(t, { x: MX + 0.85, y, w: 4.6, h: 0.6, fontSize: 18, bold: true, color: C.text1, valign: 'middle', margin: 0, objectName: objName('t') });
    s.addText(d, { x: MX + 5.6, y, w: CW - 5.6, h: 0.6, fontSize: 15, color: C.accent5, valign: 'middle', margin: 0, objectName: objName('d') });
  });
}
{
  const s = content('마무리', '5단계 사후 확인과 완료 보고서', '작업 후 다시 수집해 MAKUS NEXUS AIX 사후 검증에 넣으면 아래 항목을 자동으로 비교합니다',
    '완료 확인은 사람이 눈으로 보는 대신 이관 전후 수집 결과를 비교합니다. 실패 항목이 하나라도 있으면 완료 보고서 판정이 실패로 나옵니다.');
  const cards = [
    ['디스크', ['기존 스토리지 디스크 없음', 'Defined·Missing 없음', '모든 경로 Enabled']],
    ['VG·파일시스템', ['모든 VG가 신규 디스크에', 'STALE 0, 쿼럼 원복', '마운트·크기 그대로']],
    ['부팅', ['bootlist = 신규 디스크', '덤프·페이징 위치', '재부팅 시험 결과']],
    ['GPFS·PowerHA', ['NSD 모두 신규, ready/up', 'tiebreaker, CAA 신규', 'RG 상태 이관 전과 같음']],
    ['Oracle', ['ASM 디스크 모두 신규', 'raw 링크·소유자 그대로', 'pmon 프로세스 동작']],
    ['VIOS·로그', ['VTD 수, NPIV 매핑 그대로', '이관 후 새 errpt 없음', '서명란: 작업자·담당자']],
  ];
  const cw = (CW - 0.6) / 3, chh = 2.35;
  cards.forEach(([t, it], i) => card(s, t, it, MX + (i % 3) * (cw + 0.3), 1.85 + Math.floor(i / 3) * (chh + 0.25), cw, chh, 'check'));
}
{
  const s = content('마무리', '위험 요소와 대응', 'MAKUS NEXUS AIX 계획서의 "위험" 표에 서버별로 나옵니다. 높음은 진행 전에 해결합니다',
    '자주 나오는 위험과 대응입니다. 특히 공유 디스크의 reserve_policy와 벤더 ODM 누락은 작업 중 장애로 이어지므로 2단계에서 반드시 확인합니다.');
  const hi = (t) => ({ text: t, options: { bold: true, color: HEX.accent3 } });
  const mid = (t) => ({ text: t, options: { bold: true, color: HEX.accent2 } });
  table(s, [
    ['수준', '위험', '대응'],
    [hi('높음'), '공유 디스크가 single_path(reserve)', '2단계에서 모든 노드 no_reserve'],
    [hi('높음'), '벤더 ODM 없음 ("Other FC SCSI Disk")', 'ODM 설치 → rmdev → cfgmgr'],
    [hi('높음'), '신규 LUN이 기존보다 작음', 'LUN 요청서 크기대로 다시 할당'],
    [mid('중간'), 'VG의 PV당 PP 한도 초과', 'chvg -t (런북에 포함)'],
    [mid('중간'), '동기화·리밸런스 중 I/O 부하', '한산한 시간, syncvg -P / POWER 조절'],
    [mid('중간'), 'NPIV 대기 WWPN 미조닝', '두 WWPN 모두 조닝'],
    [mid('중간'), 'rootvg 부트 설정 누락', 'bosboot·bootlist 두 번, 재부팅 시험'],
  ], MX, 1.8, CW, [1.2, 5.3, CW - 6.5], { fontSize: 14, rowH: 0.52 });
}
{
  const s = content('마무리', '검증 이력과 운영 적용 조건', '실제 장비로 vSCSI·NPIV VG, GPFS NSD 교체를 확인. 나머지는 개발 서버에서 먼저 시험합니다',
    '어디까지 확인했는지 정리한 표입니다. 시뮬레이터는 모든 케이스를 이관 완료까지 돌렸고, 실제 장비에서는 VIOS vSCSI로 붙은 시험 VG, NPIV로 직접 붙은 시험 VG, GPFS 시험 파일시스템의 NSD를 런북대로 옮겼습니다. 실제 장비로 안 해 본 케이스는 운영 적용 전에 개발 서버의 시험 LUN으로 먼저 해 보고, 관련 서버(VIOS 2대, GPFS 모든 노드, PowerHA 모든 노드)를 빠짐없이 수집해야 합니다.');
  table(s, [
    ['검증', '범위', '결과'],
    ['자동 테스트', '파싱·분석·계획·검증 30개', '통과'],
    ['런북 시뮬레이터', '9개 시나리오를 이관 완료까지 실행', '데이터 손실 없음'],
    ['망가뜨린 런북', '단계 누락·순서 바뀜 16종', '16종 모두 잡음'],
    ['실제 장비 이관 1', 'AIX 7.2 + VIOS 3.1, 1GB 시험 VG (vSCSI)', '체크섬 일치, 검증 통과'],
    ['실제 장비 이관 2', 'GPFS 5.x 4노드, 시험 파일시스템 NSD 교체', '체크섬 일치, 검증 통과'],
    ['실제 장비 이관 3', 'NPIV 직접 연결 Pure LUN, 시험 VG', '체크섬 일치, 검증 통과'],
  ], MX, 1.8, CW, [2.6, 6.2, CW - 8.8], { fontSize: 14, rowH: 0.38 });
  const cw = (CW - 0.3) / 2, y = 4.45, h = 2.4;
  card(s, '실제 시험에서 찾아 고친 것', ['vSCSI 경로 수를 VG별로 비교 (오판정 수정)', 'GPFS pool 최대 디스크 크기 확인', 'GPFS 복제 경고(6027-000) 설명', 'LUN 일부만 보일 때 임의 짝 경고'], MX, y, cw, h, 'check');
  card(s, '실제 장비로 아직 안 해 본 것', ['rootvg 재부팅, GPFS tiebreaker 교체', 'Oracle raw/ASM, PowerHA', 'VIOS 2대 동시 매핑, 스토리지 매핑 해제'], MX + cw + 0.3, y, cw, h, 'warn');
}
slideNo++;
{
  const s = pres.addSlide({ masterName: 'DARK', sectionTitle: '마무리' });
  s.addText('작업 원칙 세 가지', { placeholder: 'title' });
  s.addText([
    { text: '런북은 초안입니다. 디스크 이름과 일련번호 짝을 검토한 뒤 실행합니다', options: { bullet: { type: 'number' }, breakLine: true, paraSpaceAfter: 8 } },
    { text: '단계마다 "확인"을 본 뒤 다음으로 넘어갑니다. 특히 4단계 전', options: { bullet: { type: 'number' }, breakLine: true, paraSpaceAfter: 8 } },
    { text: '기존 LUN은 보존 기간 동안 지우지 않습니다. 마지막 되돌리기 수단입니다', options: { bullet: { type: 'number' } } },
  ], { placeholder: 'sub' });
  s.addNotes('마지막으로 원칙 세 가지입니다. 런북은 수집 시점 구성으로 만든 초안이므로 작업 직전에 다시 수집해 확인하고, 4단계 전에는 3단계 확인을 모두 마치며, 기존 LUN은 매핑만 해제한 채 보존합니다.');
}

// ------------------------------------------------------------------ write
(async () => {
  if (warnings.length) { console.error('텍스트 넘침 의심:\n  ' + warnings.join('\n  ')); if (!process.argv.includes('--force')) process.exit(2); }
  await pres.writeFile({ fileName: OUT });
  let applyTheme;
  try { ({ applyTheme } = require(process.env.APPLY_THEME || './apply_theme.js')); } catch (e) { applyTheme = null; }
  if (applyTheme) await applyTheme(OUT, THEME);
  else console.error('apply_theme.js를 찾지 못해 테마 색을 쓰지 못했습니다 (APPLY_THEME 환경 변수로 경로 지정)');
  console.log(OUT, slideNo + '장');
})();
