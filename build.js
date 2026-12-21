#!/usr/bin/env node
// MAKUS NEXUS AIX build: src/*.js + collect.sh + 예제 → dist/nexus-aix.html (단일 오프라인 파일)
//               test/fixtures → docs/samples/*.html (예제 보고서)
'use strict';
const fs = require('fs');
const path = require('path');
const R = (...p) => path.join(__dirname, ...p);
const ENGINE = ['core', 'parse', 'analyze', 'plan', 'verify', 'render', 'xlsx'];

for (const f of ENGINE) require(R('src', f + '.js'));
const S = globalThis.SANMIG;

// <script> 안에 넣을 때 '</script' 가 끝 태그로 읽히지 않게
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');
const js = (v) => safe(JSON.stringify(v)).replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
const fixture = (n) => fs.readFileSync(R('test', 'fixtures', n + '.txt'), 'utf8');

function buildApp() {
  const engine = ENGINE.map((f) => '// ---- ' + f + '.js ----\n' + fs.readFileSync(R('src', f + '.js'), 'utf8')).join('\n');
  const tpl = fs.readFileSync(R('src', 'app.html'), 'utf8');
  const samples = { plan: fixture('vios-ready'), before: fixture('lvm-ready'), after: fixture('lvm-after-bad') };
  const out = tpl
    .replace('/*__ENGINE__*/', () => safe(engine))
    .replace("/*__COLLECT__*/ ''", () => js(fs.readFileSync(R('collect.sh'), 'utf8')))
    .replace('/*__SAMPLES__*/ {}', () => js(samples));
  if (out.includes('__ENGINE__') || out.includes('__COLLECT__') || out.includes('__SAMPLES__')) throw new Error('template placeholder not replaced');
  fs.mkdirSync(R('dist'), { recursive: true });
  fs.writeFileSync(R('dist', 'nexus-aix.html'), out);
  return out.length;
}

