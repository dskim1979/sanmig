// Synthetic but realistic environments. Each returns bundle text (as collect.sh
// would produce) for a stage:  'ready' = new LUNs already presented,
// 'before' = new LUNs not yet presented, 'after' = migration finished,
// 'after-bad' = migration with leftovers (for verify tests).
'use strict';
const aix = require('./aixsim');
const { mkDisk, ident } = aix;
// specs(): capture the host specs instead of rendering text (used by the runbook simulator)
let capture = null;
const bundle = (h) => { if (capture) { capture.push(JSON.parse(JSON.stringify(h))); return ''; } return aix.bundle(h); };

const rootLVs = (pp = 128) => [
  { name: 'hd5', type: 'boot', lps: 1, mount: 'N/A' },
  { name: 'hd6', type: 'paging', lps: Math.round(8192 / pp), mount: 'N/A' },
  { name: 'hd8', type: 'jfs2log', lps: 1, mount: 'N/A' },
  { name: 'hd4', type: 'jfs2', lps: Math.round(4096 / pp), mount: '/' },
  { name: 'hd2', type: 'jfs2', lps: Math.round(8192 / pp), mount: '/usr' },
  { name: 'hd9var', type: 'jfs2', lps: Math.round(4096 / pp), mount: '/var' },
  { name: 'hd3', type: 'jfs2', lps: Math.round(4096 / pp), mount: '/tmp' },
  { name: 'hd1', type: 'jfs2', lps: Math.round(2048 / pp), mount: '/home' },
  { name: 'hd10opt', type: 'jfs2', lps: Math.round(4096 / pp), mount: '/opt' },
  { name: 'hd11admin', type: 'jfs2', lps: 1, mount: '/admin' },
  { name: 'lg_dumplv', type: 'sysdump', lps: Math.round(4096 / pp), mount: 'N/A', closed: true },
  { name: 'livedump', type: 'jfs2', lps: Math.round(256 / pp) || 1, mount: '/var/adm/ras/livedump' },
];
const withPv = (lvs, pv) => lvs.map((l) => Object.assign({}, l, { pvs: [pv] }));

// ===================================================================== 1. plain LVM + rootvg
// aixap01: DS8K (SDDPCM) -> IBM FlashSystem (2145), still under SDDPCM
function lvm(stage) {
  const after = /^after/.test(stage);
  const bad = stage === 'after-bad';
  const old = [
    mkDisk({ name: 'hdisk0', fam: 'ds8k-sdd', seed: 0x1001, size: 102400, pvid: '00f6db0a6c9f0001' }),
    mkDisk({ name: 'hdisk1', fam: 'ds8k-sdd', seed: 0x1002, size: 204800, pvid: '00f6db0a6c9f0002' }),
    mkDisk({ name: 'hdisk2', fam: 'ds8k-sdd', seed: 0x1003, size: 204800, pvid: '00f6db0a6c9f0003' }),
    mkDisk({ name: 'hdisk3', fam: 'ds8k-sdd', seed: 0x1004, size: 51200, pvid: '00f6db0a6c9f0004' }),
    mkDisk({ name: 'hdisk8', fam: 'ds8k-sdd', seed: 0x1009, size: 10240 }),
  ];
  const nw = [
    mkDisk({ name: 'hdisk4', fam: 'svc-sdd', seed: 0x2001, size: 102400, pvid: after ? '00f6db0a7d1e0001' : null }),
    mkDisk({ name: 'hdisk5', fam: 'svc-sdd', seed: 0x2002, size: 204800, pvid: after ? '00f6db0a7d1e0002' : null }),
    mkDisk({ name: 'hdisk6', fam: 'svc-sdd', seed: 0x2003, size: 204800, pvid: after ? '00f6db0a7d1e0003' : null }),
    mkDisk({ name: 'hdisk7', fam: 'svc-sdd', seed: 0x2004, size: 81920, pvid: after ? '00f6db0a7d1e0004' : null }),
  ];
  let disks, rv, dv, av;
  if (!after) {
    disks = old.slice(0, 4).concat(stage === 'ready' ? nw : [], [old[4]]);
    rv = 'hdisk0'; dv = ['hdisk1', 'hdisk2']; av = 'hdisk3';
  } else if (bad) {
    disks = [old[3]].concat(nw);
    rv = 'hdisk4'; dv = ['hdisk5', 'hdisk6']; av = 'hdisk3';
  } else {
    disks = nw;
    rv = 'hdisk4'; dv = ['hdisk5', 'hdisk6']; av = 'hdisk7';
  }
  return bundle({
    name: 'aixap01', lparId: 7, oslevel: '7200-05-06-2320', sddpcm: true, ip: '10.20.1.21',
    lslpp: ['devices.sddpcm.72.rte:2.7.1.1', 'devices.fcp.disk.ibm.mpio.rte:1.0.0.25', 'devices.fcp.disk.rte:7.2.5.200', 'bos.rte.lvm:7.2.5.203'],
    disks, boot: rv, bootlist: [rv],
    vgs: [
      { name: 'rootvg', pp: 128, pvs: [rv], lvs: withPv(rootLVs(128), rv) },
      { name: 'datavg', pp: 256, pvs: dv, stalePP: bad ? 12 : 0, lvs: [
        { name: 'loglv00', type: 'jfs2log', lps: 1, pvs: [dv[0]] },
        { name: 'fslv00', type: 'jfs2', lps: 1200, mount: '/data', pvs: dv, stale: bad ? 12 : 0 },
        { name: 'fslv01', type: 'jfs2', lps: 300, mount: '/data/arch', pvs: [dv[1]] }] },
      { name: 'appvg', pp: 32, type: 'normal', maxPPpv: 2032, maxPV: 16, pvs: [av], lvs: [
        { name: 'apploglv', type: 'jfs2log', lps: 1, pvs: [av] },
        { name: 'applv', type: 'jfs2', lps: 1400, mount: '/app', pvs: [av] }] },
    ],
    errpt: after ? ['DE3B8540   1128103026 P H hdisk3         PATH HAS FAILED', 'A6DF45AA   1128091026 I O RMCdaemon      The daemon is started.'].slice(bad ? 0 : 1)
      : ['A6DF45AA   1120091026 I O RMCdaemon      The daemon is started.', 'DE3B8540   1118021526 P H hdisk2         PATH HAS FAILED'],
  });
}

