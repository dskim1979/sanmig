// runsim: executes a MAKUS NEXUS AIX runbook line by line against a simulated SAN + AIX/VIOS/GPFS/ASM/PowerHA
// world, the way an operator would, and reports every command that real AIX would refuse, every
// step that would lose data or leave the system unbootable, and anything left unfinished.
//
//   const r = runsim.run(specs, { newFam: 'pure' });
//   r.issues  -> [{ level: 'error'|'warn', step, host, cmd, msg }]
//   r.before / r.after -> bundle text (as collect.sh would produce) before and after the migration
//
// The model is deliberately strict where AIX is strict (extendvg limits, reducevg on a used PV,
// rmdev on a busy device, bosboot without hd5, mkvdev on a used disk, mmdelnsd on a used NSD...).
'use strict';
const path = require('path');
const aix = require('./aixsim');
const { mkDisk, FAM } = aix;

for (const f of ['core', 'parse', 'analyze', 'plan', 'verify']) require(path.join(__dirname, '..', 'src', f + '.js'));
const S = globalThis.SANMIG;

const clone = (o) => JSON.parse(JSON.stringify(o));
const uniq = (a) => Array.from(new Set(a));
const hexn = (n, w) => n.toString(16).padStart(w, '0');
const STORAGE = '스토리지/SAN';

// ------------------------------------------------------------------ world
class World {
  constructor(specs, opts = {}) {
    this.opts = opts;
    this.luns = new Map(); // uid -> { uid, fam, seed, size, pvid, data, map:Set(host) }
    this.hosts = new Map();
    this.issues = [];
    this.seedNext = 0xA000;
    for (const sp of specs) this.addHost(sp);
    this.gpfs = null;
    this.ha = null;
    this.initClusters(specs);
  }

  // ---- building
  lunOf(d) {
    // a SAN disk is identified by its unique_id (as seen through any host)
    let L = this.luns.get(d.uid);
    if (!L) {
      L = { uid: d.uid, fam: d.fam === 'other' ? 'pure' : d.fam, seed: d.seed || 1, size: d.size, pvid: d.pvid || null, data: 'D:' + d.uid, map: new Set() };
      this.luns.set(d.uid, L);
    }
    if (d.pvid && !L.pvid) L.pvid = d.pvid;
    return L;
  }
  addHost(sp) {
    const h = {
      name: sp.name, role: sp.role || 'lpar', lparId: sp.lparId || 1, base: {}, disks: new Map(), vgs: new Map(),
      boot: sp.boot || null, bootlist: (sp.bootlist || [sp.boot]).filter(Boolean), files: new Map(),
      odm: new Set(), oracle: null, vios: null, mode: 'root', user: 'root', sql: false, pending: {},
    };
    for (const k of ['oslevel', 'ioslevel', 'ip', 'lslpp', 'model', 'serial', 'vscsiClient', 'npiv', 'sddpcm', 'adapters', 'errpt', 'date', 'lparName'])
      if (sp[k] !== undefined) h.base[k] = clone(sp[k]);
    for (const p of sp.lslpp || []) {
      if (/pure/i.test(p)) h.odm.add('pure');
      if (/sddpcm/i.test(p)) h.odm.add('sddpcm');
    }
    for (const d of sp.disks) {
      const dk = { name: d.name, attrs: { reserve: d.reserve, qd: d.qd, hcheck: d.hcheck, alg: d.alg }, status: d.status || 'Available', fam: d.fam,
        paths: clone(d.paths), pathState: d.pathState ? clone(d.pathState) : null, vgCol: d.vgCol || null,
        deadBefore: !!(d.pathState && d.pathState.every((x) => x === 'Failed')) };
      if (d.fam === 'sas' || (d.fam === 'vscsi' && !d.backUid)) { dk.local = clone(d); dk.pvid = d.pvid || null; } // vSCSI disk served by a VIOS we did not collect: leave it alone
      else if (d.fam === 'vscsi') {
        const back = [...this.luns.values()].find((L) => d.backUid && L.uid === d.backUid);
        dk.vscsi = true; dk.lun = d.backUid; dk.lunHex = d.lunHex;
        if (!back) this.luns.set(d.backUid, { uid: d.backUid, fam: 'emc', seed: 1, size: d.size, pvid: d.pvid || null, data: 'D:' + d.backUid, map: new Set() });
        else if (d.pvid && !back.pvid) back.pvid = d.pvid;
      } else { const L = this.lunOf(d); dk.lun = L.uid; dk.pvSeen = d.pvid || null; L.map.add(h.name); }
      h.disks.set(d.name, dk);
    }
    // a vscsi client disk seen before its VIOS: fix the LUN record when the VIOS is added (sizes agree anyway)
    for (const v of sp.vgs || []) {
      const vg = { name: v.name, pp: v.pp || 128, type: v.type || 'scalable', maxPPpv: v.maxPPpv || (v.type === 'big' ? 1016 : v.type === 'normal' ? 1016 : null),
        maxPV: v.maxPV || (v.type === 'big' ? 128 : v.type === 'normal' ? 32 : 1024), maxPPvg: v.maxPPvg || 32768, pvs: clone(v.pvs), concurrent: !!v.concurrent,
        active: v.active !== false, quorum: v.quorum || 'Enabled', vgState: v.vgState, stale: 0, lvs: [], _q0: v.quorum || 'Enabled' };
      for (const lv of v.lvs) {
        const pvs = lv.pvs || [v.pvs[0]];
        const copies = lv.copies || 1;
        const cp = [];
        for (let i = 0; i < copies; i++) cp.push(pvs.slice(i * pvs.length / copies, (i + 1) * pvs.length / copies));
        const o = clone(lv); delete o.pvs; delete o.copies; o.cp = cp; o.cpStale = cp.map(() => false); o._wasMirrored = cp.length > 1;
        vg.lvs.push(o);
      }
      h.vgs.set(v.name, vg);
    }
    if (sp.boot && h.disks.get(sp.boot)) h.disks.get(sp.boot).bootrec = true;
    if (sp.oracle) {
      const o = sp.oracle;
      h.oracle = { pmon: clone(o.pmon || []), oratab: clone(o.oratab || null), raw: new Map((o.raw || []).map((r) => [r.path, clone(r)])),
        links: new Map((o.links || []).map((l) => [l.path, l.target])), asm: clone(o.asm || []), votes: o.votes ? clone(o.votes) : null };
      // remember what data each Oracle file must hold at the end
      h.oracle.want = new Map();
      for (const [p, t] of h.oracle.links) { if (this.lvOf(h, t)) continue; const dk = this.devOf(h, t); if (dk) h.oracle.want.set(p, this.dataOf(dk)); }
    }
    if (sp.role === 'vios' && sp.vios) h.vios = clone(sp.vios);
    // vSCSI paths per VG before the move: a VG must keep as many VIOS paths as it had (not as many as the busiest VG)
    if (sp.vscsiClient) {
      h._vscsiPaths = {};
      const np = new Map(sp.disks.filter((d) => d.fam === 'vscsi').map((d) => [d.name, (d.paths || []).length]));
      for (const [vn, v] of h.vgs) for (const pv of v.pvs) if (np.has(pv)) h._vscsiPaths[vn] = Math.max(h._vscsiPaths[vn] || 0, np.get(pv));
    }
    this.hosts.set(h.name, h);
  }
  initClusters(specs) {
    const g = specs.find((s) => s.gpfs);
    if (g) {
      const c = clone(g.gpfs);
      const nodeHost = (n) => this.hosts.get(n);
      this.gpfs = { cluster: c.cluster, id: c.id, nodes: c.nodes, tb: c.tb, fss: new Map(), nsds: new Map() };
      for (const n of c.nsds) {
        // device names differ per node: identify the LUN on the first node that has it
        let uid = null;
        for (const [node, dev] of Object.entries(n.dev || {})) { const h = nodeHost(node); const dk = h && dev && h.disks.get(dev); if (dk && dk.lun) { uid = dk.lun; break; } }
        this.gpfs.nsds.set(n.name, { name: n.name, uid, servers: n.servers || null, vol: n.vol, fs: n.fs || null });
      }
      for (const f of c.fss) {
        // the pool's maximum disk size is fixed when the file system is created (same default as aixsim's mmdf)
        const fs = { name: f.name, mount: f.mount, gb: f.gb, m: f.m || 1, r: f.r || 1, disks: [], maxDiskGB: f.maxDiskGB || 4 * Math.ceil(Math.max(...f.disks.map((d) => d.kb)) / 1048576) };
        for (const d of f.disks) fs.disks.push({ name: d.name, fg: d.fg, desc: !!d.desc, kb: d.kb, used: Math.round(d.kb * 0.6), status: 'ready', avail: 'up' });
        this.gpfs.fss.set(f.name, fs);
      }
    }
    const a = specs.find((s) => s.ha);
    if (a) {
      const c = clone(a.ha);
      const h0 = this.hosts.get(a.name);
      this.ha = { cluster: c.cluster, nodes: c.nodes, rgs: c.rgs, rep: h0.disks.get(c.rep).lun, backup: [] };
    }
  }

