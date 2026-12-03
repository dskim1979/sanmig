// Mutation check for the simulator itself: break the runbook on purpose and make sure it is caught.
'use strict';
const runsim = require('./runsim');
const sc = require('./scenarios');
const dropLines = (re, hostRe) => (P) => { for (const s of P.steps) if (!hostRe || hostRe.test(s.host)) s.cmds = [].concat(s.cmds).join('\n').split('\n').filter((l) => !re.test(l)); };
const dropStep = (re) => (P) => { P.steps = P.steps.filter((s) => !re.test(s.title)); };
const moveFirst = (re, beforeRe) => (P) => { const i = P.steps.findIndex((s) => re.test(s.title)); const j = P.steps.findIndex((s) => beforeRe.test(s.title)); if (i < 0 || j < 0) return; const [x] = P.steps.splice(i, 1); P.steps.splice(j, 0, x); };
const M = [
  ['lvm', 'ready', 'svc-sdd', 'syncvg 빠짐', dropLines(/syncvg/)],
  ['lvm', 'ready', 'svc-sdd', 'chvg -t 빠짐', dropLines(/^chvg -t/)],
  ['lvm', 'ready', 'svc-sdd', 'bosboot 빠짐', dropLines(/^bosboot/)],
  ['lvm', 'ready', 'svc-sdd', '스토리지 매핑 해제를 사본 제거 전에', moveFirst(/기존 LUN 매핑 해제/, /rootvg: 기존 디스크 사본 제거/)],
  ['lvm', 'ready', 'svc-sdd', 'unmirrorvg 빠짐', dropLines(/^unmirrorvg/)],
  ['gpfs', 'ready', 'pure', 'tiebreaker NSD 생성 빠짐', dropStep(/신규 NSD 생성 \(tiebreaker\)/)],
  ['gpfs', 'ready', 'pure', 'mmdeldisk 빠짐', dropLines(/^mmdeldisk/)],
  ['gpfs', 'ready', 'pure', 'gpfs01 신규 NSD 추가 빠짐', dropStep(/gpfs01: 신규 NSD 추가/)],
  ['oracle', 'ready', 'svc', 'ASM 디스크 chown 빠짐', dropLines(/^chown grid/)],
  ['oracle', 'ready', 'svc', 'redo dd 복사 빠짐', dropLines(/^dd if=.* of=/)],
  ['oracle', 'ready', 'svc', 'ln -sf 전환 빠짐', dropLines(/^ln -sf/)],
  ['powerha', 'ready', 'svc', 'CAA replace 빠짐', dropLines(/clmgr replace repository/)],
  ['powerha', 'ready', 'svc', 'PVID 부여(hanode2) 빠짐', dropLines(/-a pv=yes/, /hanode2/)],
  ['vios', 'ready', 'pure', 'vios2 mkvdev 빠짐', dropLines(/^mkvdev/, /vios2/)],
  ['vios', 'ready', 'pure', 'lpar10 기존 디스크 rmdev 빠짐', dropLines(/^rmdev/, /lpar10/)],
  ['vios', 'ready', 'pure', 'VTD 제거를 클라이언트 정리 전에', moveFirst(/기존 vSCSI 매핑\(VTD\)/, /rootvg: 기존 디스크 사본 제거/)],
];
module.exports = { MUTANTS: M };
if (require.main !== module) return;
let missed = 0;
for (const [n, st, fam, what, mutate] of M) {
  const r = runsim.run(sc.specs(n, st), { newFam: fam, mutate });
  const e = r.issues.filter((i) => i.level === 'error');
  const vf = r.verify.summary.fail;
  const caught = e.length > 0;
  if (!caught) missed++;
  console.log(`${caught ? '잡음  ' : '놓침!!'} ${n}: ${what}  (오류 ${e.length}, 사후검증 fail ${vf})${e[0] ? '  ← ' + e[0].msg.slice(0, 90) : ''}`);
}
process.exitCode = missed ? 1 : 0;