// ===================================================================== 2. GPFS 2-node cluster
// Hitachi VSP -> Pure FlashArray. gpfsn2 has no Pure ODM yet ("Other FC").
function gpfs(stage) {
  const after = /^after/.test(stage);
  const ready = stage === 'ready';
  const nodes = [{ name: 'gpfsn1', ip: '10.10.1.11', id: 3 }, { name: 'gpfsn2', ip: '10.10.1.12', id: 4 }];
  const oldN = [
    { nsd: 'nsd01', seed: 0x3001, size: 512000, fs: 'gpfs01', fg: 1, desc: true }, { nsd: 'nsd02', seed: 0x3002, size: 512000, fs: 'gpfs01', fg: 1 },
    { nsd: 'nsd03', seed: 0x3003, size: 512000, fs: 'gpfs01', fg: 2, desc: true }, { nsd: 'nsd04', seed: 0x3004, size: 512000, fs: 'gpfs01', fg: 2 },
    { nsd: 'nsd05', seed: 0x3005, size: 1048576, fs: 'gpfs02', fg: 1, desc: true }, { nsd: 'nsd06', seed: 0x3006, size: 1048576, fs: 'gpfs02', fg: 2 },
    { nsd: 'tb01', seed: 0x3007, size: 1024, fs: null },
  ];
  const newN = [
    { nsd: 'gpfs01_n01', seed: 0x4001, size: 512000, fs: 'gpfs01', fg: 1, desc: true }, { nsd: 'gpfs01_n02', seed: 0x4002, size: 512000, fs: 'gpfs01', fg: 1 },
    { nsd: 'gpfs01_n03', seed: 0x4003, size: 512000, fs: 'gpfs01', fg: 2, desc: true }, { nsd: 'gpfs01_n04', seed: 0x4004, size: 512000, fs: 'gpfs01', fg: 2 },
    { nsd: 'gpfs02_n01', seed: 0x4005, size: 1048576, fs: 'gpfs02', fg: 1, desc: true }, { nsd: 'gpfs02_n02', seed: 0x4006, size: 1048576, fs: 'gpfs02', fg: 2 },
    { nsd: 'tb_n01', seed: 0x4007, size: 1024, fs: null },
  ];
  const active = after ? newN : oldN;
  const out = [];
  nodes.forEach((n, ni) => {
    const off = ni; // gpfsn2 has an extra internal disk, so numbers shift by 1
    const disks = [mkDisk({ name: 'hdisk0', fam: 'sas', size: 286102, pvid: '00f6db0a0000' + (ni + 1) + '000' })];
    if (ni === 1) disks.push(mkDisk({ name: 'hdisk1', fam: 'sas', size: 286102 }));
    const dev = {};
    let k = 1 + off;
    if (!after) for (const o of oldN) { disks.push(mkDisk({ name: 'hdisk' + k, fam: 'hitachi', seed: o.seed, size: o.size, vgCol: o.nsd })); dev[o.nsd] = 'hdisk' + k++; }
    if (ready || after) for (const o of newN) {
      disks.push(mkDisk({ name: 'hdisk' + k, fam: ni === 1 && !after ? 'other' : 'pure', seed: o.seed, size: o.size, vgCol: after ? o.nsd : null }));
      dev[o.nsd] = 'hdisk' + k++;
    }
    const nsds = active.map((o) => ({ name: o.nsd, fs: o.fs, servers: ['gpfsn1', 'gpfsn2'], vol: '0A0A010B' + (0x65a1b000 + o.seed).toString(16).toUpperCase(), dev: {} }));
    out.push({ n, disks, dev, nsds });
  });
  for (const x of out) for (const nsd of x.nsds) for (const y of out) nsd.dev[y.n.name] = y.dev[nsd.name];
  const fss = ['gpfs01', 'gpfs02'].map((f) => ({
    name: f, mount: '/' + f, gb: f === 'gpfs01' ? 2000 : 2048, m: f === 'gpfs01' ? 2 : 1, r: 1,
    disks: active.filter((o) => o.fs === f).map((o) => ({ name: o.nsd, fg: o.fg, desc: o.desc, kb: o.size * 1024 })),
  }));
  return out.map((x) => bundle({
    name: x.n.name, lparId: x.n.id, oslevel: '7300-02-02-2420', ip: x.n.ip,
    lslpp: ['gpfs.base:5.1.9.3', 'devices.fcp.disk.rte:7.3.2.0', 'devices.fcp.disk.Hitachi.array.mpio.rte:1.0.0.2'].concat(x.n.name === 'gpfsn1' || after ? ['devices.fcp.disk.pure.flasharray.mpio.rte:1.0.0.10'] : []),
    disks: x.disks, boot: 'hdisk0',
    vgs: [{ name: 'rootvg', pp: 256, pvs: ['hdisk0'], lvs: withPv(rootLVs(256), 'hdisk0') }],
    gpfs: { cluster: 'gpfsprod.gpfsn1', id: '7781203947711982115', nodes: out.map((y) => ({ name: y.n.name, ip: y.n.ip })), nsds: x.nsds, fss, tb: [after ? 'tb_n01' : 'tb01'] },
  })).join('\n');
}

