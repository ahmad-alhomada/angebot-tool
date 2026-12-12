'use strict';
// Audit-Log: nur anhängen (JSON-Zeilen in data/audit.log), jede Zeile mit Hash-Kette -> nachträgliche Änderungen sind erkennbar.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA } = require('./config');

const FILE = path.join(DATA, 'audit.log');
fs.mkdirSync(DATA, { recursive: true });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

let last = (() => {
  try { const lines = fs.readFileSync(FILE, 'utf8').trimEnd().split('\n'); return JSON.parse(lines[lines.length - 1]).hash || ''; } catch { return ''; }
})();

function log(user, action, target = '', detail = null, ip = '') {
  const e = { ts: new Date().toISOString(), user: (user && user.username) || '-', role: (user && user.role) || '-', ip: String(ip || '').replace('::ffff:', ''),
    action, target: String(target || ''), detail: detail == null ? null : detail };
  e.prev = last; e.hash = sha(last + JSON.stringify(e));
  fs.appendFileSync(FILE, JSON.stringify(e) + '\n');
  last = e.hash;
}
const fromReq = (req, action, target, detail) => log(req.user, action, target, detail, req.ip);

function all() {
  try { return fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
}
// Filter: q (Freitext), user, action, from/to (YYYY-MM-DD, UTC), limit/offset; neueste zuerst
function query({ q = '', user = '', action = '', from = '', to = '', limit = 100, offset = 0 } = {}) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  let rows = all().reverse().filter((e) =>
    (!user || e.user === user) && (!action || e.action === action) &&
    (!from || e.ts.slice(0, 10) >= from) && (!to || e.ts.slice(0, 10) <= to) &&
    words.every((w) => (e.action + ' ' + e.user + ' ' + e.target + ' ' + e.ip + ' ' + JSON.stringify(e.detail || '')).toLowerCase().includes(w)));
  const total = rows.length; rows = rows.slice(offset, offset + Math.min(limit, 1000));
  const rest = all();
  return { total, rows: rows.map(({ prev, hash, ...r }) => r), users: [...new Set(rest.map((e) => e.user))].sort(), actions: [...new Set(rest.map((e) => e.action))].sort() };
}
function verify() {
  let prev = '', n = 0;
  let lines = []; try { lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean); } catch { /* leer */ }
  for (const l of lines) {
    n++; let e; try { e = JSON.parse(l); } catch { return { ok: false, line: n, grund: 'سطر تالف' }; }
    const { hash, ...rest } = e;
    if (e.prev !== prev || sha(prev + JSON.stringify(rest)) !== hash) return { ok: false, line: n, grund: 'السلسلة مكسورة: تم تعديل السجل أو حذف سطر' };
    prev = hash;
  }
  return { ok: true, count: n };
}
const csv = (rows) => ['ts,user,role,ip,action,target,detail'].concat(rows.map((r) =>
  [r.ts, r.user, r.role, r.ip, r.action, r.target, r.detail == null ? '' : JSON.stringify(r.detail)].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(','))).join('\n');

module.exports = { log, fromReq, query, verify, csv };
