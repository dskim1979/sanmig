// aixsim: renders realistic AIX / VIOS command output from a compact host spec,
// in exactly the bundle format collect.sh produces. Used to build test fixtures
// (no real AIX host is available). Formats follow AIX 7.2/7.3, VIOS 3.1, GPFS 5.1.
'use strict';

const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const hex = (n, w) => n.toString(16).padStart(w, '0');

// storage families: how a LUN of that family looks to AIX
const FAM = {
  'ds8k-sdd': { desc: 'IBM MPIO FC 2107', pcm: 'PCM/friend/sddpcm', alg: 'load_balance', qd: 20, reserve: 'no_reserve', sdd: true, type: '2107900', loc: '04-00-02' },
  'svc-sdd': { desc: 'IBM MPIO FC 2145', pcm: 'PCM/friend/sddpcm', alg: 'load_balance', qd: 20, reserve: 'no_reserve', sdd: true, type: '2145', loc: '04-00-02' },
  ds8k: { desc: 'MPIO IBM 2107 FC Disk', pcm: 'PCM/friend/aixmpiods8k', alg: 'shortest_queue', qd: 20, reserve: 'no_reserve', vendor: 'IBM', product: '2107900', loc: '04-00-02' },
  svc: { desc: 'MPIO IBM 2145 FC Disk', pcm: 'PCM/friend/fcpother', alg: 'shortest_queue', qd: 20, reserve: 'no_reserve', vendor: 'IBM', product: '2145', loc: '04-00-02' },
  hitachi: { desc: 'Hitachi MPIO Disk', pcm: 'PCM/friend/fcpother', alg: 'round_robin', qd: 32, reserve: 'no_reserve', vendor: 'HITACHI', product: 'OPEN-V', loc: '04-00-02' },
  emc: { desc: 'EMC Symmetrix FCP MPIO VRAID', pcm: 'PCM/friend/fcpother', alg: 'round_robin', qd: 32, reserve: 'single_path', vendor: 'EMC', product: 'SYMMETRIX', loc: '04-00-02' },
  pure: { desc: 'PURE MPIO Drive (Fibre)', pcm: 'PCM/friend/fcpother', alg: 'shortest_queue', qd: 256, reserve: 'no_reserve', vendor: 'PURE', product: 'FlashArray', loc: '04-00-02' },
  other: { desc: 'MPIO Other FC SCSI Disk Drive', pcm: 'PCM/friend/fcpother', alg: 'fail_over', qd: 8, reserve: 'single_path', vendor: 'PURE', product: 'FlashArray', loc: '04-00-02' },
  sas: { desc: 'SAS Disk Drive', loc: '00-08-00' },
  vscsi: { desc: 'Virtual SCSI Disk Drive', pcm: 'PCM/friend/vscsi', alg: 'fail_over', qd: 3, reserve: 'no_reserve', vendor: 'AIX', product: 'VDASD' },
};

// serial / unique_id per family from a numeric seed
function ident(fam, seed) {
  const s = hex(seed, 6).toUpperCase();
  switch (fam) {
    case 'ds8k-sdd': case 'ds8k': return { serial: '75ABC11' + s.slice(2), uid: '200B75ABC11' + s.slice(2) + '07210790003IBMfcp' };
    case 'svc': case 'svc-sdd': { const n = '600507680C8100D088000000000' + s.slice(1); return { serial: n, uid: '33213' + n + '04214503IBMfcp' }; }
    case 'hitachi': { const n = '60060E8012A6C4005040' + s + '000000'; return { serial: n, uid: '240C50' + n + '07OPEN-V07HITACHIfcp' }; }
    case 'emc': { const n = '6000097000019780012353303031' + s.slice(2); return { serial: n, uid: '352136' + n + '0AVRAID03EMCfcp' }; }
    case 'pure': case 'other': { const n = '624A9370B2C3D4E5F6A7B8C9000' + s.slice(1); return { serial: n, uid: '3A2136' + n + '0AFlashArray04PUREfcp' }; }
    default: return { serial: null, uid: null };
  }
}

function mkDisk(o) {
  const f = FAM[o.fam];
  const id = o.fam === 'vscsi' ? { serial: null, uid: o.backUid ? o.backUid + '05VDASD03AIXvscsi' : '48333' + hex(o.seed || 1, 24) + '05VDASD03AIXvscsi' } : ident(o.fam, o.seed || 1);
  return Object.assign({ status: 'Available', paths: f.pcm && o.fam !== 'vscsi' ? ['fscsi0', 'fscsi1'] : o.fam === 'vscsi' ? ['vscsi0', 'vscsi1'] : ['sas0'] },
    { desc: f.desc, loc: f.loc || '', pcm: f.pcm, alg: f.alg, qd: f.qd, reserve: f.reserve, vendor: f.vendor, product: f.product, sdd: f.sdd, type: f.type }, id, o);
}

