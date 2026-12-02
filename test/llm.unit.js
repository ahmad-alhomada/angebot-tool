'use strict';
// Prüft Anfrageformat, Schema-Regeln, Fallback-Kette und Antwortverarbeitung von lib/llm.js (kein Netzwerk).
const assert = require('assert');
const fs = require('fs');
process.env.GROQ_API_KEY = 'gsk_test';
const llm = require('../lib/llm');
const { normalize } = require('../lib/schema');
const stelz = JSON.parse(fs.readFileSync(__dirname + '/../samples/stelz.json', 'utf8'));

// Antwort-Fabrik für fetch
const ok = (obj, finish = 'stop', raw) => ({ ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: finish, message: { content: raw ?? JSON.stringify(obj) } }] }) });
const fail = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });
const mkFetch = (...responses) => { const calls = []; const f = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); const r = responses.shift(); if (!r) throw new Error('unerwarteter Aufruf'); return r; }; f.calls = calls; return f; };

const full = (extra) => ({ kunde: { zeilen: ['Familie Stelz'] }, datum: '', nr: '', betreff: 'Angebot', fragen: [], bloecke: [], ...extra });
const tab = (z) => ({ typ: 'tabelle', titel: 'Leistungsbeschreibung:', nummer_start: null, zeilen: z, absaetze: [], bezeichnung: '', art: '', betrag: null, betrag_text: '', hinweis: '', mwst: '' });
const preis = (o) => ({ typ: 'preis', titel: '', nummer_start: null, zeilen: [], absaetze: [], bezeichnung: 'Preis', art: 'netto', betrag: 12000, betrag_text: '', hinweis: '', mwst: 'Zzgl. gesetzlicher MwSt.', ...o });

(async () => {
  // 0) Das Schema erfüllt die Strict-Regeln: jedes Objekt hat additionalProperties:false und alle Felder in required
  (function check(s, p = 'root') {
    if (s.type === 'object' || (s.properties && !s.type)) {
      assert.strictEqual(s.additionalProperties, false, p + ': additionalProperties');
      assert.deepStrictEqual([...s.required].sort(), Object.keys(s.properties).sort(), p + ': required != properties');
      for (const [k, v] of Object.entries(s.properties)) check(v, p + '.' + k);
    }
    if (s.items) check(s.items, p + '[]');
  })(llm.SCHEMA);

  // 1) Entwurf: Anfrageformat + Verarbeitung
  let f = mkFetch(ok(full({ bloecke: [tab([{ titel: 'Abbrucharbeiten', text: '', punkte: ['Abbruch der Trennwand'] }, { titel: '', text: 'Grobreinigung.', punkte: [] }]), preis({ betrag: 12000 })], fragen: ['ما هو عنوان العميل؟'] })));
  let r = await llm.draftOffer('عائلة Stelz، هدم جدار، 12000 netto', { nr: '29-2026', opts: { fetchImpl: f } });
  const c = f.calls[0];
  assert.strictEqual(c.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.strictEqual(c.init.headers.Authorization, 'Bearer gsk_test');
  assert.strictEqual(c.body.model, 'openai/gpt-oss-120b');
  assert.strictEqual(c.body.response_format.type, 'json_schema');
  assert.strictEqual(c.body.response_format.json_schema.strict, true);
  assert.strictEqual(c.body.reasoning_effort, 'medium');
  assert.ok(c.body.messages[0].content.includes('MEHRERE Tabellen') && c.body.messages[0].content.includes('JSON'));
  assert.ok(c.body.messages[1].content.includes('29-2026'));
  assert.strictEqual(r.offer.nr, '29-2026');
  assert.strictEqual(r.offer.bloecke[0].nummer_start, 1);         // null -> 1
  assert.strictEqual(r.offer.bloecke[1].betrag, 12000);
  assert.strictEqual(r.offer.bloecke[1].mwst, 'Zzgl. gesetzlicher MwSt.');
  assert.strictEqual(r.fragen.length, 1);

  // 2) mwst: "" = keine Zeile, fehlend = Standard
  r = await llm.draftOffer('x', { opts: { fetchImpl: mkFetch(ok(full({ bloecke: [preis({ art: 'brutto', mwst: '' }), { typ: 'preis', betrag: 5 }] }))) } });
  assert.strictEqual(r.offer.bloecke[0].mwst, '');
  assert.strictEqual(r.offer.bloecke[1].mwst, 'Zzgl. gesetzlicher MwSt.');

  // 3) Fallback-Kette bei 400: strict -> best-effort -> json_object (Schema im Prompt)
  f = mkFetch(fail(400, 'schema not supported'), fail(400, 'schema not supported'), ok(full({ bloecke: [preis({})] })));
  r = await llm.draftOffer('x', { opts: { fetchImpl: f } });
  assert.deepStrictEqual(f.calls.map((x) => x.body.response_format.type + (x.body.response_format.json_schema ? ':' + x.body.response_format.json_schema.strict : '')),
    ['json_schema:true', 'json_schema:false', 'json_object']);
  assert.ok(!('reasoning_effort' in f.calls[1].body));
  assert.ok(f.calls[2].body.messages[0].content.includes('"additionalProperties":false'));

  // 4) Änderung: Nummer, Datum und Schlusstext bleiben erhalten
  const cur = { ...normalize(stelz), schlusstext: 'Eigener Schluss.' };
  const last = cur.bloecke.at(-1);
  f = mkFetch(ok(full({ kunde: cur.kunde, bloecke: [...cur.bloecke.slice(0, -1), { ...last, titel: '', nummer_start: null, zeilen: [], absaetze: [], betrag: 13500 }] })));
  r = await llm.reviseOffer(cur, 'غيّر السعر إلى 13500', { opts: { fetchImpl: f } });
  assert.strictEqual(r.offer.nr, '28-2026'); assert.strictEqual(r.offer.datum, '28/10/2026'); assert.strictEqual(r.offer.schlusstext, 'Eigener Schluss.');
  assert.strictEqual(r.offer.bloecke.at(-1).betrag, 13500);
  assert.ok(f.calls[0].body.messages[1].content.includes('13500') && !f.calls[0].body.messages[1].content.includes('Eigener Schluss'));

  // 5) Antwort in ```json-Zaun wird akzeptiert
  r = await llm.draftOffer('x', { opts: { fetchImpl: mkFetch(ok(null, 'stop', '```json\n' + JSON.stringify(full({ bloecke: [preis({})] })) + '\n```')) } });
  assert.strictEqual(r.offer.bloecke.length, 1);

  // 6) Fehlerfälle
  const rej = (fetchImpl, re, extra = {}) => assert.rejects(() => llm.draftOffer('x', { opts: { fetchImpl, ...extra } }), re);
  await rej(mkFetch(fail(401, 'Invalid API Key')), (e) => e.status === 401);          // kein Retry bei 401
  await rej(mkFetch(fail(429, 'rate limit')), (e) => e.status === 429);
  await rej(mkFetch(ok(full({ bloecke: [] }))), /keine Inhalte/);
  await rej(mkFetch(ok(null, 'stop', 'kein json')), /kein gültiges JSON/);
  await rej(mkFetch(ok(full({ bloecke: [preis({})] }), 'length')), /zu lang/);
  delete process.env.GROQ_API_KEY;
  await rej(mkFetch(), (e) => e.code === 'NO_KEY');

  console.log('llm.unit: alle Prüfungen bestanden (Modell:', llm.MODEL + ')');
})().catch((e) => { console.error('FEHLER', e); process.exit(1); });
