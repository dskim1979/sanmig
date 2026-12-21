// node --test test/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

for (const f of ['core', 'parse', 'analyze', 'plan', 'verify', 'render']) require(path.join(__dirname, '..', 'src', f + '.js'));
const S = globalThis.SANMIG;
const sc = require('./scenarios');

const fixture = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n + '.txt'), 'utf8');
const run = (text) => {
  const hosts = S.parse(text);
  const A = S.analyze(hosts);
  return { hosts, A, P: S.plan(A) };
};
const allCmds = (P, host) => P.steps.filter((s) => !host || s.host === host).flatMap((s) => s.cmds).join('\n');
const kinds = (A) => A.units.map((u) => u.kind);
const placeholders = (P) => /<NEW:/.test(allCmds(P));

// ---------------------------------------------------------------- fixtures stay in sync with the simulator
test('fixtures match scenarios.js output', () => {
  for (const [name, fn] of Object.entries(sc)) {
    for (const stage of ['ready', 'after']) {
      const f = path.join(__dirname, 'fixtures', `${name}-${stage}.txt`);
      if (fs.existsSync(f)) assert.equal(fn(stage), fs.readFileSync(f, 'utf8'), `${name}-${stage} is stale: run node test/gen-fixtures.js`);
    }
  }
});

// ---------------------------------------------------------------- collect.sh safety
test('collect.sh only reads: no state-changing AIX command is executed', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'collect.sh'), 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const bad = /\b(chdev|rmdev|mkdev|cfgmgr|cfgdev|extendvg|reducevg|mirrorvg|unmirrorvg|migratepv|syncvg|chvg|mkvg|varyoffvg|varyonvg|bosboot|bootlist\s+-m\s+\w+\s+(?!-o)\S|mmcrnsd|mmadddisk|mmdeldisk|mmrpldisk|mmchconfig|mmrestripefs|mmdelnsd|mmchdisk|mkvdev|rmvdev|chpath|rendev|manage_disk_drivers\s+-d|installp|dd\s+if=|shutdown|reboot)\b/;
  for (const l of code.split('\n')) assert.doesNotMatch(l, bad, 'state-changing command in collect.sh: ' + l.trim());
  assert.match(src, /#@sanmig cmd: /);
  assert.match(src, /#@sanmig done/);
});

// ---------------------------------------------------------------- 1. LVM + rootvg
test('LVM: parse, classify DS8K→SVC, pair and plan rootvg/datavg/appvg', () => {
  const { hosts, A, P } = run(fixture('lvm-ready'));
  assert.equal(hosts.length, 1);
  const h = hosts[0];
  assert.equal(h.name, 'aixap01');
  assert.deepEqual(A.oldKeys, ['ibm-ds8k']);
  assert.deepEqual(A.newKeys, ['ibm-svc']);
  assert.deepEqual(kinds(A), ['rootvg', 'vg', 'vg']);
  for (const u of A.units) for (const it of u.items) assert.ok(it.pair && !it.pair.placeholder, `${u.title} ${it.label} paired`);
  assert.equal(placeholders(P), false);
  const c = allCmds(P);
  assert.match(c, /extendvg rootvg hdisk\d+/);
  assert.match(c, /mirrorvg -S? ?-?c? ?2? ?rootvg|mirrorvg .*rootvg/);
  assert.match(c, /bosboot -ad \/dev\/hdisk\d+/);
  assert.match(c, /bootlist -m normal hdisk\d+/);
  assert.match(c, /unmirrorvg rootvg hdisk0/);
  assert.match(c, /reducevg (-d )?rootvg hdisk0/);
  assert.match(c, /rmdev -dl hdisk0/);
  assert.match(c, /chvg -t \d+ appvg/, 'appvg PP-per-PV limit is fixed in the runbook');
  assert.match(c, /manage_disk_drivers -d (IBMSVC|2107DS8K) -o AIX_AAPCM/, 'SDDPCM → AIXPCM step');
  // rollback exists for every change in phases 2-4
  const changes = /\b(extendvg|mirrorvg|migratepv|unmirrorvg|reducevg|rmdev|chvg|bosboot|bootlist -m|chdev|manage_disk_drivers -d)\b|^기존 LUN 매핑 해제/;
  for (const s of P.steps.filter((s) => s.phase >= 3 && s.phase <= 4 && changes.test(s.cmds.join('\n') + s.title))) {
    assert.ok(s.rollback && s.rollback.length, 'rollback for ' + s.title);
  }
  // LUN request lists every old LUN with a size
  assert.ok(P.lunReq.length >= 4);
  for (const r of P.lunReq) assert.ok(r.oldSize > 0 && r.newSize >= r.oldSize);
});

