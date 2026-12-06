// Scénario 29 — choix du \score d'un fichier LilyPond à plusieurs partitions
// gravables (structure réduite d'Encantada : PianoStaff + \midi dans un
// premier \book, ChordNames + Staff dans un second). Vérifie le dialogue, la
// recommandation présélectionnée et signalée, l'absence de dialogue avec un
// seul candidat, l'application du choix (gravure, conversions, audio), la
// mémorisation après réouverture et la commande de rechoix du menu.
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const LY = path.join(__dirname, 'fixtures', 'ly-scores-encantada.ly');
const SIMPLE = path.join(__dirname, 'fixtures', 'petit-essai.ly');
const NAME = 'ly-scores-encantada.ly';

async function dialog(page) {
  return page.evaluate(() => {
    const overlay = document.getElementById('ly-score-overlay');
    return {
      open: !overlay.classList.contains('hidden'),
      title: document.getElementById('ly-score-title').textContent,
      options: Array.from(document.querySelectorAll('#ly-score-list .ly-score-option')).map((option) => ({
        value: Number(option.querySelector('input').value),
        checked: option.querySelector('input').checked,
        text: option.querySelector('.ly-score-option-text').textContent,
        badge: option.querySelector('.ly-score-badge')?.textContent || null,
      })),
      state: window.__musicaLyScoreState(),
    };
  });
}

async function loaded(page) {
  return page.evaluate(() => {
    const state = window.__musicaLyScoreState();
    const svg = document.querySelector('#page-current svg');
    return {
      choices: state.choices,
      loaded: state.loaded,
      svg: svg ? svg.outerHTML : '',
      pitches: window.__musicaAudio.getNotes().map((note) => note.pitch).slice(0, 8),
      menuVisible: !document.getElementById('menu-ly-score').hidden &&
        !document.getElementById('menu-ly-score').classList.contains('hidden'),
    };
  });
}

async function waitDialog(page) {
  await page.waitForSelector('#ly-score-overlay:not(.hidden)', { timeout: 30000 });
  return dialog(page);
}

async function rechoose(page) {
  await page.click('#btn-menu');
  await page.click('#menu-ly-score');
  return waitDialog(page);
}

async function choose(page, index) {
  await page.click(`#ly-score-list .ly-score-option input[value="${index}"]`);
  await page.click('#ly-score-confirm');
  await page.waitForFunction(() =>
    document.getElementById('ly-score-overlay').classList.contains('hidden'), null, { timeout: 10000 });
  await L.waitFirstSvg(page, 120000);
  await L.waitBackgroundLoaded(page, 180000);
  await page.waitForTimeout(700);
  return loaded(page);
}

async function openLibrary(page) {
  await page.waitForTimeout(300);
  const visible = await page.evaluate(() =>
    !document.getElementById('library-overlay').classList.contains('hidden'));
  if (!visible) await page.evaluate(() => document.getElementById('btn-library').click());
  await page.waitForFunction(() =>
    !document.getElementById('library-overlay').classList.contains('hidden'), null, { timeout: 10000 });
  await page.waitForSelector('#library-list .library-item:nth-child(1) .library-item-info', { state: 'visible' });
}

