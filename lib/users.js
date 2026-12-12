'use strict';
// Benutzer, Rollen und Sitzungen. Passwörter: scrypt-Hash. Sitzung: signiertes Cookie (HMAC), Rolle wird bei jeder Anfrage neu aus users.json gelesen.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA } = require('./config');

const USERS = path.join(DATA, 'users.json');
const SECRET = path.join(DATA, 'secret.key');
const ROLES = ['viewer', 'editor', 'admin'];          // Betrachter < Bearbeiter < Administrator
const RANK = { viewer: 1, editor: 2, admin: 3 };
const SESSION_H = 12;
class UserError extends Error { constructor(m, http = 400) { super(m); this.http = http; } }

const read = () => { try { return JSON.parse(fs.readFileSync(USERS, 'utf8')); } catch { return []; } };
const write = (u) => { fs.mkdirSync(DATA, { recursive: true }); const t = USERS + '.tmp'; fs.writeFileSync(t, JSON.stringify(u, null, 1), { mode: 0o600 }); fs.renameSync(t, USERS); };
const secret = (() => {
  try { return fs.readFileSync(SECRET, 'utf8').trim(); } catch { /* neu */ }
  const s = crypto.randomBytes(32).toString('hex'); fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(SECRET, s, { mode: 0o600 }); return s;
})();

const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') });
const DUMMY = hashPw('dummy');
const pub = (u) => ({ username: u.username, name: u.name, role: u.role, active: u.active !== false, created: u.created, lastLogin: u.lastLogin || null });

const authEnabled = () => read().length > 0;
const list = () => read().map(pub);
const find = (name) => read().find((u) => u.username === String(name || '').toLowerCase());
const activeAdmins = (us) => us.filter((u) => u.role === 'admin' && u.active !== false).length;

function checkPw(pw) { if (typeof pw !== 'string' || pw.length < 8) throw new UserError('كلمة المرور يجب ألا تقل عن 8 أحرف.'); if (pw.length > 200) throw new UserError('كلمة المرور طويلة جداً.'); }
function checkRole(r) { if (!ROLES.includes(r)) throw new UserError('دور غير صالح.'); }

function create({ username, name, role, password }) {
  username = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new UserError('اسم المستخدم: 3–32 حرفاً لاتينياً أو أرقاماً أو . _ -');
  checkRole(role); checkPw(password);
  const us = read(); if (us.some((u) => u.username === username)) throw new UserError('اسم المستخدم موجود مسبقاً.', 409);
  const u = { username, name: String(name || username).trim().slice(0, 80) || username, role, active: true, created: new Date().toISOString(), ...hashPw(password) };
  us.push(u); write(us); return pub(u);
}
function update(username, patch) {
  const us = read(); const u = us.find((x) => x.username === username); if (!u) throw new UserError('المستخدم غير موجود.', 404);
  const before = pub(u);
  if (patch.name !== undefined) u.name = String(patch.name).trim().slice(0, 80) || u.username;
  if (patch.role !== undefined) { checkRole(patch.role); u.role = patch.role; }
  if (patch.active !== undefined) u.active = !!patch.active;
  if (patch.password) { checkPw(patch.password); Object.assign(u, hashPw(patch.password)); }
  if (activeAdmins(us) < 1) throw new UserError('يجب أن يبقى مدير واحد نشط على الأقل.', 409);
  write(us); return { before, after: pub(u) };
}
function remove(username) {
  const us = read(); const i = us.findIndex((x) => x.username === username); if (i < 0) throw new UserError('المستخدم غير موجود.', 404);
  us.splice(i, 1); if (us.length && activeAdmins(us) < 1) throw new UserError('يجب أن يبقى مدير واحد نشط على الأقل.', 409);
  write(us);
}
function changeOwnPassword(username, oldPw, newPw) {
  if (!verify(username, oldPw)) throw new UserError('كلمة المرور الحالية غير صحيحة.', 403);
  update(username, { password: newPw });
}
function verify(username, password) {
  const u = find(username); const probe = u || DUMMY;
  const h = crypto.scryptSync(String(password || ''), probe.salt, 64);
  const ok = crypto.timingSafeEqual(h, Buffer.from(probe.hash, 'hex')) && !!u && u.active !== false;
  if (!ok) return null;
  const us = read(); us.find((x) => x.username === u.username).lastLogin = new Date().toISOString(); write(us);
  return pub(u);
}

// ---- Sitzungs-Token ----
const sign = (p) => crypto.createHmac('sha256', secret).update(p).digest('base64url');
function makeToken(u) {
  const raw = find(u.username);
  const p = Buffer.from(JSON.stringify({ u: u.username, e: Date.now() + SESSION_H * 3600e3, v: raw.hash.slice(0, 12) })).toString('base64url');
  return p + '.' + sign(p);
}
function fromToken(t) {
  if (!t || !t.includes('.')) return null;
  const [p, s] = t.split('.'); const good = sign(p);
  if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
  let d; try { d = JSON.parse(Buffer.from(p, 'base64url').toString()); } catch { return null; }
  if (!d.e || d.e < Date.now()) return null;
  const u = find(d.u); if (!u || u.active === false || u.hash.slice(0, 12) !== d.v) return null;   // Passwortwechsel/Sperre beendet Sitzung
  return pub(u);
}
// Allgemeine signierte Tokens (z. B. Download-Links für Kunden)
function signPayload(obj, days) { const p = Buffer.from(JSON.stringify({ ...obj, e: Date.now() + days * 864e5 })).toString('base64url'); return p + '.' + sign('share:' + p); }
function readPayload(t) {
  if (!t || !t.includes('.')) return null; const [p, s] = t.split('.'); const good = sign('share:' + p);
  if (s.length !== good.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
  try { const d = JSON.parse(Buffer.from(p, 'base64url').toString()); return d.e > Date.now() ? d : null; } catch { return null; }
}
const can = (user, role) => !!user && RANK[user.role] >= RANK[role];

// Erster Start: mit APP_PASSWORD wird ein Administrator "admin" angelegt. Ohne beides bleibt die App offen (nur lokal!).
function bootstrap() {
  if (authEnabled()) return null;
  const pw = process.env.APP_PASSWORD; if (!pw) return null;
  // Start-Passwort darf kurz sein (exakt wie in .env); Mindestlänge gilt nur für neu vergebene Passwörter.
  const name = process.env.ADMIN_USER || 'admin'; const h = hashPw(pw);
  write([{ username: name.toLowerCase(), name: 'Administrator', role: 'admin', active: true, created: new Date().toISOString(), ...h }]);
  return process.env.ADMIN_USER || 'admin';
}
// Notfall: Passwort/Administrator per Kommandozeile setzen (tools/reset-admin.js)
function forceAdmin(username, password) {
  username = String(username).toLowerCase(); const us = read(); let u = us.find((x) => x.username === username);
  if (!u) { u = { username, name: 'Administrator', created: new Date().toISOString() }; us.push(u); }
  Object.assign(u, { role: 'admin', active: true }, hashPw(password)); write(us);
}
module.exports = { signPayload, readPayload, forceAdmin, ROLES, UserError, authEnabled, list, create, update, remove, changeOwnPassword, verify, makeToken, fromToken, can, bootstrap, SESSION_H };
