// Harnais de test Cantus — serveur local et aides Playwright.
// Aucun fichier de src/, pwa/ ni build.js n'est modifié par ces tests.
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PW = path.join(ROOT, 'node_modules/playwright');
const { chromium } = require(PW);

// Données de test stables, hors de tout répertoire temporaire de session.
const DATA = process.env.CANTUS_TEST_DATA || path.join(os.homedir(), '.local/share/cantus/test-data');
const FILES = {
  telemannXml: path.join(DATA, 'telemann/telemann-sonatas-for-two-recorders.xml'),
  bachXml: path.join(DATA, 'bach/Magnificat_Bach.xml'),
  bachMxl: path.join(DATA, 'downloads/Magnificat_Bach.mxl'),
  byrdMscz: path.join(DATA, 'downloads/Ave_Verum_Corpus_-_William_Byrd.mscz'),
  faureMscz: path.join(DATA, 'downloads/Cantique de Jean Racine - Fauré.mscz'),
  laFouleMxl: path.join(ROOT, 'La_foule.mxl'),
  // Fixture synthétique : deux parties, chacune dans un part-group.
  suiviGroupesXml: path.join(__dirname, 'fixtures', 'suivi-groupes.xml'),
  // Fixture synthétique avec paroles : une portée, une syllabe par note.
  parolesXml: path.join(__dirname, 'fixtures', 'paroles.xml'),
  magnificatDir: path.join(DATA, 'magnificat'),
  // Lot CC0 de trois fichiers LilyPond liés (deux .ly partagent noaten.ily).
  lyIncludesDir: path.join(__dirname, 'fixtures', 'alde-friezen'),
  // Fichier réel du 1er mouvement du Magnificat de Bach (bug de boucle de
  // lecture signalé sur la version publiée 821b248).
  magnificatBachMscz: path.join(DATA, 'magnificat-bach/01- Magnificat.mscz'),
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.css': 'text/css',
  '.ogg': 'audio/ogg',
};

