'use strict';
// Unit-Tests für Nummernkreis, Reservierung, Status, Versionen, Autosave, Suche und Einstellungen (temporäres Datenverzeichnis).
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'em-store-')); process.env.EM_DATA_DIR = tmp;
const config = require('../lib/config'); const store = require('../lib/store'); const { normalize } = require('../lib/schema');
const Y = new Date().getFullYear();
const mk = (nr, extra = {}) => normalize({ nr, id: 'id-' + nr, datum: `01/05/${Y}`, kunde: { zeilen: ['Müller GmbH', '35037 Marburg'] }, betreff: 'Fassade',
  bloecke: [{ typ: 'tabelle', titel: 'Leistung', zeilen: [{ text: 'Gerüst aufbauen' }] }, { typ: 'preis', betrag: 1000 }], ...extra });

// ---- Standard: {N}-{YYYY} ----
fs.writeFileSync(path.join(tmp, 'counter.json'), JSON.stringify({ [Y]: 28 }));          // Altformat wird übernommen
assert.strictEqual(store.peek(), `29-${Y}`);
assert.strictEqual(store.reserve(), `29-${Y}`); assert.strictEqual(store.reserve(), `30-${Y}`);
assert.strictEqual(store.peek(), `31-${Y}`);

// Freigeben: höchste Nummer -> Zähler zurück; mittlere -> Pool, wird zuerst wiederverwendet
store.release(`30-${Y}`); assert.strictEqual(store.peek(), `30-${Y}`);
assert.strictEqual(store.reserve(), `30-${Y}`); assert.strictEqual(store.reserve(), `31-${Y}`);
store.release(`30-${Y}`);                                                                // Lücke in der Mitte
assert.strictEqual(store.peek(), `30-${Y}`);
assert.strictEqual(store.reserve(), `30-${Y}`);                                          // Lücke wird gefüllt
assert.throws(() => store.release('99-' + Y), (e) => e.http === 409);                    // nicht reserviert
store.release(`31-${Y}`); store.release(`30-${Y}`); store.release(`29-${Y}`);            // alles frei -> zurück auf 28
assert.strictEqual(store.peek(), `29-${Y}`);

// Offiziell speichern: Nummer bleibt vergeben, Zähler bleibt erhöht
let nr = store.reserve(); assert.strictEqual(nr, `29-${Y}`);
let rec = store.save(mk(nr)); assert.strictEqual(rec.status, 'entwurf'); assert.ok(rec.id);
assert.throws(() => store.release(nr), (e) => e.http === 409 && /ملغى/.test(e.message));  // gespeicherte Nummer nicht freigeben
assert.strictEqual(store.peek(), `30-${Y}`);
// Reservierung 30 freigeben, 31 speichern -> 30 bleibt frei, danach Zähler hinter 31
const r30 = store.reserve(), r31 = store.reserve(); store.save(mk(r31)); store.release(r30);
assert.strictEqual(store.peek(), `30-${Y}`); assert.strictEqual(store.reserve(), `30-${Y}`); assert.strictEqual(store.peek(), `32-${Y}`);
store.release(`30-${Y}`);

// Konflikt: gleiche Nummer, andere id -> abgelehnt; gleiche id -> Update + Version
assert.throws(() => store.save(mk(nr, { id: 'fremd' })), (e) => e.http === 409);
store.save(mk(nr, { betreff: 'Fassade neu', status: 'gesendet' }));
assert.strictEqual(store.load(nr).betreff, 'Fassade neu'); assert.strictEqual(store.load(nr).status, 'gesendet');
const vs = store.versions(nr); assert.ok(vs.length >= 1); assert.strictEqual(store.loadVersion(nr, vs[0].ts).betreff, 'Fassade');
assert.throws(() => store.save({ ...mk(nr), nr: '../x' }), (e) => e.http === 400);

// Status + Suche
store.setStatus(nr, 'angenommen');
store.save(mk(`40-${Y}`, { kunde: { zeilen: ['Stelz Franziska', '35037 Marburg'] }, datum: `02/01/${Y - 1}`, status: 'gesendet' }));
assert.strictEqual(store.list({ q: 'müller' }).total, 2);                                // Nr. 29 und 31
assert.strictEqual(store.list({ q: 'stelz' }).items[0].nr, `40-${Y}`);
assert.strictEqual(store.list({ status: 'angenommen' }).items.length, 1);
assert.strictEqual(store.list({ year: String(Y - 1) }).items.length, 1);
assert.strictEqual(store.list({ q: 'gerüst marburg' }).total, store.list().total);      // Volltext über Positionen
assert.ok(store.list().years.includes(String(Y)) && store.list().years.includes(String(Y - 1)));
assert.throws(() => store.setStatus(nr, 'quatsch'));

