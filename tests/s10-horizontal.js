// Scénario 10 — disposition : en mode horizontal, une page rendue ne contient
// jamais deux systèmes. Byrd à 1200×800 et zoom 40 reproduit le mélange : la
// première page (début du premier mouvement) n'a qu'un système, donc le mode
// est horizontal, mais la page suivante (mouvement plus court) en contient deux
// et les superposait. Vérifie toutes les pages, après réouverture depuis les
// caches, le forçage « Vertical » puis le retour à « Auto », le recalcul de la
// pagination après masquage de deux voix (gravure source, moins de portées par
// système et moins de pages ; la première page a alors deux systèmes, donc le
// mode devient vertical), une nouvelle session avec ces deux voix masquées (pas
// les pages de l'autre variante), puis l'import d'un autre fichier vertical.
const L = require('./lib');

const PAGES = L.PAGES;
const VIEWPORT = { width: 1200, height: 800 };
const ZOOM = 40;

async function openWithZoom(browser, url, pageName) {
  const ctx = await browser.newContext({ viewport: VIEWPORT });
  await L.forceLanguage(ctx);
  // Le zoom fait partie de la géométrie du rendu : il est posé avant le
  // démarrage de l'application, comme un réglage déjà enregistré.
  await ctx.addInitScript((zoom) => {
    try {
      const settings = JSON.parse(localStorage.getItem('musica-settings') || '{}');
      settings.zoom = zoom;
      localStorage.setItem('musica-settings', JSON.stringify(settings));
    } catch (e) { /* stockage absent */ }
  }, ZOOM);
  const { page, errors } = await L.newPage(browser, url, {
    pageName, context: ctx, viewport: VIEWPORT,
  });
  return { ctx, page, errors };
}

async function mode(page) {
  return page.evaluate(() => {
    const wrapper = document.querySelector('#page-current .scroll-wrapper');
    return wrapper && wrapper.classList.contains('vertical') ? 'vertical' : 'horizontal';
  });
}

// États des pages rendues : numéro et nombre de systèmes du SVG.
async function rendered(page) {
  return page.evaluate(() => [...document.querySelectorAll('#page-current .scroll-page')]
    .filter((div) => div.querySelector('svg'))
    .map((div) => ({
      page: parseInt(div.dataset.page, 10),
      systems: div.querySelectorAll('svg g.system').length,
    })));
}

// Nombre de portées de chaque système de la première page. Une portée
// apparaît dans plusieurs g.staff (un par mesure) : compter les data-staff,
// seulement ceux qui ont des lignes, car le titre est aussi dans un g.staff.
async function firstPageStaves(page) {
  return page.evaluate(() => [...document.querySelectorAll(
    '#page-current .scroll-page[data-page="1"] svg g.system')]
    .map((system) => new Set([...system.querySelectorAll('g.staff')]
      .filter((staff) => staff.querySelector('rect.StaffLines'))
      .map((staff) => staff.dataset.staff)).size));
}

// Bascule l'affichage d'une voix repérée par son libellé : la liste des voix
// peut être redessinée entre deux clics, donc ne pas supposer sa position.
async function toggleDisplayByName(page, name) {
  const clicked = await page.evaluate((label) => {
    const row = [...document.querySelectorAll('#parts-list .part-row')]
      .find((r) => r.querySelector('.part-name')?.textContent.trim() === label);
    const btn = row?.querySelector('.part-display');
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  }, name);
  if (!clicked) throw new Error(`interrupteur d’affichage introuvable pour « ${name} »`);
  await page.waitForFunction((label) => {
    const row = [...document.querySelectorAll('#parts-list .part-row')]
      .find((r) => r.querySelector('.part-name')?.textContent.trim() === label);
    return row?.querySelector('.part-display')?.getAttribute('aria-pressed') === 'false';
  }, name, { timeout: 10000, polling: 100 });
}

