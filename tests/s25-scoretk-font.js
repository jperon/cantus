// Scénario 25 — police du texte sous scoretk : les paroles et les indications
// écrites sont gravées avec Edwin (police OFL embarquée), pas avec une police
// de repli du navigateur ni avec des contours sans famille déclarée.
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const LYRICS = path.join(__dirname, 'fixtures', 'paroles.xml');
const MARKS = path.join(__dirname, 'fixtures', 'accords-taille.xml');

async function fontState(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return null;
    const runs = [...svg.querySelectorAll('text')].map((el) => ({
      kind: el.getAttribute('class'),
      family: el.getAttribute('font-family'),
      computed: getComputedStyle(el).fontFamily,
      weight: el.getAttribute('font-weight'),
      size: parseFloat(el.getAttribute('font-size')),
      text: el.textContent,
    }));
    const kinds = {};
    for (const run of runs) kinds[run.kind] = (kinds[run.kind] || 0) + 1;
    return {
      kinds,
      runs: runs.slice(0, 6),
      faces: [...document.fonts]
        .filter((face) => face.family === 'Edwin')
        .map((face) => ({ weight: face.weight, status: face.status })),
      // Le glyphe métronomique d'un tempo reste un path SMuFL : seules les
      // indications écrites doivent être passées en <text>.
      outlinePaths: svg.querySelectorAll('path.Lyrics, path.Harmony, path.StaffText, path.Text, path.RehearsalMark, path.Marker').length,
    };
  });
}

async function run(browser, url, pageName, results) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  await L.forceLanguage(ctx);
  const { page, errors } = await L.newPage(browser, url, { pageName, context: ctx });
  try {
    await L.waitReady(page);
    const engine = await page.evaluate(() => window.__musicaRenderEngineState?.().engine);
    L.record(results, '25. Moteur scoretk actif', pageName,
      engine === 'scoretk' ? 'OK' : 'ÉCHEC', `moteur ${engine}`);

    await L.importFile(page, LYRICS);
    await L.waitFirstSvg(page, 90000);
    await L.waitBackgroundLoaded(page, 90000);
    await page.waitForTimeout(300);
    const lyrics = await fontState(page);
    if (!lyrics) throw new Error('SVG scoretk absent après import des paroles');
    L.record(results, '25. Paroles gravées en texte Edwin', pageName,
      (lyrics.kinds.Lyrics || 0) > 0 &&
      lyrics.runs.filter((run) => run.kind === 'Lyrics')
        .every((run) => run.family === 'Edwin') &&
      lyrics.outlinePaths === 0 ? 'OK' : 'ÉCHEC',
      `textes ${JSON.stringify(lyrics.kinds)}, contours ${lyrics.outlinePaths}, ` +
      `exemples ${JSON.stringify(lyrics.runs.slice(0, 3))}`);

    await L.importFile(page, MARKS);
    await L.waitFirstSvg(page, 90000);
    await L.waitBackgroundLoaded(page, 90000);
    await page.waitForTimeout(300);
    const marks = await fontState(page);
    if (!marks) throw new Error('SVG scoretk absent après import des annotations');
    const annotationKinds = ['Tempo', 'Harmony', 'StaffText', 'Text', 'RehearsalMark', 'Marker'];
    const annotations = annotationKinds.reduce((sum, kind) => sum + (marks.kinds[kind] || 0), 0);
    L.record(results, '25. Annotations gravées dans la même police Edwin', pageName,
      annotations > 0 &&
      marks.runs.filter((run) => annotationKinds.includes(run.kind))
        .every((run) => run.family === 'Edwin') &&
      marks.outlinePaths === 0 ? 'OK' : 'ÉCHEC',
      `annotations ${annotations}, textes ${JSON.stringify(marks.kinds)}`);

    const faces = marks.faces;
    L.record(results, '25. Police Edwin embarquée et chargée dans le navigateur', pageName,
      faces.some((face) => face.weight === '400' && face.status === 'loaded') &&
      faces.some((face) => face.weight === '700' && face.status === 'loaded') ? 'OK' : 'ÉCHEC',
      `faces ${JSON.stringify(faces)}`);
    const relevant = L.summarize(errors);
    L.record(results, '25. Erreurs JS (police scoretk)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '25. Police du texte scoretk', pageName, 'ÉCHEC',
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
