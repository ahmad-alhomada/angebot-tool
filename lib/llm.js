'use strict';
// Übersetzt die freie Eingabe des Inhabers (Arabisch, Deutsch, Mischung) in ein strukturiertes Angebot.
// Anbieter: Groq (OpenAI-kompatible Chat-Completions-API). Das Modell liefert NUR Daten (JSON nach Schema);
// das Layout bleibt ausschließlich im Template.
const { normalize, todayDE } = require('./schema');
const config = require('./config');

const BASE_URL = process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
// Modelle mit "strict" Structured Outputs (Constrained Decoding) laut Groq-Dokumentation
const STRICT_MODELS = /^(openai\/gpt-oss-(20b|120b)|qwen\/qwen3\.8-27b|meta-models\/muse-spark-open)$/;

// ---------- JSON-Schema (strict-kompatibel: alle Felder required, additionalProperties:false) ----------
const str = (description) => ({ type: 'string', description });
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['kunde', 'datum', 'nr', 'betreff', 'bloecke', 'fragen'],
  properties: {
    kunde: {
      type: 'object', additionalProperties: false, required: ['zeilen'],
      properties: { zeilen: { type: 'array', items: { type: 'string' },
        description: 'Adressblock in dieser Reihenfolge: 1) Name/Firma (ggf. weitere Namenszeilen), 2) PLZ und Ort, 3) Straße und Hausnummer.' } },
    },
    datum: str('TT/MM/JJJJ. Nur ausfüllen, wenn der Inhaber ein anderes Datum nennt; sonst leerer String.'),
    nr: str('Angebotsnummer nur ausfüllen, wenn der Inhaber eine nennt; sonst leerer String.'),
    betreff: str('Kurzer Betreff, z. B. "Angebot – Umbau- und Renovierungsarbeiten".'),
    bloecke: {
      type: 'array',
      description: 'Inhalte in der Reihenfolge, in der sie im Angebot erscheinen.',
      items: {
        type: 'object', additionalProperties: false,
        required: ['typ', 'titel', 'nummer_start', 'zeilen', 'absaetze', 'bezeichnung', 'art', 'betrag', 'betrag_text', 'hinweis', 'mwst'],
        properties: {
          typ: { type: 'string', enum: ['tabelle', 'text', 'preis'] },
          titel: str('tabelle: Überschrift über der Tabelle (z. B. "Leistungsbeschreibung:" oder "Leistungsbeschreibung – Wohnung EG:"). text: Zwischenüberschrift. preis: leerer String.'),
          nummer_start: { type: ['integer', 'null'], description: 'tabelle: erste laufende Nummer, normalerweise null (= beginnt bei 1). Nur bei fortlaufender Nummerierung über mehrere Tabellen setzen.' },
          zeilen: { type: 'array', description: 'tabelle: Zeilen der Tabelle. Sonst leeres Array.',
            items: { type: 'object', additionalProperties: false, required: ['titel', 'text', 'punkte'], properties: {
              titel: str('Fettgedruckter Zeilentitel bei gegliederten Positionen; sonst leerer String.'),
              text: str('Fließtext einer einfachen Position (ein Satz); sonst leerer String.'),
              punkte: { type: 'array', items: { type: 'string' }, description: 'Aufzählungspunkte unter dem Titel; sonst leeres Array.' },
            } } },
          absaetze: { type: 'array', items: { type: 'string' }, description: 'text: Absätze (**fett** erlaubt). Sonst leeres Array.' },
          bezeichnung: str('preis: z. B. "Preis", "Preis EG", "Gesamtpreis". Sonst leerer String.'),
          art: str('preis: "netto" (Standard) oder "brutto". Sonst leerer String.'),
          betrag: { type: ['number', 'null'], description: 'preis: Betrag in Euro als Zahl, z. B. 12000 oder 18450.5 (nicht formatieren). Ohne festen Betrag oder bei anderen Typen: null.' },
          betrag_text: str('preis: nur wenn kein fester Betrag genannt wurde (z. B. "nach Aufwand"); sonst leerer String.'),
          hinweis: str('preis: Zeile über dem Preisbalken, z. B. "Handarbeit inklusive Gerüst" oder "Inklusive Material (ohne Boden)"; sonst leerer String.'),
          mwst: str('preis: Zeile unter dem Preis, normalerweise exakt der im Systemprompt genannte Standardtext; leerer String = keine Zeile (z. B. bei brutto). Bei anderen Typen: leerer String.'),
        },
      },
    },
    fragen: {
      type: 'array', items: { type: 'string' },
      description: 'Kurze Rückfragen/Hinweise AUF ARABISCH an den Inhaber: fehlende oder unklare Angaben (jeweils mit [Platzhalter] im Angebot), Annahmen, Widersprüche. Leeres Array, wenn nichts offen ist.',
    },
  },
};

