// Scénario 17 — gravure de la source d'origine avec le moteur scoretk.
// Un .ly gravé directement (octets + from) conserve ce que perd le détour par
// le MusicXML : numéros de couplet, double barre au milieu de la mesure 9 et
// absence de silence dans la dernière mesure. Le même fichier importé avec le
// moteur Verovio garde son comportement : le test ne s'applique qu'à scoretk.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const MORANDI = path.join(__dirname, 'fixtures', 'morandi-courons.ly');

// Dernière mesure écrite d'un SVG scoretk, retrouvée par son ordinal 0-basé
// (data-ordinal). Toutes les pages sont lues : le découpage en pages est
// indépendant des mesures.
function lastMeasure(svgs) {
  let best = {ordinal: -1, group: ''};
  for (const svg of svgs) {
    for (const group of svg.split('<g class="measure"').slice(1)) {
      const match = /data-ordinal="(\d+)"/.exec(group);
      if (!match) continue;
      const ordinal = Number(match[1]);
      if (ordinal > best.ordinal) best = {ordinal, group};
    }
  }
  return best;
}

async function signature(page) {
  return page.evaluate(() => {
    const svgs = [...document.querySelectorAll('#page-current .scroll-page svg')]
      .map((el) => el.outerHTML);
    // Le numéro de couplet « 1. » est gravé en glyphe (path.Marker) : sa forme
    // est longue, à la différence des repères de reprise.
    const markers = [...(svgs[0] || '').matchAll(/<path class="Marker"[^>]*d="([^"]*)"/g)]
      .map((m) => m[1].length);
    const huit = svgs[0] ? svgs[0].split('<g class="measure"').find(
      (g) => g.includes('data-ordinal="8"')) || '' : '';
    return {
      pageCount: Number(document.getElementById('page-number')?.dataset.pageCount),
      svgCount: svgs.length,
      markers,
      doubleBars: (huit.match(/<rect class="BarLine"/g) || []).length,
      svgs,
    };
  });
}

async function runPage(browser, url, pageName, results) {
  const engine = process.env.CANTUS_TEST_ENGINE === 'verovio' ? 'verovio' : 'scoretk';
  const { page, ctx, errors } = await L.newPage(browser, url, {
    pageName, viewport: { width: 1000, height: 900 },
  });
  try {
    await L.waitReady(page);
    await L.importFile(page, MORANDI);
    await L.waitFirstSvg(page, 180000);
    await L.waitBackgroundLoaded(page, 180000);
    await page.waitForTimeout(400);

    if (engine !== 'scoretk') {
      L.record(results, '17. Morandi : gravure source directe (moteur scoretk)', pageName, 'SAUTÉ',
        'moteur Verovio forcé : le chemin source directe ne le concerne pas');
      return;
    }

    const first = await signature(page);
    const couplet = first.markers.some((length) => length > 1000);
    L.record(results, '17. Morandi : numéros de couplet sur la page 1', pageName,
      couplet ? 'OK' : 'ÉCHEC',
      `marqueurs ${JSON.stringify(first.markers)}, ${first.svgCount} SVG(s)`);
    L.record(results, '17. Morandi : double barre au milieu de la mesure 9', pageName,
      first.doubleBars >= 2 ? 'OK' : 'ÉCHEC',
      `${first.doubleBars} barre(s) dans la mesure 9 (attendu >= 2)`);

    // Dernière mesure : aller à la dernière page pour que son SVG soit rendu.
    const total = first.pageCount;
    if (total > 1) {
      await L.gotoPage(page, total);
      await page.waitForFunction((n) => Number(
        document.getElementById('page-number')?.dataset.page) === n &&
        !!document.querySelector(`.scroll-page[data-page="${n}"] svg`),
      total, { timeout: 30000, polling: 200 });
    }
    const all = await signature(page);
    const last = lastMeasure(all.svgs);
    L.record(results, '17. Morandi : dernière mesure sans silence', pageName,
      last.ordinal >= 0 && !/class="Rest"/.test(last.group) ? 'OK' : 'ÉCHEC',
      `mesure ${last.ordinal + 1}, ${(last.group.match(/class="Rest"/g) || []).length} silence(s)`);

    const relevant = L.summarize(errors);
    L.record(results, '17. Erreurs JS (gravure source directe)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '17. Gravure source directe', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const results = [];
  if (!fs.existsSync(MORANDI)) {
    L.record(results, '17. Gravure source directe', '-', 'SAUTÉ',
      `fichier de test absent : ${MORANDI}`);
  } else {
    const { server, url } = await L.startServer();
    const browser = await L.launch();
    try {
      for (const pageName of PAGES) await runPage(browser, url, pageName, results);
    } catch (e) {
      console.log('ERREUR GÉNÉRALE', e.stack);
    }
    console.log('\n=== RÉSUMÉ S17 ===');
    console.log(JSON.stringify(results, null, 1));
    await browser.close();
    server.close();
  }
})();