// Parcourt toutes les pages en mode horizontal (deux demi-pages par page) et
// relève le nombre de systèmes de chaque page rendue. Le rendu est asynchrone :
// chaque appui attend le SVG de la page suivante avant de relever, sinon la
// page serait retirée du DOM avant d'avoir été comptée.
async function walk(page) {
  const counts = new Map();
  const sample = async () => {
    for (const { page: number, systems } of await rendered(page)) {
      counts.set(number, Math.max(counts.get(number) ?? 0, systems));
    }
  };
  const atEnd = async () => {
    const info = await L.pageInfo(page);
    const half = await page.evaluate(() => {
      const wrapper = document.querySelector('#page-current .scroll-wrapper');
      const match = /translateX\(-([\d.]+)vw\)/.exec(wrapper?.style.transform || '');
      return match ? parseFloat(match[1]) : 0;
    });
    return info.page >= info.total && half === 0;
  };
  const start = async () => {
    await L.gotoPage(page, 1);
    await page.waitForFunction(() => {
      const onFirst = window.displayedPage() === 1;
      return onFirst && !!document.querySelector('#page-current .scroll-page[data-page="1"] svg');
    }, null, { timeout: 30000, polling: 100 });
    await page.waitForTimeout(200);
  };
  await start();
  await sample();
  let presses = 0;
  while (!(await atEnd())) {
    if (presses > 500) throw new Error('parcours non terminé après 500 pressions');
    await L.pageStep(page, 'right');
    // L'indicateur ne change qu'à la page entière (deux demi-pages) : attendre
    // plutôt que toutes les pages présentes aient leur SVG. displayView crée la
    // page suivante immédiatement ; son rendu est asynchrone.
    await page.waitForTimeout(150);
    await page.waitForFunction(() => {
      const pages = [...document.querySelectorAll('#page-current .scroll-page')];
      return pages.length > 0 && pages.every((div) => div.querySelector('svg'));
    }, null, { timeout: 30000, polling: 100 });
    await sample();
    presses++;
  }
  return { counts, presses, total: (await L.pageInfo(page)).total };
}

async function waitRendered(page) {
  await L.waitFirstSvg(page, 180000);
  await L.waitBackgroundLoaded(page, 300000);
  await page.waitForTimeout(600);
}

// En mode vertical, displayView crée d'un coup les pages de la fenêtre : leur
// rendu est asynchrone. Attendre que toutes aient leur SVG avant de relever.
async function waitDisplayedRendered(page) {
  await page.waitForFunction(() => {
    const pages = [...document.querySelectorAll('#page-current .scroll-page')];
    return pages.length >= 1 && pages.every((div) => div.querySelector('svg'));
  }, null, { timeout: 180000, polling: 100 });
}

async function checkAll(page, results, label, pageName, expectedTotal) {
  const currentMode = await mode(page);
  const { counts, presses, total } = await walk(page);
  const entries = [...counts.entries()];
  const tooMany = entries.filter(([, systems]) => systems > 1);
  const complete = counts.size === total;
  const totalOk = expectedTotal == null || total === expectedTotal;
  L.record(results, label, pageName,
    currentMode === 'horizontal' && complete && tooMany.length === 0 && totalOk ? 'OK' : 'ÉCHEC',
    `mode ${currentMode}, ${counts.size}/${total} page(s) relevée(s) en ${presses} appui(s), ` +
    `systèmes ${entries.map(([p, n]) => `${p}:${n}`).join(' ')}` +
    (tooMany.length ? ` — pages à plusieurs systèmes : ${tooMany.map(([p, n]) => `${p}:${n}`).join(', ')}` : '') +
    (expectedTotal != null && !totalOk ? ` — total ${total} au lieu de ${expectedTotal}` : '') +
    (complete ? '' : ' — toutes les pages n’ont pas été rendues'));
  return { total, presses };
}

// Configuration dense pour le défilement vertical en mode horizontal : le
// système rendu est plus haut que la zone de lecture (zoom 40, fenêtre basse),
// sans dépendre d'un système à plusieurs portées dans une grande fenêtre.
const DENSE_VIEWPORT = { width: 1000, height: 180 };
const DENSE_ZOOM = 40;

async function denseScrollState(page) {
  return page.evaluate(() => {
    const slot = document.getElementById('page-current');
    const max = slot.scrollHeight - slot.clientHeight;
    return {
      page: window.displayedPage(),
      top: Math.round(slot.scrollTop),
      max,
      ratio: max > 0 ? slot.scrollTop / max : 0,
    };
  });
}