// ===================================================================== 3. Oracle: raw LV, raw hdisk, ASM
// aixdb01: PowerMax/VMAX -> IBM FlashSystem; stage 'before' = new LUNs not yet presented.
function oracle(stage) {
  const after = /^after/.test(stage);
  const ready = stage === 'ready';
  const disks = [mkDisk({ name: 'hdisk0', fam: 'sas', size: 572204, pvid: '00f6db0a99990001' })];
  const raw = [], links = [], asm = [];
  const rawLvs = [['lv_sys01', 80], ['lv_undo01', 160], ['lv_temp01', 160], ['lv_data01', 600], ['lv_data02', 400]];
  const lvLink = { lv_sys01: 'system01.dbf', lv_undo01: 'undotbs01.dbf', lv_temp01: 'temp01.dbf', lv_data01: 'users01.dbf', lv_data02: 'erpdata01.dbf' };
  rawLvs.forEach(([n], i) => { raw.push({ path: '/dev/r' + n, owner: 'oracle', group: 'dba', major: 45, minor: i + 1 }); links.push({ path: '/oradata/ORCL/' + lvLink[n], target: '/dev/r' + n }); });
  let ov, redo, data, fra;
  if (!after) {
    disks.push(mkDisk({ name: 'hdisk1', fam: 'emc', seed: 0x5101, size: 102400, pvid: '00f6db0a99990011' }), mkDisk({ name: 'hdisk2', fam: 'emc', seed: 0x5102, size: 102400, pvid: '00f6db0a99990012' }));
    disks.push(mkDisk({ name: 'hdisk3', fam: 'emc', seed: 0x5103, size: 20480 }), mkDisk({ name: 'hdisk4', fam: 'emc', seed: 0x5104, size: 20480 }));
    for (let i = 1; i <= 4; i++) disks.push(mkDisk({ name: 'asm_data0' + i, fam: 'emc', seed: 0x5110 + i, size: 51200 }));
    disks.push(mkDisk({ name: 'asm_fra01', fam: 'emc', seed: 0x5120, size: 102400 }));
    ov = ['hdisk1', 'hdisk2']; redo = ['hdisk3', 'hdisk4']; data = [1, 2, 3, 4].map((i) => 'asm_data0' + i); fra = ['asm_fra01'];
    if (ready) {
      [['hdisk10', 0x6101, 102400], ['hdisk11', 0x6102, 102400], ['hdisk12', 0x6103, 20480], ['hdisk13', 0x6104, 20480], ['hdisk14', 0x6111, 51200], ['hdisk15', 0x6112, 51200], ['hdisk16', 0x6113, 51200], ['hdisk17', 0x6114, 51200], ['hdisk18', 0x6120, 102400]]
        .forEach(([n, s, z]) => disks.push(mkDisk({ name: n, fam: 'svc', seed: s, size: z })));
    }
  } else {
    disks.push(mkDisk({ name: 'hdisk10', fam: 'svc', seed: 0x6101, size: 102400, pvid: '00f6db0a99990021' }), mkDisk({ name: 'hdisk11', fam: 'svc', seed: 0x6102, size: 102400, pvid: '00f6db0a99990022' }));
    disks.push(mkDisk({ name: 'hdisk12', fam: 'svc', seed: 0x6103, size: 20480 }), mkDisk({ name: 'hdisk13', fam: 'svc', seed: 0x6104, size: 20480 }));
    for (let i = 5; i <= 8; i++) disks.push(mkDisk({ name: 'asm_data0' + i, fam: 'svc', seed: 0x6111 + i - 5, size: 51200 }));
    disks.push(mkDisk({ name: 'asm_fra02', fam: 'svc', seed: 0x6120, size: 102400 }));
    ov = ['hdisk10', 'hdisk11']; redo = ['hdisk12', 'hdisk13']; data = [5, 6, 7, 8].map((i) => 'asm_data0' + i); fra = ['asm_fra02'];
  }
  redo.forEach((d, i) => { raw.push({ path: '/dev/r' + d, owner: 'oracle', group: 'dba', major: 18, minor: +d.replace(/\D/g, '') }); links.push({ path: '/oradata/ORCL/redo0' + (i + 1) + '.log', target: '/dev/r' + d }); });
  data.forEach((d, i) => { raw.push({ path: '/dev/r' + d, owner: 'grid', group: 'asmadmin', major: 18, minor: 20 + i }); asm.push({ dg: 'DATA', name: 'DATA_000' + (after ? i + 4 : i), path: '/dev/r' + d, mb: 51200 }); });
  fra.forEach((d, i) => { raw.push({ path: '/dev/r' + d, owner: 'grid', group: 'asmadmin', major: 18, minor: 30 + i }); asm.push({ dg: 'FRA', name: 'FRA_000' + (after ? 1 : 0), path: '/dev/r' + d, mb: 102400 }); });
  if (after && stage === 'after-bad') {
    // rebalance not finished: old DATA_0000 still MEMBER, redo02 link still on the old disk
    disks.push(mkDisk({ name: 'asm_data01', fam: 'emc', seed: 0x5111, size: 51200 }), mkDisk({ name: 'hdisk4', fam: 'emc', seed: 0x5104, size: 20480 }));
    raw.push({ path: '/dev/rasm_data01', owner: 'grid', group: 'asmadmin', major: 18, minor: 40 }, { path: '/dev/rhdisk4', owner: 'oracle', group: 'dba', major: 18, minor: 4 });
    asm.push({ dg: 'DATA', name: 'DATA_0000', path: '/dev/rasm_data01', mb: 51200 });
    links.find((l) => l.path === '/oradata/ORCL/redo02.log').target = '/dev/rhdisk4';
  }
  return bundle({
    name: 'aixdb01', lparId: 21, oslevel: '7200-05-07-2346', ip: '10.30.1.31',
    lslpp: ['devices.fcp.disk.rte:7.2.5.200', 'EMC.Symmetrix.fcp.MPIO.rte:6.2.0.2'],
    disks, boot: 'hdisk0',
    vgs: [
      { name: 'rootvg', pp: 256, pvs: ['hdisk0'], lvs: withPv(rootLVs(256), 'hdisk0') },
      { name: 'oravg', pp: 128, pvs: ov, lvs: rawLvs.map(([n, l], i) => ({ name: n, type: 'raw', lps: l, pvs: [ov[i % 2]], uid: 201, gid: 202, perm: 432, dslvz: true })) },
    ],
    oracle: {
      pmon: [{ user: 'grid', proc: 'asm_pmon_+ASM' }, { user: 'oracle', proc: 'ora_pmon_ORCL' }, { user: 'oracle', proc: 'ora_pmon_ERP' }],
      oratab: ['+ASM:/u01/app/19.0.0/grid:N', 'ORCL:/u01/app/oracle/product/19.0.0/dbhome_1:Y', 'ERP:/u01/app/oracle/product/19.0.0/dbhome_1:Y'],
      raw, links, asm,
    },
  });
}

