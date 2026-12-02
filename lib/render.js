'use strict';
// Festes Layout von EM Bauservice (gemessen am Muster AN27-2026).
// Eingabe: ein "offer"-Objekt (siehe lib/schema.js) -> DOCX und PDF.
const { pathToFileURL } = require('url'); // تأكد من وجود هذا السطر في أعلى الملف
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun, Footer,
  AlignmentType, BorderStyle, WidthType, ShadingType, VerticalAlign, LevelFormat, PageNumber,
} = require('docx');
const { PDFDocument } = require('pdf-lib');

const ROOT = path.join(__dirname, '..');
const FIRMA = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'firma.json'), 'utf8'));

// ---------- Layout-Konstanten ----------
const W = 9402; // Inhaltsbreite (DXA)
const BLUE_L = 'B4C6E7', GREY = 'F2F2F2', GREY2 = 'F9F9F9', BLUE_D = '0070C0';
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const noB = { top: none, bottom: none, left: none, right: none };
const blk = { style: BorderStyle.SINGLE, size: 8, color: '000000' };
const allBlk = { top: blk, bottom: blk, left: blk, right: blk };
const fill = (c) => ({ type: ShadingType.CLEAR, fill: c, color: 'auto' });

// ---------- Hilfsfunktionen ----------
const mk = (text, o = {}) => new TextRun({ text, font: 'Calibri', size: 22, ...o });

// **fett** und [Platzhalter] (gelb markiert) im Text erkennen
function runs(text, base = {}) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|\[[^\]]+\])/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(mk(text.slice(last, m.index), base));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(mk(tok.slice(2, -2), { ...base, bold: true }));
    else out.push(mk(tok, { ...base, highlight: 'yellow' }));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(mk(text.slice(last), base));
  if (!out.length) out.push(mk('', base));
  return out;
}
const P = (children, o = {}) => new Paragraph({ children, spacing: { before: 0, after: 0 }, ...o });

function pngSize(buf) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
function readAsset(name) {
  try { return fs.readFileSync(path.join(ROOT, 'assets', name)); } catch { return null; }
}

function euro(n) {
  return new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) + ' €';
}

// ---------- Kopf (Logo + Firmendaten) ----------
function buildHeader() {
  const logo = readAsset('logo.png');
  const globe = readAsset('globe.png');
  const info = [
    FIRMA.adresse,
    `Email: ${FIRMA.email}`,
    `Telefon: ${FIRMA.telefon}`,
    `Ansprechpartner: ${FIRMA.ansprechpartner}`,
    `Steuernummer: ${FIRMA.steuernummer}`,
  ];
  let logoPara;
  if (logo) {
    const { w, h } = pngSize(logo);
    logoPara = P([new ImageRun({
      type: 'png', data: logo, transformation: { width: 285, height: Math.round(285 * h / w) },
      altText: { title: FIRMA.name, description: 'Logo', name: 'logo' }
    })]);
  } else {
    // Ersatz, solange assets/logo.png fehlt
    logoPara = P([mk('EM BAU-SERVICE', { bold: true, size: 56, color: '1F4E9A' })]);
  }
  const webRuns = [];
  if (globe) webRuns.push(new ImageRun({
    type: 'png', data: globe, transformation: { width: 12, height: 13 },
    altText: { title: 'Web', description: 'Web', name: 'globe' }
  }));
  webRuns.push(mk(FIRMA.web, { italics: true, size: 24 }));

  return new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: [4300, W - 4300],
    borders: { ...noB, insideHorizontal: none, insideVertical: none },
    rows: [new TableRow({
      children: [
        new TableCell({
          width: { size: 4300, type: WidthType.DXA }, borders: noB, verticalAlign: VerticalAlign.BOTTOM,
          margins: { top: 0, bottom: 0, left: 0, right: 0 }, children: [logoPara]
        }),
        new TableCell({
          width: { size: W - 4300, type: WidthType.DXA }, borders: noB, verticalAlign: VerticalAlign.BOTTOM,
          margins: { top: 0, bottom: 0, left: 80, right: 0 },
          children: [
            ...info.map((l) => P([mk(l, { italics: true, size: 21 })], { spacing: { line: 290, lineRule: 'exact' } })),
            P(webRuns),
          ]
        }),
      ]
    })],
  });
}