// Sert un dossier dist. Les requêtes sont journalisées pour diagnostiquer
// les tests hors ligne.
function startServer(dist = DIST, { log = false } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    let rel = urlPath === '/' ? '/index.html' : urlPath;
    const file = path.normalize(path.join(dist, rel));
    if (!file.startsWith(dist)) {
      res.writeHead(403);
      return res.end();
    }
    if (log) requests.push(urlPath);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('404');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, requests, url: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function launch() {
  return chromium.launch({ executablePath: process.env.CHROMIUM });
}

// Langue des scénarios : leurs assertions portent sur les textes français.
// Elle est forcée par la préférence de l'application (localStorage), dans
// chaque contexte, pour ne dépendre ni de navigator.languages ni d'un
// rechargement. Un test qui vérifie la détection par le navigateur passe
// `language: null` à newPage et fournit un contexte à la locale voulue.
const TEST_LANGUAGE = 'fr';
// CANTUS_TEST_ENGINE=verovio force le réglage du moteur de rendu dans chaque
// contexte : la campagne peut ainsi tourner sous les deux moteurs sans modifier
// les scénarios. Sans variable, le défaut de l'application (scoretk) s'applique.
const TEST_ENGINE = process.env.CANTUS_TEST_ENGINE || null;

async function forceLanguage(ctx, language = TEST_LANGUAGE) {
  await ctx.addInitScript((code) => {
    try {
      localStorage.setItem('musica-language', code);
    } catch (e) {
      // page sans localStorage (about:blank) : sans effet
    }
  }, language);
  if (TEST_ENGINE) {
    await ctx.addInitScript((engine) => {
      try {
        const settings = JSON.parse(localStorage.getItem('musica-settings') || '{}');
        settings.renderEngine = engine;
        localStorage.setItem('musica-settings', JSON.stringify(settings));
      } catch (e) {
        // page sans localStorage : sans effet
      }
    }, TEST_ENGINE);
  }
  return ctx;
}

// CANTUS_TEST_PAGES : liste de pages séparées par des virgules (défaut :
// index.html,spa.html). Les scénarios parcourent L.PAGES ; une page inconnue
// est une erreur de configuration, pas un silence.
const ALL_PAGES = ['index.html', 'spa.html'];
const PAGES_RAW = process.env.CANTUS_TEST_PAGES;
const PAGES = PAGES_RAW
  ? [...new Set(PAGES_RAW.split(',').map((p) => p.trim()).filter(Boolean))]
  : ALL_PAGES.slice();
if (PAGES.length === 0 || PAGES.some((p) => !ALL_PAGES.includes(p))) {
  console.error(`CANTUS_TEST_PAGES : pages inconnues ou vide « ${PAGES_RAW} » (attendu : ${ALL_PAGES.join(', ')})`);
  process.exit(2);
}

// CANTUS_TEST_ONLY : motif JS (insensible à la casse) appliqué aux libellés
// des assertions et aux noms des blocs de plus haut niveau. Les assertions
// qui ne correspondent pas sont comptées SAUTÉ, jamais OK. Quand un scénario
// enchaîne des étapes dépendantes, run() saute le bloc entier si aucune de ses
// étiquettes ne correspond : c'est ce qui évite les longues attentes Playwright.
const ONLY_RAW = process.env.CANTUS_TEST_ONLY || '';
let ONLY_RE = null;
if (ONLY_RAW) {
  try {
    ONLY_RE = new RegExp(ONLY_RAW, 'i');
  } catch (e) {
    console.error(`CANTUS_TEST_ONLY : motif invalide « ${ONLY_RAW} » (${e.message})`);
    process.exit(2);
  }
}

// Ouvre une page et collecte les erreurs JS (pageerror + console.error)
async function newPage(browser, url, {
  pageName = 'index.html',
  viewport = { width: 500, height: 900 },
  context,
  language = TEST_LANGUAGE,
} = {}) {
  const ctx = context || await browser.newContext({ viewport });
  if (language) await forceLanguage(ctx, language);
  if (context) context.setDefaultTimeout?.(0);
  const page = await ctx.newPage();
  await page.setViewportSize(viewport);
  const errors = [];
  // Erreurs JS seules : un échec réseau (attendu hors ligne) n'en est pas une
  const netFailures = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });
  page.on('requestfailed', (r) => {
    netFailures.push(`${r.url()} ${r.failure()?.errorText || ''}`);
  });
  const target = `${url}/${pageName}`;
  await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 });
  return { page, ctx, errors, netFailures, target };
}

async function waitReady(page, timeout = 60000) {
  await page.waitForFunction(() => {
    const el = document.getElementById('overlay-loading');
    return el && el.classList.contains('hidden');
  }, null, { timeout });
}

// Playwright n'attend pas la promesse renvoyée par le prédicat d'un
// waitForFunction async : cette promesse est toujours vraie et l'attente rend
// la main immédiatement, même quand la condition est fausse. Cette attente
// interroge donc la page par page.evaluate (qui attend la promesse), avec une
// échéance et un intervalle explicites.
async function waitUntil(page, predicate, { timeout, interval = 500, what }) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await page.evaluate(predicate)) return;
    if (Date.now() >= deadline) {
      throw new Error(`${what} : délai de ${timeout} ms dépassé`);
    }
    await page.waitForTimeout(interval);
  }
}

// Attend le premier SVG affiché. Renvoie aussi l'état du chargement de fond
// au moment où le SVG apparaît.
async function waitFirstSvg(page, timeout = 120000) {
  const t0 = Date.now();
  await page.waitForSelector('#page-current .scroll-page svg', { timeout });
  const state = await page.evaluate(() => ({
    pageNumber: document.getElementById('page-number')?.textContent || '',
    backgroundLoading: !document.getElementById('loading-indicator')?.classList.contains('hidden'),
    svgCount: document.querySelectorAll('#page-current .scroll-page svg').length,
  }));
  return { ms: Date.now() - t0, ...state };
}

