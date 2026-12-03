// node test/runsim-all.js [scenario[:stage]] [-v]  — run every runbook through the simulator
'use strict';
const runsim = require('./runsim');
const sc = require('./scenarios');
const CASES = [
  ['lvm', 'ready', { newFam: 'svc-sdd' }], ['gpfs', 'ready', { newFam: 'pure' }], ['oracle', 'ready', { newFam: 'svc' }],
  ['oracle', 'before', { newFam: 'svc' }], ['powerha', 'ready', { newFam: 'svc' }], ['vios', 'ready', { newFam: 'pure' }], ['site', 'ready', { newFam: 'pure' }], ['site', 'ready-1vios', { newFam: 'pure', expect: /이중화 깨짐/ }],
  ['site', 'ready-tvg', { newFam: 'pure' }],
];
module.exports = { CASES };
if (require.main !== module) return;
const want = process.argv.slice(2).filter((x) => !x.startsWith('-'));
const verbose = process.argv.includes('-v');
let bad = 0;
for (const [n, st, opts] of CASES) {
  if (want.length && !want.some((w) => w === n || w === n + ':' + st)) continue;
  const r = runsim.run(sc.specs(n, st), opts);
  const errs = r.issues.filter((i) => i.level === 'error'), warns = r.issues.filter((i) => i.level === 'warn');
  const V = r.verify;
  console.log(`\n=== ${n}:${st}  오류 ${errs.length}  경고 ${warns.length}  | 사후검증 ok ${V.summary.ok} warn ${V.summary.warn} fail ${V.summary.fail} → ${V.verdict && (V.verdict.text || V.verdict.level || JSON.stringify(V.verdict))}`);
  for (const i of r.issues) console.log(`  ${i.level === 'error' ? '✖' : '△'} [${i.step}] ${i.host || ''} :: ${i.cmd || ''}\n      ${i.msg}`);
  for (const c of (V.checks || []).filter((c) => c.status === 'fail' || c.status === 'warn')) console.log(`  · 검증 ${c.status}: ${c.host || ''} ${c.title || c.text || c.check || ''} ${c.detail || c.note || ''}`.slice(0, 220));
  if (verbose) console.log(r.log.join('\n'));
  bad += errs.filter((i) => !(opts.expect && opts.expect.test(i.msg))).length;
}
process.exitCode = bad ? 1 : 0;