// ===================================================================== 4. PowerHA 2-node, shared ECVG + CAA repository
// IBM V7000 -> IBM FlashSystem 9500 (same family: 2145)
function powerha(stage) {
  const after = /^after/.test(stage);
  const ready = stage === 'ready';
  const nodes = ['hanode1', 'hanode2'];
  return nodes.map((nn, ni) => {
    const disks = [mkDisk({ name: 'hdisk0', fam: 'sas', size: 286102, pvid: '00f6db0a5a5a000' + (ni + 1) })];
    if (ni === 1) disks.push(mkDisk({ name: 'hdisk4', fam: 'sas', size: 286102 }));
    const nb = ni === 1 ? 5 : 4; // new disk numbering differs between nodes
    let rep, app;
    if (!after) {
      disks.push(mkDisk({ name: 'hdisk1', fam: 'svc', seed: 0x7001, size: 2048, pvid: '00f6db0acaa00001', vgCol: 'caavg_private' }));
      disks.push(mkDisk({ name: 'hdisk2', fam: 'svc', seed: 0x7002, size: 307200, pvid: '00f6db0aa9900002', vgState: 'concurrent' }));
      disks.push(mkDisk({ name: 'hdisk3', fam: 'svc', seed: 0x7003, size: 307200, pvid: '00f6db0aa9900003', vgState: 'concurrent' }));
      rep = 'hdisk1'; app = ['hdisk2', 'hdisk3'];
    }
    if (ready || after) {
      disks.push(mkDisk({ name: 'hdisk' + nb, fam: 'svc', seed: 0x7101, size: 307200, reserve: after ? 'no_reserve' : 'single_path', pvid: after ? '00f6db0aa9910001' : null, vgState: after ? 'concurrent' : undefined }));
      disks.push(mkDisk({ name: 'hdisk' + (nb + 1), fam: 'svc', seed: 0x7102, size: 307200, reserve: after ? 'no_reserve' : 'single_path', pvid: after ? '00f6db0aa9910002' : null, vgState: after ? 'concurrent' : undefined }));
      disks.push(mkDisk({ name: 'hdisk' + (nb + 2), fam: 'svc', seed: 0x7103, size: 2048, reserve: after ? 'no_reserve' : 'single_path', pvid: after ? '00f6db0acaa00009' : null, vgCol: after ? 'caavg_private' : null }));
      if (after) { rep = 'hdisk' + (nb + 2); app = ['hdisk' + nb, 'hdisk' + (nb + 1)]; }
    }
    if (rep) { const d = disks.find((x) => x.name === rep); d.vgState = 'active'; }
    const repD = disks.find((x) => x.name === rep);
    return bundle({
      name: nn, lparId: 5 + ni, oslevel: '7200-05-06-2320', ip: '10.40.1.' + (41 + ni),
      lslpp: ['cluster.es.server.rte:7.2.7.2', 'devices.fcp.disk.rte:7.2.5.200'],
      disks, boot: 'hdisk0',
      vgs: [
        { name: 'rootvg', pp: 256, pvs: ['hdisk0'], lvs: withPv(rootLVs(256), 'hdisk0') },
        { name: 'appvg', pp: 256, pvs: app, active: ni === 0, concurrent: true, vgState: 'concurrent', quorum: 'Disabled', lvs: [
          { name: 'apploglv', type: 'jfs2log', lps: 1, pvs: [app[0]] },
          { name: 'applv01', type: 'jfs2', lps: 1200, mount: '/app', pvs: [app[0]] },
          { name: 'applv02', type: 'jfs2', lps: 1000, mount: '/appdata', pvs: [app[1]] }] },
      ],
      ha: { cluster: 'hacl01', nodes, rep, repPvid: repD.pvid, repUid: repD.uid, rgs: [{ name: 'app_rg', nodes, online: 'hanode1', vgs: ['appvg'], svc: 'appsvc', app: 'app_ctl' }] },
    });
  }).join('\n');
}

