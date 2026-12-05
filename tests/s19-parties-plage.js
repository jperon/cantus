// Scénario 19 — gravure source directe avec voix masquée et découpage en
// mouvements. Les deux réglages qui faisaient encore passer par le MusicXML
// intermédiaire doivent désormais rester dans le moteur scoretk : la voix
// masquée disparaît du SVG sans perdre les numéros de couplet gravés depuis le
// .ly d'origine, et un mouvement porte les ordinaux globaux du fichier entier.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const MORANDI = path.join(__dirname, 'fixtures', 'morandi-courons.ly');
const MOUVEMENTS = path.join(__dirname, 'fixtures', 'movements.xml');

async function signature(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    const text = svg?.outerHTML || '';
    return {
      staffs: (text.match(/<g class="staff"/g) || []).length,
      // Le numéro de couplet « 1. » est un glyphe long ; c'est l'artefact du
      // .ly d'origine que le détour par le MusicXML ne conserve pas (voir s17).
      markers: [...text.matchAll(/<path class="Marker"[^>]*d="([^"]*)"/g)]
        .map((m) => m[1].length),
      ordinals: [...text.matchAll(/<g class="measure"[^>]*data-ordinal="(\d+)"/g)]
        .map((m) => Number(m[1])),
    };
  });
}

async function waitNewSvg(page) {
  await L.markSvg(page);
  await page.waitForFunction(
    () => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
    null, { timeout: 120000, polling: 100 });
  await L.waitBackgroundLoaded(page, 120000);
  await page.waitForTimeout(300);
}

async function runHidden(browser, url, pageName, results) {
  const { page, ctx, errors } = await L.newPage(browser, url, {
    pageName, viewport: { width: 1000, height: 900 },
  });
  try {
    await L.waitReady(page);
    await L.importFile(page, MORANDI);
    await L.waitFirstSvg(page, 180000);
    await L.waitBackgroundLoaded(page, 180000);
    await page.waitForTimeout(300);
    const before = await signature(page);

    await L.openSettings(page);
    await page.waitForFunction(
      () => document.querySelectorAll('#parts-list .part-row').length >= 2,
      null, { timeout: 30000, polling: 100 });
    await L.partRows(page);
    await L.markSvg(page);
    await page.click('#parts-list .part-row:nth-child(1) .part-display');
    await L.closeSettings(page);
    await waitNewSvg(page);
    const after = await signature(page);
    const hidden = await page.evaluate(() => window.__musicaRenderEngineState().engine);

    L.record(results, '19. Voix masquée : portée retirée du SVG', pageName,
      after.staffs > 0 && after.staffs < before.staffs ? 'OK' : 'ÉCHEC',
      `portées ${before.staffs} → ${after.staffs}, moteur ${hidden}`);
    L.record(results, '19. Voix masquée : numéros de couplet de la source conservés', pageName,
      before.markers.some((n) => n > 1000) && after.markers.some((n) => n > 1000) ? 'OK' : 'ÉCHEC',
      `marqueurs ${JSON.stringify(before.markers)} → ${JSON.stringify(after.markers)}`);

    const relevant = L.summarize(errors);
    L.record(results, '19. Erreurs JS (voix masquée)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '19. Voix masquée', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
  }
  await ctx.close();
}

async function runMouvements(browser, url, pageName, results) {
  const { page, ctx, errors } = await L.newPage(browser, url, {
    pageName, viewport: { width: 1000, height: 900 },
  });
  try {
    await L.waitReady(page);
    await L.importFile(page, MOUVEMENTS);
    await L.waitFirstSvg(page, 60000);
    await L.waitBackgroundLoaded(page, 60000);
    await page.waitForTimeout(300);
    const first = await signature(page);
    L.record(results, '19. Découpage : premier mouvement = mesures 1 à 2', pageName,
      JSON.stringify(first.ordinals) === '[0,1]' ? 'OK' : 'ÉCHEC',
      `ordinaux ${JSON.stringify(first.ordinals)}`);

    await L.gotoPage(page, 2);
    await page.waitForFunction(() => {
      const svg = document.querySelector('#page-current .scroll-page[data-page="2"] svg');
      return svg && window.getCurrentMovementIndex() === 1;
    }, null, { timeout: 30000, polling: 100 });
    await page.waitForTimeout(300);
    const second = await signature(page);
    const map = await page.evaluate(() => window.movements?.[1]?.pageByMeasure?.length);
    L.record(results, '19. Découpage : deuxième mouvement = mesures 3 à 4 du fichier', pageName,
      JSON.stringify(second.ordinals) === '[2,3]' && map === 2 ? 'OK' : 'ÉCHEC',
      `ordinaux ${JSON.stringify(second.ordinals)}, carte ${JSON.stringify(map)}`);

    const relevant = L.summarize(errors);
    L.record(results, '19. Erreurs JS (découpage)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '19. Découpage en mouvements', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const results = [];
  if (!fs.existsSync(MORANDI) || !fs.existsSync(MOUVEMENTS)) {
    L.record(results, '19. Gravure source directe (voix et mouvements)', '-', 'SAUTÉ',
      'fixture absente');
  } else {
    const { server, url } = await L.startServer();
    const browser = await L.launch();
    try {
      for (const pageName of PAGES) {
        await runHidden(browser, url, pageName, results);
        await runMouvements(browser, url, pageName, results);
      }
    } catch (e) {
      console.log('ERREUR GÉNÉRALE', e.stack);
    }
    console.log('\n=== RÉSUMÉ S19 ===');
    console.log(JSON.stringify(results, null, 1));
    await browser.close();
    server.close();
  }
})();