function bundle(h) {
  const out = [];
  const role = h.role || 'lpar';
  out.push(`#@sanmig host ${h.name} role=${role} version=1 date=${h.date || '2026-11-28T10:15:02'} user=root`);
  const run = (cmd, text) => {
    out.push('#@sanmig cmd: ' + cmd);
    if (text != null && text !== '') out.push(String(text).replace(/\n$/, ''));
    out.push('#@sanmig end rc=0');
  };
  const disks = h.disks;
  const D = Object.fromEntries(disks.map((d) => [d.name, d]));
  const vgs = h.vgs || [];
  const VG = Object.fromEntries(vgs.map((v) => [v.name, v]));
  // derived: per disk VG / LV placement
  for (const v of vgs) {
    v.pp = v.pp || 128;
    v.active = v.active !== false;
    for (const lv of v.lvs) { lv.copies = lv.copies || 1; lv.pvs = lv.pvs || [v.pvs[0]]; }
    for (const pv of v.pvs) { D[pv].vg = v.name; D[pv].vgState = v.vgState || (v.concurrent ? 'concurrent' : 'active'); }
  }
  const pvTotal = (v, pv) => Math.floor((D[pv].size - (D[pv].size > 10000 ? 128 : 32)) / v.pp);
  const pvUse = (v, pv) => {
    const used = [];
    for (const lv of v.lvs) {
      const n = lv.pvs.filter((x) => x === pv).length;
      if (!n) continue;
      const per = Math.ceil(lv.lps * lv.copies / lv.pvs.length) * n;
      used.push({ lv, pps: per });
    }
    return used;
  };

  run('oslevel -s', h.oslevel || '7200-05-06-2320');
  if (role === 'vios') run('/usr/ios/cli/ioscli ioslevel', h.ioslevel || '3.1.4.30');
  run('uname -L', `${h.lparId || 1} ${h.lparName || h.name}`);
  run('hostname', h.name);
  run('prtconf', [
    `System Model: IBM,${h.model || '9009-42A'}`,
    `Machine Serial Number: ${h.serial || '78ABCDE'}`,
    `Processor Type: PowerPC_POWER9`,
    `Processor Implementation Mode: POWER 9`,
    `Number Of Processors: 4`,
    `Processor Clock Speed: 3800 MHz`,
    `CPU Type: 64-bit`,
    `Kernel Type: 64-bit`,
    `LPAR Info: ${h.lparId || 1} ${h.lparName || h.name}`,
    `Memory Size: 65536 MB`,
    `Good Memory Size: 65536 MB`,
    `Platform Firmware level: VL950_111`,
    `Firmware Version: IBM,FW950.80 (VL950_111)`,
    `Console Login: enable`,
    `Auto Restart: true`,
    `Full Core: false`,
    ` `,
    `Network Information`,
    `        Host Name: ${h.name}`,
    `        IP Address: ${h.ip || '10.10.1.10'}`,
  ].join('\n'));
  run('lslpp -L (storage, cluster)', (h.lslpp || ['devices.fcp.disk.rte:7.2.5.200', 'bos.rte.lvm:7.2.5.203']).join('\n'));
  run('manage_disk_drivers -l', [
    'Device              Present Driver        Driver Options',
    '2810XIV             AIX_AAPCM             AIX_AAPCM,AIX_non_MPIO',
    'DS4100              AIX_APPCM             AIX_APPCM',
    'DS5100/DS5300       AIX_APPCM             AIX_APPCM',
    `IBMSVC              ${h.sddpcm ? 'NO_OVERRIDE' : 'AIX_AAPCM'}           NO_OVERRIDE,AIX_AAPCM,AIX_non_MPIO`,
    `2107DS8K            ${h.sddpcm ? 'NO_OVERRIDE' : 'AIX_AAPCM'}           NO_OVERRIDE,AIX_AAPCM,AIX_non_MPIO`,
  ].join('\n'));

  run('lsdev -Cc disk', disks.map((d) => `${pad(d.name, 15)} ${pad(d.status, 9)} ${pad(d.fam === 'vscsi' ? '' : d.loc, 9)} ${d.desc}`).join('\n'));
  const ad = (h.adapters || defaultAdapters(h)).map((a) => `${pad(a.name, 15)} Available ${pad(a.loc || '', 9)} ${a.desc}`);
  run('lsdev -Cc adapter', ad.join('\n'));
  run('lspv', disks.map((d) => `${pad(d.name, 15)} ${pad(d.pvid || 'none', 35)} ${pad(d.vgCol || d.vg || 'None', 15)} ${d.vg && VG[d.vg] && !VG[d.vg].active && !d.vgState ? '' : d.vg ? (d.vgState || 'active') : ''}`.trimEnd()).join('\n'));
  run('lspv -u', disks.map((d) => `${pad(d.name, 15)} ${pad(d.pvid || 'none', 35)} ${pad(d.vgCol || d.vg || 'None', 15)} ${pad(d.vg ? (d.vgState || 'active') : '', 11)} ${pad(d.uid || '', 60)} ${d.uuid || uuid(d)}`).join('\n'));
  for (const d of disks) {
    run(`lsattr -El ${d.name}`, lsattr(d));
    if (d.fam !== 'sas' && !d.sdd) run(`lsmpio -ql ${d.name}`, lsmpioq(d));
    else if (d.fam !== 'sas') run(`lsmpio -ql ${d.name}`, `lsmpio: 0551-019 Device ${d.name} is not using AIX PCM.`);
    run(`bootinfo -s ${d.name}`, String(d.size));
    run(`lscfg -vl ${d.name}`, lscfg(d, h));
  }
  run('lspath', disks.flatMap((d) => d.paths.map((p, i) => `${d.pathState && d.pathState[i] || 'Enabled'} ${d.name} ${p}`)).join('\n'));
  run('lsmpio', ['name     path_id  status   path_status  parent  connection', ''].concat(disks.filter((d) => d.fam !== 'sas' && !d.sdd).flatMap((d) => d.paths.map((p, i) => `${pad(d.name, 8)} ${pad(i, 8)} ${pad('Enabled', 8)} ${pad(i ? 'Sel' : 'Opt,Sel', 12)} ${pad(p, 7)} ${d.fam === 'vscsi' ? '810000000000' : '500507680c11' + hex(i, 4) + ',' + hex(d.seed || 1, 4) + '000000000000'}`))).join('\n'));
  if (h.sddpcm) run('pcmpath query device', pcmpath(disks.filter((d) => d.sdd)));
  for (const a of (h.adapters || defaultAdapters(h)).filter((a) => /^(fcs|vscsi)/.test(a.name))) run(`lscfg -vl ${a.name}`, lscfgAd(a));
  for (const a of (h.adapters || defaultAdapters(h)).filter((a) => /^fcs/.test(a.name))) run(`lsattr -El ${a.name.replace('fcs', 'fscsi')}`, fscsi(a));
  const bootD = h.boot || (disks.find((d) => d.vg === 'rootvg') || {}).name;
  run('bootinfo -b', bootD || '');
  run('bootlist -m normal -o', (h.bootlist || [bootD]).filter(Boolean).map((b) => `${b} blv=hd5 pathid=0`).join('\n'));
  const rv = VG.rootvg;
  run('lsps -a', ['Page Space      Physical Volume   Volume Group    Size %Used   Active    Auto    Type   Chksum',
    rv ? `hd6             ${pad(rv.pvs[0], 17)} rootvg         ${lpad(rv.lvs.find((l) => l.name === 'hd6') ? rv.lvs.find((l) => l.name === 'hd6').lps * rv.pp : 4096, 5)}MB     2     yes     yes      lv      0` : ''].join('\n'));
  run('sysdumpdev -l', rv ? ['primary              /dev/lg_dumplv', 'secondary            /dev/sysdumpnull', 'copy directory       /var/adm/ras', 'forced copy flag     TRUE', 'always allow dump    FALSE', 'dump compression     ON', 'type of dump         fw-assisted', 'full memory dump     disallow'].join('\n') : '');

  // ---- LVM
  run('lsvg', vgs.map((v) => v.name).join('\n'));
  run('lsvg -o', vgs.filter((v) => v.active).map((v) => v.name).join('\n'));
  for (const v of vgs.filter((v) => v.active)) {
    const totals = v.pvs.map((pv) => pvTotal(v, pv));
    const used = v.pvs.map((pv) => pvUse(v, pv).reduce((a, b) => a + b.pps, 0));
    const T = totals.reduce((a, b) => a + b, 0), U = used.reduce((a, b) => a + b, 0);
    const stale = v.stalePP || 0;
    const qEn = v.quorum !== 'Disabled';
    const scal = v.type === 'scalable' || !v.type;
    const lines = [
      `VOLUME GROUP:       ${pad(v.name, 25)}VG IDENTIFIER:  ${v.vgid || '00f6db0a00004c00000001' + hex(v.name.length * 7919, 10)}`,
      `VG STATE:           ${pad('active', 25)}PP SIZE:        ${v.pp} megabyte(s)`,
      `VG PERMISSION:      ${pad(v.permission || 'read/write', 25)}TOTAL PPs:      ${T} (${T * v.pp} megabytes)`,
      `MAX LVs:            ${pad(scal ? 256 : 256, 25)}FREE PPs:       ${T - U} (${(T - U) * v.pp} megabytes)`,
      `LVs:                ${pad(v.lvs.length, 25)}USED PPs:       ${U} (${U * v.pp} megabytes)`,
      `OPEN LVs:           ${pad(v.lvs.length, 25)}QUORUM:         ${qEn ? Math.floor(v.pvs.length / 2) + 1 + ' (Enabled)' : '1 (Disabled)'}`,
      `TOTAL PVs:          ${pad(v.pvs.length, 25)}VG DESCRIPTORS: ${v.pvs.length === 1 ? 2 : v.pvs.length}`,
      `STALE PVs:          ${pad(stale ? 1 : 0, 25)}STALE PPs:      ${stale}`,
      `ACTIVE PVs:         ${pad(v.pvs.length, 25)}AUTO ON:        ${v.concurrent ? 'no' : 'yes'}`,
    ];
    if (v.concurrent) lines.push(`Concurrent:         ${pad('Enhanced-Capable', 25)}Auto-Concurrent: Disabled`, `VG Mode:            ${v.vgMode || 'Concurrent'}`, `Node ID:            1                        Active Nodes:       2`);
    if (scal) lines.push(`MAX PPs per VG:     ${pad(v.maxPPvg || 32768, 25)}MAX PVs:        1024`);
    else lines.push(`MAX PPs per VG:     ${v.type === 'big' ? 130048 : 32512}`, `MAX PPs per PV:     ${pad(v.maxPPpv || 1016, 25)}MAX PVs:        ${v.maxPV || 32}`);
    lines.push(`LTG size (Dynamic): 512 kilobyte(s)          AUTO SYNC:      no`,
      `HOT SPARE:          no                       BB POLICY:      relocatable`,
      `MIRROR POOL STRICT: off`,
      `PV RESTRICTION:     none                     INFINITE RETRY: no`,
      `DISK BLOCK SIZE:    512                      CRITICAL VG:    no`,
      `FS SYNC OPTION:     no                       CRITICAL PVs:   no`,
      `ENCRYPTION:         no`);
    run(`lsvg ${v.name}`, lines.join('\n'));
    run(`lsvg -l ${v.name}`, [`${v.name}:`, 'LV NAME             TYPE       LPs     PPs     PVs  LV STATE      MOUNT POINT']
      .concat(v.lvs.map((lv) => `${pad(lv.name, 19)} ${pad(lv.type, 10)} ${pad(lv.lps, 7)} ${pad(lv.lps * lv.copies, 7)} ${pad(S(lv.pvs).length, 4)} ${pad(lv.state || (lv.closed ? 'closed/syncd' : stale && lv.stale ? 'open/stale' : 'open/syncd'), 13)} ${lv.mount || 'N/A'}`)).join('\n'));
    run(`lsvg -p ${v.name}`, [`${v.name}:`, 'PV_NAME           PV STATE          TOTAL PPs   FREE PPs    FREE DISTRIBUTION']
      .concat(v.pvs.map((pv, i) => { const fr = totals[i] - used[i]; const q = Math.floor(fr / 5); return `${pad(pv, 17)} ${pad(D[pv].pvState || 'active', 17)} ${pad(totals[i], 11)} ${pad(fr, 11)} ${[q, q, q, q, fr - 4 * q].map((x) => String(x).padStart(2, '0')).join('..')}`; })).join('\n'));
    for (const lv of v.lvs) run(`lslv ${lv.name}`, lslv(v, lv));
    for (const pv of v.pvs) run(`lspv -l ${pv}`, [`${pv}:`, 'LV NAME               LPs     PPs     DISTRIBUTION          MOUNT POINT']
      .concat(pvUse(v, pv).map((u) => `${pad(u.lv.name, 21)} ${pad(Math.round(u.pps / u.lv.copies), 7)} ${pad(u.pps, 7)} ${pad('00..' + String(u.pps).padStart(2, '0') + '..00..00..00', 21)} ${u.lv.mount || 'N/A'}`)).join('\n'));
  }

  // ---- filesystems
  const fsl = [];
  for (const v of vgs) for (const lv of v.lvs) if (lv.mount && lv.mount !== 'N/A' && /jfs/.test(lv.type)) fsl.push({ v, lv });
  const dfl = ['Filesystem    GB blocks      Free %Used    Iused %Iused Mounted on'];
  for (const { v, lv } of fsl) if (v.active && !lv.closed) {
    const gb = (lv.lps * v.pp / 1024).toFixed(2), fr = (lv.lps * v.pp / 1024 * (lv.free || 0.35)).toFixed(2);
    dfl.push(`${pad('/dev/' + lv.name, 15)}${lpad(gb, 8)} ${lpad(fr, 9)} ${lpad(Math.round((1 - (lv.free || 0.35)) * 100) + '%', 5)} ${lpad(12345, 8)}     1% ${lv.mount}`);
  }
  for (const g of (h.gpfs && h.gpfs.fss) || []) dfl.push(`${pad('/dev/' + g.name, 15)}${lpad(g.gb.toFixed(2), 8)} ${lpad((g.gb * 0.4).toFixed(2), 9)}   60%  1024000     3% ${g.mount}`);
  dfl.push('/proc                 -         -    -         -      - /proc');
  run('df -g', dfl.join('\n'));
  const fst = ['* @(#)filesystems @(#)29        1.22  src/bos/etc/filesystems/filesystems, cmdfs, bos720, 1335A_720 10/14/13 01:24:05', '*'];
  for (const { v, lv } of fsl) {
    const log = v.lvs.find((l) => l.type === 'jfs2log');
    fst.push('', `${lv.mount}:`, `        dev             = /dev/${lv.name}`, `        vfs             = ${lv.type}`,
      `        log             = ${log ? '/dev/' + log.name : 'INLINE'}`, `        mount           = ${v.name === 'rootvg' ? 'automatic' : v.concurrent ? 'false' : 'true'}`, `        check           = false`, `        options         = rw`, `        account         = false`);
  }
  for (const g of (h.gpfs && h.gpfs.fss) || []) fst.push('', `${g.mount}:`, `        dev             = /dev/${g.name}`, `        vfs             = mmfs`, `        nodename        = -`, `        mount           = mmfs`, `        type            = mmfs`, `        account         = false`);
  run('cat /etc/filesystems', fst.join('\n'));
  run('mount', '  node       mounted        mounted over    vfs       date        options\n-------- ---------------  ---------------  ------ ------------ ---------------\n' + fsl.filter(({ v, lv }) => v.active && !lv.closed).map(({ lv }) => `         /dev/${pad(lv.name, 11)} ${pad(lv.mount, 16)} ${lv.type}   Nov 20 09:12 rw,log=INLINE`).join('\n'));

  // ---- GPFS
  if (h.gpfs) gpfsOut(h, run);

  // ---- Oracle
  const o = h.oracle || {};
  run('ps -ef | grep pmon', (o.pmon || []).map((p, i) => `  ${pad(p.user, 7)} ${lpad(4325532 + i * 131072, 8)}        1   0   Nov 20      -  0:${lpad(12 + i, 2)} ${p.proc}`).join('\n'));
  if (o.oratab) run('cat /etc/oratab', ['#', '# This file is used by ORACLE utilities.', '#'].concat(o.oratab).join('\n'));
  run('ls -l /dev/r* (owner not root)', (o.raw || []).map((r) => `crw-rw----    1 ${pad(r.owner, 8)} ${pad(r.group, 8)} ${lpad(r.major, 6)}, ${lpad(r.minor, 2)} Nov 20 10:01 ${r.path}`).join('\n'));
  run('ls -l /dev/rhdisk*', disks.filter((d) => /^hdisk/.test(d.name)).map((d, i) => { const r = (o.raw || []).find((x) => x.path === '/dev/r' + d.name); return `crw-${r ? 'rw-' : '---'}---    1 ${pad(r ? r.owner : 'root', 8)} ${pad(r ? r.group : 'system', 8)}     18, ${lpad(+d.name.replace(/\D/g, '') || i, 2)} Nov 20 09:10 /dev/r${d.name}`; }).join('\n'));
  run('find oracle dirs -type l (to /dev)', (o.links || []).map((l) => `lrwxrwxrwx    1 oracle   dba              ${lpad(l.target.length, 2)} Nov 20 10:05 ${l.path} -> ${l.target}`).join('\n'));
  if (o.asm) {
    run('sqlplus v$asm_disk', o.asm.map((a) => [pad(a.dg || '-', 30), pad(a.name || '-', 30), pad(a.path, 40), pad(a.header || 'MEMBER', 12), pad(a.mount || 'CACHED', 7), lpad(a.mb, 10), lpad(a.free != null ? a.free : Math.round(a.mb * 0.3), 10), pad(a.fg || a.name || '-', 30), pad(a.red || 'EXTERN', 6)].join('|')).join('\n'));
    run('kfod disks=all', ['--------------------------------------------------------------------------------', ' Disk          Size Path                                     User     Group   ', '================================================================================']
      .concat(o.asm.map((a, i) => `${lpad(i + 1, 4)}: ${lpad(a.mb, 10)} MB ${pad(a.path, 40)} grid     asmadmin`)).join('\n'));
    if (o.votes) run('/u01/app/19.0.0/grid/bin/crsctl query css votedisk', ['##  STATE    File Universal Id                File Name Disk group', '--  -----    -----------------                --------- ---------']
      .concat(o.votes.map((v, i) => ` ${i + 1}. ONLINE   ${hex(0x1a2b3c4d + i, 32)} (${v.path}) [${v.dg}]`), [`Located ${o.votes.length} voting disk(s).`]).join('\n'));
  }

  // ---- PowerHA
  if (h.ha) haOut(h, run);

  // ---- VIOS
  if (role === 'vios') viosOut(h, run);
  run('errpt | head -60', ['IDENTIFIER TIMESTAMP  T C RESOURCE_NAME  DESCRIPTION'].concat(h.errpt || ['A6DF45AA   1120091026 I O RMCdaemon      The daemon is started.', '9DBCFDEE   1120090926 T O errdemon       ERROR LOGGING TURNED ON']).join('\n'));
  out.push('#@sanmig done');
  return out.join('\n') + '\n';
}

