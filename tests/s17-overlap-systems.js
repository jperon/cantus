// Scénario 17 — recouvrement en systèmes (nombre de systèmes).
// Sur une partition verticale à plusieurs systèmes par écran (Bach), après un
// tap droit avec n = 1, le haut du dernier système entièrement visible avant le
// tap doit se retrouver en haut de l'écran (tolérance SYSTEM_TOLERANCE).
// Le pourcentage est réglé à 50 % pour vérifier que le recouvrement en systèmes
// l'emporte quand il s'applique.
const L = require('./lib');

const PAGES = ['index.html', 'spa.html'];
const VIEWPORT = { width: 500, height: 900 };
const ZOOM = 30;
const SYSTEM_TOLERANCE = 10;

async function openVertical(browser, url, pageName) {
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  await L.forceLanguage(ctx);
  // Mise en page verticale et zoom fixés avant le démarrage : la géométrie du
  // rendu doit contenir plusieurs systèmes par écran dès le premier affichage.
  await ctx.addInitScript(({ zoom }) => {
    try {
      const settings = JSON.parse(localStorage.getItem('musica-settings') || '{}');
      Object.assign(settings, {
        layout: 'vertical', zoom, scrollUnit: 'page', overlap: 0, overlapSystems: 0,
      });
      localStorage.setItem('musica-settings', JSON.stringify(settings));
    } catch (e) { /* stockage absent */ }
  }, { zoom: ZOOM });
  return L.newPage(browser, url, { pageName, context: ctx, viewport: VIEWPORT });
}

// Systèmes en coordonnées de défilement (comme lib.scrollState), avec leur bas.
async function geometry(page) {
  return page.evaluate(() => {
    const slot = document.getElementById('page-current');
    const scrollTop = slot.scrollTop;
    const base = slot.getBoundingClientRect().top - scrollTop;
    return {
      mode: document.querySelector('#page-current .scroll-wrapper')?.classList.contains('vertical')
        ? 'vertical' : 'horizontal',
      scrollTop,
      height: slot.clientHeight,
      scrollHeight: slot.scrollHeight,
      systems: [...slot.querySelectorAll('.scroll-page svg g.system')].map((g) => {
        const rect = g.getBoundingClientRect();
        return { top: rect.top - base, bottom: rect.bottom - base };
      }),
    };
  });
}

async function run(browser, url, pageName, results) {
  const { ctx, page, errors } = await openVertical(browser, url, pageName);
  try {
    await L.waitReady(page);
    await L.importFile(page, L.FILES.bachXml);
    await L.waitFirstSvg(page, 180000);
    await L.waitBackgroundLoaded(page, 300000);
    await page.waitForTimeout(800);

    const initial = await geometry(page);
    // Premier système à partir duquel deux systèmes tiennent entièrement dans
    // l'écran (le premier système de Bach, très haut, ne tient pas seul).
    let startTop = null;
    for (let i = 0; i < initial.systems.length && startTop == null; i += 1) {
      const base = initial.systems[i].top;
      const fitting = initial.systems
        .slice(i)
        .filter((system) => system.bottom - base <= initial.height - 4);
      if (fitting.length >= 2) startTop = base;
    }
    L.record(results, '17. Recouvrement en systèmes : position à deux systèmes visibles', pageName,
      initial.mode === 'vertical' && startTop != null ? 'OK' : 'ÉCHEC',
      `mode ${initial.mode}, ${initial.systems.length} système(s), départ ${startTop == null ? 'introuvable' : startTop.toFixed(1)}`);
    if (startTop == null) return;

    await page.evaluate((top) => { document.getElementById('page-current').scrollTop = top; }, startTop);
    await page.waitForTimeout(400);

    const before = await geometry(page);
    const fullyVisible = before.systems.filter((system) =>
      system.top >= before.scrollTop - 1 &&
      system.bottom <= before.scrollTop + before.height + 1);
    const lastVisible = fullyVisible[fullyVisible.length - 1];
    L.record(results, '17. Recouvrement en systèmes : au moins deux systèmes entièrement visibles', pageName,
      fullyVisible.length >= 2 && lastVisible ? 'OK' : 'ÉCHEC',
      `${fullyVisible.length} système(s) entièrement visible(s), dernier haut ${lastVisible ? lastVisible.top.toFixed(1) : '—'}`);
    if (!lastVisible) return;

    await L.openSettings(page);
    const ui = await page.evaluate(() => ({
      disabled: document.getElementById('overlap-systems-select').disabled,
      rowHidden: document.getElementById('overlap-systems-row').classList.contains('hidden'),
      hintHidden: document.getElementById('overlap-systems-hint').classList.contains('hidden'),
    }));
    L.record(results, '17. Recouvrement en systèmes : ligne active sur une partition verticale', pageName,
      !ui.disabled && !ui.rowHidden && ui.hintHidden ? 'OK' : 'ÉCHEC',
      `désactivée ${ui.disabled}, masquée ${ui.rowHidden}, indication masquée ${ui.hintHidden}`);

    // Pourcentage et recouvrement en systèmes réglés ensemble : le second doit
    // l'emporter quand il s'applique.
    await page.click('.scroll-unit-btn[data-unit=page]');
    await page.selectOption('#overlap-select', '50');
    await page.selectOption('#overlap-systems-select', '1');
    await L.closeSettings(page);

    await L.tap(page, 'right');
    await page.waitForTimeout(900);
    const after = await geometry(page);
    const delta = Math.abs(after.scrollTop - lastVisible.top);
    L.record(results, '17. Tap droit, n=1 : le dernier système entièrement visible vient en haut', pageName,
      delta <= SYSTEM_TOLERANCE ? 'OK' : 'ÉCHEC',
      `haut attendu ${lastVisible.top.toFixed(1)}, obtenu ${after.scrollTop.toFixed(1)}, écart ${delta.toFixed(1)} px`);

    const relevant = L.summarize(errors);
    L.record(results, '6. Erreurs JS (recouvrement en systèmes)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '17. Recouvrement en systèmes', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const { server, url } = await L.startServer();
  const browser = await L.launch();
  const results = [];
  try {
    for (const pageName of PAGES) {
      await run(browser, url, pageName, results);
    }
  } catch (e) {
    console.log('ERREUR GÉNÉRALE', e.stack);
  }
  console.log('\n=== RÉSUMÉ S17 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