// ---------------------------------------------------------------- 2. GPFS
test('GPFS: NSD stanza, mmadddisk, empty, restripe, mmdeldisk, tiebreaker', () => {
  const { hosts, A, P } = run(fixture('gpfs-ready'));
  assert.deepEqual(hosts.map((h) => h.name).sort(), ['gpfsn1', 'gpfsn2']);
  assert.deepEqual(A.oldKeys, ['hitachi']);
  assert.deepEqual(A.newKeys, ['pure']);
  assert.deepEqual(kinds(A), ['gpfs-tb', 'gpfs-fs', 'gpfs-fs']);
  const c = allCmds(P);
  assert.match(c, /mmcrnsd -F \/tmp\/nexus_aix_gpfs01_nsd\.stanza/);
  assert.match(c, /%nsd: device=\/dev\/hdisk\d+\n\s+nsd=gpfs01_n\d\d\n\s+servers=gpfsn1,gpfsn2\n\s+usage=dataAndMetadata\n\s+failureGroup=1\n\s+pool=system/);
  assert.match(c, /mmadddisk gpfs01 -F \/tmp\/nexus_aix_gpfs01_nsd\.stanza/);
  assert.match(c, /mmchdisk gpfs01 empty -d "nsd01;nsd02;nsd03;nsd04"/);
  assert.match(c, /mmrestripefs gpfs01 -r/);
  assert.match(c, /mmdeldisk gpfs01 "nsd01;nsd02;nsd03;nsd04"/);
  assert.match(c, /mmdelnsd "nsd01;nsd02;nsd03;nsd04"/);
  assert.match(c, /mmchconfig tiebreakerDisks="tb_n\d\d"/);
  // gpfsn2 has new disks without vendor ODM → risk + install step
  assert.ok(P.risks.some((r) => /ODM/.test(r.text) && /gpfsn2/.test(r.where)));
  // mmdeldisk comes after mmadddisk
  assert.ok(c.indexOf('mmadddisk gpfs01') < c.indexOf('mmdeldisk gpfs01'));
});

// ---------------------------------------------------------------- 3. Oracle
test('Oracle: raw LV VG mirror, ASM add/drop rebalance, raw hdisk copy with downtime', () => {
  const { A, P } = run(fixture('oracle-ready'));
  assert.deepEqual(kinds(A), ['vg', 'asm-dg', 'asm-dg', 'raw-hdisk']);
  assert.ok(A.units[0].vg.oracle, 'oravg is marked as holding Oracle raw LVs');
  const c = allCmds(P);
  assert.match(c, /ALTER DISKGROUP DATA\s+ADD DISK '\/dev\/rasm_data05' NAME DATA_0004[\s\S]*DROP DISK DATA_0000, DATA_0001, DATA_0002, DATA_0003\s+REBALANCE POWER \d+;/);
  assert.match(c, /UNDROP DISKS|v\$asm_operation/);
  assert.match(c, /dd if=\/dev\/rhdisk3 of=\/dev\/rhdisk\d+ bs=\d+[mk]/);
  assert.match(c, /chown oracle:(oinstall|dba) \/dev\/rhdisk\d+/);
  assert.match(c, /chown grid:(asmadmin|oinstall) \/dev\/r(hdisk|asm_)\w*/);
  const raw = P.steps.filter((s) => s.unit === A.units[3].id && s.phase === 3);
  assert.ok(raw.length && raw.every((s) => s.downtime), 'raw hdisk copy is marked as downtime');
});

test('Oracle before new LUNs: plan uses <NEW:…> placeholders and a LUN request', () => {
  const { A, P } = run(fixture('oracle-before'));
  assert.equal(placeholders(P), true);
  assert.equal(P.summary.lunsReady, 0);
  assert.ok(P.summary.luns > 0);
  assert.ok(A.units.length >= 4);
});

