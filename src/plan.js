// MAKUS NEXUS AIX plan: analysis -> phases, runbook steps (commands, checks, rollback), risks,
// checklists and the LUN request for the storage team. Commands are only text here:
// nothing is ever executed by this tool.
(function (G) {
  'use strict';
  const S = G.SANMIG;
  const PH = [
    { no: 1, key: 'pre', title: '사전 점검·백업', desc: '아무것도 바꾸지 않는 단계입니다. 현재 상태를 확인하고 백업합니다.' },
    { no: 2, key: 'prep', title: '신규 LUN 할당·인식', desc: '신규 LUN을 서버가 인식하게 하고 속성을 맞춥니다. 아직 데이터는 움직이지 않습니다.' },
    { no: 3, key: 'move', title: '데이터 이전', desc: '업무 중에 데이터를 신규 LUN으로 복제·이동합니다. 기존 LUN은 그대로 남아 있어 언제든 되돌릴 수 있습니다.' },
    { no: 4, key: 'cut', title: '기존 디스크 분리', desc: '기존 LUN에서 데이터를 떼어 내고 장치를 제거합니다. 이 단계부터는 되돌리기가 어려워지니 3단계 확인을 마친 뒤 진행하세요.' },
    { no: 5, key: 'post', title: '사후 확인', desc: '결과를 확인하고 다시 수집해 MAKUS NEXUS AIX 사후 검증으로 비교합니다.' },
  ];
  S.PHASES = PH;
  const CSPOC = '/usr/es/sbin/cluster/cspoc/';

  S.plan = function (A) {
    const P = { A, phases: PH, steps: [], risks: [], pre: [], post: [], lunReq: [], summary: {} };
    P.add = (s) => { s.id = 'S' + (P.steps.length + 1); s.cmds = s.cmds || []; s.verify = s.verify || []; s.rollback = s.rollback || []; P.steps.push(s); return s; };
    P.involved = involvedHosts(A);
    phasePre(P);
    phasePrep(P);
    for (const u of A.units) phaseMove(P, u);
    for (const u of A.units) phaseCut(P, u);
    removeDevices(P);
    driverSwitch(P);
    phasePost(P);
    lunRequest(P);
    for (const st of P.steps) if (st.unmapStep) { st.cmds = unmapList(P).concat(st.cmds); delete st.unmapStep; }
    risks(P);
    checklists(P);
    summarize(P);
    // stable ordering: phase, then host order of appearance, then creation
    const hostOrder = ['스토리지/SAN'].concat(A.hosts.filter((h) => h.role === 'vios').map((h) => h.name), A.hosts.filter((h) => h.role !== 'vios').map((h) => h.name));
    P.steps.forEach((s, i) => { s._i = i; });
    P.steps.sort((a, b) => a.phase - b.phase || (a.order || 0) - (b.order || 0) || a._i - b._i);
    let n = {};
    for (const s of P.steps) { n[s.phase] = (n[s.phase] || 0) + 1; s.no = s.phase + '-' + n[s.phase]; }
    P.hostOrder = hostOrder.filter((h) => P.steps.some((s) => s.host === h));
    return P;
  };

  // ============================================================ helpers
  const est = (mb, rate) => {
    if (!mb) return '';
    const min = mb / rate / 60;
    return min < 1 ? '1분 이내' : min < 90 ? `약 ${Math.ceil(min)}분` : `약 ${(min / 60).toFixed(1)}시간`;
  };
  const q = (s) => '"' + s + '"';
  function involvedHosts(A) {
    const set = new Set();
    for (const u of A.units) {
      u.hosts.forEach((h) => set.add(h));
      for (const it of u.items) if (it.pair) for (const v of it.pair.vmap || []) set.add(v.vios);
      for (const it of u.items) for (const [hn, dn] of Object.entries(it.names)) {
        const d = A.by[hn] && A.by[hn].disks[dn];
        if (d && d.backing) d.backing.forEach((b) => set.add(b.vios));
      }
    }
    return A.hosts.filter((h) => set.has(h.name)).map((h) => h.name);
  }
  const isVios = (A, hn) => A.by[hn] && A.by[hn].role === 'vios';
  const newNames = (u, hn) => u.items.filter((it) => it.pair && it.pair.names[hn]).map((it) => it.pair.names[hn]);
  const oldNames = (u, hn) => u.items.filter((it) => it.names[hn]).map((it) => it.names[hn]);

  // desired attribute changes for one new disk
  function attrPlan(A, hn, newName, oldName, shared) {
    const h = A.by[hn];
    const nd = h && h.disks[newName];
    const od = h && h.disks[oldName];
    const ch = [];
    const ph = !nd;
    if (nd && /Other FC/i.test(nd.desc || '')) return { ch: shared ? [['reserve_policy', 'no_reserve']] : [], odm: true };
    const curR = nd ? nd.reserve : null;
    if (shared && curR !== 'no_reserve') ch.push(['reserve_policy', 'no_reserve']);
    else if (!shared && od && od.reserve === 'no_reserve' && curR && curR !== 'no_reserve' && !ph) ch.push(['reserve_policy', 'no_reserve']);
    let qd = od && od.qd ? od.qd : null;
    if (nd && nd.virtual) {
      // vSCSI client: follow the VIOS backing queue depth
      const vq = (nd.backing || []).map((b) => A.by[b.vios] && A.by[b.vios].disks[b.disk] && A.by[b.vios].disks[b.disk].qd).filter(Boolean);
      qd = vq.length ? Math.min(...vq) : Math.max(qd || 0, 32);
    }
    if (qd && (ph || (nd.qd != null && nd.qd < qd))) ch.push(['queue_depth', String(qd)]);
    if (nd && nd.driver === 'AIXPCM' && nd.algorithm === 'fail_over' && (shared || ch.some((c) => c[1] === 'no_reserve') || nd.reserve === 'no_reserve')) ch.push(['algorithm', 'shortest_queue']);
    if (nd && nd.virtual && !nd.hcheck) ch.push(['hcheck_interval', '60']);
    return { ch, ph };
  }
  const chdevAix = (d, ch) => `chdev -l ${d} ` + ch.map((c) => `-a ${c[0]}=${c[1]}`).join(' ');
  const chdevVios = (d, ch) => `chdev -dev ${d} -attr ` + ch.map((c) => `${c[0]}=${c[1]}`).join(' ');

  // ============================================================ 1. pre
  function phasePre(P) {
    const A = P.A;
    for (const hn of P.involved) {
      const h = A.by[hn];
      const vios = h.role === 'vios';
      const units = A.units.filter((u) => u.hosts.includes(hn));
      const b = [], c = [];
      if (vios) {
        b.push('# padmin 사용자로 실행', 'viosbr -backup -file nexus_aix_before_$(date +%Y%m%d)', 'viosbr -view -file nexus_aix_before_$(date +%Y%m%d).tar.gz | head -40');
        if (units.some((u) => u.kind === 'vios-rootvg')) b.push('backupios -file /home/padmin/backup/' + hn + '.mksysb -mksysb   # 백업 경로는 현장에 맞게 바꾸세요 (NFS 권장)');
      } else {
        if (units.some((u) => u.kind === 'rootvg')) b.push(`mksysb -i -e -X /mnt/backup/${hn}_$(date +%Y%m%d).mksysb   # /mnt/backup = NFS 등 외부 백업 경로`);
        for (const u of units.filter((u) => ['vg', 'shared-vg'].includes(u.kind) && u.primary === hn)) b.push(`savevg -r -i -f /mnt/backup/${hn}_${u.vg.name}.savevg ${u.vg.name}   # VG 구조만 백업(-r), 데이터 백업은 별도 정책으로`);
        for (const u of units.filter((u) => u.kind === 'gpfs-fs' && u.primary === hn)) b.push(`mmbackupconfig ${u.gpfs.fs.name} -o /tmp/nexus_aix_${u.gpfs.fs.name}.mmbackupconfig`);
        if (units.some((u) => u.kind === 'shared-vg' || u.kind === 'caa') && units.find((u) => (u.kind === 'shared-vg' || u.kind === 'caa') && u.primary === hn)) b.push('clmgr add snapshot nexus_aix_before DESCRIPTION="before SAN migration"');
        const asm = units.filter((u) => u.kind === 'asm-dg' && u.primary === hn);
        if (asm.length) b.push(`su - grid -c "asmcmd md_backup /tmp/nexus_aix_asm_md.bkp ${asm.map((u) => '-G ' + u.asm.dg).join(' ')}"`, '# DB 전체 백업(RMAN)은 DBA와 일정을 맞춰 따로 받으세요.');
        if (units.some((u) => u.kind === 'raw-hdisk' || (u.vg && u.vg.oracle))) b.push('# Oracle raw 장치를 쓰는 DB: 이관 전 RMAN 전체 백업을 DBA에게 요청하세요.');
      }
      if (b.length) P.add({ phase: 1, host: hn, runAs: vios ? 'padmin' : 'root', title: '구성 백업', why: '문제가 생기면 이 백업으로 되돌립니다. 백업 파일이 서버 밖에 저장됐는지 확인하세요.', cmds: b });

      // health
      c.push(...(vios ? ['errlog | head -20'] : ['errpt | head -20', 'errpt -d H -T PERM | head']), vios ? 'lsdev -type disk | grep -v Available' : 'lsdev -Cc disk | grep -v Available', 'lspath | grep -v Enabled');
      if (vios) c.push('lsmap -all', 'lsmap -all -npiv | grep -E "^vfchost|Status"');
      for (const vg of Object.values(h.vgs).filter((v) => v.active && units.some((u) => u.vg && u.vg.name === v.name)))
        c.push(`lsvg ${vg.name} | grep -E "STALE|QUORUM"`, `lsvg -l ${vg.name} | grep -v syncd`);
      if (units.some((u) => /^gpfs/.test(u.kind)) && units.find((u) => /^gpfs/.test(u.kind)).primary === hn)
        c.push('mmgetstate -a', 'mmhealth cluster show', ...units.filter((u) => u.kind === 'gpfs-fs').map((u) => `mmlsdisk ${u.gpfs.fs.name} -e`), 'mmlsconfig tiebreakerDisks');
      if (units.some((u) => u.kind === 'shared-vg' || u.kind === 'caa')) c.push('/usr/es/sbin/cluster/utilities/clRGinfo', 'lssrc -ls clstrmgrES | grep -i "current state"', 'clmgr query cluster | grep -E "STATE|REPOSIT"');
      if (units.some((u) => u.kind === 'asm-dg' && u.primary === hn)) c.push('su - grid -c "asmcmd lsdg"');
      P.add({
        phase: 1, host: hn, runAs: vios ? 'padmin' : 'root', title: '상태 점검 (변경 없음)',
        why: '오류 로그, 경로 상태, 동기화 상태를 봅니다. 문제가 있으면 먼저 해결한 뒤 진행하세요.',
        cmds: c,
        verify: ['errpt에 최근 디스크/FC 하드웨어 오류(PERM)가 없을 것', 'lspath 결과에 Enabled가 아닌 경로가 없을 것', 'lsvg 결과 STALE PPs: 0'].concat(units.some((u) => /^gpfs/.test(u.kind)) ? ['mmgetstate 모든 노드 active, mmlsdisk -e 결과 없음'] : []),
      });
    }
  }

  // ============================================================ 2. prep
  function phasePrep(P) {
    const A = P.A;
    // --- storage team
    P.add({ phase: 2, order: -10, host: '스토리지/SAN', runAs: '스토리지 담당', title: '신규 LUN 생성·조닝·매핑',
      why: '아래 "신규 LUN 요청서" 표대로 LUN을 만들고 각 서버(또는 VIOS)의 WWPN에 매핑합니다. 두 패브릭 모두 조닝하세요.',
      cmds: ['# 요청서 표 참조 (크기는 기존 LUN 이상, 공유 LUN은 표에 적힌 모든 호스트에 같은 LUN으로 매핑)',
        '# NPIV LPAR는 가상 WWPN 쌍(활성/대기)을 모두 조닝해야 LPM이 됩니다. HMC에서 확인:',
        '#   lshwres -m <관리 시스템> -r virtualio --rsubtype fc --level lpar -F lpar_name,wwpns'],
      verify: ['스토리지 쪽에서 호스트별 매핑 목록과 LUN 일련번호(NAA)를 받아 둘 것'] });

    // per host: which new disks will appear, which attrs to set
    const perHost = {};
    const want = (hn) => (perHost[hn] = perHost[hn] || { news: [], attrs: [], pvid: [], odm: [], ph: false, vmaps: [] });
    for (const u of A.units) {
      const shared = u.hosts.length > 1 || ['gpfs-fs', 'gpfs-tb', 'asm-dg', 'caa', 'shared-vg'].includes(u.kind);
      for (const it of u.items) {
        if (!it.pair) continue;
        for (const [hn, nn] of Object.entries(it.pair.names)) {
          const w = want(hn);
          const ph = /^</.test(nn);
          w.news.push(nn);
          if (ph) w.ph = true;
          const viaVios = ph && (it.pair.vmap || []).length > 0; // vSCSI client: handled after VIOS mapping
          const ap = viaVios ? { ch: [] } : attrPlan(A, hn, ph ? null : nn, it.names[hn], shared);
          if (ap.odm) w.odm.push(nn);
          if (ap.ch.length) w.attrs.push({ disk: nn, ch: ap.ch, vios: false });
          else if (ph && !(it.pair.vmap || []).length) w.attrs.push({ disk: nn, ch: shared ? [['reserve_policy', 'no_reserve']] : [], vios: false, ph: true, oldQd: (A.by[hn].disks[it.names[hn]] || {}).qd });
          if (['rootvg', 'vg', 'shared-vg', 'caa'].includes(u.kind)) w.pvid.push({ disk: nn, unit: u });
        }
        for (const vm of it.pair.vmap || []) {
          const w = want(vm.vios);
          w.vmaps.push(Object.assign({ unit: u }, vm));
          const nd = A.by[vm.vios].disks[vm.disk];
          const ch = [];
          if (!nd || nd.reserve !== 'no_reserve') ch.push(['reserve_policy', 'no_reserve']);
          const od = A.by[vm.vios].disks[vm.oldDisk];
          if (od && od.qd && nd && nd.qd != null && nd.qd < od.qd) ch.push(['queue_depth', String(od.qd)]);
          if (nd && nd.driver === 'AIXPCM' && nd.algorithm === 'fail_over') ch.push(['algorithm', 'shortest_queue']);
          if (ch.length) w.attrs.push({ disk: vm.disk, ch, vios: true });
        }
      }
    }
    const hostSeq = A.hosts.filter((h) => perHost[h.name]).sort((a, b) => (a.role === 'vios' ? 0 : 1) - (b.role === 'vios' ? 0 : 1));
    for (const h of hostSeq) {
      const w = perHost[h.name];
      const vios = h.role === 'vios';
      const news = S.uniq(w.news.filter((n) => !/^</.test(n)));
      const viosNews = S.uniq(w.vmaps.map((v) => v.disk).filter((n) => !/^</.test(n)));
      const lpOrder = vios ? 0 : 10;
      const vscsiClient = !vios && w.news.some((n) => /^</.test(n)) && A.units.some((u) => u.items.some((it) => it.pair && (it.pair.vmap || []).length && it.pair.names[h.name]));
      const vqd = Math.min(...A.units.flatMap((u) => u.items).filter((it) => it.pair && it.pair.names[h.name]).flatMap((it) => (it.pair.vmap || []).map((v) => (A.by[v.vios].disks[v.disk] || {}).qd)).filter(Boolean));
      // discovery
      const cmds = vios ? ['# padmin', 'cfgdev', 'lsdev -type disk'] : ['cfgmgr', 'lsdev -Cc disk', 'lspv'];
      const disksToShow = vios ? viosNews.concat(news) : news;
      for (const d of disksToShow) cmds.push(vios ? `chkdev -dev ${d} -verbose | grep -E "IDENTIFIER|PHYS2VIRT|PVID|VTD"` : `lsmpio -ql ${d} | grep -E "Vendor|Capacity|Serial"; lspath -l ${d}`);
      if (w.ph && !vios && !vscsiClient) cmds.push('lspv | grep -w None   # 새로 보이는 디스크 = PVID none, VG None', '# 신규 LUN이 보이면 collect.sh를 다시 돌려 MAKUS NEXUS AIX에 넣으세요. <NEW:...> 자리에 실제 이름이 채워집니다.');
      if (vscsiClient) {
        // vSCSI client: discovery must happen after the VIOS mapping
        P.add({ phase: 2, order: lpOrder + 5, host: h.name, runAs: 'root', title: 'VIOS 매핑 후 신규 vSCSI 디스크 인식',
          why: 'VIOS에서 mkvdev를 끝낸 뒤 실행합니다. 새 hdisk가 생기면 경로(vscsi0, vscsi1)가 둘 다 Enabled인지 봅니다.',
          cmds: ['cfgmgr', 'lspv | grep -w None', 'lscfg -l "hdisk*" | grep -i virtual   # 위치 코드 끝 -L8x... = VIOS lsmap의 LUN 번호',
            'lspath | grep vscsi',
            `chdev -l <신규 hdisk> -a queue_depth=${isFinite(vqd) ? vqd : '<VIOS 백엔드 값>'} -a hcheck_interval=60   # vSCSI 기본값(queue_depth 3, hcheck 0)을 VIOS에 맞춤`,
            '# 확인한 hdisk 이름으로 collect.sh를 다시 돌리면 <NEW:...> 자리가 실제 이름으로 채워집니다.'],
          verify: ['새 디스크마다 vscsi0, vscsi1 두 경로가 Enabled'],
          rollback: ['rmdev -dl <신규 hdisk>   # LPAR에서 지운 뒤 VIOS에서 rmvdev'] });
      } else if (news.length || viosNews.length || w.ph) {
        P.add({ phase: 2, order: lpOrder, host: h.name, runAs: vios ? 'padmin' : 'root', title: '신규 LUN 인식',
          why: '스토리지 매핑이 끝난 뒤 장치를 다시 검색합니다. 크기·일련번호·경로 수가 요청서와 같은지 봅니다.',
          cmds, verify: ['신규 디스크마다 경로 2개 이상 Enabled', '크기·일련번호가 요청서와 일치', 'PVID none / VG None (아직 아무 데도 쓰이지 않음)'],
          rollback: [vios ? 'rmdev -dev <신규 hdisk>' : 'rmdev -dl <신규 hdisk>   # 잘못 매핑된 경우, 스토리지 매핑 해제 전에'] });
      }
      if (w.odm.length) {
        P.add({ phase: 2, order: lpOrder + 1, host: h.name, runAs: 'root', title: '스토리지 벤더 ODM 설치 (필수)', warn: true,
          why: `${w.odm.join(', ')}이(가) "Other FC SCSI Disk"로 보입니다. 벤더 ODM(호스트 연결 패키지)이 없으면 경로 정책·reserve·queue_depth가 기본값(single_path, 작은 queue_depth)으로 잡힙니다.`,
          cmds: ['# 벤더 ODM 패키지 설치 (예: Pure = devices.fcp.disk.pure.flasharray.mpio.rte)', 'installp -acgXd /tmp/odm all', ...w.odm.map((d) => `rmdev -dl ${d}`), 'cfgmgr', ...w.odm.map((d) => `lsdev -l ${d}`)],
          verify: ['신규 디스크 설명이 벤더 이름(예: PURE MPIO Drive)으로 바뀜'], rollback: ['installp -u <ODM 패키지>   # 신규 디스크를 쓰기 전이라면 가능'] });
      }
      // attributes
      const attrs = w.attrs.filter((a) => a.vios === vios || (!vios && !a.vios));
      const lines = [];
      const seen = new Set();
      for (const a of attrs) {
        if (seen.has(a.disk)) continue;
        seen.add(a.disk);
        if (a.ph) { const ch = a.ch.concat(a.oldQd ? [['queue_depth', String(a.oldQd)]] : []); if (ch.length) lines.push(chdevAix(a.disk, ch) + '   # 실제 이름 확인 후, 현재값과 다를 때만'); continue; }
        lines.push((vios ? chdevVios(a.disk, a.ch) : chdevAix(a.disk, a.ch)) + (/^</.test(a.disk) ? '   # 실제 이름 확인 후, 현재값과 다를 때만' : ''));
      }
      if (lines.length) {
        P.add({ phase: 2, order: lpOrder + 2, host: h.name, runAs: vios ? 'padmin' : 'root', title: '신규 디스크 속성 설정',
          why: '아직 아무도 쓰지 않는 디스크이므로 바로 바뀝니다. 공유 디스크(GPFS·PowerHA·RAC·VIOS 백엔드)는 reserve_policy=no_reserve가 필수이고, queue_depth는 기존 디스크보다 작지 않게 맞춥니다.',
          cmds: lines.concat(S.uniq(attrs.map((a) => a.disk)).map((d) => vios ? `lsdev -dev ${d} -attr | grep -E "reserve|queue_depth|algorithm"` : `lsattr -El ${d} -a reserve_policy -a queue_depth -a algorithm`)),
          verify: ['lsattr 결과가 위에서 지정한 값과 같음'],
          rollback: S.uniq(attrs.map((a) => a.disk)).map((d) => `# ${d}: 위 값을 원래 값으로 다시 chdev (디스크를 쓰기 전이므로 바로 적용)`) });
      }
      // VIOS mapping
      if (vios && w.vmaps.length) {
        const mk = [], rb = [];
        const seenV = new Set();
        for (const vm of w.vmaps) {
          if (seenV.has(vm.disk)) continue;
          seenV.add(vm.disk);
          const vtd = vtdName(vm.oldVtd);
          mk.push(`mkvdev -vdev ${vm.disk} -vadapter ${vm.vhost} -dev ${vtd}   # ${vm.client}:${vm.lparDisk} 대체 (기존 ${vm.oldVtd} = ${vm.oldDisk})`);
          rb.push(`rmvdev -vtd ${vtd}`);
        }
        P.add({ phase: 2, order: 3, host: h.name, runAs: 'padmin', title: '신규 LUN을 클라이언트 LPAR에 매핑 (vSCSI)',
          why: '기존 VTD 옆에 새 VTD를 하나 더 만듭니다. 듀얼 VIOS라면 두 VIOS 모두 같은 LUN을 매핑해야 클라이언트에 경로 2개가 생깁니다.',
          cmds: mk.concat(S.uniq(w.vmaps.map((v) => `lsmap -vadapter ${v.vhost}`))),
          verify: ['새 VTD Status Available, Backing device = 신규 hdisk'], rollback: rb });
      }
      // PVIDs for LVM use (not for GPFS/ASM/raw)
      const pv = w.pvid.filter((x) => !/^</.test(x.disk) || !vscsiClient);
      if (pv.length && !vios) {
        const sharedHosts = pv.some((x) => x.unit.hosts.length > 1);
        P.add({ phase: 2, order: lpOrder + 6, host: h.name, runAs: 'root', title: 'LVM용 신규 디스크에 PVID 부여',
          why: sharedHosts ? '공유 디스크는 노드마다 실행합니다. 첫 노드가 디스크에 PVID를 쓰고, 나머지 노드는 같은 PVID를 읽어 옵니다.' : 'extendvg가 자동으로 부여하지만, 미리 넣어 두면 다른 노드·재수집에서 디스크를 찾기 쉽습니다.',
          cmds: S.uniq(pv.map((x) => `chdev -l ${x.disk} -a pv=yes`)).concat(['lspv']),
          verify: sharedHosts ? ['모든 노드에서 같은 LUN이 같은 PVID로 보임'] : ['lspv에 PVID가 보임'],
          rollback: ['# 필요 시 chdev -l <hdisk> -a pv=clear (VG에 넣기 전까지만)'] });
      }
    }

    // GPFS NSD creation
    for (const u of A.units.filter((u) => u.kind === 'gpfs-fs' || u.kind === 'gpfs-tb')) {
      const isTb = u.kind === 'gpfs-tb';
      const tag = isTb ? 'tb' : u.gpfs.fs.name;
      const file = `/tmp/nexus_aix_${tag}_nsd.stanza`;
      const st = [];
      u.items.forEach((it, i) => {
        const dev = it.pair.names[u.primary];
        it.newNsd = isTb ? `tb_n${String(i + 1).padStart(2, '0')}` : `${u.gpfs.fs.name}_n${String(i + 1).padStart(2, '0')}`;
        st.push(`%nsd: device=/dev/${dev}`, `  nsd=${it.newNsd}`);
        if (it.role.servers && it.role.servers.length) st.push(`  servers=${it.role.servers.join(',')}`);
        if (!isTb) st.push(`  usage=${it.role.meta && it.role.data ? 'dataAndMetadata' : it.role.meta ? 'metadataOnly' : it.role.data ? 'dataOnly' : 'descOnly'}`, `  failureGroup=${it.role.fg}`, `  pool=${it.role.pool || 'system'}`);
        st.push('');
      });
      P.add({ phase: 2, order: 20, host: u.primary, runAs: 'root', title: `GPFS 신규 NSD 생성 (${isTb ? 'tiebreaker' : u.gpfs.fs.name})`, unit: u.id,
        why: `기존 NSD의 서버 목록·용도·failure group·pool을 그대로 복사한 스탠자 파일로 NSD를 만듭니다. 모든 노드에서 신규 LUN이 보이고 reserve_policy=no_reserve인 상태여야 합니다.`,
        cmds: [`cat > ${file} <<'EOF'`, ...st, 'EOF', `mmcrnsd -F ${file} -v yes`, 'mmlsnsd -X | grep -E "' + u.items.map((it) => it.newNsd).join('|') + '"'],
        verify: ['신규 NSD가 모든 노드에서 올바른 hdisk로 매핑됨 (mmlsnsd -X)', '파일시스템 열에 (free disk)로 표시'],
        rollback: [`mmdelnsd "${u.items.map((it) => it.newNsd).join(';')}"`] });
    }
    // ASM candidate disks: ownership on every node
    for (const u of A.units.filter((u) => u.kind === 'asm-dg')) {
      for (const hn of u.hosts) {
        const h = A.by[hn];
        const cmds = [];
        const renamed = u.items.filter((it) => !/^hdisk/.test(it.names[hn]));
        let next = nextRendev(h, renamed.map((it) => it.names[hn]));
        for (const it of u.items) {
          const nn = it.pair.names[hn];
          const owner = it.role.owner || 'grid', group = it.role.group || 'asmadmin';
          let dev = nn;
          if (renamed.length && /^hdisk|^</.test(nn) && next) { dev = next(); cmds.push(`rendev -l ${nn} -n ${dev}   # 기존 이름 규칙(${it.names[hn]})에 맞춤`); }
          it.asmPath = it.asmPath || {};
          it.asmPath[hn] = '/dev/r' + dev;
          cmds.push(`lquerypv -h /dev/${dev} 80 10   # 빈 디스크인지(전부 0) 확인`, `chown ${owner}:${group} /dev/r${dev}`, `chmod 660 /dev/r${dev}`);
        }
        cmds.push(`ls -l ${u.items.map((it) => it.asmPath[hn]).join(' ')}`);
        P.add({ phase: 2, order: 21, host: hn, runAs: 'root', title: `ASM 후보 디스크 준비 (${u.asm.dg})`, unit: u.id,
          why: 'ASM 디스크에는 PVID를 절대 넣지 마세요(chdev pv=yes 금지). 소유자·권한은 기존 ASM 디스크와 같게 맞춥니다.' + (u.hosts.length > 1 ? ' RAC는 모든 노드에서 같은 이름이 되도록 rendev를 권장합니다.' : ''),
          cmds, verify: ['ls -l 결과 소유자/권한이 기존 ASM 디스크와 같음', 'kfod disks=all 또는 v$asm_disk에서 CANDIDATE로 보임'],
          rollback: ['# 디스크그룹에 넣기 전이므로 chown root:system 으로 되돌리면 됨'] });
      }
    }
  }
  function vtdName(old) { const b = ('n_' + old).slice(0, 15); return b; }
  function nextRendev(h, olds) {
    if (!olds.length) return null;
    const m = /^(.*?)(\d+)$/.exec(olds[0]);
    if (!m) return null;
    const prefix = m[1], width = m[2].length;
    let max = 0;
    for (const n of Object.keys(h.disks)) { const x = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$').exec(n); if (x) max = Math.max(max, +x[1]); }
    return () => prefix + String(++max).padStart(width, '0');
  }

  // ============================================================ 3. move
  function phaseMove(P, u) {
    const A = P.A;
    const hn = u.primary;
    const NEW = newNames(u, hn), OLD = oldNames(u, hn);
    const sizeMB = u.items.reduce((a, it) => a + (it.lun.sizeMB || 0), 0);
    switch (u.kind) {
      case 'rootvg': case 'vg': case 'vios-vg': {
        const vg = u.vg;
        const usedMB = vg.usedPP && vg.ppMB ? vg.usedPP * vg.ppMB : sizeMB;
        const root = u.kind === 'rootvg';
        const pre = u.kind === 'vios-vg' ? ['oem_setup_env   # VIOS에서는 root 셸에서 실행'] : [];
        if (vg.copies >= 2) {
          u.method = 'migratepv';
          const lim0 = vgLimitFix(u);
          const cmds = pre.concat(lim0 ? lim0.cmds : [], [`extendvg ${vg.name} ${NEW.join(' ')}`]);
          for (const it of u.items) cmds.push(`migratepv ${it.names[hn]} ${it.pair.names[hn]}`);
          if (root) cmds.push(`bosboot -ad /dev/${NEW[0]}`, `bootlist -m normal ${NEW.join(' ')}`, 'bootlist -m normal -o');
          P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, title: `${vg.name}: PV 단위 이동 (migratepv)`,
            why: `이미 미러(사본 ${vg.copies}개)인 VG라서 사본 수를 유지한 채 디스크를 하나씩 옮깁니다. 데이터 ${S.fmtMB(usedMB)}, 참고 시간 ${est(usedMB, 150)}.`,
            cmds, verify: OLD.map((d) => `lspv -l ${d}   # 비어 있어야 함`).concat([`lsvg -p ${vg.name}`]),
            rollback: u.items.map((it) => `migratepv ${it.pair.names[hn]} ${it.names[hn]}`).concat([`reducevg ${vg.name} ${NEW.join(' ')}`]) });
          return;
        }
        u.method = 'mirror';
        const lim = vgLimitFix(u);
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, title: `${vg.name}: 신규 디스크를 VG에 추가`, warn: !!lim,
          why: 'VG에 디스크만 추가합니다. 데이터는 아직 움직이지 않습니다.' + (lim ? ' ' + lim.why : ''),
          cmds: pre.concat(lim ? lim.cmds : [], [`extendvg ${vg.name} ${NEW.join(' ')}`, `lsvg -p ${vg.name}`]),
          verify: [`lsvg -p ${vg.name} 에 신규 디스크가 active로 보임`], rollback: [`reducevg ${vg.name} ${NEW.join(' ')}`] });
        const cmds = [`mirrorvg -s ${vg.name} ${NEW.join(' ')}`, `nohup syncvg -P 8 -v ${vg.name} > /tmp/nexus_aix_syncvg_${vg.name}.log 2>&1 &`,
          `# 진행 확인: 아래 값이 0이 될 때까지 반복`, `lsvg ${vg.name} | grep STALE`];
        if (root) cmds.push(`bosboot -ad /dev/${NEW[0]}`, `bootlist -m normal ${NEW[0]} ${OLD[0]}`, 'bootlist -m normal -o');
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, title: `${vg.name}: 미러 생성·동기화`,
          why: `모든 LV에 신규 디스크 쪽 사본을 하나 더 만듭니다(업무 중 가능). 데이터 ${S.fmtMB(usedMB)}, 참고 시간 ${est(usedMB, 150)} (스토리지 성능에 따라 다름). mirrorvg는 쿼럼을 끄므로 4단계에서 원래 값으로 되돌립니다.` + (root ? ' rootvg는 부트 이미지(bosboot)와 부트 순서(bootlist)도 신규 디스크를 앞에 둡니다.' : ''),
          cmds, verify: [`lsvg ${vg.name} | grep STALE   # STALE PPs: 0`, `lsvg -l ${vg.name}   # 모든 LV의 PPs = LPs x 2, 상태 syncd`].concat(root ? ['bootlist -m normal -o 첫 줄이 ' + NEW[0], 'ipl_varyon -i 에서 ' + NEW[0] + ' BOOT DEVICE = YES'] : []),
          rollback: [`unmirrorvg ${vg.name} ${NEW.join(' ')}`, `reducevg ${vg.name} ${NEW.join(' ')}`].concat(root ? [`bootlist -m normal ${OLD[0]}`, `bosboot -ad /dev/${OLD[0]}`] : []) });
        return;
      }
      case 'shared-vg': {
        const vg = u.vg;
        u.method = 'cspoc';
        const usedMB = vg.usedPP && vg.ppMB ? vg.usedPP * vg.ppMB : sizeMB;
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, title: `${vg.name}: C-SPOC으로 VG 확장·미러`,
          why: `PowerHA 공유 VG는 C-SPOC(cli_*)으로 바꿔야 대기 노드의 ODM도 같이 갱신됩니다. 일반 extendvg/mirrorvg를 쓰면 페일오버 때 VG를 못 올릴 수 있습니다. 활성 노드(${hn})에서 실행합니다. 데이터 ${S.fmtMB(usedMB)}, 참고 시간 ${est(usedMB, 150)}.`,
          cmds: [`${CSPOC}cli_extendvg ${vg.name} ${NEW.join(' ')}`, `${CSPOC}cli_mirrorvg -s ${vg.name} ${NEW.join(' ')}`, `${CSPOC}cli_syncvg -P 8 -v ${vg.name}`, `lsvg ${vg.name} | grep STALE`],
          verify: [`lsvg ${vg.name} | grep STALE   # STALE PPs: 0`, `대기 노드에서 lspv: 신규 디스크가 ${vg.name}로 표시`],
          rollback: [`${CSPOC}cli_unmirrorvg ${vg.name} ${NEW.join(' ')}`, `${CSPOC}cli_reducevg ${vg.name} ${NEW.join(' ')}`] });
        return;
      }
      case 'vios-rootvg': {
        P.add({ phase: 3, host: hn, runAs: 'padmin', unit: u.id, title: 'VIOS rootvg 미러 생성 (mirrorios)',
          why: 'VIOS rootvg는 mirrorios로 미러합니다. -defer를 주면 재부팅하지 않습니다. 클라이언트 서비스에는 영향이 없습니다.',
          cmds: [`extendvg -f rootvg ${NEW.join(' ')}`, `mirrorios -defer -f ${NEW.join(' ')}`, 'lsvg -lv rootvg', 'bootlist -mode normal -ls'],
          verify: ['lsvg -lv rootvg: 모든 LV 상태 syncd', 'bootlist에 신규 디스크 포함'],
          rollback: [`unmirrorios ${NEW.join(' ')}`, `reducevg rootvg ${NEW.join(' ')}`] });
        return;
      }
      case 'gpfs-fs': {
        const fs = u.gpfs.fs;
        const file = `/tmp/nexus_aix_${fs.name}_nsd.stanza`;
        const oldList = u.items.map((it) => it.role.nsd).join(';');
        const nodes = u.hosts.join(',');
        u.method = 'mmadddisk + empty + restripe';
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, title: `${fs.name}: 신규 NSD 추가`,
          why: '신규 NSD를 파일시스템에 넣습니다(업무 중 가능). failure group은 기존 디스크와 같게 했으므로 복제(replica) 배치도 유지됩니다.',
          cmds: [`mmadddisk ${fs.name} -F ${file} -v yes`, `mmlsdisk ${fs.name} -L`, `mmdf ${fs.name}`],
          verify: [`mmlsdisk ${fs.name} -L: 신규 NSD ready/up`], rollback: [`mmdeldisk ${fs.name} "${u.items.map((it) => it.newNsd).join(';')}"`] });
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, title: `${fs.name}: 기존 NSD 비우기 (데이터 이동)`,
          why: `기존 NSD를 empty 상태로 바꿔 새 데이터가 쌓이지 않게 하고, mmrestripefs -r로 데이터를 신규 NSD로 옮깁니다. 중단돼도 다시 실행하면 이어서 진행합니다. 데이터 이동량은 최대 ${S.fmtMB(sizeMB)}, 참고 시간 ${est(sizeMB, 300)}. I/O 부하가 생기니 -N으로 작업 노드를 정하세요.`,
          cmds: [`mmchdisk ${fs.name} empty -d ${q(oldList)}`, `nohup mmrestripefs ${fs.name} -r -N ${nodes} > /tmp/nexus_aix_restripe_${fs.name}.log 2>&1 &`, `mmlsdisk ${fs.name} -L`, `mmdf ${fs.name}   # 기존 NSD의 사용량이 0에 가까워지는지 확인`].concat(repNote(fs)),
          verify: [`mmdf ${fs.name}: 기존 NSD free = 거의 전체`, `mmlsdisk ${fs.name} -L: 기존 NSD 상태 emptied`],
          rollback: [`mmchdisk ${fs.name} start -d ${q(oldList)}   # 또는 resume; 기존 NSD를 다시 쓰게 함`] });
        return;
      }
      case 'gpfs-tb': {
        const g = u.gpfs.cluster.g;
        const newTb = u.gpfs.tiebreakers.map((t) => { const it = u.items.find((x) => x.role.nsd === t); return it ? it.newNsd : t; });
        const online = g.repo !== 'server-based';
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, downtime: !online, title: 'GPFS tiebreaker 디스크 교체',
          why: online ? 'CCR 저장소를 쓰는 클러스터는 GPFS가 떠 있는 상태로 tiebreaker를 바꿀 수 있습니다. 2노드 클러스터의 쿼럼이 tiebreaker에 달려 있으니 모든 노드가 active일 때 하세요.'
            : '서버 기반 저장소(CCR 아님) 클러스터는 tiebreaker를 바꾸려면 GPFS를 전 노드에서 내려야 합니다(다운타임).',
          cmds: (online ? [] : ['mmshutdown -a']).concat([`mmchconfig tiebreakerDisks=${q(newTb.join(';'))}`], online ? [] : ['mmstartup -a'], ['mmlsconfig tiebreakerDisks', 'mmgetstate -a']),
          verify: ['mmlsconfig tiebreakerDisks = 신규 NSD', 'mmgetstate -a 모든 노드 active'], rollback: [`mmchconfig tiebreakerDisks=${q(u.gpfs.tiebreakers.join(';'))}`] });
        return;
      }
      case 'asm-dg': {
        const dg = u.asm.dg;
        const red = /NORMAL|HIGH/i.test(u.asm.redundancy || '');
        const all = u.asm.all.filter((a) => a.name);
        let maxNo = Math.max(-1, ...all.map((a) => { const m = /_(\d+)$/.exec(a.name); return m ? +m[1] : -1; }));
        for (const it of u.items) it.newAsmName = `${dg}_${String(++maxNo).padStart(4, '0')}`;
        const adds = [];
        if (red) {
          const byFg = {};
          for (const it of u.items) (byFg[it.role.fg || it.role.asmName] = byFg[it.role.fg || it.role.asmName] || []).push(it);
          for (const [fg, its] of Object.entries(byFg)) adds.push(`  ADD FAILGROUP ${fg} DISK ` + its.map((it) => `'${(it.asmPath || {})[hn] || '/dev/r' + it.pair.names[hn]}' NAME ${it.newAsmName}`).join(', '));
        } else adds.push('  ADD DISK ' + u.items.map((it) => `'${(it.asmPath || {})[hn] || '/dev/r' + it.pair.names[hn]}' NAME ${it.newAsmName}`).join(',\n           '));
        const sql = [`ALTER DISKGROUP ${dg}`, ...adds, `  DROP DISK ${u.items.map((it) => it.role.asmName).join(', ')}`, '  REBALANCE POWER 8;'];
        u.method = 'ADD+DROP 한 번에 리밸런스';
        P.add({ phase: 3, host: hn, runAs: 'grid', unit: u.id, title: `ASM ${dg}: 디스크 추가·기존 디스크 제거 (리밸런스)`,
          why: `추가와 삭제를 한 문장으로 실행해 리밸런스를 한 번만 합니다. 업무 중 가능하며, POWER 값(1~11)으로 속도와 부하를 조절합니다. 데이터 최대 ${S.fmtMB(sizeMB)}, 참고 시간 ${est(sizeMB, 200)}.` + (red ? ' NORMAL/HIGH 이중화이므로 failure group을 기존과 같게 지정했습니다.' : ''),
          cmds: ['su - grid', 'sqlplus / as sysasm', ...sql, 'SELECT group_number, operation, state, power, est_minutes FROM v$asm_operation;'],
          verify: ['v$asm_operation 결과 없음(리밸런스 끝)', `SELECT name, path, header_status FROM v$asm_disk; → 기존 디스크 FORMER, 신규 디스크 MEMBER`].concat(u.asm.votes.length ? ['crsctl query css votedisk: 투표 디스크가 신규 디스크에 있음'] : []),
          rollback: [`ALTER DISKGROUP ${dg} UNDROP DISKS;   -- 리밸런스가 끝나기 전에만 가능`, `ALTER DISKGROUP ${dg} DROP DISK ${u.items.map((it) => it.newAsmName).join(', ')} REBALANCE POWER 8;`] });
        return;
      }
      case 'raw-hdisk': {
        u.method = 'dd (DB 중지)';
        const cmds = ['# 1) DBA가 DB를 정상 종료 (shutdown immediate) — 이 디스크를 쓰는 모든 인스턴스', '# 2) 1:1 블록 복사'];
        const ver = [], sw = [], rb = [];
        for (const it of u.items) {
          const o = it.names[hn], n = it.pair.names[hn];
          const mb = it.lun.sizeMB || '<기존 크기(MB)>';
          cmds.push(`dd if=/dev/r${o} of=/dev/r${n} bs=1024k   # ${S.fmtMB(it.lun.sizeMB)}, 참고 ${est(it.lun.sizeMB, 300)}`);
          ver.push(`dd if=/dev/r${o} bs=1024k count=${mb} 2>/dev/null | cksum`, `dd if=/dev/r${n} bs=1024k count=${mb} 2>/dev/null | cksum   # 위와 같아야 함`);
          if (it.role.links && it.role.links.length) {
            for (const l of it.role.links) { sw.push(`ln -sf /dev/r${n} ${l}`); rb.push(`ln -sf /dev/r${o} ${l}`); }
            sw.push(`chown ${it.role.owner || 'oracle'}:${it.role.group || 'dba'} /dev/r${n}`, `chmod 660 /dev/r${n}`);
          } else {
            sw.push(`rmdev -dl ${o}   # DB가 /dev/r${o}를 직접 참조하므로 이름을 넘겨줌`, `rendev -l ${n} -n ${o}`, `chown ${it.role.owner || 'oracle'}:${it.role.group || 'dba'} /dev/r${o}`, `chmod 660 /dev/r${o}`);
            rb.push(`# rendev 후 되돌리기: rendev -l ${o} -n ${n}; cfgmgr로 기존 디스크를 다시 올린 뒤 rendev로 ${o} 이름 복구`);
          }
        }
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, downtime: true, title: 'Oracle raw 디스크 복사 (다운타임)',
          why: 'LVM 없이 Oracle이 hdisk를 직접 쓰므로 온라인 미러가 불가능합니다. DB를 내린 상태에서 dd로 통째로 복사하고, 장치 이름(심볼릭 링크 또는 rendev)을 바꿔 DB가 신규 디스크를 보게 합니다. 기존 디스크는 건드리지 않으므로 바로 되돌릴 수 있습니다. 온라인이 꼭 필요하면 DBA와 RMAN/ALTER DATABASE MOVE DATAFILE(12c 이상)을 검토하세요.',
          cmds: cmds.concat(['# 3) 복사 검증 (선택, 복사 시간만큼 걸림)'], ver, ['# 4) DB가 신규 디스크를 보도록 전환'], sw, ['# 5) DBA가 DB 기동 후 alert log 확인']),
          verify: ['cksum 값 일치', 'ls -l 로 링크·권한 확인', 'DB 정상 기동, alert log 오류 없음'],
          rollback: ['# DB 중지 후', ...rb, '# DB 기동 (기존 디스크는 그대로 남아 있음)'] });
        return;
      }
      case 'caa': {
        const nn = NEW[0];
        P.add({ phase: 3, host: hn, runAs: 'root', unit: u.id, title: 'CAA 저장소 디스크 교체',
          why: 'PowerHA 7.x의 저장소(repository) 디스크를 신규 LUN으로 바꿉니다. 클러스터가 STABLE일 때 실행하고, 모든 노드에서 신규 디스크가 보여야 합니다.',
          cmds: [`clmgr add repository ${nn}   # 백업 저장소로 먼저 등록`, `clmgr replace repository ${nn}`, 'clmgr query repository', 'lscluster -d | grep -E "hdisk|Type"'],
          verify: ['lscluster -d: 신규 디스크 Type REPDISK, State UP', '모든 노드 lspv: 신규 디스크가 caavg_private'],
          rollback: [`clmgr replace repository ${OLD[0]}`] });
        return;
      }
      case 'vios-map': {
        P.add({ phase: 3, host: u.hosts.join(', '), runAs: 'padmin', unit: u.id, warn: true, title: `클라이언트 LPAR ID ${u.clientId}: 수집 자료 없음`,
          why: '이 VIOS 매핑의 클라이언트 LPAR 수집 결과가 없어 데이터 이전 명령을 만들 수 없습니다. 해당 LPAR에서 collect.sh를 실행해 함께 넣어 주세요.',
          cmds: u.items.map((it) => `# ${Object.entries(it.names).map(([v, d]) => v + ':' + d).join(' ')}  (VTD ${it.role.vtd}, ${it.role.vhost})`) });
        return;
      }
      default:
    }
  }

  // non-scalable VG: a bigger new LUN may exceed "MAX PPs per PV"
  function vgLimitFix(u) {
    const v = u.vg;
    if (!v.maxPPpv || !v.ppMB) return null;
    const need = Math.max(0, ...u.items.map((it) => (it.pair && it.pair.lun && it.pair.lun.sizeMB ? Math.floor(it.pair.lun.sizeMB / v.ppMB) : 0)));
    if (need <= v.maxPPpv) return null;
    const f = Math.ceil(need / 1016);
    const maxPV = Math.floor((v.vgType === 'big' ? 128 : 32) / f);
    if (maxPV < v.pvs.length + u.items.length) return { why: `신규 LUN이 커서 PV당 PP 한도(${v.maxPPpv})를 넘고, 계수 조정으로도 PV 수가 모자랍니다. varyoffvg 후 chvg -G(scalable 전환)가 필요합니다(다운타임).`, cmds: [`# 다운타임: umount → varyoffvg ${v.name} → chvg -G ${v.name} → varyonvg ${v.name} → mount`] };
    return { why: `신규 LUN에 PP가 ${need}개 필요해서 PV당 한도(${v.maxPPpv})를 먼저 늘립니다. chvg -t ${f}는 온라인으로 되고, 최대 PV 수가 ${maxPV}개로 줄어듭니다.`, cmds: [`chvg -t ${f} ${v.name}   # PV당 최대 PP ${1016 * f}개, 최대 PV ${maxPV}개`] };
  }

  // ============================================================ 4. cut
  function phaseCut(P, u) {
    const A = P.A;
    const hn = u.primary;
    const NEW = newNames(u, hn), OLD = oldNames(u, hn);
    switch (u.kind) {
      case 'rootvg': case 'vg': case 'vios-vg': {
        const vg = u.vg;
        const root = u.kind === 'rootvg';
        if (u.method === 'migratepv') {
          P.add({ phase: 4, host: hn, runAs: 'root', unit: u.id, title: `${vg.name}: 기존 디스크를 VG에서 제거`,
            cmds: OLD.map((d) => `lspv -l ${d}   # 비어 있어야 함`).concat(root ? OLD.map((d) => `chpv -c ${d}`) : [], [`reducevg ${vg.name} ${OLD.join(' ')}`, `lsvg -p ${vg.name}`]),
            verify: [`lsvg -p ${vg.name}: 신규 디스크만 남음`], rollback: [`extendvg ${vg.name} ${OLD.join(' ')}   # 기존 LUN 매핑이 살아 있을 때만`] });
          return;
        }
        const cmds = [`unmirrorvg ${vg.name} ${OLD.join(' ')}`];
        OLD.forEach((d) => cmds.push(`lspv -l ${d}   # 비어 있어야 함`));
        if (root) {
          cmds.push(`# lg_dumplv 등이 남아 있으면: sysdumpdev -P -p /dev/sysdumpnull; migratepv -l lg_dumplv ${OLD[0]} ${NEW[0]}; sysdumpdev -P -p /dev/lg_dumplv`);
          OLD.forEach((d) => cmds.push(`chpv -c ${d}`));
        }
        cmds.push(`reducevg ${vg.name} ${OLD.join(' ')}`);
        if (vg.quorum === 'Enabled') cmds.push(`chvg -Qy ${vg.name}   # 원래 쿼럼 설정(Enabled)으로 복구 (AIX 7.x는 즉시 적용)`);
        if (root) cmds.push(`bosboot -ad /dev/${NEW[0]}`, `bootlist -m normal ${NEW[0]}`, 'bootlist -m normal -o', 'ipl_varyon -i');
        cmds.push(`lsvg -p ${vg.name}`);
        P.add({ phase: 4, host: hn, runAs: 'root', unit: u.id, title: `${vg.name}: 기존 디스크 사본 제거`,
          why: '기존 디스크 쪽 사본만 지우고 VG에서 뺍니다. 3단계 STALE 0을 확인한 뒤 실행하세요. 이후 되돌리려면 다시 미러해야 합니다.' + (root ? ' rootvg는 부트 레코드를 지우고(chpv -c) 신규 디스크로 부트 이미지와 부트 순서를 다시 만듭니다.' : ''),
          cmds, verify: [`lsvg -p ${vg.name}: 신규 디스크만 남음`, `lsvg -l ${vg.name}: PPs = LPs`].concat(root ? ['bootinfo -b / bootlist -m normal -o = ' + NEW[0]] : []),
          rollback: [`extendvg ${vg.name} ${OLD.join(' ')}`, `mirrorvg ${vg.name} ${OLD.join(' ')}   # 기존 LUN 매핑이 살아 있을 때만`] });
        return;
      }
      case 'shared-vg': {
        const vg = u.vg;
        P.add({ phase: 4, host: hn, runAs: 'root', unit: u.id, title: `${vg.name}: C-SPOC으로 기존 디스크 제거`,
          why: '활성 노드에서 C-SPOC으로 실행하면 모든 노드의 VG 정보가 함께 갱신됩니다. 마지막에 클러스터 검증·동기화를 합니다.',
          cmds: [`${CSPOC}cli_unmirrorvg ${vg.name} ${OLD.join(' ')}`, `${CSPOC}cli_reducevg ${vg.name} ${OLD.join(' ')}`].concat(vg.quorum === 'Enabled' ? [`${CSPOC}cli_chvg -Qy ${vg.name}`] : [], ['clmgr verify cluster', 'clmgr sync cluster', `lsvg -p ${vg.name}`]),
          verify: ['clmgr verify cluster 오류 없음', `모든 노드 lspv: ${vg.name}에 신규 디스크만`],
          rollback: [`${CSPOC}cli_extendvg ${vg.name} ${OLD.join(' ')}`, `${CSPOC}cli_mirrorvg ${vg.name} ${OLD.join(' ')}`] });
        return;
      }
      case 'vios-rootvg': {
        P.add({ phase: 4, host: hn, runAs: 'padmin', unit: u.id, title: 'VIOS rootvg: 기존 디스크 제거',
          cmds: [`unmirrorios ${OLD.join(' ')}`, `reducevg rootvg ${OLD.join(' ')}`, `bootlist -mode normal ${NEW.join(' ')}`, 'bootlist -mode normal -ls', '# 부트 이미지 재생성·쿼럼 복구 (root)', 'oem_setup_env', `bosboot -ad /dev/${NEW[0]}`].concat(!u.vg || u.vg.quorum !== 'Disabled' ? ['chvg -Qy rootvg   # mirrorios가 끈 쿼럼을 원래(Enabled)대로'] : [], ['exit']),
          verify: ['lsvg -pv rootvg: 신규 디스크만', 'bootlist -mode normal -ls = 신규 디스크'],
          rollback: [`extendvg -f rootvg ${OLD.join(' ')}`, `mirrorios -defer -f ${OLD.join(' ')}`] });
        return;
      }
      case 'gpfs-fs': {
        const fs = u.gpfs.fs;
        const oldList = u.items.map((it) => it.role.nsd).join(';');
        P.add({ phase: 4, host: hn, runAs: 'root', unit: u.id, title: `${fs.name}: 기존 NSD 삭제`,
          why: 'mmdeldisk는 남은 데이터가 있으면 옮긴 뒤 지웁니다. 파일시스템 디스크립터(desc)도 자동으로 신규 NSD로 옮겨 갑니다. 그다음 NSD 정의를 지우고, 한가한 시간에 -b로 균형을 맞춥니다.',
          cmds: [`mmdeldisk ${fs.name} ${q(oldList)} -N ${u.hosts.join(',')}`, `mmdelnsd ${q(oldList)}`, `mmlsdisk ${fs.name} -L   # desc 표시가 신규 NSD에 있는지`, `# (권장, 업무 영향 적은 시간) mmrestripefs ${fs.name} -b -N ${u.hosts.join(',')}`],
          verify: [`mmlsdisk ${fs.name} -L: 신규 NSD만, 모두 ready/up`, 'mmlsnsd: 기존 NSD 없음'],
          rollback: ['# mmdelnsd 전이라면: mmadddisk로 기존 NSD를 다시 추가 가능', '# mmdelnsd 후라면: 기존 hdisk로 mmcrnsd 후 mmadddisk'] });
        return;
      }
      case 'gpfs-tb': case 'gpfs-free': {
        const list = u.items.map((it) => it.role.nsd).join(';');
        P.add({ phase: 4, host: hn, runAs: 'root', unit: u.id, title: u.kind === 'gpfs-tb' ? '기존 tiebreaker NSD 삭제' : '사용하지 않는 기존 NSD 삭제',
          cmds: [`mmdelnsd ${q(list)}`, 'mmlsnsd'], verify: ['mmlsnsd: 기존 NSD 없음'], rollback: ['# 기존 hdisk로 mmcrnsd 다시 실행'] });
        return;
      }
      case 'asm-dg': {
        P.add({ phase: 4, host: hn, runAs: 'grid', unit: u.id, title: `ASM ${u.asm.dg}: 기존 디스크 이탈 확인`,
          why: '리밸런스가 끝나야 기존 디스크가 FORMER가 됩니다. FORMER가 아닌 디스크는 절대 제거하지 마세요.',
          cmds: ['sqlplus / as sysasm', `SELECT path, header_status, mount_status FROM v$asm_disk WHERE path IN (${u.items.map((it) => `'${it.role.path}'`).join(', ')});`],
          verify: ['모두 FORMER'], rollback: ['# FORMER 상태면 ADD DISK ... FORCE로 다시 넣을 수 있음'] });
        return;
      }
      default:
    }
  }

  // device removal: LPAR first, then VIOS, then storage unmap
  function removeDevices(P) {
    const A = P.A;
    const per = {};
    const add = (hn, d) => { (per[hn] = per[hn] || new Set()).add(d); };
    const vtds = {};
    for (const u of A.units) {
      if (u.kind === 'vios-map') continue;
      for (const it of u.items) for (const [hn, dn] of Object.entries(it.names)) {
        add(hn, dn);
        const d = A.by[hn].disks[dn];
        if (d && d.backing) for (const b of d.backing) (vtds[b.vios] = vtds[b.vios] || []).push(b);
      }
    }
    for (const h of A.hosts) {
      if (!per[h.name]) continue;
      const vios = h.role === 'vios';
      const list = S.sortNat(Array.from(per[h.name]));
      P.add({ phase: 4, order: vios ? 51 : 50, host: h.name, runAs: vios ? 'padmin' : 'root', title: '기존 디스크 장치 제거',
        why: '위의 4단계 작업이 모두 끝나 기존 디스크가 아무 데도 쓰이지 않을 때 실행합니다. ' + (vios ? '' : 'GPFS·PowerHA·RAC처럼 여러 노드가 보는 LUN은 모든 노드에서 지웁니다.'),
        cmds: (vios ? list.map((d) => `lspv | grep -w ${d}`).concat(list.map((d) => `rmdev -dev ${d}`)) : list.map((d) => `lspv | grep -w ${d}   # VG None, 사용 중 아님`).concat(list.map((d) => `rmdev -dl ${d}`))),
        verify: ['lspv에 기존 디스크가 없음'], rollback: [vios ? 'cfgdev   # 스토리지 매핑 해제 전이면 다시 인식' : 'cfgmgr   # 스토리지 매핑 해제 전이면 다시 인식'] });
    }
    for (const [vn, bs] of Object.entries(vtds)) {
      const seen = new Set();
      const cmds = [];
      for (const b of bs) { if (seen.has(b.vtd)) continue; seen.add(b.vtd); cmds.push(`rmvdev -vtd ${b.vtd}   # 기존 ${b.disk}`); }
      for (const b of bs) if (!seen.has('d:' + b.disk)) { seen.add('d:' + b.disk); cmds.push(`rmdev -dev ${b.disk}`); }
      cmds.push(...S.uniq(bs.map((b) => `lsmap -vadapter ${b.vhost}`)));
      P.add({ phase: 4, order: 52, host: vn, runAs: 'padmin', title: '기존 vSCSI 매핑(VTD)·디스크 제거',
        why: '클라이언트 LPAR에서 기존 hdisk를 먼저 지운 다음 실행합니다. 순서가 바뀌면 클라이언트에 Missing/Failed 경로가 남습니다.',
        cmds, verify: ['lsmap: 기존 VTD 없음, 신규 VTD만 Available'], rollback: ['mkvdev -vdev <기존 hdisk> -vadapter <vhost> -dev <VTD>   # 매핑 해제 전이면'] });
    }
    const spare = A.spare.map((s) => s.where).join(', ');
    P.add({ phase: 4, order: 60, host: '스토리지/SAN', runAs: '스토리지 담당', title: '기존 LUN 매핑 해제', unmapStep: true,
      why: '모든 서버에서 기존 디스크를 지운 뒤에 해제합니다. 바로 지우지 말고 합의한 보존 기간 동안 LUN을 남겨 두면 최후의 되돌리기 수단이 됩니다.',
      cmds: [].concat(spare ? [`# 주의: 쓰이지 않는 것으로 보이는 기존 LUN도 있습니다 (${spare}). 정말 안 쓰는지 확인 후 따로 정리하세요.`] : []),
      verify: ['스토리지 쪽 매핑 해제 목록 = 위 "해제" 목록 (유지 목록은 건드리지 않음)'],
      rollback: ['LUN을 지우기 전이면: 같은 LUN을 같은 호스트에 다시 매핑 → cfgmgr (VIOS는 cfgdev) → 위 4단계를 거꾸로 (extendvg/mirrorvg 등)'] });
    for (const hn of P.involved) {
      const vios = isVios(A, hn);
      P.add({ phase: 4, order: 70, host: hn, runAs: vios ? 'padmin' : 'root', title: '매핑 해제 후 장치 재확인',
        cmds: vios ? ['cfgdev', 'lsdev -type disk | grep -v Available', 'lspath | grep -v Enabled'] : ['cfgmgr', 'lsdev -Cc disk | grep -v Available', 'lspath | grep -v Enabled', 'errpt | head'],
        verify: ['기존 디스크가 다시 생기지 않음', 'Defined/Missing/Failed 없음'] });
    }
  }

  // SDDPCM -> AIXPCM (optional, needs reboot)
  function driverSwitch(P) {
    const A = P.A;
    for (const hn of P.involved) {
      const h = A.by[hn];
      if (!h.pkgs.sddpcm) continue;
      const newSdd = Object.values(h.disks).some((d) => d.side === 'new' && d.driver === 'SDDPCM');
      const fam = /2107/.test(h.mdd) && !newSdd ? '2107DS8K' : 'IBMSVC';
      P.add({ phase: 4, order: 80, host: hn, runAs: 'root', downtime: true, title: 'SDDPCM → AIX PCM 전환 (재부팅 필요, 선택)',
        why: 'SDDPCM은 지원이 끝났고 POWER9/AIX 7.2 TL5 이후 환경에서는 쓸 수 없습니다.' + (newSdd ? ' 지금 신규 LUN도 SDDPCM이 잡고 있습니다.' : '') + ' 재부팅 창이 있을 때 AIX 기본 PCM으로 바꿉니다. 정비 창을 한 번 더 잡기 어렵다면 이관 전에 먼저 전환하는 것도 방법입니다. IBM 기술 문서의 전환 절차와 버전 조건을 꼭 확인하세요.',
        cmds: ['manage_disk_drivers -l', `manage_disk_drivers -d ${fam} -o AIX_AAPCM`, 'shutdown -Fr', '# 재부팅 후', 'lsdev -Cc disk   # 설명이 "MPIO IBM ... FC Disk"', 'installp -u devices.sddpcm.72.rte devices.fcp.disk.ibm.mpio.rte'].concat(
          Object.values(h.disks).filter((d) => d.side === 'new' && !d.virtual).map((d) => `lsattr -El ${d.name} -a reserve_policy -a queue_depth -a algorithm   # 기본값이 바뀌므로 다시 확인`)),
        verify: ['lsdev 설명이 AIX PCM 형식', 'lspath 모두 Enabled', 'reserve_policy/queue_depth 재확인'],
        rollback: [`manage_disk_drivers -d ${fam} -o NO_OVERRIDE; shutdown -Fr   # SDDPCM 제거 전이라면`] });
    }
  }

  // ============================================================ 5. post
  function phasePost(P) {
    const A = P.A;
    const rootOld = (hn) => S.uniq(A.units.filter((u) => (u.kind === 'rootvg' || u.kind === 'vios-rootvg') && u.hosts.includes(hn)).flatMap((u) => u.items.map((it) => it.names[hn])).filter(Boolean)).join(' ') || '<기존 rootvg 디스크>';
    for (const hn of P.involved) {
      const h = A.by[hn];
      const vios = h.role === 'vios';
      const units = A.units.filter((u) => u.hosts.includes(hn));
      const c = vios ? ['lsmap -all', 'lsdev -type disk', 'lspath | grep -v Enabled', 'bootlist -mode normal -ls'] : ['lspv', 'lspath | grep -v Enabled', 'bootinfo -b', 'bootlist -m normal -o', 'df -g', 'errpt | head'];
      for (const u of units) {
        if (u.vg && u.primary === hn) c.push(`lsvg -p ${u.vg.name}`, `lsvg ${u.vg.name} | grep STALE`);
        if (u.kind === 'gpfs-fs' && u.primary === hn) c.push(`mmlsdisk ${u.gpfs.fs.name} -L`, `mmlsmount ${u.gpfs.fs.name} -L`);
        if (u.kind === 'asm-dg' && u.primary === hn) c.push('su - grid -c "asmcmd lsdsk -k"');
      }
      if (units.some((u) => u.kind === 'shared-vg' || u.kind === 'caa')) c.push('/usr/es/sbin/cluster/utilities/clRGinfo', 'clmgr verify cluster');
      const c2 = S.uniq(c).concat(['', '# 다시 수집해서 MAKUS NEXUS AIX "사후 검증" 탭에 넣으세요', `ksh collect.sh > /tmp/nexus_aix_${hn}_after.txt 2>&1`]);
      P.add({ phase: 5, host: hn, runAs: vios ? 'root (oem_setup_env)' : 'root', title: '이관 결과 확인·재수집', cmds: c2, verify: ['MAKUS NEXUS AIX 사후 검증 결과 "완료"'] });
      if (units.some((u) => u.kind === 'vios-rootvg')) {
        // boot test while rootvg is still mirrored: if the new disk does not boot, firmware falls back to the old one
        P.add({ phase: 3, order: 90, host: hn, runAs: 'padmin', downtime: true, title: 'VIOS 신규 디스크로 부팅 시험 (미러 상태, 정비 창, 권장)',
          why: '기존 디스크를 빼기 전, 미러가 살아 있을 때 재부팅해 봅니다. 신규 디스크로 못 올라와도 bootlist 두 번째인 기존 디스크로 올라오므로 안전합니다. VIOS를 재부팅하는 동안 클라이언트는 다른 VIOS 경로로만 동작하니, 먼저 모든 클라이언트 LPAR에서 다른 VIOS 쪽 경로가 Enabled인지 확인하세요.',
          cmds: ['# 각 클라이언트 LPAR에서: lspath | grep -v Enabled  (결과 없어야 함)', 'lsvg rootvg   # STALE PPs 0 확인', 'bootlist -mode normal -ls   # 신규 디스크가 첫 번째', 'shutdown -restart', '# 기동 후', 'lsvg -pv rootvg', 'lsmap -all | grep -E "^vhost|Status"'],
          verify: ['신규 디스크로 부팅', '모든 VTD Available, 클라이언트 경로 복구'],
          rollback: ['# 신규 디스크로 못 올라오면 bootlist 두 번째(기존 디스크)로 부팅됩니다.', `bootlist -mode normal ${rootOld(hn)}   # 기존 디스크를 첫 번째로 되돌리고 원인 확인 후 다시 시험`] });
      } else if (units.some((u) => u.kind === 'rootvg')) {
        P.add({ phase: 3, order: 90, host: hn, runAs: 'root', downtime: true, title: '신규 디스크로 부팅 시험 (미러 상태, 정비 창, 권장)',
          why: '기존 디스크를 빼기 전, 미러가 살아 있을 때 재부팅해 봅니다. 신규 디스크로 못 올라와도 bootlist 두 번째인 기존 디스크로 올라오므로 안전합니다. 이 단계를 건너뛰면 4단계 이후에는 되돌릴 디스크가 없습니다.',
          cmds: ['lsvg rootvg | grep STALE   # STALE PPs: 0 이어야 함', 'bootlist -m normal -o   # 신규 디스크가 첫 번째', 'shutdown -Fr', '# 기동 후', 'bootinfo -b   # 신규 디스크여야 함', 'lsvg -p rootvg'], verify: ['bootinfo -b = 신규 디스크'],
          rollback: ['# 신규 디스크로 못 올라오면 펌웨어가 bootlist 두 번째(기존 디스크)로 부팅합니다.', `bootlist -m normal ${rootOld(hn)}   # 기존 디스크를 첫 번째로 되돌리고 원인(bosboot, 경로) 확인 후 다시 시험`] });
      }
    }
  }

  // ============================================================ LUN request
  // exact list for the storage team: what to unmap now, and what must stay mapped
  function unmapList(P) {
    const where = (r) => S.uniq(r.item.lun.members.map((m) => m.host + ':' + m.disk)).join(', ');
    const go = [], keep = [], seen = new Set();
    for (const r of P.lunReq) {
      if (seen.has(r.oldSerial)) continue;
      seen.add(r.oldSerial);
      (r.status === 'hold' ? keep : go).push(r);
    }
    // LUNs the plan retires without a replacement (unused old NSD): their devices are removed, so unmap them too
    // or cfgmgr brings them back
    for (const u of P.A.units) if (u.kind === 'gpfs-free') for (const it of u.items) {
      const ser = it.lun.serial || it.lun.label;
      if (seen.has(ser)) continue;
      seen.add(ser);
      go.push({ oldSerial: ser, oldSize: it.lun.sizeMB, item: it, purpose: u.title });
    }
    const out = [`# 매핑 해제 대상: 기존 LUN ${go.length}개 (호스트 매핑 해제 → 합의한 보존 기간 후 LUN 삭제)`];
    for (const r of go) out.push(`#   해제: ${r.oldSerial}  ${S.fmtMB ? S.fmtMB(r.oldSize) : r.oldSize + 'MB'}  (${where(r)})`);
    if (keep.length) {
      out.push(`# 매핑 유지 — 이번 계획에서 옮기지 않는 LUN ${keep.length}개. 해제하면 해당 LPAR가 멈춥니다:`);
      for (const r of keep) out.push(`#   유지: ${r.oldSerial}  (${where(r)}) — ${r.purpose}`);
    }
    return out;
  }
  // mmchdisk empty / mmrestripefs print 6027-000 "reduces the number of failure groups to 1, below ... replication: 2"
  // whenever the max replicas (-M/-R) is 2 and all NSDs share one failure group. Harmless at -m 1 -r 1 (seen on a real cluster).
  function repNote(fs) {
    if ((fs.metaRep || 1) >= 2 || (fs.dataRep || 1) >= 2) return [`# 주의: ${fs.name}는 복제 ${fs.metaRep || 1}/${fs.dataRep || 1}. "6027-000 ... failure groups to 1" 경고가 나오면 중단하고 신규 NSD의 failure group을 확인하세요`];
    return [`# "6027-000 Attention: ... failure groups to 1 ... replication: 2" 경고는 복제 1(-m 1 -r 1)이라 무시해도 됩니다`];
  }
  function lunRequest(P) {
    const A = P.A;
    const wwpn = (hn) => Object.values(A.by[hn].adapters).filter((a) => /^fcs/.test(a.name) && a.wwpn).map((a) => a.wwpn + (a.virtual ? ' (NPIV)' : ''));
    for (const u of A.units) {
      for (const it of u.items) {
        if (it.noPair) continue;
        const vm = it.pair && it.pair.vmap && it.pair.vmap.length ? it.pair.vmap : null;
        const back = Object.entries(it.names).map(([hn, dn]) => A.by[hn].disks[dn]).find((d) => d && d.backing);
        const mapTo = vm ? S.uniq(vm.map((v) => v.vios)) : back ? S.uniq(back.backing.map((b) => b.vios)) : u.hosts.filter((h) => it.names[h]);
        P.lunReq.push({
          unit: u, item: it, purpose: purposeOf(u, it), oldSerial: it.lun.serial || it.lun.label, oldSize: it.lun.sizeMB,
          oldStorage: S.STORAGE_LABEL[it.lun.storage] || it.lun.storage, newSize: it.lun.sizeMB, mapTo,
          wwpns: Object.fromEntries(mapTo.map((h) => [h, wwpn(h)])),
          // a VIOS mapping whose client LPAR was not collected is not migrated in this plan
          status: u.kind === 'vios-map' ? 'hold' : it.pair && it.pair.lun ? 'ok' : 'need',
          newSerial: it.pair && it.pair.lun ? it.pair.lun.serial || it.pair.lun.label : null,
          newNames: it.pair && it.pair.lun ? Object.entries(it.pair.names).map(([h, d]) => h + ':' + d).concat((it.pair.vmap || []).map((v) => v.vios + ':' + v.disk)).join(', ') : '',
          newRealSize: it.pair && it.pair.lun ? it.pair.lun.sizeMB : null,
          // GPFS: a pool only accepts disks up to the size fixed when the file system was created
          maxSize: u.kind === 'gpfs-fs' && u.gpfs.fs.maxDiskMB ? u.gpfs.fs.maxDiskMB[it.role.pool || 'system'] || null : null,
        });
        const r = P.lunReq[P.lunReq.length - 1];
        if (r.maxSize) r.purpose += ` · 신규 LUN 최대 ${S.fmtMB(r.maxSize)} (GPFS pool 한도)`;
      }
    }
  }
  function purposeOf(u, it) {
    switch (u.kind) {
      case 'rootvg': return `rootvg 부트 (${u.primary})`;
      case 'vios-rootvg': return `VIOS rootvg 부트 (${u.primary})`;
      case 'vg': case 'vios-vg': return `${u.vg.name} (${u.primary})`;
      case 'shared-vg': return `공유 VG ${u.vg.name}`;
      case 'gpfs-fs': return `GPFS ${u.gpfs.fs.name} / ${it.role.nsd} (FG ${it.role.fg})`;
      case 'gpfs-tb': return `GPFS tiebreaker ${it.role.nsd}`;
      case 'asm-dg': return `ASM ${u.asm.dg} / ${it.role.asmName}`;
      case 'raw-hdisk': return `Oracle raw ${it.label}`;
      case 'caa': return 'PowerHA CAA 저장소';
      default: return u.title;
    }
  }

  // ============================================================ risks
  function risks(P) {
    const A = P.A;
    const R = (level, where, text, fix) => P.risks.push({ level, where, text, fix });
    for (const w of A.warnings) R('mid', '전체', w, '스토리지 담당자의 LUN 목록과 대조하세요.');
    for (const h of A.hosts) {
      if (h.missing.length) R('mid', h.name, '수집 누락: ' + h.missing.join(', '), 'collect.sh를 root로 다시 실행하세요. 누락된 정보는 계획에서 추정값이나 자리표시자로 채워집니다.');
      const hw = h.errpt.filter((e) => e.cls === 'H' && /^(P|T)$/.test(e.type));
      if (hw.length) R('mid', h.name, `오류 로그에 하드웨어 오류 ${hw.length}건 (${S.uniq(hw.map((e) => e.res)).slice(0, 5).join(', ')})`, 'errpt -a로 내용을 보고 경로·HBA 문제부터 해결하세요.');
      if (h.pkgs.sddpcm) R('high', h.name, 'SDDPCM 사용 중 (지원 종료).' + (Object.values(h.disks).some((d) => d.side === 'new' && d.driver === 'SDDPCM') ? ' 신규 LUN도 SDDPCM이 잡고 있습니다.' : ''), '4단계 "SDDPCM → AIX PCM 전환"을 재부팅 창에 수행하거나, 이관 전에 먼저 전환하세요.');
      for (const d of Object.values(h.disks)) {
        if ((d.side === 'old' || d.side === 'new') && !d.virtual && d.paths.length) {
          const en = d.paths.filter((p) => p.status === 'Enabled').length;
          if (en < 2) R(en === 0 ? 'high' : 'mid', h.name, `${d.name}: 사용 가능한 경로 ${en}개 (전체 ${d.paths.length})`, '조닝·케이블·HBA를 확인해 경로를 2개 이상으로 만드세요.');
        }
        if (d.virtual && d.use && d.paths.length) {
          const bad = d.paths.filter((p) => p.status !== 'Enabled');
          if (bad.length) R(bad.length === d.paths.length ? 'high' : 'mid', h.name, `${d.name}: vSCSI 경로 ${bad.map((p) => p.parent + '=' + p.status).join(', ')} (전체 ${d.paths.length})`, '해당 VIOS 상태와 vhost 매핑을 확인하고, 이관 전에 lspath로 모든 경로를 Enabled로 만드세요 (복구 후 chpath -s enable -l ' + d.name + ').');
        }
        if (d.side === 'new' && d.pvid && !d.use) R('mid', h.name, `${d.name}: 신규 LUN인데 이미 PVID(${d.pvid})가 있음 — 다른 서버가 쓰던 LUN이 재사용된 것일 수 있습니다.`, 'lquerypv -h /dev/' + d.name + ' 로 내용을 보고 스토리지 담당자에게 확인하세요.');
        if (d.status === 'Defined') R('low', h.name, `${d.name}: Defined 상태 디스크`, '쓰지 않는 장치면 rmdev -dl로 정리하세요.');
      }
      const odm = Object.values(h.disks).filter((d) => d.side === 'new' && /Other FC/i.test(d.desc || ''));
      if (odm.length) R('high', h.name, `신규 디스크 ${odm.length}개가 "Other FC SCSI Disk"로 인식됨 — 벤더 ODM 미설치 (${odm.map((d) => d.name).join(', ')}; reserve ${odm[0].reserve}, queue_depth ${odm[0].qd})`, '2단계 "스토리지 벤더 ODM 설치"를 먼저 하고 rmdev/cfgmgr로 다시 인식시키세요.');
      for (const a of Object.values(h.adapters)) if (/^fscsi/.test(a.name) && a.attrs) {
        if (a.attrs.dyntrk && a.attrs.dyntrk !== 'yes') R('low', h.name, `${a.name}: dyntrk=${a.attrs.dyntrk}`, 'SAN 변경에 강하도록 dyntrk=yes, fc_err_recov=fast_fail 권장 (chdev -P 후 재부팅).');
        if (a.attrs.fc_err_recov && a.attrs.fc_err_recov !== 'fast_fail') R('low', h.name, `${a.name}: fc_err_recov=${a.attrs.fc_err_recov}`, 'fast_fail 권장 (chdev -P 후 재부팅).');
      }
      const vq = Object.values(h.disks).filter((d) => d.virtual && d.qd && d.qd <= 3 && d.use);
      if (vq.length) R('low', h.name, `vSCSI 디스크 queue_depth ${vq[0].qd} (${vq.map((d) => d.name).join(', ')})`, '신규 vSCSI 디스크는 VIOS 백엔드와 같은 queue_depth로 맞추도록 2단계에 넣었습니다.');
      if (h.gpfs) {
        const down = h.gpfs.state.filter((s) => s.state !== 'active');
        if (down.length) R('high', h.name, 'GPFS 비활성 노드: ' + down.map((s) => s.node + '=' + s.state).join(', '), '모든 노드를 active로 만든 뒤 진행하세요.');
        for (const fs of Object.values(h.gpfs.fss)) for (const d of fs.disks) if (d.status && (d.status !== 'ready' || d.avail !== 'up')) R('high', h.name, `GPFS ${fs.name}/${d.name}: ${d.status}/${d.avail}`, 'mmchdisk start 등으로 정상화한 뒤 진행하세요.');
        const have = new Set(A.hosts.map((x) => x.name.split('.')[0].toUpperCase()));
        const others = (h.gpfs.nodes || []).filter((n) => ![n.daemon, n.admin].some((x) => x && have.has(String(x).split('.')[0].toUpperCase()))).map((n) => n.admin || n.daemon);
        if (others.length) R('mid', 'GPFS ' + (h.gpfs.cluster || ''), `GPFS 다른 노드 ${others.length}대의 수집 자료 없음 (${others.slice(0, 6).join(', ')}${others.length > 6 ? ' 외' : ''})`, '신규 NSD용 LUN은 디스크를 직접 보는 모든 노드에 매핑돼야 합니다. 해당 노드들도 collect.sh를 실행해 함께 넣거나, 최소한 각 노드에서 신규 디스크가 보이는지(mmlsnsd -m) 확인하세요.');
      }
    }
    for (const u of A.units) {
      const where = u.title;
      if (u.placeholders) R('mid', where, '신규 LUN이 아직 보이지 않아 명령에 <NEW:...> 자리표시자가 있습니다.', '신규 LUN 매핑·cfgmgr 후 collect.sh를 다시 돌려 MAKUS NEXUS AIX에 넣으면 실제 이름으로 바뀝니다.');
      if (u.kind === 'gpfs-fs' && u.gpfs.fs.maxDiskMB) for (const it of u.items) {
        const max = u.gpfs.fs.maxDiskMB[it.role.pool || 'system'];
        const sz = it.pair && it.pair.lun ? it.pair.lun.sizeMB : null;
        if (max && sz && sz > max) R('high', where, `${it.label}: 신규 LUN(${S.fmtMB(sz)})이 pool ${it.role.pool || 'system'}의 최대 디스크 크기(${S.fmtMB(max)})보다 큼 — mmadddisk가 실패합니다`, `신규 LUN을 ${S.fmtMB(max)} 이하로 다시 받으세요. 최대 디스크 크기는 mmcrfs 때 정해져 바꿀 수 없습니다 (mmdf ${u.gpfs.fs.name} 첫 줄 참고).`);
      }
      for (const it of u.items) if (it.pair && it.pair.lun && it.lun.sizeMB && it.pair.lun.sizeMB > it.lun.sizeMB) R('low', where, `${it.label}: 신규 LUN(${S.fmtMB(it.pair.lun.sizeMB)})이 기존(${S.fmtMB(it.lun.sizeMB)})보다 큼`, '문제는 없지만 VG 한도(아래 항목)와 용량 계획을 확인하세요.');
      if (u.vg) {
        const v = u.vg;
        if (v.stalePP) R('high', where, `STALE PPs ${v.stalePP}개 — 이미 동기화가 깨진 상태`, `syncvg -v ${v.name} 로 먼저 동기화하세요.`);
        if (v.copies >= 3) R('high', where, '이미 사본 3개 (최대치) — 미러 추가 불가', 'migratepv 방식으로 진행됩니다. 디스크별로 신규 LUN 크기가 기존 이상이어야 합니다.');
        else if (v.copies === 2) R('low', where, '이미 미러(사본 2개)된 VG', '사본 수를 유지하는 migratepv 방식으로 계획했습니다.');
        const newPP = u.items.map((it) => it.pair && it.pair.lun && v.ppMB ? Math.floor(it.pair.lun.sizeMB / v.ppMB) : 0);
        const maxNew = Math.max(0, ...newPP);
        if (v.maxPPpv && maxNew > v.maxPPpv) {
          const f = Math.ceil(maxNew / 1016);
          const maxPV = Math.floor((v.vgType === 'big' ? 128 : 32) / f);
          R('high', where, `신규 LUN이 VG 한도를 넘음: PV당 최대 PP ${v.maxPPpv}개인데 신규 디스크는 ${maxNew}개 필요 (PP ${v.ppMB}MB)`, `chvg -t ${f} ${v.name} (PV당 PP ${1016 * f}개, 최대 PV ${maxPV}개로 바뀜) 후 extendvg. 또는 varyoffvg 후 chvg -G로 scalable VG 전환(다운타임).`);
        }
        if (v.maxPV && v.pvs.length + u.items.length > v.maxPV) R('high', where, `미러 중 PV 수(${v.pvs.length + u.items.length})가 VG 최대 PV 수(${v.maxPV})를 넘음`, 'migratepv로 하나씩 옮기거나 chvg -t 계수를 조정하세요.');
        if (v.maxPPvg && v.totalPP && v.vgType === 'scalable') {
          const tot = v.totalPP + newPP.reduce((a, b) => a + b, 0);
          if (tot > v.maxPPvg) R('high', where, `미러 중 VG 전체 PP(${tot})가 MAX PPs per VG(${v.maxPPvg})를 넘음`, `chvg -P 로 한도를 늘리거나(varyoff 필요할 수 있음), migratepv로 하나씩 옮기세요.`);
        }
        if (u.kind === 'rootvg' || u.kind === 'vios-rootvg') R('mid', where, '부트 디스크 변경', 'bosboot·bootlist 결과를 꼭 확인하고, 정비 창에 재부팅 시험을 권장합니다. mksysb 백업 필수.');
        if (v.oracle) R('low', where, 'Oracle raw LV 포함', 'LV 이름·장치 파일·권한은 그대로 유지됩니다. 이관 중에도 DB 운영 가능하지만 I/O 부하를 DBA와 공유하세요.');
        if (u.kind === 'shared-vg') R('mid', where, 'PowerHA 공유 VG', '반드시 활성 노드에서 C-SPOC(cli_*)으로 실행하고, 대기 노드에도 신규 디스크가 보이고 PVID가 같아야 합니다. 끝나면 clmgr verify/sync.');
      }
      if (u.kind === 'gpfs-fs') {
        const fs = u.gpfs.fs;
        if ((fs.dataRep || 1) < 2) R('low', where, `데이터 복제 수 ${fs.dataRep || 1} — 데이터 이동 중 디스크 장애가 나면 해당 블록을 잃을 수 있음`, '이동 전 백업을 확인하고, 스토리지 경로가 안정적인지 봅니다.');
        R('low', where, 'mmrestripefs 중 I/O 부하', '-N으로 작업 노드를 정하고 업무 한가한 시간에 실행하세요. 중단해도 다시 실행하면 이어집니다.');
      }
      if (u.kind === 'gpfs-tb') R(u.online ? 'mid' : 'high', where, u.online ? 'tiebreaker 교체 중 노드 장애가 나면 쿼럼을 잃을 수 있음' : 'CCR이 아니어서 tiebreaker 교체에 GPFS 전체 중지 필요', '모든 노드 active 상태에서 짧게 실행하고 바로 mmgetstate로 확인하세요.');
      if (u.kind === 'asm-dg') {
        if (u.asm.votes.length) R('mid', where, `투표 디스크(OCR/Voting)가 ${u.asm.dg}에 있음`, '리밸런스 뒤 crsctl query css votedisk로 신규 디스크로 옮겨졌는지 확인하세요. NORMAL 이중화는 failure group 3개를 유지해야 합니다.');
        if (u.hosts.length > 1) R('mid', where, 'RAC: 노드마다 hdisk 번호가 다를 수 있음', '모든 노드에서 같은 이름이 되도록 rendev를 쓰고, 권한(chown/chmod)을 모든 노드에 적용하세요.');
        for (const it of u.items) for (const [hn, nn] of Object.entries(it.pair.names)) { const d = A.by[hn].disks[nn]; if (d && d.pvid) R('high', where, `${hn}:${nn}에 PVID가 있음 — ASM 디스크로 쓰면 안 됨`, '스토리지 담당자와 확인 후 다른 LUN을 쓰세요.'); }
      }
      if (u.kind === 'raw-hdisk') R('high', where, 'Oracle raw hdisk는 온라인 이전 불가 — DB 중지 필요', 'DB 중지 시간 = 복사 시간(+검증). 미리 시간을 재고 DBA와 일정을 잡으세요.');
      if (u.kind === 'caa') R('mid', where, 'CAA 저장소 디스크 교체', '클러스터 STABLE 상태에서 실행하고, 모든 노드에 신규 디스크가 보이는지 먼저 확인하세요.');
      if (u.kind === 'vios-map') R('high', where, '클라이언트 LPAR 수집 자료 없음', '해당 LPAR에서도 collect.sh를 실행해 함께 넣어 주세요.');
      for (const it of u.items) for (const [hn, dn] of Object.entries(it.names)) {
        const d = A.by[hn].disks[dn];
        if (d && d.virtual && d.backing) {
          if (d.backing.length < 2 && d.paths.length >= 2) R('mid', where, `${hn}:${dn} — 경로는 ${d.paths.length}개인데 VIOS 수집 자료는 ${d.backing.length}대뿐`, '나머지 VIOS에서도 collect.sh를 실행해 함께 넣어야 그쪽 매핑 명령까지 만들어집니다.');
          else if (d.backing.length < 2) R('mid', where, `${hn}:${dn} — VIOS 1대로만 연결 (이중화 없음)`, 'VIOS 정비와 겹치지 않게 하세요.');
          for (const b of d.backing) { const bd = A.by[b.vios].disks[b.disk]; if (bd && bd.reserve && bd.reserve !== 'no_reserve' && d.backing.length > 1) R('mid', where, `${b.vios}:${b.disk} reserve_policy=${bd.reserve} (듀얼 VIOS는 no_reserve 필요)`, '신규 LUN은 no_reserve로 설정하도록 2단계에 넣었습니다.'); }
        }
        if (d && d.virtual && !d.backing) R('mid', where, `${hn}:${dn}는 vSCSI인데 VIOS 수집 자료가 없어 백엔드 LUN을 모름`, 'VIOS에서도 collect.sh를 실행해 함께 넣어 주세요.');
      }
    }
    for (const hn of P.involved) {
      const h = A.by[hn];
      if (h.npivVios && h.npivVios.length) R('mid', hn, 'NPIV LPAR: 신규 LUN을 가상 WWPN에 직접 매핑해야 함', 'HMC에서 가상 WWPN 쌍(활성/대기)을 모두 확인해 조닝하세요. 대기 WWPN이 빠지면 LPM이 실패합니다.');
    }
    if (A.spare.length) R('low', '전체', '쓰이지 않는 기존 스토리지 LUN: ' + A.spare.map((s) => s.where).join(', '), '정말 쓰지 않는지(다른 서버, 백업 용도 등) 확인 후 정리하세요.');
    if (A.unusedNew && A.unusedNew.length) R('low', '전체', '짝이 정해지지 않은 신규 LUN: ' + A.unusedNew.map((L) => L.members.map((m) => m.host + ':' + m.disk).join('/')).join(', '), '용도가 있는지 확인하세요. 짝을 직접 정하려면 "디스크 짝 지정"에 적어 주세요.');
    // 같은 내용이 대상만 다르게 여러 번 나오면 한 줄로 합침 (예: 클라이언트 LPAR 10개)
    const merged = new Map();
    for (const r of P.risks) {
      const k = r.level + '\u0000' + r.text + '\u0000' + r.fix;
      const m = merged.get(k);
      if (!m) merged.set(k, Object.assign({}, r, { wheres: [r.where] }));
      else if (!m.wheres.includes(r.where)) m.wheres.push(r.where);
    }
    P.risks = Array.from(merged.values()).map((r) => {
      const w = r.wheres; delete r.wheres;
      if (w.length > 1) r.where = w.length > 6 ? w.slice(0, 6).join(', ') + ` 외 ${w.length - 6}곳` : w.join(', ');
      return r;
    });
    const ord = { high: 0, mid: 1, low: 2 };
    P.risks.sort((a, b) => ord[a.level] - ord[b.level]);
  }

  // ============================================================ checklists
  function checklists(P) {
    const A = P.A;
    const has = (k) => A.units.some((u) => u.kind === k);
    const pre = [
      '변경 작업 승인과 작업 시간(다운타임 포함)을 확정했다',
      '각 서버에서 collect.sh를 root로 실행해 결과를 보관했다 (이관 전 기준 자료)',
      '신규 LUN 요청서대로 LUN이 생성·매핑됐고, 크기와 일련번호를 스토리지 담당자와 대조했다',
      '두 패브릭(A/B) 조닝이 모두 끝나 신규 디스크마다 경로가 2개 이상 Enabled다',
      '공유 디스크(GPFS·PowerHA·RAC·VIOS 백엔드)는 모든 노드에서 reserve_policy=no_reserve다',
      'errpt에 최근 디스크·FC 하드웨어 오류가 없다',
      '모든 VG가 STALE PPs 0이다',
      '구성 백업(mksysb/savevg/viosbr 등)을 서버 밖에 저장했다',
      '작업자·스토리지 담당·DBA·업무 담당 연락처를 공유했다',
      '되돌리기 기준(어떤 상황에서 멈추고 되돌릴지)을 정했다',
    ];
    if (has('rootvg') || has('vios-rootvg')) pre.push('부트 디스크 교체: mksysb(또는 backupios) 백업과 HMC 콘솔 접속을 확인했다');
    if (has('gpfs-fs') || has('gpfs-tb')) pre.push('GPFS: mmgetstate -a 모든 노드 active, mmlsdisk -e 결과 없음, mmbackupconfig 완료');
    if (has('asm-dg')) pre.push('ASM: 신규 디스크에 PVID 없음, 소유자/권한(grid:asmadmin 660) 적용, CANDIDATE로 보임');
    if (has('raw-hdisk')) pre.push('Oracle raw hdisk: DB 중지 시간 확보, RMAN 백업 완료, 링크/장치 목록을 DBA와 대조');
    if (has('shared-vg') || has('caa')) pre.push('PowerHA: 클러스터 STABLE, clmgr snapshot 생성, 대기 노드에서도 신규 디스크가 보임');
    if (A.hosts.some((h) => h.role === 'vios')) pre.push('VIOS: viosbr 백업, 듀얼 VIOS 양쪽에 신규 LUN이 같은 일련번호로 보임');
    if (P.involved.some((hn) => A.by[hn].npivVios && A.by[hn].npivVios.length)) pre.push('NPIV: 가상 WWPN 쌍(활성/대기) 모두 조닝');
    if (A.hosts.some((h) => h.pkgs.sddpcm)) pre.push('SDDPCM 환경: 신규 LUN을 어떤 드라이버로 쓸지(전환 시점) 결정했다');
    const post = [
      'MAKUS NEXUS AIX 사후 검증 결과가 "완료"다 (모든 VG/LV/FS/NSD/ASM 디스크가 신규 스토리지에 있음)',
      '모든 파일시스템이 이전과 같은 크기로 마운트돼 있다',
      'lspath에 Enabled가 아닌 경로가 없다',
      'errpt에 이관 이후 새 디스크/FC 오류가 없다',
      '업무 담당자가 애플리케이션 정상 동작을 확인했다',
      '기존 LUN 매핑 해제 후 cfgmgr/cfgdev에서 기존 디스크가 다시 생기지 않는다',
      '구성 문서(CMDB·디스크 목록)를 갱신했다',
      '기존 LUN 보존 기간과 삭제 일정을 스토리지 담당자와 합의했다',
    ];
    if (has('rootvg') || has('vios-rootvg')) post.push('정비 창에 재부팅 시험을 했고 신규 디스크로 부팅됐다');
    if (has('gpfs-fs')) post.push('GPFS: 모든 노드 마운트, mmlsdisk 신규 NSD만 ready/up, desc 위치 확인');
    if (has('asm-dg')) post.push('ASM: 기존 디스크 FORMER 확인 후 제거, 투표 디스크 위치 확인');
    if (has('shared-vg') || has('caa')) post.push('PowerHA: clmgr verify 오류 없음 (가능하면 페일오버 시험)');
    P.pre = pre.map((t, i) => ({ id: 'pre' + (i + 1), text: t }));
    P.post = post.map((t, i) => ({ id: 'post' + (i + 1), text: t }));
  }

  function summarize(P) {
    const A = P.A;
    const oldMB = A.units.flatMap((u) => u.items).reduce((a, it) => a + (it.lun.sizeMB || 0), 0);
    P.summary = {
      hosts: A.hosts.length, vios: A.hosts.filter((h) => h.role === 'vios').length, units: A.units.length,
      luns: P.lunReq.length, lunsReady: P.lunReq.filter((r) => r.status === 'ok').length, oldMB,
      downtime: P.steps.filter((s) => s.downtime).map((s) => s.host + ': ' + s.title),
      offlineUnits: A.units.filter((u) => !u.online).map((u) => u.title),
      high: P.risks.filter((r) => r.level === 'high').length,
      oldStorage: A.oldKeys.map((k) => S.STORAGE_LABEL[k] || k), newStorage: A.newKeys.map((k) => S.STORAGE_LABEL[k] || k),
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
