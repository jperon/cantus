// Scénario 23 — import de CapXML (.capx) et de Finale (.musx) via scoretk.
// Les deux fichiers sont des partitions réelles du corpus music21 : ils doivent
// être acceptés à l'ouverture, déclarés à scoretk avec leur format d'entrée et
// gravés comme n'importe quel autre format binaire. Le dialogue d'export doit
// proposer CapXML, que scoretk sait écrire, mais pas Finale.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const DIR = path.join(__dirname, 'fixtures', 'capx-musx');
const CASES = [
  {file: 'Nu_rue_mit_sorgen.capx', from: 'capx', label: 'CapXML'},
  {file: '1grave.musx', from: 'musx', label: 'Finale'},
];

// Retient les documents envoyés au worker : c'est le `from` déduit de
// l'extension par src/formats.coffee qui doit piloter la conversion, pas une
// détection par le contenu.
async function instrument(page) {
  await page.evaluate(() => {
    window.__s23msgs = [];
    const worker = window.__musicaWorker;
    const post = worker.postMessage.bind(worker);
    worker.postMessage = function (msg, ...rest) {
      if (msg?.type === 'loadMovement') {
        const doc = msg.document || {};
        window.__s23msgs.push({
          type: msg.type,
          useSource: doc.useSource === true,
          from: doc.source?.from,
          name: doc.source?.name,
        });
      } else if (msg?.type === 'registerSource') {
        window.__s23msgs.push({
          type: msg.type,
          from: msg.source?.from,
          name: msg.source?.name,
        });
      }
      return post(msg, ...rest);
    };
  });
}

async function state(page) {
  return page.evaluate(() => ({
    info: {
      svgCount: document.querySelectorAll('#page-current .scroll-page svg').length,
      staffs: document.querySelectorAll('#page-current .scroll-page svg g.staff').length,
      total: Number(document.getElementById('page-number')?.dataset.pageCount) || 0,
      errorText: document.getElementById('protocol-error')?.textContent || '',
      errorVisible: document.getElementById('protocol-error')?.style.display === 'block',
    },
    msgs: window.__s23msgs || [],
  }));
}

async function runCase(browser, url, pageName, entry, results) {
  const file = path.join(DIR, entry.file);
  if (!fs.existsSync(file)) {
    L.record(results, `23. Import ${entry.file}`, '-', 'SAUTÉ', `fichier absent : ${file}`);
    return;
  }
  const { page, ctx, errors } = await L.newPage(browser, url, {
    pageName, viewport: {width: 1000, height: 900},
  });
  try {
    await L.waitReady(page);
    await instrument(page);
    await L.importFile(page, file);
    // Un format refusé à l'import n'affiche jamais de SVG : le signaler sans
    // attendre le délai du harnais, pour que le scénario soit rouge vite.
    await page.waitForTimeout(600);
    const early = await state(page);
    if (early.info.errorVisible) {
      L.record(results, `23. Import ${entry.file} : partition gravée`, pageName,
        'ÉCHEC', `refusé à l'ouverture : ${early.info.errorText}`);
      return;
    }
    const first = await L.waitFirstSvg(page, 180000);
    await L.waitBackgroundLoaded(page, 180000).catch(() => {});
    await page.waitForTimeout(400);
    const snapshot = await state(page);
    const info = snapshot.info;
    const gravures = snapshot.msgs.filter((m) => m.type === 'loadMovement');
    const last = gravures[gravures.length - 1] || {};
    const ok = first.svgCount > 0 && info.svgCount > 0 && info.staffs > 0 &&
      info.total > 0 && !info.errorVisible;
    L.record(results, `23. Import ${entry.file} : partition gravée`, pageName,
      ok ? 'OK' : 'ÉCHEC',
      ok ? `1er SVG en ${first.ms} ms, ${info.svgCount} SVG, ${info.staffs} portée(s), ${info.total} page(s)`
        : JSON.stringify({first, info}));
    L.record(results, `23. Import ${entry.file} : scoretk reçoit from=${entry.from}`, pageName,
      gravures.length > 0 && last.from === entry.from &&
      String(last.name || '').toLowerCase().endsWith(entry.from) ? 'OK' : 'ÉCHEC',
      JSON.stringify(gravures));

    if (entry.from === 'capx') {
      // Le format d'écriture est annoncé par scoretk : il figure dans le
      // dialogue avec son libellé traduit, contrairement à Finale (lecture seule).
      await page.click('#btn-menu');
      await page.waitForSelector('#command-menu:not(.hidden)', {timeout: 10000});
      await page.click('#menu-export');
      await page.waitForFunction(
        () => document.querySelectorAll('#export-format option').length > 0,
        null, {timeout: 60000, polling: 200}
      );
      const options = await page.$$eval('#export-format option', (items) => items.map((o) => ({
        value: o.value, text: o.textContent.trim(),
      })));
      const capx = options.find((o) => o.value === 'capx');
      L.record(results, '23. Export : CapXML proposé avec son libellé traduit', pageName,
        capx && capx.text.includes(entry.label) && capx.text.includes('.capx') &&
        !options.some((o) => o.value === 'musx') ? 'OK' : 'ÉCHEC',
        JSON.stringify(options));
    }

    const messages = L.summarize(errors);
    // scoretk émet parfois une hampe de hauteur négative dans le SVG d'un
    // fichier Finale ; Chromium le signale sans empêcher la gravure. Ce message
    // du moteur est signalé dans le détail, mais ce n'est pas une erreur JS.
    const gravure = messages.filter((e) => /attribute height: A negative value is not valid/.test(e));
    const other = messages.filter((e) => !gravure.includes(e));
    L.record(results, `23. Erreurs JS (${entry.file})`, pageName,
      other.length ? 'ÉCHEC' : 'OK',
      other.join(' | ') || (gravure.length ? `avertissement scoretk : ${gravure.join(' | ')}` : ''));
  } catch (e) {
    L.record(results, `23. Import ${entry.file}`, pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const results = [];
  const {server, url} = await L.startServer();
  const browser = await L.launch();
  try {
    for (const pageName of PAGES) {
      for (const entry of CASES) await runCase(browser, url, pageName, entry, results);
    }
  } catch (e) {
    console.log('ERREUR GÉNÉRALE', e.stack);
  }
  console.log('\n=== RÉSUMÉ S23 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