  // ---- helpers
  issue(level, msg) { this.issues.push(Object.assign({ level, msg }, this.ctx)); }
  err(msg) { this.issue('error', msg); return false; }
  warn(msg) { this.issue('warn', msg); return true; }
  lvOf(h, p) { const n = String(p).replace(/^\/dev\/r?/, ''); for (const v of h.vgs.values()) for (const lv of v.lvs) if (lv.name === n) return { v, lv }; return null; }
  devOf(h, p) { // "/dev/rhdisk3" | "/dev/hdisk3" | "hdisk3" -> disk
    const n = String(p).replace(/^\/dev\//, '').replace(/^r(?=hdisk|asm_|[a-z_]+\d)/, '');
    return h.disks.get(n) || h.disks.get(String(p).replace(/^\/dev\/r?/, '')) || null;
  }
  dataOf(dk) { return dk.lun ? this.luns.get(dk.lun).data : 'LOCAL:' + dk.name; }
  pvidOf(dk) { if (!dk.lun) return dk.pvid; return dk.vscsi ? this.luns.get(dk.lun).pvid : (dk.pvSeen !== undefined ? dk.pvSeen : this.luns.get(dk.lun).pvid); }
  setPvid(dk, v) { if (dk.lun) { this.luns.get(dk.lun).pvid = v; dk.pvSeen = v; } else dk.pvid = v; }
  sizeOf(dk) { return dk.lun ? this.luns.get(dk.lun).size : dk.local.size; }
  vgOfDisk(h, name) { for (const v of h.vgs.values()) if (v.pvs.includes(name)) return v; return null; }
  pvTotal(v, dk) { const sz = this.sizeOf(dk); return Math.floor((sz - (sz > 10000 ? 128 : 32)) / v.pp); }
  pvUsed(v, pv) {
    let n = 0;
    for (const lv of v.lvs) for (const c of lv.cp) { const k = c.filter((x) => x === pv).length; if (k) n += Math.ceil(lv.lps / c.length) * k; }
    return n;
  }
  reachable(h, dk) { // can the host do I/O to this disk?
    if (!dk || dk.status !== 'Available') return false;
    if (dk.local) return true;
    if (dk.vscsi) {
      return [...this.hosts.values()].some((v) => v.vios && v.vios.vhosts.some((vh) => vh.client === h.lparId && vh.vtds.some((t) => { const b = v.disks.get(t.backing); return b && b.lun === dk.lun && this.reachable(v, b); })));
    }
    const L = this.luns.get(dk.lun);
    return !!L && L.map.has(h.name);
  }
  diskByUid(h, uid) { for (const d of h.disks.values()) if (d.lun === uid) return d; return null; }
  nextHdisk(h) { let i = 0; while (h.disks.has('hdisk' + i)) i++; return 'hdisk' + i; }
  famFor(h, L) {
    if (L.fam === 'pure' && !h.odm.has('pure')) return 'other';
    if (/-sdd$/.test(L.fam) && !h.odm.has('sddpcm')) return L.fam.replace('-sdd', '');
    return L.fam;
  }
  inUse(h, dk) { // why the device is busy (rmdev / mkvdev / rendev)
    const v = this.vgOfDisk(h, dk.name);
    if (v) return `VG ${v.name}에 속해 있음`;
    if (h.vios) for (const vh of h.vios.vhosts) for (const t of vh.vtds) if (t.backing === dk.name) return `VTD ${t.vtd}의 백엔드`;
    if (this.gpfs && dk.lun) for (const n of this.gpfs.nsds.values()) if (n.uid === dk.lun) return `GPFS NSD ${n.name}`;
    if (this.ha && dk.lun === this.ha.rep && this.ha.nodes.includes(h.name)) return 'CAA 저장소 디스크';
    if (h.oracle) for (const a of h.oracle.asm) if (a.dg && this.devOf(h, a.path) === dk) return `ASM ${a.dg}/${a.name}`;
    if (h.oracle) for (const [p, t] of h.oracle.links) if (this.devOf(h, t) === dk) return `Oracle 파일 ${p}`;
    return null;
  }

  // ---- discovery (cfgmgr / cfgdev)
  cfgmgr(h) {
    const want = [...this.luns.values()].filter((L) => L.map.has(h.name) && !this.diskByUid(h, L.uid)).sort((a, b) => a.seed - b.seed);
    for (const L of want) {
      const fam = this.famFor(h, L), f = FAM[fam] || FAM.pure;
      const name = this.nextHdisk(h);
      h.disks.set(name, { name, lun: L.uid, fam, attrs: { reserve: f.reserve, qd: f.qd, alg: f.alg }, status: 'Available', paths: ['fscsi0', 'fscsi1'], pathState: null, pvSeen: L.pvid });
    }
    // vSCSI client: one hdisk per backing LUN, one path per VIOS that maps it
    const maps = new Map();
    const vioses = [...this.hosts.values()].filter((v) => v.vios).sort((a, b) => a.name.localeCompare(b.name));
    vioses.forEach((v, vi) => {
      for (const vh of v.vios.vhosts) if (vh.client === h.lparId) for (const t of vh.vtds) {
        const b = v.disks.get(t.backing);
        if (!b || !b.lun) continue;
        const m = maps.get(b.lun) || { lunHex: t.lun, paths: [] };
        m.paths.push('vscsi' + vi);
        maps.set(b.lun, m);
      }
    });
    if (h.role !== 'vios') for (const [uid, m] of maps) {
      let dk = [...h.disks.values()].find((d) => d.vscsi && d.lun === uid);
      if (!dk) {
        const name = this.nextHdisk(h);
        dk = { name, vscsi: true, lun: uid, lunHex: m.lunHex, fam: 'vscsi', attrs: { reserve: 'no_reserve', qd: 3, hcheck: 0, alg: 'fail_over' }, status: 'Available', paths: m.paths, pathState: null };
        h.disks.set(name, dk);
      } else { dk.paths = m.paths; dk.pathState = null; }
    }
    // paths to LUNs that are gone stay as Failed until rmdev
    for (const dk of h.disks.values()) {
      if (dk.lun && !dk.vscsi && !this.luns.get(dk.lun).map.has(h.name)) dk.pathState = dk.paths.map(() => 'Failed');
      if (dk.vscsi && !maps.has(dk.lun)) dk.pathState = dk.paths.map(() => 'Failed');
    }
  }

  // ---- render back to a spec (then aixsim renders collect.sh text)
  spec(h) {
    const sp = Object.assign({ name: h.name, role: h.role, lparId: h.lparId }, clone(h.base));
    const disks = [];
    const nsdOf = (uid) => this.gpfs && [...this.gpfs.nsds.values()].find((n) => n.uid === uid);
    for (const dk of [...h.disks.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))) {
      let d;
      if (dk.local) d = Object.assign(clone(dk.local), { name: dk.name, pvid: dk.pvid });
      else if (dk.vscsi) { const L = this.luns.get(dk.lun); d = mkDisk({ name: dk.name, fam: 'vscsi', backUid: dk.lun, size: L.size, pvid: L.pvid, lunHex: dk.lunHex }); d.paths = dk.paths; d.qd = dk.attrs.qd; d.hcheck = dk.attrs.hcheck; }
      else { const L = this.luns.get(dk.lun); d = mkDisk({ name: dk.name, fam: dk.fam, seed: L.seed, size: L.size, pvid: this.pvidOf(dk) }); d.uid = L.uid; d.reserve = dk.attrs.reserve || d.reserve; d.qd = dk.attrs.qd || d.qd; if (dk.attrs.alg) d.alg = dk.attrs.alg; }
      if (dk.pathState) d.pathState = dk.pathState;
      if (dk.status) d.status = dk.status;
      const n = dk.lun && nsdOf(dk.lun);
      if (n) d.vgCol = n.name;
      if (this.ha && dk.lun === this.ha.rep && this.ha.nodes.includes(h.name)) { d.vgCol = 'caavg_private'; d.vgState = 'active'; }
      disks.push(d);
    }
    sp.disks = disks;
    sp.vgs = [...h.vgs.values()].map((v) => ({
      name: v.name, pp: v.pp, type: v.type, maxPPpv: v.maxPPpv, maxPV: v.maxPV, maxPPvg: v.maxPPvg, pvs: v.pvs.slice(), concurrent: v.concurrent || undefined,
      active: v.active, quorum: v.quorum, vgState: v.vgState, stalePP: v.stale || 0,
      lvs: v.lvs.map((lv) => { const o = clone(lv); delete o.cp; delete o.cpStale; delete o._wasMirrored; delete o._lost; o.copies = lv.cp.length; o.pvs = [].concat(...lv.cp); return o; }),
    }));
    sp.boot = h.boot;
    sp.bootlist = h.bootlist.slice();
    if (h.oracle) sp.oracle = { pmon: h.oracle.pmon, oratab: h.oracle.oratab || undefined, raw: [...h.oracle.raw.values()], links: [...h.oracle.links].map(([p, t]) => ({ path: p, target: t })), asm: h.oracle.asm, votes: h.oracle.votes || undefined };
    if (h.vios) sp.vios = clone(h.vios);
    if (this.gpfs && this.gpfs.nodes.some((n) => n.name === h.name)) {
      const g = this.gpfs;
      sp.gpfs = {
        cluster: g.cluster, id: g.id, nodes: g.nodes, tb: g.tb,
        nsds: [...g.nsds.values()].map((n) => ({ name: n.name, fs: n.fs, servers: n.servers, vol: n.vol, dev: Object.fromEntries(g.nodes.map((x) => { const hh = this.hosts.get(x.name); const dk = hh && this.diskByUid(hh, n.uid); return [x.name, dk ? dk.name : '-']; })) })),
        fss: [...g.fss.values()].map((f) => ({ name: f.name, mount: f.mount, gb: f.gb, m: f.m, r: f.r, maxDiskGB: f.maxDiskGB, disks: f.disks.map((d) => ({ name: d.name, fg: d.fg, desc: d.desc, kb: d.kb, status: d.status, avail: d.avail })) })),
      };
    }
    if (this.ha && this.ha.nodes.includes(h.name)) {
      const rep = this.diskByUid(h, this.ha.rep);
      sp.ha = { cluster: this.ha.cluster, nodes: this.ha.nodes, rgs: this.ha.rgs, rep: rep ? rep.name : '-', repPvid: this.luns.get(this.ha.rep).pvid, repUid: rep ? this.spec1(h, rep).uid : '' };
    }
    return sp;
  }
  spec1(h, dk) { const L = this.luns.get(dk.lun); return mkDisk({ name: dk.name, fam: dk.fam, seed: L.seed, size: L.size }); }
  collect() { return [...this.hosts.values()].map((h) => aix.bundle(this.spec(h))).join('\n'); }
}