// Autosave
assert.strictEqual(store.getAutosave(), null); store.putAutosave({ offer: mk(`50-${Y}`), req: 'abc', at: 5 });
assert.strictEqual(store.getAutosave().req, 'abc'); store.clearAutosave(); assert.strictEqual(store.getAutosave(), null);

// ---- Eigene Formate ----
config.set({ nummerFormat: 'ANG-{YYYY}-{N}', nummerStellen: 3 });
const hi = store.peek(); assert.match(hi, new RegExp(`^ANG-${Y}-\\d{3}$`));
assert.deepStrictEqual(store.parseNr(`ANG-${Y}-029`, config.get()), { n: 29, year: Y });
assert.strictEqual(store.formatNr(5, 2026, { nummerFormat: '{YYYY}-{N}', nummerStellen: 3 }), '2026-005');
assert.strictEqual(store.formatNr(5, 2026, { nummerFormat: 'A{YY}/{N}'.replace('/', '-'), nummerStellen: 0 }), 'A26-5');
store.save(mk(`ANG-${Y}-045`));
assert.strictEqual(store.reserve(), `ANG-${Y}-030`);                                        // freigegebene Lücke zuerst
assert.strictEqual(store.peek(), `ANG-${Y}-046`);                                       // danach folgt der Zähler der manuell vergebenen Nummer
assert.throws(() => store.setNext(10), (e) => e.http === 409);                          // nicht unter vergebene Nummer
assert.strictEqual(store.setNext(100), `ANG-${Y}-100`);
config.set({ nummerFormat: '{N}', nummerStellen: 0 });                                  // ohne Jahr: ein Kreis "all"
assert.strictEqual(store.peek(), '1');

// ---- Einstellungen / MwSt ----
assert.throws(() => config.set({ nummerFormat: 'ABC' }), (e) => e.http === 400);          // {N} fehlt
assert.throws(() => config.set({ nummerFormat: '{N}/{YYYY}' }), (e) => e.http === 400);   // "/" nicht erlaubt
assert.throws(() => config.set({ mwstSatz: 99 })); assert.throws(() => config.set({ zeitzone: 'Mars/Base' })); assert.throws(() => config.set({ name: '' }));
let c = config.set({ mwstModus: 'satz', mwstSatz: 7.5 }); assert.strictEqual(c.mwstHinweis, 'Zzgl. 7,5 % MwSt.'); assert.strictEqual(c.preisArt, 'netto');
assert.strictEqual(normalize({ kunde: { zeilen: ['A'] }, bloecke: [{ typ: 'preis', betrag: 5 }] }).bloecke[0].mwst, 'Zzgl. 7,5 % MwSt.');
c = config.set({ mwstModus: 'klein' }); assert.match(c.mwstHinweis, /§ 19 UStG/); assert.strictEqual(c.preisArt, '');
const p = normalize({ kunde: { zeilen: ['A'] }, bloecke: [{ typ: 'preis', betrag: 5, art: 'netto' }] }).bloecke[0];
assert.strictEqual(p.art, ''); assert.match(p.mwst, /§ 19/);
config.set({ schlusstext: 'Neuer Text', unbekannt: 'x' }); assert.strictEqual(config.get().schlusstext, 'Neuer Text');
assert.ok(JSON.parse(fs.readFileSync(path.join(tmp, 'settings.json'), 'utf8')).mwstModus === 'klein');      // Überschreibung liegt in data/
assert.ok(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'firma.json'), 'utf8'))).includes('"klein"')); // Standarddatei unverändert

// veraltete Reservierungen verfallen
config.set({ nummerFormat: '{N}-{YYYY}', nummerStellen: 0, reservierungStunden: 1, mwstModus: 'gesetzlich' });
const old = store.reserve(); const rf = path.join(tmp, 'reservations.json'); const rj = JSON.parse(fs.readFileSync(rf));
rj[old].at = new Date(Date.now() - 3 * 3600e3).toISOString(); fs.writeFileSync(rf, JSON.stringify(rj));
assert.strictEqual(store.peek(), old, 'abgelaufene Reservierung wird wieder frei');
console.log('store.unit: alle Prüfungen bestanden');