// ------------------------------------------------------------------ Excel edition (nexus-aix.xlsm)
// 안내 / 이관전입력 / 이관후입력 시트 + 숨긴 _engine 시트(엔진 JS) + VBA 매크로.
// 매크로는 엔진을 PC의 Edge(헤드리스)로 돌리고 결과 .xlsx의 시트를 이 통합문서로 복사한다.
function buildExcel() {
  const { vbaProject, asciiVba } = require('./tools/vba.js');
  const ST = S.XLSX_STYLE, xml = S.xlsxXml;
  const engine = safe(ENGINE.map((f) => fs.readFileSync(R('src', f + '.js'), 'utf8')).join('\n') + '\n' + fs.readFileSync(R('src', 'excel', 'runner.js'), 'utf8'));
  if (/[\ud800-\udfff]/.test(engine)) throw new Error('engine has astral characters (cell split would break them)');
  const CH = 30000, chunks = [];
  for (let i = 0; i < engine.length; i += CH) chunks.push([{ v: engine.slice(i, i + CH), s: 0 }]);
  const moduleSrc = asciiVba(fs.readFileSync(R('src', 'excel', 'nexus-aix.bas'), 'utf8'));
  const T = (v) => ({ v, s: ST.title }), SUB = (v) => ({ v, s: ST.sub }), B = (v) => ({ v, s: ST.bold }), P = (v) => ({ v, s: ST.plain });

  // buttons (DrawingML shapes with a macro)
  const EMU = 9525;
  let id = 2;
  const btn = (x, y, w, h, text, macro, color) => `<xdr:absoluteAnchor><xdr:pos x="${x * EMU}" y="${y * EMU}"/><xdr:ext cx="${w * EMU}" cy="${h * EMU}"/>
<xdr:sp macro="[0]!${macro}" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id}" name="${macro}_${id++}"/><xdr:cNvSpPr/></xdr:nvSpPr>
<xdr:spPr><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="${color === 'FFFFFF' ? 'B8B7B0' : color}"/></a:solidFill></a:ln></xdr:spPr>
<xdr:txBody><a:bodyPr vertOverflow="clip" horzOverflow="clip" wrap="square" rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="ko-KR" altLang="en-US" sz="1100" b="1"><a:solidFill><a:srgbClr val="${color === 'FFFFFF' ? '333333' : 'FFFFFF'}"/></a:solidFill><a:latin typeface="맑은 고딕"/><a:ea typeface="맑은 고딕"/></a:rPr><a:t>${xml(text)}</a:t></a:r></a:p></xdr:txBody></xdr:sp><xdr:clientData/></xdr:absoluteAnchor>`;
  const drawing = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    btn(30, 70, 230, 40, '① 이관 전 파일 불러오기', 'LoadBefore', '5B6B7F') + btn(275, 70, 230, 40, '② 계획 만들기', 'MakePlan', '2F6FB3') + btn(520, 70, 170, 40, '결과 시트 지우기', 'ClearResults', 'FFFFFF') +
    btn(30, 122, 230, 40, '③ 이관 후 파일 불러오기', 'LoadAfter', '5B6B7F') + btn(275, 122, 230, 40, '④ 완료 보고서 만들기', 'MakeReport', '25734A') + btn(520, 122, 170, 40, '입력 모두 지우기', 'ClearInputs', 'FFFFFF') +
    '</xdr:wsDr>';

  const guide = [
    [T('MAKUS NEXUS AIX 엑셀판 · AIX SAN 스토리지 이관 도우미')],
    [SUB(`MAKUS NEXUS AIX ${S.VERSION} · 수집 결과를 넣고 버튼을 누르면 이 통합문서 안에 계획·런북·완료 보고서 시트가 생깁니다. 분석은 이 PC 안에서만 하고, AIX에는 아무 명령도 실행하지 않습니다.`)],
    [], [], [], [], [], [], [], [],
    [B('옵션')],
    ['', B('보고서 제목'), { v: '', s: ST.input }],
    ['', B('디스크 짝 지정 (선택)'), { v: '', s: ST.input }],
    ['', '', SUB('자동 짝이 마음에 들지 않을 때만. 예) aixap01:hdisk2=hdisk10 (여러 개는 ; 로 구분)')],
    [B('사용 순서')],
    ['', B('1. 수집'), P('이관할 모든 서버(LPAR, VIOS, 클러스터의 모든 노드)에서 root로 실행: ksh collect.sh > /tmp/nexus_aix_$(hostname).txt 2>&1  (VIOS는 padmin → oem_setup_env 후). 결과 파일을 이 PC로 가져옵니다.')],
    ['', B('2. 계획'), P('① 이관 전 파일 불러오기로 파일을 모두 넣고 ② 계획 만들기. 요약, 분석, VG, 계획, LUN요청서, 위험, 사전점검, 런북, 되돌리기, 사후점검 시트가 생깁니다.')],
    ['', B('3. LUN 요청'), P('"LUN요청서" 시트를 스토리지 담당자에게 보냅니다. 신규 LUN이 매핑되면 서버에서 cfgmgr(VIOS는 cfgdev) 후 다시 수집 → 입력 모두 지우기 → ① → ② 로 다시 만들면 <NEW:…> 자리가 실제 디스크 이름으로 바뀝니다.')],
    ['', B('4. 작업'), P('"런북" 시트를 위에서부터 따라가며 명령을 실행하고, 결과·작업자·시각 칸에 기록합니다. 명령은 셀을 선택하고 수식 입력줄에서 복사하세요.')],
    ['', B('5. 완료 보고서'), P('작업 후 다시 수집해서 ③ 이관 후 파일 불러오기 → ④ 완료 보고서 만들기. "완료_" 시트들이 생깁니다. 이관전입력 시트는 계획 때 쓴 결과를 그대로 두세요.')],
    ['', B('6. 저장'), P('파일 → 다른 이름으로 저장 (.xlsm 그대로, 또는 결과만 공유하려면 .xlsx로 저장하면 매크로 없이 저장됩니다).')],
    [],
    [B('처음 열 때')],
    ['', B('매크로 허용'), P('메일·인터넷에서 받은 파일은 매크로가 막힙니다. 파일을 닫고 탐색기에서 파일 오른쪽 클릭 → 속성 → 아래쪽 "차단 해제" 체크 → 확인 후 다시 열고, 위쪽 노란 줄의 "콘텐츠 사용"을 누르세요.')],
    ['', B('필요한 것'), P('Windows용 Excel 2016 이상(Microsoft 365 포함)과 Microsoft Edge(Windows 10/11 기본 설치). Mac용 Excel에서는 동작하지 않습니다. 그 경우 nexus-aix.html을 쓰세요.')],
    ['', B('버튼이 안 될 때'), P('보안 정책으로 매크로가 막힌 PC라면 nexus-aix.html(브라우저용)에서 같은 결과를 엑셀로 저장할 수 있습니다. 매크로가 사라졌다면 Alt+F11 → 파일 → 파일 가져오기로 nexus-aix-module.bas를 넣고 .xlsm으로 저장하세요.')],
    ['', B('안전'), P('이 파일은 명령을 실행하지 않습니다. 런북 명령은 담당자가 검토 후 직접 실행합니다. 기존 LUN은 보존 기간 동안 지우지 마세요.')],
  ];
  const inputSheet = (name, codeName, title, help) => ({
    name, codeName, tab: 'FF8A9BB0', freeze: 3,
    cols: [{ w: 160, s: ST.mono }, { w: 12, max: 30, s: ST.mono }],
    rows: [[T(title)], [SUB(help)], [B('↓ 여기(A4)부터 수집 결과. "### nexus-aix-file:" 줄은 파일 구분 표시입니다.')]],
  });
  const sheets = [
    { name: '안내', codeName: 'Sheet1', tab: 'FF2F6FB3', cols: [3, 26, 120], rows: guide, drawing },
    inputSheet('이관전입력', 'Sheet2', '이관 전 수집 결과', '안내 시트의 "① 이관 전 파일 불러오기"를 쓰거나, A4 셀을 선택하고 붙여 넣으세요. 여러 서버 결과를 이어서 넣어도 됩니다. 계획과 완료 보고서의 "이관 전" 자료로 쓰입니다.'),
    inputSheet('이관후입력', 'Sheet3', '이관 후 수집 결과', '작업을 마친 뒤 다시 수집한 결과. 안내 시트의 "③ 이관 후 파일 불러오기"를 쓰거나 A4 셀에 붙여 넣으세요.'),
    { name: '_engine', codeName: 'Sheet4', state: 'veryHidden', cols: [20], rows: chunks },
  ];
  const vba = vbaProject({ workbook: 'ThisWorkbook', sheets: ['Sheet1', 'Sheet2', 'Sheet3', 'Sheet4'], modules: [{ name: 'nexus_aix', source: moduleSrc }] });
  const bytes = S.xlsxBytes(sheets, { title: 'MAKUS NEXUS AIX 엑셀판', vba, codeName: 'ThisWorkbook', now: NOW });
  fs.writeFileSync(R('dist', 'nexus-aix.xlsm'), bytes);
  fs.writeFileSync(R('dist', 'nexus-aix-module.bas'), moduleSrc);
  return bytes.length;
}