function S(a) { return Array.from(new Set(a)); }
function uuid(d) { return hex((d.seed || 7) * 2654435761 % 0xffffffff, 8) + '-' + hex((d.seed || 3) * 40503 % 0xffff, 4) + '-0a5c-0e3d-' + hex((d.seed || 5) * 999331, 12).slice(0, 12); }

function lsattr(d) {
  if (d.fam === 'sas') {
    return [['PCM', 'PCM/friend/sissas', 'Path Control Module', 'False'], ['algorithm', 'fail_over', 'Algorithm', 'True'], ['hcheck_interval', '60', 'Health Check Interval', 'True+'],
      ['max_transfer', '0x80000', 'Maximum TRANSFER Size', 'True'], ['pvid', (d.pvid || 'none') + (d.pvid ? '0000000000000000' : ''), 'Physical volume identifier', 'False'],
      ['queue_depth', '16', 'Queue DEPTH', 'True'], ['reserve_policy', 'single_path', 'Reserve Policy', 'True+'], ['size_in_mb', String(d.size), 'Size in Megabytes', 'False'],
      ['unique_id', '28135000C500A1B2C3D40AST600MM0009 03IBMsas', 'Unique device identifier', 'False']]
      .map((r) => `${pad(r[0], 15)} ${pad(r[1], 51)} ${pad(r[2], 32)} ${r[3]}`).join('\n');
  }
  const rows = [
    ['PCM', d.pcm, 'Path Control Module', 'False'],
    ['PR_key_value', 'none', 'Persistant Reserve Key Value', 'True+'],
    ['algorithm', d.alg, 'Algorithm', 'True+'],
    ['clr_q', 'no', 'Device CLEARS its Queue on error', 'True'],
    ['dist_err_pcnt', '0', 'Distributed Error Percentage', 'True'],
    ['hcheck_interval', String(d.hcheck != null ? d.hcheck : d.fam === 'vscsi' ? 0 : 60), 'Health Check Interval', 'True+'],
    ['hcheck_mode', 'nonactive', 'Health Check Mode', 'True+'],
  ];
  if (d.fam !== 'vscsi') rows.push(['lun_id', d.lun || '0x' + hex(d.seed || 1, 4) + '000000000000', 'Logical Unit Number ID', 'False']);
  rows.push(['max_transfer', '0x80000', 'Maximum TRANSFER Size', 'True'],
    ['pvid', d.pvid ? d.pvid + '0000000000000000' : 'none', 'Physical volume identifier', 'False'],
    ['queue_depth', String(d.qd), 'Queue DEPTH', 'True+'],
    ['reserve_policy', d.reserve, 'Reserve Policy', 'True+'],
    ['rw_timeout', d.fam === 'vscsi' ? '45' : '30', 'READ/WRITE time out value', 'True']);
  if (d.fam !== 'vscsi') rows.push(['size_in_mb', String(d.size), 'Size in Megabytes', 'False']);
  rows.push(['timeout_policy', 'fail_path', 'Timeout Policy', 'True+'], ['unique_id', d.uid, 'Unique device identifier', 'False']);
  if (d.fam !== 'vscsi') rows.push(['ww_name', '0x500507680c11' + hex(d.seed || 1, 4), 'FC World Wide Name', 'False']);
  return rows.map((r) => `${pad(r[0], 15)} ${pad(r[1], 51)} ${pad(r[2], 32)} ${r[3]}`).join('\n');
}

