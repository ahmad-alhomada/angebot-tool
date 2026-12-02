'use strict';
// Firmeneinstellungen: Standardwerte aus config/firma.json, Änderungen aus der Einstellungsseite
// liegen in data/settings.json (Docker-Volume => bleiben bei Updates erhalten).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.EM_DATA_DIR || path.join(ROOT, 'data');
const DEFAULTS_FILE = path.join(ROOT, 'config', 'firma.json');
const OVERRIDE_FILE = path.join(DATA, 'settings.json');

const BASE = {
  mwstModus: 'gesetzlich',            // gesetzlich | satz | klein
  mwstSatz: 19,
  kleinText: 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.',
  nummerFormat: '{N}-{YYYY}',         // Platzhalter: {N} {YYYY} {YY}
  nummerStellen: 0,
  nummerJahresreset: true,
  reservierungStunden: 24,
  zeitzone: 'Europe/Berlin',
};

class ConfigError extends Error { constructor(m) { super(m); this.http = 400; } }

const text = (max, multi = false) => ({ check: (v) => typeof v === 'string' && v.length <= max && (multi || !/[\r\n]/.test(v)), msg: `نص غير صالح (الحد الأقصى ${max} حرفاً${multi ? '' : '، بدون أسطر جديدة'})` });
const num = (min, max, int = false) => ({ coerce: Number, check: (v) => Number.isFinite(v) && v >= min && v <= max && (!int || Number.isInteger(v)), msg: `رقم بين ${min} و${max}` });
const RULES = {
  name: { ...text(80), req: true }, adresse: text(160), email: text(120), telefon: text(60), ansprechpartner: text(80),
  steuernummer: text(60), web: text(120), unterzeichner: text(80), funktion: text(80), grussformel: text(80),
  schlusstext: text(1500, true), kleinText: text(300),
  mwstModus: { check: (v) => ['gesetzlich', 'satz', 'klein'].includes(v), msg: 'نوع الضريبة غير معروف' },
  mwstSatz: num(0, 30),
  nummerFormat: { check: (v) => typeof v === 'string' && v.length <= 40 && v.includes('{N}') && /^[A-Za-z0-9ÄÖÜäöüß._-]*$/.test(v.replace(/\{(N|YYYY|YY)\}/g, '')), msg: 'الصيغة يجب أن تحتوي {N} ولا تحتوي إلا أحرفاً وأرقاماً و . _ - وعناصر {N} {YYYY} {YY}' },
  nummerStellen: num(0, 8, true),
  nummerJahresreset: { coerce: (v) => v === true || v === 'true', check: () => true },
  reservierungStunden: num(1, 720, true),
  zeitzone: { check: (v) => { try { new Intl.DateTimeFormat('de-DE', { timeZone: v }); return true; } catch { return false; } }, msg: 'منطقة زمنية غير معروفة (مثل Europe/Berlin)' },
};

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } }
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

function derive(raw) {
  const satz = String(raw.mwstSatz).replace('.', ',');
  const mwstHinweis = raw.mwstModus === 'klein' ? raw.kleinText
    : raw.mwstModus === 'satz' ? `Zzgl. ${satz} % MwSt.` : 'Zzgl. gesetzlicher MwSt.';
  return Object.freeze({ ...raw, mwstHinweis, preisArt: raw.mwstModus === 'klein' ? '' : 'netto' });
}

let cache = null, stamp = '';
function get() {
  const k = mtime(DEFAULTS_FILE) + '|' + mtime(OVERRIDE_FILE);
  if (cache && k === stamp) return cache;
  const defaults = readJson(DEFAULTS_FILE); delete defaults.mwstHinweis;      // Altlast: wird jetzt berechnet
  cache = derive({ ...BASE, ...defaults, ...readJson(OVERRIDE_FILE) });
  stamp = k; return cache;
}

function set(patch) {
  const clean = {};
  for (const [k, v0] of Object.entries(patch || {})) {
    const rule = RULES[k]; if (!rule) continue;
    const v = rule.coerce ? rule.coerce(v0) : typeof v0 === 'string' ? v0.trim() : v0;
    if (rule.req && !v) throw new ConfigError('اسم الشركة مطلوب.');
    if (!rule.check(v)) throw new ConfigError(`قيمة غير صالحة للحقل «${k}»: ${rule.msg}`);
    clean[k] = v;
  }
  fs.mkdirSync(DATA, { recursive: true });
  const next = { ...readJson(OVERRIDE_FILE), ...clean };
  const tmp = OVERRIDE_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(next, null, 2)); fs.renameSync(tmp, OVERRIDE_FILE);
  cache = null; return get();
}

module.exports = { get, set, ConfigError, DATA };
