'use strict';
// Speichert jeden Prompt (Erstanfrage + Änderungsanweisungen) serverseitig je Angebots-ID, damit er nicht vom Browser manipuliert werden kann.
const fs = require('fs');
const path = require('path');
const { DATA } = require('./config');
const DIR = path.join(DATA, 'prompts');
fs.mkdirSync(DIR, { recursive: true });
const okId = (id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id);
const file = (id) => path.join(DIR, id + '.json');
function get(id) { if (!okId(id)) return []; try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return []; } }
function add(id, entry) {
  if (!okId(id)) return;
  const l = get(id); l.push({ ts: new Date().toISOString(), ...entry });
  const t = file(id) + '.tmp'; fs.writeFileSync(t, JSON.stringify(l, null, 1)); fs.renameSync(t, file(id));
}
module.exports = { get, add };
