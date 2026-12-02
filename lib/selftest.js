'use strict';
const fs = require('fs'); const path = require('path');
const { normalize, findPlaceholders } = require('./schema');
const { renderOffer } = require('./render');
(async () => {
  const outDir = path.join(__dirname, '..', 'samples', 'out'); fs.mkdirSync(outDir, { recursive: true });
  for (const name of ['stelz', 'multi']) {
    const offer = normalize(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'samples', name + '.json'), 'utf8')));
    const t = Date.now();
    const r = await renderOffer(offer);
    fs.writeFileSync(path.join(outDir, name + '.pdf'), r.pdf); fs.writeFileSync(path.join(outDir, name + '.docx'), r.docx);
    console.log(name, 'Seiten:', r.pages, 'Platzhalter:', findPlaceholders(offer).join(',') || '-', (Date.now() - t) + 'ms');
  }
})().catch((e) => { console.error(e); process.exit(1); });