async function pageInfo(page) {
  return page.evaluate(() => {
    const el = document.getElementById('page-number');
    const dsPage = Number(el?.dataset.page);
    const dsTotal = Number(el?.dataset.pageCount);
    const dsMeasure = Number(el?.dataset.measure);
    const dsMeasureTotal = Number(el?.dataset.measureCount);
    const slot = document.getElementById('page-current');
    return {
      page: Number.isFinite(dsPage) ? dsPage : null,
      total: Number.isFinite(dsTotal) ? dsTotal : null,
      measure: Number.isFinite(dsMeasure) ? dsMeasure : null,
      measureTotal: Number.isFinite(dsMeasureTotal) ? dsMeasureTotal : null,
      indicator: el?.textContent || '',
      scrollTop: Math.round(slot.scrollTop),
      scrollHeight: slot.scrollHeight,
      clientHeight: slot.clientHeight,
      svgCount: slot.querySelectorAll('.scroll-page svg').length,
      loadingHidden: document.getElementById('loading-indicator')?.classList.contains('hidden'),
      overlayHidden: document.getElementById('overlay-loading')?.classList.contains('hidden'),
      importHidden: document.getElementById('import-section')?.classList.contains('hidden'),
      libraryHidden: document.getElementById('library-overlay')?.classList.contains('hidden'),
      errorText: document.getElementById('protocol-error')?.textContent || '',
      errorVisible: document.getElementById('protocol-error')?.style.display === 'block',
    };
  });
}

async function waitPage(page, expected, timeout = 60000) {
  await page.waitForFunction((p) => {
    const el = document.getElementById('page-number');
    return Number(el?.dataset.page) === p;
  }, expected, { timeout, polling: 200 });
}

async function waitTotalAtLeast(page, n, timeout = 300000) {
  await page.waitForFunction((minimum) => {
    const el = document.getElementById('page-number');
    return Number(el?.dataset.pageCount) >= minimum;
  }, n, { timeout, polling: 300 });
}

async function waitBackgroundLoaded(page, timeout = 300000) {
  await page.waitForFunction(() => {
    const el = document.getElementById('loading-indicator');
    return el && el.classList.contains('hidden');
  }, null, { timeout, polling: 300 });
}

// Donnée externe absente (CANTUS_TEST_DATA non monté en CI) : on saute le
// scénario proprement au lieu de le faire échouer. Les fixtures du dépôt ne
// passent pas par ce chemin.
function isExternalData(file) {
  const resolved = path.resolve(String(file));
  return resolved === path.resolve(FILES.laFouleMxl) || resolved.startsWith(path.resolve(DATA) + path.sep);
}

function skipScenario(reason) {
  const line = `[SAUTÉ] ${SCRIPT} — ${reason}\n`;
  try { fs.writeSync(1, line); } catch (e) {}
  assertions++;
  process.exit(0);
}

function requireExternalFile(file) {
  const target = String(file);
  if (fs.existsSync(target)) return target;
  if (isExternalData(target)) {
    const label = target.startsWith(DATA + path.sep) ? path.relative(DATA, target) : path.basename(target);
    skipScenario(`donnée de test absente : ${label} (CANTUS_TEST_DATA=${DATA})`);
  }
  throw new Error(`fichier de test introuvable : ${target}`);
}

async function importFile(page, file) {
  requireExternalFile(file);
  await page.setInputFiles('#file-input', file);
}

async function importFiles(page, files) {
  for (const f of [].concat(files)) requireExternalFile(f);
  await page.setInputFiles('#file-input', files);
}

async function importFolder(page, dir) {
  requireExternalFile(dir);
  await page.setInputFiles('#folder-input', dir);
}

