'use strict';
// Versand an Kunden: WhatsApp (wa.me-Link mit Nachricht + Download-Link) und E-Mail (SMTP, PDF als Anhang).
const config = require('./config');
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/;

// Telefonnummer -> internationale Ziffern (ohne +). Deutsche Nummern: 0176… -> 49176…
function normPhone(raw, vorwahl = '49') {
  let s = String(raw || '').trim().replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (s.startsWith('+')) s = s.slice(1); else if (s.startsWith('00')) s = s.slice(2); else if (s.startsWith('0')) s = vorwahl + s.slice(1);
  else if (s.length <= 11 && !s.startsWith(vorwahl)) s = vorwahl + s;     // Nummer ohne führende 0
  return /^[1-9]\d{7,14}$/.test(s) ? s : null;
}
const waUrl = (digits, text) => `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
const smtpReady = () => !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

// Kontaktdaten aus den Kundenzeilen erraten (Telefon, E-Mail)
function guessContact(offer) {
  const z = ((offer.kunde && offer.kunde.zeilen) || []).join('\n');
  const email = (z.match(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/) || [''])[0];
  const m = z.split('\n').map((l) => l.match(/(?:tel|mobil|handy|fon|whatsapp)[^\d+]*(\+?[\d][\d\s\/()-]{6,}\d)/i)).find(Boolean) || z.match(/(\+\d[\d\s\/()-]{8,}\d|\b0\d[\d\s\/()-]{7,}\d)/);
  return { telefon: m ? m[1].trim() : '', email };
}

function texts(offer) {
  const c = config.get(); const betr = offer.betreff || 'Ihr Angebot';
  const sig = `${c.grussformel || 'Mit freundlichen Grüßen'}\n${c.unterzeichner || c.name}\n${c.name}${c.telefon ? '\nTel.: ' + c.telefon : ''}`;
  return {
    betreff: `Angebot Nr. ${offer.nr} – ${c.name}`,
    mail: `Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie unser Angebot Nr. ${offer.nr} vom ${offer.datum} (${betr}).\n\nBei Fragen stehen wir Ihnen gerne zur Verfügung.\n\n${sig}`,
    wa: `Guten Tag,\n\nhier ist unser Angebot Nr. ${offer.nr} vom ${offer.datum} (${betr}):\n{LINK}\n\nBei Fragen melden Sie sich gerne.\n\n${c.grussformel || 'Mit freundlichen Grüßen'}\n${c.name}`,
  };
}

async function sendMail({ to, subject, text, attachments }) {
  const nodemailer = require('nodemailer');
  const c = config.get(); const port = Number(process.env.SMTP_PORT) || 587;
  const t = nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  const from = process.env.SMTP_FROM || `"${c.name}" <${process.env.SMTP_USER}>`;
  return t.sendMail({ from, to, replyTo: c.email || undefined, bcc: process.env.SMTP_BCC || undefined, subject, text, attachments });
}
module.exports = { normPhone, waUrl, smtpReady, guessContact, texts, sendMail, EMAIL_RE };
