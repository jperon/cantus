// Scénario 26 — paroles sur portée réduite : avec le moteur scoretk, les
// syllabes d'une portée à 60 % gardent la même avancée entre lettres qu'à
// 100 % alors que leur glyphe rétrécit, ce qui affiche « M a g n i f i c a t ».
// MuseScore réduit au contraire la police *et* ses avancées : dom/textbase.cpp
// (`TextFragment::calculatedFontSize`) multiplie par spatiumScaling, et
// dom/staff.cpp (`Staff::spatium`) par staffMag.
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const SCORE = path.join(process.env.CANTUS_TEST_DATA ||
  path.join(require('os').homedir(), '.local/share/cantus/test-data'),
  'magnificat-bach', '01- Magnificat.mscz');

async function waitNewSvg(page, timeout = 180000) {
  await page.waitForFunction(() => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
    null, { timeout, polling: 200 });
  await page.waitForSelector('#page-current .scroll-page svg', { timeout });
  await page.waitForTimeout(900);
}

// Avance moyenne entre glyphes successifs, divisée par la hauteur du glyphe :
// ce rapport ne dépend ni du zoom ni de la taille de la portée quand le texte
// est gravé correctement. scoretk grave désormais un <text class="Lyrics"> par
// glyphe : sa position vient de l'attribut x et sa hauteur d'encre de getBBox(),
// exprimée dans les mêmes unités utilisateur que x (contrairement à la boîte
// DOM, arrondie au pixel et mise à l'échelle par le navigateur).
function lyricMetrics() {
  const svgs = [...document.querySelectorAll('#page-current .scroll-page svg')];
  if (!svgs.length) return null;
  const byStaff = {};
  for (const svg of svgs) for (const staff of svg.querySelectorAll('g.staff')) {
    const index = staff.getAttribute('data-staff');
    if (index === null) continue;
    const entry = byStaff[index] || (byStaff[index] = { ratios: [], staffHeight: 0 });
    for (const group of staff.querySelectorAll('g.lyric')) {
      const glyphs = [...group.querySelectorAll('text.Lyrics')].map((t) => ({
        x: parseFloat(t.getAttribute('x')),
        h: t.getBBox().height,
      })).filter((g) => Number.isFinite(g.x) && g.h > 0).sort((a, b) => a.x - b.x);
      // Deux glyphes suffisent à mesurer une avance ; les syllabes gravées en
      // texte n'ont qu'une boîte par lettre, contre plusieurs contours auparavant.
      if (glyphs.length < 2) continue;
      const advance = (glyphs[glyphs.length - 1].x - glyphs[0].x) / (glyphs.length - 1);
      const heights = glyphs.map((g) => g.h).sort((a, b) => a - b);
      const height = heights[Math.floor(heights.length / 2)];
      entry.ratios.push(advance / height);
    }
    const lines = [...staff.querySelectorAll('rect.StaffLines')].map((r) => {
      const box = r.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    });
    if (lines.length >= 2) {
      entry.staffHeight = Math.max(
        entry.staffHeight,
        Math.max(...lines.map((l) => l.bottom)) - Math.min(...lines.map((l) => l.top))
      );
    }
  }
  return Object.fromEntries(Object.entries(byStaff).map(([index, entry]) => {
    const ratios = entry.ratios.sort((a, b) => a - b);
    return [index, {
      count: ratios.length,
      ratio: ratios.length ? ratios[Math.floor(ratios.length / 2)] : null,
      staffHeight: entry.staffHeight,
    }];
  }));
}

async function setSizes(page, size, tenorIndex) {
  await L.markSvg(page);
  await L.openSettings(page);
  const rows = await L.partRows(page);
  for (let i = 0; i < rows.length; i++) {
    const expanded = await page.$eval(`#parts-list .part-expand >> nth=${i}`,
      (el) => el.getAttribute('aria-expanded') === 'true');
    if (!expanded) await page.click(`#parts-list .part-expand >> nth=${i}`);
    await page.selectOption(`#parts-list select.part-size >> nth=${i}`,
      String(i === tenorIndex ? 100 : size));
  }
  await L.closeSettings(page);
  await waitNewSvg(page);
  await L.waitBackgroundLoaded(page);
}

async function run(browser, url, pageName, results) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  await L.forceLanguage(ctx);
  const { page, errors } = await L.newPage(browser, url, { pageName, context: ctx });
  try {
    await L.waitReady(page);
    await L.importFile(page, SCORE);
    await L.waitFirstSvg(page, 300000);
    await L.waitBackgroundLoaded(page, 300000);
    await L.openSettings(page);
    const rows = await L.partRows(page);
    await L.closeSettings(page);
    const tenor = rows.findIndex((r) => /^(T|tenor|ténor)$/i.test((r.name || '').trim()));
    L.record(results, '26. Magnificat : voix S1 (réduite) et T (100 %) repérées', pageName,
      rows.length === 5 && tenor === 3 ? 'OK' : 'ÉCHEC',
      `voix ${rows.map((r) => r.name).join(', ')}, ténor ${tenor}`);

    await setSizes(page, 60, tenor);
    const m = await page.evaluate(lyricMetrics);
    const small = m['0'];
    const full = m[String(tenor)];
    if (!small || !full || !small.count || !full.count) {
      throw new Error(`syllabes introuvables : ${JSON.stringify(m)}`);
    }
    const sizeRatio = small.staffHeight / full.staffHeight;
    L.record(results, '26. Taille 60 % : la portée S1 est bien plus petite que le ténor', pageName,
      sizeRatio > 0.5 && sizeRatio < 0.7 ? 'OK' : 'ÉCHEC',
      `portée S1 ${small.staffHeight.toFixed(1)} px / ténor ${full.staffHeight.toFixed(1)} px ` +
      `(×${sizeRatio.toFixed(2)})`);
    L.record(results, '26. Paroles à 60 % : même rapport avance/hauteur qu’à 100 %', pageName,
      Math.abs(small.ratio / full.ratio - 1) <= 0.2 ? 'OK' : 'ÉCHEC',
      `${small.count} syllabes S1, ${full.count} au ténor ; avance/hauteur ` +
      `${small.ratio.toFixed(2)} vs ${full.ratio.toFixed(2)} ` +
      `(×${(small.ratio / full.ratio).toFixed(2)})`);
    const relevant = L.summarize(errors);
    L.record(results, '26. Erreurs JS (paroles à taille réduite)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '26. Paroles sur portée réduite', pageName, 'ÉCHEC',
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
  console.log('\n=== RÉSUMÉ S26 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
