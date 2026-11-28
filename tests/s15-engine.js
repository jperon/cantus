// Scénario 15 — moteur de rendu (scoretk / Verovio) pour les partitions non
// grégoriennes. Vérifie le défaut, le rendu des deux moteurs, la bascule à
// chaud avec re-rendu de la partition courante, la persistance du réglage, le
// pont temps→page et les ids de note scoretk. Sans module d'engravement dans
// le build (SCORETK_PKG sans gravure), vérifie le repli Verovio et le réglage
// désactivé.
const fs = require('fs');
const L = require('./lib');

const PAGES = ['index.html', 'spa.html'];
const XML = L.FILES.telemannXml;

async function importLoaded(page) {
  await L.waitReady(page);
  await L.importFile(page, XML);
  await L.waitFirstSvg(page, 180000);
  await L.waitBackgroundLoaded(page, 180000);
}

async function state(page) {
  return page.evaluate(() => {
    const ui = window.__musicaRenderEngineState?.() || {engine: null, available: false};
    const buttons = [...document.querySelectorAll('.engine-btn')].map((b) => ({
      engine: b.dataset.engine,
      active: b.classList.contains('active'),
      disabled: b.disabled,
    }));
    return {
      ...ui,
      buttons,
      hintVisible: !document.getElementById('engine-hint')?.classList.contains('hidden'),
      stored: JSON.parse(localStorage.getItem('musica-settings') || '{}').renderEngine,
    };
  });
}

// Signature du rendu : scoretk marque ses systèmes de `data-system` et ses
// mesures de `data-ordinal`, Verovio génère des ids de système opaques.
async function render(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    return {
      pages: document.getElementById('page-number')?.textContent || '',
      hasSvg: !!svg,
      systems: svg ? svg.querySelectorAll('g.system').length : 0,
      scoretkMarks: svg ? svg.querySelectorAll('g.system[data-system], g.measure[data-ordinal]').length : 0,
      measureIds: svg ? [...svg.querySelectorAll('g.measure[id]')].slice(0, 2).map((el) => el.id) : [],
      noteIds: svg ? [...svg.querySelectorAll('g.note[id], g.rest[id]')].slice(0, 2).map((el) => el.id) : [],
    };
  });
}

async function waitRender(page, engine, timeout = 60000) {
  await page.waitForFunction((wanted) => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return false;
    const marked = !!svg.querySelector('g.system[data-system], g.measure[data-ordinal]');
    return wanted === 'scoretk' ? marked : !marked;
  }, engine, { timeout, polling: 200 });
}

async function switchTo(page, engine) {
  await L.openSettings(page);
  await page.click(`.engine-btn[data-engine="${engine}"]`);
  await page.waitForFunction((wanted) => window.__musicaRenderEngineState?.().engine === wanted,
    engine, { timeout: 30000, polling: 100 });
  await L.closeSettings(page);
  await waitRender(page, engine);
}