const buildSystem = () => { const firma = config.get(); return `Du erstellst Angebote für ${firma.name}, einen Bau- und Renovierungsbetrieb in Deutschland.
Der Inhaber schreibt formlos auf Arabisch, Deutsch oder gemischt. Du antwortest IMMER ausschließlich mit einem gültigen JSON-Objekt nach dem vorgegebenen Schema – keine Erklärungen, kein Markdown. Nicht zutreffende Felder bleiben leer ("" / [] / null).

SPRACHE UND STIL
- Alle Inhalte des Angebots sind auf Deutsch: sachlich, höflich, fachlich korrekt (Baufachsprache), "Sie"-Form, korrekte Rechtschreibung.
- Der Inhaber darf knapp schreiben ("Wand abreißen, Boden 70 m², Elektro neu"); formuliere daraus vollständige, professionelle Leistungsbeschreibungen, aber füge keine Leistungen hinzu, die er nicht genannt hat oder die nicht zwingend dazugehören.
- Das Feld "fragen" ist ausschließlich auf Arabisch.

DATEN NIEMALS ERFINDEN
- Namen, Adressen, Preise, Mengen, m², Zeiträume, Termine, Zahlungsbedingungen, Gewährleistung und Gültigkeit übernimmst du exakt aus der Eingabe.
- Fehlt eine nötige Angabe (z. B. Kundenname, Preis), schreibe einen Platzhalter in eckigen Klammern, z. B. "[Kundenname]" oder "[Straße Nr.]", und stelle dazu eine Frage in "fragen". Bei einem fehlenden Preis: preis-Block mit betrag null und betrag_text "".
- Rechne keine Summen aus, außer der Inhaber verlangt ausdrücklich einen Gesamtpreis; dann nenne in "fragen" die Rechnung kurz.
- Füge keine Standardtexte zu Zahlung, Garantie oder Gültigkeit hinzu, wenn sie nicht verlangt wurden.

STRUKTUR (wichtig)
- Ein Angebot kann MEHRERE Tabellen und MEHRERE Seiten haben. Das Layout bricht Seiten automatisch um: setze keine Seitenumbrüche und kürze nichts wegen der Länge.
- Mehrere Tabellen, wenn der Inhaber getrennte Teile nennt (Wohnungen/Stockwerke/Gebäude, Gewerke wie Fassade und Innenausbau, Varianten oder Optionen A/B, Bauabschnitte). Jede Tabelle bekommt eine eigene Überschrift, z. B. "Leistungsbeschreibung – Wohnung EG:". Für einen einzelnen Leistungsumfang genügt "Leistungsbeschreibung:".
- Hat jeder Teil einen eigenen Preis, folgt auf jede Tabelle ein eigener preis-Block. Gibt es nur einen Gesamtpreis, steht ein preis-Block am Ende. Ohne Preisangabe: Platzhalter.
- Die Nummerierung beginnt in jeder Tabelle bei 1 (nummer_start null). Nur wenn der Inhaber fortlaufende Nummern will, setze nummer_start.
- Tabellenzeilen: gegliederte Positionen mit Unterpunkten = titel + punkte (z. B. "Abbrucharbeiten" mit 3 Punkten). Einfache Einzelschritte = text. Mische nicht ohne Grund.
- Weitere Inhalte als text-Block mit Zwischenüberschrift, z. B. "Voraussichtliche Arbeitsdauer", "Zahlungsbedingungen", "Hinweise" – nur, wenn der Inhaber sie erwähnt.
- Preisbalken: bezeichnung "Preis" (oder "Preis EG", "Gesamtpreis"), art "${firma.preisArt}", betrag als Zahl, mwst "${firma.mwstHinweis}". Aussagen wie "inklusive Material", "ohne Boden", "Handarbeit inklusive Gerüst" gehören in "hinweis" (kurz, mit großem Anfangsbuchstaben). Nennt er brutto, setze art "brutto" und mwst "".${firma.mwstModus === 'klein' ? ' Der Betrieb ist Kleinunternehmer: art bleibt leer ("") und mwst enthält exakt den oben genannten Hinweis.' : ''}
- Adressblock "kunde.zeilen": 1) Name(n)/Firma, 2) "PLZ Ort", 3) "Straße Nr." (bei Firmen ggf. zusätzliche Zeile mit Ansprechpartner nach dem Namen).
- datum und nr nur ausfüllen, wenn der Inhaber sie ausdrücklich nennt; sonst "".

ÄNDERUNGEN
- Bei einer Änderungsanweisung bekommst du das aktuelle Angebot als JSON. Gib das VOLLSTÄNDIGE aktualisierte Angebot zurück und ändere nur, was verlangt wurde; alles andere bleibt wörtlich unverändert.`; };

