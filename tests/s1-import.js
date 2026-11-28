// Scénario 1 — import d'un fichier seul (.xml, .mxl, .mscz, .ly, .abc, .mid),
// navigation, découpage en mouvements, réouverture à la page mémorisée.
const path = require('path');
const L = require('./lib');

const PAGES = ['index.html', 'spa.html'];
const MOVEMENTS = path.join(__dirname, 'fixtures', 'movements.xml');

async function navigate(page) {
  const initial = await L.pageInfo(page);
  let n = 0;
  while (n < 3) {
    await L.pageStep(page, 'right');
    await page.waitForTimeout(900);
    n++;
    const now = await L.pageInfo(page);
    if (now.page !== initial.page) break;
  }
  const afterNext = await L.pageInfo(page);
  const nextChanged = afterNext.page !== initial.page;
  // retour vers la page initiale (le nombre de pas peut différer :
  // en mode vertical l’indicateur saute une page courte)
  for (let i = 0; i < 4; i++) {
    if ((await L.pageInfo(page)).page === initial.page) break;
    await L.pageStep(page, 'left'); await page.waitForTimeout(700);
  }
  const afterBack = await L.pageInfo(page);
  // tap droit (autant de fois que nécessaire), puis tap gauche
  let t = 0;
  while (t < 3) {
    await L.tap(page, 'right');
    await page.waitForTimeout(900);
    t++;
    const now = await L.pageInfo(page);
    if (now.page !== initial.page) break;
  }
  const afterTap = await L.pageInfo(page);
  const tapChanged = afterTap.page !== initial.page;
  for (let i = 0; i < 4; i++) {
    if ((await L.pageInfo(page)).page === initial.page) break;
    await L.tap(page, 'left'); await page.waitForTimeout(700);
  }
  const afterTapBack = await L.pageInfo(page);
  return {
    initial: initial.page, afterNext: afterNext.page, afterBack: afterBack.page,
    afterTap: afterTap.page, afterTapBack: afterTapBack.page,
    nextChanged, tapChanged,
    backRestored: afterBack.page === initial.page,
    tapRestored: afterTapBack.page === initial.page,
  };
}

async function saveLog(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('musica');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('positions')) return resolve([]);
      const all = db.transaction('positions', 'readonly').objectStore('positions').getAll();
      all.onsuccess = () => resolve(all.result);
      all.onerror = () => resolve([]);
    };
    req.onerror = () => resolve([]);
  }));
}

async function reopenFromLibrary(page) {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await L.waitReady(page, 60000);
  await page.waitForTimeout(400);
  await L.openLibraryEntry(page, 0);
  await L.waitFirstSvg(page, 180000);
  await L.waitBackgroundLoaded(page, 300000).catch(() => {});
  await page.waitForTimeout(4000);
  return L.pageInfo(page);
}