function lsmpioq(d) {
  const gib = (d.size / 1024).toFixed(2) + 'GiB';
  return [`Device:  ${d.name}`,
    `               Vendor Id:  ${d.vendor}`,
    `              Product Id:  ${d.product}`,
    `                Revision:  ${d.fam === 'vscsi' ? '' : '8888'}`,
    `                Capacity:  ${gib}`,
    `            Machine Type:  ${d.product}`,
    `            Model Number:  ${d.fam === 'pure' ? 'FA-X70R3' : d.fam === 'svc' ? '8A2' : ''}`,
    `              Host Group:  ${d.hostGroup || ''}`,
    `             Volume Name:  ${d.volName || ''}`,
    `           Volume Serial:  ${d.serial ? d.serial + ' (Page 83 NAA)' : ''}`].join('\n');
}

function lscfg(d, h) {
  const loc = d.fam === 'vscsi' ? `U${h.model ? h.model.replace('-', '.') : '9009.42A'}.${h.serial || '78ABCDE'}-V${h.lparId || 1}-C2-T1-L${d.lunHex || '8100000000000000'}`
    : d.fam === 'sas' ? 'U78D2.001.WZS0ABC-P2-D1' : `U78D2.001.WZS0ABC-P1-C2-T1-W500507680C11${hex(d.seed || 1, 4)}-L${hex(d.seed || 1, 4)}000000000000`;
  const l = [`  ${pad(d.name, 16)} ${pad(loc, 50)} ${d.desc}`, ''];
  if (d.fam !== 'vscsi' && d.fam !== 'sas') l.push(`        Manufacturer................${d.vendor || 'IBM'}`, `        Machine Type and Model......${d.type || d.product}`, `        ROS Level and ID............2E313120`, `        Serial Number...............${(d.serial || '').slice(-8)}`, `        Device Specific.(Z0)........0000063268181002`);
  return l.join('\n');
}