// ------------------------------------------------------------------ shell-ish parsing
function stripComment(l) {
  let q = null;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(l[i - 1]))) return l.slice(0, i);
  }
  return l;
}
function splitSemis(l) {
  const out = []; let q = null, cur = '';
  for (const c of l) {
    if (q) { if (c === q) q = null; cur += c; continue; }
    if (c === '"' || c === "'") q = c;
    if (c === ';') { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
function tokens(l) {
  const out = []; let q = null, cur = '', has = false;
  for (const c of l) {
    if (q) { if (c === q) q = null; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (/\s/.test(c)) { if (has || cur) out.push(cur); cur = ''; has = false; continue; }
    cur += c;
  }
  if (has || cur) out.push(cur);
  return out;
}
const opt = (a, f) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };
const has = (a, f) => a.includes(f);
const PLACEHOLDER = /<(?!<)[^<>]*[^\s<>&0-9][^<>]*>/;

// read-only / harmless commands (still checked for missing devices where it matters)
const RO = new Set(['lsdev', 'lspv', 'lspath', 'lsmpio', 'lsattr', 'lsvg', 'lslv', 'lscfg', 'bootinfo', 'errpt', 'df', 'mount', 'lsps', 'grep', 'cat', 'ls', 'echo',
  'mmlsnsd', 'mmlsdisk', 'mmdf', 'mmlsconfig', 'mmgetstate', 'mmlsmount', 'mmhealth', 'mmlscluster', 'mmbackupconfig', 'lsmap', 'chkdev', 'lscluster', 'lssrc', 'lquerypv',
  'cksum', 'mksysb', 'savevg', 'viosbr', 'backupios', 'oslevel', 'ioslevel', 'lsnports', 'sysdumpdev', 'manage_disk_drivers', 'pcmpath', 'odmget', 'date', 'sleep', 'tail', 'head', 'wc',
  '/usr/es/sbin/cluster/utilities/clRGinfo', 'clRGinfo', 'kfod', 'crsctl']);
const PADMIN = new Set(['cfgdev', 'chkdev', 'mkvdev', 'rmvdev', 'rmdev', 'lsmap', 'lsdev', 'lspv', 'lsvg', 'extendvg', 'reducevg', 'mirrorios', 'unmirrorios', 'bootlist', 'viosbr',
  'backupios', 'oem_setup_env', 'chdev', 'lspath', 'errlog', 'shutdown', 'ioslevel', 'lsnports', 'cfgassist', 'license', 'lsfware', 'exit', 'ls', 'cat', 'echo', 'grep']);

// ------------------------------------------------------------------ executor
function run(specs, opts = {}) {
  const W = new World(specs, opts);
  const before = W.collect();
  const beforeHosts = S.parse(before);
  const log = [];
  const mkPlan = (hosts) => { const p = S.plan(S.analyze(hosts, opts.analyze)); return (opts.mutate && opts.mutate(p)) || p; };
  let P = mkPlan(beforeHosts);
  const done = new Set();
  const key = (s) => s.host + '|' + s.title;
  let replans = 0;
  const canReplan = () => replans < 4;
  const execStep = (s) => {
    W.ctx = { step: s.no + ' ' + s.title, host: s.host };
    if (s.host === STORAGE) return storage(W, s, P);
    const h = W.hosts.get(s.host);
    const runnable = [].concat(s.cmds || []).join('\n').split('\n').some((l) => stripComment(l).trim());
    if (!h) return runnable ? W.err('런북에 없는 호스트: ' + s.host) : true;
    h.mode = /padmin/.test(s.runAs || '') ? 'padmin' : 'root';
    h.user = /grid/.test(s.runAs || '') ? 'grid' : /oracle/.test(s.runAs || '') ? 'oracle' : 'root';
    h.sql = false;
    const lines = [].concat(s.cmds || []).join('\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      // heredoc: cat > file <<'EOF' ... EOF
      const hd = /^\s*cat\s*>\s*(\S+)\s*<<\s*'?(\w+)'?\s*$/.exec(raw);
      if (hd) {
        const body = [];
        while (++i < lines.length && lines[i].trim() !== hd[2]) body.push(lines[i]);
        h.files.set(hd[1], body.join('\n'));
        log.push(`${h.name}$ cat > ${hd[1]} (${body.length} lines)`);
        continue;
      }
      if (h.sql) { sqlLine(W, h, raw, log); continue; }
      const line = stripComment(raw).trim();
      if (!line) continue;
      for (const c of splitSemis(line)) {
        W.ctx.cmd = c;
        if (PLACEHOLDER.test(c)) {
          if (canReplan()) return 'replan';
          W.err('자리표시자가 남은 명령 (실행 불가): ' + c);
          continue;
        }
        log.push(`${h.name}${h.mode === 'padmin' ? '[padmin]' : ''}$ ${c}`);
        exec(W, h, c);
      }
    }
    h.sql = false;
    return true;
  };
  for (let i = 0; i < P.steps.length; i++) {
    const s = P.steps[i];
    if (done.has(key(s))) continue;
    // new devices not known yet -> the runbook tells the operator to re-collect and regenerate:
    // run the step up to its first placeholder (usually cfgmgr), then re-collect and re-plan
    if (execStep(s) === 'replan') {
      replans++;
      log.push(`--- 재수집 후 계획 다시 만들기 (${s.no} ${s.title}) ---`);
      P = mkPlan(S.parse(W.collect()));
      i = -1;
      continue;
    }
    done.add(key(s));
  }
  // ---- final checks
  W.ctx = { step: '최종 점검', host: '', cmd: '' };
  finalChecks(W, log);
  const after = W.collect();
  const V = S.verify(beforeHosts, S.parse(after), opts.verify || {});
  return { issues: W.issues, log, before, after, plan: P, verify: V, world: W };
}

// ------------------------------------------------------------------ storage team actions
function storage(W, s, P) {
  if (/신규 LUN/.test(s.title)) {
    for (const r of P.lunReq) {
      if (r.status !== 'need') continue;
      const fam = W.opts.newFam || 'pure';
      const seed = W.seedNext++;
      const d = mkDisk({ name: 'x', fam, seed, size: r.newSize });
      const L = { uid: d.uid, fam, seed, size: r.newSize, pvid: null, data: 'D:' + d.uid, map: new Set(r.mapTo) };
      W.luns.set(L.uid, L);
    }
    return true;
  }
  if (/매핑 해제/.test(s.title)) {
    // the storage team unmaps exactly the serials the step lists ("해제: <serial>")
    const old = new Set([].concat(s.cmds).join('\n').split('\n').map((l) => (/^#\s+해제:\s+(\S+)/.exec(l) || [])[1]).filter(Boolean));
    if (!old.size) W.err('매핑 해제 단계에 해제할 LUN 목록이 없음');
    for (const L of W.luns.values()) {
      const ser = mkDisk({ name: 'x', fam: L.fam, seed: L.seed, size: 1 }).serial;
      if (ser && old.has(ser)) {
        for (const hn of L.map) {
          const h = W.hosts.get(hn);
          const dk = W.diskByUid(h, L.uid);
          const why = dk && W.inUse(h, dk);
          if (why) W.err(`${hn}:${dk.name}가 아직 사용 중인데 스토리지 매핑을 해제함 (${why})`);
        }
        L.map.clear();
        L.unmapped = true;
      }
    }
    dataCheck(W);
    return true;
  }
  return true;
}

// ------------------------------------------------------------------ data safety after every destructive action
function dataCheck(W) {
  for (const h of W.hosts.values()) {
    for (const v of h.vgs.values()) {
      if (!v.active && !v.concurrent) continue;
      for (const lv of v.lvs) {
        const good = lv.cp.filter((c, i) => !lv.cpStale[i] && c.every((pv) => W.reachable(h, h.disks.get(pv))));
        if (!good.length && !lv._lost) { lv._lost = true; W.err(`${h.name} ${v.name}/${lv.name}: 읽을 수 있는 정상 사본이 없음 → 데이터 손실`); }
      }
    }
    if (h.oracle) for (const [p, t] of h.oracle.links) {
      if (W.lvOf(h, t)) continue;
      const dk = W.devOf(h, t);
      if ((!dk || !W.reachable(h, dk)) && !h.oracle['_lost' + p]) { h.oracle['_lost' + p] = true; W.err(`${h.name} Oracle 파일 ${p} → ${t}: 장치에 접근할 수 없음`); }
    }
    if (h.oracle) for (const a of h.oracle.asm) if (a.dg) {
      const dk = W.devOf(h, a.path);
      if ((!dk || !W.reachable(h, dk)) && !a._lost) { a._lost = true; W.err(`${h.name} ASM ${a.dg}/${a.name} (${a.path}): 장치에 접근할 수 없음`); }
    }
  }
  if (W.gpfs) for (const f of W.gpfs.fss.values()) for (const d of f.disks) {
    const n = W.gpfs.nsds.get(d.name);
    const ok = n && W.gpfs.nodes.some((x) => { const h = W.hosts.get(x.name); const dk = h && W.diskByUid(h, n.uid); return dk && W.reachable(h, dk); });
    if (!ok && !d._lost && d.used > 0) { d._lost = true; W.err(`GPFS ${f.name}/${d.name}: 어느 노드에서도 접근할 수 없는데 데이터가 남아 있음`); }
  }
}

// ------------------------------------------------------------------ command dispatcher
function exec(W, h, c) {
  let a = tokens(c.replace(/\s+&\s*$/, ''));
  // drop redirections and pipelines: "cmd args | grep x", "> file 2>&1"
  const pipe = a.indexOf('|');
  if (pipe >= 0) a = a.slice(0, pipe);
  a = a.filter((t, i) => !/^\d?>/.test(t) && !(i > 0 && /^\d?>$/.test(a[i - 1])) && t !== '&');
  if (a[0] === 'nohup') a = a.slice(1);
  if (!a.length) return;
  const cmd = a[0].replace(/^\/usr\/ios\/cli\/ioscli$/, '').replace(/^\/usr\/es\/sbin\/cluster\/cspoc\//, '') || a[1];
  if (cmd === 'ksh' && /collect\.sh/.test(c)) return;
  if (cmd === 'su') { h.user = a[a.length - 1]; return; }
  if (cmd === 'exit') { if (h.mode === 'oem') h.mode = 'padmin'; else h.user = 'root'; return; }
  if (cmd === 'sqlplus') { if (h.user !== 'grid' && h.user !== 'oracle') W.warn('sqlplus를 root로 실행 (grid/oracle 사용자로 해야 함)'); h.sql = true; return; }
  if (h.mode === 'padmin') {
    if (cmd === 'oem_setup_env') { h.mode = 'oem'; return; }
    if (!PADMIN.has(cmd)) return W.err(`padmin 셸에 없는 명령: ${cmd} (oem_setup_env 후 root로 실행해야 함)`);
    return padmin(W, h, a);
  }
  if (cmd === 'oem_setup_env') return W.err('oem_setup_env는 VIOS padmin에서만 쓰는 명령');
  return root(W, h, cmd, a);
}

function needDisk(W, h, n, what) {
  const dk = h.disks.get(String(n).replace(/^\/dev\/r?/, ''));
  if (!dk) W.err(`${what || '장치'} ${n} 없음`);
  return dk;
}

// ---------------- AIX (root)
function root(W, h, cmd, a) {
  switch (cmd) {
    case 'cfgmgr': W.cfgmgr(h); return;
    case 'cfgdev': return W.err('cfgdev는 padmin 명령 (root에서는 cfgmgr)');
    case 'chdev': {
      const dk = needDisk(W, h, opt(a, '-l'));
      if (!dk) return;
      const attrs = [];
      for (let i = 0; i < a.length; i++) if (a[i] === '-a') attrs.push(a[i + 1]);
      for (const kv of attrs) {
        const [k, v] = kv.split('=');
        if (k === 'pv') {
          if (v === 'yes') { const L = dk.lun && W.luns.get(dk.lun); if (L && L.pvid) dk.pvSeen = L.pvid; else if (!W.pvidOf(dk)) W.setPvid(dk, '00c0ffee' + hexn((W.seedNext++) * 7919 % 0xffffffff, 8)); }
          else if (v === 'clear') { if (W.vgOfDisk(h, dk.name)) return W.err(`${dk.name}: VG에 속한 디스크의 PVID는 지울 수 없음`); W.setPvid(dk, null); }
        } else if (k === 'reserve_policy') {
          if (W.vgOfDisk(h, dk.name) && !has(a, '-P') && !has(a, '-U')) return W.err(`${dk.name}: 사용 중(VG)인 디스크의 reserve_policy는 -P(재부팅 후 적용) 없이 못 바꿈`);
          dk.attrs.reserve = v;
        } else if (k === 'queue_depth') {
          const n = +v;
          if (dk.vscsi && n > 256) return W.err(`${dk.name}: vSCSI queue_depth 최대 256`);
          if (W.vgOfDisk(h, dk.name) && !has(a, '-P') && !has(a, '-U')) return W.err(`${dk.name}: 사용 중(VG)인 디스크의 queue_depth는 -P 또는 -U 필요`);
          dk.attrs.qd = n;
        } else if (k === 'hcheck_interval') dk.attrs.hcheck = +v;
        else if (k === 'algorithm') dk.attrs.alg = v;
      }
      return;
    }
    case 'rmdev': {
      const n = opt(a, '-l') || opt(a, '-dl') || a[a.length - 1];
      const dk = needDisk(W, h, n);
      if (!dk) return;
      const why = W.inUse(h, dk);
      if (why) return W.err(`rmdev ${dk.name}: 장치 사용 중 (${why})`);
      h.disks.delete(dk.name);
      if (h.oracle) for (const p of [...h.oracle.raw.keys()]) if (p === '/dev/r' + dk.name) h.oracle.raw.delete(p);
      if (h.oracle) h.oracle.asm = h.oracle.asm.filter((x) => x.dg || W.devOf(h, x.path));
      h.bootlist = h.bootlist.filter((b) => b !== dk.name);
      return;
    }
    case 'rendev': {
      const dk = needDisk(W, h, opt(a, '-l'));
      const nn = opt(a, '-n');
      if (!dk) return;
      if (h.disks.has(nn)) return W.err(`rendev: ${nn} 이미 있음`);
      const why = W.inUse(h, dk);
      if (why) return W.err(`rendev ${dk.name}: 사용 중 (${why})`);
      h.disks.delete(dk.name); dk.name = nn; h.disks.set(nn, dk);
      return;
    }
    case 'chown': case 'chmod': {
      const f = a[a.length - 1];
      if (!h.oracle) return;
      const dk = W.devOf(h, f);
      if (!dk) return W.err(`${cmd}: ${f} 없음`);
      const r = h.oracle.raw.get(f) || { path: f, owner: 'root', group: 'system', major: 18, minor: 0 };
      if (cmd === 'chown') { const [u, g] = a[1].split(':'); r.owner = u; r.group = g || r.group; }
      h.oracle.raw.set(f, r);
      return;
    }
    case 'ln': {
      const [t, l] = a.filter((x) => !x.startsWith('-')).slice(1);
      if (!h.oracle) return;
      if (!W.devOf(h, t) && !W.lvOf(h, t)) return W.err(`ln: 대상 ${t} 없음`);
      h.oracle.links.set(l, t);
      return;
    }
    case 'dd': {
      const ifp = (a.find((x) => x.startsWith('if=')) || '').slice(3), ofp = (a.find((x) => x.startsWith('of=')) || '').slice(3);
      const src = W.devOf(h, ifp);
      if (!src) return W.err(`dd: 원본 ${ifp} 없음`);
      if (!ofp) { // checksum read
        const cnt = +(a.find((x) => x.startsWith('count=')) || 'count=0').slice(6);
        if (cnt && cnt < W.sizeOf(src)) W.warn(`dd 검증이 ${ifp} 앞부분 ${cnt}MB만 읽음 (디스크 ${W.sizeOf(src)}MB)`);
        return;
      }
      const dst = W.devOf(h, ofp);
      if (!dst) return W.err(`dd: 대상 ${ofp} 없음`);
      if (W.sizeOf(dst) < W.sizeOf(src)) return W.err(`dd: 대상 ${ofp}(${W.sizeOf(dst)}MB)가 원본(${W.sizeOf(src)}MB)보다 작음`);
      const why = W.inUse(h, dst);
      if (why) return W.err(`dd: 대상 ${ofp}가 사용 중 (${why}) — 덮어쓰면 데이터 손상`);
      if (W.pvidOf(dst)) W.warn(`dd: 대상 ${ofp}에 PVID가 있었음 (다른 용도로 쓰던 디스크인지 확인)`);
      W.luns.get(dst.lun).data = W.dataOf(src);
      W.setPvid(dst, W.pvidOf(src));
      return;
    }
    case 'extendvg': return extendvg(W, h, a.filter((x) => x !== '-f'));
    case 'mirrorvg': return mirrorvg(W, h, a);
    case 'syncvg': { const v = h.vgs.get(a[a.length - 1]); if (!v) return W.err('syncvg: VG 없음'); for (const lv of v.lvs) lv.cpStale = lv.cp.map(() => false); v.stale = 0; return; }
    case 'unmirrorvg': return unmirrorvg(W, h, a);
    case 'reducevg': return reducevg(W, h, a);
    case 'migratepv': return migratepv(W, h, a);
    case 'chvg': return chvg(W, h, a);
    case 'chpv': { const dk = needDisk(W, h, a[a.length - 1]); if (dk && has(a, '-c')) dk.bootrec = false; return; }
    case 'bosboot': {
      const d = String(opt(a, '-ad') || opt(a, '-d') || '').replace('/dev/', '');
      const dk = needDisk(W, h, d, 'bosboot 대상');
      if (!dk) return;
      const rv = h.vgs.get('rootvg');
      const hd5 = rv && rv.lvs.find((l) => l.type === 'boot');
      if (!rv || !rv.pvs.includes(dk.name)) return W.err(`bosboot: ${d}가 rootvg에 없음`);
      if (!hd5 || !hd5.cp.some((c) => c.includes(dk.name))) return W.err(`bosboot: ${d}에 hd5(부트 LV) 사본이 없음`);
      dk.bootrec = true;
      return;
    }
    case 'bootlist': {
      if (has(a, '-o') || has(a, '-ls')) return;
      const list = a.slice(a.indexOf('normal') + 1).filter((x) => !x.startsWith('-'));
      for (const b of list) if (!h.disks.has(b)) return W.err(`bootlist: ${b} 없음`);
      h.bootlist = list;
      return;
    }
    case 'ipl_varyon': return;
    case 'shutdown': return reboot(W, h);
    case 'installp': {
      if (has(a, '-u')) { if (a.some((x) => /sddpcm/.test(x))) { h.odm.delete('sddpcm'); h.base.sddpcm = false; h.base.lslpp = (h.base.lslpp || []).filter((x) => !/sddpcm|ibm\.mpio/.test(x)); } return; }
      h.pending.odm = true; // vendor ODM: takes effect for devices configured after this
      h.odm.add('pure');
      h.base.lslpp = uniq((h.base.lslpp || []).concat(['devices.fcp.disk.pure.flasharray.mpio.rte:1.0.0.10']));
      return;
    }
    case 'manage_disk_drivers': if (has(a, '-d')) h.pending.aixpcm = true; return;
    case 'mmcrnsd': return mmcrnsd(W, h, a);
    case 'mmadddisk': return mmadddisk(W, h, a);
    case 'mmchdisk': return mmchdisk(W, h, a);
    case 'mmrestripefs': return mmrestripefs(W, h, a);
    case 'mmdeldisk': return mmdeldisk(W, h, a);
    case 'mmdelnsd': return mmdelnsd(W, h, a);
    case 'mmchconfig': return mmchconfig(W, h, a);
    case 'clmgr': return clmgr(W, h, a);
    case 'cli_extendvg': return cspoc(W, h, (hh, x) => extendvg(W, hh, x), a);
    case 'cli_mirrorvg': return cspoc(W, h, (hh, x) => mirrorvg(W, hh, x), a);
    case 'cli_syncvg': return cspoc(W, h, (hh, x) => root(W, hh, 'syncvg', x), a);
    case 'cli_unmirrorvg': return cspoc(W, h, (hh, x) => unmirrorvg(W, hh, x), a);
    case 'cli_reducevg': return cspoc(W, h, (hh, x) => reducevg(W, hh, x), a);
    case 'cli_chvg': return cspoc(W, h, (hh, x) => chvg(W, hh, x), a);
    case 'mkvdev': case 'rmvdev': case 'mirrorios': case 'unmirrorios': return W.err(`${cmd}는 padmin 명령 (root에서는 /usr/ios/cli/ioscli ${cmd})`);
    default:
      if (RO.has(cmd) || RO.has(a[0])) return roCheck(W, h, a);
      return W.warn('시뮬레이터가 모르는 명령: ' + a.join(' '));
  }
}
function isOld(W, dk) { return !!(dk.lun && W.oldUids && W.oldUids.has(dk.lun)); }

function roCheck(W, h, a) {
  // read-only command naming a device that does not exist = operator gets an error
  const cmd = a[0];
  if (!/^(lsattr|lsmpio|lspath|lspv|lquerypv|chkdev|lscfg|bootinfo)$/.test(cmd)) return;
  for (const t of a.slice(1)) {
    const m = /^(?:\/dev\/r?)?((?:hdisk|asm_|vhost)\w*)$/.exec(t);
    if (m && !/^hdisk\*?$|\*/.test(m[1]) && !h.disks.has(m[1]) && !(h.vios && h.vios.vhosts.some((v) => v.name === m[1]))) W.warn(`${cmd}: ${m[1]} 없음`);
  }
}

// ---------------- LVM
function extendvg(W, h, a) {
  const args = a.filter((x) => !x.startsWith('-')).slice(1);
  const v = h.vgs.get(args[0]);
  if (!v) return W.err(`extendvg: VG ${args[0]} 없음`);
  for (const n of args.slice(1)) {
    const dk = needDisk(W, h, n);
    if (!dk) return;
    const o = W.vgOfDisk(h, n);
    if (o) return W.err(`extendvg: ${n}는 이미 ${o.name}에 있음`);
    if (W.inUse(h, dk)) return W.err(`extendvg: ${n} 사용 중 (${W.inUse(h, dk)})`);
    if (!W.reachable(h, dk)) return W.err(`extendvg: ${n}에 I/O 불가 (경로 없음)`);
    const pps = W.pvTotal(v, dk);
    if (v.type !== 'scalable' && v.maxPPpv && pps > v.maxPPpv) return W.err(`extendvg: 0516-1162 ${n}의 PP ${pps}개 > PV당 최대 ${v.maxPPpv} (chvg -t 필요)`);
    if (v.pvs.length + 1 > v.maxPV) return W.err(`extendvg: PV 수 한도 ${v.maxPV} 초과`);
    if (v.type === 'scalable') { const tot = v.pvs.reduce((s, p) => s + W.pvTotal(v, h.disks.get(p)), 0) + pps; if (tot > v.maxPPvg) return W.err(`extendvg: VG 전체 PP ${tot} > 최대 ${v.maxPPvg} (chvg -P 필요)`); }
    if (v.concurrent && dk.attrs.reserve && dk.attrs.reserve !== 'no_reserve') return W.err(`extendvg: 동시 접근 VG ${v.name}인데 ${n} reserve_policy=${dk.attrs.reserve}`);
    if (!W.pvidOf(dk)) W.setPvid(dk, '00c0ffee' + hexn((W.seedNext++) * 7919 % 0xffffffff, 8));
    v.pvs.push(n);
  }
}
function lvFits(W, h, v, targets, need) {
  const free = targets.map((p) => W.pvTotal(v, h.disks.get(p)) - W.pvUsed(v, p));
  return free.reduce((s, x) => s + x, 0) >= need;
}
function mirrorvg(W, h, a) {
  const args = a.filter((x) => !x.startsWith('-') && !/^\d+$/.test(x)).slice(1);
  const v = h.vgs.get(args[0]);
  if (!v) return W.err(`mirrorvg: VG ${args[0]} 없음`);
  const t = args.slice(1);
  for (const n of t) if (!v.pvs.includes(n)) return W.err(`mirrorvg: ${n}가 ${v.name}에 없음 (extendvg 먼저)`);
  const need = v.lvs.reduce((s, lv) => s + lv.lps, 0);
  if (!lvFits(W, h, v, t, need)) return W.err(`mirrorvg: ${t.join(',')}의 빈 공간이 모자람 (필요 ${need} PP)`);
  for (const lv of v.lvs) {
    if (lv.cp.length >= 3) return W.err(`mirrorvg: ${lv.name}는 이미 사본 3개`);
    if (lv.cp.some((c) => c.some((p) => t.includes(p)))) return W.err(`mirrorvg: ${lv.name}의 기존 사본이 대상 디스크에 있음 (strict 위반)`);
  }
  for (const lv of v.lvs) {
    // spread the new copy over the targets in proportion to free space (simplified: all targets)
    lv.cp.push(t.slice());
    lv.cpStale.push(has(a, '-s'));
  }
  if (has(a, '-s')) v.stale = 1;
  v.quorum = 'Disabled';
}
function unmirrorvg(W, h, a) {
  const args = a.filter((x) => !x.startsWith('-')).slice(1);
  const v = h.vgs.get(args[0]);
  if (!v) return W.err(`unmirrorvg: VG ${args[0]} 없음`);
  const t = args.slice(1);
  for (const lv of v.lvs) {
    const i = lv.cp.findIndex((c) => c.every((p) => t.includes(p)));
    if (i < 0) continue;
    if (lv.cp.length === 1) return W.err(`unmirrorvg: ${lv.name}는 사본이 하나뿐 (미러 안 됨)`);
    const rest = lv.cpStale.filter((s, j) => j !== i);
    if (rest.every(Boolean)) return W.err(`unmirrorvg: ${lv.name}의 남는 사본이 아직 동기화 안 됨 (STALE) — syncvg 완료 후 실행`);
    lv.cp.splice(i, 1); lv.cpStale.splice(i, 1);
    if (lv.type === 'boot') for (const p of t) { const dk = h.disks.get(p); if (dk) dk.bootrec = false; }
  }
}
function reducevg(W, h, a) {
  const args = a.filter((x) => !x.startsWith('-')).slice(1);
  const v = h.vgs.get(args[0]);
  if (!v) return W.err(`reducevg: VG ${args[0]} 없음`);
  for (const n of args.slice(1)) {
    if (!v.pvs.includes(n)) return W.err(`reducevg: ${n}가 ${v.name}에 없음`);
    const used = v.lvs.filter((lv) => lv.cp.some((c) => c.includes(n)));
    if (used.length && !has(a, '-d')) return W.err(`reducevg: 0516-016 ${n}에 LV가 남아 있음 (${used.map((l) => l.name).join(', ')})`);
    v.pvs = v.pvs.filter((p) => p !== n);
  }
  if (!v.pvs.length) h.vgs.delete(v.name);
}
function migratepv(W, h, a) {
  const args = a.filter((x) => !x.startsWith('-'));
  const lvName = opt(a, '-l');
  const rest = args.slice(1).filter((x) => x !== lvName);
  const [src, ...dst] = rest;
  const v = W.vgOfDisk(h, src);
  if (!v) return W.err(`migratepv: ${src}가 VG에 없음`);
  for (const d of dst) if (!v.pvs.includes(d)) return W.err(`migratepv: ${d}가 ${v.name}에 없음`);
  for (const lv of v.lvs) if (!lvName || lv.name === lvName) for (const c of lv.cp) for (let i = 0; i < c.length; i++) if (c[i] === src) {
    if (lv.cp.some((o) => o !== c && o.includes(dst[0]))) return W.err(`migratepv: ${lv.name}의 다른 사본이 ${dst[0]}에 있음`);
    c[i] = dst[0];
  }
}
function chvg(W, h, a) {
  const v = h.vgs.get(a[a.length - 1]);
  if (!v) return W.err('chvg: VG 없음');
  const t = opt(a, '-t');
  if (t) {
    if (v.type === 'scalable') return W.err('chvg -t: scalable VG에는 쓸 수 없음');
    const f = +t, base = v.type === 'big' ? 128 : 32;
    if (v.pvs.length > Math.floor(base / f)) return W.err(`chvg -t ${f}: 현재 PV ${v.pvs.length}개 > 바뀐 한도 ${Math.floor(base / f)}`);
    v.maxPPpv = 1016 * f; v.maxPV = Math.floor(base / f);
  }
  if (has(a, '-Qy')) v.quorum = 'Enabled';
  if (has(a, '-Qn')) v.quorum = 'Disabled';
  const P = opt(a, '-P'); if (P) v.maxPPvg = +P * 1024;
}
function reboot(W, h) {
  if (h.pending.aixpcm) {
    for (const dk of h.disks.values()) if (/-sdd$/.test(dk.fam)) dk.fam = dk.fam.replace('-sdd', '');
    h.odm.delete('sddpcm'); h.pending.aixpcm = false;
  }
  const rv = h.vgs.get('rootvg');
  if (!rv) return;
  const hd5 = rv.lvs.find((l) => l.type === 'boot');
  const first = h.bootlist.find((b) => h.disks.has(b));
  if (!first) return W.err('재부팅: bootlist에 부팅할 디스크가 없음');
  const dk = h.disks.get(first);
  if (!dk.bootrec) return W.err(`재부팅: ${first}에 부트 레코드 없음 (bosboot 안 함)`);
  if (!hd5 || !hd5.cp.some((c) => c.includes(first))) return W.err(`재부팅: ${first}에 hd5가 없음`);
  if (!W.reachable(h, dk)) return W.err(`재부팅: ${first}에 접근 불가`);
  h.boot = first;
}

// ---------------- GPFS
function stanzas(W, h, file) {
  const t = h.files.get(file);
  if (t == null) { W.err(`스탠자 파일 ${file} 없음`); return null; }
  const out = [];
  for (const blk of t.split(/(?=%nsd:)/)) {
    if (!/%nsd:/.test(blk)) continue;
    const o = {};
    for (const m of blk.replace('%nsd:', '').matchAll(/(\w+)=(\S+)/g)) o[m[1]] = m[2];
    out.push(o);
  }
  return out;
}
function mmcrnsd(W, h, a) {
  const g = W.gpfs; if (!g) return W.err('GPFS 클러스터 없음');
  const st = stanzas(W, h, opt(a, '-F')); if (!st) return;
  for (const s of st) {
    if (!s.nsd || !s.device) return W.err('스탠자에 nsd=/device= 없음');
    if (g.nsds.has(s.nsd)) return W.err(`mmcrnsd: NSD ${s.nsd} 이미 있음`);
    const servers = s.servers ? s.servers.split(',') : null;
    const first = W.hosts.get(servers ? servers[0] : h.name);
    const dk = first && W.devOf(first, s.device);
    if (!dk) return W.err(`mmcrnsd: ${servers ? servers[0] : h.name}에 ${s.device} 없음 (device=는 첫 번째 NSD 서버 기준 이름)`);
    if (W.inUse(first, dk)) return W.err(`mmcrnsd: ${s.device} 사용 중 (${W.inUse(first, dk)})`);
    for (const n of g.nodes) {
      const hh = W.hosts.get(n.name); if (!hh) continue;
      const d2 = W.diskByUid(hh, dk.lun);
      if (servers && servers.includes(n.name) && !d2) return W.err(`mmcrnsd: NSD 서버 ${n.name}에서 ${s.nsd}용 LUN이 안 보임`);
      if (d2 && d2.attrs.reserve && d2.attrs.reserve !== 'no_reserve') W.err(`mmcrnsd: ${n.name}:${d2.name} reserve_policy=${d2.attrs.reserve} — 공유 디스크는 no_reserve여야 다른 노드 I/O가 막히지 않음`);
      if (d2 && d2.fam === 'other') W.warn(`mmcrnsd: ${n.name}:${d2.name}가 벤더 ODM 없이 "Other FC" 디스크로 잡혀 있음`);
    }
    g.nsds.set(s.nsd, { name: s.nsd, uid: dk.lun, servers, vol: '0A0A010C' + hexn(W.seedNext++, 8).toUpperCase(), fs: null, fg: s.failureGroup, usage: s.usage, pool: s.pool });
  }
}
function mmadddisk(W, h, a) {
  const g = W.gpfs; const f = g && g.fss.get(a[1]);
  if (!f) return W.err(`mmadddisk: 파일시스템 ${a[1]} 없음`);
  const st = stanzas(W, h, opt(a, '-F')); if (!st) return;
  for (const s of st) {
    const n = g.nsds.get(s.nsd);
    if (!n) return W.err(`mmadddisk: NSD ${s.nsd} 없음 (mmcrnsd 먼저)`);
    if (n.fs) return W.err(`mmadddisk: NSD ${s.nsd}는 이미 ${n.fs}에 있음`);
    if (g.tb.includes(s.nsd)) W.warn(`mmadddisk: tiebreaker NSD ${s.nsd}를 파일시스템에 넣음`);
    const sz = W.luns.get(n.uid).size * 1024;
    if (f.maxDiskGB && sz > f.maxDiskGB * 1048576) return W.err(`mmadddisk: ${s.nsd} (${Math.round(sz / 1048576)} GB)가 pool 최대 디스크 크기 ${f.maxDiskGB} GB보다 큼 (6027-1938)`);
    n.fs = f.name;
    f.disks.push({ name: s.nsd, fg: +(s.failureGroup || -1), desc: false, kb: sz, used: 0, status: 'ready', avail: 'up' });
  }
}
function fsList(x) { return String(x || '').split(';').map((s) => s.trim()).filter(Boolean); }
function mmchdisk(W, h, a) {
  const f = W.gpfs && W.gpfs.fss.get(a[1]);
  if (!f) return W.err(`mmchdisk: 파일시스템 ${a[1]} 없음`);
  const op = a[2];
  for (const n of fsList(opt(a, '-d'))) {
    const d = f.disks.find((x) => x.name === n);
    if (!d) return W.err(`mmchdisk: ${n}가 ${f.name}에 없음`);
    if (op === 'empty') d.status = 'to be emptied';
    else if (op === 'suspend') d.status = 'suspended';
    else if (op === 'resume') d.status = 'ready';
  }
}
function gpfsMove(W, f, from) {
  // move data off `from` to the remaining ready disks, keeping replicas in distinct failure groups
  const keep = f.disks.filter((d) => !from.includes(d) && d.status === 'ready');
  const need = from.reduce((s, d) => s + d.used, 0);
  const free = keep.reduce((s, d) => s + d.kb - d.used, 0);
  if (need > free) return W.err(`GPFS ${f.name}: 옮길 데이터 ${Math.round(need / 1048576)}GB > 남은 디스크 빈 공간 ${Math.round(free / 1048576)}GB`);
  const fgs = uniq(keep.map((d) => d.fg));
  const rep = Math.max(f.m, f.r);
  if (fgs.length < rep) return W.err(`GPFS ${f.name}: 복제 ${rep}개를 지키려면 장애 그룹 ${rep}개 이상 필요한데 남는 디스크의 장애 그룹은 ${fgs.join(',') || '없음'}`);
  let left = need;
  for (const d of keep) { const x = Math.min(d.kb - d.used, Math.ceil(need * (d.kb - d.used) / free)); d.used += Math.min(x, left); left -= Math.min(x, left); }
  for (const d of from) d.used = 0;
  if (from.some((d) => d.desc)) { from.forEach((d) => (d.desc = false)); const byFg = new Map(); for (const d of keep) if (!byFg.has(d.fg)) byFg.set(d.fg, d); [...byFg.values()].slice(0, 3).forEach((d) => (d.desc = true)); }
  return true;
}
function mmrestripefs(W, h, a) {
  const f = W.gpfs && W.gpfs.fss.get(a[1]);
  if (!f) return W.err(`mmrestripefs: 파일시스템 ${a[1]} 없음`);
  if (has(a, '-r') || has(a, '-m')) {
    const em = f.disks.filter((d) => d.status === 'to be emptied' || d.status === 'suspended');
    if (em.length) { if (gpfsMove(W, f, em)) em.forEach((d) => (d.status = 'emptied')); }
  }
}
function mmdeldisk(W, h, a) {
  const f = W.gpfs && W.gpfs.fss.get(a[1]);
  if (!f) return W.err(`mmdeldisk: 파일시스템 ${a[1]} 없음`);
  const names = fsList(a[2]);
  const ds = names.map((n) => f.disks.find((x) => x.name === n));
  if (ds.some((d) => !d)) return W.err(`mmdeldisk: ${names.filter((n, i) => !ds[i]).join(',')}가 ${f.name}에 없음`);
  if (ds.some((d) => d.used > 0)) { if (!gpfsMove(W, f, ds)) return; }
  else if (!gpfsMove(W, f, ds)) return;
  f.disks = f.disks.filter((d) => !ds.includes(d));
  for (const n of names) W.gpfs.nsds.get(n).fs = null;
}
function mmdelnsd(W, h, a) {
  const g = W.gpfs;
  for (const n of fsList(a[1])) {
    const x = g.nsds.get(n);
    if (!x) return W.err(`mmdelnsd: ${n} 없음`);
    if (x.fs) return W.err(`mmdelnsd: ${n}는 아직 ${x.fs}에 속함 (mmdeldisk 먼저)`);
    if (g.tb.includes(n)) return W.err(`mmdelnsd: ${n}는 tiebreaker로 쓰는 중 (mmchconfig tiebreakerDisks 먼저)`);
    g.nsds.delete(n);
  }
}
function mmchconfig(W, h, a) {
  const kv = a.slice(1).join(' ');
  const m = /tiebreakerDisks=(\S+)/.exec(kv);
  if (!m) return;
  const list = fsList(m[1].replace(/"/g, ''));
  if (!(list.length === 1 || list.length === 3)) W.warn(`tiebreakerDisks는 1개 또는 3개 권장 (지금 ${list.length}개)`);
  for (const n of list) if (!W.gpfs.nsds.has(n)) return W.err(`mmchconfig: tiebreaker NSD ${n} 없음 (mmcrnsd 먼저)`);
  W.gpfs.tb = list;
}

// ---------------- PowerHA
function cspoc(W, h, fn, a) {
  // C-SPOC: run the LVM operation on every cluster node, translating disk names by LUN
  const args = a.slice(1);
  if (!W.ha) return W.err('PowerHA 클러스터 없음');
  for (const nn of W.ha.nodes) {
    const hh = W.hosts.get(nn); if (!hh) continue;
    const x = args.map((t) => { const dk = h.disks.get(t); if (!dk || !dk.lun) return t; const d2 = W.diskByUid(hh, dk.lun); if (!d2) { W.err(`C-SPOC: ${nn}에서 ${t}(같은 LUN)가 안 보임`); return t; } return d2.name; });
    if (hh !== h) for (const t of args) { const dk = h.disks.get(t); const d2 = dk && dk.lun && W.diskByUid(hh, dk.lun); if (d2 && !W.pvidOf(d2)) W.err(`C-SPOC: ${nn}:${d2.name}에 PVID 없음`); }
    const v = hh.vgs.get(x[x.findIndex((t) => !t.startsWith('-') && !/^\d+$/.test(t))]);
    if (!v) continue;
    fn(hh, [a[0]].concat(x));
  }
}
function clmgr(W, h, a) {
  const [verb, obj, ...rest] = a.slice(1);
  if (verb === 'query' || verb === 'verify' || verb === 'sync' || verb === 'view' || obj === 'snapshot') return;
  if (obj !== 'repository') return W.warn('시뮬레이터가 모르는 clmgr 명령: ' + a.join(' '));
  const dk = needDisk(W, h, rest[0]);
  if (!dk) return;
  for (const nn of W.ha.nodes) {
    const hh = W.hosts.get(nn); const d2 = hh && W.diskByUid(hh, dk.lun);
    if (!d2) return W.err(`clmgr ${verb} repository: ${nn}에서 ${rest[0]}(같은 LUN)가 안 보임`);
    if (W.vgOfDisk(hh, d2.name)) return W.err(`clmgr: ${nn}:${d2.name}가 VG에 속함`);
    if (d2.attrs.reserve && d2.attrs.reserve !== 'no_reserve') W.warn(`clmgr: ${nn}:${d2.name} reserve_policy=${d2.attrs.reserve}`);
  }
  if (W.sizeOf(dk) < 512) return W.err('CAA 저장소 디스크는 512MB 이상');
  if (verb === 'add') { W.ha.backup.push(dk.lun); return; }
  if (verb === 'replace') {
    if (!W.ha.backup.includes(dk.lun)) W.warn('clmgr replace repository: 백업 저장소로 먼저 add 하지 않음');
    W.ha.backup = W.ha.backup.filter((u) => u !== dk.lun);
    W.ha.rep = dk.lun;
  }
}

// ---------------- VIOS padmin
function padmin(W, h, a) {
  const cmd = a[0];
  switch (cmd) {
    case 'cfgdev': return W.cfgmgr(h);
    case 'mkvdev': {
      const n = opt(a, '-vdev'), vh = opt(a, '-vadapter'), dev = opt(a, '-dev');
      const dk = needDisk(W, h, n); if (!dk) return;
      const vhost = h.vios.vhosts.find((x) => x.name === vh);
      if (!vhost) return W.err(`mkvdev: ${vh} 없음`);
      const why = W.inUse(h, dk);
      if (why) return W.err(`mkvdev: ${n} 사용 중 (${why})`);
      if (dev && h.vios.vhosts.some((x) => x.vtds.some((t) => t.vtd === dev))) return W.err(`mkvdev: VTD 이름 ${dev} 중복`);
      // dual VIOS: the same LUN mapped by another VIOS needs no_reserve on both
      for (const o of W.hosts.values()) if (o !== h && o.vios) {
        const d2 = W.diskByUid(o, dk.lun);
        if (d2 && o.vios.vhosts.some((x) => x.vtds.some((t) => t.backing === d2.name)) || d2) {
          if (dk.attrs.reserve !== 'no_reserve') W.err(`mkvdev: ${h.name}:${n} reserve_policy=${dk.attrs.reserve} — 듀얼 VIOS 공유 LUN은 no_reserve여야 함`);
        }
      }
      const used = vhost.vtds.map((t) => parseInt(t.lun.slice(0, 2), 16));
      let l = 0x81; while (used.includes(l)) l++;
      vhost.vtds.push({ vtd: dev || 'vtscsi' + h.vios.vhosts.reduce((s, x) => s + x.vtds.length, 0), lun: l.toString(16) + '00000000000000', backing: n });
      return;
    }
    case 'rmvdev': {
      const v = opt(a, '-vtd');
      for (const vh of h.vios.vhosts) {
        const i = vh.vtds.findIndex((t) => t.vtd === v);
        if (i < 0) continue;
        const b = h.disks.get(vh.vtds[i].backing);
        const cl = [...W.hosts.values()].find((x) => x.lparId === vh.client && !x.vios);
        if (cl && b) {
          const cd = [...cl.disks.values()].find((d) => d.vscsi && d.lun === b.lun);
          if (cd && W.vgOfDisk(cl, cd.name)) {
            const others = [...W.hosts.values()].filter((o) => o !== h && o.vios && o.vios.vhosts.some((x) => x.client === vh.client && x.vtds.some((t) => { const bb = o.disks.get(t.backing); return bb && bb.lun === b.lun; })));
            if (!others.length) W.err(`rmvdev ${v}: 클라이언트 ${cl.name}:${cd.name}가 아직 VG ${W.vgOfDisk(cl, cd.name).name}에서 사용 중 (마지막 경로)`);
            else W.err(`rmvdev ${v}: 클라이언트 ${cl.name}:${cd.name}가 아직 VG ${W.vgOfDisk(cl, cd.name).name}에서 사용 중 — 경로가 끊김 (클라이언트에서 먼저 정리해야 함)`);
          }
        }
        vh.vtds.splice(i, 1);
        dataCheck(W);
        return;
      }
      return W.err(`rmvdev: VTD ${v} 없음`);
    }
    case 'rmdev': {
      if (has(a, '-dl') || has(a, '-l')) return W.err('padmin의 rmdev는 -dev 형식 (rmdev -dev hdiskN)');
      return root(W, h, 'rmdev', ['rmdev', '-dl', opt(a, '-dev')]);
    }
    case 'extendvg': return extendvg(W, h, a.filter((x) => x !== '-f'));
    case 'reducevg': return reducevg(W, h, a);
    case 'mirrorios': {
      const t = a.slice(1).filter((x) => !x.startsWith('-'));
      mirrorvg(W, h, ['mirrorvg', 'rootvg'].concat(t));
      for (const n of t) { const dk = h.disks.get(n); if (dk) dk.bootrec = true; }
      h.bootlist = uniq(h.bootlist.concat(t));
      if (!has(a, '-defer')) reboot(W, h);
      return;
    }
    case 'unmirrorios': return unmirrorvg(W, h, ['unmirrorvg', 'rootvg'].concat(a.slice(1).filter((x) => !x.startsWith('-'))));
    case 'bootlist': {
      if (has(a, '-ls') || has(a, '-o')) return;
      if (has(a, '-m')) return W.err('padmin bootlist는 -mode 사용');
      return root(W, h, 'bootlist', ['bootlist', '-m', 'normal'].concat(a.slice(a.indexOf('normal') + 1)));
    }
    case 'chdev': {
      const n = opt(a, '-dev'); const attrs = [];
      for (let i = 0; i < a.length; i++) if (a[i] === '-attr') attrs.push('-a', a[i + 1]);
      return root(W, h, 'chdev', ['chdev', '-l', n].concat(attrs, has(a, '-perm') ? ['-P'] : []));
    }
    case 'shutdown': return has(a, '-restart') ? reboot(W, h) : W.err('VIOS 종료(shutdown) — 재시작은 shutdown -restart');
    default: return roCheck(W, h, a);
  }
}

// ---------------- Oracle sqlplus (lines after `sqlplus / as sysasm`)
function sqlLine(W, h, raw, log) {
  h.sqlBuf = (h.sqlBuf || '') + ' ' + raw.trim();
  if (!/;\s*$/.test(raw)) return;
  const q = h.sqlBuf.trim(); h.sqlBuf = '';
  log.push(`${h.name}SQL> ${q}`);
  W.ctx.cmd = q;
  const m = /^ALTER\s+DISKGROUP\s+(\w+)\s+(.*?)\s*;$/i.exec(q);
  if (!m) return;
  if (h.user !== 'grid') W.warn('ASM 명령은 grid 사용자(sysasm)로 실행해야 함');
  const dg = m[1].toUpperCase(), body = m[2];
  const add = /ADD\s+DISK\s+(.*?)(?=\s+DROP\s+DISK|\s+REBALANCE|$)/i.exec(body);
  const drop = /DROP\s+DISK\s+(.*?)(?=\s+ADD\s+DISK|\s+REBALANCE|$)/i.exec(body);
  const o = h.oracle;
  const members = o.asm.filter((x) => x.dg === dg);
  if (!members.length) return W.err(`ASM 디스크 그룹 ${dg} 없음`);
  const adds = [];
  if (add) for (const part of add[1].split(/,(?=\s*')/)) {
    const pm = /'([^']+)'(?:\s+NAME\s+(\w+))?/i.exec(part);
    if (!pm) continue;
    const dk = W.devOf(h, pm[1]);
    if (!dk) return W.err(`ASM ADD DISK: ${pm[1]} 없음`);
    const perm = o.raw.get(pm[1]);
    if (!perm || perm.owner !== 'grid') return W.err(`ASM ADD DISK: ${pm[1]} 소유자가 grid가 아님 (ASM이 열 수 없음)`);
    if (W.vgOfDisk(h, dk.name)) return W.err(`ASM ADD DISK: ${pm[1]}는 LVM VG에 속함`);
    if (W.pvidOf(dk)) W.warn(`ASM ADD DISK: ${pm[1]}에 PVID가 있음 (ASM이 덮어씀)`);
    if (o.asm.some((x) => x.dg && x.path === pm[1])) return W.err(`ASM ADD DISK: ${pm[1]} 이미 그룹에 있음`);
    if (pm[2] && o.asm.some((x) => x.dg && x.name === pm[2].toUpperCase())) return W.err(`ASM ADD DISK: 이름 ${pm[2]} 중복`);
    adds.push({ dg, name: (pm[2] || dg + '_' + o.asm.length).toUpperCase(), path: pm[1], mb: W.sizeOf(dk), header: 'MEMBER' });
  }
  const drops = drop ? drop[1].split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : [];
  for (const n of drops) if (!members.some((x) => x.name === n)) return W.err(`ASM DROP DISK: ${dg}에 ${n} 없음`);
  const keepMb = members.filter((x) => !drops.includes(x.name)).reduce((s, x) => s + x.mb, 0) + adds.reduce((s, x) => s + x.mb, 0);
  const usedMb = members.reduce((s, x) => s + x.mb - (x.free != null ? x.free : Math.round(x.mb * 0.3)), 0);
  if (keepMb < usedMb) return W.err(`ASM ${dg}: 남는 용량 ${keepMb}MB < 사용량 ${usedMb}MB`);
  for (const x of o.asm) if (x.dg === dg && drops.includes(x.name)) { x.dg = ''; x.name = ''; x.header = 'FORMER'; }
  o.asm.push(...adds);
  // data follows the rebalance
  for (const ad of adds) { const dk = W.devOf(h, ad.path); W.setPvid(dk, null); }
}

// ------------------------------------------------------------------ final checks
function finalChecks(W, log) {
  dataCheck(W);
  for (const h of W.hosts.values()) {
    // still on old storage?
    for (const dk of h.disks.values()) {
      if (dk.lun && W.oldUids && W.oldUids.has(dk.lun)) W.err(`${h.name}:${dk.name} 기존 LUN 장치가 남아 있음`);
      if (dk.pathState && dk.pathState.every((s) => s === 'Failed') && !dk.deadBefore) W.err(`${h.name}:${dk.name} 경로가 모두 Failed (매핑이 끊긴 장치가 남음)`);
    }
    for (const v of h.vgs.values()) {
      if (v.stale) W.err(`${h.name} ${v.name}: STALE 남음 (syncvg 안 함)`);
      for (const lv of v.lvs) {
        if (lv.cp.length > 1 && !lv._wasMirrored) W.warn(`${h.name} ${v.name}/${lv.name}: 이관 후에도 사본 ${lv.cp.length}개`);
        for (const c of lv.cp) for (const p of c) { const dk = h.disks.get(p); if (dk && dk.lun && W.oldUids.has(dk.lun)) W.err(`${h.name} ${v.name}/${lv.name}가 아직 기존 디스크 ${p}에 있음`); }
      }
      if (v.quorum === 'Disabled' && v._q0 === 'Enabled') W.warn(`${h.name} ${v.name}: 쿼럼이 Disabled로 남음`);
    }
    const rv = h.vgs.get('rootvg');
    if (rv) {
      const before = h.boot;
      reboot(W, h);
      if (h.boot && W.oldUids.has((h.disks.get(h.boot) || {}).lun)) W.err(`${h.name}: 여전히 기존 디스크로 부팅`);
      void before;
    }
    if (h.oracle) for (const [p, want] of h.oracle.want) {
      const t = h.oracle.links.get(p); const dk = W.devOf(h, t);
      if (!dk) W.err(`${h.name} ${p} → ${t}: 장치 없음`);
      else if (W.dataOf(dk) !== want) W.err(`${h.name} ${p} → ${t}: 원래 데이터가 아님 (복사 안 됨)`);
      else if (W.oldUids.has(dk.lun)) W.err(`${h.name} ${p}가 아직 기존 디스크 ${t}`);
    }
    if (h.oracle) for (const x of h.oracle.asm) if (x.dg) { const dk = W.devOf(h, x.path); if (dk && W.oldUids.has(dk.lun)) W.err(`${h.name} ASM ${x.dg}/${x.name}가 아직 기존 디스크`); }
    if (!h.vios && h._vscsiPaths) for (const dk of h.disks.values()) if (dk.vscsi && W.vgOfDisk(h, dk.name)) {
      const want = h._vscsiPaths[W.vgOfDisk(h, dk.name).name] || 0;
      const n = [...W.hosts.values()].filter((v) => v.vios && v.vios.vhosts.some((vh) => vh.client === h.lparId && vh.vtds.some((t) => { const b = v.disks.get(t.backing); return b && b.lun === dk.lun; }))).length;
      if (n < want) W.err(`${h.name}:${dk.name}: VIOS ${n}대로만 연결됨 (이관 전 ${want}대) — 이중화 깨짐`);
    }
    if (h.vios) for (const vh of h.vios.vhosts) for (const t of vh.vtds) { const b = h.disks.get(t.backing); if (!b) W.err(`${h.name} ${t.vtd}: 백엔드 ${t.backing} 없음`); else if (W.oldUids.has(b.lun)) W.err(`${h.name} ${t.vtd}가 아직 기존 LUN`); }
  }
  if (W.gpfs) {
    for (const f of W.gpfs.fss.values()) for (const d of f.disks) { const n = W.gpfs.nsds.get(d.name); if (n && W.oldUids.has(n.uid)) W.err(`GPFS ${f.name}/${d.name}가 아직 기존 LUN`); if (d.status !== 'ready') W.warn(`GPFS ${f.name}/${d.name} 상태 ${d.status}`); }
    for (const t of W.gpfs.tb) { const n = W.gpfs.nsds.get(t); if (!n) W.err(`GPFS tiebreaker ${t} 없음`); else if (W.oldUids.has(n.uid)) W.err(`GPFS tiebreaker ${t}가 아직 기존 LUN`); }
    for (const n of W.gpfs.nsds.values()) if (W.oldUids.has(n.uid)) W.err(`GPFS NSD ${n.name}(기존 LUN)가 남아 있음`);
  }
  if (W.ha && W.oldUids.has(W.ha.rep)) W.err('CAA 저장소 디스크가 아직 기존 LUN');
}

// ------------------------------------------------------------------ entry point with old-LUN bookkeeping
function runScenario(specs, opts = {}) {
  // old LUNs = every SAN LUN present before the run that the plan asks to replace
  // old LUNs = the ones this plan migrates (not those it deliberately leaves alone, e.g. uncollected VIOS clients)
  const W0 = new World(clone(specs), opts);
  const P0 = S.plan(S.analyze(S.parse(W0.collect()), opts.analyze));
  const old = new Set();
  const retire = P0.A.units.filter((u) => u.kind === 'gpfs-free').flatMap((u) => u.items.map((it) => ({ item: it, status: 'retire' })));
  for (const r of P0.lunReq.concat(retire)) if (r.status !== 'hold') for (const m of r.item.lun.members) {
    const dk = W0.hosts.get(m.host).disks.get(m.disk);
    if (dk && dk.lun) old.add(dk.lun);
  }
  const origRun = World.prototype.constructor;
  void origRun;
  World.prototype.oldUids = old;
  try {
    // remember which VGs had quorum on and which LVs were mirrored before
    const r = run(clone(specs), opts);
    return r;
  } finally { delete World.prototype.oldUids; }
}

module.exports = { run: runScenario, World, tokens, stripComment };
