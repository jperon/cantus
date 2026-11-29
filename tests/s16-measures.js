// Scénario 16 — indicateur et saut en mesures (numérotation globale ou par
// mouvement). Fixture à trois mouvements de deux mesures chacun : les deux
// modes et les deux sens (page -> mesure, mesure -> page) sont vérifiables.
const path = require('path');
const fs = require('fs');
const L = require('./lib');

const XML = path.join(__dirname, 'fixtures', 'movements.xml');
const PAGES = ['index.html', 'spa.html'];

async function state(page) {
  return page.evaluate(() => {
    const el = document.getElementById('page-number');
    const movements = (window.movements || []).map((m) => ({
      pageCount: m.pageCount || 0,
      measures: Array.isArray(m.pageByWrittenIndex) ? m.pageByWrittenIndex.length : null,
      indexed: Array.isArray(m.pageByMeasure) ? m.pageByMeasure.length : null,
    }));
    const mode = (() => {
      try {
        return JSON.parse(localStorage.getItem('musica-settings') || '{}').measureNumbering || 'global';
      } catch {
        return null;
      }
    })();
    const page = window.displayedPage();
    const descriptor = window.__musicaMesures.locateMeasure(window.movements, page, mode);
    return {
      text: el?.textContent || '',
      page: Number(el?.dataset.page),
      pageCount: Number(el?.dataset.pageCount),
      measure: Number(el?.dataset.measure),
      measureTotal: Number(el?.dataset.measureCount),
      movementIndex: window.getCurrentMovementIndex(),
      mode,
      descriptor,
      movements,
    };
  });
}

async function boxState(page) {
  return page.evaluate(() => {
    const style = (selector) => {
      const el = document.querySelector(selector);
      return el ? getComputedStyle(el) : null;
    };
    const globalBtn = document.querySelector('.measure-mode-btn[data-mode="global"]');
    const movementBtn = document.querySelector('.measure-mode-btn[data-mode="movement"]');
    return {
      title: document.getElementById('page-jump-title')?.textContent,
      value: document.getElementById('page-jump-input')?.value,
      max: document.getElementById('page-jump-input')?.max,
      total: document.getElementById('page-jump-total')?.textContent,
      modeButtons: document.querySelectorAll('.measure-mode-btn').length,
      modesDisplay: style('#page-jump-modes')?.display,
      movementHidden: document.getElementById('page-jump-movement-row')?.classList.contains('hidden'),
      movementDisplay: style('#page-jump-movement-row')?.display,
      options: document.querySelectorAll('#page-jump-movement option').length,
      selected: document.getElementById('page-jump-movement')?.value,
      movementActive: movementBtn?.classList.contains('active'),
      globalActive: globalBtn?.classList.contains('active'),
      globalPressed: globalBtn?.getAttribute('aria-pressed'),
      movementPressed: movementBtn?.getAttribute('aria-pressed'),
      globalBg: globalBtn ? getComputedStyle(globalBtn).backgroundColor : null,
      movementBg: movementBtn ? getComputedStyle(movementBtn).backgroundColor : null,
    };
  });
}

async function confirmJump(page) {
  await page.click('#page-jump-confirm');
  await page.waitForFunction(() => document.getElementById('page-jump').classList.contains('hidden'),
    null, { timeout: 10000 });
  await page.waitForTimeout(400);
}