async function openLibrary(page) {
  const visible = await page.evaluate(() => !document.getElementById('library-overlay').classList.contains('hidden'));
  if (!visible) await page.click('#btn-library');
  await page.waitForFunction(() => !document.getElementById('library-overlay').classList.contains('hidden'), null, { timeout: 10000 });
  await page.waitForSelector('#library-list .library-item, #library-list .library-empty', { timeout: 10000 });
}

async function libraryEntries(page) {
  return page.$$eval('#library-list .library-item', (items) => items.map((it) => ({
    name: it.querySelector('.library-item-name')?.textContent?.trim(),
    meta: it.querySelector('.library-item-date')?.textContent?.trim(),
  })));
}

async function openLibraryEntry(page, index = 0) {
  await openLibrary(page);
  await page.click(`#library-list .library-item:nth-child(${index + 1}) .library-item-info`);
}

async function deleteLibraryEntry(page, index = 0) {
  await openLibrary(page);
  await page.click(`#library-list .library-item:nth-child(${index + 1}) .library-item-delete`);
  await page.waitForTimeout(300);
}

async function openSettings(page) {
  const visible = await page.evaluate(() => !document.getElementById('settings-overlay').classList.contains('hidden'));
  if (!visible) {
    await page.click('#btn-menu');
    await page.waitForSelector('#command-menu:not(.hidden)', { timeout: 10000 });
    await page.click('#menu-settings');
  }
  await page.waitForFunction(() => !document.getElementById('settings-overlay').classList.contains('hidden'), null, { timeout: 10000 });
}

async function closeSettings(page) {
  await page.click('#settings-close');
  await page.waitForFunction(() => document.getElementById('settings-overlay').classList.contains('hidden'), null, { timeout: 10000 });
}

async function staffHeights(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return null;
    return Array.from(svg.querySelectorAll('g.staff'))
      .filter((s) => s.querySelector('rect.StaffLines'))
      .map((s) => Math.round(s.getBoundingClientRect().height * 100) / 100);
  });
}

async function partRows(page) {
  return page.$$eval('#parts-list .part-row', (rows) => rows.map((r) => {
    const display = r.querySelector('.part-display');
    const sound = r.querySelector('.part-sound');
    const size = r.querySelector('select.part-size');
    const volume = r.querySelector('select.part-volume');
    return {
      name: r.querySelector('.part-name')?.textContent?.trim(),
      displayed: display?.getAttribute('aria-pressed') === 'true',
      displayDisabled: !!display?.disabled,
      played: sound?.getAttribute('aria-pressed') === 'true',
      soundDisabled: !!sound?.disabled,
      size: size?.value,
      sizeDisabled: !!size?.disabled,
      volume: volume?.value,
      volumeDisabled: !!volume?.disabled,
      expanded: r.querySelector('.part-expand')?.getAttribute('aria-expanded') === 'true',
    };
  }));
}

// Marque le SVG affiché pour prouver qu'il n'est pas re-rendu.
async function markSvg(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    if (!svg) return false;
    svg.setAttribute('data-test-mark', '1');
    return true;
  });
}

async function markerPresent(page) {
  return page.evaluate(() => !!document.querySelector('#page-current .scroll-page svg[data-test-mark="1"]'));
}

// État du défilement : positions des systèmes et des pages, en coordonnées
// de défilement du slot.
async function scrollState(page) {
  return page.evaluate(() => {
    const slot = document.getElementById('page-current');
    const base = slot.getBoundingClientRect().top - slot.scrollTop;
    const systems = [...slot.querySelectorAll('.scroll-page svg g.system')]
      .map((g) => Math.round((g.getBoundingClientRect().top - base) * 10) / 10);
    const pages = [...slot.querySelectorAll('.scroll-page')].map((d) => ({
      page: parseInt(d.dataset.page, 10),
      top: Math.round(d.getBoundingClientRect().top - base),
      hasSvg: !!d.querySelector('svg'),
    }));
    const el = document.getElementById('page-number');
    return {
      page: Number.isFinite(Number(el?.dataset.page)) ? Number(el.dataset.page) : null,
      total: Number.isFinite(Number(el?.dataset.pageCount)) ? Number(el.dataset.pageCount) : null,
      top: Math.round(slot.scrollTop),
      clientHeight: slot.clientHeight,
      scrollHeight: slot.scrollHeight,
      systems,
      pages,
    };
  });
}

