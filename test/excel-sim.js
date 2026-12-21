// Simulates the Excel edition's button flow without Excel or a browser:
//  1. VBA AppendText/InputBlocks: files → one line per cell with "### nexus-aix-file:" markers → <script type="text/plain"> blocks
//  2. the browser parsing run.html (text/plain script blocks are raw text up to "</script")
//  3. engine + runner.js (from the workbook's hidden _engine sheet) with a tiny DOM shim
//  4. base64 → .xlsx bytes
'use strict';
const vm = require('vm');

const MARK = '### nexus-aix-file: ';
const OLD_MARK = '### sanmig-file: '; // input sheets filled by sanmig 1.0.0
const scriptSafe = (s) => s.split('</').join('<\\/').split('<!').join('<\\!');   // VBA ScriptSafe
const htmlAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// VBA AppendText: CRLF/CR → LF, drop one trailing LF, marker row + one row per line (cells keep text as-is)
function sheetRows(files) {
  const rows = [];
  for (const f of files) {
    let t = f.text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (t.endsWith('\n')) t = t.slice(0, -1);
    rows.push(MARK + f.name);
    for (const l of t.split('\n')) rows.push(l.slice(0, 32000));
  }
  return rows;
}
// VBA InputBlocks
function inputBlocks(rows, set) {
  let out = '', cur = '붙여넣기', buf = [];
  const flush = () => { if (buf.length) out += `<script type="text/plain" data-set="${set}" data-name="${htmlAttr(cur)}">${scriptSafe(buf.join('\n'))}</script>\n`; };
  for (let ln of rows) {
    if (ln.startsWith(OLD_MARK)) ln = MARK + ln.slice(OLD_MARK.length);
    if (ln.startsWith(MARK)) { flush(); cur = ln.slice(MARK.length); buf = []; } else buf.push(ln);
  }
  flush();
  return out;
}
function runHtml(mode, before, after, opts = {}) {
  let html = '<!doctype html><html><head><meta charset="utf-8"><title>MAKUS NEXUS AIX</title></head><body>\n' +
    `<script type="text/plain" id="sanmig-mode">${mode}</script>\n<script type="text/plain" id="sanmig-title">${scriptSafe(opts.title || '')}</script>\n` +
    `<script type="text/plain" id="sanmig-pairs">${scriptSafe(opts.pairs || '')}</script>\n` + inputBlocks(sheetRows(before), 'before');
  if (mode === 'verify') html += inputBlocks(sheetRows(after), 'after');
  return html;
}

// Minimal browser: HTML-parse the text/plain blocks the way a browser does (raw text up to "</script", case-insensitive)
function runInBrowserShim(html, engineJs) {
  const els = [];
  const re = /<script type="text\/plain"([^>]*)>([\s\S]*?)<\/script/gi;
  let m;
  const unattr = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  while ((m = re.exec(html))) {
    const attrs = {};
    m[1].replace(/([\w-]+)="([^"]*)"/g, (_, k, v) => { attrs[k] = unattr(v); });
    els.push({ attrs, textContent: m[2], getAttribute: (k) => (k in attrs ? attrs[k] : null) });
  }
  let output = null;
  const body = { appendChild: (el) => { output = el.textContent; } };
  const document = {
    querySelectorAll: (sel) => { const set = /data-set="(\w+)"/.exec(sel)[1]; return els.filter((e) => e.attrs['data-set'] === set); },
    getElementById: (id) => els.find((e) => e.attrs.id === id) || null,
    documentElement: { set innerHTML(v) {} },
    body,
    createElement: () => ({ textContent: '' }),
  };
  const ctx = { document, btoa: (s) => Buffer.from(s, 'latin1').toString('base64'), TextEncoder, console };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(engineJs, ctx);
  return output;
}

function simulate(engineJs, mode, before, after, opts) {
  const out = runInBrowserShim(runHtml(mode, before, after, opts), engineJs);
  const err = /SANMIG_ERR:([\s\S]*?):SANMIG_END/.exec(out || '');
  if (err) return { error: err[1] };
  const b = /SANMIG_B64:([A-Za-z0-9+/=]*):SANMIG_END/.exec(out || '');
  const info = /SANMIG_INFO:([\s\S]*?):SANMIG_END/.exec(out || '');
  return { xlsx: b ? Buffer.from(b[1], 'base64') : null, info: info ? info[1] : '' };
}

// tiny unzip (STORE only, as written by xlsx.js) for tests
function unzip(buf) {
  const files = {};
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18), nlen = buf.readUInt16LE(p + 26), xlen = buf.readUInt16LE(p + 28);
    const name = buf.slice(p + 30, p + 30 + nlen).toString('utf8');
    files[name] = buf.slice(p + 30 + nlen + xlen, p + 30 + nlen + xlen + size);
    p += 30 + nlen + xlen + size;
  }
  return files;
}

module.exports = { simulate, sheetRows, inputBlocks, runHtml, unzip };
