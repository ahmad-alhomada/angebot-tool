'use strict';
// Verwendung: node tools/reset-admin.js [benutzername] <neues-passwort>   (Standard-Benutzername: admin)
// Legt den Administrator an bzw. setzt Passwort, Rolle=admin und aktiv. Danach Server neu starten ist nicht nötig.
try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* ok */ }
const users = require('../lib/users');
const a = process.argv.slice(2); const pw = a.pop(); const name = a[0] || 'admin';
if (!pw || pw.length < 4) { console.error('Verwendung: node tools/reset-admin.js [benutzername] <passwort>'); process.exit(1); }
users.forceAdmin(name, pw); console.log(`OK: Administrator "${name.toLowerCase()}" gesetzt.`);