async function resetScrollTop(page) {
  await page.evaluate(() => { document.getElementById('page-current').scrollTop = 0; });
  await page.waitForTimeout(300);
}

async function staffCount(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#page-current .scroll-page svg');
    return svg ? svg.querySelectorAll('g.staff').length : 0;
  });
}

async function tap(page, side) {
  const x = side === 'left' ? 60 : side === 'right' ? 440 : 250;
  await page.mouse.click(x, 450);
}

// Saut de page par la fonction de navigation (le sélecteur de la barre saisit
// désormais des mesures). Les scénarios qui vérifient la boîte elle-même
// passent par #page-number.
async function gotoPage(page, number) {
  await page.evaluate((n) => window.goToPage(n), number);
  await page.waitForTimeout(300);
}

// Saut de mesure par la boîte « Aller à la mesure ».
async function gotoMeasure(page, number, movementIndex = null) {
  await page.click('#page-number');
  await page.waitForSelector('#page-jump:not(.hidden)', { timeout: 10000 });
  if (movementIndex !== null) {
    await page.selectOption('#page-jump-movement', String(movementIndex));
  }
  await page.fill('#page-jump-input', String(number));
  await page.click('#page-jump-confirm');
  await page.waitForFunction(() => document.getElementById('page-jump').classList.contains('hidden'),
    null, { timeout: 10000 });
  await page.waitForTimeout(300);
}

// Tourne la page par la fonction de navigation de l'app. Les flèches ne le
// font plus : elles déplacent la lecture de ±5 s.
async function pageStep(page, dir) {
  await page.evaluate((d) => {
    if (d === 'right') window.goNext(); else window.goPrev();
  }, dir);
}

// Attend que la page affichée change (utile pour la navigation)
async function waitPageChange(page, from, timeout = 30000) {
  await page.waitForFunction((prev) => {
    const el = document.getElementById('page-number');
    return Number(el?.dataset.page) !== prev;
  }, from, { timeout, polling: 100 });
}

function summarize(errors) {
  // Les 404 de favicon n'ont pas d'incidence ; on garde tout le reste.
  return errors.filter((e) => !/favicon\.ico.*404|404.*favicon\.ico/i.test(e));
}

// Compteurs globaux du scénario courant : tout appel à record() en ÉCHEC
// rend le script fautif, même si le scénario a été interrompu proprement et
// que son IIFE se termine sans exception.
let assertions = 0;
let failures = 0;
const SCRIPT = path.basename(process.argv[1] || 'scénario');

function record(results, scenario, pageName, outcome, detail = '') {
  // Les échecs restent des échecs, même hors filtre : une exception dans un
  // bloc retenu ne doit jamais être masquée par CANTUS_TEST_ONLY.
  if (ONLY_RE && outcome !== 'ÉCHEC' && !ONLY_RE.test(scenario)) {
    outcome = 'SAUTÉ';
    detail = `filtre CANTUS_TEST_ONLY${detail ? ' — ' + detail : ''}`;
  }
  results.push({ scenario, page: pageName, outcome, detail });
  assertions++;
  if (outcome === 'ÉCHEC') failures++;
  const line = `[${outcome}] ${scenario} (${pageName})${detail ? ' — ' + detail : ''}`;
  console.log(line);
}

