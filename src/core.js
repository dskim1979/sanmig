// MAKUS NEXUS AIX core: namespace, small helpers, command -> section mapping, storage detection.
// Works in the browser (global SANMIG) and in Node (require then globalThis.SANMIG).
(function (G) {
  'use strict';
  const S = (G.SANMIG = G.SANMIG || {});
  S.PRODUCT = 'MAKUS NEXUS AIX';
  S.VERSION = '1.1.0';

  S.esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  S.fmtMB = (mb) => {
    if (mb == null || isNaN(mb)) return '-';
    if (mb >= 1048576) return (mb / 1048576).toFixed(2).replace(/\.?0+$/, '') + ' TB';
    if (mb >= 1024) return (mb / 1024).toFixed(1).replace(/\.0$/, '') + ' GB';
    return Math.round(mb) + ' MB';
  };

  // "100.00GiB" / "512.00MiB" / "1.50TiB" -> MB
  S.parseCap = (s) => {
    const m = /([\d.]+)\s*([KMGT])i?B/i.exec(s || '');
    if (!m) return null;
    const f = { K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[m[2].toUpperCase()];
    return Math.round(parseFloat(m[1]) * f);
  };

  S.lines = (t) => (t || '').split('\n');
  S.tok = (l) => l.trim().split(/\s+/).filter(Boolean);
  S.uniq = (a) => Array.from(new Set(a));
  S.natCmp = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
  S.sortNat = (a) => a.slice().sort(S.natCmp);

  // ------------------------------------------------------------------
  // command line -> section key. Used for collector markers AND for
  // prompts found in hand-made pastes ("[root@aix01:/]# lsvg -l datavg").
  const R = [
    [/^oslevel\b/, 'oslevel'],
    [/^ioslevel\b/, 'ioslevel'],
    [/^uname\s+-L\b/, 'uname-L'],
    [/^(hostname|uname\s+-n)$/, 'hostname'],
    [/^prtconf\b/, 'prtconf'],
    [/^lslpp\b/, 'lslpp'],
    [/^manage_disk_drivers\b/, 'mdd'],
    [/^lsdev\s+(-Cc\s*disk|-C\s+-c\s+disk|-type\s+disk)/, 'lsdev-disk'],
    [/^lsdev\s+(-Cc\s*adapter|-C\s+-c\s+adapter|-type\s+adapter)/, 'lsdev-adapter'],
    [/^lsdev\s+-dev\s+(\S+)\s+-attr/, 'lsattr', 1],
    [/^lspv\s+-u\b/, 'lspv-u'],
    [/^lspv\s+-lv?\s+(\S+)/, 'lspv-l', 1],
    [/^lspv\s+([^-\s]\S*)$/, 'lspv-info', 1],
    [/^lspv$/, 'lspv'],
    [/^lsattr\b(?:.*\s)?-[A-Za-z]*l\s+(\S+)/, 'lsattr', 1],
    [/^lsmpio\s+-q\w*\s+(?:-l\s+)?(\S+)/, 'lsmpio-q', 1],
    [/^lsmpio\b/, 'lsmpio'],
    [/^lspath\b/, 'lspath'],
    [/^(pcmpath|datapath)\s+query\s+device/, 'pcmpath'],
    [/^bootinfo\s+-b/, 'bootinfo-b'],
    [/^bootinfo\s+-s\s+(\S+)/, 'bootinfo-s', 1],
    [/^bootlist\b/, 'bootlist'],
    [/^lscfg\b(?:.*\s)?-[A-Za-z]*l\s+(\S+)/, 'lscfg', 1],
    [/^lsvg\s+-o$/, 'lsvg-o'],
    [/^lsvg\s+-lv?\s+(\S+)/, 'lsvg-l', 1],
    [/^lsvg\s+-pv?\s+(\S+)/, 'lsvg-p', 1],
    [/^lsvg\s+([^-\s]\S*)$/, 'lsvg-info', 1],
    [/^lsvg$/, 'lsvg'],
    [/^lslv\s+-m\s+(\S+)/, 'lslv-m', 1],
    [/^lslv\s+([^-\s]\S*)$/, 'lslv', 1],
    [/^df\b/, 'df'],
    [/^cat\s+\/etc\/filesystems/, 'filesystems'],
    [/^mount$/, 'mount'],
    [/^lsps\b/, 'lsps'],
    [/^sysdumpdev\b/, 'sysdumpdev'],
    [/^mmlscluster\b/, 'mmlscluster'],
    [/^mmlsconfig\b/, 'mmlsconfig'],
    [/^mmgetstate\b/, 'mmgetstate'],
    [/^mmlsnsd\b.*-X/, 'mmlsnsd-X'],
    [/^mmlsnsd\b/, 'mmlsnsd'],
    [/^mmlsfs\b/, 'mmlsfs'],
    [/^mmlsdisk\s+(\S+)/, 'mmlsdisk', 1],
    [/^mmdf\s+(\S+)/, 'mmdf', 1],
    [/^mmlsmount\b/, 'mmlsmount'],
    [/^ps\s+-ef\b.*pmon/, 'pmon'],
    [/^cat\s+\/etc\/oratab/, 'oratab'],
    [/^ls\s+-l\s+\/dev\/rhdisk/, 'rhdisks'],
    [/^ls\s+-l\s+\/dev\/r\*/, 'rawdev'],
    [/^find\b.*-type\s+l/, 'oralinks'],
    [/^sqlplus\b.*v\$asm_disk/, 'asm-sql'],
    [/^asmcmd\s+lsdsk/, 'asmcmd-lsdsk'],
    [/^kfod\b/, 'kfod'],
    [/^crsctl\s+query\s+css\s+votedisk/, 'votedisk'],
    [/^clRGinfo\b/, 'clRGinfo'],
    [/^cllsvg\b/, 'cllsvg'],
    [/^clmgr\s+(-v\s+)?query\s+(resource_group|rg)\b/, 'clmgr-rg'],
    [/^clmgr\s+(-v\s+)?query\s+cluster\b/, 'clmgr-cluster'],
    [/^lscluster\s+-d/, 'lscluster-d'],
    [/^lscluster\s+-m/, 'lscluster-m'],
    [/^lsmap\b.*-npiv/, 'lsmap-npiv'],
    [/^lsmap\b/, 'lsmap'],
    [/^chkdev\b.*-dev\s+(\S+)/, 'chkdev', 1],
    [/^lsnports\b/, 'lsnports'],
    [/^errpt\b/, 'errpt'],
  ];

  S.cmdKey = function (cmd) {
    let c = String(cmd || '').trim().replace(/\s+/g, ' ');
    c = c.replace(/^sudo\s+/, '');
    c = c.replace(/^\S*\/ioscli\s+/, '').replace(/^ioscli\s+/, '');
    c = c.replace(/^\/\S*\/([\w.+-]+)/, '$1'); // full path of the first word
    for (const [re, key, g] of R) {
      const m = re.exec(c);
      if (m) return { key, arg: g ? m[g] : '' };
    }
    return null;
  };

  // ------------------------------------------------------------------
  // storage vendor / family of a disk
  const FAM = [
    { key: 'ibm-svc', label: 'IBM FlashSystem/SVC', re: /\b(2145|2076|SVC|Storwize|FlashSystem)\b/i },
    { key: 'ibm-ds8k', label: 'IBM DS8000', re: /\b2107/i },
    { key: 'ibm-xiv', label: 'IBM XIV/A9000', re: /\b2810|XIV\b/i },
    { key: 'pure', label: 'Pure FlashArray', re: /\bPURE\b|FlashArray/i },
    { key: 'hitachi', label: 'Hitachi VSP', re: /HITACHI|OPEN-V|\bHDLM\b/i },
    { key: 'emc-vmax', label: 'Dell PowerMax/VMAX', re: /SYMMETRIX|PowerMax|VMAX/i },
    { key: 'emc-unity', label: 'Dell Unity/VNX', re: /\bDGC\b|Unity|VNX|CLARiiON/i },
    { key: 'netapp', label: 'NetApp', re: /NETAPP/i },
    { key: 'hpe', label: 'HPE 3PAR/Primera', re: /3PAR|Primera|Nimble/i },
    { key: 'huawei', label: 'Huawei OceanStor', re: /HUAWEI|OceanStor/i },
  ];
  S.STORAGE_LABEL = Object.fromEntries(FAM.map((f) => [f.key, f.label]));
  Object.assign(S.STORAGE_LABEL, {
    internal: '내장 디스크', vscsi: 'VIOS vSCSI (백엔드 미확인)', 'generic-fc': '기타 FC 디스크 (ODM 미설치 의심)', unknown: '알 수 없음',
  });

  S.storageOf = function (d) {
    const mp = d.mpio || {};
    const vend = [mp['Vendor Id'], mp['Product Id'], mp['Machine Type'], d.pcmType].filter(Boolean).join(' ');
    const all = [vend, d.desc, (d.attrs || {}).unique_id, d.uid].filter(Boolean).join(' ');
    if (/Virtual SCSI/i.test(d.desc || '')) return 'vscsi';
    for (const f of FAM) if (f.re.test(vend)) return f.key;
    for (const f of FAM) if (f.re.test(all)) return f.key;
    if (/Other FC/i.test(d.desc || '')) return 'generic-fc';
    if (/SAS|SCSI Disk Drive|SAS RAID|SSD|SISIOA/i.test(d.desc || '')) return 'internal';
    if (/IBM/i.test(all)) return 'ibm-svc';
    return 'unknown';
  };

  S.isSan = (key) => !!key && key !== 'internal' && key !== 'unknown';
})(typeof globalThis !== 'undefined' ? globalThis : this);
