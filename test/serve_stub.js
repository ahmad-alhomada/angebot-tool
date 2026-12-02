// Startet die echte App mit temporärem Datenordner, ersetzt aber die LLM-Aufrufe durch feste Antworten (nur für UI-Tests).
const fs = require('fs'), os = require('os'), path = require('path');
process.env.EM_DATA_DIR = process.env.EM_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'em-e2e-'));
const Y = new Date().getFullYear();
if (!fs.existsSync(path.join(process.env.EM_DATA_DIR, 'counter.json'))) fs.writeFileSync(path.join(process.env.EM_DATA_DIR, 'counter.json'), JSON.stringify({ [Y]: 28 }));
const llm = require('../lib/llm');
const { normalize } = require('../lib/schema');
const base = JSON.parse(fs.readFileSync(__dirname + '/../samples/multi.json', 'utf8'));
llm.draftOffer = async (text, { nr }) => ({ offer: normalize({ ...base, nr, datum: '' }), fragen: ['لم تذكر تاريخ بدء العمل، تُرك الحقل [Startdatum] فارغاً.'] });
llm.reviseOffer = async (offer) => {
  const o = JSON.parse(JSON.stringify(offer));
  o.bloecke.push({ typ: 'tabelle', titel: 'Leistungsbeschreibung – Elektroarbeiten:', zeilen: [{ text: 'Neue Steckdosen montieren.' }] });
  return { offer: normalize(o), fragen: [] };
};
process.env.PORT = process.env.PORT || '3150';
console.log('Daten:', process.env.EM_DATA_DIR);
require('../server');