// Bloc de plus haut niveau d'un scénario : `L.run('runX', runX, ...args)`
// n'exécute le bloc que si CANTUS_TEST_ONLY concerne son nom ou l'une des
// étiquettes de ses assertions. Les étiquettes sont repérées dans le source
// du scénario (L.record(results, 'étiquette', ...)) : aucun navigateur n'est
// ouvert pour un bloc écarté, et une ligne SAUTÉ est comptée par assertion.
// Sans étiquette repérable (libellé calculé), le bloc est exécuté et record()
// marque lui-même les assertions non concernées.
let labelsCache = null;
function labelsByFunction() {
  if (labelsCache) return labelsCache;
  labelsCache = new Map();
  let source;
  try {
    source = fs.readFileSync(path.resolve(process.argv[1] || ''), 'utf8');
  } catch (e) {
    return labelsCache;
  }
  let current = null;
  for (const line of source.split('\n')) {
    const fn = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(line);
    if (fn) current = fn[1];
    const call = /\bL\.record\(\s*(?:results\s*,\s*)?(['"])((?:\\.|(?!\1)[^\\])*)\1/.exec(line);
    if (call && current) {
      const labels = labelsCache.get(current) || [];
      labels.push(call[2].replace(/\\(['"\\])/g, '$1'));
      labelsCache.set(current, labels);
    }
  }
  return labelsCache;
}

async function run(name, fn, ...args) {
  if (!ONLY_RE) return fn(...args);
  const labels = labelsByFunction().get(name) || [];
  if (labels.length === 0 || ONLY_RE.test(name) || labels.some((label) => ONLY_RE.test(label))) {
    return fn(...args);
  }
  const results = args.find((arg) => Array.isArray(arg)) || [];
  const pageName = args.find((arg) => typeof arg === 'string' && /\.html$/.test(arg)) || '(page)';
  for (const label of labels) {
    record(results, label, pageName, 'SAUTÉ', 'bloc écarté par CANTUS_TEST_ONLY');
  }
}

// Convention : un scénario sort en code 1 dès qu'une assertion a échoué.
// beforeExit laisse le temps aux sorties console de se vider (et à
// browser.close()/server.close() de finir) ; on ne masque pas un code déjà
// non nul (crash, exception non gérée).
process.on('beforeExit', (code) => {
  if (failures > 0 && code === 0) {
    console.error(`\n${failures} assertion(s) en échec sur ${assertions} : code de sortie 1.`);
    process.exitCode = 1;
  }
});

// Bilan du scénario, écrit de façon SYNCHRONE dans le descripteur 1 : il
// part même si le processus appelle process.exit() juste après, et il ne
// dépend pas du vidage asynchrone de stdout (tube de run.sh). run.sh relit
// ce nombre et le compare aux lignes [OK]/[ÉCHEC]/[SAUTÉ] du journal : un
// écart signale une sortie perdue, une assertion non journalisée ou une
// renumérotation de la campagne. Convention : une assertion = une ligne.
process.on('exit', (code) => {
  const line = `=== BILAN ${SCRIPT} : ${assertions} assertion(s), ${failures} échec(s) ===\n`;
  try {
    fs.writeSync(1, line);
  } catch (e) {
    // descripteur déjà fermé : rien à sauver
  }
  if (failures > 0 && code === 0) process.exitCode = 1;
});

module.exports = {
  ROOT, DIST, DATA, FILES, TEST_LANGUAGE, ALL_PAGES, PAGES, startServer, launch, newPage, forceLanguage,
  waitReady, waitUntil, waitFirstSvg, pageInfo, waitPage, waitTotalAtLeast,
  waitBackgroundLoaded, importFile, importFiles, importFolder,
  openLibrary, libraryEntries, openLibraryEntry, deleteLibraryEntry,
  openSettings, closeSettings, staffHeights, partRows,
  markSvg, markerPresent, tap, pageStep, waitPageChange, gotoPage, gotoMeasure,
  scrollState, resetScrollTop, staffCount,
  summarize, record, run, skipScenario, requireExternalFile, isExternalData,
  stats: () => ({ assertions, failures }),
};
