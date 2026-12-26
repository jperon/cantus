// Scénario 25 — tailles de portée sous scoretk : une hampe reste solidaire de
// sa tête quand on réduit certaines voix (ex. 60 % sauf les ténors à 100 %).
// Le défaut mesuré avant correction : écart hampe/tête de -51 unités SVG à
// 100 %, +215 à 80 % et +482 à 60 % (la tête rétrécit, la hampe restait à sa
// position de pleine taille). Les crochets, points, altérations, ligatures et
// silences sont couverts par les tests de scoretk (mag de portée).
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const SCORE = path.join(process.env.CANTUS_TEST_DATA ||
  path.join(require('os').homedir(), '.local/share/cantus/test-data'),
  'magnificat-bach', '01- Magnificat.mscz');
const SIZES = [100, 80, 60];

async function waitNewSvg(page, timeout = 180000) {
  await page.waitForFunction(() => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
    null, { timeout, polling: 200 });
  await page.waitForSelector('#page-current .scroll-page svg', { timeout });
  await page.waitForTimeout(700);
}

// Écart entre chaque hampe et le bord de la tête la plus proche, en unités
// SVG (1/1024 de portée), avec la largeur de la hampe pour échelle : une
// hampe correcte est tout entière dans la tête, bord extérieur contre bord
// extérieur comme dans MuseScore (écart d'exactement moins une hampe), quelle
// que soit la taille de la portée. Les transformations `scale` des
// chemins portent le mag ; `getBBox()` donne le contour local, d'où le calcul
// du bord réel : x + scale * (bbox.x + bbox.width).
function stemMetrics() {
  const svg = document.querySelector('#page-current .scroll-page svg');
  if (!svg) return null;
  const staffs = [...svg.querySelectorAll('g.staff')].map((staff, index) => {
    const notes = [...staff.querySelectorAll('g.note')].map((group) => {
      const heads = [...group.querySelectorAll('path.Note')].map((p) => {
        const tr = p.getAttribute('transform') || '';
        const t = tr.match(/translate\(([-\d.]+),([-\d.]+)\)/);
        const s = tr.match(/scale\(([-\d.]+)\)/);
        const b = p.getBBox();
        const scale = s ? +s[1] : 1;
        const x = t ? +t[1] : 0;
        const y = t ? +t[2] : 0;
        return {
          left: x + scale * b.x,
          right: x + scale * (b.x + b.width),
          top: y + scale * b.y,
          bottom: y + scale * (b.y + b.height),
        };
      });
      const stems = [...group.querySelectorAll('rect.Stem')].map((r) => ({
        x: +r.getAttribute('x'), w: +r.getAttribute('width'), y: +r.getAttribute('y'),
      }));
      const xOf = (p) => {
        const tr = p.getAttribute('transform') || '';
        const t = tr.match(/translate\(([-\d.]+),([-\d.]+)\)/);
        const s = tr.match(/scale\(([-\d.]+)\)/);
        const scale = s ? +s[1] : 1;
        return (t ? +t[1] : 0) + scale * p.getBBox().x;
      };
      const dots = [...group.querySelectorAll('path.NoteDot')].map(xOf);
      const hooks = [...group.querySelectorAll('path.Hook')].map(xOf);
      if (!heads.length || !stems.length) return null;
      const stem = stems[0];
      const up = stem.y < (heads[0].top + heads[0].bottom) / 2;
      // Une seconde déplace une tête de l'autre côté de la hampe : prendre
      // le bord le plus proche, pas l'extrémité de l'accord.
      const gap = heads
        .map((h) => up
          ? stem.x - h.right
          : h.left - (stem.x + stem.w))
        .reduce((a, b) => Math.abs(b + stem.w) < Math.abs(a + stem.w) ? b : a);
      const headW = Math.max(...heads.map((h) => h.right - h.left));
      const dotRatio = dots.length
        ? Math.max(...dots.map((x) =>
          Math.abs(x - Math.max(...heads.map((h) => h.right))) / headW)) : 0;
      const hookRatio = hooks.length
        ? Math.max(...hooks.map((x) => Math.abs(x - stem.x) / stem.w)) : 0;
      return { gap, stemW: stem.w, up, dotRatio, hookRatio };
    }).filter(Boolean);
    return { index, notes };
  }).filter((s) => s.notes.length > 0);
  return {
    staffs: staffs.map((s) => ({
      index: s.index,
      count: s.notes.length,
      maxRatio: Math.max(...s.notes.map((n) => Math.abs(n.gap + n.stemW) / n.stemW)),
      dotRatio: Math.max(...s.notes.map((n) => n.dotRatio)),
      hookRatio: Math.max(...s.notes.map((n) => n.hookRatio)),
      upCount: s.notes.filter((n) => n.up).length,
      downCount: s.notes.filter((n) => !n.up).length,
    })),
    notes: staffs.reduce((sum, s) => sum + s.notes.length, 0),
  };
}

async function setPartSizes(page, size, tenorIndex) {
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
    await page.waitForTimeout(800);
    await L.openSettings(page);
    const rows = await L.partRows(page);
    await L.closeSettings(page);
    // Le .mscz du Magnificat nomme les voix S1, S2, A, T, B.
    const tenorIndex = rows.findIndex((r) => /^(T|tenor|ténor)$/i.test((r.name || '').trim()));
    L.record(results, '25. Magnificat : cinq voix, dont un ténor à conserver à 100 %', pageName,
      rows.length === 5 && tenorIndex >= 0 ? 'OK' : 'ÉCHEC',
      `voix ${rows.map((r) => r.name).join(', ')}, ténor ${tenorIndex}`);

    for (const size of SIZES) {
      await setPartSizes(page, size, tenorIndex);
      const m = await page.evaluate(stemMetrics);
      if (!m || m.notes < 10) throw new Error(`SVG ou notes introuvables à ${size} %`);
      const worst = m.staffs.reduce((a, s) => Math.max(a, s.maxRatio), 0);
      L.record(results, `25. Tailles ${size} % (ténor 100 %) : hampes solidaires des têtes`, pageName,
        worst <= 0.1 ? 'OK' : 'ÉCHEC',
        `${m.notes} notes sur ${m.staffs.length} portées, écart max au recouvrement attendu ${worst.toFixed(2)} × largeur de hampe ` +
        `(attendu ≤ 0,1) ; hautes ${m.staffs.reduce((s, x) => s + x.upCount, 0)}, ` +
        `basses ${m.staffs.reduce((s, x) => s + x.downCount, 0)}`);
      const dotRatio = m.staffs.reduce((a, s) => Math.max(a, s.dotRatio), 0);
      const hookRatio = m.staffs.reduce((a, s) => Math.max(a, s.hookRatio), 0);
      L.record(results, `25. Tailles ${size} % : points et crochets suivent la tête`, pageName,
        dotRatio <= 1 && hookRatio <= 1 ? 'OK' : 'ÉCHEC',
        `écart point/tête ${dotRatio.toFixed(2)} × largeur de tête, ` +
        `écart crochet/hampe ${hookRatio.toFixed(2)} × largeur de hampe (attendu ≤ 1)`);
    }
    const relevant = L.summarize(errors);
    L.record(results, '25. Erreurs JS (tailles de portée)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '25. Tailles de portée et hampes', pageName, 'ÉCHEC',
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
