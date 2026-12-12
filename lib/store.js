'use strict';
// Speicherung (JSON-Dateien in data/): Angebote, Nummernkreis mit Reservierung, Status, Versionen, Autosave.
//
// Nummern: reserve() -> reserviert (Entwurf); save() -> endgültig vergeben (Zähler bleibt erhöht);
// release() -> gibt eine nur reservierte Nummer frei (zurück in den Pool bzw. Zähler -1).
// Eine gespeicherte (offizielle) Nummer wird nie wieder vergeben – Stornieren geht über den Status.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { STATUS } = require('./schema');

const DATA = config.DATA;
const OFFERS = path.join(DATA, 'offers');
const VERSIONS = path.join(DATA, 'versions');
const COUNTER = path.join(DATA, 'counter.json');
const RESERV = path.join(DATA, 'reservations.json');
const AUTOSAVE = path.join(DATA, 'autosave.json');
const MAX_VERSIONS = 30;
fs.mkdirSync(OFFERS, { recursive: true }); fs.mkdirSync(VERSIONS, { recursive: true });

class HttpError extends Error { constructor(m, http = 400) { super(m); this.http = http; } }
const NR_SAFE = /^[A-Za-z0-9ÄÖÜäöüß._-]{1,40}$/;
const validNr = (nr) => typeof nr === 'string' && NR_SAFE.test(nr);

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, obj) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 1)); fs.renameSync(tmp, file); }
const offerFile = (nr) => path.join(OFFERS, `${nr}.json`);
const exists = (nr) => fs.existsSync(offerFile(nr));