// Glissement vertical à la souris dans la zone de tap gauche. deltaY > 0
// pousse le contenu vers le haut (scrollTop augmente). Les coordonnées sont
// prises dans le slot, pas dans la fenêtre : la barre du bas réduit sa hauteur.
async function dragVertically(page, deltaY) {
  const g = await page.evaluate(() => {
    const rect = document.getElementById('page-current').getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });
  const x = g.left + g.width * 0.1;
  const startY = g.top + g.height * 0.6;
  const endY = Math.max(g.top + 4, Math.min(g.top + g.height - 4, startY - deltaY));
  await page.mouse.move(x, startY);
  await page.mouse.down();
  await page.mouse.move(x, endY, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

async function runDenseScrollCase(browser, url, pageName, results) {
  const ctx = await browser.newContext({ viewport: DENSE_VIEWPORT });
  await L.forceLanguage(ctx);
  await ctx.addInitScript((zoom) => {
    try {
      const settings = JSON.parse(localStorage.getItem('musica-settings') || '{}');
      settings.zoom = zoom;
      settings.layout = 'horizontal';
      localStorage.setItem('musica-settings', JSON.stringify(settings));
    } catch (e) { /* stockage absent */ }
  }, DENSE_ZOOM);
  const { page, errors } = await L.newPage(browser, url, {
    pageName, context: ctx, viewport: DENSE_VIEWPORT,
  });
  try {
    await L.waitReady(page);
    await L.importFile(page, L.FILES.byrdMscz);
    await waitRendered(page);

    const start = await denseScrollState(page);
    if ((await mode(page)) !== 'horizontal' || start.max <= 8) {
      L.record(results, '10. Glissement vertical en horizontal : contenu plus haut que la fenêtre', pageName,
        'ÉCHEC', `mode ${await mode(page)}, dépassement ${start.max} px`);
      return;
    }

    // Le geste sur la zone de tap doit faire défiler le slot, pas changer de
    // page : un appui sans déplacement reste un changement de page.
    await dragVertically(page, start.max * 0.6);
    const dragged = await denseScrollState(page);
    L.record(results, '10. Glissement vertical sur la zone de tap : la vue défile sans changer de page', pageName,
      dragged.top > start.top + 8 && dragged.page === start.page ? 'OK' : 'ÉCHEC',
      `page ${start.page} -> ${dragged.page}, scrollTop ${start.top} -> ${dragged.top} / ${dragged.max}`);

    // Deux appuis à droite : la page affichée ne change qu'à la deuxième
    // demi-page. Le décalage obtenu au geste doit être conservé.
    const next = dragged.page + 1;
    const g = await page.evaluate(() => {
      const rect = document.getElementById('page-current').getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    });
    const tapX = g.left + g.width * 0.9;
    const tapY = g.top + g.height * 0.5;
    await page.mouse.click(tapX, tapY);
    await page.waitForTimeout(500);
    await page.mouse.click(tapX, tapY);
    let changed = true;
    try {
      await L.waitPage(page, next, 30000);
    } catch (e) {
      changed = false;
    }
    await page.waitForTimeout(600);
    const afterNext = await denseScrollState(page);
    L.record(results, '10. Changement de page après un glissement vertical : le décalage est conservé', pageName,
      changed && afterNext.ratio > 0.05 && Math.abs(afterNext.ratio - dragged.ratio) < 0.12 ? 'OK' : 'ÉCHEC',
      `page ${dragged.page} -> ${afterNext.page} (attendu ${next}), ` +
      `ratio ${dragged.ratio.toFixed(3)} -> ${afterNext.ratio.toFixed(3)}`);

    // Saut de page (setScrollPos) après un nouveau geste : la position capturée
    // doit être celle du geste, pas celle du changement de page précédent.
    const targetTop = Math.round(afterNext.max * 0.25);
    await dragVertically(page, targetTop - afterNext.top);
    const redragged = await denseScrollState(page);
    const jump = redragged.page + 1;
    L.record(results, '10. Saut de page après un glissement vertical : le décalage du geste est capturé', pageName,
      redragged.top > 0 && Math.abs(redragged.ratio - afterNext.ratio) > 0.12 ? 'OK' : 'ÉCHEC',
      `geste : ratio ${afterNext.ratio.toFixed(3)} -> ${redragged.ratio.toFixed(3)}`);
    await L.gotoPage(page, jump);
    let jumped = true;
    try {
      await L.waitPage(page, jump, 30000);
    } catch (e) {
      jumped = false;
    }
    await page.waitForTimeout(600);
    const afterJump = await denseScrollState(page);
    L.record(results, '10. Saut de page après un glissement vertical : le décalage est conservé', pageName,
      jumped && afterJump.ratio > 0.05 && Math.abs(afterJump.ratio - redragged.ratio) < 0.12 ? 'OK' : 'ÉCHEC',
      `page ${redragged.page} -> ${afterJump.page} (attendu ${jump}), ` +
      `ratio ${redragged.ratio.toFixed(3)} -> ${afterJump.ratio.toFixed(3)}`);
  } finally {
    await ctx.close();
  }
  const relevant = L.summarize(errors);
  L.record(results, '6. Erreurs JS (défilement vertical horizontal)', pageName,
    relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
}

async function runPage(browser, url, pageName, results) {
  const { ctx, page, errors } = await openWithZoom(browser, url, pageName);
  try {
    await L.waitReady(page);
    await L.importFile(page, L.FILES.byrdMscz);
    await waitRendered(page);

    const first = await checkAll(page, results,
      '10. Mode horizontal : une page = un système sur toutes les pages (Byrd 1200×800, zoom 40)',
      pageName);

    // Surlignage horizontal : le rectangle de fond reste dans la page affichée
    // quand le suivi change de page (wrapper translaté en vw).
    await L.openSettings(page);
    await page.check('#highlight-measure');
    await L.closeSettings(page);
    await page.click('#transport-play');
    await page.waitForFunction(() => window.__musicaPlaybackState?.().state === 'playing',
      null, { timeout: 60000, polling: 100 });
    await page.waitForSelector('#page-current .measure-highlight', { timeout: 60000 });
    const highlightAt = async () => page.evaluate(() => {
      const rect = document.querySelector('#page-current .measure-highlight');
      const pageDiv = rect?.closest('.scroll-page');
      return {
        key: window.__musicaMeasureHighlightState().key,
        current: window.__musicaPlaybackCurrentMark().id,
        rectPage: pageDiv ? parseInt(pageDiv.dataset.page, 10) : null,
        displayed: window.displayedPage(),
      };
    });
    const hStart = await highlightAt();
    await page.$eval('#transport-seek', (el) => {
      el.value = '500';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    let moved = true;
    try {
      await page.waitForFunction((prev) => window.displayedPage() !== prev,
        hStart.displayed, { timeout: 30000, polling: 100 });
    } catch {
      moved = false;
    }
    await page.waitForTimeout(400);
    const hMoved = await highlightAt();
    L.record(results, '10. Mode horizontal : la mesure surlignée reste sur la page affichée', pageName,
      moved && hStart.key != null && String(hStart.key) === String(hStart.current) &&
        hStart.rectPage === hStart.displayed &&
        hMoved.key != null && String(hMoved.key) === String(hMoved.current) &&
        hMoved.rectPage === hMoved.displayed ? 'OK' : 'ÉCHEC',
      `départ page ${hStart.displayed} / mesure ${hStart.key}, ` +
      `après saut page ${hMoved.displayed} / mesure ${hMoved.key}, ` +
      `rectangle sur la page ${hMoved.rectPage}`);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('s');
    await page.waitForTimeout(300);
    await L.gotoPage(page, 1);

    // Réouverture depuis la bibliothèque : le mode et la pagination doivent
    // être identiques, servis par les caches SVG et de lecture de la version
    // courante (une page mise en cache avec deux systèmes serait resservie).
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await L.waitReady(page, 60000);
    await page.waitForTimeout(400);
    await L.openLibraryEntry(page, 0);
    await waitRendered(page);
    await checkAll(page, results,
      '10. Réouverture depuis les caches : même pagination, toujours un système par page',
      pageName, first.total);

    // Forçage « Vertical » sur un fichier que « Auto » met en horizontal : la
    // mise en page naturelle revient (moins de pages, dont certaines à deux
    // systèmes) et le réglage est conservé. Revenir au début : le parcours
    // précédent a laissé la vue sur la dernière page.
    await L.gotoPage(page, 1);
    await page.waitForFunction(() => {
      const onFirst = window.displayedPage() === 1;
      return onFirst && !!document.querySelector('#page-current .scroll-page[data-page="1"] svg');
    }, null, { timeout: 30000, polling: 100 });
    await L.markSvg(page);
    await L.openSettings(page);
    await page.click('.layout-btn[data-layout="vertical"]', { timeout: 20000 });
    await page.waitForFunction(
      () => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
      null, { timeout: 120000, polling: 100 });
    await waitRendered(page);
    await waitDisplayedRendered(page);
    const forcedMode = await mode(page);
    const forced = await L.pageInfo(page);
    const forcedPages = await rendered(page);
    const forcedStored = await page.evaluate(
      () => JSON.parse(localStorage.getItem('musica-settings') || '{}').layout);
    await L.closeSettings(page);
    L.record(results, '10. Disposition « Vertical » forcée : mise en page naturelle du fichier horizontal', pageName,
      forcedMode === 'vertical' && forced.total < first.total && forcedPages.some((entry) => entry.systems > 1) &&
        forcedStored === 'vertical' ? 'OK' : 'ÉCHEC',
      `mode ${forcedMode}, ${forced.total} page(s) (horizontal : ${first.total}), ` +
      `systèmes ${forcedPages.map((entry) => `${entry.page}:${entry.systems}`).join(' ')}, réglage ${forcedStored}`);

    // Retour à « Auto » : le fichier redevient horizontal, et les pages mises
    // en cache pour la mise en page naturelle ne sont pas resservies.
    await L.markSvg(page);
    await L.openSettings(page);
    await page.click('.layout-btn[data-layout="auto"]', { timeout: 20000 });
    await page.waitForFunction(
      () => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
      null, { timeout: 120000, polling: 100 });
    await waitRendered(page);
    const autoMode = await mode(page);
    const auto = await L.pageInfo(page);
    await L.closeSettings(page);
    L.record(results, '10. Retour à « Auto » : le fichier redevient horizontal', pageName,
      autoMode === 'horizontal' && auto.total === first.total ? 'OK' : 'ÉCHEC',
      `mode ${autoMode}, ${auto.total} page(s) (attendu ${first.total})`);

    // Masquer deux voix change le nombre de portées et la pagination : le
    // rechargement qui suit redécide la disposition sur la première page. La
    // gravure part de la source d'origine (excludeParts) : les systèmes, moins
    // hauts, tiennent à deux sur la première page, donc le mode devient
    // vertical (règle de loadMovement) avec moins de pages. Le mode n'est pas
    // figé pour le fichier. Comparer les portées par système et non le total
    // affiché : le mode vertical montre plus de pages à la fois.
    const beforeMaskStaves = await firstPageStaves(page);
    await L.markSvg(page);
    await L.openSettings(page);
    await page.waitForFunction(
      () => document.querySelectorAll('#parts-list .part-row').length >= 2,
      null, { timeout: 30000, polling: 100 });
    const firstTwoVoices = await page.$$eval('#parts-list .part-row .part-name',
      (els) => els.slice(0, 2).map((el) => el.textContent.trim()));
    await toggleDisplayByName(page, firstTwoVoices[0]);
    await toggleDisplayByName(page, firstTwoVoices[1]);
    // Les deux masquages précèdent la fermeture des réglages : un seul
    // rechargement, donc l'attente du marqueur porte sur le rendu final.
    await L.closeSettings(page);
    await page.waitForFunction(
      () => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
      null, { timeout: 120000, polling: 100 });
    await waitRendered(page);
    await waitDisplayedRendered(page);
    const maskedMode = await mode(page);
    const masked = await L.pageInfo(page);
    const maskedStaves = await firstPageStaves(page);
    const maskedPages = await rendered(page);
    L.record(results, '10. Après masquage de deux voix : les deux voix disparaissent et la pagination est recalculée', pageName,
      maskedMode === 'vertical' && maskedStaves.length > 1 &&
        masked.total > 0 && masked.total < first.total &&
        beforeMaskStaves.length === 1 &&
        maskedStaves.every((count) => count > 0 && count < beforeMaskStaves[0]) ? 'OK' : 'ÉCHEC',
      `mode ${maskedMode}, ${masked.total} page(s) (avant ${first.total}), ` +
      `portées par système en page 1 : ${beforeMaskStaves.join('+')} → ${maskedStaves.join('+')}, ` +
      `systèmes ${maskedPages.map((entry) => `${entry.page}:${entry.systems}`).join(' ')}`);

    // Nouvelle session avec les deux voix toujours masquées : la variante de
    // voix fait partie de la clé de cache. Les pages de la variante sans
    // masquage (un système par page, plus de pages) ne doivent pas être
    // resservies.
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await L.waitReady(page, 60000);
    await page.waitForTimeout(400);
    await L.openLibraryEntry(page, 0);
    await waitRendered(page);
    await L.gotoPage(page, 1);
    await page.waitForFunction(() => {
      const onFirst = window.displayedPage() === 1;
      return onFirst && !!document.querySelector('#page-current .scroll-page[data-page="1"] svg');
    }, null, { timeout: 30000, polling: 100 });
    await waitDisplayedRendered(page);
    const sessionMode = await mode(page);
    const session = await L.pageInfo(page);
    const sessionStaves = await firstPageStaves(page);
    L.record(results, '10. Nouvelle session avec les deux voix masquées : pas les pages de l’autre variante en cache', pageName,
      sessionMode === maskedMode && session.total === masked.total && session.total !== first.total &&
        sessionStaves.join('+') === maskedStaves.join('+') &&
        sessionStaves.join('+') !== beforeMaskStaves.join('+') ? 'OK' : 'ÉCHEC',
      `mode ${sessionMode}, ${session.total} page(s) (masqué ${masked.total}, sans masquage ${first.total}), ` +
      `portées par système ${sessionStaves.join('+')} (attendu ${maskedStaves.join('+')}, ` +
      `sans masquage ${beforeMaskStaves.join('+')})`);

    // Fichier vertical ensuite, dans la même application : le mode est
    // redécidé par fichier et sa première page a plusieurs systèmes. Le SVG
    // marqué garantit d'attendre le nouveau fichier et non l'ancien, encore
    // affiché pendant la lecture des fichiers importés.
    await L.markSvg(page);
    await L.importFile(page, L.FILES.telemannXml);
    await page.waitForFunction(
      () => !document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'),
      null, { timeout: 30000, polling: 100 });
    await waitRendered(page);
    const verticalMode = await mode(page);
    const firstPageSystems = (await rendered(page)).find((entry) => entry.page === 1)?.systems ?? 0;
    const verticalOk = verticalMode === 'vertical' && firstPageSystems > 1;
    L.record(results, '10. Fichier vertical ensuite : deux systèmes ou plus par page', pageName,
      verticalOk ? 'OK' : 'ÉCHEC',
      `mode ${verticalMode}, ${firstPageSystems} système(s) sur la page 1 (Telemann 1200×800, zoom 40)`);

    // Cas dense, dans son propre contexte : le zoom et la petite fenêtre
    // rendent le système plus haut que la zone de lecture.
    await runDenseScrollCase(browser, url, pageName, results);

    const relevant = L.summarize(errors);
    L.record(results, '6. Erreurs JS (mode horizontal)', pageName,
      relevant.length ? 'ÉCHEC' : 'OK', relevant.join(' | '));
  } catch (e) {
    L.record(results, '10. Mode horizontal (une page = un système)', pageName,
      'ÉCHEC', 'exception du test : ' + e.message);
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
  console.log('\n=== RÉSUMÉ S10 ===');
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})();
