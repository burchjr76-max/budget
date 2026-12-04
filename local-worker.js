// Runs google/Code.js inside the browser when the app isn't connected to Google.
// The small stand-ins below play the part of Google's services; your data lives in SHEETS
// (the same tables the Google Sheet would have) and is saved, encrypted, by local.js.
'use strict';
let SHEETS = {};

function sha1Bytes(str) {
  const bytes = new TextEncoder().encode(str);
  const ml = bytes.length * 8, withPad = ((bytes.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(withPad); buf.set(bytes); buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(withPad - 4, ml >>> 0); dv.setUint32(withPad - 8, Math.floor(ml / 2 ** 32));
  let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
  const w = new Uint32Array(80), rol = (x, n) => (x << n) | (x >>> (32 - n));
  for (let off = 0; off < withPad; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = i < 20 ? 0x5A827999 : i < 40 ? 0x6ED9EBA1 : i < 60 ? 0x8F1BBCDC : 0xCA62C1D6;
      const t = (rol(a, 5) + f + e + k + w[i]) | 0; e = d; d = c; c = rol(b, 30); b = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  const out = [];
  for (const h of [h0, h1, h2, h3, h4]) for (let s = 24; s >= 0; s -= 8) { const v = (h >>> s) & 255; out.push(v > 127 ? v - 256 : v); }
  return out;
}

function formatDate(d, tz, f) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d)
    .reduce((o, x) => (o[x.type] = x.value, o), {});
  return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace("'T'", 'T')
    .replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}

function Sheet(name) { this.name = name; if (!SHEETS[name]) SHEETS[name] = []; }
Sheet.prototype = {
  getLastRow() { return SHEETS[this.name].length; },
  getRange(r, c, nr, nc) {
    const name = this.name;
    return {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
        const v = (SHEETS[name][r - 1 + i] || [])[c - 1 + j]; return v === undefined || v === null ? '' : v; })),
      setValues: v => v.forEach((row, i) => { SHEETS[name][r - 1 + i] = row.map(String); }),
      setNumberFormat() {},
    };
  },
  clearContents() { SHEETS[this.name] = []; },
  setFrozenRows() {},
};
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Toronto';
self.SpreadsheetApp = { getActiveSpreadsheet: () => ({
  getSheetByName: n => (n in SHEETS ? new Sheet(n) : null), insertSheet: n => new Sheet(n),
  getSheets: () => Object.keys(SHEETS).map(n => new Sheet(n)), deleteSheet: s => { delete SHEETS[s.name]; },
  getSpreadsheetTimeZone: () => TZ, getUrl: () => '' }) };
self.Session = { getScriptTimeZone: () => TZ };
self.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };
self.ScriptApp = { getProjectTriggers: () => [], deleteTrigger() {},
  newTrigger() { throw new Error('Automatic email checks need the Google connection.'); } };
self.Utilities = {
  formatDate, DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
  computeDigest: (alg, s) => sha1Bytes(String(s)),
  getUuid: () => crypto.randomUUID(),
};

importScripts('google/Code.js?v=2');

const CHANGES = new Set(['/api/data', '/api/gmail/test']);
self.onmessage = e => {
  const m = e.data;
  if (m.op === 'init') { SHEETS = m.sheets || {}; self.postMessage({ id: m.id, value: null }); return; }
  try {
    const value = runAction_(m.path, m.body || {});
    self.postMessage({ id: m.id, value, sheets: CHANGES.has(m.path) ? undefined : SHEETS });
  } catch (err) {
    self.postMessage({ id: m.id, error: String((err && err.message) || err) });
  }
};
