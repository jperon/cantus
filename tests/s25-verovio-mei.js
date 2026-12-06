// Scénario 25 — Verovio consomme le MEI exporté par scoretk, pour toutes les
// sources, sans chemin MusicXML. Deux gains à verrouiller : les sauts écrits
// (segno / « D.S. al Fine » sur morandi) et les altérations sans <accidental>
// dans un MusicXML natif (fa# et F natural gravés).
process.env.CANTUS_TEST_ENGINE = 'verovio';
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const MORANDI = path.join(__dirname, 'fixtures', 'morandi-courons.ly');
const ALTER = path.join(__dirname, 'fixtures', 'accidentel-implicite.xml');

// Examine le message réellement envoyé au worker : c'est la représentation que
// Verovio reçoit, pas une copie conservée par la page.
async function watchWorker(ctx) {
  await ctx.addInitScript(() => {
    window.__testRepresentations = [];
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message && message.type === 'loadMovement' && message.document) {
        const text = String(message.document.representation || '');
        window.__testRepresentations.push({
          kind: /<mei\b/i.test(text) ? 'mei'
            : (/<score-partwise\b/i.test(text) ? 'musicxml' : 'autre'),
          head: text.slice(0, 120),
        });
      }
      return original.call(this, message, ...rest);
    };
  });
}

async function representations(page) {
  return page.evaluate(() => window.__testRepresentations || []);
}

async function engraved(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return {svg: false};
    const glyphs = [...svg.querySelectorAll('g.accid use')]
      .map((use) => String(use.getAttribute('xlink:href') || ''));
    return {
      svg: true,
      segno: svg.querySelectorAll('g.segno, g.repeatMark.mscore-marker-segno').length,
      ds: /D\.S\./.test(svg.textContent || ''),
      sharps: glyphs.filter((href) => href.startsWith('#E262')).length,
      naturals: glyphs.filter((href) => href.startsWith('#E260')).length,
    };
  });
}

async function importFixture(page, file) {
  await L.importFile(page, file);
  await L.waitFirstSvg(page, 120000);
  await L.waitBackgroundLoaded(page, 120000);
  await page.waitForTimeout(400);
}

// Les sauts sont gravés sur une page ultérieure de morandi : parcourir toutes
// les pages de la partition, pas seulement celle affichée à l'import.
async function engravedAllPages(page) {
  const total = (await L.pageInfo(page)).total || 1;
  const all = {segno: 0, ds: false, sharps: 0, naturals: 0};
  for (let p = 1; p <= total; p++) {
    await L.gotoPage(page, p);
    await page.waitForSelector('#page-current .scroll-page svg', { timeout: 10000 });
    const one = await engraved(page);
    all.segno += one.segno;
    all.ds = all.ds || one.ds;
    all.sharps += one.sharps;
    all.naturals += one.naturals;
  }
  return all;
}

async function run(browser, url, pageName, results) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 900 } });
  await watchWorker(ctx);
  const { page, errors } = await L.newPage(browser, url, { pageName, context: ctx });
  try {
    await L.waitReady(page);
    const engine = await page.evaluate(() => window.__musicaRenderEngineState?.().engine);
    L.record(results, '25. Moteur Verovio forcé', pageName,
      engine === 'verovio' ? 'OK' : 'ÉCHEC', `moteur ${engine}`);

    await importFixture(page, MORANDI);
    const fromLy = await representations(page);
    L.record(results, '25. Verovio reçoit du MEI (source LilyPond)', pageName,
      fromLy.length > 0 && fromLy.every((r) => r.kind === 'mei') ? 'OK' : 'ÉCHEC',
      JSON.stringify(fromLy.slice(0, 2)));
    const morandi = await engravedAllPages(page);
    L.record(results, '25. Segno et « D.S. al Fine » gravés sur morandi', pageName,
      morandi.segno > 0 && morandi.ds ? 'OK' : 'ÉCHEC', JSON.stringify(morandi));

    await importFixture(page, ALTER);
    const fromXml = await representations(page);
    const xmlPart = fromXml.slice(fromLy.length);
    L.record(results, '25. Verovio reçoit du MEI (MusicXML natif)', pageName,
      xmlPart.length > 0 && xmlPart.every((r) => r.kind === 'mei') ? 'OK' : 'ÉCHEC',
      JSON.stringify(xmlPart.slice(0, 2)));
    const alter = await engraved(page);
    // Deux fa# écrits sans <accidental> dans le MusicXML : deux dièses gravés.
    L.record(results, '25. fa# sans <accidental> gravé', pageName,
      alter.sharps >= 2 ? 'OK' : 'ÉCHEC', JSON.stringify(alter));

    const relevant = L.summarize(errors);
    L.record(results, '25. Erreurs JS (bascule MEI)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '25. Bascule MEI vers Verovio', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const { server, url } = await L.startServer();
  const browser = await L.launch();
  const results = [];
  try {
    for (const pageName of PAGES) await L.run('run', run, browser, url, pageName, results);
  } catch (e) {
    console.log('ERREUR GÉNÉRALE', e.stack);
  }
  console.log('\n=== RÉSUMÉ S25 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