async function runPage(browser, url, pageName, results) {
  // --- .xml ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      await L.importFile(page, L.FILES.telemannXml);
      const first = await L.waitFirstSvg(page, 180000);
      const info = await L.pageInfo(page);
      const nav = await navigate(page);
      const ok = first.svgCount > 0 && info.total > 0 && nav.nextChanged && nav.backRestored && nav.tapChanged && nav.tapRestored;
      L.record(results, '1. Import .xml seul (Telemann) : affichage + navigation (fonction et tap)', pageName,
        ok ? 'OK' : 'ÉCHEC',
        ok ? `affiche en ${first.ms} ms, ${info.total} pages, navigation ${nav.initial}→${nav.afterNext}→${nav.afterBack}, tap ${nav.initial}→${nav.afterTap}→${nav.afterTapBack}`
          : JSON.stringify({ first, info, nav }));
      // Avance d'une seule page depuis le début (mode vertical)
      await L.resetScrollTop(page);
      await page.waitForTimeout(300);
      const beforeStep = await L.pageInfo(page);
      await L.pageStep(page, 'right');
      await page.waitForTimeout(1000);
      const afterStep = await L.pageInfo(page);
      L.record(results, '1. Avance d’une page : l’indicateur passe de 1 à 2', pageName,
        afterStep.page === beforeStep.page + 1 ? 'OK' : 'ÉCHEC',
        `page ${beforeStep.page}/${beforeStep.total} → ${afterStep.page}/${afterStep.total} (scrollTop ${afterStep.scrollTop})`);
      // Accessibilité des boutons de navigation à 500 px de large
      const hits = await page.evaluate(() => [...document.querySelectorAll('.nav-btn')].map((b) => {
        const r = b.getBoundingClientRect();
        const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { action: b.dataset.action, ok: el === b || b.contains(el), hit: el?.id || el?.className || el?.tagName };
      }));
      const badHits = hits.filter((h) => !h.ok);
      L.record(results, '1. Boutons de navigation cliquables (viewport 500×900)', pageName,
        badHits.length === 0 ? 'OK' : 'ÉCHEC',
        badHits.length ? badHits.map((h) => `${h.action} recouvert par ${h.hit}`).join(', ') : 'tous accessibles');

      // Accueil : le fichier importé figure dans les récents et s'ouvre.
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
      await L.waitReady(page, 60000);
      await page.waitForTimeout(400);
      await L.openLibrary(page);
      await page.click('#library-close');
      await page.waitForFunction(() => !document.getElementById('import-section').classList.contains('hidden'), null, { timeout: 10000 });
      const recent = await page.$$eval('#recent-list .recent-item', (items) => items.map((b) => ({
        name: b.textContent.trim(), title: b.getAttribute('title'), h: Math.round(b.getBoundingClientRect().height),
      })));
      const recentOk = recent.length === 1 && recent[0].name === 'telemann-sonatas-for-two-recorders' &&
        recent[0].h >= 44 && /^Ouvrir /.test(recent[0].title || '');
      L.record(results, '1. Accueil : fichier récent de la bibliothèque, cible ≥ 44 px', pageName,
        recentOk ? 'OK' : 'ÉCHEC', JSON.stringify(recent));
      await page.click('#recent-list .recent-item');
      const recentFirst = await L.waitFirstSvg(page, 180000);
      L.record(results, '1. Accueil : un fichier récent ouvre la partition', pageName,
        recentFirst.svgCount > 0 ? 'OK' : 'ÉCHEC', `1er SVG en ${recentFirst.ms} ms`);

      // Bibliothèque : « Tout effacer » demande confirmation et vide la base.
      await L.openLibrary(page);
      const beforeClear = await page.evaluate(() => ({
        items: document.querySelectorAll('#library-list .library-item').length,
        clearVisible: !document.getElementById('library-clear-btn').classList.contains('hidden'),
      }));
      await page.click('#library-clear-btn');
      await page.waitForFunction(() => !document.getElementById('clear-overlay').classList.contains('hidden'), null, { timeout: 10000 });
      await page.click('#clear-cancel');
      const afterCancel = await page.evaluate(() => ({
        overlay: !document.getElementById('clear-overlay').classList.contains('hidden'),
        items: document.querySelectorAll('#library-list .library-item').length,
      }));
      await page.click('#library-clear-btn');
      await page.waitForFunction(() => !document.getElementById('clear-overlay').classList.contains('hidden'), null, { timeout: 10000 });
      await page.click('#clear-confirm');
      await page.waitForFunction(() => document.querySelector('#library-list .library-empty'), null, { timeout: 10000 });
      const afterClear = await page.evaluate(() => ({
        empty: !!document.querySelector('#library-list .library-empty'),
        clearHidden: document.getElementById('library-clear-btn').classList.contains('hidden'),
        importHidden: document.getElementById('import-section').classList.contains('hidden'),
      }));
      const dbCount = await page.evaluate(() => new Promise((resolve) => {
        const req = indexedDB.open('musica');
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction('files', 'readonly').objectStore('files').getAll();
          all.onsuccess = () => resolve(all.result.length);
          all.onerror = () => resolve(-1);
        };
        req.onerror = () => resolve(-1);
      }));
      const clearOk = beforeClear.items === 1 && beforeClear.clearVisible &&
        !afterCancel.overlay && afterCancel.items === 1 &&
        afterClear.empty && afterClear.clearHidden && !afterClear.importHidden && dbCount === 0;
      L.record(results, '1. Bibliothèque : « Tout effacer » avec confirmation vide la base', pageName,
        clearOk ? 'OK' : 'ÉCHEC',
        JSON.stringify({ beforeClear, afterCancel, afterClear, dbCount }));

      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Import .xml seul (Telemann)', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- .mxl ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      await L.importFile(page, L.FILES.bachMxl);
      const first = await L.waitFirstSvg(page, 180000);
      const info = await L.pageInfo(page);
      const nav = await navigate(page);
      const ok = first.svgCount > 0 && info.total > 1 && nav.nextChanged && nav.tapChanged;
      L.record(results, '1. Import .mxl seul (Magnificat_Bach.mxl) : affichage + navigation', pageName,
        ok ? 'OK' : 'ÉCHEC',
        ok ? `${info.total} pages, navigation ${nav.initial}→${nav.afterNext}, tap →${nav.afterTap}`
          : JSON.stringify({ first, info, nav }));
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (mxl)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Import .mxl seul (Bach)', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- .mscz + réouverture à la page mémorisée ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      await L.importFile(page, L.FILES.byrdMscz);
      const first = await L.waitFirstSvg(page, 180000);
      await L.waitBackgroundLoaded(page, 180000);
      await page.waitForTimeout(1000);
      const info = await L.pageInfo(page);
      const nav = await navigate(page);
      L.record(results, '1. Import .mscz seul (Byrd) : affichage + navigation', pageName,
        first.svgCount > 0 && nav.nextChanged && nav.tapChanged ? 'OK' : 'ÉCHEC',
        `affiche en ${first.ms} ms, ${info.total} pages, navigation ${nav.initial}→${nav.afterNext}, tap →${nav.afterTap}`);
      // Nom affiché nettoyé (soulignés, « - » isolé), nom stocké inchangé.
      await L.openLibrary(page);
      const byrdNames = (await L.libraryEntries(page)).map((e) => e.name);
      const cleanedOk = byrdNames.includes('Ave Verum Corpus – William Byrd');
      L.record(results, '1. Bibliothèque : nom affiché nettoyé', pageName,
        cleanedOk ? 'OK' : 'ÉCHEC', JSON.stringify(byrdNames));
      await page.click('#library-close');
      // Aller jusqu'à la page 6 (le fichier en a 8) puis mémoriser
      await L.gotoPage(page, 1);
      await L.resetScrollTop(page);
      for (let i = 0; i < 5; i++) { await L.pageStep(page, 'right'); await page.waitForTimeout(700); }
      const before = await L.pageInfo(page);
      await page.waitForTimeout(2500);
      const positions = await saveLog(page);
      const after = await reopenFromLibrary(page);
      const ok = after.page === before.page;
      L.record(results, '1. Réouverture bibliothèque à la page mémorisée (.mscz)', pageName,
        ok ? 'OK' : 'ÉCHEC',
        `avant ${before.page}/${before.total} (scrollTop ${before.scrollTop}), position en base ${JSON.stringify(positions.map((p) => p.page))}, après ${after.page}/${after.total}`);
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (mscz)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Import .mscz seul + réouverture', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- .ly (LilyPond) via scoretk ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      const fixture = path.join(__dirname, 'fixtures', 'petit-essai.ly');
      await L.importFile(page, fixture);
      const first = await L.waitFirstSvg(page, 180000);
      const info = await L.pageInfo(page);
      await L.openLibrary(page);
      const names = (await L.libraryEntries(page)).map((e) => e.name);
      const ok = first.svgCount > 0 && names.includes('petit-essai');
      L.record(results, '1. Import .ly (LilyPond) : affichage + nom sans extension', pageName,
        ok ? 'OK' : 'ÉCHEC',
        ok ? `affiche en ${first.ms} ms, ${info.total} page(s), bibliothèque : ${names.join(', ')}`
          : JSON.stringify({ first, info, names }));
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (ly)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Import .ly (LilyPond)', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- .abc via scoretk ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      const fixture = path.join(__dirname, 'fixtures', 'petit-essai.abc');
      await L.importFile(page, fixture);
      const first = await L.waitFirstSvg(page, 180000);
      const info = await L.pageInfo(page);
      await L.openLibrary(page);
      const names = (await L.libraryEntries(page)).map((e) => e.name);
      const ok = first.svgCount > 0 && names.includes('petit-essai');
      L.record(results, '1. Import .abc : affichage + nom sans extension', pageName,
        ok ? 'OK' : 'ÉCHEC',
        ok ? `affiche en ${first.ms} ms, ${info.total} page(s), bibliothèque : ${names.join(', ')}`
          : JSON.stringify({ first, info, names }));
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (abc)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Import .abc', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- .mid via scoretk : transcription + indication ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      const fixture = path.join(__dirname, 'fixtures', 'petit-essai.mid');
      await L.importFile(page, fixture);
      await page.waitForFunction(() => {
        const el = document.getElementById('transcription-notice');
        return el && el.style.display !== 'none' && /transcri/i.test(el.textContent || '');
      }, null, { timeout: 60000 });
      const first = await L.waitFirstSvg(page, 180000);
      const info = await L.pageInfo(page);
      const notice = await page.evaluate(() => {
        const el = document.getElementById('transcription-notice');
        return el ? { text: el.textContent, visible: el.style.display !== 'none' } : null;
      });
      await L.openLibrary(page);
      const names = (await L.libraryEntries(page)).map((e) => e.name);
      const ok = first.svgCount > 0 && names.includes('petit-essai')
        && notice?.visible && /transcri/i.test(notice.text);
      L.record(results, '1. Import .mid : affichage, nom sans extension, indication de transcription', pageName,
        ok ? 'OK' : 'ÉCHEC',
        ok ? `affiche en ${first.ms} ms, ${info.total} page(s), bibliothèque : ${names.join(', ')}, indication : « ${notice.text} »`
          : JSON.stringify({ first, info, names, notice }));
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (mid)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Import .mid', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- découpage en mouvements (fichier de test à 3 mouvements) ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      const fixture = path.join(__dirname, 'fixtures', 'movements.xml');
      await L.importFile(page, fixture);
      await L.waitFirstSvg(page, 60000);
      await L.waitBackgroundLoaded(page, 60000);
      await page.waitForTimeout(800);
      const info = await L.pageInfo(page);
      const starts = [];
      for (let i = 0; i < 4; i++) {
        const before = await L.pageInfo(page);
        await page.click('.nav-btn[data-action="next-mov"]');
        await page.waitForTimeout(900);
        const after = await L.pageInfo(page);
        if (after.page === before.page) break;
        starts.push(after.page);
      }
      await page.click('.nav-btn[data-action="prev-mov"]');
      await page.waitForTimeout(900);
      const back = await L.pageInfo(page);
      const ok = info.total === 3 && starts.length === 2 && back.page === 2;
      L.record(results, '1. Découpage en mouvements (3 déclarés) + mouvement précédent', pageName,
        ok ? 'OK' : 'ÉCHEC',
        `total ${info.total}, débuts suivants ${starts.join(',')}, après prev-mov ${back.page}`);
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (mouvements)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Découpage en mouvements', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- « Début » après défilement vertical (Telemann, 6 pages verticales) ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      await L.importFile(page, L.FILES.telemannXml);
      await L.waitFirstSvg(page, 120000);
      await L.waitBackgroundLoaded(page, 120000);
      await page.waitForTimeout(800);
      for (let i = 0; i < 2; i++) { await L.pageStep(page, 'right'); await page.waitForTimeout(800); }
      const before = await L.pageInfo(page);
      await L.gotoPage(page, 1);
      await page.waitForTimeout(1200);
      const after = await L.pageInfo(page);
      const ok = after.page === 1;
      L.record(results, '1. Bouton « Début » après défilement vertical', pageName,
        ok ? 'OK' : 'ÉCHEC',
        `avant ${before.page}/${before.total} (scrollTop ${before.scrollTop}), après ${after.page}/${after.total} (scrollTop ${after.scrollTop})`);
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (début)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Bouton « Début »', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- page mémorisée en mode horizontal (Fauré) : témoin du même mécanisme ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      await L.importFile(page, L.FILES.faureMscz);
      await L.waitFirstSvg(page, 180000);
      await L.waitBackgroundLoaded(page, 180000);
      await page.waitForTimeout(1000);
      for (let i = 0; i < 4; i++) { await L.pageStep(page, 'right'); await page.waitForTimeout(700); }
      const before = await L.pageInfo(page);
      await page.waitForTimeout(2500);
      const positions = await saveLog(page);
      const after = await reopenFromLibrary(page);
      const ok = after.page === before.page;
      L.record(results, '1. Réouverture bibliothèque à la page mémorisée (horizontal, Fauré)', pageName,
        ok ? 'OK' : 'ÉCHEC',
        `avant ${before.page}/${before.total}, position en base ${JSON.stringify(positions.map((p) => p.page))}, après ${after.page}/${after.total}`);
      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (horizontal)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Réouverture page mémorisée (horizontal)', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }

  // --- déduplication et ordre d'utilisation de la bibliothèque ---
  {
    const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
    try {
      await L.waitReady(page);
      await L.importFile(page, MOVEMENTS);
      await L.waitFirstSvg(page, 120000);
      await L.importFile(page, MOVEMENTS);
      await L.waitFirstSvg(page, 120000);

      await L.openLibrary(page);
      const entriesAfterTwice = await L.libraryEntries(page);
      const dbCount = await page.evaluate(() => new Promise((resolve) => {
        const req = indexedDB.open('musica');
        req.onsuccess = () => {
          const all = req.result.transaction('files', 'readonly').objectStore('files').getAll();
          all.onsuccess = () => resolve(all.result.length);
          all.onerror = () => resolve(-1);
        };
        req.onerror = () => resolve(-1);
      }));
      const dedupOk = entriesAfterTwice.length === 1 && entriesAfterTwice[0].name === 'movements' && dbCount === 1;
      L.record(results, '1. Bibliothèque : importer deux fois le même fichier ne crée qu’une entrée', pageName,
        dedupOk ? 'OK' : 'ÉCHEC', JSON.stringify({ entriesAfterTwice, dbCount }));

      // La bibliothèque ouverte ne se rafraîchit pas d'elle-même après une
      // écriture directe en base : on la ferme avant d'ajouter la seconde
      // entrée, puis on la rouvre pour voir l'ordre réel.
      await page.click('#library-close');
      // Une autre entrée, ajoutée ensuite, est en tête ; rouvrir la première
      // doit la remettre en tête à son tour.
      await page.evaluate(async () => {
        const data = new TextEncoder().encode('<score-partwise version="3.1"><part-list></part-list></score-partwise>');
        await window.__musicaStorage.saveEntry('Autre partition', [{ name: 'autre.musicxml', data }]);
      });
      const waitTwoEntries = () => page.waitForFunction(
        () => document.querySelectorAll('#library-list .library-item').length === 2,
        null, { timeout: 10000 }
      );
      await L.openLibrary(page);
      await waitTwoEntries();  // rendu asynchrone de la bibliothèque
      const beforeOpen = (await L.libraryEntries(page)).map((e) => e.name);
      await page.click('#library-list .library-item:nth-child(2) .library-item-info');
      await L.waitFirstSvg(page, 120000);
      await L.openLibrary(page);
      await waitTwoEntries();
      const afterOpen = (await L.libraryEntries(page)).map((e) => e.name);
      const orderOk = beforeOpen[0] === 'Autre partition' && afterOpen[0] === 'movements' && afterOpen.length === 2;
      L.record(results, '1. Bibliothèque : rouvrir une ancienne partition la remet en tête', pageName,
        orderOk ? 'OK' : 'ÉCHEC', `avant ${JSON.stringify(beforeOpen)}, après ${JSON.stringify(afterOpen)}`);

      const relevant = L.summarize(errors);
      L.record(results, '6. Erreurs JS (déduplication)', pageName, relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
    } catch (e) {
      L.record(results, '1. Bibliothèque : déduplication', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
    }
    await ctx.close();
  }
}

(async () => {
  const { server, url } = await L.startServer();
  const browser = await L.launch();
  const results = [];
  try {
    for (const pageName of PAGES) await runPage(browser, url, pageName, results);
  } catch (e) {
    console.log('ERREUR GÉNÉRALE', e.stack);
  }
  console.log('\n=== RÉSUMÉ S1 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