const PLAN_SAMPLES = [
  ['lvm', 'lvm-ready', '예제 1: 일반 LVM + rootvg, DS8K(SDDPCM) → SVC'],
  ['gpfs', 'gpfs-ready', '예제 2: GPFS 2노드 클러스터, Hitachi → Pure'],
  ['oracle', 'oracle-ready', '예제 3: Oracle (raw LV, raw hdisk, ASM), EMC → SVC'],
  ['oracle-before-lun', 'oracle-before', '예제 3-0: 신규 LUN 할당 전 (LUN 요청서 단계)'],
  ['powerha', 'powerha-ready', '예제 4: PowerHA 2노드, 같은 스토리지 내 LUN 교체'],
  ['vios', 'vios-ready', '예제 5: 듀얼 VIOS + vSCSI/NPIV LPAR, EMC → Pure'],
];
const VERIFY_SAMPLES = [
  ['verify-lvm-ok', 'lvm-ready', 'lvm-after', '완료 보고서 예제: LVM 정상 완료'],
  ['verify-lvm-fail', 'lvm-ready', 'lvm-after-bad', '완료 보고서 예제: LVM 미완료 (기존 디스크 잔존, STALE)'],
  ['verify-oracle-fail', 'oracle-ready', 'oracle-after-bad', '완료 보고서 예제: Oracle 미완료 (ASM DROP 미완료, raw 잔존)'],
  ['verify-vios-ok', 'vios-ready', 'vios-after', '완료 보고서 예제: VIOS 환경 정상 완료'],
];
const NOW = new Date(2026, 11, 1, 10, 0); // 예제는 날짜를 고정해 매번 같은 결과가 나오게

function buildSamples() {
  const dir = R('docs', 'samples');
  fs.mkdirSync(dir, { recursive: true });
  const made = [];
  for (const [name, fx, title] of PLAN_SAMPLES) {
    const P = S.plan(S.analyze(S.parse([{ name: fx + '.txt', text: fixture(fx) }])));
    const meta = { title, now: NOW, inputs: [fx + '.txt'] };
    fs.writeFileSync(path.join(dir, 'plan-' + name + '.html'), S.renderPlan(P, meta));
    fs.writeFileSync(path.join(dir, 'plan-' + name + '.xlsx'), S.planXlsx(P, meta));
    made.push('plan-' + name + '.html', 'plan-' + name + '.xlsx');
  }
  for (const [name, b, a, title] of VERIFY_SAMPLES) {
    const V = S.verify(S.parse([{ name: b, text: fixture(b) }]), S.parse([{ name: a, text: fixture(a) }]));
    const meta = { title, now: NOW, inputs: { before: [b + '.txt'], after: [a + '.txt'] } };
    fs.writeFileSync(path.join(dir, name + '.html'), S.renderVerify(V, meta));
    fs.writeFileSync(path.join(dir, name + '.xlsx'), S.verifyXlsx(V, meta));
    made.push(name + '.html', name + '.xlsx');
  }
  return made;
}

if (require.main === module) {
  const n = buildApp();
  console.log('dist/nexus-aix.html', Math.round(n / 1024) + ' KB');
  console.log('dist/nexus-aix.xlsm', Math.round(buildExcel() / 1024) + ' KB');
  if (!process.argv.includes('--no-samples')) for (const f of buildSamples()) console.log('docs/samples/' + f);
}
module.exports = { buildApp, buildSamples, buildExcel };
