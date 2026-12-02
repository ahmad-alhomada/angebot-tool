'use strict';
// .env im Projektordner automatisch laden (Node >= 20.12); vorhandene Umgebungsvariablen haben Vorrang
try { process.loadEnvFile(require('path').join(__dirname, '.env')); } catch (e) { if (e.code !== 'ENOENT') console.warn('.env konnte nicht gelesen werden:', e.message); }
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { normalize, findPlaceholders, todayDE } = require('./lib/schema');
const { renderOffer, pdfToJpegs } = require('./lib/render');
const llm = require('./lib/llm');
const store = require('./lib/store');
const config = require('./lib/config');

const app = express();
const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.APP_PASSWORD || '';

// Zugangsschutz (HTTP Basic). Ohne APP_PASSWORD ist die App offen – nur lokal verwenden!
app.use((req, res, next) => {
  if (!PASSWORD) return next();
  const h = req.headers.authorization || '';
  if (h.startsWith('Basic ')) {
    const given = Buffer.from(h.slice(6), 'base64').toString().split(':').slice(1).join(':');
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(PASSWORD).digest();
    if (crypto.timingSafeEqual(a, b)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="Angebote"').status(401).send('Zugang erforderlich');
});

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/assets', express.static(path.join(__dirname, 'assets')));   // Logo für die Editor-Ansicht

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  if (e.http) return res.status(e.http).json({ fehler: e.message });   // erwartete Fehler (Validierung, Konflikte)
  console.error(e);
  if (e.code === 'NO_KEY') return res.status(503).json({ fehler: 'مفتاح Groq API غير مضبوط على الخادم (GROQ_API_KEY).' });
  if (e.status === 401) return res.status(503).json({ fehler: 'مفتاح Groq API غير صالح.' });
  if (e.status === 429) return res.status(429).json({ fehler: 'تم تجاوز حد الطلبات، حاول بعد قليل.' });
  res.status(500).json({ fehler: e.message || 'خطأ غير متوقع' });
});
const body = (req) => req.body || {};
const pack = (offer, fragen = []) => ({ offer, fragen, platzhalter: findPlaceholders(offer) });
const safeName = (nr) => String(nr || 'Angebot').replace(/[^\w.\-]/g, '_');
const need = (nr) => { const o = store.load(nr); if (!o) { const e = new Error('العرض غير موجود.'); e.http = 404; throw e; } return o; };

// ---------- Info ----------
app.get('/api/info', wrap(async (req, res) => {
  const cfg = config.get();
  res.json({ firma: cfg.name, firmaDaten: cfg, naechsteNr: store.peek(), key: !!process.env.GROQ_API_KEY, modell: llm.MODEL });
}));

// ---------- Entwurf / Änderung (Sprachmodell) ----------
app.post('/api/draft', wrap(async (req, res) => {
  const text = String(body(req).text || '').trim();
  if (text.length < 10) return res.status(400).json({ fehler: 'اكتب تفاصيل الطلب أولاً.' });
  if (text.length > 20000) return res.status(400).json({ fehler: 'النص طويل جداً.' });
  if (body(req).replaceNr) { try { store.release(body(req).replaceNr); } catch { /* war schon gespeichert/freigegeben */ } }
  const nr = store.reserve();
  try {
    const { offer, fragen } = await llm.draftOffer(text, { nr });
    offer.id = crypto.randomUUID(); offer.status = 'entwurf';
    res.json(pack(offer, fragen));
  } catch (e) { try { store.release(nr); } catch { /* egal */ } throw e; }     // fehlgeschlagen -> Nummer zurückgeben
}));

app.post('/api/revise', wrap(async (req, res) => {
  const anweisung = String(body(req).anweisung || '').trim();
  if (anweisung.length < 3) return res.status(400).json({ fehler: 'اكتب أمر التعديل.' });
  const current = normalize(body(req).offer);
  const { offer, fragen } = await llm.reviseOffer(current, anweisung);
  offer.id = current.id; offer.status = current.status;
  res.json(pack(offer, fragen));
}));

