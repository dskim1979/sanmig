// MAKUS NEXUS AIX analyze: link hosts (VIOS <-> clients, shared LUNs), decide old/new storage,
// build migration units and pair every old LUN with a new LUN.
(function (G) {
  'use strict';
  const S = G.SANMIG;

  S.analyze = function (hosts, opts) {
    opts = opts || {};
    const A = { hosts, by: {}, opts, warnings: [], units: [], luns: [], lunOf: {}, spare: [], unclassified: [] };
    for (const h of hosts) A.by[h.name] = h;
    linkVios(A);
    buildLuns(A);
    classify(A);
    buildUnits(A);
    pairUnits(A);
    return A;
  };

  const ref = (h, d) => h + ':' + d;

  // ------------------------------------------------------------ VIOS <-> client
  function linkVios(A) {
    const lpars = A.hosts.filter((h) => h.role !== 'vios');
    for (const v of A.hosts.filter((h) => h.role === 'vios' && h.vios)) {
      for (const t of v.vios.vtds) {
        const bd = v.disks[t.backing];
        if (!bd) continue;
        const cands = lpars.filter((c) => c.lparId === t.clientId && (!c.serial || !v.serial || c.serial === v.serial));
        bd.client = { lparId: t.clientId, host: null, disk: null };
        for (const c of cands) {
          const cd = Object.values(c.disks).find((d) => d.virtual && (
            d.ids.some((x) => bd.ids.includes(x)) || (d.pvid && bd.pvid && d.pvid === bd.pvid) || (bd.udid && d.uid && S.stripVscsi(d.uid) === bd.udid)));
          if (!cd) continue;
          cd.backing = cd.backing || [];
          if (!cd.backing.some((b) => b.vios === v.name)) cd.backing.push({ vios: v.name, disk: bd.name, vtd: t.vtd, vhost: t.vhost, lun: t.lun });
          cd.storage = bd.storage;
          cd.serial = cd.serial || bd.serial;
          cd.ids = S.uniq(cd.ids.concat(bd.ids));
          cd.sizeMB = cd.sizeMB || bd.sizeMB;
          bd.client = { lparId: t.clientId, host: c.name, disk: cd.name };
        }
      }
      for (const n of v.vios.npiv) {
        const c = lpars.find((x) => x.lparId === n.clientId && (!x.serial || !v.serial || x.serial === v.serial));
        if (c) (c.npivVios = c.npivVios || []).push({ vios: v.name, vfchost: n.vfchost, fc: n.fc, status: n.status });
      }
    }
    // vhost of each client LPAR on each VIOS (also for LUNs not yet mapped)
    for (const v of A.hosts.filter((h) => h.role === 'vios' && h.vios)) {
      for (const vh of Object.values(v.vios.vhosts)) {
        const c = lpars.find((x) => x.lparId === vh.clientId && (!x.serial || !v.serial || x.serial === v.serial));
        if (c) { c.vhosts = c.vhosts || {}; c.vhosts[v.name] = vh.name; }
      }
    }
  }

  // ------------------------------------------------------------ LUN groups across hosts (union-find on identities)
  function buildLuns(A) {
    const parent = {};
    const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
    const byId = {};
    for (const h of A.hosts) for (const d of Object.values(h.disks)) {
      const r = ref(h.name, d.name);
      parent[r] = r;
      for (const id of d.ids) { if (byId[id]) union(r, byId[id]); else byId[id] = r; }
    }
    const groups = {};
    for (const h of A.hosts) for (const d of Object.values(h.disks)) {
      const g = find(ref(h.name, d.name));
      (groups[g] = groups[g] || []).push({ host: h.name, disk: d.name, d });
    }
    let n = 0;
    for (const members of Object.values(groups)) {
      const phys = members.filter((m) => !m.d.virtual);
      const any = phys[0] || members[0];
      const lun = {
        id: 'L' + ++n, members,
        sizeMB: Math.max(0, ...members.map((m) => m.d.sizeMB || 0)) || null,
        storage: (phys[0] || members[0]).d.storage,
        serial: members.map((m) => m.d.serial).find(Boolean) || null,
        hosts: S.uniq(members.map((m) => m.host)),
        label: any.d.serial || (any.d.uid ? S.stripVscsi(any.d.uid) : null) || any.host + ':' + any.disk,
      };
      A.luns.push(lun);
      for (const m of members) { A.lunOf[ref(m.host, m.disk)] = lun; m.d.lun = lun.id; }
    }
  }

  // ------------------------------------------------------------ old / new storage
  function classify(A) {
    const keysUse = new Set(), keysFree = new Set();
    for (const h of A.hosts) for (const d of Object.values(h.disks)) {
      if ((d.status && d.status !== 'Available') || !S.isSan(d.storage)) continue;
      // a vSCSI client disk is not a storage of its own: its side follows the VIOS backing LUN
      if (d.storage === 'vscsi') continue;
      if (d.use && !staged(A, d)) keysUse.add(d.storage); else keysFree.add(d.storage);
    }
    const parseList = (x) => (Array.isArray(x) ? x : String(x || '').split(/[,\s]+/)).filter(Boolean);
    const optOld = parseList(A.opts.oldStorage), optNew = parseList(A.opts.newStorage);
    let oldK = new Set(optOld.length ? optOld : Array.from(keysUse).filter((k) => !keysFree.has(k)));
    if (!oldK.size) oldK = new Set(keysUse);
    let newK = new Set(optNew.length ? optNew : Array.from(keysFree).filter((k) => !oldK.has(k)));
    A.sameVendor = !optNew.length && newK.size === 0 && Array.from(keysFree).some((k) => oldK.has(k));
    if (A.sameVendor) newK = new Set(oldK);
    A.oldKeys = Array.from(oldK);
    A.newKeys = Array.from(newK);
    for (const h of A.hosts) for (const d of Object.values(h.disks)) {
      let side;
      if (d.status && d.status !== 'Available') side = 'defined';
      else if (d.storage === 'internal') side = 'internal';
      else if (!S.isSan(d.storage)) side = 'other';
      else if (A.sameVendor) side = d.use && !staged(A, d) ? 'old' : 'new';
      else if (newK.has(d.storage)) side = 'new';
      else if (oldK.has(d.storage)) side = d.use ? 'old' : 'spare-old';
      else side = 'other';
      d.side = side;
    }
    for (const L of A.luns) {
      const sides = L.members.map((m) => m.d.side);
      L.side = sides.includes('old') ? 'old' : sides.includes('new') ? 'new' : sides.includes('spare-old') ? 'spare-old' : sides[0];
      for (const m of L.members) if (m.d.virtual && m.d.backing && (L.side === 'new' || L.side === 'old')) m.d.side = L.side;
    }
    const seen = new Set();
    for (const L of A.luns) if (L.side === 'spare-old' && !seen.has(L.id)) {
      seen.add(L.id);
      A.spare.push({ lun: L, where: L.members.map((m) => m.host + ':' + m.disk).join(', '), sizeMB: L.sizeMB, serial: L.serial });
    }
    if (A.sameVendor) A.warnings.push('기존 스토리지와 신규 스토리지의 제조사·모델이 같아서, "어디에도 쓰이지 않는 디스크 = 신규 LUN"으로 판단했습니다. 신규 LUN 목록(일련번호)을 스토리지 담당자 자료와 꼭 맞춰 보세요.');
  }
  // a VIOS backing disk mapped to a client disk that is not used yet = new LUN being staged
  function staged(A, d) {
    if (d.use && d.use.type === 'vios-backing' && d.client && d.client.host) {
      const c = A.by[d.client.host];
      const cd = c && c.disks[d.client.disk];
      return !!(cd && !cd.use);
    }
    return false;
  }

  // ------------------------------------------------------------ migration units
  function buildUnits(A) {
    const U = A.units;
    const covered = new Set();
    const mark = (h, d) => covered.add(ref(h, d));
    const lunOf = (h, d) => A.lunOf[ref(h, d)];

    // --- GPFS: per cluster
    const clusters = {};
    for (const h of A.hosts) if (h.gpfs) {
      const k = h.gpfs.clusterId || h.gpfs.cluster || 'gpfs';
      (clusters[k] = clusters[k] || { key: k, name: h.gpfs.cluster, hosts: [], g: h.gpfs }).hosts.push(h.name);
    }
    for (const cl of Object.values(clusters)) {
      const g = cl.g;
      // merge NSD device maps from all nodes
      const nsds = {};
      for (const hn of cl.hosts) for (const n of Object.values(A.by[hn].gpfs.nsds)) {
        const x = (nsds[n.name] = nsds[n.name] || { name: n.name, devices: {}, fs: n.fs, servers: n.servers || [] });
        Object.assign(x.devices, n.devices);
        if (n.fs) x.fs = n.fs;
        if (n.servers && n.servers.length) x.servers = n.servers;
      }
      const devOn = (nsd, hn) => nsd.devices[hn] || Object.entries(nsd.devices).find(([k]) => k.split('.')[0] === hn.split('.')[0])?.[1] ||
        Object.values(A.by[hn].disks).find((d) => d.use && d.use.type === 'gpfs' && d.use.nsd === nsd.name)?.name;
      const nsdLun = (nsd) => { for (const hn of cl.hosts) { const dv = devOn(nsd, hn); if (dv && lunOf(hn, dv)) return lunOf(hn, dv); } return null; };
      const primary = cl.hosts.slice().sort((a, b) => S.natCmp(a, b))[0];
      cl.primary = primary;
      for (const fs of Object.values(g.fss)) {
        const old = fs.disks.map((d) => ({ nsd: nsds[d.name] || { name: d.name, devices: {} }, info: d })).filter((x) => { const L = nsdLun(x.nsd); return L && L.side === 'old'; });
        if (!old.length) continue;
        const unit = mkUnit(A, 'gpfs-fs', `GPFS 파일시스템 ${fs.name}`, cl.hosts, primary, true);
        unit.gpfs = { cluster: cl, fs, nsds };
        for (const x of old) {
          const L = nsdLun(x.nsd);
          unit.items.push({ lun: L, label: x.nsd.name, role: { nsd: x.nsd.name, fg: x.info.fg, meta: x.info.meta, data: x.info.data, pool: x.info.pool, servers: x.nsd.servers, desc: x.info.desc }, names: namesOn(L, cl.hosts) });
          for (const m of L.members) mark(m.host, m.disk);
        }
      }
      const tbOld = g.tiebreakers.filter((t) => nsds[t] && nsdLun(nsds[t]) && nsdLun(nsds[t]).side === 'old');
      if (tbOld.length) {
        const unit = mkUnit(A, 'gpfs-tb', `GPFS tiebreaker 디스크 (${cl.name || cl.key})`, cl.hosts, primary, g.repo !== 'server-based');
        unit.gpfs = { cluster: cl, nsds, tiebreakers: g.tiebreakers };
        for (const t of tbOld) {
          const L = nsdLun(nsds[t]);
          unit.items.push({ lun: L, label: t, role: { nsd: t, servers: nsds[t].servers }, names: namesOn(L, cl.hosts) });
          for (const m of L.members) mark(m.host, m.disk);
        }
      }
      const freeOld = Object.values(nsds).filter((n) => !n.fs && !g.tiebreakers.includes(n.name) && nsdLun(n) && nsdLun(n).side === 'old');
      if (freeOld.length) {
        const unit = mkUnit(A, 'gpfs-free', `사용하지 않는 기존 NSD 정리 (${cl.name || cl.key})`, cl.hosts, primary, true);
        unit.gpfs = { cluster: cl, nsds };
        for (const n of freeOld) {
          const L = nsdLun(n);
          unit.items.push({ lun: L, label: n.name, role: { nsd: n.name }, names: namesOn(L, cl.hosts), noPair: true });
          for (const m of L.members) mark(m.host, m.disk);
        }
      }
    }

    // --- ASM: per disk group, across hosts sharing the LUNs (RAC)
    const dgs = {};
    for (const h of A.hosts) if (h.oracle) for (const a of h.oracle.asm) {
      if (!a.dg || !a.disk || /FORMER|CANDIDATE|PROVISIONED/.test(a.header || '')) continue;
      const L = lunOf(h.name, a.disk);
      if (!L) continue;
      const key = a.dg + '@' + clusterKeyOf(A, L, h.name);
      const x = (dgs[key] = dgs[key] || { dg: a.dg, hosts: new Set(), disks: [], redundancy: a.redundancy, luns: new Set() });
      x.hosts.add(h.name);
      if (!x.luns.has(L.id)) { x.luns.add(L.id); x.disks.push({ a, L, host: h.name }); }
    }
    for (const x of Object.values(dgs)) {
      const old = x.disks.filter((y) => y.L.side === 'old');
      if (!old.length) continue;
      const hosts = Array.from(x.hosts).sort(S.natCmp);
      const unit = mkUnit(A, 'asm-dg', `ASM 디스크그룹 ${x.dg}`, hosts, hosts[0], true);
      unit.asm = { dg: x.dg, redundancy: x.redundancy, all: x.disks.map((y) => y.a), votes: hosts.flatMap((hn) => (A.by[hn].oracle.votes || []).filter((v) => v.dg === x.dg)) };
      for (const y of old) {
        unit.items.push({ lun: y.L, label: y.a.name || y.a.path, role: { asmName: y.a.name, fg: y.a.fg, path: y.a.path, owner: (A.by[y.host].disks[y.a.disk].use || {}).owner, group: (A.by[y.host].disks[y.a.disk].use || {}).group, mode: (A.by[y.host].disks[y.a.disk].use || {}).mode }, names: namesOn(y.L, hosts) });
        for (const m of y.L.members) mark(m.host, m.disk);
      }
    }

    // --- CAA repository (PowerHA 7)
    const caa = {};
    for (const h of A.hosts) if (h.ha) for (const r of h.ha.repDisks) {
      const L = lunOf(h.name, r);
      if (!L || L.side !== 'old') continue;
      const k = h.ha.cluster || 'cluster';
      const x = (caa[k] = caa[k] || { cluster: k, hosts: new Set(), L });
      x.hosts.add(h.name);
    }
    for (const x of Object.values(caa)) {
      const hosts = Array.from(x.hosts).sort(S.natCmp);
      const unit = mkUnit(A, 'caa', `PowerHA CAA 저장소 디스크 (${x.cluster})`, hosts, hosts[0], true);
      unit.ha = { cluster: x.cluster };
      unit.items.push({ lun: x.L, label: 'repository', role: {}, names: namesOn(x.L, hosts) });
      for (const m of x.L.members) mark(m.host, m.disk);
    }

    // --- volume groups (incl. VIOS rootvg, PowerHA shared VGs)
    const shared = {};
    for (const h of A.hosts) {
      for (const vgName of S.uniq(Object.keys(h.vgs).concat(h.vgList))) {
        const pvs = Object.values(h.disks).filter((d) => d.use && d.use.type === 'vg' && d.use.vg === vgName);
        if (!pvs.some((d) => d.side === 'old')) continue;
        const vg = h.vgs[vgName] || { name: vgName, lvs: [], pvs: [] };
        const rg = h.ha ? Object.values(h.ha.rgs).find((r) => r.vgs.includes(vgName)) : null;
        const others = S.uniq(pvs.flatMap((d) => (lunOf(h.name, d.name) || { hosts: [] }).hosts)).filter((x) => x !== h.name && A.by[x] && A.by[x].role !== 'vios' && A.by[x].disks && Object.values(A.by[x].disks).some((d) => d.use && d.use.vg === vgName));
        const isShared = !!rg || others.length > 0 || (vg.concurrent && h.ha);
        if (isShared) {
          const k = (h.ha && h.ha.cluster || 'shared') + ':' + vgName;
          const x = (shared[k] = shared[k] || { vg: vgName, hosts: [], rg, cluster: h.ha && h.ha.cluster });
          x.hosts.push(h.name);
          if (rg && !x.rg) x.rg = rg;
          continue;
        }
        const kind = vgName === 'rootvg' ? (h.role === 'vios' ? 'vios-rootvg' : 'rootvg') : h.role === 'vios' ? 'vios-vg' : 'vg';
        const title = (kind === 'vios-rootvg' ? 'VIOS ' : '') + `${vgName} (${h.name})`;
        const unit = mkUnit(A, kind, title, [h.name], h.name, true);
        unit.vg = vgInfo(h, vg, pvs);
        for (const d of pvs.filter((d) => d.side === 'old')) {
          const L = lunOf(h.name, d.name);
          unit.items.push({ lun: L, label: d.name, role: { pv: d.name, usedPP: d.totalPP != null && d.freePP != null ? d.totalPP - d.freePP : null }, names: { [h.name]: d.name } });
          mark(h.name, d.name);
          if (d.backing) for (const b of d.backing) mark(b.vios, b.disk);
        }
      }
    }
    for (const x of Object.values(shared)) {
      const hosts = x.hosts.sort(S.natCmp);
      const primary = hosts.find((hn) => A.by[hn].vgActive.includes(x.vg)) || (x.rg && x.rg.current && hosts.includes(x.rg.current) ? x.rg.current : hosts[0]);
      const h = A.by[primary];
      const vg = h.vgs[x.vg] || { name: x.vg, lvs: [], pvs: [] };
      const pvs = Object.values(h.disks).filter((d) => d.use && d.use.type === 'vg' && d.use.vg === x.vg);
      const unit = mkUnit(A, 'shared-vg', `공유 VG ${x.vg} (PowerHA${x.rg ? ' ' + x.rg.name : ''})`, hosts, primary, true);
      unit.vg = vgInfo(h, vg, pvs);
      unit.ha = { cluster: x.cluster, rg: x.rg };
      for (const d of pvs.filter((d) => d.side === 'old')) {
        const L = lunOf(primary, d.name);
        unit.items.push({ lun: L, label: d.name, role: { pv: d.name }, names: namesOn(L, hosts) });
        for (const m of L.members) mark(m.host, m.disk);
      }
    }

    // --- raw hdisks used directly by Oracle
    for (const h of A.hosts) {
      const raws = Object.values(h.disks).filter((d) => d.use && d.use.type === 'raw' && d.side === 'old');
      if (!raws.length) continue;
      const unit = mkUnit(A, 'raw-hdisk', `Oracle raw 디스크 (${h.name})`, [h.name], h.name, false);
      for (const d of raws) {
        unit.items.push({ lun: lunOf(h.name, d.name), label: d.name, role: { dev: d.use.dev, owner: d.use.owner, group: d.use.group, mode: d.use.mode, links: d.use.links || [] }, names: { [h.name]: d.name } });
        mark(h.name, d.name);
      }
    }

    // --- VIOS backing disks whose client LPAR was not collected
    for (const v of A.hosts.filter((h) => h.role === 'vios')) {
      const orphans = Object.values(v.disks).filter((d) => d.use && d.use.type === 'vios-backing' && d.side === 'old' && !covered.has(ref(v.name, d.name)));
      if (!orphans.length) continue;
      const byClient = {};
      for (const d of orphans) (byClient[d.use.clientId] = byClient[d.use.clientId] || []).push(d);
      for (const [cid, ds] of Object.entries(byClient)) {
        const unit = mkUnit(A, 'vios-map', `VIOS vSCSI 매핑 (클라이언트 LPAR ID ${cid}, 수집 없음)`, [v.name], v.name, true);
        unit.clientId = +cid;
        for (const d of ds) { unit.items.push({ lun: lunOf(v.name, d.name), label: d.name, role: { vtd: d.use.vtd, vhost: d.use.vhost }, names: { [v.name]: d.name } }); mark(v.name, d.name); }
      }
    }
    // merge vios-map units for the same client across VIOS
    const vm = U.filter((u) => u.kind === 'vios-map');
    for (let i = 0; i < vm.length; i++) for (let j = i + 1; j < vm.length; j++) {
      if (vm[i].clientId === vm[j].clientId && !vm[j].merged) {
        vm[i].hosts = S.uniq(vm[i].hosts.concat(vm[j].hosts));
        for (const it of vm[j].items) {
          const ex = vm[i].items.find((x) => x.lun === it.lun);
          if (ex) Object.assign(ex.names, it.names); else vm[i].items.push(it);
        }
        vm[j].merged = true;
      }
    }
    A.units = U.filter((u) => !u.merged);

    // --- leftovers
    for (const h of A.hosts) for (const d of Object.values(h.disks)) {
      if (d.side === 'old' && !covered.has(ref(h.name, d.name)) && !(d.use && d.use.type === 'vios-backing' && d.client && d.client.host)) {
        A.unclassified.push({ host: h.name, disk: d.name, use: d.use, sizeMB: d.sizeMB });
      }
    }
    if (A.unclassified.length) A.warnings.push(`용도를 판단하지 못한 기존 디스크 ${A.unclassified.length}개가 있습니다: ` + A.unclassified.map((x) => x.host + ':' + x.disk).join(', ') + '. 계획에 포함되지 않았으니 직접 확인하세요.');

    // --- order
    const order = ['vios-rootvg', 'rootvg', 'vg', 'vios-vg', 'shared-vg', 'caa', 'gpfs-tb', 'gpfs-fs', 'gpfs-free', 'asm-dg', 'raw-hdisk', 'vios-map'];
    A.units.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || S.natCmp(a.primary, b.primary) || S.natCmp(a.title, b.title));
    A.units.forEach((u, i) => { u.no = i + 1; });
  }

  function clusterKeyOf(A, L, host) { return L.hosts.filter((x) => A.by[x] && A.by[x].role !== 'vios').sort(S.natCmp).join(',') || host; }

  function mkUnit(A, kind, title, hosts, primary, online) {
    const u = { id: 'U' + (A.units.length + 1), kind, title, hosts, primary, online, items: [], notes: [] };
    A.units.push(u);
    return u;
  }
  function namesOn(L, hosts) {
    const o = {};
    for (const m of L.members) if (hosts.includes(m.host)) o[m.host] = m.disk;
    return o;
  }
  function vgInfo(h, vg, pvs) {
    const lvs = (vg.lvs || []).map((n) => h.lvs[n]).filter(Boolean);
    return {
      name: vg.name, ppMB: vg.ppMB, totalPP: vg.totalPP, usedPP: vg.usedPP, freePP: vg.freePP, quorum: vg.quorum, stalePP: vg.stalePP || 0,
      vgType: vg.vgType, maxPPvg: vg.maxPPvg, maxPPpv: vg.maxPPpv, maxPV: vg.maxPV, concurrent: vg.concurrent, copies: vg.copies || 1,
      lvs, pvs: pvs.map((d) => d.name), oracle: lvs.some((l) => l.oracle), active: vg.active !== false,
      fs: h.fs.filter((f) => f.vg === vg.name),
    };
  }

  // ------------------------------------------------------------ pairing old LUN -> new LUN
  function pairUnits(A) {
    const used = new Set();
    const viosOf = (host, disk) => {
      const d = A.by[host] && A.by[host].disks[disk];
      return d && d.virtual && d.backing ? d.backing : null;
    };
    const freeOn = (L, host) => L.members.find((m) => m.host === host && !m.d.use && m.d.status !== 'Defined');
    const newLuns = A.luns.filter((L) => L.side === 'new');

    // explicit overrides: "host:old=new" or "old=new"
    const over = {};
    String(A.opts.pairs || '').split(/[\n;,]+/).map((s) => s.trim()).filter(Boolean).forEach((s) => {
      const m = /^(?:([\w.-]+):)?([\w.-]+)\s*=\s*([\w.-]+)$/.exec(s);
      if (m) over[(m[1] || '*') + ':' + m[2]] = m[3];
    });

    const fits = (u, it, N) => {
      if (used.has(N.id)) return null;
      if (it.lun.sizeMB && N.sizeMB && N.sizeMB < it.lun.sizeMB) return null;
      const names = {}, vmap = [];
      for (const hn of u.hosts) {
        const oldName = it.names[hn];
        if (!oldName) continue;
        // same attachment as the old disk: a vSCSI disk is replaced by a vSCSI disk, a direct (FC/NPIV) one by a direct one
        const od = A.by[hn] && A.by[hn].disks[oldName];
        const f = N.members.find((m) => m.host === hn && !m.d.use && m.d.status !== 'Defined' && !!m.d.virtual === !!(od && od.virtual));
        if (f) { names[hn] = f.disk; continue; }
        const back = viosOf(hn, oldName);
        if (back) {
          // vSCSI client: new LUN must be free on every VIOS that backs the old disk
          let ok = true;
          for (const b of back) {
            const vf = freeOn(N, b.vios);
            if (!vf) { ok = false; break; }
            vmap.push({ vios: b.vios, disk: vf.disk, vhost: b.vhost, oldVtd: b.vtd, oldDisk: b.disk, client: hn, lparDisk: oldName });
          }
          if (!ok) return null;
          names[hn] = '<NEW:' + oldName + '>';
          continue;
        }
        return null;
      }
      return { names, vmap };
    };

    const items = [];
    for (const u of A.units) for (const it of u.items) if (!it.noPair) items.push({ u, it });
    // pass 0: overrides
    for (const { u, it } of items) {
      for (const hn of u.hosts) {
        const want = over[hn + ':' + it.names[hn]] || over['*:' + it.names[hn]];
        if (!want) continue;
        const N = newLuns.find((L) => L.members.some((m) => m.host === hn && m.disk === want));
        if (N) { const r = fits(u, it, N) || { names: { [hn]: want }, vmap: [] }; setPair(it, N, r, true); used.add(N.id); }
        break;
      }
    }
    // pass 1: exact size, pass 2: smallest larger
    for (const exact of [true, false]) {
      const todo = items.filter((x) => !x.it.pair).sort((a, b) => (b.it.lun.sizeMB || 0) - (a.it.lun.sizeMB || 0));
      for (const { u, it } of todo) {
        const cands = newLuns.filter((N) => !used.has(N.id) && (!exact || N.sizeMB === it.lun.sizeMB))
          .sort((a, b) => (a.sizeMB || 0) - (b.sizeMB || 0) || S.natCmp(a.label, b.label));
        // prefer a LUN the host already sees (e.g. already mapped through the VIOS) over one that still needs mapping
        let best = null;
        for (const N of cands) {
          const r = fits(u, it, N);
          if (!r) continue;
          if (!r.vmap.length) { best = { N, r }; break; }
          if (!best) best = { N, r };
        }
        if (best) { setPair(it, best.N, best.r, false); used.add(best.N.id); }
      }
    }
    // placeholders
    for (const { u, it } of items) {
      if (it.pair) continue;
      const names = {};
      for (const hn of u.hosts) if (it.names[hn]) names[hn] = '<NEW:' + it.names[hn] + '>';
      const cl = Object.keys(it.names).find((hn) => viosOf(hn, it.names[hn]));
      const back = cl ? viosOf(cl, it.names[cl]) : null;
      const vmap = back ? back.map((b) => ({ vios: b.vios, disk: '<NEW:' + b.vios + ':' + b.disk + '>', vhost: b.vhost, oldVtd: b.vtd, oldDisk: b.disk, client: cl, lparDisk: it.names[cl], placeholder: true })) : [];
      it.pair = { lun: null, names, vmap, placeholder: true };
    }
    for (const u of A.units) u.placeholders = u.items.some((it) => it.pair && it.pair.placeholder);
    // fewer new LUNs than same-size old LUNs: the auto pairs are a guess (seen on a real host when only some LUNs were presented)
    const auto = items.filter((x) => x.it.pair.lun && !x.it.pair.manual && x.u.kind !== 'vios-map');
    const waiting = items.filter((x) => !x.it.pair.lun && x.u.kind !== 'vios-map');
    const guessed = auto.filter((x) => waiting.some((w) => w.it.lun.sizeMB && w.it.lun.sizeMB <= x.it.pair.lun.sizeMB));
    if (guessed.length) {
      const nm = (x) => { const hn = Object.keys(x.it.pair.names)[0]; const to = /^</.test(x.it.pair.names[hn]) && x.it.pair.vmap.length ? x.it.pair.vmap[0].vios + ':' + x.it.pair.vmap[0].disk : x.it.pair.names[hn]; return `${hn}:${x.it.names[hn]}(${x.u.vg ? x.u.vg.name : x.it.label}) → ${to}`; };
      A.warnings.push(`신규 LUN이 아직 일부만 보여서, 같은 크기 기존 LUN ${guessed.length + waiting.length}개 중 ${guessed.length}개에 임의로 짝지었습니다: ${guessed.slice(0, 6).map(nm).join(', ')}${guessed.length > 6 ? ' 외' : ''}. 스토리지 담당자가 정한 용도와 다르면 "디스크 짝 지정"에 호스트:기존=신규로 적어 바로잡으세요.`);
    }
    A.unusedNew = newLuns.filter((N) => !used.has(N.id) && N.members.some((m) => !m.d.use));
  }
  function setPair(it, N, r, manual) {
    const placeholder = Object.values(r.names).some((x) => /^</.test(x));
    it.pair = { lun: N, names: r.names, vmap: r.vmap, placeholder, manual };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