// ===================================================================== 5. dual VIOS + vSCSI client + NPIV client
// PowerMax/VMAX -> Pure. vios2 boots from SAN (EMC).
function vios(stage) {
  const after = /^after/.test(stage);
  const emc = (s) => ident('emc', s).uid, pure = (s) => ident('pure', s).uid;
  const v = [];
  // ---- vios1
  {
    const disks = [mkDisk({ name: 'hdisk0', fam: 'sas', size: 286102, pvid: '00f6db0a01010001' }), mkDisk({ name: 'hdisk1', fam: 'sas', size: 286102 })];
    let vt;
    if (!after) {
      disks.push(mkDisk({ name: 'hdisk2', fam: 'emc', seed: 0x8001, size: 61440, pvid: '00f6db0a10100001', reserve: 'no_reserve' }));
      disks.push(mkDisk({ name: 'hdisk3', fam: 'emc', seed: 0x8002, size: 153600, pvid: '00f6db0a10100002', reserve: 'no_reserve' }));
      vt = [{ vtd: 'vtd_l10_rvg', lun: '8100000000000000', backing: 'hdisk2' }, { vtd: 'vtd_l10_data', lun: '8200000000000000', backing: 'hdisk3' }];
    }
    disks.push(mkDisk({ name: 'hdisk4', fam: 'pure', seed: 0x9001, size: 61440, pvid: after ? '00f6db0a10100011' : null }));
    disks.push(mkDisk({ name: 'hdisk5', fam: 'pure', seed: 0x9002, size: 153600, pvid: after ? '00f6db0a10100012' : null }));
    if (after) vt = [{ vtd: 'n_vtd_l10_rvg', lun: '8300000000000000', backing: 'hdisk4' }, { vtd: 'n_vtd_l10_data', lun: '8400000000000000', backing: 'hdisk5' }];
    v.push(bundle({
      name: 'vios1', role: 'vios', lparId: 1, oslevel: '7200-05-10-2420', ioslevel: '3.1.4.30', ip: '10.50.1.1',
      lslpp: ['devices.fcp.disk.rte:7.2.5.200', 'EMC.Symmetrix.fcp.MPIO.rte:6.2.0.2', 'devices.fcp.disk.pure.flasharray.mpio.rte:1.0.0.10'],
      disks, boot: 'hdisk0', vgs: [{ name: 'rootvg', pp: 256, pvs: ['hdisk0'], lvs: withPv(rootLVs(256), 'hdisk0') }],
      vios: { vhosts: [{ name: 'vhost0', slot: 11, client: 10, vtds: vt }], npiv: [{ vfchost: 'vfchost0', slot: 31, client: 11, name: 'lpar11', fc: 'fcs0', cfc: 'fcs0' }] },
    }));
  }
  // ---- vios2 (SAN boot)
  {
    const disks = [];
    let vt, rv;
    if (!after) {
      disks.push(mkDisk({ name: 'hdisk0', fam: 'emc', seed: 0x8100, size: 40960, pvid: '00f6db0a02020001' }));
      disks.push(mkDisk({ name: 'hdisk1', fam: 'emc', seed: 0x8001, size: 61440, pvid: '00f6db0a10100001', reserve: 'no_reserve' }));
      disks.push(mkDisk({ name: 'hdisk2', fam: 'emc', seed: 0x8002, size: 153600, pvid: '00f6db0a10100002', reserve: 'no_reserve' }));
      vt = [{ vtd: 'vtd_l10_rvg', lun: '8100000000000000', backing: 'hdisk1' }, { vtd: 'vtd_l10_data', lun: '8200000000000000', backing: 'hdisk2' }];
      rv = 'hdisk0';
    }
    disks.push(mkDisk({ name: 'hdisk3', fam: 'pure', seed: 0x9001, size: 61440, pvid: after ? '00f6db0a10100011' : null }));
    disks.push(mkDisk({ name: 'hdisk4', fam: 'pure', seed: 0x9002, size: 153600, pvid: after ? '00f6db0a10100012' : null }));
    disks.push(mkDisk({ name: 'hdisk5', fam: 'pure', seed: 0x9100, size: 40960, pvid: after ? '00f6db0a02020011' : null }));
    if (after) { vt = [{ vtd: 'n_vtd_l10_rvg', lun: '8300000000000000', backing: 'hdisk3' }, { vtd: 'n_vtd_l10_data', lun: '8400000000000000', backing: 'hdisk4' }]; rv = 'hdisk5'; }
    v.push(bundle({
      name: 'vios2', role: 'vios', lparId: 2, oslevel: '7200-05-10-2420', ioslevel: '3.1.4.30', ip: '10.50.1.2',
      lslpp: ['devices.fcp.disk.rte:7.2.5.200', 'EMC.Symmetrix.fcp.MPIO.rte:6.2.0.2', 'devices.fcp.disk.pure.flasharray.mpio.rte:1.0.0.10'],
      disks, boot: rv, vgs: [{ name: 'rootvg', pp: 128, pvs: [rv], lvs: withPv(rootLVs(128), rv) }],
      vios: { vhosts: [{ name: 'vhost0', slot: 21, client: 10, vtds: vt }], npiv: [{ vfchost: 'vfchost0', slot: 41, client: 11, name: 'lpar11', fc: 'fcs0', cfc: 'fcs1' }] },
    }));
  }
  // ---- lpar10: vSCSI client
  {
    const disks = after
      ? [mkDisk({ name: 'hdisk2', fam: 'vscsi', backUid: pure(0x9001), size: 61440, pvid: '00f6db0a10100011', lunHex: '8300000000000000' }),
        mkDisk({ name: 'hdisk3', fam: 'vscsi', backUid: pure(0x9002), size: 153600, pvid: '00f6db0a10100012', lunHex: '8400000000000000' })]
      : [mkDisk({ name: 'hdisk0', fam: 'vscsi', backUid: emc(0x8001), size: 61440, pvid: '00f6db0a10100001', lunHex: '8100000000000000' }),
        mkDisk({ name: 'hdisk1', fam: 'vscsi', backUid: emc(0x8002), size: 153600, pvid: '00f6db0a10100002', lunHex: '8200000000000000' })];
    const r = disks[0].name, d = disks[1].name;
    v.push(bundle({
      name: 'lpar10', lparId: 10, oslevel: '7300-02-02-2420', ip: '10.50.1.10', vscsiClient: true, disks, boot: r,
      vgs: [{ name: 'rootvg', pp: 128, pvs: [r], lvs: withPv(rootLVs(128), r) },
        { name: 'datavg', pp: 128, pvs: [d], lvs: [{ name: 'loglv01', type: 'jfs2log', lps: 1, pvs: [d] }, { name: 'datalv01', type: 'jfs2', lps: 1100, mount: '/data', pvs: [d] }] }],
    }));
  }
  // ---- lpar11: NPIV client
  {
    const disks = [];
    if (!after) disks.push(mkDisk({ name: 'hdisk0', fam: 'emc', seed: 0x8201, size: 81920, pvid: '00f6db0a11110001' }), mkDisk({ name: 'hdisk1', fam: 'emc', seed: 0x8202, size: 512000, pvid: '00f6db0a11110002' }));
    disks.push(mkDisk({ name: 'hdisk2', fam: 'pure', seed: 0x9201, size: 81920, pvid: after ? '00f6db0a11110011' : null }), mkDisk({ name: 'hdisk3', fam: 'pure', seed: 0x9202, size: 512000, pvid: after ? '00f6db0a11110012' : null }));
    const r = after ? 'hdisk2' : 'hdisk0', d = after ? 'hdisk3' : 'hdisk1';
    v.push(bundle({
      name: 'lpar11', lparId: 11, oslevel: '7300-02-02-2420', ip: '10.50.1.11', npiv: true,
      lslpp: ['devices.fcp.disk.rte:7.3.2.0', 'EMC.Symmetrix.fcp.MPIO.rte:6.2.0.2', 'devices.fcp.disk.pure.flasharray.mpio.rte:1.0.0.10'],
      disks, boot: r,
      vgs: [{ name: 'rootvg', pp: 128, pvs: [r], lvs: withPv(rootLVs(128), r) },
        { name: 'dbvg', pp: 128, pvs: [d], lvs: [{ name: 'dbloglv', type: 'jfs2log', lps: 1, pvs: [d] }, { name: 'oradatalv', type: 'jfs2', lps: 3000, mount: '/oradata', pvs: [d] }] }],
    }));
  }
  return v.join('\n');
}