// ---------------------------------------------------------------- 4. PowerHA
test('PowerHA: same-vendor new LUN detection, C-SPOC for shared VG, CAA repository replace', () => {
  const { A, P } = run(fixture('powerha-ready'));
  assert.equal(A.sameVendor, true);
  assert.ok(A.warnings.some((w) => /제조사/.test(w)));
  assert.deepEqual(kinds(A), ['shared-vg', 'caa']);
  const c = allCmds(P);
  assert.match(c, /cli_extendvg appvg hdisk\d+/);
  assert.match(c, /cli_mirrorvg -s? ?appvg/);
  assert.match(c, /cli_unmirrorvg appvg hdisk\d+/);
  assert.match(c, /cli_reducevg appvg hdisk\d+/);
  assert.match(c, /clmgr (replace repository|modify cluster REPOSITORY)/);
  assert.match(c, /reserve_policy=no_reserve/);
  assert.doesNotMatch(c, /^extendvg appvg/m, 'no plain extendvg on a shared VG');
});

// ---------------------------------------------------------------- 5. VIOS
test('VIOS: padmin syntax, vSCSI remap via mkvdev/rmvdev, VIOS rootvg mirrorios, NPIV LPAR', () => {
  const { hosts, A, P } = run(fixture('vios-ready'));
  assert.deepEqual(hosts.map((h) => h.role).sort(), ['lpar', 'lpar', 'vios', 'vios']);
  assert.ok(kinds(A).includes('vios-rootvg'));
  const v = P.steps.filter((s) => /^vios/.test(s.host));
  assert.ok(v.length);
  const vc = v.flatMap((s) => s.cmds).join('\n');
  assert.match(vc, /mkvdev -vdev hdisk\d+ -vadapter vhost\d+ -dev \S+/);
  assert.match(vc, /rmvdev -vtd \S+/);
  assert.match(vc, /mirrorios -defer -f hdisk\d+/);
  assert.match(vc, /viosbr -backup -file/);
  // dual-VIOS backing disks must be no_reserve: either already set, or set in the runbook
  for (const it of A.units.flatMap((u) => u.items)) for (const m of (it.pair && it.pair.vmap) || []) {
    const d = A.by[m.vios].disks[m.disk];
    assert.ok(d.reserve === 'no_reserve' || new RegExp(`chdev -dev ${m.disk} -attr reserve_policy=no_reserve`).test(allCmds(P, m.vios)), `${m.vios}:${m.disk} no_reserve`);
  }
  assert.doesNotMatch(vc, /chdev -l hdisk/, 'VIOS steps use padmin syntax');
  // vSCSI client LPAR: rootvg mirrored onto the new virtual disk, boot list updated
  const l10 = allCmds(P, 'lpar10');
  assert.match(l10, /mirrorvg .*rootvg/);
  assert.match(l10, /bosboot -ad \/dev\/(hdisk\d+|<NEW:hdisk\d+>)/);
  // NPIV LPAR sees the new LUN directly
  const l11 = allCmds(P, 'lpar11');
  assert.match(l11, /extendvg \w+ hdisk\d+/);
});

// ---------------------------------------------------------------- messy paste
test('messy terminal paste: prompts, CRLF, error output, missing sections', () => {
  const hosts = S.parse([{ name: 'terminal.log', text: fixture('messy-paste') }]);
  assert.equal(hosts.length, 1);
  const h = hosts[0];
  assert.equal(h.name, 'aixweb01', 'host name taken from the shell prompt');
  assert.equal(h.oslevel, '7300-02-02-2420');
  assert.deepEqual(Object.keys(h.disks).sort(), ['hdisk0', 'hdisk1', 'hdisk2'], '"not found" error does not create hdisk9');
  assert.equal(h.disks.hdisk1.vg, 'webvg');
  assert.equal(h.disks.hdisk1.sizeMB, 51200);
  assert.equal(h.vgs.webvg.ppMB, 64);
  assert.ok(h.missing.length > 0, 'missing sections are reported');
  for (const d of Object.values(h.disks)) for (const v of Object.values(d.attrs)) assert.doesNotMatch(String(v), /\r/);
  const A = S.analyze(hosts);
  assert.equal(A.units.length, 1);
  assert.equal(A.units[0].items[0].pair.names.aixweb01, 'hdisk2');
  const P = S.plan(A);
  assert.match(allCmds(P), /extendvg webvg hdisk2/);
});

test('parse tolerates junk and empty input', () => {
  assert.deepEqual(S.parse(''), []);
  assert.doesNotThrow(() => S.parse('hello\nworld\n# random\n'));
  const A = S.analyze(S.parse('hello'));
  assert.equal(A.units.length, 0);
  assert.doesNotThrow(() => S.renderPlan(S.plan(A), {}));
});