function defaultAdapters(h) {
  if (h.npiv) return [{ name: 'fcs0', desc: 'Virtual Fibre Channel Client Adapter', wwpn: 'C050760A1B2C' + hex(h.lparId * 4, 4), loc: '', virtual: true }, { name: 'fcs1', desc: 'Virtual Fibre Channel Client Adapter', wwpn: 'C050760A1B2C' + hex(h.lparId * 4 + 2, 4), loc: '', virtual: true }];
  if (h.vscsiClient) return [{ name: 'vscsi0', desc: 'Virtual SCSI Client Adapter', loc: '' }, { name: 'vscsi1', desc: 'Virtual SCSI Client Adapter', loc: '' }];
  const base = ((h.lparId || 1) * 16 + h.name.length) % 0xffff;
  return [{ name: 'fcs0', desc: '16Gb PCIe3 2-Port FC Adapter (df1000e21410f103)', wwpn: '10000090FA' + hex(base, 6).toUpperCase(), loc: '04-00' }, { name: 'fcs1', desc: '16Gb PCIe3 2-Port FC Adapter (df1000e21410f103)', wwpn: '10000090FA' + hex(base + 1, 6).toUpperCase(), loc: '04-01' }];
}
function lscfgAd(a) {
  if (/^vscsi/.test(a.name)) return `  ${pad(a.name, 16)} U9009.42A.78ABCDE-V10-C${a.name === 'vscsi0' ? 2 : 3}-T1  Virtual SCSI Client Adapter\n\n        Device Specific.(YL)........U9009.42A.78ABCDE-V10-C${a.name === 'vscsi0' ? 2 : 3}-T1`;
  return [`  ${pad(a.name, 16)} ${a.virtual ? 'U9009.42A.78ABCDE-V11-C3' + a.name.slice(-1) + '-T1' : 'U78D2.001.WZS0ABC-P1-C2-T' + (+a.name.slice(-1) + 1)}  ${a.desc}`, '',
    a.virtual ? '' : '        Part Number.................01FT695', a.virtual ? '' : '        Serial Number...............1A8270057D',
    `        Network Address.............${a.wwpn}`, a.virtual ? '' : '        ROS Level and ID............02781174', '        Device Specific.(Z0)........31004549'].filter((x) => x !== '').join('\n');
}
function fscsi(a) {
  return [['attach', 'switch', 'How this adapter is CONNECTED', 'False'], ['dyntrk', a.dyntrk || 'yes', 'Dynamic Tracking of FC Devices', 'True+'],
    ['fc_err_recov', a.fcerr || 'fast_fail', 'FC Fabric Event Error RECOVERY Policy', 'True+'], ['scsi_id', '0x10200', 'Adapter SCSI ID', 'False'], ['sw_fc_class', '3', 'FC Class for Fabric', 'True']]
    .map((r) => `${pad(r[0], 13)} ${pad(r[1], 10)} ${pad(r[2], 38)} ${r[3]}`).join('\n');
}
function pcmpath(ds) {
  const l = ['', `Total Dual Active and Active/Asymmetric Devices : ${ds.length}`, ''];
  ds.forEach((d, i) => {
    l.push(`DEV#:   ${i}  DEVICE NAME: ${d.name}  TYPE: ${d.type}  ALGORITHM:  Load Balance`, `SERIAL: ${d.serial}`,
      '==========================================================================', 'Path#      Adapter/Path Name          State     Mode     Select     Errors');
    d.paths.forEach((p, j) => l.push(`    ${j}           ${p}/path${j}           ${d.vg ? 'OPEN' : 'CLOSE'}   NORMAL    ${lpad(123456 + j, 7)}          0`));
    l.push('');
  });
  return l.join('\n');
}
function lslv(v, lv) {
  const pp = v.pp;
  return [
    `LOGICAL VOLUME:     ${pad(lv.name, 23)}VOLUME GROUP:   ${v.name}`,
    `LV IDENTIFIER:      00f6db0a00004c0000000179a1b2c3d4.${v.lvs.indexOf(lv) + 1} PERMISSION:     read/write`,
    `VG STATE:           active/complete        LV STATE:       ${lv.closed ? 'closed/syncd' : 'opened/syncd'}`,
    `TYPE:               ${pad(lv.type, 23)}WRITE VERIFY:   off`,
    `MAX LPs:            ${pad(Math.max(512, lv.lps), 23)}PP SIZE:        ${pp} megabyte(s)`,
    `COPIES:             ${pad(lv.copies, 23)}SCHED POLICY:   parallel`,
    `LPs:                ${pad(lv.lps, 23)}PPs:            ${lv.lps * lv.copies}`,
    `STALE PPs:          ${pad(lv.stale || 0, 23)}BB POLICY:      relocatable`,
    `INTER-POLICY:       minimum                RELOCATABLE:    yes`,
    `INTRA-POLICY:       middle                 UPPER BOUND:    ${lv.upper || (v.type === 'scalable' || !v.type ? 1024 : 32)}`,
    `MOUNT POINT:        ${pad(lv.mount || 'N/A', 23)}LABEL:          ${lv.mount || 'None'}`,
    `DEVICE UID:         ${pad(lv.uid || 0, 23)}DEVICE GID:     ${lv.gid || 0}`,
    `DEVICE PERMISSIONS: ${lv.perm || 432}`,
    `MIRROR WRITE CONSISTENCY: on/ACTIVE`,
    `EACH LP COPY ON A SEPARATE PV ?: yes`,
    `Serialize IO ?:     NO`,
    `INFINITE RETRY:     no                     PREFERRED READ: 0`,
  ].concat(lv.dslvz ? ['DEVICESUBTYPE:      DS_LVZ'] : []).concat(['COPY 1 MIRROR POOL: None', 'COPY 2 MIRROR POOL: None', 'COPY 3 MIRROR POOL: None']).join('\n');
}

