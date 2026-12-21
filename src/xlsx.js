// MAKUS NEXUS AIX xlsx: 외부 라이브러리 없이 .xlsx(Office Open XML) 파일을 만든다.
// 계획 통합문서(요약·분석·계획·LUN 요청서·런북·되돌리기·위험·체크리스트)와 완료 보고서 통합문서.
(function (G) {
  'use strict';
  const S = (G.SANMIG = G.SANMIG || {});

  // ------------------------------------------------------------------ zip (STORE, 압축 없음)
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const utf8 = (s) => new TextEncoder().encode(s);

  function zip(files) {
    const parts = [], central = [];
    let off = 0;
    const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;
    for (const f of files) {
      const name = utf8(f.name), data = typeof f.data === 'string' ? utf8(f.data) : f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, DOS_TIME, true); h.setUint16(12, DOS_DATE, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, DOS_TIME, true); c.setUint16(14, DOS_DATE, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    const all = parts.concat(central, [new Uint8Array(e.buffer)]);
    const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
    let p = 0;
    for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }

  // ------------------------------------------------------------------ workbook
  // 스타일 번호 (styles.xml의 cellXfs 순서)
  const ST = { text: 1, head: 2, cmd: 3, title: 4, bad: 5, warn: 6, ok: 7, bold: 8, input: 9, num: 10, sub: 11, mono: 12, plain: 13 };
  S.XLSX_STYLE = ST;
  const xml = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; };
  const MAXLEN = 32000; // 셀 하나의 글자 수 한도(32767)보다 조금 작게

  function sheetXml(sh) {
    const rows = sh.rows;
    const cols = sh.cols.map((w, i) => (typeof w === 'object' ? `<col min="${i + 1}" max="${w.max || i + 1}" width="${w.w}" customWidth="1"${w.s != null ? ` style="${w.s}"` : ''}/>` : `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)).join('');
    const sheetPr = sh.codeName || sh.tab ? `<sheetPr${sh.codeName ? ` codeName="${xml(sh.codeName)}"` : ''}>${sh.tab ? `<tabColor rgb="${sh.tab}"/>` : ''}</sheetPr>` : '';
    const pane = sh.freeze ? `<sheetViews><sheetView workbookViewId="0"${sh.first ? ' tabSelected="1"' : ''}><pane ySplit="${sh.freeze}" topLeftCell="A${sh.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"${sh.first ? ' tabSelected="1"' : ''}/></sheetViews>`;
    const body = rows.map((r, ri) => {
      if (!r) return '';
      const cells = r.map((c, ci) => {
        if (c == null || c === '') return '';
        const o = typeof c === 'object' ? c : { v: c };
        const ref = colName(ci) + (ri + 1);
        const s = o.s != null ? o.s : typeof o.v === 'number' ? ST.num : ST.text;
        if (o.v == null || o.v === '') return `<c r="${ref}" s="${s}"/>`;
        if (typeof o.v === 'number' && isFinite(o.v)) return `<c r="${ref}" s="${s}"><v>${o.v}</v></c>`;
        let t = String(o.v);
        if (t.length > MAXLEN) t = t.slice(0, MAXLEN) + '\n… (길어서 잘림: HTML 보고서를 보세요)';
        return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(t)}</t></is></c>`;
      }).join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    }).join('');
    const merge = sh.merge && sh.merge.length ? `<mergeCells count="${sh.merge.length}">${sh.merge.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const filter = sh.filter ? `<autoFilter ref="${sh.filter}"/>` : '';
    const dv = sh.lists && sh.lists.length ? `<dataValidations count="${sh.lists.length}">${sh.lists.map((l) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${l.ref}"><formula1>"${xml(l.items.join(','))}"</formula1></dataValidation>`).join('')}</dataValidations>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${sheetPr}${pane}<sheetFormatPr defaultRowHeight="16.5"/><cols>${cols}</cols><sheetData>${body}</sheetData>${filter}${merge}${dv}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/>${sh.drawing ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  }

  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5"><font><sz val="10"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><sz val="9.5"/><name val="Consolas"/><family val="3"/></font><font><b/><sz val="15"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font><font><sz val="9"/><color rgb="FF6B6B65"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font></fonts>
<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8E7E1"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFBE3DF"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCF0D8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3F2E8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFDE7"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD4D3CC"/></left><right style="thin"><color rgb="FFD4D3CC"/></right><top style="thin"><color rgb="FFD4D3CC"/></top><bottom style="thin"><color rgb="FFD4D3CC"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="14">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="2" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  S.xlsxBytes = function (sheets, props) {
    props = props || {};
    sheets[0].first = true;
    const files = [];
    const vba = props.vba;
    const mainCT = vba ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
    files.push({ name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${vba ? '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>' : ''}<Override PartName="/xl/workbook.xml" ContentType="${mainCT}"/>${sheets.map((s, i) => (s.drawing ? `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` : '')).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` });
    files.push({ name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>` });
    const iso = (props.now || new Date()).toISOString().replace(/\.\d+Z$/, 'Z');
    files.push({ name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(props.title || 'MAKUS NEXUS AIX')}</dc:title><dc:creator>MAKUS NEXUS AIX ${xml(S.VERSION || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>` });
    files.push({ name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>MAKUS NEXUS AIX</Application></Properties>` });
    files.push({ name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${props.codeName ? `<workbookPr codeName="${xml(props.codeName)}"/>` : ''}<bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${definedNames(sheets)}</workbook>` });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${vba ? `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>` : ''}</Relationships>` });
    if (vba) files.push({ name: 'xl/vbaProject.bin', data: vba });
    files.push({ name: 'xl/styles.xml', data: STYLES });
    sheets.forEach((s, i) => {
      files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) });
      if (s.drawing) {
        files.push({ name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${i + 1}.xml"/></Relationships>` });
        files.push({ name: `xl/drawings/drawing${i + 1}.xml`, data: s.drawing });
      }
    });
    return zip(files);
  };
  function definedNames(sheets) {
    // 자동 필터가 있는 시트는 Excel이 요구하는 _FilterDatabase 이름을 같이 넣는다. 인쇄 시 제목 행 반복도 지정.
    const d = [];
    sheets.forEach((s, i) => {
      const q = "'" + s.name.replace(/'/g, "''") + "'";
      if (s.filter) { const [a, b] = s.filter.split(':'); d.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xml(q)}!$${a.replace(/(\d+)/, '$$$1')}:$${b.replace(/(\d+)/, '$$$1')}</definedName>`); }
      if (s.freeze) d.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xml(q)}!$1:$${s.freeze}</definedName>`);
    });
    return d.length ? `<definedNames>${d.join('')}</definedNames>` : '';
  }

  // ------------------------------------------------------------------ helpers
  const fmt = (mb) => (S.fmtMB ? S.fmtMB(mb) : String(mb));
  const gb = (mb) => (mb ? Math.round((mb / 1024) * 10) / 10 : '');
  const H = (t) => ({ v: t, s: ST.head });
  const B = (t) => ({ v: t, s: ST.bold });
  const C = (t) => ({ v: t, s: ST.cmd });
  const IN = { v: '', s: ST.input };
  const LV = { high: ['높음', ST.bad], mid: ['중간', ST.warn], low: ['낮음', ST.text] };
  const stamp = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  // 표 시트: 제목 2줄 + 머리글 1줄 고정, 자동 필터
  function table(name, title, sub, cols, head, rows, extra) {
    const r = [[{ v: title, s: ST.title }], [{ v: sub, s: ST.sub }], head.map(H)].concat(rows);
    const sh = { name, cols, rows: r, freeze: 3, filter: rows.length ? `A3:${colName(head.length - 1)}${rows.length + 3}` : null, merge: [`A2:${colName(head.length - 1)}2`] };
    return Object.assign(sh, extra || {});
  }

  // ------------------------------------------------------------------ plan workbook
  S.planSheets = function (P, meta) {
    meta = meta || {};
    const A = P.A, sm = P.summary, now = meta.now || new Date();
    const title = meta.title || 'SAN 스토리지 이관 계획';
    const high = P.risks.filter((r) => r.level === 'high');
    const ph = A.units.some((u) => u.placeholders);
    let verdict = ['바로 검토를 시작할 수 있는 계획입니다', ST.ok];
    if (ph) verdict = ['신규 LUN이 아직 다 보이지 않아 일부 명령이 자리표시자(<NEW:…>)입니다. LUN 할당 후 다시 수집해 넣으세요.', ST.warn];
    if (high.length) verdict = [`진행 전에 해결할 항목이 ${high.length}건 있습니다 ("위험" 시트)`, ST.bad];
    if (!A.units.length) verdict = ['이관할 대상을 찾지 못했습니다. collect.sh 결과 전체를 넣었는지 확인하세요.', ST.warn];
    const sheets = [];

    // 1. 요약
    const sum = [
      [{ v: title, s: ST.title }],
      [{ v: `MAKUS NEXUS AIX ${S.VERSION} · 작성 ${stamp(now)} · 이 파일의 명령은 수집 결과로 만든 제안입니다. 검토 후 사람이 직접 실행하세요.`, s: ST.sub }],
      [],
      [B('판정'), { v: verdict[0], s: verdict[1] }],
      [B('서버'), A.hosts.map((h) => h.name + (h.role === 'vios' ? '(VIOS)' : '')).join(', ')],
      [B('기존 스토리지'), sm.oldStorage.join(', ') || '확인 안 됨'],
      [B('신규 스토리지'), sm.newStorage.join(', ') || '아직 안 보임 (LUN 요청서 참고)'],
      [B('이관 대상'), sm.units + '개'],
      [B('신규 LUN 준비'), `${sm.lunsReady}/${sm.luns}`],
      [B('기존 LUN 용량'), fmt(sm.oldMB)],
      [B('다운타임'), sm.offlineUnits.length ? '필요: ' + sm.offlineUnits.join(', ') : '필수 다운타임 없음 (재부팅 시험·드라이버 전환 같은 선택 작업만 정비 창 필요)'],
      [B('위험(높음)'), { v: sm.high, s: sm.high ? ST.bad : ST.ok }],
      [B('런북 단계'), P.steps.length],
      [B('입력 파일'), (meta.inputs || []).join(', ')],
      [],
      [B('알림')],
    ];
    for (const w of A.warnings) sum.push(['', { v: w, s: ST.warn }]);
    for (const r of high) sum.push(['', { v: `[높음] ${r.where}: ${r.text}`, s: ST.bad }]);
    if (!A.warnings.length && !high.length) sum.push(['', '없음']);
    sum.push([], [B('시트 안내')]);
    [['분석', '서버별 디스크, VG 구성'], ['계획', '대상별 이관 방법'], ['LUN요청서', '스토리지 담당자에게 보낼 표'], ['위험', '위험 요소와 조치'], ['사전점검', '작업 전 확인 목록 (결과 칸에 기록)'],
      ['런북', '단계별 명령. 결과·작업자·시각 칸에 기록하면서 진행'], ['되돌리기', '단계별 되돌리는 방법'], ['사후점검', '작업 후 확인 목록']].forEach(([a, b]) => sum.push([a, b]));
    sheets.push({ name: '요약', cols: [16, 110], rows: sum });

    // 2. 분석
    const ana = [];
    for (const h of A.hosts) {
      const ds = S.sortNat(Object.keys(h.disks)).map((n) => h.disks[n]);
      for (const d of ds) {
        const side = (S.SIDE_LABEL[d.side] || ['?'])[0];
        const use = d.use ? S.useText(d.use) + (d.use.fs ? ' / ' + d.use.fs : '') : d.pvid ? 'PVID만 있음' : '';
        const en = d.paths.filter((p) => p.status === 'Enabled').length;
        ana.push([h.name, h.role === 'vios' ? 'VIOS' : 'LPAR', d.name + (d.name === h.bootDisk ? ' (boot)' : ''), d.sizeMB ? gb(d.sizeMB) : '',
          S.STORAGE_LABEL[d.storage] || d.storage, { v: side, s: d.side === 'old' ? ST.warn : d.side === 'new' ? ST.ok : ST.text }, use,
          d.serial || (d.uid ? S.stripVscsi(d.uid) : ''), d.reserve || '', d.qd != null ? d.qd : '', d.paths.length ? `${en}/${d.paths.length}` : '', d.driver || '',
          d.backing ? d.backing.map((x) => x.vios + ':' + x.disk).join(', ') : '']);
      }
    }
    const missing = A.hosts.filter((h) => h.missing.length).map((h) => `${h.name}: ${h.missing.join(', ')}`).join(' / ');
    sheets.push(table('분석', '현재 구성 분석 (디스크)', missing ? '수집 누락 → ' + missing : '열 머리글의 ▼로 호스트·구분별로 걸러 볼 수 있습니다.',
      [12, 7, 16, 9, 20, 9, 28, 36, 13, 8, 8, 12, 22],
      ['호스트', '역할', '디스크', '크기(GB)', '스토리지', '구분', '용도', '일련번호 / UDID', 'reserve', 'qdepth', '경로', '드라이버', 'VIOS 백엔드'], ana));

    const vgr = [];
    for (const h of A.hosts) for (const v of Object.values(h.vgs)) {
      const lvs = v.lvs.map((n) => h.lvs[n]).filter(Boolean);
      vgr.push([h.name, v.name, v.active ? '활성' : '비활성', (v.vgType || '') + (v.concurrent ? ' / ECVG' : ''), v.ppMB || '', v.totalPP && v.ppMB ? gb(v.totalPP * v.ppMB) : '', v.usedPP && v.ppMB ? gb(v.usedPP * v.ppMB) : '',
        v.copies || '', v.quorum || '', { v: v.stalePP || 0, s: v.stalePP ? ST.bad : ST.num }, v.pvs.map((p) => p.name).join(' '),
        lvs.filter((l) => l.mount && l.mount !== 'N/A').map((l) => l.mount).join(', ') + (lvs.some((l) => l.oracle) ? ' / Oracle raw LV: ' + lvs.filter((l) => l.oracle).map((l) => l.name).join(', ') : '')]);
    }
    sheets.push(table('VG', 'VG 구성', '', [12, 14, 8, 16, 7, 10, 10, 6, 10, 7, 22, 50],
      ['호스트', 'VG', '상태', '유형', 'PP(MB)', '전체(GB)', '사용(GB)', '사본', '쿼럼', 'STALE', 'PV', '파일시스템 / LV'], vgr));

    // 3. 계획
    const pr = A.units.map((u) => [u.no, u.title, S.KIND_LABEL[u.kind] || u.kind, u.primary + (u.hosts.length > 1 ? ' (' + u.hosts.join(', ') + ')' : ''), S.methodText(u),
      { v: u.online ? '가능' : '다운타임', s: u.online ? ST.ok : ST.bad }, gb(u.items.reduce((a, it) => a + (it.lun.sizeMB || 0), 0)),
      { v: u.items.map((it) => it.label + (it.names[u.primary] && it.names[u.primary] !== it.label ? '(' + it.names[u.primary] + ')' : '') + ' → ' + (it.pair ? it.pair.names[u.primary] || Object.values(it.pair.names)[0] || '-' : '삭제만')).join('\n'), s: ST.cmd }]);
    sheets.push(table('계획', '이관 계획', '순서는 위에서 아래로 진행하기를 권합니다 (부트 디스크 → 데이터 VG → 클러스터 자원 → DB).', [5, 36, 16, 24, 44, 9, 9, 34],
      ['#', '대상', '종류', '실행 호스트', '방법', '업무 중', '용량(GB)', '기존 → 신규'], pr));

    // 4. LUN 요청서
    const lr = P.lunReq.map((r, i) => [i + 1, r.purpose, r.oldStorage, r.oldSerial, gb(r.oldSize), gb(r.newSize),
      { v: r.mapTo.map((h) => h + (r.wwpns[h] && r.wwpns[h].length ? ': ' + r.wwpns[h].join(', ') : '')).join('\n'), s: ST.cmd },
      { v: r.status === 'ok' ? '할당됨' : r.status === 'hold' ? '보류 (클라이언트 수집 필요)' : '요청 필요', s: r.status === 'ok' ? ST.ok : ST.warn }, r.status === 'ok' ? r.newNames : '', r.newSerial || '', IN]);
    sheets.push(table('LUN요청서', '신규 LUN 요청서 (스토리지 담당자용)', '기존 LUN 하나에 신규 LUN 하나를 같은 크기 이상으로 만들고, "매핑 대상"의 모든 호스트에 같은 LUN을 매핑하세요. 공유 LUN을 호스트마다 따로 만들면 안 됩니다.',
      [5, 30, 18, 36, 10, 12, 44, 10, 22, 36, 24], ['#', '용도', '기존 스토리지', '기존 LUN 일련번호', '기존(GB)', '신규(GB, 이상)', '매핑 대상 (WWPN)', '상태', '신규 디스크', '신규 LUN 일련번호', '스토리지 담당 메모'], lr));

    // 5. 위험
    const rr = P.risks.map((r) => [{ v: LV[r.level][0], s: LV[r.level][1] }, r.where, r.text, r.fix, IN]);
    sheets.push(table('위험', '위험 요소', '높음은 진행 전에 해결하세요. 조치 결과를 마지막 칸에 적어 두세요.', [8, 22, 60, 50, 24], ['수준', '위치', '내용', '조치', '조치 결과'], rr));

    // 6. 사전점검
    const ck = (list) => list.map((c, i) => [i + 1, c.text, IN, IN, IN]);
    sheets.push(table('사전점검', '사전 점검 체크리스트', '결과 칸에서 확인/해당없음/문제를 고르세요.', [5, 90, 12, 14, 30], ['#', '항목', '결과', '확인자', '메모'], ck(P.pre),
      { lists: P.pre.length ? [{ ref: `C4:C${P.pre.length + 3}`, items: ['확인', '해당없음', '문제'] }] : [] }));

    // 7. 런북
    const phaseName = {};
    for (const p of P.phases) phaseName[p.no] = p.no + '. ' + p.title;
    const rb = [];
    let lastPhase = null;
    for (const s of P.steps) {
      if (s.phase !== lastPhase) {
        const p = P.phases.find((x) => x.no === s.phase);
        rb.push([{ v: phaseName[s.phase], s: ST.head }, { v: p ? p.desc : '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }, { v: '', s: ST.head }]);
        lastPhase = s.phase;
      }
      rb.push([s.no, s.host, s.runAs, { v: s.title + (s.downtime ? '\n[다운타임]' : '') + (s.warn ? '\n[주의]' : ''), s: s.downtime ? ST.bad : s.warn ? ST.warn : ST.bold }, s.why || '',
        C(s.cmds.join('\n')), s.verify.join('\n'), C(s.rollback.join('\n')), IN, IN, IN, IN]);
    }
    const rbStart = 4, rbEnd = rb.length + 3;
    sheets.push(table('런북', '런북 (단계별 명령)', '위에서 아래 순서로, 각 단계의 "확인"을 본 뒤 다음으로 넘어가세요. <NEW:…>는 아직 모르는 신규 디스크 이름입니다. 셀을 더블클릭하거나 수식 입력줄에서 명령을 복사하세요.',
      [7, 12, 9, 28, 40, 64, 36, 44, 10, 10, 14, 24], ['단계', '호스트', '실행 계정', '작업', '왜', '명령', '확인', '되돌리기', '결과', '작업자', '시각', '메모'], rb,
      { lists: rb.length ? [{ ref: `I${rbStart}:I${rbEnd}`, items: ['완료', '보류', '실패', '건너뜀'] }] : [] }));

    // 8. 되돌리기
    const rbk = P.steps.filter((s) => s.rollback.length && s.phase >= 2).map((s) => [s.no, s.host, s.title, C(s.rollback.join('\n'))]);
    sheets.push(table('되돌리기', '되돌리기 계획', '3단계까지는 기존 LUN에 데이터가 그대로 있어 언제든 되돌릴 수 있습니다. 4단계에서 기존 사본을 지운 뒤에는 다시 미러하거나 백업에서 복구해야 하므로, 기존 LUN은 보존 기간 동안 지우지 마세요.',
      [7, 12, 40, 90], ['단계', '호스트', '작업', '되돌리는 방법'], rbk));

    // 9. 사후점검
    sheets.push(table('사후점검', '사후 점검 체크리스트', '작업 후 다시 수집해 MAKUS NEXUS AIX "사후 검증"으로 완료 보고서를 만드세요.', [5, 90, 12, 14, 30], ['#', '항목', '결과', '확인자', '메모'], ck(P.post),
      { lists: P.post.length ? [{ ref: `C4:C${P.post.length + 3}`, items: ['확인', '해당없음', '문제'] }] : [] }));
    return sheets;
  };

  // ------------------------------------------------------------------ verify workbook
  S.verifySheets = function (V, meta) {
    meta = meta || {};
    const now = meta.now || new Date(), sm = V.summary;
    const title = meta.title || 'SAN 스토리지 이관 완료 보고서';
    const vt = V.verdict === 'ok' ? ['이관 완료: 모든 대상이 신규 스토리지에 있고, 빠진 것이 없습니다', ST.ok] : V.verdict === 'warn' ? ['이관 완료 (확인할 경고가 있습니다)', ST.warn] : [`이관이 끝나지 않았거나 문제가 있습니다 (실패 ${sm.fail}건)`, ST.bad];
    const st = (s, ok) => ({ v: s === 'ok' ? ok || '통과' : s === 'warn' ? '경고' : '실패', s: s === 'ok' ? ST.ok : s === 'warn' ? ST.warn : ST.bad });
    const sheets = [];
    const sum = [
      [{ v: title, s: ST.title }],
      [{ v: `MAKUS NEXUS AIX ${S.VERSION} · 작성 ${stamp(now)} · 이관 전·후 collect.sh 결과를 비교한 보고서입니다.`, s: ST.sub }],
      [],
      [B('판정'), { v: vt[0], s: vt[1] }],
      [B('서버'), V.A0.hosts.map((h) => h.name).join(', ')],
      [B('스토리지'), V.A0.oldKeys.map((k) => S.STORAGE_LABEL[k] || k).join(', ') + ' → ' + (V.A0.newKeys.map((k) => S.STORAGE_LABEL[k] || k).join(', ') || '신규 스토리지')],
      [B('확인 항목'), `통과 ${sm.ok} · 경고 ${sm.warn} · 실패 ${sm.fail}`],
      [B('이관 대상 객체'), `${sm.objects}개` + (sm.objFail ? ` (문제 ${sm.objFail}개)` : ' 모두 정상')],
      [B('이관 전 입력'), ((meta.inputs && meta.inputs.before) || []).join(', ')],
      [B('이관 후 입력'), ((meta.inputs && meta.inputs.after) || []).join(', ')],
      [],
      [B('실패·경고')],
    ];
    const bad = V.checks.filter((c) => c.status !== 'ok');
    for (const c of bad) sum.push(['', { v: `${c.host} · ${c.cat} · ${c.item}: ${c.detail}`, s: c.status === 'fail' ? ST.bad : ST.warn }]);
    if (!bad.length) sum.push(['', '없음']);
    sum.push([], [B('확인 서명')], [H('구분'), H('이름 / 일시 / 서명')], ['작업자', IN], ['스토리지 담당', IN], ['업무 담당', IN]);
    sheets.push({ name: '요약', cols: [16, 110], rows: sum });
    sheets.push(table('대상별결과', '대상별 결과 (이전 위치 → 현재 위치)', '', [9, 12, 16, 22, 50, 50],
      ['결과', '호스트', '종류', '이름', '이관 전', '이관 후'], V.objects.map((o) => [st(o.status, '정상'), o.host, o.kind, o.name, C(o.before), C(o.after || '-')])));
    sheets.push(table('확인항목', '확인 항목', '결과 열의 ▼로 실패·경고만 걸러 볼 수 있습니다.', [9, 12, 14, 34, 80],
      ['결과', '호스트', '분류', '항목', '내용'], V.checks.map((c) => [st(c.status), c.host, c.cat, c.item, c.detail])));
    if (V.newErr.length) sheets.push(table('새오류로그', '이관 후 새로 생긴 오류 로그 (errpt)', '', [12, 110], ['호스트', 'errpt'], V.newErr.map((x) => [x.host, C(x.line)])));
    return sheets;
  };

  S.xlsxXml = xml;
  S.xlsxCol = colName;
  S.planXlsx = (P, meta) => S.xlsxBytes(S.planSheets(P, meta), { title: (meta && meta.title) || 'SAN 스토리지 이관 계획', now: meta && meta.now });
  S.verifyXlsx = (V, meta) => S.xlsxBytes(S.verifySheets(V, meta), { title: (meta && meta.title) || 'SAN 스토리지 이관 완료 보고서', now: meta && meta.now });
})(typeof globalThis !== 'undefined' ? globalThis : this);