test('manual pair override is honoured', () => {
  const base = run(fixture('lvm-ready'));
  const it = base.A.units[1].items[0];
  const other = base.A.units.flatMap((u) => u.items).map((x) => x.pair.names.aixap01).find((n) => n !== it.pair.names.aixap01);
  const A = S.analyze(S.parse(fixture('lvm-ready')), { pairs: `aixap01:${it.label}=${other}` });
  const p = A.units[1].items[0].pair;
  assert.equal(p.names.aixap01, other);
  assert.equal(p.manual, true);
});

// ---------------------------------------------------------------- verify
for (const name of ['lvm', 'gpfs', 'oracle', 'powerha', 'vios']) {
  test(`verify ${name}: finished migration passes`, () => {
    const V = S.verify(S.parse(fixture(name + '-ready')), S.parse(fixture(name + '-after')));
    const fails = V.checks.filter((c) => c.status === 'fail');
    assert.equal(V.verdict, 'ok', fails.map((c) => `${c.host} ${c.item}: ${c.detail}`).join('\n'));
  });
}

test('verify LVM with leftovers fails on old disk, STALE and VG location', () => {
  const V = S.verify(S.parse(fixture('lvm-ready')), S.parse(fixture('lvm-after-bad')));
  assert.equal(V.verdict, 'fail');
  const f = V.checks.filter((c) => c.status === 'fail').map((c) => c.item + ' ' + c.detail).join('\n');
  assert.match(f, /hdisk3/);
  assert.match(f, /STALE/);
});

test('verify Oracle with leftovers fails on ASM disk and raw hdisk', () => {
  const V = S.verify(S.parse(fixture('oracle-ready')), S.parse(fixture('oracle-after-bad')));
  assert.equal(V.verdict, 'fail');
  const f = V.checks.filter((c) => c.status === 'fail').map((c) => c.item + ' ' + c.detail).join('\n');
  assert.match(f, /asm_data01|DATA/);
  assert.match(f, /hdisk4|redo/);
});