// ---------- Rendern ----------
app.post('/api/render', wrap(async (req, res) => {
  const offer = normalize(body(req).offer);
  const r = await renderOffer(offer);
  if (req.query.format === 'docx') {
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="Angebot_${safeName(offer.nr)}.docx"` }).send(r.docx);
  } else {
    res.set({ 'Content-Type': 'application/pdf', 'X-Pages': String(r.pages),
      'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="Angebot_${safeName(offer.nr)}.pdf"` }).send(r.pdf);
  }
}));
app.post('/api/preview', wrap(async (req, res) => {
  const offer = normalize(body(req).offer);
  const r = await renderOffer(offer);
  res.json({ pages: r.pages, images: await pdfToJpegs(r.pdf), platzhalter: findPlaceholders(offer) });
}));

// ---------- Nummern ----------
app.post('/api/reserve', wrap(async (req, res) => {
  if (body(req).replaceNr) { try { store.release(body(req).replaceNr); } catch { /* ok */ } }
  res.json({ nr: store.reserve(), datum: todayDE(config.get().zeitzone) });
}));
app.post('/api/release', wrap(async (req, res) => {
  const nr = body(req).nr;
  if (!store.validNr(nr)) return res.status(400).json({ fehler: 'رقم غير صالح.' });
  store.release(nr); res.json({ ok: true, naechsteNr: store.peek() });
}));

// ---------- Angebote ----------
app.post('/api/save', wrap(async (req, res) => {
  const rec = store.save(normalize(body(req).offer));
  res.json({ nr: rec.nr, id: rec.id, status: rec.status, naechsteNr: store.peek() });
}));
app.get('/api/offers', wrap(async (req, res) => {
  const { q, year, status, limit } = req.query;
  res.json(store.list({ q, year, status, limit: Math.min(Number(limit) || 0, 500) }));
}));
app.get('/api/offers/:nr', wrap(async (req, res) => res.json(pack(normalize(need(req.params.nr))))));
app.post('/api/offers/:nr/status', wrap(async (req, res) => { const o = store.setStatus(req.params.nr, body(req).status); res.json({ nr: o.nr, status: o.status }); }));
app.get('/api/offers/:nr/download', wrap(async (req, res) => {
  const o = normalize(need(req.params.nr)); const r = await renderOffer(o); const docx = req.query.format === 'docx';
  res.set({ 'Content-Type': docx ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf',
    'Content-Disposition': `attachment; filename="Angebot_${safeName(o.nr)}.${docx ? 'docx' : 'pdf'}"` }).send(docx ? r.docx : r.pdf);
}));
app.get('/api/offers/:nr/versions', wrap(async (req, res) => res.json(store.versions(req.params.nr))));
app.get('/api/offers/:nr/versions/:ts', wrap(async (req, res) => {
  const v = store.loadVersion(req.params.nr, req.params.ts);
  if (!v) return res.status(404).json({ fehler: 'الإصدار غير موجود.' });
  res.json(pack(normalize(v)));
}));

// ---------- Autosave (Arbeitsentwurf) ----------
app.get('/api/autosave', wrap(async (req, res) => res.json({ draft: store.getAutosave() })));
app.post('/api/autosave', wrap(async (req, res) => { if (!body(req).offer) return res.status(400).json({ fehler: 'لا يوجد عرض.' }); store.putAutosave(body(req)); res.json({ ok: true }); }));
app.delete('/api/autosave', wrap(async (req, res) => { store.clearAutosave(); res.json({ ok: true }); }));

// ---------- Einstellungen ----------
app.get('/api/settings', wrap(async (req, res) => res.json({ settings: config.get(), naechsteNr: store.peek() })));
app.put('/api/settings', wrap(async (req, res) => { const s = config.set(body(req)); res.json({ settings: s, naechsteNr: store.peek() }); }));
app.post('/api/settings/next-number', wrap(async (req, res) => res.json({ naechsteNr: store.setNext(body(req).n) })));

app.listen(PORT, () => console.log(`Angebots-Tool läuft auf http://localhost:${PORT}  (Groq-Key: ${process.env.GROQ_API_KEY ? 'gesetzt' : 'FEHLT'}, Modell: ${llm.MODEL}, Passwort: ${PASSWORD ? 'ja' : 'nein'})`));
