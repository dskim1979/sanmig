// Build-time only: writes an Excel VBA project (xl/vbaProject.bin) from module source text.
// Follows [MS-OVBA] (VBA project streams, dir stream, RLE-LZ compression, PROJECT stream
// encryption of CMG/DPB/GC) and [MS-CFB] (compound file v3, 512-byte sectors).
// _VBA_PROJECT has version 0xFFFF, so Office ignores the (absent) p-code cache and compiles
// the modules from source on open — the same approach other generators use.
'use strict';

// ------------------------------------------------------------------ MS-OVBA 2.4.1 compression
function compress(data) {
  const out = [0x01];
  for (let start = 0; start < data.length; start += 4096) {
    const chunk = data.subarray(start, Math.min(start + 4096, data.length));
    const comp = compressChunk(chunk);
    if (comp.length > 4096 && chunk.length === 4096) {
      out.push(0xff, 0x3f); // raw chunk: size 4096+2-3=4095, signature 0b011, flag 0
      for (const b of chunk) out.push(b);
    } else {
      const hdr = 0x8000 | 0x3000 | ((comp.length + 2 - 3) & 0x0fff);
      out.push(hdr & 0xff, hdr >> 8);
      for (const b of comp) out.push(b);
    }
  }
  return Uint8Array.from(out);
}
function compressChunk(c) {
  const out = [];
  let p = 0;
  while (p < c.length) {
    const fi = out.length;
    out.push(0);
    let flag = 0;
    for (let bit = 0; bit < 8 && p < c.length; bit++) {
      let bitCount = 4;
      while ((1 << bitCount) < p) bitCount++;
      const maxLen = (0xffff >> bitCount) + 3;
      let best = 0, bestOff = 0;
      for (let cand = p - 1; cand >= 0; cand--) {
        let l = 0;
        const lim = Math.min(maxLen, c.length - p);
        while (l < lim && c[cand + l] === c[p + l]) l++;
        if (l > best) { best = l; bestOff = p - cand; if (l === lim) break; }
      }
      if (best >= 3) {
        const tok = ((bestOff - 1) << (16 - bitCount)) | (best - 3);
        out.push(tok & 0xff, (tok >> 8) & 0xff);
        flag |= 1 << bit;
        p += best;
      } else {
        out.push(c[p]);
        p++;
      }
    }
    out[fi] = flag;
  }
  return out;
}
function decompress(buf) {
  if (buf[0] !== 1) throw new Error('bad signature');
  const out = [];
  let i = 1;
  while (i < buf.length) {
    const hdr = buf[i] | (buf[i + 1] << 8);
    const size = (hdr & 0x0fff) + 3, flag = hdr >> 15;
    if (((hdr >> 12) & 7) !== 3) throw new Error('bad chunk signature');
    const end = i + size, dStart = out.length;
    i += 2;
    if (!flag) { for (let k = 0; k < 4096; k++) out.push(buf[i++]); continue; }
    while (i < end) {
      const fb = buf[i++];
      for (let bit = 0; bit < 8 && i < end; bit++) {
        if (fb & (1 << bit)) {
          const tok = buf[i] | (buf[i + 1] << 8);
          i += 2;
          const diff = out.length - dStart;
          let bitCount = 4;
          while ((1 << bitCount) < diff) bitCount++;
          const len = (tok & (0xffff >> bitCount)) + 3, off = (tok >> (16 - bitCount)) + 1;
          for (let k = 0; k < len; k++) out.push(out[out.length - off]);
        } else out.push(buf[i++]);
      }
    }
  }
  return Uint8Array.from(out);
}