function gpfsOut(h, run) {
  const g = h.gpfs;
  run('mmlscluster', ['', 'GPFS cluster information', '========================', `  GPFS cluster name:         ${g.cluster}`, `  GPFS cluster id:           ${g.id}`,
    `  GPFS UID domain:           ${g.cluster}`, '  Remote shell command:      /usr/bin/ssh', '  Remote file copy command:  /usr/bin/scp', `  Repository type:           ${g.repo || 'CCR'}`, '',
    ' Node  Daemon node name  IP address    Admin node name  Designation', '--------------------------------------------------------------------']
    .concat(g.nodes.map((n, i) => `${lpad(i + 1, 4)}   ${pad(n.name, 17)} ${pad(n.ip, 13)} ${pad(n.name, 16)} ${n.des || 'quorum-manager'}`)).join('\n'));
  run('mmlsconfig', [`Configuration data for cluster ${g.cluster}:`, '-------------------------------------------------', `clusterName ${g.cluster}`, `clusterId ${g.id}`,
    'autoload yes', 'dmapiFileHandleSize 32', 'minReleaseLevel 5.1.9.0', 'ccrEnabled yes', 'cipherList AUTHONLY', `tiebreakerDisks ${g.tb.join(';')}`, 'pagepool 4G', 'maxblocksize 16M', 'adminMode central', '',
    `File systems in cluster ${g.cluster}:`, '------------------------------------------'].concat(g.fss.map((f) => '/dev/' + f.name)).join('\n'));
  run('mmgetstate -a', ['', ' Node number  Node name        GPFS state ', '------------------------------------------'].concat(g.nodes.map((n, i) => `${lpad(i + 1, 8)}      ${pad(n.name, 16)} ${n.state || 'active'}`)).join('\n'));
  const nsdRows = [];
  for (const n of g.nsds) nsdRows.push(` ${pad(n.fs || '(free disk)', 13)} ${pad(n.name, 12)} ${n.servers ? n.servers.join(',') : '(directly attached)'}`);
  run('mmlsnsd', ['', ' File system   Disk name    NSD servers                                    ', '---------------------------------------------------------------------------'].concat(nsdRows).join('\n'));
  const x = [];
  for (const n of g.nsds) for (const node of g.nodes) x.push(` ${pad(n.name, 12)} ${pad(n.vol, 18)} ${pad('/dev/' + n.dev[node.name], 14)} ${pad('hdisk', 8)} ${pad(node.name, 24)} ${n.servers ? 'server node' : ''}`);
  run('mmlsnsd -X', ['', ' Disk name    NSD volume ID      Device         Devtype  Node name                Remarks          ', '---------------------------------------------------------------------------------------------------'].concat(x).join('\n'));
  const fl = [];
  for (const f of g.fss) {
    fl.push(`File system attributes for /dev/${f.name}:`, '=======================================', 'flag                value                    description', '------------------- ------------------------ -----------------------------------',
      ' -f                 8192                     Minimum fragment (subblock) size in bytes', ' -i                 4096                     Inode size in bytes',
      ` -m                 ${pad(f.m || 1, 24)} Default number of metadata replicas`, ` -M                 2                        Maximum number of metadata replicas`,
      ` -r                 ${pad(f.r || 1, 24)} Default number of data replicas`, ` -R                 2                        Maximum number of data replicas`,
      ' -B                 4194304                  Block size', ' -V                 31.00 (5.1.9.0)          File system version',
      ` -T                 ${pad(f.mount, 24)} Default mount point`, ` -d                 ${f.disks.map((d) => d.name).join(';')}  Disks in file system`, ' -A                 yes                      Automatic mount option', '');
  }
  run('mmlsfs all', fl.join('\n'));
  for (const f of g.fss) {
    const rows = ['disk         driver   sector     failure holds    holds                                  storage', 'name         type       size       group metadata data  status        availability disk id pool         remarks',
      '------------ -------- ------ ----------- -------- ----- ------------- ------------ ------- ------------ ---------'];
    f.disks.forEach((d, i) => rows.push(`${pad(d.name, 12)} nsd         512 ${lpad(d.fg, 11)} ${pad(d.meta === false ? 'no' : 'yes', 8)} ${pad(d.data === false ? 'no' : 'yes', 5)} ${pad(d.status || 'ready', 13)} ${pad(d.avail || 'up', 12)} ${lpad(i + 1, 7)} ${pad(d.pool || 'system', 12)} ${d.desc ? 'desc' : ''}`.trimEnd()));
    rows.push('Number of quorum disks: 3', 'Read quorum value:      2', 'Write quorum value:     2');
    run(`mmlsdisk ${f.name} -L`, rows.join('\n'));
    run(`mmdf ${f.name}`, 'disk                disk size  failure holds    holds           free in KB          free in KB\nname                    in KB    group metadata data        in full blocks        in fragments\n---------------\nDisks in storage pool: system (Maximum disk size allowed is ' + (f.maxDiskGB || 4 * Math.ceil(Math.max(...f.disks.map((d) => d.kb)) / 1048576)) + ' GB)\n' + f.disks.map((d) => `${pad(d.name, 15)} ${lpad(d.kb, 14)} ${lpad(d.fg, 8)} yes      yes   ${lpad(Math.round(d.kb * 0.4), 14)} ( 40%) ${lpad(1024, 12)} ( 0%)`).join('\n'));
  }
  run('mmlsmount all -L', g.fss.map((f) => `\nFile system ${f.name} is mounted on ${g.nodes.length} nodes:\n` + g.nodes.map((n) => `  ${pad(n.ip, 15)} ${n.name}`).join('\n')).join('\n'));
}

