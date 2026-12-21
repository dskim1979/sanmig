// MAKUS NEXUS AIX verify: compare the "before" collection with an "after" collection and
// decide whether every VG/LV/FS/NSD/ASM disk/raw device now lives on the new storage,
// nothing went missing, and the old disks are gone.
(function (G) {
  'use strict';
  const S = G.SANMIG;

  S.verify = function (beforeHosts, afterHosts, opts) {
    opts = opts || {};
    const A0 = S.analyze(beforeHosts, opts);
    const A1 = S.analyze(afterHosts, {}); // only to link VIOS <-> clients on the after side
    const V = { A0, A1, checks: [], objects: [], newErr: [], summary: {} };
    const oldIds = new Set();
    for (const L of A0.luns) if (L.side === 'old') for (const m of L.members) m.d.ids.forEach((x) => oldIds.add(x));
    // LUNs this migration deliberately leaves alone: VIOS mappings whose client LPAR was not collected
    const heldIds = new Set();
    for (const u of A0.units) if (u.kind === 'vios-map') for (const it of u.items) for (const m of it.lun.members) m.d.ids.forEach((x) => heldIds.add(x));
    const isHeld = (d) => !!d && d.ids.some((x) => heldIds.has(x));
    const isOld = (d) => !!d && d.ids.some((x) => oldIds.has(x)) && !isHeld(d);
    const newKeys = new Set(A0.newKeys);
    const after = {};
    for (const h of afterHosts) after[h.name] = h;
    const C = (host, cat, item, status, detail) => V.checks.push({ host, cat, item, status, detail: detail || '' });
    const involved = new Set(A0.units.flatMap((u) => u.hosts.concat(u.items.flatMap((it) => (it.pair && it.pair.vmap || []).map((v) => v.vios)))));
    for (const u of A0.units) for (const it of u.items) for (const [hn, dn] of Object.entries(it.names)) {
      const d = A0.by[hn].disks[dn];
      if (d && d.backing) d.backing.forEach((b) => involved.add(b.vios));
    }
    const where = (h1, d) => (d ? `${d.name} (${S.STORAGE_LABEL[d.storage] || d.storage}${d.serial ? ', ' + d.serial : ''})` : '?');

    for (const h0 of beforeHosts) {
      const h1 = after[h0.name];
      if (!h1) {
        C(h0.name, '수집', '사후 수집 자료', involved.has(h0.name) ? 'fail' : 'warn', '이관 후 collect.sh 결과가 없습니다.');
        continue;
      }
      // ---- old disks gone, devices healthy
      const left = Object.values(h1.disks).filter((d) => isOld(d));
      C(h0.name, '디스크', '기존 스토리지 디스크 제거', left.length ? 'fail' : 'ok', left.length ? '남아 있음: ' + left.map((d) => d.name + (d.use ? ' (사용 중: ' + useText(d.use) + ')' : '')).join(', ') : '기존 스토리지 LUN이 보이지 않습니다.');
      const held = Object.values(h1.disks).filter((d) => isHeld(d));
      if (held.length) C(h0.name, '디스크', '이번에 옮기지 않은 기존 LUN', 'warn', held.map((d) => d.name + (d.use ? ' (' + useText(d.use) + ')' : '')).join(', ') + ' — 클라이언트 LPAR 수집 자료가 없어 계획에서 제외했습니다. 해당 LPAR도 collect.sh로 수집해 따로 이관하세요.');
      const bad = Object.values(h1.disks).filter((d) => d.status && d.status !== 'Available');
      if (bad.length) C(h0.name, '디스크', 'Defined/Missing 장치', 'warn', bad.map((d) => d.name + '=' + d.status).join(', ') + ' — rmdev -dl로 정리하세요.');
      const bp = Object.values(h1.disks).filter((d) => d.paths.some((p) => p.status !== 'Enabled'));
      C(h0.name, '경로', '모든 경로 Enabled', bp.length ? 'warn' : 'ok', bp.length ? bp.map((d) => d.name + ': ' + d.paths.filter((p) => p.status !== 'Enabled').map((p) => p.parent + '=' + p.status).join(',')).join('; ') : '');
      // vSCSI: the new disks must keep as many VIOS paths as the old ones had
      // compared per use (same VG / GPFS fs / ASM DG), not against the busiest disk on the host
      const useKey = (u) => (u.type === 'vg' ? 'vg:' + u.vg : u.type === 'gpfs' ? 'gpfs:' + (u.fs || '') : u.type === 'asm' ? 'asm:' + u.dg : u.type);
      const vp0 = {};
      for (const d of Object.values(h0.disks)) if (d.virtual && d.use) vp0[useKey(d.use)] = Math.max(vp0[useKey(d.use)] || 0, d.paths.length);
      const vlow = Object.values(h1.disks).filter((d) => d.virtual && d.use && !isOld(d) && d.paths.length < (vp0[useKey(d.use)] || 0));
      if (vlow.length) C(h0.name, '경로', 'vSCSI 이중화 유지', 'fail', vlow.map((d) => `${d.name}: 경로 ${d.paths.length}개 (이관 전 ${vp0[useKey(d.use)]}개)`).join(', ') + ' — 다른 VIOS에서도 신규 LUN을 매핑(mkvdev)하세요.');
      const single = Object.values(h1.disks).filter((d) => !isOld(d) && d.use && S.isSan(d.storage) && !d.virtual && d.paths.length && d.paths.filter((p) => p.status === 'Enabled').length < 2);
      if (single.length) C(h0.name, '경로', '신규 디스크 다중 경로', 'warn', single.map((d) => d.name).join(', ') + ' 경로 1개 이하');

      // ---- VGs / LVs / FS
      for (const vgName of h0.vgList.length ? h0.vgList : Object.keys(h0.vgs)) {
        const v0 = h0.vgs[vgName];
        if (vgName === 'caavg_private') continue;
        const exists = h1.vgList.includes(vgName) || !!h1.vgs[vgName];
        const obj = { host: h0.name, kind: 'VG', name: vgName, before: pvsOf(h0, vgName).map((d) => where(h0, d)).join(', '), after: '', status: 'ok', note: '' };
        V.objects.push(obj);
        if (!exists) { C(h0.name, 'LVM', `VG ${vgName}`, 'fail', '이관 후 VG가 없습니다.'); obj.status = 'fail'; obj.note = 'VG 없음'; continue; }
        const pv1 = pvsOf(h1, vgName);
        obj.after = pv1.map((d) => where(h1, d)).join(', ');
        const oldPv = pv1.filter(isOld);
        const notNew = pv1.filter((d) => !isOld(d) && S.isSan(d.storage) && newKeys.size && !newKeys.has(d.storage) && !A0.sameVendor);
        const wasSan = pvsOf(h0, vgName).some((d) => S.isSan(d.storage) && d.side === 'old');
        if (oldPv.length) { C(h0.name, 'LVM', `VG ${vgName} 위치`, 'fail', '기존 디스크 사용 중: ' + oldPv.map((d) => d.name).join(', ')); obj.status = 'fail'; obj.note = '기존 디스크 남음'; }
        else if (wasSan) C(h0.name, 'LVM', `VG ${vgName} 위치`, notNew.length ? 'warn' : 'ok', notNew.length ? '신규 스토리지가 아닌 디스크: ' + notNew.map((d) => d.name).join(', ') : '모든 PV가 신규 스토리지');
        const v1 = h1.vgs[vgName];
        if (v0 && v0.info && v1 && v1.info) {
          if (v1.stalePP) { C(h0.name, 'LVM', `VG ${vgName} 동기화`, 'fail', `STALE PPs ${v1.stalePP}`); obj.status = 'fail'; obj.note = 'STALE'; }
          if (v0.quorum && v1.quorum && v0.quorum !== v1.quorum) C(h0.name, 'LVM', `VG ${vgName} 쿼럼`, 'warn', `이전 ${v0.quorum} → 현재 ${v1.quorum}. 원래대로 하려면 chvg -Q${v0.quorum === 'Enabled' ? 'y' : 'n'} ${vgName}`);
          const missLv = [], shrunk = [], mirrored = [];
          for (const ln of v0.lvs) {
            const a = h0.lvs[ln], b = h1.lvs[ln];
            if (!b || b.vg !== vgName) { missLv.push(ln); continue; }
            if (a.lps && b.lps && b.lps < a.lps) shrunk.push(`${ln} ${a.lps}→${b.lps}`);
            const c0 = a.copies || (a.lps ? Math.round(a.pps / a.lps) : 1), c1 = b.copies || (b.lps ? Math.round(b.pps / b.lps) : 1);
            if (c1 > c0) mirrored.push(ln);
          }
          C(h0.name, 'LVM', `VG ${vgName} LV ${v0.lvs.length}개`, missLv.length || shrunk.length ? 'fail' : 'ok', [missLv.length ? '없어진 LV: ' + missLv.join(', ') : '', shrunk.length ? '작아진 LV: ' + shrunk.join(', ') : ''].filter(Boolean).join(' / '));
          if (missLv.length || shrunk.length) { obj.status = 'fail'; obj.note = 'LV 누락/축소'; }
          if (mirrored.length) C(h0.name, 'LVM', `VG ${vgName} 사본 수`, 'warn', '이전보다 사본이 많음(미러 해제 안 됨?): ' + mirrored.join(', '));
        } else if (v0 && v0.info && !(v1 && v1.info) && h1.vgList.includes(vgName)) {
          C(h0.name, 'LVM', `VG ${vgName} 상세`, 'warn', '이관 후 VG가 varyon되지 않아 LV를 비교하지 못했습니다 (PowerHA 대기 노드면 정상).');
        }
      }
      for (const f of h0.fs.filter((f) => f.mounted && /jfs/.test(f.vfs || 'jfs2'))) {
        const d1 = h1.df[f.mount];
        if (!d1) C(h0.name, '파일시스템', f.mount, isPassive(h0, f) ? 'warn' : 'fail', '마운트되어 있지 않습니다.');
        else C(h0.name, '파일시스템', f.mount, f.gb && d1.gb && d1.gb + 0.01 < f.gb ? 'fail' : 'ok', `${f.gb} GB → ${d1.gb} GB`);
      }
      // ---- boot
      if (h0.bootDisk && h0.disks[h0.bootDisk] && S.isSan(h0.disks[h0.bootDisk].storage)) {
        const b1 = h1.bootDisk && h1.disks[h1.bootDisk];
        const ok = b1 && !isOld(b1) && b1.vg === 'rootvg';
        C(h0.name, '부트', 'bootinfo -b', ok ? 'ok' : 'fail', b1 ? where(h1, b1) : '부트 디스크 정보 없음');
        const bl = h1.bootlist.filter((n) => /disk/.test(n));
        const blBad = bl.filter((n) => !h1.disks[n] || isOld(h1.disks[n]));
        C(h0.name, '부트', 'bootlist', !bl.length ? 'warn' : blBad.length ? 'fail' : 'ok', bl.length ? bl.join(' ') + (blBad.length ? ' — 없는/기존 디스크 포함: ' + blBad.join(', ') : '') : 'bootlist 정보 없음');
      }
      // ---- GPFS
      if (h0.gpfs) {
        const g0 = h0.gpfs, g1 = h1.gpfs;
        if (!g1) C(h0.name, 'GPFS', '클러스터 정보', 'fail', '이관 후 GPFS 정보가 없습니다.');
        else {
          const down = g1.state.filter((s) => s.state !== 'active');
          C(h0.name, 'GPFS', '노드 상태', down.length ? 'fail' : 'ok', down.length ? down.map((s) => s.node + '=' + s.state).join(', ') : g1.state.map((s) => s.node).join(', ') + ' active');
          for (const fs0 of Object.values(g0.fss)) {
            const fs1 = g1.fss[fs0.name];
            const obj = { host: h0.name, kind: 'GPFS', name: fs0.name, before: fs0.disks.map((d) => d.name).join(', '), after: '', status: 'ok', note: '' };
            if (!V.objects.some((o) => o.kind === 'GPFS' && o.name === fs0.name)) V.objects.push(obj);
            if (!fs1) { C(h0.name, 'GPFS', fs0.name, 'fail', '파일시스템이 없습니다.'); obj.status = 'fail'; continue; }
            obj.after = fs1.disks.map((d) => d.name).join(', ');
            const notReady = fs1.disks.filter((d) => d.status && (d.status !== 'ready' || d.avail !== 'up'));
            const onOld = fs1.disks.filter((d) => { const dev = nsdDev(g1, d.name, h1); return dev && isOld(h1.disks[dev]); });
            C(h0.name, 'GPFS', `${fs0.name} 디스크 위치`, onOld.length ? 'fail' : 'ok', onOld.length ? '기존 스토리지 NSD: ' + onOld.map((d) => d.name).join(', ') : `NSD ${fs1.disks.length}개 모두 신규 스토리지`);
            if (notReady.length) C(h0.name, 'GPFS', `${fs0.name} 디스크 상태`, 'fail', notReady.map((d) => `${d.name}=${d.status}/${d.avail}`).join(', '));
            if (onOld.length || notReady.length) obj.status = 'fail';
            const m0 = (g0.mounts[fs0.name] || []).length, m1 = (g1.mounts[fs0.name] || []).length;
            if (g0.mounts[fs0.name]) C(h0.name, 'GPFS', `${fs0.name} 마운트`, m1 >= m0 ? 'ok' : 'fail', `노드 ${m0} → ${m1}`);
            if (fs0.disks.some((d) => d.desc)) C(h0.name, 'GPFS', `${fs0.name} 디스크립터`, fs1.disks.some((d) => d.desc) || !fs1.disks.some((d) => d.remarks != null) ? 'ok' : 'warn', fs1.disks.filter((d) => d.desc).map((d) => d.name).join(', ') || 'mmlsdisk -L의 desc 표시를 확인하세요');
          }
          const tbOld = g1.tiebreakers.filter((t) => { const dev = nsdDev(g1, t, h1); return dev && isOld(h1.disks[dev]); });
          if (g0.tiebreakers.length) C(h0.name, 'GPFS', 'tiebreaker', tbOld.length ? 'fail' : g1.tiebreakers.length ? 'ok' : 'warn', g1.tiebreakers.join(';') + (tbOld.length ? ' — 기존 스토리지: ' + tbOld.join(', ') : ''));
        }
      }
      // ---- Oracle
      if (h0.oracle) {
        const o0 = h0.oracle, o1 = h1.oracle || { asm: [], links: [], raw: [], pmon: [] };
        const dgs = S.uniq(o0.asm.filter((a) => a.dg).map((a) => a.dg));
        for (const dg of dgs) {
          const b = o0.asm.filter((a) => a.dg === dg), a = o1.asm.filter((x) => x.dg === dg && !/FORMER/.test(x.header || ''));
          const obj = { host: h0.name, kind: 'ASM', name: dg, before: b.map((x) => x.path).join(', '), after: a.map((x) => x.path).join(', '), status: 'ok', note: '' };
          V.objects.push(obj);
          if (!a.length) { C(h0.name, 'ASM', dg, o1.asm.length ? 'fail' : 'warn', o1.asm.length ? '디스크그룹이 없습니다.' : 'ASM 조회 결과가 없습니다 (grid 조회 실패?).'); obj.status = o1.asm.length ? 'fail' : 'warn'; continue; }
          const onOld = a.filter((x) => x.disk && isOld(h1.disks[x.disk]));
          C(h0.name, 'ASM', `${dg} 디스크 위치`, onOld.length ? 'fail' : 'ok', onOld.length ? '기존 디스크가 아직 MEMBER: ' + onOld.map((x) => x.name + ' ' + x.path).join(', ') : `${a.length}개 모두 신규 스토리지`);
          const t0 = b.reduce((s, x) => s + x.totalMB, 0), t1 = a.reduce((s, x) => s + x.totalMB, 0);
          C(h0.name, 'ASM', `${dg} 용량`, t1 >= t0 ? 'ok' : 'fail', `${S.fmtMB(t0)} → ${S.fmtMB(t1)}`);
          if (onOld.length || t1 < t0) obj.status = 'fail';
        }
        for (const l0 of o0.links) {
          const l1 = o1.links.find((x) => x.path === l0.path);
          if (!l1) { C(h0.name, 'Oracle raw', l0.path, 'fail', '링크가 없습니다.'); continue; }
          const base = l1.target.replace(/^\/dev\//, '').replace(/^r/, '');
          const d1 = h1.disks[base], lv1 = h1.lvs[base];
          let st = 'ok', det = `${l0.target} → ${l1.target}`;
          if (d1 && isOld(d1)) { st = 'fail'; det += ' (기존 스토리지)'; }
          if (!d1 && !lv1) { st = 'warn'; det += ' (대상 장치를 수집 자료에서 찾지 못함)'; }
          if (lv1) { const pv = pvsOf(h1, lv1.vg).filter(isOld); if (pv.length) { st = 'fail'; det += ' (LV가 기존 디스크에 있음)'; } }
          const r1 = o1.raw.find((x) => x.path === l1.target), r0 = o0.raw.find((x) => x.path === l0.target);
          if (r0 && r1 && (r0.owner !== r1.owner || r0.group !== r1.group)) { st = st === 'fail' ? st : 'warn'; det += ` 소유자 ${r0.owner}:${r0.group} → ${r1.owner}:${r1.group}`; }
          if (r0 && !r1 && d1) { st = st === 'fail' ? st : 'warn'; det += ' (장치 소유자 확인 필요)'; }
          C(h0.name, 'Oracle raw', l0.path, st, det);
          V.objects.push({ host: h0.name, kind: 'raw', name: l0.path, before: l0.target, after: l1.target, status: st, note: '' });
        }
        const sid0 = o0.pmon.map((p) => p.sid), sid1 = (o1.pmon || []).map((p) => p.sid);
        const miss = sid0.filter((s) => !sid1.includes(s));
        if (sid0.length) C(h0.name, 'Oracle', '인스턴스(pmon)', miss.length ? 'warn' : 'ok', miss.length ? '실행 중이 아님: ' + miss.join(', ') : sid1.join(', '));
      }
      // ---- PowerHA
      if (h0.ha) {
        const ha1 = h1.ha;
        if (!ha1) C(h0.name, 'PowerHA', '클러스터 정보', 'fail', '이관 후 PowerHA 정보가 없습니다.');
        else {
          for (const rg of Object.values(h0.ha.rgs)) {
            const r1 = ha1.rgs[rg.name];
            const on0 = Object.keys(rg.states).find((n) => rg.states[n] === 'ONLINE'), on1 = r1 && Object.keys(r1.states).find((n) => r1.states[n] === 'ONLINE');
            C(h0.name, 'PowerHA', `RG ${rg.name}`, !r1 ? 'fail' : on1 === on0 ? 'ok' : 'warn', r1 ? `ONLINE ${on0 || '-'} → ${on1 || '-'}` : '리소스 그룹이 없습니다.');
          }
          const repOld = ha1.repDisks.filter((r) => isOld(h1.disks[r]));
          if (h0.ha.repDisks.length) C(h0.name, 'PowerHA', 'CAA 저장소 디스크', repOld.length ? 'fail' : ha1.repDisks.length ? 'ok' : 'warn', ha1.repDisks.map((r) => where(h1, h1.disks[r])).join(', ') || '저장소 디스크 정보 없음');
        }
      }
      // ---- VIOS
      if (h0.vios) {
        const v1 = h1.vios || { vhosts: {}, vtds: [], npiv: [] };
        for (const vh of Object.values(h0.vios.vhosts)) {
          const a = v1.vhosts[vh.name];
          const n0 = vh.vtds.length, n1 = a ? a.vtds.length : 0;
          const oldB = a ? a.vtds.filter((t) => isOld(h1.disks[t.backing])) : [];
          const heldB = a ? a.vtds.filter((t) => isHeld(h1.disks[t.backing])) : [];
          C(h0.name, 'VIOS', `${vh.name} (클라이언트 ${vh.clientId})`, !a || n1 < n0 || oldB.length ? 'fail' : heldB.length ? 'warn' : 'ok',
            a ? `VTD ${n0} → ${n1}` + (oldB.length ? ' — 기존 스토리지 백엔드: ' + oldB.map((t) => t.vtd + '=' + t.backing).join(', ') : '') + (heldB.length ? ' — 이관 대상 아님(클라이언트 수집 없음): ' + heldB.map((t) => t.vtd + '=' + t.backing).join(', ') : '') : 'vhost가 없습니다.');
        }
        for (const n of h0.vios.npiv) {
          const m = v1.npiv.find((x) => x.vfchost === n.vfchost);
          C(h0.name, 'VIOS', `${n.vfchost} (NPIV ${n.client || n.clientId})`, m && (m.status || '') === (n.status || '') ? 'ok' : 'warn', m ? `상태 ${n.status} → ${m.status}` : 'vfchost가 없습니다.');
        }
      }
      // ---- new errors
      const seen = new Set(h0.errpt.map((e) => e.id + e.ts + e.res));
      const ne = h1.errpt.filter((e) => !seen.has(e.id + e.ts + e.res) && (e.cls === 'H' || /disk|fscsi|fcs|vscsi/.test(e.res)));
      if (ne.length) { C(h0.name, '오류 로그', '새 하드웨어/디스크 오류', 'warn', ne.length + '건'); ne.forEach((e) => V.newErr.push(Object.assign({ host: h0.name }, e))); }
      else C(h0.name, '오류 로그', '새 하드웨어/디스크 오류', 'ok', '없음');
    }
    for (const h1 of afterHosts) if (!beforeHosts.some((h) => h.name === h1.name)) C(h1.name, '수집', '이관 전 자료 없음', 'warn', '사후 자료만 있는 호스트입니다. 비교하지 못했습니다.');

    // per-unit summary from the plan's point of view
    for (const u of A0.units) {
      const st = V.checks.filter((c) => u.hosts.includes(c.host) && c.status === 'fail').length ? 'fail' : 'ok';
      u.verifyStatus = st;
    }
    const n = (s) => V.checks.filter((c) => c.status === s).length;
    V.summary = { ok: n('ok'), warn: n('warn'), fail: n('fail'), hosts: beforeHosts.length, afterHosts: afterHosts.length, objects: V.objects.length, objFail: V.objects.filter((o) => o.status === 'fail').length };
    V.verdict = V.summary.fail ? 'fail' : V.summary.warn ? 'warn' : 'ok';
    return V;
  };

  function pvsOf(h, vg) {
    const fromP = h.vgs[vg] && h.vgs[vg].pvs.length ? h.vgs[vg].pvs.map((p) => h.disks[p.name]).filter(Boolean) : [];
    return fromP.length ? fromP : Object.values(h.disks).filter((d) => d.vg === vg);
  }
  function nsdDev(g, nsd, h) {
    const n = g.nsds[nsd];
    if (n) { const d = n.devices[h.name] || Object.entries(n.devices).find(([k]) => k.split('.')[0] === h.name.split('.')[0])?.[1]; if (d) return d; }
    const x = Object.values(h.disks).find((d) => d.use && d.use.type === 'gpfs' && d.use.nsd === nsd);
    return x ? x.name : null;
  }
  function isPassive(h, f) { return f.vg && h.vgs[f.vg] && !h.vgs[f.vg].active; }
  function useText(u) {
    return u.type === 'vg' ? 'VG ' + u.vg : u.type === 'gpfs' ? 'NSD ' + u.nsd : u.type === 'asm' ? 'ASM ' + u.dg : u.type === 'raw' ? 'raw' : u.type === 'caa' ? 'CAA' : u.type === 'vios-backing' ? 'VTD ' + u.vtd : u.type;
  }
  S.useText = useText;
})(typeof globalThis !== 'undefined' ? globalThis : this);