// ------------------------------------------------------------------ MS-OVBA 2.4.3 data encryption (CMG/DPB/GC)
function encrypt(projectId, data, seed) {
  let projKey = 0;
  for (const ch of Buffer.from(projectId, 'latin1')) projKey = (projKey + ch) & 0xff;
  const out = [seed, seed ^ 2, seed ^ projKey];
  let unenc1 = projKey, enc1 = seed ^ projKey, enc2 = seed ^ 2;
  const put = (b) => {
    const e = b ^ ((enc2 + unenc1) & 0xff);
    out.push(e);
    enc2 = enc1; enc1 = e; unenc1 = b;
  };
  const ignored = (seed & 6) / 2;
  for (let i = 0; i < ignored; i++) put(0x00);
  const len = data.length;
  [len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, (len >>> 24) & 0xff].forEach(put);
  for (const b of data) put(b);
  return Buffer.from(out).toString('hex').toUpperCase();
}
function decrypt(projectId, hex) {
  const b = Buffer.from(hex, 'hex');
  const seed = b[0], version = b[1] ^ seed, projKey = b[2] ^ seed;
  let unenc1 = projKey, enc1 = b[2], enc2 = b[1];
  let i = 3;
  const get = () => {
    const e = b[i++];
    const d = e ^ ((enc2 + unenc1) & 0xff);
    enc2 = enc1; enc1 = e; unenc1 = d;
    return d;
  };
  const ignored = (seed & 6) / 2;
  for (let k = 0; k < ignored; k++) get();
  const len = get() | (get() << 8) | (get() << 16) | (get() << 24);
  const data = [];
  for (let k = 0; k < len; k++) data.push(get());
  let pk = 0;
  for (const ch of Buffer.from(projectId, 'latin1')) pk = (pk + ch) & 0xff;
  return { version, projKeyOk: pk === projKey, data, rest: b.length - i };
}

// ------------------------------------------------------------------ dir stream
function dirStream(modules, codePage) {
  const parts = [];
  const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); parts.push(b); };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); parts.push(b); };
  const bytes = (b) => parts.push(Buffer.from(b));
  const mbcs = (s) => Buffer.from(s, 'latin1');
  const uni = (s) => Buffer.from(s, 'utf16le');
  const rec = (id, b) => { u16(id); u32(b.length); bytes(b); };
  // PROJECTINFORMATION
  u16(0x0001); u32(4); u32(0x00000003);      // SYSKIND: 64-bit Windows (recompiled from source anyway)
  u16(0x0002); u32(4); u32(0x00000409);      // LCID
  u16(0x0014); u32(4); u32(0x00000409);      // LCIDINVOKE
  u16(0x0003); u32(2); u16(codePage);        // CODEPAGE
  rec(0x0004, mbcs('VBAProject'));           // NAME
  rec(0x0005, Buffer.alloc(0)); rec(0x0040, Buffer.alloc(0));   // DOCSTRING + unicode
  rec(0x0006, Buffer.alloc(0)); rec(0x003d, Buffer.alloc(0));   // HELPFILEPATH 1 + 2
  u16(0x0007); u32(4); u32(0);               // HELPCONTEXT
  u16(0x0008); u32(4); u32(0);               // LIBFLAGS
  u16(0x0009); u32(4); u32(0x5ae2ec3b); u16(0x0011); // VERSION (Reserved=4, major, minor)
  rec(0x000c, Buffer.alloc(0)); rec(0x003c, Buffer.alloc(0));   // CONSTANTS + unicode
  // PROJECTREFERENCES: stdole (OLE Automation)
  const refName = 'stdole';
  rec(0x0016, mbcs(refName)); rec(0x003e, uni(refName));
  const libid = mbcs('*\\G{00020430-0000-0000-C000-000000000046}#2.0#0#C:\\Windows\\System32\\stdole2.tlb#OLE Automation');
  u16(0x000d); u32(4 + libid.length + 4 + 2); u32(libid.length); bytes(libid); u32(0); u16(0);
  // PROJECTMODULES
  u16(0x000f); u32(2); u16(modules.length);
  u16(0x0013); u32(2); u16(0xffff);          // PROJECTCOOKIE
  for (const m of modules) {
    rec(0x0019, mbcs(m.name));               // MODULENAME
    rec(0x0047, uni(m.name));                // MODULENAMEUNICODE
    rec(0x001a, mbcs(m.name)); rec(0x0032, uni(m.name)); // MODULESTREAMNAME + unicode
    rec(0x001c, Buffer.alloc(0)); rec(0x0048, Buffer.alloc(0)); // MODULEDOCSTRING + unicode
    u16(0x0031); u32(4); u32(0);             // MODULEOFFSET: source starts at 0 (no p-code)
    u16(0x001e); u32(4); u32(0);             // MODULEHELPCONTEXT
    u16(0x002c); u32(2); u16(0xffff);        // MODULECOOKIE
    u16(m.type === 'doc' ? 0x0022 : 0x0021); u32(0); // MODULETYPE
    u16(0x002b); u32(0);                     // terminator
  }
  u16(0x0010); u32(0);                       // dir terminator
  return Buffer.concat(parts);
}