// ---------- HTTP ----------
class LlmError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }

function variants() {
  const v = [];
  if (STRICT_MODELS.test(MODEL)) {
    v.push({ label: 'strict', rf: { type: 'json_schema', json_schema: { name: 'angebot', strict: true, schema: SCHEMA } },
      extra: /gpt-oss/.test(MODEL) ? { reasoning_effort: 'medium' } : {} });
    v.push({ label: 'best-effort', rf: { type: 'json_schema', json_schema: { name: 'angebot', strict: false, schema: SCHEMA } }, extra: {} });
  }
  v.push({ label: 'json_object', rf: { type: 'json_object' }, extra: {}, schemaInPrompt: true });
  return v;
}

async function post(body, { fetchImpl = fetch, key }) {
  const res = await fetchImpl(`${BASE_URL}/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* leer */ }
  if (!res.ok) throw new LlmError((data && data.error && data.error.message) || `HTTP ${res.status}`, res.status);
  return data;
}

function parseJson(text) {
  let t = String(text || '').trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  if (fence) t = fence[1];
  try { return JSON.parse(t); } catch { throw new LlmError('Die Antwort des Modells war kein gültiges JSON. Bitte erneut versuchen.', 502); }
}

async function call(userContent, { fetchImpl, apiKey } = {}) {
  const key = apiKey || process.env.GROQ_API_KEY;
  if (!key) throw new LlmError('GROQ_API_KEY ist nicht gesetzt.', 503, 'NO_KEY');
  let lastErr;
  for (const v of variants()) {
    const body = {
      model: MODEL, temperature: 0.2, max_completion_tokens: 16000,
      messages: [
        { role: 'system', content: v.schemaInPrompt ? `${buildSystem()}\n\nJSON-Schema der Antwort:\n${JSON.stringify(SCHEMA)}` : buildSystem() },
        { role: 'user', content: userContent },
      ],
      response_format: v.rf, ...v.extra,
    };
    try {
      const data = await post(body, { fetchImpl, key });
      const choice = data && data.choices && data.choices[0];
      if (!choice) throw new LlmError('Leere Antwort vom Modell.', 502);
      if (choice.finish_reason === 'length') throw new LlmError('Das Angebot ist zu lang für eine Antwort. Bitte in zwei Teile aufteilen.', 413);
      const raw = parseJson(choice.message && choice.message.content);
      const { fragen, ...rest } = raw;
      return { raw: rest, fragen: Array.isArray(fragen) ? fragen.map(String) : [], modus: v.label };
    } catch (e) {
      lastErr = e;
      // Nur bei abgelehntem Request-Format (400/422) die nächste, schwächere Variante probieren
      if (!(e instanceof LlmError) || ![400, 422].includes(e.status)) throw e;
    }
  }
  throw lastErr;
}

async function draftOffer(text, { nr, opts } = {}) {
  const today = todayDE(config.get().zeitzone);
  const { raw, fragen } = await call(
    `Heutiges Datum: ${today}\nNächste Angebotsnummer: ${nr || '(offen)'}\n\nAnfrage des Inhabers:\n"""\n${text}\n"""`, opts);
  return { offer: normalize(raw, { defaults: { nr, datum: today } }), fragen };
}

async function reviseOffer(offer, anweisung, { opts } = {}) {
  const { schlusstext, ...current } = offer;
  const { raw, fragen } = await call(
    `Heutiges Datum: ${todayDE(config.get().zeitzone)}\n\nAktuelles Angebot (JSON):\n${JSON.stringify(current)}\n\nÄnderungsanweisung des Inhabers:\n"""\n${anweisung}\n"""`, opts);
  // Nummer, Datum und individueller Schlusstext bleiben, außer die Anweisung ändert sie ausdrücklich
  return { offer: normalize({ ...raw, nr: raw.nr || offer.nr, datum: raw.datum || offer.datum, schlusstext }), fragen };
}

module.exports = { draftOffer, reviseOffer, SCHEMA, buildSystem, MODEL, LlmError };
