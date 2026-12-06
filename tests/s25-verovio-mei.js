// Scénario 25 — Verovio consomme le MEI exporté par scoretk, pour toutes les
// sources, sans chemin MusicXML. Verrouille les gains (sauts, altérations) et
// les défauts encore ouverts du writer MEI : doublons de segno/Fine/D.S.,
// barre finale double de 01- Magnificat, chiffre du multiRest et croches
// chantées de Bach m.92 ligaturées à tort. Ces quatre derniers contrôles
// échouent tant que scoretk n'est pas corrigé : c'est attendu.
process.env.CANTUS_TEST_ENGINE = 'verovio';
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const MORANDI = path.join(__dirname, 'fixtures', 'morandi-courons.ly');
const ALTER = path.join(__dirname, 'fixtures', 'accidentel-implicite.xml');
const BACH = L.FILES.bachXml;
const MAGNIFICAT = path.join(L.DATA, 'magnificat', '01- Magnificat.mscz');

// Examine le message réellement envoyé au worker : c'est la représentation que
// Verovio reçoit, pas une copie conservée par la page.
async function watchWorker(ctx) {
  await ctx.addInitScript(() => {
    window.__testRepresentations = [];
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message && message.type === 'loadMovement' && message.document) {
        const text = String(message.document.representation || '');
        window.__testLastMei = text;
        (window.__testMeiTexts ||= []).push(text);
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
    const bars = [...svg.querySelectorAll('g.barLine')];
    const multiRestDigits = [...svg.querySelectorAll('g.multiRest')].map((rest) =>
      [...rest.querySelectorAll('use')]
        .map((use) => String(use.getAttribute('xlink:href') || ''))
        .filter((href) => /^#E08[0-9]/.test(href)).length);
    return {
      svg: true,
      segno: svg.querySelectorAll('g.segno, g.repeatMark.mscore-marker-segno').length,
      // Seuls les textes gravés : les <title> d'infobulle ne portent pas de tspan.
      fine: [...svg.querySelectorAll('tspan')]
        .filter((t) => t.children.length === 0 && t.textContent.trim() === 'Fine').length,
      ds: ((svg.textContent || '').match(/D\.S\.\s*al\s*Fine/g) || []).length,
      sharps: glyphs.filter((href) => href.startsWith('#E262')).length,
      naturals: glyphs.filter((href) => href.startsWith('#E260')).length,
      lastBarPaths: bars.length ? bars[bars.length - 1].querySelectorAll('path').length : 0,
      multiRestDigits: multiRestDigits.length ? Math.max(...multiRestDigits) : 0,
    };
  });
}

async function importFixture(page, file) {
  await L.importFile(page, file);
  await L.waitFirstSvg(page, 120000);
  await L.waitBackgroundLoaded(page, 120000);
  await page.waitForTimeout(400);
}

// Quand une partition est déjà affichée, waitFirstSvg rend la main immédiatement :
// attendre la nouvelle représentation MEI et le remplacement du SVG marqué.
async function importNewScore(page, file) {
  await L.markSvg(page);
  const before = await page.evaluate(() => (window.__testMeiTexts || []).length);
  await L.importFile(page, file);
  await page.waitForFunction((n) => (window.__testMeiTexts || []).length > n, before,
    { timeout: 180000, polling: 500 });
  await page.waitForFunction(() =>
    !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
  null, { timeout: 180000, polling: 200 });
  await L.waitFirstSvg(page, 180000);
  await L.waitBackgroundLoaded(page, 180000);
  await page.waitForTimeout(400);
}

// Les sauts sont gravés sur une page ultérieure de morandi : parcourir toutes
// les pages de la partition, pas seulement celle affichée à l'import.
async function engravedAllPages(page) {
  const total = (await L.pageInfo(page)).total || 1;
  const all = {segno: 0, fine: 0, ds: 0, sharps: 0, naturals: 0, lastBarPaths: 0, multiRestDigits: 0};
  for (let p = 1; p <= total; p++) {
    await L.gotoPage(page, p);
    await page.waitForSelector('#page-current .scroll-page svg', { timeout: 10000 });
    const one = await engraved(page);
    all.segno += one.segno;
    all.fine += one.fine;
    all.ds += one.ds;
    all.sharps += one.sharps;
    all.naturals += one.naturals;
    all.lastBarPaths = Math.max(all.lastBarPaths, one.lastBarPaths);
    all.multiRestDigits = Math.max(all.multiRestDigits, one.multiRestDigits);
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
      morandi.segno > 0 && morandi.ds > 0 ? 'OK' : 'ÉCHEC', JSON.stringify(morandi));
    // Défaut ouvert du writer MEI : chaque marqueur est écrit quatre fois.
    L.record(results, '25. Un seul segno, un Fine et un D.S. al Fine sur morandi', pageName,
      morandi.segno === 1 && morandi.fine === 1 && morandi.ds === 1 ? 'OK' : 'ÉCHEC',
      JSON.stringify(morandi));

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

    // Bach m.92 : le MusicXML source laisse les croches chantées sans <beam>.
    await importNewScore(page, BACH);
    const bach = await page.evaluate((texts) => {
      // Plusieurs mouvements sont chargés en tâche de fond : chercher la mesure
      // dans toutes les représentations MEI envoyées au worker.
      for (const text of texts) {
        const doc = new DOMParser().parseFromString(text, 'application/xml');
        const measure = [...doc.querySelectorAll('measure')].find((m) => m.getAttribute('n') === '92');
        const layer = measure?.querySelector('staff[n="1"] layer');
        if (!layer) continue;
        const eighths = [...layer.querySelectorAll('note[dur="8"]')]
          .filter((note) => note.querySelector('syl'));
        return {
          found: true,
          eighths: eighths.length,
          beamed: eighths.filter((note) => note.closest('beam')).length,
        };
      }
      return {found: false, searched: texts.length};
    }, await page.evaluate(() => window.__testMeiTexts || []));
    L.record(results, '25. Croches chantées de Bach m.92 non ligaturées', pageName,
      bach.found && bach.eighths > 0 && bach.beamed === 0 ? 'OK' : 'ÉCHEC', JSON.stringify(bach));

    await importNewScore(page, MAGNIFICAT);
    const magnificat = await engravedAllPages(page);
    // Une barre finale double grave deux traits par portée (cinq portées).
    L.record(results, '25. Barre finale double sur 01- Magnificat.mscz', pageName,
      magnificat.lastBarPaths >= 10 ? 'OK' : 'ÉCHEC', JSON.stringify(magnificat));
    // Chiffre du multi-repos : deux glyphes de chiffre gravés (« 15 »), pas un.
    L.record(results, '25. Chiffre « 15 » du multiRest sur 01- Magnificat.mscz', pageName,
      magnificat.multiRestDigits >= 2 ? 'OK' : 'ÉCHEC', JSON.stringify(magnificat));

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