// ------------------------------------------------------------------ MS-CFB writer
function cfb(entries) {
  // entries: [{path:'VBA/dir', data:Buffer}] ; storages are implied by paths
  const SEC = 512, MINI = 64, CUTOFF = 4096;
  const ENDCHAIN = 0xfffffffe, FREE = 0xffffffff, FATSECT = 0xfffffffd, NOSTREAM = 0xffffffff;
  const nodes = [{ name: 'Root Entry', type: 5, children: [] }];
  const byPath = { '': 0 };
  for (const e of entries) {
    const segs = e.path.split('/');
    let parent = '';
    for (let i = 0; i < segs.length; i++) {
      const p = parent ? parent + '/' + segs[i] : segs[i];
      if (byPath[p] == null) {
        const n = { name: segs[i], type: i === segs.length - 1 ? 2 : 1, children: [], data: i === segs.length - 1 ? e.data : null };
        byPath[p] = nodes.length;
        nodes.push(n);
        nodes[byPath[parent]].children.push(byPath[p]);
      }
      parent = p;
    }
  }
  const cmp = (a, b) => {
    const x = nodes[a].name.toUpperCase(), y = nodes[b].name.toUpperCase();
    if (x.length !== y.length) return x.length - y.length;
    return x < y ? -1 : x > y ? 1 : 0;
  };
  for (const n of nodes) {
    n.left = n.right = n.child = NOSTREAM;
    n.color = 1; // black
  }
  const balance = (ids) => {
    if (!ids.length) return NOSTREAM;
    const mid = ids.length >> 1;
    const root = ids[mid];
    nodes[root].left = balance(ids.slice(0, mid));
    nodes[root].right = balance(ids.slice(mid + 1));
    return root;
  };
  for (const n of nodes) if (n.children.length) n.child = balance(n.children.slice().sort(cmp));

  // mini stream
  const miniParts = [], miniFat = [];
  const bigs = [];
  for (const n of nodes) {
    if (n.type !== 2) continue;
    n.size = n.data.length;
    if (n.size < CUTOFF) {
      const cnt = Math.max(1, Math.ceil(n.size / MINI));
      n.start = miniFat.length;
      for (let i = 0; i < cnt; i++) miniFat.push(i === cnt - 1 ? ENDCHAIN : n.start + i + 1);
      const pad = Buffer.alloc(cnt * MINI);
      n.data.copy(pad);
      miniParts.push(pad);
    } else bigs.push(n);
  }
  const miniStream = Buffer.concat(miniParts);
  const secs = (len) => Math.ceil(len / SEC);
  const dirSecs = secs(nodes.length * 128);
  const miniFatSecs = secs(miniFat.length * 4);
  const miniStreamSecs = secs(miniStream.length);
  const bigSecs = bigs.reduce((a, n) => a + secs(n.size), 0);
  let fatSecs = 1;
  while (fatSecs * 128 < fatSecs + dirSecs + miniFatSecs + miniStreamSecs + bigSecs) fatSecs++;
  if (fatSecs > 109) throw new Error('too large for header DIFAT');
  const total = fatSecs + dirSecs + miniFatSecs + miniStreamSecs + bigSecs;
  const fat = new Array(fatSecs * 128).fill(FREE);
  let s = 0;
  const chain = (count) => { const first = s; for (let i = 0; i < count; i++, s++) fat[s] = i === count - 1 ? ENDCHAIN : s + 1; return count ? first : ENDCHAIN; };
  for (let i = 0; i < fatSecs; i++, s++) fat[s] = FATSECT;
  const dirStart = chain(dirSecs);
  const miniFatStart = chain(miniFatSecs);
  const miniStreamStart = chain(miniStreamSecs);
  for (const n of bigs) n.start = chain(secs(n.size));
  nodes[0].start = miniStream.length ? miniStreamStart : ENDCHAIN;
  nodes[0].size = miniStream.length;

  const out = Buffer.alloc(SEC * (1 + total));
  // header
  Buffer.from('D0CF11E0A1B11AE1', 'hex').copy(out, 0);
  out.writeUInt16LE(0x003e, 24); out.writeUInt16LE(0x0003, 26); out.writeUInt16LE(0xfffe, 28);
  out.writeUInt16LE(9, 30); out.writeUInt16LE(6, 32);
  out.writeUInt32LE(0, 40); out.writeUInt32LE(fatSecs, 44); out.writeUInt32LE(dirStart, 48);
  out.writeUInt32LE(0, 52); out.writeUInt32LE(CUTOFF, 56);
  out.writeUInt32LE(miniFatSecs ? miniFatStart : ENDCHAIN, 60); out.writeUInt32LE(miniFatSecs, 64);
  out.writeUInt32LE(ENDCHAIN, 68); out.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) out.writeUInt32LE(i < fatSecs ? i : FREE, 76 + i * 4);
  const at = (sec) => SEC * (1 + sec);
  fat.forEach((v, i) => out.writeUInt32LE(v >>> 0, at(0) + i * 4));
  // directory
  const dirBuf = Buffer.alloc(dirSecs * SEC);
  nodes.forEach((n, i) => {
    const o = i * 128;
    const nm = Buffer.from(n.name + '\0', 'utf16le');
    nm.copy(dirBuf, o);
    dirBuf.writeUInt16LE(nm.length, o + 64);
    dirBuf.writeUInt8(n.type, o + 66);
    dirBuf.writeUInt8(n.color, o + 67);
    dirBuf.writeUInt32LE(n.left >>> 0, o + 68);
    dirBuf.writeUInt32LE(n.right >>> 0, o + 72);
    dirBuf.writeUInt32LE(n.child >>> 0, o + 76);
    dirBuf.writeUInt32LE(n.type === 1 ? 0 : (n.start >>> 0), o + 116);
    dirBuf.writeUInt32LE(n.type === 1 ? 0 : n.size, o + 120);
  });
  for (let i = nodes.length; i < dirSecs * 4; i++) { // unused entries
    dirBuf.writeUInt32LE(NOSTREAM, i * 128 + 68); dirBuf.writeUInt32LE(NOSTREAM, i * 128 + 72); dirBuf.writeUInt32LE(NOSTREAM, i * 128 + 76);
  }
  dirBuf.copy(out, at(dirStart));
  if (miniFatSecs) {
    const mf = Buffer.alloc(miniFatSecs * SEC, 0xff);
    miniFat.forEach((v, i) => mf.writeUInt32LE(v >>> 0, i * 4));
    mf.copy(out, at(miniFatStart));
  }
  if (miniStream.length) miniStream.copy(out, at(miniStreamStart));
  for (const n of bigs) n.data.copy(out, at(n.start));
  return out;
}