async function run(browser, url, pageName, results) {
  const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
  try {
    await L.waitReady(page);
    await L.importFile(page, XML);
    await L.waitFirstSvg(page, 60000);
    await L.waitBackgroundLoaded(page, 60000);
    await page.waitForTimeout(300);

    const first = await state(page);
    const maps = first.movements.map((m) => m.measures);
    L.record(results, '16. Indicateur : numéro de mesure global, pas page', pageName,
      maps.length === 3 && maps.every((n) => n === 2) &&
        first.mode === 'global' && first.text === '1/6' &&
        first.measure === 1 && first.measureTotal === 6 ? 'OK' : 'ÉCHEC',
      `texte « ${first.text} », pages ${first.page}/${first.pageCount}, cartes ${JSON.stringify(maps)}`);

    await page.click('#page-number');
    const box = await boxState(page);
    L.record(results, '16. Boîte « Aller à la mesure » : champ, total, réglage', pageName,
      box.title === 'Aller à la mesure' && box.value === '1' && box.max === '6' &&
        box.modeButtons === 2 && box.globalActive && box.movementHidden ? 'OK' : 'ÉCHEC',
      JSON.stringify(box));

    // Le bouton du mode courant doit se distinguer visuellement de l'autre, et
    // la ligne « Mouvement » ne doit pas rester affichée en mode global.
    L.record(results, '16. Boîte : mode actif distinct, ligne Mouvement masquée', pageName,
      box.globalBg !== box.movementBg && box.globalPressed === 'true' &&
        box.movementPressed === 'false' && box.movementDisplay === 'none' &&
        box.modesDisplay !== 'none' ? 'OK' : 'ÉCHEC',
      `fonds ${box.globalBg} / ${box.movementBg}, aria ${box.globalPressed}/${box.movementPressed}, ` +
      `ligne ${box.movementDisplay}, modes ${box.modesDisplay}`);

    // Mode par mouvement : deux indications, choix du mouvement, réglage
    // mémorisé dans musica-settings.
    await page.click('.measure-mode-btn[data-mode="movement"]');
    const movementMode = await state(page);
    const modeBox = await boxState(page);
    L.record(results, '16. Mode par mouvement : mémorisé et deux indications', pageName,
      movementMode.mode === 'movement' && movementMode.text === 'Mvt 1/3 · 1/2' &&
        movementMode.descriptor.measure === 1 && movementMode.descriptor.total === 2 &&
        modeBox.movementHidden === false && modeBox.options === 3 &&
        modeBox.selected === '0' && modeBox.movementActive ? 'OK' : 'ÉCHEC',
      `texte « ${movementMode.text} », ${JSON.stringify(modeBox)}`);

    L.record(results, '16. Boîte : le mode par mouvement devient le bouton actif', pageName,
      modeBox.movementBg !== modeBox.globalBg && modeBox.movementPressed === 'true' &&
        modeBox.globalPressed === 'false' && modeBox.movementDisplay !== 'none' ? 'OK' : 'ÉCHEC',
      `fonds ${modeBox.globalBg} / ${modeBox.movementBg}, aria ${modeBox.globalPressed}/${modeBox.movementPressed}, ` +
      `ligne ${modeBox.movementDisplay}`);

    // Mesure 2 du mouvement 2 : elle partage sa page avec la mesure 1, donc
    // l'indicateur affiche la première mesure de la page (1/2), conformément à
    // la règle « première mesure dont la page est la page affichée ».
    await page.selectOption('#page-jump-movement', '1');
    await page.fill('#page-jump-input', '2');
    await confirmJump(page);
    const localJump = await state(page);
    L.record(results, '16. Saut par mouvement : mouvement 2, page de la mesure 2', pageName,
      localJump.mode === 'movement' && localJump.page === 2 && localJump.movementIndex === 1 &&
        localJump.measure === 1 && localJump.text === 'Mvt 2/3 · 1/2' ? 'OK' : 'ÉCHEC',
      JSON.stringify({ page: localJump.page, movementIndex: localJump.movementIndex,
        measure: localJump.measure, text: localJump.text }));

    // Retour en global : la mesure 5 est la première du mouvement 3.
    await page.click('#page-number');
    await page.click('.measure-mode-btn[data-mode="global"]');
    const globalAgain = await state(page);
    await page.fill('#page-jump-input', '5');
    await confirmJump(page);
    const globalJump = await state(page);
    L.record(results, '16. Saut global : mesure 5 -> mouvement 3, mesure 1', pageName,
      globalAgain.mode === 'global' && globalAgain.text === '3/6' &&
        globalJump.page === 3 && globalJump.movementIndex === 2 &&
        globalJump.measure === 5 && globalJump.text === '5/6' ? 'OK' : 'ÉCHEC',
      `avant « ${globalAgain.text} », après page ${globalJump.page}, ` +
      `mouvement ${globalJump.movementIndex}, texte « ${globalJump.text} »`);

    const relevant = L.summarize(errors);
    L.record(results, '6. Erreurs JS (mesures)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '16. Indicateur en mesures', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

// Cas réel : Magnificat de Bach (247 mesures écrites, 30 silences multiples
// repliés). La carte compacte du suivi n'a que les 204 mesures gravées ; la
// carte indexée doit rendre le total réel et l'ordinal de la mesure affichée.
async function runBachMxl(browser, url, results) {
  const pageName = 'index.html';
  const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
  try {
    await L.waitReady(page);
    await L.importFile(page, L.FILES.bachMxl);
    await L.waitFirstSvg(page, 120000);
    await L.waitBackgroundLoaded(page, 120000);
    await page.waitForTimeout(300);

    const first = await state(page);
    const indexed = first.movements.map((m) => m.indexed);
    L.record(results, '16. bachMxl : total réel de mesures, pas la carte compacte', pageName,
      first.movements.length === 1 && indexed[0] === 247 &&
        first.measureTotal === 247 && first.text === '1/247' ? 'OK' : 'ÉCHEC',
      `texte « ${first.text} », cartes ${JSON.stringify(first.movements)}`);

    // Un seul mouvement : le choix du mode n'a pas lieu d'être.
    await page.click('#page-number');
    const box = await boxState(page);
    L.record(results, '16. bachMxl : choix du mode masqué (un seul mouvement)', pageName,
      box.modesDisplay === 'none' && box.movementDisplay === 'none' ? 'OK' : 'ÉCHEC',
      `modes ${box.modesDisplay}, ligne ${box.movementDisplay}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('page-jump').classList.contains('hidden'),
      null, { timeout: 10000 });

    // Page 3 : la carte compacte y donnait un indice de mesures gravées, pas
    // l'ordinal écrit de la première mesure du SVG.
    await L.gotoPage(page, 3);
    const info = await page.evaluate(() => {
      const pageDiv = Array.from(document.querySelectorAll('#page-current .scroll-page'))
        .find((d) => parseInt(d.dataset.page, 10) === window.displayedPage());
      const svg = pageDiv?.querySelector('svg') || document.querySelector('#page-current .scroll-page svg');
      const group = svg?.querySelector('g.measure[id]');
      const id = group?.getAttribute('id') || '';
      const match = /-m(\d+)$/.exec(id);
      const el = document.getElementById('page-number');
      const ordinal = match ? Number(match[1]) : null;
      return {
        page: window.displayedPage(),
        id,
        ordinal,
        mapped: ordinal === null ? null : window.movements?.[0]?.pageByMeasure?.[ordinal],
        measure: Number(el?.dataset.measure),
        total: Number(el?.dataset.measureCount),
        text: el?.textContent || '',
      };
    });
    // Le SVG scoretk ne porte pas le numéro imprimé : l'id p0-mN donne
    // l'ordinal écrit, et dans ce fichier le numéro MusicXML vaut ordinal + 1.
    L.record(results, '16. bachMxl : la mesure affichée suit la première mesure de la page', pageName,
      info.page === 3 && info.ordinal !== null && info.measure === info.ordinal + 1 &&
        info.mapped === info.page && info.total === 247 ? 'OK' : 'ÉCHEC',
      JSON.stringify(info));

    const relevant = L.summarize(errors);
    L.record(results, '6. Erreurs JS (bachMxl)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '16. bachMxl : mesures', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const results = [];
  if (!fs.existsSync(XML)) {
    L.record(results, '16. Indicateur en mesures', '-', 'SAUTÉ', `fixture absente : ${XML}`);
  } else {
    const { server, url } = await L.startServer();
    const browser = await L.launch();
    try {
      for (const pageName of PAGES) await run(browser, url, pageName, results);
      if (fs.existsSync(L.FILES.bachMxl)) await runBachMxl(browser, url, results);
      else L.record(results, '16. bachMxl : mesures', '-', 'SAUTÉ',
        `fixture absente : ${L.FILES.bachMxl}`);
    } catch (e) {
      console.log('ERREUR GÉNÉRALE', e.stack);
    }
    console.log('\n=== RÉSUMÉ S16 ===');
    console.log(JSON.stringify(results, null, 1));
    await browser.close();
    server.close();
  }
})();
