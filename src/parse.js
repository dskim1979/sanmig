// MAKUS NEXUS AIX parse: collector bundles (or messy terminal pastes) -> host inventories.
(function (G) {
  'use strict';
  const S = G.SANMIG;
  const { tok, lines } = S;

  // ------------------------------------------------------------ splitting
  const PROMPT = /^\s*(?:\[([^\]]*)\]\s*)?([^\s#$>%]*?)\s*[#$>%]\s+(\S.*)$/;

  function promptHost(a, b) {
    const s = a || b || '';
    let m = /@([\w.-]+)/.exec(s);
    if (m) return m[1];
    m = /^([A-Za-z][\w.-]*):/.exec(s);
    if (m && !/^(root|padmin)$/.test(m[1])) return m[1];
    return '';
  }

  // text -> [{name, role, meta, sec:{key:{arg:text}}, order:[...], loose:[...]}]
  S.splitBundles = function (text, fallbackName) {
    text = String(text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/ /g, ' ');
    const hosts = [];
    let cur = null, key = null, arg = '', buf = [];
    let anon = 0;
    const flush = () => {
      if (cur && key) {
        const t = buf.join('\n');
        const m = (cur.sec[key] = cur.sec[key] || {});
        m[arg] = m[arg] != null ? m[arg] + '\n' + t : t;
        cur.order.push(key + (arg ? ':' + arg : ''));
      }
      key = null; arg = ''; buf = [];
    };
    const newHost = (name, role, meta, fromPrompt) => {
      flush();
      cur = { name: name || '', role: role || '', meta: meta || {}, sec: {}, order: [], loose: [], marked: !fromPrompt, auto: !name };
      if (!name) cur.name = (fallbackName || 'host') + (anon++ ? '-' + anon : '');
      hosts.push(cur);
    };
    for (const line of text.split('\n')) {
      let m = /^\s*#@(?:sanmig|nexus-aix)\s+host\s+(\S+)(.*)$/.exec(line);
      if (m) {
        const meta = {};
        m[2].replace(/(\w+)=(\S+)/g, (_, k, v) => { meta[k] = v; });
        newHost(m[1], meta.role, meta, false);
        continue;
      }
      m = /^\s*#@(?:sanmig|nexus-aix)\s+cmd:\s*(.*)$/.exec(line);
      if (m) {
        flush();
        if (!cur) newHost('', '', {}, false);
        const k = S.cmdKey(m[1]);
        if (k) { key = k.key; arg = k.arg; } else { key = '?'; arg = m[1]; }
        continue;
      }
      if (/^\s*#@(?:sanmig|nexus-aix)\s+(end|done)\b/.test(line)) { flush(); continue; }
      if (/^\s*#@(?:sanmig|nexus-aix)\b/.test(line)) continue;
      m = PROMPT.exec(line);
      if (m) {
        const k = S.cmdKey(m[3]);
        if (k) {
          const ph = promptHost(m[1], m[2]);
          flush();
          if (!cur) newHost(ph, '', {}, true);
          else if (ph && cur.auto) { cur.name = ph; cur.auto = false; }
          else if (ph && !cur.marked && cur.name !== ph) newHost(ph, '', {}, true);
          key = k.key; arg = k.arg;
          continue;
        }
      }
      if (key) buf.push(line);
      else if (cur) cur.loose.push(line);
    }
    flush();
    return hosts.filter(hasData);
  };
  function hasData(h) { return Object.keys(h.sec).length > 0; }

  // ------------------------------------------------------------ section access
  const sec = (raw, key, arg) => {
    const s = raw.sec[key];
    if (!s) return null;
    if (arg === undefined) return s[''] != null ? s[''] : Object.values(s).join('\n');
    return s[arg] != null ? s[arg] : null;
  };
  const args = (raw, key) => (raw.sec[key] ? Object.keys(raw.sec[key]).filter((a) => a) : []);
  const kv = (text, re) => { const m = re.exec(text || ''); return m ? m[1] : null; };
  const num = (x) => (x == null || x === '' || isNaN(+x) ? null : +x);

  // ------------------------------------------------------------ host build
  S.buildHost = function (raw) {
    const h = {
      name: raw.name, role: raw.role || '', meta: raw.meta, sections: Object.keys(raw.sec), order: raw.order,
      disks: {}, adapters: {}, vgList: [], vgActive: [], vgs: {}, lvs: {}, fs: [], df: {}, paging: [], dump: {},
      bootDisk: null, bootlist: [], gpfs: null, oracle: null, ha: null, vios: null, pkgs: {}, errpt: [], notes: [],
      lparId: null, lparName: null, model: null, serial: null, oslevel: null, ioslevel: null,
    };
    const disk = (n) => (h.disks[n] = h.disks[n] || { name: n, attrs: {}, mpio: {}, paths: [], lvs: [] });

    // --- system
    h.oslevel = (sec(raw, 'oslevel') || '').trim().split('\n').pop() || null;
    h.ioslevel = (sec(raw, 'ioslevel') || '').trim().split('\n').pop() || null;
    let t = sec(raw, 'uname-L');
    if (t) { const m = /^\s*(-?\d+)\s+(\S+)/m.exec(t); if (m) { h.lparId = +m[1]; h.lparName = m[2]; } }
    t = sec(raw, 'prtconf');
    if (t) {
      h.model = kv(t, /System Model:\s*(\S+)/);
      h.serial = kv(t, /Machine Serial Number:\s*(\S+)/);
      const li = /LPAR Info:\s*(\d+)\s+(\S+)/.exec(t);
      if (li && h.lparId == null) { h.lparId = +li[1]; h.lparName = li[2]; }
      const hn = kv(t, /Host Name:\s*(\S+)/);
      if (raw.auto && hn) h.name = hn;
    }
    t = sec(raw, 'hostname');
    if (t && raw.auto && t.trim()) h.name = tok(t.trim().split('\n').pop())[0] || h.name;
    // VIOS 는 hostname 이 localhost 인 경우가 흔함 → LPAR 이름으로 대체
    if (/^(localhost|loopback)(\.|$)/i.test(h.name || '') && h.lparName) h.name = h.lparName;
    if (sec(raw, 'ioslevel') != null || sec(raw, 'lsmap') != null) h.role = 'vios';
    if (!h.role) h.role = 'lpar';

    // --- packages
    t = sec(raw, 'lslpp') || '';
    h.pkgs = {
      sddpcm: /devices\.sddpcm/i.test(t), hdlm: /HDLM|dlmfdrv/i.test(t), powerpath: /EMCpower|PowerPath/i.test(t),
      gpfs: kv(t, /gpfs\.base:(\S+)/), powerha: kv(t, /cluster\.es\.server\.rte:(\S+)/),
      odm: S.uniq((t.match(/devices\.fcp\.disk\.[\w.]+|EMC\.\w+[\w.]*|Hitachi[\w.]*|PURE[\w.]*|NetApp[\w.]*/gi) || [])),
      text: t,
    };
    h.mdd = sec(raw, 'mdd') || '';

    // --- lsdev disks
    for (const l of lines(sec(raw, 'lsdev-disk'))) {
      const a = tok(l);
      if (a.length < 2 || !/^(Available|Defined|Stopped)$/.test(a[1])) continue;
      const d = disk(a[0]);
      d.status = a[1];
      let i = 2;
      if (a[2] && (/^[0-9A-Fa-f]{2}-[\w,-]+$/.test(a[2]) || /^U\w/.test(a[2]))) { d.loc = a[2]; i = 3; }
      d.desc = a.slice(i).join(' ');
    }
    // --- lspv
    for (const l of lines(sec(raw, 'lspv'))) {
      const a = tok(l);
      if (a.length < 3 || /^NAME$/i.test(a[0]) || !/^[0-9a-fA-F]{16}$|^none$/i.test(a[1])) continue;
      const d = disk(a[0]);
      d.pvid = /^none$/i.test(a[1]) ? null : a[1].toLowerCase();
      d.vg = /^None$/i.test(a[2]) ? null : a[2];
      d.vgState = a[3] || null;
    }
    for (const l of lines(sec(raw, 'lspv-u'))) {
      const a = tok(l);
      if (a.length < 4 || !/^[0-9a-fA-F]{16}$|^none$/i.test(a[1])) continue;
      const d = disk(a[0]);
      let i = 3;
      if (/^(active|concurrent|locked)$/.test(a[i])) i++;
      if (a[i]) d.uid = d.uid || a[i];
      if (a[i + 1]) d.uuid = a[i + 1];
      if (d.pvid === undefined) { d.pvid = /^none$/i.test(a[1]) ? null : a[1].toLowerCase(); d.vg = /^None$/i.test(a[2]) ? null : a[2]; }
    }
    // --- per-device lsattr (disks and fscsi)
    for (const n of args(raw, 'lsattr')) {
      const attrs = {};
      for (const l of lines(sec(raw, 'lsattr', n))) {
        const a = tok(l);
        if (a.length >= 2 && /^[a-zA-Z_][\w]*$/.test(a[0]) && a[0] !== 'attribute') attrs[a[0]] = a[1];
      }
      if (/^fscsi/.test(n)) (h.adapters[n] = h.adapters[n] || { name: n }).attrs = attrs;
      else if (h.disks[n] || /disk|^asm|^ora/i.test(n) || attrs.pvid !== undefined || attrs.reserve_policy) {
        const d = disk(n);
        Object.assign(d.attrs, attrs);
      }
    }
    for (const n of args(raw, 'lsmpio-q')) {
      const text = sec(raw, 'lsmpio-q', n);
      // "lsmpio: 0551-252 Device hdisk9 not found." 같은 오류 출력으로 없는 디스크를 만들지 않게
      if (!h.disks[n] && (!text || /not found|does not exist|0551-\d+|^lsmpio:/m.test(text))) continue;
      const d = disk(n);
      for (const l of lines(text)) {
        const m = /^\s*([A-Za-z][\w ]*?):\s*(.*?)\s*$/.exec(l);
        if (m && m[1] !== 'Device' && m[1] !== 'lsmpio') d.mpio[m[1]] = m[2];
      }
    }
    for (const n of args(raw, 'bootinfo-s')) {
      const v = num(tok(sec(raw, 'bootinfo-s', n).trim().split('\n').pop() || '')[0]);
      if (v) disk(n).sizeMB = v; // 0 = 열 수 없는 디스크(rc≠0) → 크기 모름
    }
    for (const n of args(raw, 'lscfg')) {
      const text = sec(raw, 'lscfg', n);
      const head = new RegExp('^\\s*' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+(\\S+)\\s*(.*)$', 'm').exec(text);
      if (/^(fcs|vscsi)/.test(n)) {
        const a = (h.adapters[n] = h.adapters[n] || { name: n });
        if (head) { a.loc = head[1]; a.desc = head[2]; }
        a.wwpn = kv(text, /Network Address\.+\s*([0-9A-Fa-f]{16})/);
        a.virtual = /Virtual/i.test(a.desc || '');
      } else if (h.disks[n] || head) {
        const d = disk(n);
        if (head && /^U/.test(head[1])) { d.physloc = head[1]; d.desc = d.desc || head[2]; }
        const mt = kv(text, /Machine Type and Model\.+\s*(\S+)/);
        if (mt) d.pcmType = d.pcmType || mt;
        const sn = kv(text, /Serial Number\.+\s*(\S+)/);
        if (sn) d.hwSerial = sn;
      }
    }
    // paths
    let pathText = sec(raw, 'lspath');
    if (pathText) {
      for (const l of lines(pathText)) {
        const a = tok(l);
        if (a.length >= 3 && /^(Enabled|Disabled|Failed|Defined|Missing|Available)$/.test(a[0]) && h.disks[a[1]]) {
          h.disks[a[1]].paths.push({ status: a[0], parent: a[2] });
        }
      }
    } else if ((pathText = sec(raw, 'lsmpio'))) {
      for (const l of lines(pathText)) {
        const a = tok(l);
        if (a.length >= 5 && h.disks[a[0]] && /^\d+$/.test(a[1])) h.disks[a[0]].paths.push({ status: a[2], parent: a[4] });
      }
    }
    // SDDPCM pcmpath query device
    t = sec(raw, 'pcmpath');
    if (t) {
      const re = /DEVICE NAME:\s*(\S+)\s+TYPE:\s*(\S+)[^\n]*\n\s*SERIAL:\s*(\S+)/g;
      let m;
      while ((m = re.exec(t))) { const d = disk(m[1]); d.pcmType = m[2]; d.pcmSerial = m[3]; d.sdd = true; }
      h.pkgs.sddpcm = true;
    }
    t = sec(raw, 'bootinfo-b');
    if (t) h.bootDisk = (tok(t.trim().split('\n').pop() || '')[0]) || null;
    for (const l of lines(sec(raw, 'bootlist'))) {
      const a = tok(l);
      if (a[0] && /^(hdisk|cd|ent|fcs|\w*disk)\w*/.test(a[0]) && !/^usage/i.test(a[0]) && !h.bootlist.includes(a[0])) h.bootlist.push(a[0]); // 경로별 중복 제거
    }
    for (const l of lines(sec(raw, 'lsps'))) {
      const a = tok(l);
      if (a.length >= 4 && h.disks[a[1]] !== undefined) h.paging.push({ lv: a[0], pv: a[1], vg: a[2], size: a[3], active: a[5] });
      else if (a.length >= 4 && /^\w+$/.test(a[0]) && /^hdisk|disk/.test(a[1])) h.paging.push({ lv: a[0], pv: a[1], vg: a[2], size: a[3], active: a[5] });
    }
    t = sec(raw, 'sysdumpdev');
    if (t) { h.dump.primary = kv(t, /primary\s+(\S+)/); h.dump.secondary = kv(t, /secondary\s+(\S+)/); }

    // finish disks
    for (const d of Object.values(h.disks)) finishDisk(d, h);

    // --- LVM
    h.vgList = tok(sec(raw, 'lsvg') || '').filter((x) => /^[\w.-]+$/.test(x) && x !== 'lsvg');
    h.vgActive = tok(sec(raw, 'lsvg-o') || '').filter((x) => /^[\w.-]+$/.test(x));
    const vgNames = S.uniq([].concat(h.vgList, h.vgActive, args(raw, 'lsvg-info'), args(raw, 'lsvg-l'), args(raw, 'lsvg-p')));
    for (const vn of vgNames) {
      const vg = (h.vgs[vn] = { name: vn, active: h.vgActive.includes(vn), lvs: [], pvs: [] });
      const it = sec(raw, 'lsvg-info', vn);
      if (it) {
        vg.info = true;
        vg.state = kv(it, /VG STATE:\s*(\S+)/);
        vg.permission = kv(it, /VG PERMISSION:\s*(\S+)/);
        vg.ppMB = num(kv(it, /PP SIZE:\s*(\d+)\s*megabyte/));
        vg.totalPP = num(kv(it, /TOTAL PPs:\s*(\d+)/));
        vg.freePP = num(kv(it, /FREE PPs:\s*(\d+)/));
        vg.usedPP = num(kv(it, /USED PPs:\s*(\d+)/));
        const q = /QUORUM:\s*(\d+)\s*\((\w+)\)/.exec(it);
        vg.quorum = q ? q[2] : null;
        vg.stalePP = num(kv(it, /STALE PPs:\s*(\d+)/)) || 0;
        vg.stalePV = num(kv(it, /STALE PVs:\s*(\d+)/)) || 0;
        vg.maxPPvg = num(kv(it, /MAX PPs per VG:\s*(\d+)/));
        vg.maxPPpv = num(kv(it, /MAX PPs per PV:\s*(\d+)/));
        vg.maxPV = num(kv(it, /MAX PVs:\s*(\d+)/));
        vg.scalable = vg.maxPPpv == null && vg.maxPPvg != null;
        vg.vgType = vg.scalable ? 'scalable' : vg.maxPV > 32 ? 'big' : 'normal';
        vg.concurrent = kv(it, /Concurrent:\s*(\S+)/);
        vg.vgMode = kv(it, /VG Mode:\s*(\S+)/);
        vg.autoOn = kv(it, /AUTO ON:\s*(\S+)/);
        vg.totalPV = num(kv(it, /TOTAL PVs:\s*(\d+)/));
      }
      let rows = false;
      for (const l of lines(sec(raw, 'lsvg-l', vn))) {
        if (/^LV NAME/.test(l)) { rows = true; continue; }
        const a = tok(l);
        if (!rows || a.length < 6) continue;
        const lv = (h.lvs[a[0]] = h.lvs[a[0]] || { name: a[0] });
        Object.assign(lv, { vg: vn, type: a[1], lps: +a[2], pps: +a[3], npv: +a[4], state: a[5], mount: a.slice(6).join(' ') || 'N/A' });
        vg.lvs.push(a[0]);
      }
      rows = false;
      for (const l of lines(sec(raw, 'lsvg-p', vn))) {
        if (/^PV_NAME/.test(l)) { rows = true; continue; }
        const a = tok(l);
        if (!rows || a.length < 4) continue;
        vg.pvs.push({ name: a[0], state: a[1], total: +a[2], free: +a[3] });
        const d = h.disks[a[0]] || disk(a[0]);
        d.vg = d.vg || vn; d.totalPP = +a[2]; d.freePP = +a[3]; d.pvState = a[1];
      }
      if (!vg.pvs.length) {
        for (const d of Object.values(h.disks)) if (d.vg === vn) vg.pvs.push({ name: d.name, state: d.vgState });
      }
    }
    for (const n of args(raw, 'lslv')) {
      const it = sec(raw, 'lslv', n);
      const lv = (h.lvs[n] = h.lvs[n] || { name: n });
      lv.vg = lv.vg || kv(it, /VOLUME GROUP:\s*(\S+)/);
      lv.type = lv.type || kv(it, /TYPE:\s*(\S+)/);
      lv.copies = num(kv(it, /COPIES:\s*(\d+)/)) || 1;
      lv.lps = lv.lps || num(kv(it, /\bLPs:\s*(\d+)/));
      lv.staleLP = num(kv(it, /STALE PPs:\s*(\d+)/)) || 0;
      lv.upperBound = num(kv(it, /UPPER BOUND:\s*(\d+)/));
      lv.strict = kv(it, /EACH LP COPY ON A SEPARATE PV \?:\s*(\S+)/);
      lv.uid = num(kv(it, /DEVICE UID:\s*(\d+)/));
      lv.gid = num(kv(it, /DEVICE GID:\s*(\d+)/));
      lv.perm = kv(it, /DEVICE PERMISSIONS:\s*(\d+)/);
      lv.subtype = kv(it, /DEVICESUBTYPE:\s*(\S+)/);
      lv.mount = lv.mount || kv(it, /MOUNT POINT:\s*(\S+)/);
      lv.state = lv.state || kv(it, /LV STATE:\s*(\S+)/);
    }
    for (const n of args(raw, 'lspv-l')) {
      const d = disk(n);
      let rows = false;
      for (const l of lines(sec(raw, 'lspv-l', n))) {
        if (/^LV NAME/.test(l)) { rows = true; continue; }
        const a = tok(l);
        if (rows && a.length >= 3) d.lvs.push({ lv: a[0], lps: +a[1], pps: +a[2] });
      }
    }
    for (const vg of Object.values(h.vgs)) {
      vg.copies = Math.max(1, ...vg.lvs.map((n) => h.lvs[n].copies || (h.lvs[n].lps ? Math.round(h.lvs[n].pps / h.lvs[n].lps) : 1)));
    }

    // --- filesystems
    for (const l of lines(sec(raw, 'df'))) {
      const a = tok(l);
      if (a.length < 7 || a[0] === 'Filesystem') continue;
      h.df[a[a.length - 1]] = { dev: a[0], gb: num(a[1]), freeGB: num(a[2]), used: a[3] };
    }
    t = sec(raw, 'filesystems');
    if (t) {
      let cur = null;
      for (const l of lines(t)) {
        if (/^\s*\*/.test(l)) continue;
        let m = /^(\/\S*):\s*$/.exec(l);
        if (m) { cur = { mount: m[1] }; h.fs.push(cur); continue; }
        m = /^\s+(\w+)\s*=\s*(.*?)\s*$/.exec(l);
        if (m && cur) cur[m[1]] = m[2];
      }
    }
    if (!h.fs.length) for (const [mnt, v] of Object.entries(h.df)) h.fs.push({ mount: mnt, dev: v.dev });
    for (const f of h.fs) {
      const lvn = (f.dev || '').replace(/^\/dev\//, '');
      if (h.lvs[lvn]) { f.lv = lvn; f.vg = h.lvs[lvn].vg; }
      const df = h.df[f.mount];
      if (df) { f.gb = df.gb; f.freeGB = df.freeGB; f.mounted = true; }
    }

    // --- GPFS / Oracle / PowerHA / VIOS
    h.gpfs = parseGpfs(raw, h);
    h.oracle = parseOracle(raw, h);
    h.ha = parseHA(raw, h);
    h.vios = parseVios(raw, h);

    // --- errpt
    for (const l of lines(sec(raw, 'errpt'))) {
      const a = tok(l);
      if (a.length >= 6 && /^[0-9A-F]{8}$/.test(a[0]) && /^\d{10}$/.test(a[1])) {
        h.errpt.push({ id: a[0], ts: a[1], type: a[2], cls: a[3], res: a[4], desc: a.slice(5).join(' '), line: l.trim() });
      }
    }

    markUse(h);
    h.missing = checkMissing(h, raw);
    return h;
  };

  function finishDisk(d, h) {
    const at = d.attrs;
    if (!d.pvid && at.pvid && !/^none$/i.test(at.pvid)) d.pvid = at.pvid.slice(0, 16).toLowerCase();
    if (!d.uid && at.unique_id) d.uid = at.unique_id;
    if (!d.sizeMB) d.sizeMB = num(at.size_in_mb) || S.parseCap(d.mpio.Capacity) || null;
    d.reserve = at.reserve_policy || null;
    d.qd = num(at.queue_depth);
    d.algorithm = at.algorithm || null;
    d.hcheck = num(at.hcheck_interval);
    d.lunId = at.lun_id || null;
    if (!d.lunId && d.physloc) { const m = /-L([0-9A-Fa-f]+)$/.exec(d.physloc); if (m) d.lunId = '0x' + m[1].toLowerCase(); }
    d.virtual = /Virtual SCSI/i.test(d.desc || '');
    const pcm = at.PCM || '';
    d.driver = d.virtual ? 'vSCSI' : /sddpcm/i.test(pcm) || d.sdd || /^IBM MPIO FC/i.test(d.desc || '') ? 'SDDPCM'
      : /^hdiskpower/.test(d.name) ? 'PowerPath' : /dlm|HDLM/i.test(pcm) ? 'HDLM' : pcm ? 'AIXPCM' : d.paths.length ? 'MPIO' : '-';
    // identity: volume serial (NAA) preferred, then unique_id
    const ser = (d.mpio['Volume Serial'] || '').replace(/\s*\(.*\)\s*$/, '').trim().replace(/\s+/g, ' ');
    d.serial = ser || d.pcmSerial || null;
    if (!d.serial && d.uid && !d.virtual) { const m = /6[0-9A-Fa-f]{31}/.exec(d.uid); if (m) d.serial = m[0].toUpperCase(); }
    d.ids = [];
    if (d.serial) d.ids.push('S:' + d.serial.toUpperCase());
    if (d.uid) d.ids.push('U:' + stripVscsi(d.uid));
    d.storage = S.storageOf(d);
    if (d.name === h.bootDisk) d.boot = true;
  }
  function stripVscsi(u) { return String(u).replace(/\d\dVDASD\d\dAIXvscsi$/i, ''); }
  S.stripVscsi = stripVscsi;

  // ------------------------------------------------------------ GPFS
  function parseGpfs(raw, h) {
    const cl = sec(raw, 'mmlscluster');
    const nsdX = sec(raw, 'mmlsnsd-X');
    if (!cl && !nsdX && !sec(raw, 'mmlsnsd') && !args(raw, 'mmlsdisk').length) return null;
    const g = { cluster: null, clusterId: null, repo: null, nodes: [], config: {}, nsds: {}, fss: {}, state: [], mounts: {} };
    if (cl) {
      g.cluster = kv(cl, /GPFS cluster name:\s*(\S+)/);
      g.clusterId = kv(cl, /GPFS cluster id:\s*(\S+)/);
      g.repo = kv(cl, /Repository type:\s*(\S+)/) || (/Primary server:/.test(cl) ? 'server-based' : null);
      for (const l of lines(cl)) {
        const a = tok(l);
        if (a.length >= 4 && /^\d+$/.test(a[0]) && /^\d+\.\d+\.\d+\.\d+$/.test(a[2])) {
          g.nodes.push({ num: +a[0], daemon: a[1], ip: a[2], admin: a[3], designation: a[4] || '' });
        }
      }
    }
    const cf = sec(raw, 'mmlsconfig');
    if (cf) {
      for (const l of lines(cf)) {
        const m = /^(\w+)\s+(.+?)\s*$/.exec(l);
        if (m && !/^(Configuration|File)$/.test(m[1])) g.config[m[1]] = m[2];
      }
      g.cluster = g.cluster || g.config.clusterName;
      g.clusterId = g.clusterId || g.config.clusterId;
      if (!g.repo && g.config.ccrEnabled) g.repo = /yes/i.test(g.config.ccrEnabled) ? 'CCR' : 'server-based';
    }
    g.tiebreakers = (g.config.tiebreakerDisks || '').replace(/"/g, '').split(';').map((s) => s.trim()).filter((s) => s && s !== 'no');
    // mmlsnsd: fs, nsd, servers
    for (const l of lines(sec(raw, 'mmlsnsd'))) {
      let m = /^\s*\(free disk\)\s+(\S+)\s+(.*?)\s*$/.exec(l);
      let fs = null, n, sv;
      if (m) { n = m[1]; sv = m[2]; }
      else {
        const a = tok(l);
        if (a.length < 3 || /^(File|-)/.test(a[0])) continue;
        fs = a[0]; n = a[1]; sv = a.slice(2).join(' ');
      }
      const nsd = (g.nsds[n] = g.nsds[n] || { name: n, devices: {} });
      nsd.fs = fs;
      nsd.servers = /directly attached/i.test(sv) ? [] : sv.split(',').map((s) => s.trim()).filter(Boolean);
    }
    for (const l of lines(nsdX)) {
      const a = tok(l);
      if (a.length < 5 || !/^[0-9A-F]{16}$/i.test(a[1])) continue;
      const nsd = (g.nsds[a[0]] = g.nsds[a[0]] || { name: a[0], devices: {} });
      nsd.volId = a[1];
      nsd.devices[a[4]] = a[2].replace(/^\/dev\//, '');
      nsd.remarks = a.slice(5).join(' ');
    }
    // mmlsfs all
    const fsT = sec(raw, 'mmlsfs');
    if (fsT) {
      let cur = null;
      for (const l of lines(fsT)) {
        let m = /File system attributes for \/dev\/(\S+?):?\s*$/.exec(l);
        if (m) { cur = g.fss[m[1]] = g.fss[m[1]] || { name: m[1], disks: [] }; continue; }
        m = /^\s*-(\w)\s+(\S+)/.exec(l);
        if (m && cur) {
          const f = m[1], v = m[2];
          if (f === 'm') cur.metaRep = +v; if (f === 'r') cur.dataRep = +v; if (f === 'M') cur.maxMetaRep = +v;
          if (f === 'R') cur.maxDataRep = +v; if (f === 'B') cur.blockSize = v; if (f === 'T') cur.mountPoint = v;
          if (f === 'd') cur.diskNames = v.split(';').filter(Boolean);
          if (f === 'V') cur.version = v;
        }
      }
    }
    for (const fsn of args(raw, 'mmlsdisk')) {
      const fs = (g.fss[fsn] = g.fss[fsn] || { name: fsn, disks: [] });
      fs.disks = [];
      for (const l of lines(sec(raw, 'mmlsdisk', fsn))) {
        const a = tok(l);
        if (a.length < 8 || !/^\d+$/.test(a[2]) || !/^-?\d+$/.test(a[3])) continue;
        const d = { name: a[0], driver: a[1], fg: +a[3], meta: a[4] === 'yes', data: a[5] === 'yes', status: a[6], avail: a[7] };
        let i = 8;
        if (/^\d+$/.test(a[i])) { d.diskId = +a[i]; i++; }
        d.pool = a[i] || 'system';
        d.remarks = a.slice(i + 1).join(' ');
        d.desc = /\bdesc\b/.test(d.remarks);
        fs.disks.push(d);
        const nsd = (g.nsds[d.name] = g.nsds[d.name] || { name: d.name, devices: {} });
        nsd.fs = fsn;
      }
    }
    // mmdf: "Disks in storage pool: system (Maximum disk size allowed is 830 GB)" — fixed at mmcrfs time
    const UNIT = { KB: 1 / 1024, MB: 1, GB: 1024, TB: 1024 * 1024, PB: 1024 * 1024 * 1024 };
    for (const fsn of args(raw, 'mmdf')) {
      const fs = (g.fss[fsn] = g.fss[fsn] || { name: fsn, disks: [] });
      for (const l of lines(sec(raw, 'mmdf', fsn))) {
        const m = /Disks in storage pool:\s*(\S+)\s*\(Maximum disk size allowed is\s*([\d.]+)\s*([KMGTP]B)\)/i.exec(l);
        if (m) (fs.maxDiskMB = fs.maxDiskMB || {})[m[1]] = Math.round(parseFloat(m[2]) * UNIT[m[3].toUpperCase()]);
      }
    }
    for (const fs of Object.values(g.fss)) {
      if (!fs.disks.length && fs.diskNames) fs.disks = fs.diskNames.map((n) => ({ name: n, fg: null, meta: true, data: true, pool: 'system' }));
      for (const d of fs.disks) if (g.nsds[d.name]) g.nsds[d.name].fs = fs.name;
    }
    for (const l of lines(sec(raw, 'mmgetstate'))) {
      const a = tok(l);
      if (a.length >= 3 && /^\d+$/.test(a[0])) g.state.push({ num: +a[0], node: a[1], state: a[2] });
    }
    let cur = null;
    for (const l of lines(sec(raw, 'mmlsmount'))) {
      const m = /File system (\S+) is mounted on (\d+) nodes?/.exec(l);
      if (m) { cur = g.mounts[m[1]] = []; continue; }
      if (/File system (\S+) is not mounted/.test(l)) { g.mounts[/File system (\S+)/.exec(l)[1]] = []; cur = null; continue; }
      const a = tok(l);
      if (cur && a.length >= 2 && /^\d+\.\d+\.\d+\.\d+$/.test(a[0])) cur.push(a[1]);
    }
    return g;
  }

  // ------------------------------------------------------------ Oracle
  const LSL = /^([bcdlps-][rwxsStT-]{9}\S*)\s+\d+\s+(\S+)\s+(\S+)\s+(?:(\d+),\s*(\d+)|(\d+))\s+\w{3}\s+\d+\s+[\d:]+\s+(\S+)(?:\s+->\s+(\S+))?\s*$/;
  S.parseLsl = (l) => {
    const m = LSL.exec(l);
    if (!m) return null;
    return { mode: m[1], owner: m[2], group: m[3], major: m[4] != null ? +m[4] : null, minor: m[5] != null ? +m[5] : null, path: m[7], target: m[8] || null };
  };
  function parseOracle(raw, h) {
    const o = { pmon: [], oratab: [], raw: [], links: [], asm: [], votes: [], kfod: sec(raw, 'kfod'), rhdisk: {} };
    for (const l of lines(sec(raw, 'pmon'))) {
      const m = /(ora|asm|apx|mdb)_pmon_(\S+)/.exec(l);
      if (m) o.pmon.push({ user: tok(l)[0], kind: m[1], sid: m[2] });
    }
    for (const l of lines(sec(raw, 'oratab'))) {
      const m = /^([^#:\s][^:]*):([^:]+):(\w)/.exec(l.trim());
      if (m) o.oratab.push({ sid: m[1], home: m[2], auto: m[3] });
    }
    for (const l of lines(sec(raw, 'rhdisks'))) {
      const e = S.parseLsl(l);
      if (e && e.major != null) o.rhdisk[e.major + ',' + e.minor] = e.path.replace(/^\/dev\/r/, '');
    }
    for (const l of lines(sec(raw, 'rawdev'))) {
      const e = S.parseLsl(l);
      if (!e || e.owner === 'root' || !/^c/.test(e.mode)) continue;
      const base = e.path.replace(/^\/dev\//, '').replace(/^r/, '');
      e.disk = h.disks[base] ? base : o.rhdisk[e.major + ',' + e.minor] || null;
      e.lv = !e.disk && h.lvs[base] ? base : null;
      o.raw.push(e);
    }
    for (const l of lines(sec(raw, 'oralinks'))) {
      const e = S.parseLsl(l);
      if (e && e.target) o.links.push(e);
    }
    const sq = sec(raw, 'asm-sql');
    if (sq) {
      for (const l of lines(sq)) {
        const a = l.split('|').map((s) => s.trim());
        if (a.length < 9 || !/^\d+$/.test(a[5])) continue;
        o.asm.push({ dg: a[0] === '-' ? null : a[0], name: a[1] === '-' ? null : a[1], path: a[2], header: a[3], mount: a[4], totalMB: +a[5], freeMB: +a[6], fg: a[7] === '-' ? null : a[7], redundancy: a[8] === '-' ? null : a[8] });
      }
    }
    if (!o.asm.length && sec(raw, 'asmcmd-lsdsk')) {
      let hdr = null;
      for (const l of lines(sec(raw, 'asmcmd-lsdsk'))) {
        const a = tok(l);
        if (/Total_MB/.test(l) && /Path/.test(l)) { hdr = a; continue; }
        if (!hdr || !a.length) continue;
        const r = {};
        const path = a[a.length - 1];
        if (a.length === hdr.length) hdr.forEach((k, i) => { r[k] = a[i]; });
        o.asm.push({ dg: null, name: r.Name || null, path, header: 'MEMBER', totalMB: +(r.Total_MB || a[0]), freeMB: +(r.Free_MB || a[1]), fg: r.Failgroup || null });
      }
    }
    for (const a of o.asm) {
      const base = a.path.replace(/^\/dev\//, '').replace(/^r/, '');
      a.disk = h.disks[base] ? base : null;
      if (!a.disk) {
        const rd = o.raw.find((e) => e.path === a.path);
        if (rd && rd.disk) a.disk = rd.disk;
      }
    }
    for (const l of lines(sec(raw, 'votedisk'))) {
      const m = /^\s*\d+\.\s+(\w+)\s+(\S+)\s+\((\S+)\)\s+\[(\S+)\]/.exec(l);
      if (m) o.votes.push({ state: m[1], fuid: m[2], path: m[3], dg: m[4] });
    }
    if (!o.pmon.length && !o.raw.length && !o.asm.length && !o.links.length) return null;
    return o;
  }

  // ------------------------------------------------------------ PowerHA / CAA
  function parseHA(raw, h) {
    // "Cluster services are not active" / command not found 같은 출력은 없는 것으로 취급
    const live = (t) => (t && !/not active|not found|not configured|No such file|cannot|0513-|clmgr:\s*ERROR/i.test(t) && t.trim() ? t : null);
    const rgT = live(sec(raw, 'clRGinfo')), cmT = live(sec(raw, 'clmgr-rg')), ldT = live(sec(raw, 'lscluster-d')), ccT = live(sec(raw, 'clmgr-cluster'));
    if (!rgT && !cmT && !ldT && !ccT) return null;
    const ha = { cluster: null, rgs: {}, repDisks: [], nodes: [] };
    let curRg = null;
    for (const l of lines(rgT)) {
      if (/^-+$|Group Name/.test(l.trim())) continue;
      const a = tok(l);
      if (!a.length) continue;
      if (/^\S/.test(l) && a.length >= 3) {
        curRg = (ha.rgs[a[0]] = ha.rgs[a[0]] || { name: a[0], vgs: [], states: {} });
        curRg.states[a[2]] = a[1];
      } else if (curRg && a.length >= 2) curRg.states[a[1]] = a[0];
    }
    if (cmT) {
      for (const block of cmT.split(/\n(?=NAME=)/)) {
        const name = kv(block, /^NAME="([^"]*)"/m);
        if (!name) continue;
        const rg = (ha.rgs[name] = ha.rgs[name] || { name, vgs: [], states: {} });
        rg.vgs = S.uniq(rg.vgs.concat(tok(kv(block, /^VOLUME_GROUP="([^"]*)"/m) || '')));
        rg.nodes = tok(kv(block, /^NODES="([^"]*)"/m) || '');
        rg.current = kv(block, /^CURRENT_NODE="([^"]*)"/m);
        rg.state = kv(block, /^STATE="([^"]*)"/m);
      }
    }
    for (const l of lines(sec(raw, 'cllsvg'))) {
      const a = tok(l);
      if (a.length >= 2 && ha.rgs[a[0]]) ha.rgs[a[0]].vgs = S.uniq(ha.rgs[a[0]].vgs.concat(a.slice(1)));
    }
    if (ldT) {
      ha.cluster = kv(ldT, /Cluster Name:\s*(\S+)/);
      const re = /^\s*(\S+):\s*\n(?:[^\n]*\n){0,6}?\s*Type\s*:\s*(\S+)/gm;
      let m;
      while ((m = re.exec(ldT))) if (/REPDISK/i.test(m[2])) ha.repDisks.push(m[1]);
      ha.repDisks = S.uniq(ha.repDisks);
    }
    if (ccT) {
      ha.cluster = ha.cluster || kv(ccT, /CLUSTER_NAME="([^"]*)"/);
      ha.nodes = tok(kv(ccT, /^NODES="([^"]*)"/m) || '');
      ha.state = kv(ccT, /^STATE="([^"]*)"/m);
      const rep = kv(ccT, /^REPOSITORIES="([^"]*)"/m) || kv(ccT, /^REPOSITORY="([^"]*)"/m);
      if (rep) for (const x of tok(rep)) if (h.disks[x]) ha.repDisks = S.uniq(ha.repDisks.concat(x));
    }
    for (const d of Object.values(h.disks)) if (d.vg === 'caavg_private') ha.repDisks = S.uniq(ha.repDisks.concat(d.name));
    const lm = live(sec(raw, 'lscluster-m'));
    if (lm && !ha.nodes.length) {
      const re = /Node name:\s*(\S+)/g; let m;
      while ((m = re.exec(lm))) ha.nodes.push(m[1].split('.')[0]);
    }
    if (!ha.cluster && !ha.nodes.length && !ha.repDisks.length && !Object.keys(ha.rgs).length) return null;
    return ha;
  }

  // ------------------------------------------------------------ VIOS
  function parseVios(raw, h) {
    const mp = sec(raw, 'lsmap'), np = sec(raw, 'lsmap-npiv');
    if (!mp && !np && !args(raw, 'chkdev').length) return null;
    const v = { vhosts: {}, vtds: [], npiv: [], chk: {} };
    let cur = null, vtd = null;
    for (const l of lines(mp)) {
      let m = /^(vhost\d+)\s+(\S+)\s+(0x[0-9a-fA-F]+)/.exec(l);
      if (m) { cur = v.vhosts[m[1]] = { name: m[1], loc: m[2], clientId: parseInt(m[3], 16), vtds: [] }; vtd = null; continue; }
      m = /^VTD\s+(\S+)/.exec(l);
      if (/^VTD\s+NO VIRTUAL TARGET/i.test(l)) { vtd = null; continue; }
      if (m && cur) { vtd = { vtd: m[1], vhost: cur.name, clientId: cur.clientId }; cur.vtds.push(vtd); v.vtds.push(vtd); continue; }
      if (!vtd) continue;
      if ((m = /^Status\s+(\S+)/.exec(l))) vtd.status = m[1];
      else if ((m = /^LUN\s+(0x[0-9a-fA-F]+)/.exec(l))) vtd.lun = m[1].toLowerCase();
      else if ((m = /^Backing device\s+(\S+)/.exec(l))) vtd.backing = m[1];
      else if ((m = /^Physloc\s+(\S+)/.exec(l))) vtd.physloc = m[1];
    }
    cur = null;
    for (const l of lines(np)) {
      let m = /^(vfchost\d+)\s+(\S+)\s+(\d+)\s*(\S*)\s*(\S*)/.exec(l);
      if (m) { cur = { vfchost: m[1], loc: m[2], clientId: +m[3], client: m[4] || null, os: m[5] || null }; v.npiv.push(cur); continue; }
      if (!cur) continue;
      if ((m = /^Status:\s*(\S+)/.exec(l))) cur.status = m[1];
      if ((m = /FC name:\s*(\S+)/.exec(l))) cur.fc = m[1];
      if ((m = /VFC client name:\s*(\S+)/.exec(l))) cur.clientFc = m[1];
    }
    for (const n of args(raw, 'chkdev')) {
      const t = sec(raw, 'chkdev', n);
      const c = { udid: kv(t, /UDID:\s*(\S+)/) || kv(t, /IDENTIFIER:\s*(\S+)/), p2v: kv(t, /PHYS2VIRT_CAPABLE:\s*(\S+)/), vtd: kv(t, /^VTD:\s*(\S+)/m) };
      v.chk[n] = c;
      if (h.disks[n] && c.udid) {
        h.disks[n].udid = c.udid;
        h.disks[n].ids = S.uniq(h.disks[n].ids.concat('U:' + c.udid));
      }
    }
    for (const x of v.vtds) if (x.backing && h.disks[x.backing]) (h.disks[x.backing].vtds = h.disks[x.backing].vtds || []).push(x);
    return v;
  }

  // ------------------------------------------------------------ usage of each disk on this host
  function markUse(h) {
    const vgReal = new Set(Object.keys(h.vgs).concat(h.vgList));
    const nsdNames = h.gpfs ? new Set(Object.keys(h.gpfs.nsds)) : new Set();
    for (const d of Object.values(h.disks)) {
      d.use = null;
      if (d.vg === 'caavg_private') d.use = { type: 'caa' };
      else if (d.vg && (nsdNames.has(d.vg) || /^gpfs\d+nsd$/.test(d.vg)) && !vgReal.has(d.vg)) d.use = { type: 'gpfs', nsd: d.vg };
      else if (d.vg) d.use = { type: 'vg', vg: d.vg };
    }
    if (h.gpfs) {
      for (const nsd of Object.values(h.gpfs.nsds)) {
        const dev = nsd.devices[h.name] || nsd.devices[shortName(h.name)] || matchNodeDev(nsd, h);
        if (dev && h.disks[dev]) h.disks[dev].use = { type: 'gpfs', nsd: nsd.name, fs: nsd.fs };
        else for (const d of Object.values(h.disks)) if (d.use && d.use.type === 'gpfs' && d.use.nsd === nsd.name) d.use.fs = nsd.fs;
      }
    }
    if (h.ha) for (const n of h.ha.repDisks) if (h.disks[n]) h.disks[n].use = { type: 'caa' };
    if (h.oracle) {
      for (const a of h.oracle.asm) if (a.disk && h.disks[a.disk] && a.dg) h.disks[a.disk].use = { type: 'asm', dg: a.dg, asmName: a.name, path: a.path };
      for (const e of h.oracle.raw) {
        if (e.disk && h.disks[e.disk] && !h.disks[e.disk].use) h.disks[e.disk].use = { type: 'raw', dev: e.path, owner: e.owner, group: e.group, mode: e.mode };
      }
      for (const lk of h.oracle.links) {
        const base = lk.target.replace(/^\/dev\//, '').replace(/^r/, '');
        if (h.disks[base]) {
          const d = h.disks[base];
          if (!d.use) d.use = { type: 'raw', dev: lk.target };
          if (d.use.type === 'raw') (d.use.links = d.use.links || []).push(lk.path);
        }
        if (h.lvs[base]) (h.lvs[base].links = h.lvs[base].links || []).push(lk.path);
      }
      for (const e of h.oracle.raw) if (e.lv && h.lvs[e.lv]) Object.assign(h.lvs[e.lv], { rawOwner: e.owner, rawGroup: e.group, rawMode: e.mode });
      for (const a of h.oracle.asm) if (a.disk && h.disks[a.disk]) {
        const rd = h.oracle.raw.find((e) => e.disk === a.disk);
        if (rd && h.disks[a.disk].use) Object.assign(h.disks[a.disk].use, { owner: rd.owner, group: rd.group, mode: rd.mode });
      }
    }
    if (h.vios) for (const x of h.vios.vtds) if (h.disks[x.backing] && !h.disks[x.backing].use) h.disks[x.backing].use = { type: 'vios-backing', vtd: x.vtd, vhost: x.vhost, clientId: x.clientId };
    for (const lv of Object.values(h.lvs)) {
      lv.oracle = !!(lv.rawOwner && !/^root$/.test(lv.rawOwner)) || (lv.uid != null && lv.uid !== 0 && lv.type === 'raw') || !!(lv.links && lv.links.length);
    }
  }
  function shortName(n) { return String(n).split('.')[0]; }
  function matchNodeDev(nsd, h) {
    for (const [node, dev] of Object.entries(nsd.devices)) if (shortName(node) === shortName(h.name)) return dev;
    return null;
  }

  function checkMissing(h, raw) {
    const need = [['lsdev-disk', 'lsdev -Cc disk'], ['lspv', 'lspv'], ['lsvg', 'lsvg']];
    const miss = [];
    for (const [k, c] of need) if (!raw.sec[k]) miss.push(c);
    const ds = Object.values(h.disks);
    if (ds.length && !ds.some((d) => Object.keys(d.attrs).length)) miss.push('lsattr -El hdiskN (디스크 속성)');
    if (ds.length && !ds.some((d) => d.sizeMB)) miss.push('bootinfo -s / lsmpio -ql (디스크 크기)');
    if (ds.length && !ds.some((d) => d.serial || d.uid)) miss.push('lspv -u / lsmpio -ql (LUN 일련번호)');
    if (Object.keys(h.vgs).some((v) => h.vgs[v].active && !h.vgs[v].info)) miss.push('lsvg <vg> (VG 상세)');
    if (h.role !== 'vios' && !raw.sec['bootinfo-b']) miss.push('bootinfo -b');
    return miss;
  }

  // ------------------------------------------------------------ public: text(s) -> hosts
  S.parse = function (inputs) {
    // inputs: string | [{name, text}]
    const list = typeof inputs === 'string' ? [{ name: '', text: inputs }] : inputs;
    const out = [];
    for (const inp of list) {
      const fb = (inp.name || '').replace(/\.[^.]*$/, '').replace(/^(?:sanmig|nexus[_-]aix)_/, '').replace(/_\d{8,}$/, '') || 'host';
      for (const raw of S.splitBundles(inp.text, fb)) out.push(S.buildHost(raw));
    }
    // same host pasted twice: keep the later one
    const byName = new Map();
    for (const h of out) byName.set(h.name, h);
    return Array.from(byName.values());
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