// ---------- Kundenblock (grau) ----------
function buildKunde(offer) {
  const cw = [4356, 1900, 330, W - 4356 - 1900 - 330];
  const arial = (t, o = {}) => new TextRun({ text: t, font: 'Arial', size: 22, ...o });
  const arialRuns = (t, o) => runs(t, { font: 'Arial', ...o });
  const cell = (children, i) => new TableCell({
    width: { size: cw[i], type: WidthType.DXA }, borders: noB, shading: fill(GREY),
    margins: { top: 20, bottom: 20, left: i === 0 ? 40 : 0, right: 0 }, children: [P(children)]
  });
  const lines = [...offer.kunde.zeilen];
  while (lines.length < 3) lines.push('');
  const total = lines.length + 1;
  const rows = [];
  for (let r = 0; r < total; r++) {
    const left = r === 0 ? [arial('Kunde:', { bold: true })] : arialRuns(lines[r - 1], { size: 24 });
    let label = '', val = '';
    if (r === total - 2) { label = 'Angebot  Nr.'; val = offer.nr; }
    if (r === total - 1) { label = 'Datum'; val = offer.datum; }
    rows.push(new TableRow({
      children: [
        cell(left, 0),
        cell(label ? [arial(label, { bold: true })] : [], 1),
        cell(label ? [arial(':', { bold: true })] : [], 2),
        cell(val ? arialRuns(val, { bold: true }) : [], 3),
      ]
    }));
  }
  return new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: cw,
    borders: { ...noB, insideHorizontal: none, insideVertical: none }, rows
  });
}

// ---------- Blöcke ----------
const BLOCKS_INDENT = { left: 40 };

function buildTable(block, prevWasTable) {
  const out = [];
  if (block.titel) {
    out.push(P(runs(block.titel, { bold: true, size: 20 }), { spacing: { before: 120, after: 30 }, indent: BLOCKS_INDENT, keepNext: true }));
  } else if (prevWasTable) {
    out.push(P([mk('', { size: 12 })], { spacing: { before: 0, after: 80 } }));
  }
  const nrW = 528, bezW = W - nrW;
  const cell = (children, w, o = {}) => new TableCell({
    width: { size: w, type: WidthType.DXA }, borders: allBlk,
    margins: { top: 20, bottom: 30, left: 60, right: 60 }, children, ...o
  });
  const head = new TableRow({
    tableHeader: true, cantSplit: true, children: [
      cell([P([mk('NR.', { bold: true })], { alignment: AlignmentType.CENTER })], nrW, { shading: fill(BLUE_L) }),
      cell([P([mk('Bezeichnung', { bold: true })], { alignment: AlignmentType.CENTER })], bezW, { shading: fill(BLUE_L) }),
    ]
  });
  const start = Number.isInteger(block.nummer_start) ? block.nummer_start : 1;
  const rows = block.zeilen.map((z, i) => {
    const kids = [];
    if (z.titel && (z.punkte.length || z.text)) {
      kids.push(P(runs(z.titel, { bold: true, size: 20 }), { spacing: { after: 20 }, keepNext: true }));
    } else if (z.titel) {
      kids.push(P(runs(z.titel, { size: 21 })));
    }
    if (z.text) kids.push(P(runs(z.text, { size: 21 })));
    z.punkte.forEach((t) => kids.push(new Paragraph({
      children: runs(t, { size: 19 }),
      numbering: { reference: 'dash', level: 0 }, spacing: { before: 0, after: 0 }
    })));
    return new TableRow({
      cantSplit: true, children: [
        cell([P([mk(String(start + i), { size: 22 })], { alignment: AlignmentType.CENTER })], nrW, { verticalAlign: VerticalAlign.CENTER }),
        cell(kids, bezW),
      ]
    });
  });
  out.push(new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [nrW, bezW], rows: [head, ...rows] }));
  return out;
}

function buildText(block) {
  const out = [];
  if (block.titel) {
    out.push(P(runs(block.titel, { bold: true, size: 24 }), { spacing: { before: 120, after: 20 }, indent: BLOCKS_INDENT, keepNext: true }));
  }
  block.absaetze.forEach((t, i) => out.push(P(runs(t, { size: 22 }), {
    indent: BLOCKS_INDENT, spacing: { before: block.titel || i ? 20 : 120, after: 0 },
    keepNext: false,
  })));
  return out;
}