// ---------- Nummernformat ----------
function yearOf(date, tz) {
  try { return Number(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric' }).format(date)); } catch { return date.getFullYear(); }
}
const usesYear = (cfg) => /\{YY(YY)?\}/.test(cfg.nummerFormat);
const keyFor = (year, cfg) => (usesYear(cfg) && cfg.nummerJahresreset ? String(year) : 'all');
function formatNr(n, year, cfg) {
  return cfg.nummerFormat.replace(/\{N\}/g, String(n).padStart(cfg.nummerStellen, '0'))
    .replace(/\{YYYY\}/g, String(year)).replace(/\{YY\}/g, String(year).slice(-2));
}
function parseNr(nr, cfg) {
  let re = '^'; const order = [];
  for (const p of cfg.nummerFormat.split(/(\{N\}|\{YYYY\}|\{YY\})/)) {
    if (p === '{N}') { re += '(\\d+)'; order.push('n'); }
    else if (p === '{YYYY}') { re += '(\\d{4})'; order.push('y'); }
    else if (p === '{YY}') { re += '(\\d{2})'; order.push('y2'); }
    else re += p.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  }
  const m = new RegExp(re + '$').exec(nr); if (!m) return null;
  const o = {}; order.forEach((k, i) => { o[k] = m[i + 1]; });
  return { n: Number(o.n), year: o.y ? Number(o.y) : o.y2 ? 2000 + Number(o.y2) : null };
}

function readCounter() {
  const c = readJson(COUNTER, {});
  for (const k of Object.keys(c)) {
    if (typeof c[k] === 'number') c[k] = { last: c[k], frei: [] };      // Altformat {"2026": 28}
    c[k].frei = Array.isArray(c[k].frei) ? c[k].frei : [];
  }
  return c;
}

// ---------- Reservierung ----------
function cleanupStale(cfg) {
  const r = readJson(RESERV, {}); const limit = Date.now() - cfg.reservierungStunden * 3600e3;
  for (const [nr, rec] of Object.entries(r)) if (new Date(rec.at).getTime() < limit) { try { release(nr); } catch { /* bereits weg */ } }
}

// nächste freie Nummer bestimmen; commit=true reserviert sie
function pick(commit, date = new Date()) {
  const cfg = config.get(); cleanupStale(cfg);
  const year = yearOf(date, cfg.zeitzone), key = keyFor(year, cfg);
  const c = readCounter(); const e = c[key] || (c[key] = { last: 0, frei: [] });
  const frei = [...e.frei].sort((a, b) => a - b); let last = e.last;
  for (let guard = 0; guard < 10000; guard++) {
    const fromPool = frei.length > 0; const n = fromPool ? frei.shift() : ++last;
    const nr = formatNr(n, year, cfg);
    if (exists(nr)) continue;                                   // schon vergeben (z. B. nach Formatwechsel)
    if (commit) {
      e.frei = e.frei.filter((x) => x !== n); e.last = Math.max(e.last, last); writeJson(COUNTER, c);
      const r = readJson(RESERV, {}); r[nr] = { at: new Date().toISOString(), key, n }; writeJson(RESERV, r);
    }
    return nr;
  }
  throw new HttpError('تعذّر إيجاد رقم حر.', 500);
}
const peek = () => pick(false);
const reserve = () => pick(true);

function release(nr) {
  const r = readJson(RESERV, {}); const rec = r[nr];
  if (!rec) {
    if (exists(nr)) throw new HttpError('العرض محفوظ رسمياً، ورقمه لا يُعاد استخدامه. يمكنك تغيير حالته إلى «ملغى» من صفحة العروض.', 409);
    throw new HttpError('هذا الرقم غير محجوز.', 409);
  }
  delete r[nr]; writeJson(RESERV, r);
  const c = readCounter(); const e = c[rec.key];
  if (e) {
    if (rec.n === e.last) { e.last--; while (e.last > 0 && e.frei.includes(e.last)) { e.frei = e.frei.filter((x) => x !== e.last); e.last--; } }
    else if (!e.frei.includes(rec.n)) e.frei.push(rec.n);
    writeJson(COUNTER, c);
  }
}

// ---------- Angebote ----------
function save(offer) {
  const cfg = config.get(); const nr = offer.nr;
  if (!validNr(nr)) throw new HttpError('رقم العرض غير صالح (أحرف وأرقام و . _ - فقط، حتى 40 حرفاً).');
  const ex = readJson(offerFile(nr), null); const now = new Date().toISOString();
  if (ex && ex.id && offer.id && ex.id !== offer.id) throw new HttpError(`الرقم ${nr} مستخدم لعرض آخر، اختر رقماً مختلفاً.`, 409);
  if (ex) {                                                      // vorherige Fassung sichern
    const dir = path.join(VERSIONS, nr); fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, `${Date.now()}.json`), ex);
    fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().slice(0, -MAX_VERSIONS).forEach((f) => fs.rmSync(path.join(dir, f)));
  }
  const rec = { ...offer, id: offer.id || (ex && ex.id) || crypto.randomUUID(), status: offer.status || (ex && ex.status) || 'entwurf',
    erstellt: (ex && ex.erstellt) || now, gespeichert: now };
  writeJson(offerFile(nr), rec);
  const r = readJson(RESERV, {}); if (r[nr]) { delete r[nr]; writeJson(RESERV, r); }
  const p = parseNr(nr, cfg);                                    // Zähler nie unter eine vergebene Nummer fallen lassen
  if (p) {
    const c = readCounter(); const key = usesYear(cfg) && cfg.nummerJahresreset ? String(p.year) : 'all';
    const e = c[key] || (c[key] = { last: 0, frei: [] });
    if (p.n > e.last) e.last = p.n; e.frei = e.frei.filter((x) => x !== p.n); writeJson(COUNTER, c);
  }
  return rec;
}

const load = (nr) => (validNr(nr) ? readJson(offerFile(nr), null) : null);

function setStatus(nr, status) {
  if (!STATUS.includes(status)) throw new HttpError('حالة غير معروفة.');
  const o = load(nr); if (!o) throw new HttpError('العرض غير موجود.', 404);
  o.status = status; writeJson(offerFile(nr), o); return o;
}

function patch(nr, fields) {
  const o = load(nr); if (!o) throw new HttpError('العرض غير موجود.', 404);
  Object.assign(o, fields); writeJson(offerFile(nr), o); return o;
}
// frühere Kunden mit Kontaktdaten (neueste zuerst, ohne Duplikate)
function contacts() {
  const seen = new Set(), out = [];
  const recs = fs.readdirSync(OFFERS).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(OFFERS, f), null)).filter((o) => o && o.kontakt && (o.kontakt.telefon || o.kontakt.email));
  recs.sort((a, b) => String(b.gespeichert).localeCompare(String(a.gespeichert)));
  for (const o of recs) { const k = (o.kontakt.telefon || '') + '|' + (o.kontakt.email || ''); if (seen.has(k)) continue; seen.add(k);
    out.push({ name: ((o.kunde && o.kunde.zeilen) || [])[0] || '', telefon: o.kontakt.telefon || '', email: o.kontakt.email || '', nr: o.nr }); }
  return out.slice(0, 100);
}