function haOut(h, run) {
  const ha = h.ha;
  run('/usr/es/sbin/cluster/utilities/clRGinfo', ['-----------------------------------------------------------------------------', 'Group Name                   State            Node', '-----------------------------------------------------------------------------']
    .concat(ha.rgs.flatMap((rg) => rg.nodes.map((n, i) => `${pad(i ? '' : rg.name, 28)} ${pad(n === rg.online ? 'ONLINE' : 'OFFLINE', 16)} ${n}`))).join('\n'));
  run('/usr/es/sbin/cluster/utilities/clmgr -v query resource_group', ha.rgs.map((rg) => [`NAME="${rg.name}"`, `CURRENT_NODE="${rg.online}"`, `NODES="${rg.nodes.join(' ')}"`, `STATE="ONLINE"`, `TYPE=""`,
    'STARTUP="OHN"', 'FALLOVER="FNPN"', 'FALLBACK="NFB"', `SERVICE_LABEL="${rg.svc || ''}"`, `VOLUME_GROUP="${rg.vgs.join(' ')}"`, 'FORCED_VARYON="false"', 'VG_AUTO_IMPORT="false"', `APPLICATIONS="${rg.app || ''}"`].join('\n')).join('\n\n'));
  run('/usr/es/sbin/cluster/utilities/clmgr query cluster', [`CLUSTER_NAME="${ha.cluster}"`, 'CLUSTER_ID="1556389771"', 'STATE="STABLE"', 'TYPE="NSC"', 'VERSION="7.2.7"', 'VERSION_NUMBER="23"',
    `NODES="${ha.nodes.join(' ')}"`, `REPOSITORIES="${ha.rep} (${ha.repPvid})"`, 'HEARTBEAT_TYPE="unicast"'].join('\n'));
  run('lscluster -d', ['Storage Interface Query', '', `Cluster Name: ${ha.cluster}`, 'Cluster UUID: 4f5e6a1c-8d2b-11ef-8001-fa163e1b2c3d', `Number of nodes reporting = ${ha.nodes.length}`, `Number of nodes expected = ${ha.nodes.length}`, '',
    `Node ${h.name}`, 'Node UUID = 4f5f0d26-8d2b-11ef-8001-fa163e1b2c3d', 'Number of disks discovered = 1', `        ${ha.rep}:`, '                State : UP', `                uDid  : ${ha.repUid}`, '                uUid  : 1b0fdcbd-3d6e-77a1-0a5c-0e3d5a6b7c8d', '                Site uUid : 51735173-5173-5173-5173-517351735173', '                Type  : REPDISK'].join('\n'));
  run('lscluster -m', ha.nodes.map((n) => `Node name: ${n}\nCluster shorthand id for node: 1\nState of node: UP${n === h.name ? '  NODE_LOCAL' : ''}`).join('\n\n'));
}

