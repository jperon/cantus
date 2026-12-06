// Scénario 22 — vue classique d'un gabc gravée depuis la source réécrite par
// scoretk. Le document envoyé au worker doit porter `useSource: true` et
// `from: "gabc"` : le texte réécrit (accords [alt:], transposition) est gravé
// directement, sans détour par le MusicXML intermédiaire. Les identifiants de
// notes de la page rendue pointent sur les syllabes du gabc d'origine.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const PAGES = L.PAGES;
const KYRIE = path.join(__dirname, 'fixtures', 'gabc', 'kyrie.gabc');
const TEXTE = fs.readFileSync(KYRIE, 'utf8');
const SYLLABES = ['Ký', 'ri', 'e', 'lé', 'i', 'son'];

// Instrumente les messages du worker avant tout chargement : la bascule
// carré -> classique garde les sources du worker (keepSources), mais le
// document de gravure envoyé à loadMovement doit changer de chemin.
async function instrument(page) {
  await page.evaluate(() => {
    window.__s22msgs = [];
    const worker = window.__musicaWorker;
    const post = worker.postMessage.bind(worker);
    worker.postMessage = function (msg, ...rest) {
      if (msg?.type === 'loadMovement') {
        const doc = msg.document || {};
        const src = doc.source || {};
        let texte = '';
        try { texte = new TextDecoder().decode(src.bytes); } catch (e) { /* bytes absents */ }
        window.__s22msgs.push({
          type: msg.type,
          useSource: doc.useSource === true,
          from: src.from,
          name: src.name,
          texte: texte.slice(0, 200),
          pageWidth: doc.réglages?.pageWidth,
          textSize: doc.réglages?.textSize,
          transpose: doc.réglages?.transpose,
        });
      } else if (msg?.type === 'registerSource') {
        window.__s22msgs.push({
          type: msg.type,
          useSource: msg.useSource === true,
          from: msg.source?.from,
        });
      }
      return post(msg, ...rest);
    };
  });
}

async function waitNotationReady(page, timeout = 120000) {
  await L.waitUntil(page, () => {
    if (window.positionBascule) return false;
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return false;
    return window.notationView === 'classic'
      ? !!svg.querySelector('g.staff')
      : !!svg.querySelector('.note[source-index]');
  }, { timeout, interval: 200, what: 'vue classique gravée' });
}

async function renderedState(page) {
  return page.evaluate(() => {
    const slot = document.getElementById('page-current');
    const svgs = [...slot.querySelectorAll('.scroll-page svg')];
    const svg = svgs[0];
    return {
      view: window.notationView,
      staffs: slot.querySelectorAll('svg g.staff').length,
      lyricGlyphs: slot.querySelectorAll('svg g.lyric path.Lyrics, svg g.lyric text.Lyrics').length,
      // Offset UTF-16 de chaque note gravée dans la source gabc (-oN-eM).
      offsets: [...(svg?.outerHTML.match(/\bid="[^"]*-o(\d+)-e\d+"/g) || [])
        .map((id) => Number(/-o(\d+)-/.exec(id)[1]))],
      pageCount: Number(document.getElementById('page-number')?.dataset.pageCount) || 0,
      error: document.getElementById('protocol-error')?.textContent || '',
      msgs: window.__s22msgs || [],
    };
  });
}

// Syllabes pointées par les offsets des notes de la page : le texte avant le
// '(' de la notegravée est la syllabe, exactement comme exsurge la lit.
function syllablesAt(offsets) {
  const syllables = new Set();
  for (const o of offsets) {
    const before = TEXTE.slice(0, o);
    const match = /([^\s()]+)\($/.exec(before);
    if (match) syllables.add(match[1]);
  }
  return [...syllables];
}

async function run(browser, url, pageName, results) {
  const { page, ctx, errors } = await L.newPage(browser, url, {
    pageName, viewport: { width: 1000, height: 900 },
  });
  try {
    await L.waitReady(page);
    await instrument(page);
    await L.importFile(page, KYRIE);
    await L.waitFirstSvg(page, 60000);
    await L.waitBackgroundLoaded(page, 60000);
    await L.waitUntil(page, () => !!document.getElementById('notation-toggle') &&
      !document.getElementById('notation-toggle').classList.contains('hidden'),
    { timeout: 30000, interval: 200, what: 'bouton de bascule de notation' });

    await page.evaluate(() => document.getElementById('notation-toggle').click());
    await waitNotationReady(page);
    await L.waitBackgroundLoaded(page, 60000);
    await page.waitForTimeout(400);

    const state = await renderedState(page);
    const gravures = state.msgs.filter((m) => m.type === 'loadMovement');
    const derniere = gravures[gravures.length - 1] || {};
    const syllables = syllablesAt(state.offsets);

    L.record(results, '22. Vue classique : le document gravé charge la source gabc', pageName,
      state.view === 'classic' && state.staffs > 0 && gravures.length > 0 &&
      derniere.useSource === true && derniere.from === 'gabc' ? 'OK' : 'ÉCHEC',
      `vue ${state.view}, ${state.staffs} portée(s), documents ${JSON.stringify(gravures)}`);
    L.record(results, '22. Vue classique : la source gravée est le gabc réécrit', pageName,
      typeof derniere.texte === 'string' && derniere.texte.includes('Ký(g)ri') &&
      derniere.textSize === 100 ? 'OK' : 'ÉCHEC',
      `début du texte gravé ${JSON.stringify(derniere.texte)}, taille ${derniere.textSize}`);
    L.record(results, '22. Vue classique : les syllabes du gabc sont sur la page', pageName,
      state.lyricGlyphs > 0 && SYLLABES.every((s) => syllables.includes(s)) ? 'OK' : 'ÉCHEC',
      `${state.lyricGlyphs} glyphe(s), syllabes ${JSON.stringify(syllables)}, ` +
      `${state.pageCount} page(s), erreur ${JSON.stringify(state.error)}`);

    const relevant = L.summarize(errors);
    L.record(results, '22. Erreurs JS (gabc classique direct)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '22. Gravure classique directe du gabc', pageName, 'ÉCHEC',
      'exception du test : ' + e.message);
  }
  await ctx.close();
}

(async () => {
  const results = [];
  if (!fs.existsSync(KYRIE)) {
    L.record(results, '22. Gravure classique directe du gabc', '-', 'SAUTÉ',
      `fichier de test absent : ${KYRIE}`);
  } else {
    const { server, url } = await L.startServer();
    const browser = await L.launch();
    try {
      for (const pageName of PAGES) await run(browser, url, pageName, results);
    } catch (e) {
      console.log('ERREUR GÉNÉRALE', e.stack);
    }
    console.log('\n=== RÉSUMÉ S22 ===');
    console.log(JSON.stringify(results, null, 1));
    await browser.close();
    server.close();
  }
})();