// ------------------------------------------------------------------ project
const DOC_BASE = { workbook: '0{00020819-0000-0000-C000-000000000046}', sheet: '0{00020820-0000-0000-C000-000000000046}' };
function docSource(name, kind) {
  return [`Attribute VB_Name = "${name}"`, `Attribute VB_Base = "${DOC_BASE[kind]}"`, 'Attribute VB_GlobalNameSpace = False', 'Attribute VB_Creatable = False',
    'Attribute VB_PredeclaredId = True', 'Attribute VB_Exposed = True', 'Attribute VB_TemplateDerived = False', 'Attribute VB_Customizable = True', ''].join('\r\n');
}

/**
 * @param {{workbook:string, sheets:string[], modules:{name:string, source:string}[], projectId?:string}} p
 *   workbook: code name of ThisWorkbook; sheets: sheet code names; modules: standard modules (source must be ASCII).
 */
function vbaProject(p) {
  const codePage = 1252;
  const projectId = p.projectId || '{5C7B1E1A-3F7D-4B8E-9A61-2E5D0C4A9B17}';
  const mods = [{ name: p.workbook, type: 'doc', source: docSource(p.workbook, 'workbook') }]
    .concat(p.sheets.map((n) => ({ name: n, type: 'doc', source: docSource(n, 'sheet') })))
    .concat(p.modules.map((m) => ({ name: m.name, type: 'std', source: m.source })));
  for (const m of mods) {
    if (/[^\x00-\x7f]/.test(m.source)) throw new Error(`module ${m.name} is not ASCII`);
    const bad = m.source.split(/\r?\n/).find((l) => l.length > 1023);
    if (bad) throw new Error(`module ${m.name}: line longer than 1023 chars`);
  }
  const lines = [`ID="${projectId}"`];
  for (const m of mods) lines.push(m.type === 'doc' ? `Document=${m.name}/&H00000000` : `Module=${m.name}`);
  lines.push('Name="VBAProject"', 'HelpContextID="0"', 'VersionCompatible32="393222000"',
    `CMG="${encrypt(projectId, [0, 0, 0, 0], 0x51)}"`, `DPB="${encrypt(projectId, [0], 0x93)}"`, `GC="${encrypt(projectId, [0xff], 0x2c)}"`,
    '', '[Host Extender Info]', '&H00000001={3832D640-CF90-11CF-8E43-00A0C911005A};VBE;&H00000000', '', '[Workspace]');
  for (const m of mods) lines.push(`${m.name}=0, 0, 0, 0, C`);
  const project = Buffer.from(lines.join('\r\n') + '\r\n', 'latin1');
  const wm = Buffer.concat(mods.flatMap((m) => [Buffer.from(m.name + '\0', 'latin1'), Buffer.from(m.name + '\0', 'utf16le')]).concat([Buffer.alloc(2)]));
  const entries = [
    { path: 'PROJECT', data: project },
    { path: 'PROJECTwm', data: wm },
    { path: 'VBA/_VBA_PROJECT', data: Buffer.from([0xcc, 0x61, 0xff, 0xff, 0x00, 0x00, 0x00]) },
    { path: 'VBA/dir', data: Buffer.from(compress(dirStream(mods, codePage))) },
  ];
  for (const m of mods) {
    const src = m.source.replace(/\r?\n/g, '\r\n');
    entries.push({ path: 'VBA/' + m.name, data: Buffer.from(compress(Buffer.from(src, 'latin1'))) });
  }
  return cfb(entries);
}

// Converts string literals that contain non-ASCII text into K("\uXXXX") calls so the module is ASCII.
function asciiVba(src) {
  return src.split(/\r?\n/).map((line) => line.replace(/"((?:[^"]|"")*)"/g, (m, body) => {
    if (!/[^\x00-\x7f]/.test(body)) return m;
    return 'K("' + body.replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')) + '")';
  })).join('\r\n');
}

module.exports = { vbaProject, asciiVba, compress, decompress, encrypt, decrypt, dirStream };