async function runPage(browser, url, pageName, results) {
  const { page, ctx, errors } = await L.newPage(browser, url, { pageName });
  try {
    await L.waitReady(page);
    await L.importFile(page, LY);

    // A. Le dialogue n'apparaît que s'il y a plusieurs candidats gravables ;
    // les \score \midi seuls sont absents de la liste, le recommandé est
    // coché et signalé.
    const firstDialog = await waitDialog(page);
    const labels = firstDialog.options.map((option) => option.text).join(' | ');
    L.record(results, '29. Dialogue LilyPond : deux partitions gravables, recommandation présélectionnée', pageName,
      firstDialog.open && firstDialog.options.length === 2 &&
      firstDialog.options[0].value === 0 && firstDialog.options[0].checked &&
      firstDialog.options[0].badge && !firstDialog.options[1].badge &&
      firstDialog.options[1].value === 2 && !firstDialog.options[1].checked ? 'OK' : 'ÉCHEC',
      JSON.stringify(firstDialog.options));
    L.record(results, '29. Libellés lisibles : titre, livre, portées, groupes et drapeaux', pageName,
      /Encantada/.test(labels) && /Livre 1/.test(labels) && /Livre 2/.test(labels) &&
      /PianoStaff/.test(labels) && /ChordNames/.test(labels) &&
      /portées/.test(labels) && /transposition/.test(labels) ? 'OK' : 'ÉCHEC', labels);

    // B. Choisir la seconde partition : gravure, MEI/MusicXML et audio
    // reçoivent le même index, et le rendu change effectivement.
    await page.click('#ly-score-confirm');
    await L.waitFirstSvg(page, 120000);
    await L.waitBackgroundLoaded(page, 180000);
    await page.waitForTimeout(700);
    const recommended = await loaded(page);
    await rechoose(page);
    const chosen = await choose(page, 2);
    const converted = chosen.loaded.filter((entry) => Number.isFinite(entry.lyScore));
    L.record(results, '29. Choix appliqué à la gravure, aux conversions et à l’audio', pageName,
      chosen.choices[NAME] === 2 && converted.length > 0 &&
      converted.every((entry) => entry.lyScore === 2 && entry.mei && entry.xml) &&
      recommended.loaded.some((entry, i) =>
        entry.meiLength !== chosen.loaded[i]?.meiLength &&
        entry.xmlLength !== chosen.loaded[i]?.xmlLength) &&
      recommended.svg !== chosen.svg &&
      JSON.stringify(recommended.pitches) !== JSON.stringify(chosen.pitches) ? 'OK' : 'ÉCHEC',
      JSON.stringify({
        choices: chosen.choices, loaded: converted,
        svg: [recommended.svg.length, chosen.svg.length],
        pitches: [recommended.pitches, chosen.pitches],
      }));
    L.record(results, '29. Commande de rechoix disponible au menu', pageName,
      chosen.menuVisible ? 'OK' : 'ÉCHEC', JSON.stringify({menuVisible: chosen.menuVisible}));

    // C. Réouverture depuis la bibliothèque : aucun dialogue, même rendu.
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await L.waitReady(page);
    await openLibrary(page);
    await page.click('#library-list .library-item:nth-child(1) .library-item-info');
    await L.waitFirstSvg(page, 120000);
    await L.waitBackgroundLoaded(page, 180000);
    await page.waitForTimeout(700);
    const reopened = await loaded(page);
    const reopenedDialog = await dialog(page);
    L.record(results, '29. Choix mémorisé par fichier : réouverture sans dialogue', pageName,
      !reopenedDialog.open && reopened.choices[NAME] === 2 &&
      reopened.svg === chosen.svg &&
      JSON.stringify(reopened.pitches) === JSON.stringify(chosen.pitches) ? 'OK' : 'ÉCHEC',
      JSON.stringify({dialog: reopenedDialog.open, choices: reopened.choices, svgEqual: reopened.svg === chosen.svg}));

    // D. Le menu permet de revenir à la recommandation, déjà présélectionnée
    // dans le dialogue de rechoix.
    const rechooseDialog = await rechoose(page);
    L.record(results, '29. Rechoix : le choix courant est présélectionné', pageName,
      rechooseDialog.open && rechooseDialog.options.length === 2 &&
      rechooseDialog.options.find((option) => option.value === 2)?.checked === true &&
      rechooseDialog.options.find((option) => option.value === 0)?.checked === false ? 'OK' : 'ÉCHEC',
      JSON.stringify(rechooseDialog.options));
    const back = await choose(page, 0);
    L.record(results, '29. Retour à la recommandation : rendu et audio suivent le nouveau choix', pageName,
      back.choices[NAME] === 0 && back.svg === recommended.svg &&
      JSON.stringify(back.pitches) === JSON.stringify(recommended.pitches) &&
      back.loaded.every((entry) => entry.lyScore === 0 || !isFinite(entry.lyScore)) ? 'OK' : 'ÉCHEC',
      JSON.stringify({choices: back.choices, svgEqual: back.svg === recommended.svg}));

    // E. Un fichier LilyPond à un seul candidat gravable ne questionne pas.
    await L.importFile(page, SIMPLE);
    await L.waitFirstSvg(page, 120000);
    await page.waitForTimeout(500);
    const simpleDialog = await dialog(page);
    L.record(results, '29. Un seul candidat gravable : aucun dialogue', pageName,
      !simpleDialog.open ? 'OK' : 'ÉCHEC', JSON.stringify({open: simpleDialog.open}));

    const relevant = L.summarize(errors);
    L.record(results, '29. Erreurs JS (choix de partition LilyPond)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '29. Scénario choix de partition LilyPond', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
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
  console.log('\n=== RÉSUMÉ S29 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
