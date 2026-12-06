// Scénario 24 — glyphe d'indication de tempo et « Taille du texte » sous
// Verovio. Le glyphe SMuFL et la partie écrite (« = 90 ») doivent garder le
// même rapport que sous scoretk, à toutes les tailles : c'est la règle
// « Taille du texte » de AGENTS.md, vérifiée ici sur la hauteur réelle des
// tracés (bbox du navigateur), pas seulement sur les attributs SVG.
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const FIXTURE = path.join(__dirname, 'fixtures', 'accords-taille.xml');
const SIZES = [50, 100, 150, 175];

async function setTextSize(page, value) {
  await L.openSettings(page);
  await page.$eval('#text-size-range', (el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await L.closeSettings(page);
  await page.waitForFunction(() => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
    null, { timeout: 120000, polling: 200 });
  await page.waitForSelector('#page-current .scroll-page svg', { timeout: 120000 });
  await L.waitBackgroundLoaded(page, 120000);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
}

// Hauteurs en pixels CSS : scoretk grave la note métronomique en `path.Tempo`
// (glyphe SMuFL) et « = 90 » en `text.Tempo` (Edwin), Verovio en `tspan`
// (police de musique pour le glyphe, police de texte pour « = 90 »).
async function metrics(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return null;
    const height = (el) => el.getBoundingClientRect().height;
    // `getBoundingClientRect()` d'un <text> mesure la boîte de ligne ; pour la
    // référence scoretk on compare la boîte d'encre du glyphe SMuFL à l'em SVG
    // des chiffres (`getBBox`, ramené en pixels CSS par la matrice du SVG).
    const scale = svg.getScreenCTM()?.a || 1;
    const inkHeight = (el) => el ? el.getBBox().height * scale : 0;
    const fontSize = (el) => parseFloat(el?.getAttribute('font-size')) || 0;
    const glyph = svg.querySelector('g.tempo tspan[font-family][font-size]');
    const texts = [...svg.querySelectorAll('g.tempo tspan[font-size]:not([font-family])')];
    const paths = [...svg.querySelectorAll('path.Tempo')];
    const drawnDigits = [...svg.querySelectorAll('text.Tempo')];
    return {
      engine: window.__musicaRenderEngineState?.().engine,
      glyph: glyph ? height(glyph) : 0,
      text: texts.length ? height(texts[texts.length - 1]) : 0,
      glyphFontSize: fontSize(glyph),
      textFontSize: fontSize(texts[texts.length - 1]),
      pathGlyph: paths.length ? height(paths[0]) : 0,
      pathDigit: paths.length ? height(paths[paths.length - 1]) : 0,
      drawnGlyph: paths.length ? inkHeight(paths[0]) : 0,
      drawnDigit: drawnDigits.length ? inkHeight(drawnDigits[drawnDigits.length - 1]) : 0,
    };
  });
}

async function openEngine(browser, url, engine) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 900 } });
  await L.forceLanguage(ctx);
  await ctx.addInitScript((wanted) => {
    const settings = JSON.parse(localStorage.getItem('musica-settings') || '{}');
    settings.renderEngine = wanted;
    localStorage.setItem('musica-settings', JSON.stringify(settings));
  }, engine);
  const opened = await L.newPage(browser, url, { context: ctx });
  await L.waitReady(opened.page);
  return opened;
}

async function run(browser, url, pageName, results) {
  let scoretk, verovio;
  const errors = [];
  try {
    const ref = await openEngine(browser, url, 'scoretk');
    scoretk = ref;
    errors.push(...ref.errors);
    await L.importFile(ref.page, FIXTURE);
    await L.waitFirstSvg(ref.page, 120000);
    await L.waitBackgroundLoaded(ref.page, 120000);
    const base = await metrics(ref.page);
    const reference = base.drawnDigit ? base.drawnGlyph / base.drawnDigit : 0;
    L.record(results, '24. Référence scoretk : hauteur du glyphe / hauteur des chiffres', pageName,
      base.engine === 'scoretk' && reference > 0 ? 'OK' : 'ÉCHEC',
      `moteur ${base.engine}, glyphe ${base.drawnGlyph.toFixed(2)} px, chiffres ` +
      `${base.drawnDigit.toFixed(2)} px, rapport ${reference.toFixed(3)}`);

    const vv = await openEngine(browser, url, 'verovio');
    verovio = vv;
    errors.push(...vv.errors);
    await L.importFile(vv.page, FIXTURE);
    await L.waitFirstSvg(vv.page, 120000);
    await L.waitBackgroundLoaded(vv.page, 120000);

    const measured = {};
    for (const size of SIZES) {
      await L.markSvg(vv.page);
      await setTextSize(vv.page, size);
      measured[size] = await metrics(vv.page);
      const m = measured[size];
      const ratio = m.text ? m.glyph / m.text : 0;
      L.record(results, `24. Taille du texte ${size} % : glyphe proportionné au texte`, pageName,
        m.engine === 'verovio' && m.glyph > 0 && m.text > 0 &&
        ratio >= reference * 0.85 && ratio <= reference * 1.15 ? 'OK' : 'ÉCHEC',
        `glyphe ${m.glyph.toFixed(2)} px / chiffres ${m.text.toFixed(2)} px = ${ratio.toFixed(3)} ` +
        `(scoretk ${reference.toFixed(3)}), font-size glyphe ${m.glyphFontSize} px / texte ${m.textFontSize} px`);
    }

    const ratios = SIZES.map((s) => measured[s].glyph / measured[s].text);
    const spread = Math.max(...ratios) - Math.min(...ratios);
    L.record(results, '24. Rapport glyphe/texte constant à toutes les tailles', pageName,
      spread <= reference * 0.12 ? 'OK' : 'ÉCHEC',
      `rapports ${SIZES.map((s, i) => `${s} % : ${ratios[i].toFixed(3)}`).join(', ')}, ` +
      `écart ${spread.toFixed(3)} (maxi ${(reference * 0.12).toFixed(3)})`);

    const grow = (a, b) => b.glyph / a.glyph;
    const g100 = grow(measured[100], measured[150]);
    const g175 = grow(measured[100], measured[175]);
    const fontRatios = SIZES.map((s) => measured[s].glyphFontSize / measured[s].textFontSize);
    const fontSpread = Math.max(...fontRatios) - Math.min(...fontRatios);
    L.record(results, '24. Glyphe suit la taille du texte, pas une valeur figée', pageName,
      g100 >= 1.35 && g100 <= 1.65 && g175 >= 1.55 && g175 <= 1.85 && fontSpread <= 0.05 ? 'OK' : 'ÉCHEC',
      `hauteur du glyphe ×${g100.toFixed(2)} de 100 à 150 %, ×${g175.toFixed(2)} de 100 à 175 %, ` +
      `font-size glyphe ${SIZES.map((s) => measured[s].glyphFontSize).join('/')} px ` +
      `(rapport font-size/texte ${fontRatios.map((r) => r.toFixed(3)).join('/')})`);

    const relevant = L.summarize(errors);
    L.record(results, '24. Erreurs JS (glyphe de tempo)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '24. Glyphe de tempo et taille du texte', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await scoretk?.ctx.close();
  await verovio?.ctx.close();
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
  console.log('\n=== RÉSUMÉ S24 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
