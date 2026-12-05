// Scénario 21 — taille du texte sous Verovio : les accords (harmonies) et les
// autres indications écrites (paroles de direction, tempo) suivent le même
// facteur que les paroles chantées quand on change « Taille du texte ».
// Le moteur est forcé ici : le scénario équivalent sous scoretk est couvert
// par s3-settings.js.
process.env.CANTUS_TEST_ENGINE = 'verovio';
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const FIXTURE = path.join(__dirname, 'fixtures', 'accords-taille.xml');

async function setTextSize(page, value) {
  await L.openSettings(page);
  await page.$eval('#text-size-range', (el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await L.closeSettings(page);
}

async function waitNewSvg(page, timeout = 120000) {
  await page.waitForFunction(() => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
    null, { timeout, polling: 200 });
  await page.waitForSelector('#page-current .scroll-page svg', { timeout });
  await page.waitForTimeout(500);
}

// Tailles de police des indications écrites dans le SVG Verovio : Verovio
// écrit la taille sur le tspan intérieur des groupes g.harm / g.dir / g.tempo.
async function textMetrics(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return null;
    const size = (selector) => {
      const el = svg.querySelector(selector);
      return el ? parseFloat(el.getAttribute('font-size')) || 0 : 0;
    };
    // Les cinq premières lignes d'une portée Verovio sont ses <path> sans
    // classe : l'écart entre la première et la dernière donne sa hauteur.
    const staff = svg.querySelector('g.staff');
    const lines = staff ? [...staff.children].filter((el) => el.tagName === 'path').slice(0, 5) : [];
    const tops = lines.map((line) => line.getBoundingClientRect().top);
    return {
      harm: size('g.harm tspan[font-size]'),
      dir: size('g.dir tspan[font-size]'),
      // Le glyphe métronomique (tspan[font-family]) est une police de musique :
      // seule la partie textuelle « = 90 » est une indication écrite.
      tempo: size('g.tempo tspan[font-size]:not([font-family])'),
      tempoGlyph: size('g.tempo tspan[font-size][font-family]'),
      staffHeight: tops.length >= 2
        ? Math.round((Math.max(...tops) - Math.min(...tops)) * 100) / 100 : 0,
    };
  });
}

async function run(browser, url, pageName, results) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 900 } });
  await L.forceLanguage(ctx);
  const { page, errors } = await L.newPage(browser, url, { pageName, context: ctx });
  try {
    await L.waitReady(page);
    const engine = await page.evaluate(() => window.__musicaRenderEngineState?.().engine);
    L.record(results, '21. Moteur Verovio forcé', pageName, engine === 'verovio' ? 'OK' : 'ÉCHEC',
      `moteur ${engine}`);

    await L.importFile(page, FIXTURE);
    await L.waitFirstSvg(page, 90000);
    await L.waitBackgroundLoaded(page, 90000);
    await page.waitForTimeout(500);
    const m100 = await textMetrics(page);
    if (!m100 || !m100.harm || !m100.dir) {
      throw new Error('accord ou indication écrite introuvable dans le SVG Verovio : ' + JSON.stringify(m100));
    }

    await L.markSvg(page);
    await setTextSize(page, 150);
    await waitNewSvg(page, 90000);
    await L.waitBackgroundLoaded(page, 90000);
    const m150 = await textMetrics(page);
    if (!m150 || !m150.harm || !m150.dir) {
      throw new Error('accord ou indication écrite introuvable à 150 % : ' + JSON.stringify(m150));
    }

    const ratio = (a, b) => Math.round((b / a) * 1000) / 1000;
    const rh = ratio(m100.harm, m150.harm);
    const rd = ratio(m100.dir, m150.dir);
    const rt = m100.tempo && m150.tempo ? ratio(m100.tempo, m150.tempo) : null;
    const staffSame = Math.abs(m150.staffHeight - m100.staffHeight) <= 2;
    L.record(results, '21. Taille du texte 150 % : accords ×1,5 sous Verovio', pageName,
      rh >= 1.45 && rh <= 1.55 && staffSame ? 'OK' : 'ÉCHEC',
      `accord ${m100.harm} → ${m150.harm} px (×${rh}), portée ${m100.staffHeight} → ${m150.staffHeight} px`);
    L.record(results, '21. Taille du texte 150 % : indications écrites ×1,5 sous Verovio', pageName,
      rd >= 1.45 && rd <= 1.55 && rt >= 1.45 && rt <= 1.55 ? 'OK' : 'ÉCHEC',
      `direction ${m100.dir} → ${m150.dir} px (×${rd}), tempo ${m100.tempo} → ${m150.tempo} px ` +
      `(×${rt ?? '—'}), glyphe métronomique ${m100.tempoGlyph} → ${m150.tempoGlyph} px (police de musique)`);

    // Retour à 100 % : le rendu initial doit être servi, sans taille figée.
    await L.markSvg(page);
    await setTextSize(page, 100);
    await waitNewSvg(page, 90000);
    await L.waitBackgroundLoaded(page, 90000);
    const back = await textMetrics(page);
    L.record(results, '21. Taille du texte : retour à 100 % sous Verovio', pageName,
      Math.abs(back.harm - m100.harm) <= 1 && Math.abs(back.dir - m100.dir) <= 1 &&
      Math.abs(back.staffHeight - m100.staffHeight) <= 2 ? 'OK' : 'ÉCHEC',
      `accord ${back.harm} (initial ${m100.harm}), direction ${back.dir} (initial ${m100.dir}), ` +
      `portée ${back.staffHeight} (initiale ${m100.staffHeight})`);

    const relevant = L.summarize(errors);
    L.record(results, '21. Erreurs JS (taille du texte Verovio)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '21. Taille du texte Verovio', pageName, 'ÉCHEC', 'exception du test : ' + e.message);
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
  console.log('\n=== RÉSUMÉ S21 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