function viosOut(h, run) {
  const v = h.vios;
  const mp = [];
  for (const vh of v.vhosts) {
    mp.push('SVSA            Physloc                                      Client Partition ID', '--------------- -------------------------------------------- ------------------',
      `${pad(vh.name, 15)} ${pad('U9009.42A.78ABCDE-V' + h.lparId + '-C' + vh.slot, 44)} 0x${hex(vh.client, 8)}`, '');
    for (const t of vh.vtds) mp.push(`VTD                   ${t.vtd}`, 'Status                Available', `LUN                   0x${t.lun}`, `Backing device        ${t.backing}`, `Physloc               U78D2.001.WZS0ABC-P1-C2-T1-W50000975B001${hex(+t.backing.replace(/\D/g, ''), 4)}-L${hex(+t.backing.replace(/\D/g, '') + 1, 4)}000000000000`, 'Mirrored              false', '');
  }
  run('/usr/ios/cli/ioscli lsmap -all', mp.join('\n'));
  const np = [];
  for (const n of v.npiv || []) np.push('Name          Physloc                            ClntID ClntName       ClntOS', '------------- ---------------------------------- ------ -------------- -------',
    `${pad(n.vfchost, 13)} ${pad('U9009.42A.78ABCDE-V' + h.lparId + '-C' + n.slot, 34)} ${lpad(n.client, 6)} ${pad(n.name, 14)} AIX`, '', 'Status:LOGGED_IN', `FC name:${pad(n.fc, 20)} FC loc code:U78D2.001.WZS0ABC-P1-C2-T1`, 'Ports logged in:4', 'Flags:a<LOGGED_IN,STRIP_MERGE>', `VFC client name:${pad(n.cfc, 12)} VFC client DRC:U9009.42A.78ABCDE-V${n.client}-C3${n.cfc.slice(-1)}`, '');
  run('/usr/ios/cli/ioscli lsmap -all -npiv', np.join('\n'));
  run('/usr/ios/cli/ioscli lsnports', 'name             physloc                        fabric tports aports swwpns  awwpns\nfcs0             U78D2.001.WZS0ABC-P1-C2-T1          1     64     62   3072    3060\nfcs1             U78D2.001.WZS0ABC-P1-C2-T2          1     64     62   3072    3060');
  for (const d of h.disks) {
    const t = v.vhosts.flatMap((x) => x.vtds).find((x) => x.backing === d.name);
    run(`/usr/ios/cli/ioscli chkdev -dev ${d.name} -verbose`, [`NAME:                ${d.name}`, `IDENTIFIER:          ${d.uid || ''}`, `PHYS2VIRT_CAPABLE:   ${t || d.vg ? 'NA' : 'YES'}`,
      `VIRT2NPIV_CAPABLE:   ${t ? 'YES' : 'NA'}`, `VIRT2PHYS_CAPABLE:   ${t ? 'YES' : 'NA'}`, `PVID:                ${d.pvid ? d.pvid + '0000000000000000' : ''}`, `UDID:                ${d.uid || ''}`, 'IEEE:                ', `VTD:                 ${t ? t.vtd : ''}`, ''].join('\n'));
  }
}

module.exports = { bundle, mkDisk, ident, FAM };