function summary(o) {
  const preise = (o.bloecke || []).filter((b) => b.typ === 'preis' && Number.isFinite(b.betrag)).map((b) => b.betrag);
  const zl = (o.kunde && o.kunde.zeilen) || [];
  const m = /(\d{4})\s*$/.exec(o.datum || '');
  const parts = [o.nr, o.betreff, ...zl];
  for (const b of o.bloecke || []) {
    parts.push(b.titel, ...(b.absaetze || []), b.hinweis);
    for (const z of b.zeilen || []) parts.push(z.titel, z.text, ...(z.punkte || []));
  }
  return { nr: o.nr, datum: o.datum, jahr: m ? m[1] : '', kunde: zl[0] || '', ort: zl[1] || '', betreff: o.betreff || '',
    status: o.status || 'entwurf', preis: preise.length ? Math.round(preise.reduce((a, b) => a + b, 0) * 100) / 100 : null,
    gespeichert: o.gespeichert || '', _text: parts.filter(Boolean).join(' ').toLowerCase() };
}

function list({ q = '', year = '', status = '', limit = 0 } = {}) {
  let all = fs.readdirSync(OFFERS).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(OFFERS, f), null)).filter(Boolean).map(summary);
  const years = [...new Set(all.map((s) => s.jahr).filter(Boolean))].sort().reverse();
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  all = all.filter((s) => (!year || s.jahr === String(year)) && (!status || s.status === status) && words.every((w) => s._text.includes(w)));
  all.sort((a, b) => String(b.gespeichert).localeCompare(String(a.gespeichert)));
  const total = all.length; if (limit) all = all.slice(0, limit);
  return { items: all.map(({ _text, ...s }) => s), years, total };
}

// ---------- Versionen ----------
function versions(nr) {
  if (!validNr(nr)) return [];
  const dir = path.join(VERSIONS, nr); if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse().map((f) => {
    const o = readJson(path.join(dir, f), {}); return { ts: f.replace('.json', ''), gespeichert: o.gespeichert || '', status: o.status || 'entwurf' };
  });
}
function loadVersion(nr, ts) { return validNr(nr) && /^\d+$/.test(ts) ? readJson(path.join(VERSIONS, nr, `${ts}.json`), null) : null; }

// ---------- Autosave (ein Arbeitsentwurf) ----------
const getAutosave = () => readJson(AUTOSAVE, null);
const putAutosave = (d) => writeJson(AUTOSAVE, { offer: d.offer, req: String(d.req || '').slice(0, 20000), at: Number(d.at) || Date.now() });
const clearAutosave = () => { try { fs.rmSync(AUTOSAVE); } catch { /* nichts da */ } };

// ---------- Nummernkreis manuell setzen (Einstellungen) ----------
function setNext(n) {
  const cfg = config.get(); n = Number(n);
  if (!Number.isInteger(n) || n < 1) throw new HttpError('أدخل رقماً صحيحاً أكبر من صفر.');
  const year = yearOf(new Date(), cfg.zeitzone), key = keyFor(year, cfg);
  let highest = 0;
  for (const f of fs.readdirSync(OFFERS).filter((x) => x.endsWith('.json'))) {
    const p = parseNr(f.replace(/\.json$/, ''), cfg);
    if (p && (key === 'all' || String(p.year) === key)) highest = Math.max(highest, p.n);
  }
  for (const rec of Object.values(readJson(RESERV, {}))) if (rec.key === key) highest = Math.max(highest, rec.n);
  if (n - 1 < highest) throw new HttpError(`يوجد عرض أو حجز بالرقم ${highest}، لا يمكن أن يكون الرقم التالي أقل من ${highest + 1}.`, 409);
  const c = readCounter(); const e = c[key] || (c[key] = { last: 0, frei: [] });
  e.last = n - 1; e.frei = e.frei.filter((x) => x < n - 1); writeJson(COUNTER, c);
  return peek();
}

module.exports = { patch, contacts, peek, reserve, release, save, load, setStatus, list, versions, loadVersion,
  getAutosave, putAutosave, clearAutosave, setNext, validNr, formatNr, parseNr, HttpError };