async function runPage(browser, url, pageName, results) {
  const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
  try {
    await L.waitReady(page);
    const initial = await state(page);
    const expected = process.env.CANTUS_TEST_ENGINE === 'verovio' ? 'verovio'
      : (initial.available ? 'scoretk' : 'verovio');
    L.record(results, '15. Moteur par défaut et état du réglage', pageName,
      initial.engine === expected &&
      initial.buttons.length === 2 && initial.hintVisible === !initial.available &&
      initial.buttons.every((b) => b.disabled === !initial.available) ? 'OK' : 'ÉCHEC',
      JSON.stringify(initial));

    if (!initial.available) {
      L.record(results, '15. Repli Verovio sans module d’engravement', pageName, 'SAUTÉ',
        'module absent : bascule scoretk indisponible');
    } else {
      const other = initial.engine === 'verovio' ? 'scoretk' : 'verovio';
      await importLoaded(page);
      const first = await render(page);
      L.record(results, `15. Rendu ${initial.engine} : groupes et identifiants stables`, pageName,
        first.hasSvg && first.measureIds.length > 0 && first.noteIds.length > 0 &&
        first.systems > 0 && (initial.engine === 'scoretk' ? first.scoretkMarks > 0 : first.scoretkMarks === 0) ? 'OK' : 'ÉCHEC',
        JSON.stringify(first));
      if (initial.engine === 'scoretk') {
        const probe = await page.evaluate(() => window.__musicaPlaybackProbe());
        L.record(results, '15. scoretk : marqueurs et ids de note de la timeline', pageName,
          probe.syncMarksCount > 0 && probe.marks.every((m) => /^p\d+-m\d+$/.test(String(m.id))) ? 'OK' : 'ÉCHEC',
          `${probe.syncMarksCount} marqueur(s), premier ${JSON.stringify(probe.firstMarks?.[0] || null)}`);
        // Surlignage fin : la classe est posée sur le <g class="note"> portant
        // l'id de la timeline, pendant la lecture.
        await L.openSettings(page);
        await page.check('#highlight-measure');
        await L.closeSettings(page);
        await page.click('#transport-play');
        let notePlaying = null;
        try {
          await page.waitForSelector('#page-current g.note.note-playing, #page-current g.rest.note-playing',
            { timeout: 15000 });
          notePlaying = await page.evaluate(() =>
            document.querySelector('#page-current g.note.note-playing, #page-current g.rest.note-playing')?.id);
        } catch (e) { /* la sonde ci-dessous journalise l'absence */ }
        await page.click('#transport-play');
        L.record(results, '15. scoretk : classe sur la note jouée', pageName,
          notePlaying ? 'OK' : 'ÉCHEC', `id ${notePlaying || '(aucun)'}`);
      }

      await switchTo(page, other);
      const switched = await render(page);
      const saved = await state(page);
      L.record(results, `15. Bascule vers ${other} : re-rendu et persistance`, pageName,
        switched.hasSvg && switched.systems > 0 &&
        (other === 'scoretk' ? switched.scoretkMarks > 0 : switched.scoretkMarks === 0) &&
        saved.engine === other && saved.stored === other &&
        saved.buttons.find((b) => b.engine === other)?.active ? 'OK' : 'ÉCHEC',
        `rendu ${JSON.stringify(switched)}, réglage ${JSON.stringify(saved)}`);

      await page.reload({ waitUntil: 'domcontentloaded' });
      const afterReload = await state(page);
      // Sous CANTUS_TEST_ENGINE=verovio, l'init script du harnais réécrit le
      // réglage à chaque chargement : le moteur forcé reprend la main.
      const persisted = process.env.CANTUS_TEST_ENGINE === 'verovio' ? 'verovio' : other;
      L.record(results, '15. Réglage conservé après rechargement', pageName,
        afterReload.engine === persisted && afterReload.stored === persisted ? 'OK' : 'ÉCHEC',
        JSON.stringify(afterReload));

      await importLoaded(page);
      await switchTo(page, initial.engine);
      const back = await render(page);
      L.record(results, `15. Retour à ${initial.engine} : re-rendu de la partition courante`, pageName,
        back.hasSvg && (initial.engine === 'scoretk' ? back.scoretkMarks > 0 : back.scoretkMarks === 0) ? 'OK' : 'ÉCHEC',
        `avant ${switched.pages}, après ${back.pages}, rendu ${JSON.stringify(back)}`);
    }

    const relevant = L.summarize(errors);
    L.record(results, '15. Erreurs JS (moteur de rendu)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '15. Moteur de rendu', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const results = [];
  if (!fs.existsSync(XML)) {
    L.record(results, '15. Moteur de rendu', '-', 'SAUTÉ', `fichier de test absent : ${XML}`);
  } else {
    const { server, url } = await L.startServer();
    const browser = await L.launch();
    try {
      for (const pageName of PAGES) await runPage(browser, url, pageName, results);
    } catch (e) {
      console.log('ERREUR GÉNÉRALE', e.stack);
    }
    console.log('\n=== RÉSUMÉ S15 ===');
    console.log(JSON.stringify(results, null, 1));
    await browser.close();
    server.close();
  }
})();