function buildPreis(block) {
  const out = [];
  if (block.hinweis) {
    out.push(P(runs(block.hinweis, { size: 28 }), { spacing: { before: 120 }, indent: BLOCKS_INDENT, keepNext: true }));
  }
  const betrag = block.betrag_text || (Number.isFinite(block.betrag) ? euro(block.betrag) : '[Betrag]');
  const bez = block.bezeichnung || 'Preis';
  const barRight = bez.length > 16 ? W - 6300 : W - 4300;
  const kids = block.art
    ? [mk(bez + ' ', { bold: true, size: 32 }), mk(`(${block.art}):`, { bold: true, size: 24 }), ...runs(betrag, { bold: true, size: 32 })]
    : [mk(bez + ': ', { bold: true, size: 32 }), ...runs(betrag, { bold: true, size: 32 })];
  out.push(P(kids, { indent: { left: 40, right: barRight }, spacing: { before: 140, after: 0 }, shading: fill(BLUE_L), keepNext: !!block.mwst }));
  if (block.mwst) out.push(P(runs(block.mwst, { size: 28 }), { spacing: { before: 120 }, indent: BLOCKS_INDENT }));
  return out;
}

function buildClosing(offer) {
  const text = offer.schlusstext || FIRMA.schlusstext;
  return [
    P(runs(text, { size: 22 }), { indent: BLOCKS_INDENT, spacing: { before: 200, after: 0, line: 280 }, shading: fill(GREY), keepNext: true }),
    P([mk(FIRMA.grussformel)], { indent: BLOCKS_INDENT, spacing: { before: 160 }, keepNext: true }),
    P([mk(FIRMA.funktion)], { indent: BLOCKS_INDENT, keepNext: true }),
    P([mk(FIRMA.unterzeichner)], {
      indent: BLOCKS_INDENT,
      border: { bottom: { style: BorderStyle.SINGLE, size: 24, color: BLUE_D, space: 4 } }
    }),
  ];
}

// ---------- Dokument ----------
function buildDocx(offer, { footer = false } = {}) {
  const children = [buildHeader(), buildKunde(offer)];
  // Betreff-Leiste (im Muster eine leere hellgraue Leiste)
  children.push(P([mk(offer.betreff || '', { bold: true, size: 20 })], {
    indent: { left: 40, right: W - 6900 }, shading: fill(GREY2), spacing: { before: 80, after: 0, line: 260 }
  }));
  let prevTable = false;
  for (const b of offer.bloecke) {
    if (b.typ === 'tabelle') { children.push(...buildTable(b, prevTable)); prevTable = true; continue; }
    if (b.typ === 'text') children.push(...buildText(b));
    else if (b.typ === 'preis') children.push(...buildPreis(b));
    prevTable = false;
  }
  children.push(...buildClosing(offer));

  const sectionFooter = footer ? {
    default: new Footer({
      children: [new Paragraph({
        alignment: AlignmentType.CENTER, children: [
          mk(`${FIRMA.name}  ·  Angebot Nr. ${offer.nr}  ·  Seite `, { size: 16, color: '7F7F7F' }),
          new TextRun({ children: [PageNumber.CURRENT], font: 'Calibri', size: 16, color: '7F7F7F' }),
          mk(' von ', { size: 16, color: '7F7F7F' }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], font: 'Calibri', size: 16, color: '7F7F7F' }),
        ]
      })]
    }),
  } : undefined;

  return new Document({
    creator: FIRMA.name, title: `Angebot ${offer.nr}`,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: {
      config: [{
        reference: 'dash', levels: [{
          level: 0, format: LevelFormat.BULLET, text: '•',
          alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 300, hanging: 220 } } }
        }]
      }]
    },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: footer
            ? { top: 700, bottom: 900, left: 412, right: 2092, header: 0, footer: 380 }
            : { top: 700, bottom: 300, left: 412, right: 2092, header: 0, footer: 0 }
        }
      },
      footers: sectionFooter,
      children,
    }],
  });
}

