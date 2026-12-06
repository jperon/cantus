// Scénario 28 — import d'un ancien fichier Finale binaire (.mus) par la même
// chaîne que le .musx : extension déclarée dans src/formats.coffee, `from: "mus"`
// envoyé explicitement à scoretk (le contenu n'est pas toujours détectable),
// gravure sous scoretk et sous Verovio via le MEI de scoretk, sans repli legacy.
// La fixture MIT est copiée dans tests/fixtures/legacy-mus avec sa licence.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const FIXTURE = path.join(__dirname, 'fixtures', 'legacy-mus', 'F2008-16ths.mus');
const NAME = 'F2008-16ths';

async function openEngine(browser, url, engine, pageName) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  await L.forceLanguage(ctx);
  // Le moteur est imposé dans ce contexte, indépendamment de la campagne :
  // le scénario grave la même partition sous les deux moteurs.
  await ctx.addInitScript((wanted) => {
    try {
      const settings = JSON.parse(localStorage.getItem('musica-settings') || '{}');
      settings.renderEngine = wanted;
      localStorage.setItem('musica-settings', JSON.stringify(settings));
    } catch (e) { /* page sans localStorage */ }
  }, engine);
  // Retient les documents envoyés au worker, pour vérifier le `from` et la
  // représentation réellement consommée par Verovio.
  await ctx.addInitScript(() => {
    window.__s28loads = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.type === 'loadMovement' && message.document) {
        const doc = message.document;
        const mei = String(doc.representation || '');
        window.__s28loads.push({
          from: doc.source?.from,
          name: doc.source?.name,
          useSource: doc.useSource === true,
          kind: /<mei\b/i.test(mei) ? 'mei'
            : (/<score-partwise\b/i.test(mei) ? 'musicxml' : 'autre'),
        });
      }
      return post.call(this, message, ...rest);
    };
  });
  const opened = await L.newPage(browser, url, { context: ctx, pageName });
  await L.waitReady(opened.page);
  return opened;
}

async function engraved(page) {
  return page.evaluate(() => {
    const svgs = [...document.querySelectorAll('#page-current .scroll-page svg')];
    return {
      engine: window.__musicaRenderEngineState?.().engine,
      available: window.__musicaRenderEngineState?.().available,
      svgs: svgs.length,
      notes: svgs.reduce((n, svg) => n + svg.querySelectorAll('g.note').length, 0),
      glyphs: svgs.reduce((n, svg) =>
        n + svg.querySelectorAll('g.note path.Note, g.note use').length, 0),
      systems: svgs.reduce((n, svg) => n + svg.querySelectorAll('g.system').length, 0),
      total: Number(document.getElementById('page-number')?.dataset.pageCount) || 0,
      accept: document.getElementById('file-input')?.accept || '',
      errorText: document.getElementById('protocol-error')?.textContent || '',
      errorVisible: document.getElementById('protocol-error')?.style.display === 'block',
      loads: window.__s28loads || [],
    };
  });
}

async function runEngine(browser, url, engine, pageName, results) {
  const opened = await openEngine(browser, url, engine, pageName);
  const { page, ctx, errors } = opened;
  try {
    if (!fs.existsSync(FIXTURE)) {
      L.record(results, `28. Import .mus (${engine})`, pageName, 'ÉCHEC',
        `fichier absent : ${FIXTURE}`);
      return;
    }
    await L.importFile(page, FIXTURE);
    await page.waitForTimeout(600);
    const early = await engraved(page);
    if (early.errorVisible) {
      L.record(results, `28. Import .mus (${engine})`, pageName, 'ÉCHEC',
        `refusé à l'ouverture : ${early.errorText}`);
      return;
    }
    await L.waitFirstSvg(page, 180000);
    await L.waitBackgroundLoaded(page, 180000).catch(() => {});
    await page.waitForTimeout(400);
    const info = await engraved(page);

    L.record(results, `28. Import .mus (${engine}) : moteur actif et partition gravée`, pageName,
      info.engine === engine && info.available === true && info.svgs > 0 &&
      info.total > 0 && !info.errorVisible ? 'OK' : 'ÉCHEC',
      JSON.stringify({...info, loads: info.loads.length}));

    const last = info.loads[info.loads.length - 1] || {};
    // scoretk grave la source binaire ; Verovio consomme le MEI converti depuis
    // cette même source, donc `useSource` est faux là mais `from` reste "mus".
    L.record(results, `28. scoretk reçoit from=mus pour la source .mus (${engine})`, pageName,
      info.loads.length > 0 && last.from === 'mus' &&
      String(last.name || '').toLowerCase().endsWith('.mus') &&
      last.useSource === (engine === 'scoretk') ? 'OK' : 'ÉCHEC',
      JSON.stringify(info.loads));

    L.record(results, `28. Notes gravées à partir du .mus (${engine})`, pageName,
      info.notes > 0 && info.glyphs > 0 && info.systems > 0 ? 'OK' : 'ÉCHEC',
      `${info.notes} note(s), ${info.glyphs} glyphe(s), ${info.systems} système(s)`);

    if (engine === 'verovio') {
      // Verovio ne lit que le MEI produit par scoretk : aucun chemin MusicXML
      // ni lecture directe du binaire ne doit prendre le relais.
      L.record(results, '28. Verovio reçoit le MEI de scoretk, sans repli legacy', pageName,
        info.loads.length > 0 && info.loads.every((load) => load.kind === 'mei') ? 'OK' : 'ÉCHEC',
        JSON.stringify(info.loads));
    } else {
      L.record(results, '28. Sélecteur de fichiers : extension .mus acceptée', pageName,
        info.accept.includes('.mus') && info.accept.includes('.musx') ? 'OK' : 'ÉCHEC',
        info.accept);
      await L.openLibrary(page);
      const names = (await L.libraryEntries(page)).map((entry) => entry.name);
      L.record(results, '28. Bibliothèque : entrée .mus nommée sans son extension', pageName,
        names.includes(NAME) && !names.some((name) => name.endsWith('.mus')) ? 'OK' : 'ÉCHEC',
        JSON.stringify(names));
    }

    // scoretk gravant parfois une hauteur négative dans le SVG d'un fichier
    // Finale, Chromium émet un avertissement qui n'empêche pas la gravure.
    const messages = L.summarize(errors);
    const warning = messages.filter((e) => /attribute height: A negative value is not valid/.test(e));
    const other = messages.filter((e) => !warning.includes(e));
    L.record(results, `28. Erreurs JS (${engine})`, pageName, other.length ? 'ÉCHEC' : 'OK',
      other.join(' | ') || (warning.length ? `avertissement scoretk : ${warning.join(' | ')}` : ''));
  } catch (e) {
    L.record(results, `28. Import .mus (${engine})`, pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const results = [];
  const { server, url } = await L.startServer();
  const browser = await L.launch();
  try {
    for (const pageName of PAGES) {
      for (const engine of ['scoretk', 'verovio']) {
        await L.run('runEngine', runEngine, browser, url, engine, pageName, results);
      }
    }
  } catch (e) {
    console.log('ERREUR GÉNÉRALE', e.stack);
  }
  console.log('\n=== RÉSUMÉ S28 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