// ---------------------------------------------------------------- render
test('render: plan and verify reports are self-contained and escaped', () => {
  const { P } = run(fixture('vios-ready'));
  const h = S.renderPlan(P, { title: '<b>x</b>', inputs: ['a<script>.txt'] });
  assert.match(h, /^<!doctype html>/i);
  assert.doesNotMatch(h, /<script src=|<link [^>]*href="http/i, 'no external resources');
  assert.ok(!h.includes('<b>x</b>') && !h.includes('a<script>.txt'), 'user text escaped');
  assert.match(h, /&lt;NEW:|mkvdev/);
  const V = S.verify(S.parse(fixture('lvm-ready')), S.parse(fixture('lvm-after-bad')));
  const v = S.renderVerify(V, {});
  assert.match(v, /^<!doctype html>/i);
  assert.match(v, /실패/);
});

// ---------------------------------------------------------------- Excel output (method 1) and Excel edition (method 2)
require(path.join(__dirname, '..', 'src', 'xlsx.js'));
const sim = require('./excel-sim');
const vbaTools = require('../tools/vba');

function checkXlsx(bytes, expectSheets) {
  const buf = Buffer.from(bytes);
  const files = sim.unzip(buf);
  assert.ok(files['[Content_Types].xml'] && files['xl/workbook.xml'] && files['xl/styles.xml'], 'xlsx core parts');
  const wb = files['xl/workbook.xml'].toString('utf8');
  const names = [...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, expectSheets);
  names.forEach((_, i) => assert.ok(files[`xl/worksheets/sheet${i + 1}.xml`], 'sheet part ' + (i + 1)));
  // the end-of-central-directory record counts every file
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.equal(buf.readUInt16LE(eocd + 10), Object.keys(files).length);
  return files;
}
const PLAN_SHEETS = ['요약', '분석', 'VG', '계획', 'LUN요청서', '위험', '사전점검', '런북', '되돌리기', '사후점검'];

test('xlsx: plan workbook has every sheet and the runbook commands', () => {
  const { P } = run(fixture('gpfs-ready'));
  const files = checkXlsx(S.planXlsx(P, { title: 'x' }), PLAN_SHEETS);
  const runbook = files['xl/worksheets/sheet8.xml'].toString('utf8');
  assert.match(runbook, /mmadddisk gpfs01 -F \/tmp\/nexus_aix_gpfs01_nsd\.stanza/);
  assert.match(runbook, /<dataValidation type="list"/, 'result column has a drop-down');
  assert.doesNotMatch(runbook, /<f>/, 'no formulas: commands are plain text');
});

test('xlsx: verify workbook and text escaping', () => {
  const V = S.verify(S.parse(fixture('oracle-ready')), S.parse(fixture('oracle-after-bad')));
  const files = checkXlsx(S.verifyXlsx(V, { title: 'a<b>&"c' }), ['요약', '대상별결과', '확인항목'].concat(V.newErr.length ? ['새오류로그'] : []));
  assert.match(files['xl/worksheets/sheet1.xml'].toString('utf8'), /a&lt;b&gt;&amp;&quot;c/);
});

test('VBA: MS-OVBA compression and CMG/DPB/GC encryption round-trip', () => {
  const samples = ['', 'a', 'abcabcabcabcabc', 'x'.repeat(9000), fs.readFileSync(path.join(__dirname, '..', 'src', 'excel', 'nexus-aix.bas'), 'latin1'), require('crypto').randomBytes(10000).toString('latin1')];
  for (const s of samples) {
    const b = Buffer.from(s, 'latin1');
    assert.ok(Buffer.from(vbaTools.decompress(vbaTools.compress(b))).equals(b), 'round-trip ' + s.length);
  }
  const id = '{5C7B1E1A-3F7D-4B8E-9A61-2E5D0C4A9B17}';
  for (const [d, seed] of [[[0, 0, 0, 0], 0x51], [[0], 0x93], [[0xff], 0x2c], [[1, 2, 3], 0x06]]) {
    const r = vbaTools.decrypt(id, vbaTools.encrypt(id, d, seed));
    assert.equal(r.version, 2); assert.ok(r.projKeyOk); assert.deepEqual(r.data, d); assert.equal(r.rest, 0);
  }
});

test('VBA: module source becomes pure ASCII with short lines', () => {
  const src = vbaTools.asciiVba(fs.readFileSync(path.join(__dirname, '..', 'src', 'excel', 'nexus-aix.bas'), 'utf8'));
  assert.doesNotMatch(src, /[^\x00-\x7f]/);
  assert.ok(src.split('\r\n').every((l) => l.length < 1024));
  assert.match(src, /Public Sub MakePlan\(\)/);
  assert.match(src, /K\("\\uC774\\uAD00\\uC804\\uC785\\uB825"\)/, '"이관전입력" is escaped');
  for (const word of ['Kill', 'Name']) assert.doesNotMatch(src, new RegExp(`\\bDim [^\\n]*\\b${word}\\b As`, 'i'), 'no reserved word as variable: ' + word);
});

test('Excel edition: button flow (sheet rows → run.html → engine → result workbook)', () => {
  const engine = ['core', 'parse', 'analyze', 'plan', 'verify', 'render', 'xlsx'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', f + '.js'), 'utf8')).join('\n') +
    '\n' + fs.readFileSync(path.join(__dirname, '..', 'src', 'excel', 'runner.js'), 'utf8');
  const f = (n) => ({ name: n + '.txt', text: fixture(n) });
  let r = sim.simulate(engine, 'plan', [f('vios-ready')], [], { title: '제목 </script> <!-- x' });
  assert.ok(!r.error, r.error);
  assert.match(r.info, /서버 4대/);
  const files = checkXlsx(r.xlsx, PLAN_SHEETS);
  assert.match(files['xl/worksheets/sheet1.xml'].toString('utf8'), /제목 &lt;\/script&gt; &lt;!-- x/);
  r = sim.simulate(engine, 'verify', [f('lvm-ready')], [f('lvm-after-bad')]);
  assert.ok(!r.error, r.error);
  assert.match(r.info, /실패 [1-9]/);
  checkXlsx(r.xlsx, ['완료_요약', '완료_대상별결과', '완료_확인항목'].concat(sim.unzip(r.xlsx)['xl/worksheets/sheet4.xml'] ? ['완료_새오류로그'] : []));
  r = sim.simulate(engine, 'verify', [f('lvm-ready')], []);
  assert.match(r.error, /이관 후 입력/);
  // several hosts loaded as separate files keep their own names
  const rows = sim.sheetRows([f('gpfs-ready')].concat([{ name: 'second.txt', text: 'x\r\ny\r\n' }]));
  assert.equal(rows.filter((l) => l.startsWith('### nexus-aix-file: ')).length, 2);
  assert.equal(rows[rows.length - 1], 'y');
});

test('real-host quirks: localhost VIOS, empty vhosts, inactive CAA, dead disk, bootlist per path', () => {
  const B = (host, role, secs) => `#@sanmig host ${host} role=${role} version=1\n` +
    secs.map(([c, out, rc]) => `#@sanmig cmd: ${c}\n${out}\n#@sanmig end rc=${rc || 0}\n`).join('') + '#@sanmig done\n';
  const vios = B('localhost', 'vios', [
    ['hostname', 'localhost'],
    ['uname -L', '1 VIOSA1'],
    ['/usr/ios/cli/ioscli ioslevel', '3.1.4.21'],
    ['lscluster -d', 'lscluster: Cluster services are not active.', 255],
    ['lscluster -m', 'lscluster: Cluster services are not active.', 255],
    ['bootinfo -s hdisk45', '0', 4],
    ['/usr/ios/cli/ioscli lsmap -all', [
      'SVSA            Physloc                                      Client Partition ID',
      '--------------- -------------------------------------------- ------------------',
      'vhost0          U9009.41A.1234ABC-V1-C3                      0x00000003', '',
      'VTD                   NO VIRTUAL TARGET DEVICE FOUND', '',
      'SVSA            Physloc                                      Client Partition ID',
      '--------------- -------------------------------------------- ------------------',
      'vhost43         U9009.41A.1234ABC-V1-C60                     0x00000007', '',
      'VTD                   vtscsi22',
      'Status                Available',
      'LUN                   0x8100000000000000',
      'Backing device        hdisk14',
      'Physloc               U78D2.001.XYZ0001-P1-C8-T1-W5000000000000001-L1000000000000', ''].join('\n')],
  ]);
  const lpar = B('lpar7', 'lpar', [
    ['bootlist -m normal -o', 'hdisk0 blv=hd5 pathid=0\nhdisk0 blv=hd5 pathid=1'],
    ['lscluster -d', 'lscluster: Cluster services are not active.', 255],
  ]);
  const [v, l] = S.parse([{ name: 'v.txt', text: vios }, { name: 'l.txt', text: lpar }]);
  assert.equal(v.name, 'VIOSA1');
  assert.equal(v.role, 'vios');
  assert.equal(v.ha, null);
  assert.deepEqual(v.vios.vtds.map((x) => x.vtd), ['vtscsi22']);
  assert.equal(v.vios.vtds[0].backing, 'hdisk14');
  assert.ok(!v.disks.hdisk45 || !v.disks.hdisk45.sizeMB);
  assert.deepEqual(l.bootlist, ['hdisk0']);
  assert.equal(l.ha, null);
});

// ---------------------------------------------------------------- runbook simulator (test/runsim.js)
test('runbook simulator: every scenario runs to the end without a refused command or data loss', () => {
  const runsim = require('./runsim');
  const { CASES } = require('./runsim-all');
  for (const [n, st, opts] of CASES) {
    const r = runsim.run(sc.specs(n, st), opts);
    const errs = r.issues.filter((i) => i.level === 'error' && !(opts.expect && opts.expect.test(i.msg)));
    assert.deepEqual(errs.map((i) => `${i.step} ${i.cmd}: ${i.msg}`), [], `${n}:${st}`);
    if (!opts.expect) assert.notEqual(r.verify.verdict, 'fail', `${n}:${st} 사후 검증`);
  }
});

test('runbook simulator: a deliberately broken runbook is always caught', () => {
  const runsim = require('./runsim');
  const { MUTANTS } = require('./runsim-mutants');
  for (const [n, st, fam, what, mutate] of MUTANTS) {
    const r = runsim.run(sc.specs(n, st), { newFam: fam, mutate });
    assert.ok(r.issues.some((i) => i.level === 'error'), `${n}: ${what} 를 놓침`);
  }
});

test('plan: unmap list names exact serials and keeps LUNs of uncollected VIOS clients mapped', () => {
  const P = S.plan(S.analyze(S.parse(sc.site('ready'))));
  const st = P.steps.find((s) => s.title === '기존 LUN 매핑 해제');
  const txt = st.cmds.join('\n');
  assert.match(txt, /해제: 624A9370B2C3D4E5F6A7B8C90000B031/); // retired NSD pnsd014 is unmapped too
  assert.match(txt, /유지: 624A9370B2C3D4E5F6A7B8C90000B041/);
  assert.doesNotMatch(txt, /해제: 624A9370B2C3D4E5F6A7B8C90000B04[12]/);
  assert.ok(P.lunReq.filter((r) => r.status === 'hold').length >= 2);
  // same model old/new + an unused vSCSI disk: still detected as same-vendor, no placeholders for direct disks
  assert.ok(P.A.sameVendor);
  const app = P.A.units.find((u) => u.title.startsWith('appvg'));
  assert.ok(app.items.every((it) => it.pair && !it.pair.placeholder));
});

test('GPFS: pool max disk size from mmdf limits the new LUN (real-cluster finding)', () => {
  const runsim = require('./runsim');
  const P = S.plan(S.analyze(S.parse(sc.site('ready-maxdisk'))));
  const r = P.risks.find((x) => /최대 디스크 크기/.test(x.text));
  assert.ok(r && r.level === 'high', 'high risk for a new LUN above the pool limit');
  const req = P.lunReq.filter((x) => /GPFS gdata/.test(x.purpose));
  assert.ok(req.length && req.every((x) => x.maxSize === 600 * 1024 && /최대 600 GB/.test(x.purpose)));
  const empty = P.steps.find((x) => /gdata: 기존 NSD 비우기/.test(x.title));
  assert.ok(empty.cmds.some((c) => /6027-000/.test(c)), 'runbook explains the replication warning');
  // the simulator refuses mmadddisk like GPFS does, so the risk is real
  const sim = runsim.run(sc.specs('site', 'ready-maxdisk'), { newFam: 'pure' });
  assert.ok(sim.issues.some((i) => i.level === 'error' && /pool 최대 디스크 크기/.test(i.msg)));
  // a normal-size plan has no such risk
  const P0 = S.plan(S.analyze(S.parse(sc.site('ready'))));
  assert.ok(!P0.risks.some((x) => /최대 디스크 크기/.test(x.text)));
});

test('analyze: warns when only some new LUNs are visible and auto pairs are a guess (real-host finding)', () => {
  const A = S.analyze(S.parse(sc.site('ready-partial')));
  const w = A.warnings.find((x) => /임의로 짝지었습니다/.test(x));
  assert.ok(w, 'guess warning');
  assert.match(w, /etcdev:hdisk2\(appvg\) → hdisk15/);
  // a manual pair for that LUN removes the guess
  const M = S.analyze(S.parse(sc.site('ready-partial')), { pairs: 'etcdev:hdisk2=hdisk15' });
  assert.ok(!M.warnings.some((x) => /hdisk2\(appvg\)/.test(x) && /임의/.test(x)));
});

test('renamed from sanmig: old collections, input sheets and variables still work', () => {
  const oldText = fixture('lvm-ready');
  assert.match(oldText, /#@sanmig host /);
  const newText = oldText.replace(/#@sanmig/g, '#@nexus-aix');
  const cmds = (text) => JSON.stringify(S.plan(S.analyze(S.parse([{ name: 'x.txt', text }]))).steps);
  assert.ok(cmds(oldText).length > 1000);
  assert.equal(cmds(newText), cmds(oldText), 'both markers give the same runbook');
  for (const n of ['sanmig_db01_20261201.txt', 'nexus_aix_db01_20261201.txt', 'nexus-aix_db01.txt']) assert.equal(S.parse([{ name: n, text: '#@sanmig cmd: lspv\nhdisk0 00c1 rootvg active\n#@sanmig end rc=0\n' }])[0].name, 'db01', n);
  const rows = sim.sheetRows([{ name: 'a.txt', text: 'x\ny' }]);
  assert.equal(sim.inputBlocks(rows.map((l) => l.replace('### nexus-aix-file: ', '### sanmig-file: ')), 'before'), sim.inputBlocks(rows, 'before'));
  const sh = fs.readFileSync(path.join(__dirname, '..', 'collect.sh'), 'utf8');
  for (const k of ['NO_GPFS', 'NO_ORACLE', 'NO_PRTCONF', 'ORA_DIRS']) assert.ok(sh.includes('${NEXUS_AIX_' + k + ':-$SANMIG_' + k + '}'), k);
});