// ===================================================================== 6. modelled on a real site (anonymised)
// Pure -> Pure (same model, so "unused disk = new LUN"), LPAR rootvg on vSCSI from two VIOS,
// data VGs + directly attached GPFS NSDs over NPIV, 3 tiebreaker NSDs, failure group -1, one old
// free NSD, a 4-node GPFS cluster of which only this node is collected, VIOS with empty vhosts,
// uncollected vSCSI clients, a dead disk (all paths failed) and an unused disk that has a PVID.
// stage: 'ready' (both VIOS collected) | 'ready-1vios' (only viosA collected, like the real test)
//      | 'ready-partial' (one new LUN for many same-size old LUNs → auto pair is a guess, warn)
//      | 'ready-maxdisk' (new GPFS LUNs bigger than the pool's max disk size → mmadddisk must fail)
//      | 'ready-tvg' (ready + a 1 GB test VG served by viosA only — single path before and after, like the real-host run)
function site(stage) {
  const one = stage === 'ready-1vios';
  const tvg = stage === 'ready-tvg';
  const bigNew = stage === 'ready-maxdisk';
  const partial = stage === 'ready-partial'; // only one new data LUN presented so far // new gdata LUNs (1 TB) larger than the pool's max disk size (600 GB)
  const pure = (s) => ident('pure', s).uid;
  const out = [];
  const OLD = { root: 0xB001, app1: 0xB002, app2: 0xB003, batch: 0xB004, log1: 0xB005, log2: 0xB006, sdata: 0xB007, fbak: 0xB008, nsd1: 0xB011, nsd2: 0xB012, tb1: 0xB021, tb2: 0xB022, tb3: 0xB023, pnsd: 0xB031, other3: 0xB041, other4: 0xB042 };
  // ---- VIOS pair
  for (const [vn, vid, slot] of [['viosA', 1, 43], ['viosB', 2, 44]]) {
    if (one && vn === 'viosB') continue;
    const disks = [mkDisk({ name: 'hdisk0', fam: 'sas', size: 571250, pvid: '00f1e2d3aa0' + vid + '0001' })];
    disks.push(mkDisk({ name: 'hdisk2', fam: 'pure', seed: OLD.other3, size: 102400, pvid: '00f1e2d3cc000003', reserve: 'no_reserve' }));
    disks.push(mkDisk({ name: 'hdisk4', fam: 'pure', seed: OLD.other4, size: 102400, pvid: '00f1e2d3cc000004', reserve: 'no_reserve' }));
    disks.push(mkDisk({ name: 'hdisk14', fam: 'pure', seed: OLD.root, size: 102400, pvid: '00f1e2d30000a001', reserve: 'no_reserve' }));
    // new LUN for the LPAR rootvg (same storage model)
    disks.push(mkDisk({ name: 'hdisk36', fam: 'pure', seed: 0xC001, size: 102400 }));
    // a disk with a PVID that nobody uses, and a dead disk
    disks.push(mkDisk({ name: 'hdisk40', fam: 'pure', seed: 0xC0F0, size: 51200, pvid: '00f1e2d30000a0ff' }));
    disks.push(mkDisk({ name: 'hdisk45', fam: 'pure', seed: 0xC0F1, size: 51200, pathState: ['Failed', 'Failed'] }));
    // test VG LUN and its replacement, zoned to viosA only
    if (tvg && vn === 'viosA') disks.push(mkDisk({ name: 'hdisk18', fam: 'pure', seed: 0xB051, size: 1024, reserve: 'no_reserve' }), mkDisk({ name: 'hdisk19', fam: 'pure', seed: 0xC051, size: 1024, reserve: 'no_reserve' }));
    out.push(bundle({
      name: vn, role: 'vios', lparId: vid, oslevel: '7200-05-10-2420', ioslevel: '3.1.4.21', ip: '192.0.2.' + (10 + vid),
      lslpp: ['devices.fcp.disk.rte:7.2.5.200', 'devices.fcp.disk.pure.flasharray.mpio.rte:1.0.0.10'],
      disks, boot: 'hdisk0', vgs: [{ name: 'rootvg', pp: 512, pvs: ['hdisk0'], lvs: withPv(rootLVs(512), 'hdisk0') }],
      vios: {
        vhosts: [
          { name: 'vhost0', slot: 3, client: 3, vtds: [] }, { name: 'vhost1', slot: 4, client: 4, vtds: [] },
          { name: 'vhost21', slot: 30, client: 3, vtds: [{ vtd: 'vtscsi0', lun: '8100000000000000', backing: 'hdisk2' }] },
          { name: 'vhost23', slot: 32, client: 4, vtds: [{ vtd: 'vtscsi2', lun: '8100000000000000', backing: 'hdisk4' }] },
          { name: 'vhost' + slot, slot: 60 + vid, client: 7, vtds: [{ vtd: 'vtscsi22', lun: '8100000000000000', backing: 'hdisk14' }].concat(tvg && vn === 'viosA' ? [{ vtd: 'tvg_old', lun: '8200000000000000', backing: 'hdisk18' }] : []) },
        ],
        npiv: [{ vfchost: 'vfchost0', slot: 57, client: 8, name: 'testlpar8', fc: 'fcs0', cfc: 'fcs1' }],
      },
    }));
  }
  // ---- the LPAR
  const disks = [
    mkDisk({ name: 'hdisk0', fam: 'vscsi', backUid: pure(OLD.root), size: 102400, pvid: '00f1e2d30000a001' }),
    mkDisk({ name: 'hdisk1', fam: 'vscsi', size: 30720, seed: 0x77 }),
  ];
  const sz = { app1: 102400, app2: 102400, batch: 204800, nsd1: 512000, nsd2: 512000, tb1: 1024, tb2: 1024, tb3: 1024, log1: 51200, sdata: 204800, fbak: 512000, log2: 51200, pnsd: 102400 };
  const names = ['app1', 'app2', 'batch', 'nsd1', 'nsd2', 'tb1', 'tb2', 'tb3', 'log1', 'sdata', 'fbak', 'log2', 'pnsd'];
  const pv = { app1: '00f1e2d30000a002', app2: '00f1e2d30000a003', batch: '00f1e2d30000a004', log1: '00f1e2d30000a005', sdata: '00f1e2d30000a006', fbak: '00f1e2d30000a007', log2: '00f1e2d30000a008' };
  const nsdName = { nsd1: 'NSD001', nsd2: 'NSD002', tb1: 'TIE_NSD001', tb2: 'TIE_NSD002', tb3: 'TIE_NSD003', pnsd: 'pnsd014' };
  const dev = {};
  names.forEach((k, i) => {
    const n = 'hdisk' + (i + 2);
    dev[k] = n;
    disks.push(mkDisk({ name: n, fam: 'pure', seed: OLD[k], size: sz[k], pvid: pv[k] || null, vgCol: nsdName[k] || null }));
  });
  // new LUNs, already presented (same model, no PVID)
  let k = 15;
  for (const x of names.filter((n) => n !== 'pnsd').slice(0, partial ? 1 : 99)) disks.push(mkDisk({ name: 'hdisk' + k++, fam: 'pure', seed: 0xC100 + k, size: bigNew && /^nsd/.test(x) ? 1048576 : sz[x] }));
  if (tvg) disks.push(mkDisk({ name: 'hdisk28', fam: 'vscsi', backUid: pure(0xB051), size: 1024, pvid: '00f1e2d30000a051', lunHex: '8200000000000000', paths: ['vscsi0'] }));
  const nodes = [{ name: 'oms01', ip: '192.0.2.19' }, { name: 'ftp01', ip: '192.0.2.21' }, { name: 'etcdev', ip: '192.0.2.16' }, { name: 'krx01', ip: '192.0.2.22' }];
  const nsds = Object.entries(nsdName).map(([key, nm]) => ({ name: nm, fs: /^nsd/.test(key) ? 'gdata' : null, servers: null, vol: '0A0A01AB00C0FF' + (0xA2 + names.indexOf(key)).toString(16).toUpperCase(), dev: { etcdev: dev[key] } }));
  out.push(bundle({
    name: 'etcdev', lparId: 7, oslevel: '7300-02-02-2420', ip: '192.0.2.16', vscsiClient: true,
    adapters: [{ name: 'vscsi2', desc: 'Virtual SCSI Client Adapter' }, { name: 'vscsi3', desc: 'Virtual SCSI Client Adapter' },
      { name: 'fcs0', desc: 'Virtual Fibre Channel Client Adapter', wwpn: 'C050760A1B2C0070', virtual: true }, { name: 'fcs1', desc: 'Virtual Fibre Channel Client Adapter', wwpn: 'C050760A1B2C0072', virtual: true }],
    lslpp: ['gpfs.base:5.1.9.3', 'devices.fcp.disk.rte:7.3.2.0', 'devices.fcp.disk.pure.flasharray.mpio.rte:1.0.0.10'],
    disks, boot: 'hdisk0', bootlist: ['hdisk0'],
    vgs: [
      { name: 'rootvg', pp: 128, pvs: ['hdisk0'], lvs: withPv(rootLVs(128), 'hdisk0') },
      { name: 'appvg', pp: 256, pvs: [dev.app1, dev.app2], lvs: [{ name: 'apploglv', type: 'jfs2log', lps: 1, pvs: [dev.app1] }, { name: 'applv', type: 'jfs2', lps: 700, mount: '/app', pvs: [dev.app1, dev.app2] }] },
      { name: 'batch_vg', pp: 256, pvs: [dev.batch], lvs: [{ name: 'batchlv', type: 'jfs2', lps: 600, mount: '/batch', pvs: [dev.batch] }] },
      { name: 'log_vg', pp: 128, pvs: [dev.log1, dev.log2], lvs: [{ name: 'loglv', type: 'jfs2', lps: 700, mount: '/applog', pvs: [dev.log1, dev.log2] }] },
      { name: 'sdata_vg', pp: 256, pvs: [dev.sdata], lvs: [{ name: 'sdatalv', type: 'jfs2', lps: 700, mount: '/sdata', pvs: [dev.sdata] }] },
      { name: 'file_backupvg', pp: 512, pvs: [dev.fbak], lvs: [{ name: 'fbaklv', type: 'jfs2', lps: 900, mount: '/fbackup', pvs: [dev.fbak] }] },
    ].concat(tvg ? [{ name: 'tvg', pp: 16, pvs: ['hdisk28'], lvs: [{ name: 'fslv00', type: 'jfs2', lps: 16, mount: '/tvgtest', pvs: ['hdisk28'] }] }] : []),
    gpfs: { cluster: 'GPFS.SITE', id: '10000000000000000001', nodes, nsds, tb: ['TIE_NSD001', 'TIE_NSD002', 'TIE_NSD003'],
      fss: [{ name: 'gdata', mount: '/gdata', gb: 1000, m: 1, r: 1, maxDiskGB: 600, disks: [{ name: 'NSD001', fg: -1, desc: true, kb: 512000 * 1024 }, { name: 'NSD002', fg: -1, desc: true, kb: 512000 * 1024 }] }] },
    errpt: ['DE3B8540   1128103026 P H hdisk0         PATH HAS FAILED', 'A6DF45AA   1128091026 I O RMCdaemon      The daemon is started.'],
  }));
  // rootvg disk: one path per VIOS; the viosB path is failed in the 1-VIOS variant like on the real host
  return out.join('\n');
}

const all = { lvm, gpfs, oracle, powerha, vios, site };
function specs(name, stage) {
  capture = [];
  try { all[name](stage); return capture; } finally { capture = null; }
}
module.exports = Object.assign({ specs }, all);
