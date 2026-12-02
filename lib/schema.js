'use strict';
// Datenmodell eines Angebots + Bereinigung (alles, was vom Sprachmodell oder aus dem Editor kommt,
// läuft durch normalize(), bevor es gerendert wird).
//
// offer = {
//   nr: "29-2026", datum: "28/11/2026", betreff: "…",
//   kunde: { zeilen: ["Name", "PLZ Ort", "Straße Nr."] },
//   bloecke: [
//     { typ: "tabelle", titel: "Leistungsbeschreibung:", nummer_start: 1,
//       zeilen: [ { titel?, text?, punkte?: [] } ] },
//     { typ: "text", titel?: "Voraussichtliche Arbeitsdauer", absaetze: ["…"] },
//     { typ: "preis", bezeichnung: "Preis", art: "netto", betrag: 12000, betrag_text?, hinweis?, mwst? }
//   ],
//   schlusstext?: "…"
// }

const STATUS = ['entwurf', 'gesendet', 'angenommen', 'abgelehnt', 'storniert'];
const str = (v) => (typeof v === 'string' ? v.replace(/\s+\n/g, '\n').trim() : v == null ? '' : String(v).trim());
const arr = (v) => (Array.isArray(v) ? v : []);

function todayDE(tz = 'Europe/Berlin') {
  const p = new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' })
    .formatToParts(new Date()).reduce((a, x) => ({ ...a, [x.type]: x.value }), {});
  return `${p.day}/${p.month}/${p.year}`;
}

function normalize(input, { defaults = {} } = {}) {
  const o = input && typeof input === 'object' ? input : {};
  const firma = require('./config').get();
  const out = {
    id: str(o.id),
    status: STATUS.includes(o.status) ? o.status : 'entwurf',
    nr: str(o.nr),
    datum: str(o.datum) || defaults.datum || todayDE(firma.zeitzone),
    betreff: str(o.betreff),
    kunde: { zeilen: arr(o.kunde && o.kunde.zeilen).map(str).filter(Boolean).slice(0, 6) },
    bloecke: [],
    schlusstext: str(o.schlusstext),
  };
  if (!out.nr && defaults.nr) out.nr = defaults.nr;
  if (!out.kunde.zeilen.length) out.kunde.zeilen = ['[Kundenname]', '[PLZ Ort]', '[Straße Nr.]'];

  for (const b of arr(o.bloecke)) {
    if (!b || typeof b !== 'object') continue;
    if (b.typ === 'tabelle') {
      const zeilen = arr(b.zeilen).map((z) => {
        if (typeof z === 'string') return { titel: '', text: str(z), punkte: [] };
        return { titel: str(z && z.titel), text: str(z && z.text), punkte: arr(z && z.punkte).map(str).filter(Boolean) };
      }).filter((z) => z.titel || z.text || z.punkte.length);
      if (!zeilen.length) continue;
      out.bloecke.push({ typ: 'tabelle', titel: str(b.titel), nummer_start: Number.isInteger(b.nummer_start) ? b.nummer_start : 1, zeilen });
    } else if (b.typ === 'text') {
      const absaetze = arr(b.absaetze).map(str).filter(Boolean);
      if (!absaetze.length && !str(b.titel)) continue;
      out.bloecke.push({ typ: 'text', titel: str(b.titel), absaetze });
    } else if (b.typ === 'preis') {
      let betrag = b.betrag;
      if (typeof betrag === 'string') betrag = parseFloat(betrag.replace(/\./g, '').replace(',', '.').replace(/[^\d.\-]/g, ''));
      out.bloecke.push({
        typ: 'preis',
        bezeichnung: str(b.bezeichnung) || 'Preis',
        art: (() => { const a = b.art === undefined ? firma.preisArt : str(b.art); return firma.mwstModus === 'klein' && /^netto$/i.test(a) ? '' : a; })(),
        betrag: Number.isFinite(betrag) ? Math.round(betrag * 100) / 100 : null,
        betrag_text: str(b.betrag_text),
        hinweis: str(b.hinweis),
        mwst: b.mwst == null ? firma.mwstHinweis : str(b.mwst), // '' = keine Zeile
      });
    }
  }
  if (!out.bloecke.length) throw new Error('Das Angebot enthält keine Inhalte.');
  return out;
}

// Platzhalter [..] finden (für die Warnung "noch nicht ausgefüllt")
function findPlaceholders(offer) {
  const hits = new Set();
  const scan = (t) => { (String(t || '').match(/\[[^\]]+\]/g) || []).forEach((m) => hits.add(m)); };
  const walk = (v) => { if (typeof v === 'string') scan(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(offer);
  if (offer.bloecke.some((b) => b.typ === 'preis' && b.betrag == null && !b.betrag_text)) hits.add('[Betrag]');
  return [...hits];
}

module.exports = { normalize, findPlaceholders, todayDE, STATUS };
