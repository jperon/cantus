// Scénario 18 — paroles en bas de page (Morandi, « Courons à la fête »,
// « La la la » sous les basses) : la dernière syllabe doit rester entièrement
// dans la zone de lecture visible, barre de commandes comprise.
//
// À 960×600 et zoom 30, la première page est remplie jusqu'en bas : la barre
// du bas masque alors le dernier rang de paroles. La hauteur envoyée au moteur
// doit être celle de la zone de lecture, pas celle de la fenêtre entière.
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const VIEWPORT = { width: 960, height: 600 };
const ZOOM = 30;
const MORANDI = path.join(__dirname, 'fixtures', 'morandi-courons-a-la-fete.ly');

// Journalise la hauteur de page envoyée au moteur (et l'échelle associée).
async function instrument(page) {
  await page.evaluate(() => {
    const worker = window.__musicaWorker;
    window.__s18 = { loads: [] };
    if (!worker) return;
    const post = worker.postMessage.bind(worker);
    worker.postMessage = (msg, ...rest) => {
      if (msg && msg.type === 'loadMovement') {
        window.__s18.loads.push({
          pageWidth: msg.pageWidth, pageHeight: msg.pageHeight, scale: msg.scale,
        });
      }
      return post(msg, ...rest);
    };
  });
}

// Boîtes écran et dimensions de mise en page, en une seule évaluation.
async function measure(page) {
  return page.evaluate(() => {
    const slot = document.getElementById('page-current');
    const div = slot.querySelector('.scroll-page[data-page="1"]');
    const svg = div?.querySelector('svg');
    const bar = document.getElementById('command-bar');
    const vb = svg?.viewBox.baseVal;
    const bottom = (el) => el ? el.getBoundingClientRect().bottom : null;
    // scoretk grave les paroles en text.Lyrics dans des g.lyric (anciens
    // paquets : path.Lyrics) : le dernier texte est celui qui descend le plus
    // bas.
    const texts = svg ? [...svg.querySelectorAll('g.lyric, path.Lyrics, text.Lyrics')] : [];
    let last = null;
    for (const el of texts) {
      const b = el.getBoundingClientRect();
      if (!b.height && !b.width) continue;
      if (!last || b.bottom > last.bottom) {
        last = { bottom: b.bottom, top: b.top, tag: el.tagName, cls: el.getAttribute('class') };
      }
    }
    return {
      innerHeight: innerHeight,
      barHeight: bar?.classList.contains('hidden') ? 0 : bar.offsetHeight,
      slotHeight: slot.clientHeight,
      slotBottom: slot.getBoundingClientRect().bottom,
      svgBottom: bottom(svg),
      pageBottom: bottom(div),
      viewBox: vb ? { width: vb.width, height: vb.height } : null,
      lastLyric: last ? {
        bottom: Math.round(last.bottom * 10) / 10,
        top: Math.round(last.top * 10) / 10, tag: last.tag, cls: last.cls,
      } : null,
      loads: window.__s18.loads,
    };
  });
}

async function run(browser, url, pageName, results) {
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  await L.forceLanguage(ctx);
  // Zoom fixé avant le démarrage : la première page doit être remplie.
  await ctx.addInitScript(({ zoom }) => {
    try {
      const settings = JSON.parse(localStorage.getItem('musica-settings') || '{}');
      settings.zoom = zoom;
      localStorage.setItem('musica-settings', JSON.stringify(settings));
    } catch (e) { /* stockage absent */ }
  }, { zoom: ZOOM });
  const { page, errors } = await L.newPage(browser, url, {
    pageName, context: ctx, viewport: VIEWPORT,
  });
  try {
    await L.waitReady(page);
    await instrument(page);
    await L.importFile(page, MORANDI);
    await L.waitFirstSvg(page, 180000);
    await L.waitBackgroundLoaded(page, 300000);
    await page.waitForTimeout(500);

    const m = await measure(page);
    const inside = !!m.lastLyric && m.lastLyric.bottom <= m.slotBottom + 1;
    // Détail de mesure de la cause : la page demandée au moteur correspond à
    // la fenêtre entière, pas à la zone de lecture réduite par la barre.
    L.record(results, '18. Dernières paroles entièrement dans la zone visible de la page', pageName,
      inside ? 'OK' : 'ÉCHEC',
      `bas paroles ${m.lastLyric?.bottom ?? '—'}, bas visible ${m.slotBottom.toFixed(1)}, ` +
      `fenêtre ${m.innerHeight}, barre ${m.barHeight}, slot ${m.slotHeight}, ` +
      `viewBox ${JSON.stringify(m.viewBox)}, pageHeight envoyée ${JSON.stringify(m.loads)}`);

    const relevant = L.summarize(errors);
    L.record(results, '18. Erreurs JS (paroles en bas de page)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '18. Paroles en bas de page', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const { server, url } = await L.startServer();
  const browser = await L.launch();
  const results = [];
  try {
    for (const pageName of PAGES) await run(browser, url, pageName, results);
  } catch (e) {
    console.log('ERREUR GÉNÉRALE', e.stack);
  }
  console.log('\n=== RÉSUMÉ S18 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