// ---------- DOCX -> PDF (LibreOffice), seriell ----------
let queue = Promise.resolve();
const PROFILE = path.join(os.tmpdir(), 'em-angebot-lo-profile');
function docxToPdf(docxBuf) {
  const job = queue.then(() => new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-angebot-'));
    const src = path.join(dir, 'angebot.docx');
    const outPdf = path.join(dir, 'angebot.pdf');
    fs.writeFileSync(src, docxBuf);

    const profileUrl = pathToFileURL(PROFILE).href;
    const p = spawn(
      'soffice',
      ['--headless', `-env:UserInstallation=${profileUrl}`, '--convert-to', 'pdf', '--outdir', dir, src],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let err = '';
    let out = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.stdout.on('data', (d) => { out += d.toString(); });

    const timer = setTimeout(() => p.kill('SIGKILL'), 90000);

    p.on('error', (e) => {
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      reject(new Error('LibreOffice (soffice) nicht gefunden: ' + e.message));
    });

    p.on('close', (code) => {
      clearTimeout(timer);
      try {
        if (code !== 0 || !fs.existsSync(outPdf)) {
          const files = fs.existsSync(dir) ? fs.readdirSync(dir).join(', ') : 'kein Ordner';
          throw new Error(`exit=${code}; files=[${files}]; stderr=${err.trim()}; stdout=${out.trim()}`);
        }
        const pdf = fs.readFileSync(outPdf);
        fs.rmSync(dir, { recursive: true, force: true });
        resolve(pdf);
      } catch (e) {
        fs.rmSync(dir, { recursive: true, force: true });
        reject(new Error('PDF-Konvertierung fehlgeschlagen: ' + e.message));
      }
    });
  }));
  queue = job.catch(() => { });
  return job;
}
/* function docxToPdf(docxBuf) {
  const job = queue.then(() => new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-angebot-'));
    const src = path.join(dir, 'angebot.docx');
    fs.writeFileSync(src, docxBuf);
    const p = spawn('soffice', ['--headless', `-env:UserInstallation=file://${PROFILE}`,
      '--convert-to', 'pdf', '--outdir', dir, src], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 90000);
    p.on('error', (e) => { clearTimeout(timer); reject(new Error('LibreOffice (soffice) nicht gefunden: ' + e.message)); });
    p.on('close', () => {
      clearTimeout(timer);
      try {
        const pdf = fs.readFileSync(path.join(dir, 'angebot.pdf'));
        fs.rmSync(dir, { recursive: true, force: true });
        resolve(pdf);
      } catch (e) { reject(new Error('PDF-Konvertierung fehlgeschlagen: ' + err)); }
    });
  }));
  queue = job.catch(() => {});
  return job;
} */

async function pageCount(pdfBuf) {
  return (await PDFDocument.load(pdfBuf)).getPageCount();
}

// Ein Durchgang ohne Fußzeile (identisch zum Muster); wird es mehr als eine Seite,
// zweiter Durchgang mit Fußzeile "Seite x von y".
async function renderOffer(offer) {
  let docx = await Packer.toBuffer(buildDocx(offer, { footer: false }));
  let pdf = await docxToPdf(docx);
  let pages = await pageCount(pdf);
  if (pages > 1) {
    docx = await Packer.toBuffer(buildDocx(offer, { footer: true }));
    pdf = await docxToPdf(docx);
    pages = await pageCount(pdf);
  }
  return { docx, pdf, pages };
}

// Vorschau als Bilder (funktioniert in jedem Browser, auch mobil) – benötigt poppler-utils (pdftoppm)
function pdfToJpegs(pdfBuf, dpi = 100) {
  return new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-prev-'));
    fs.writeFileSync(path.join(dir, 'a.pdf'), pdfBuf);
    const p = spawn('pdftoppm', ['-jpeg', '-jpegopt', 'quality=82', '-r', String(dpi), path.join(dir, 'a.pdf'), path.join(dir, 'p')]);
    p.on('error', (e) => reject(new Error('pdftoppm nicht gefunden (poppler-utils installieren): ' + e.message)));
    p.on('close', () => {
      try {
        const files = fs.readdirSync(dir).filter((f) => f.startsWith('p-') && f.endsWith('.jpg')).sort();
        const out = files.map((f) => fs.readFileSync(path.join(dir, f)).toString('base64'));
        fs.rmSync(dir, { recursive: true, force: true });
        resolve(out);
      } catch (e) { reject(e); }
    });
  });
}

module.exports = { renderOffer, buildDocx, pdfToJpegs, euro, FIRMA };
