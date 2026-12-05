#!/usr/bin/env node
'use strict';

// Tests du jeton de rendu (tools/render-version.js) et de la purge unique des
// caches persistants (src/renderVersion.coffee). Le point sensible : une page
// gravée par l'ancien moteur ne doit jamais être resservie après une mise à
// jour, mais un moteur inchangé doit garder son cache d'une session à l'autre.
//
// Usage : node tests/unit/render-version.test.js (code 0 si tout passe, 1 sinon)

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const CoffeeScript = require('coffeescript');
const { renderVersion, RENDER_SOURCES } = require('../../tools/render-version');

const ROOT = path.join(__dirname, '..', '..');

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cantus-render-version-'));
  const scoretkPkg = path.join(root, 'scoretk');
  const classic = path.join(scoretkPkg, 'classic');
  fs.mkdirSync(classic, { recursive: true });
  fs.writeFileSync(path.join(scoretkPkg, 'package.json'), '{"name":"scoretk","version":"0.1.0"}');
  fs.writeFileSync(path.join(classic, 'scoretk-engrave.js'), 'glue v1\n');
  fs.writeFileSync(path.join(classic, 'scoretk_engrave.js'), 'glue v2\n');
  fs.writeFileSync(path.join(classic, 'scoretk_engrave_bg.wasm'), 'wasm v1\n');
  const verovioFile = path.join(root, 'verovio-toolkit-wasm.js');
  fs.writeFileSync(verovioFile, 'verovio v1\n');
  for (const name of RENDER_SOURCES) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `code ${name}\n`);
  }
  const options = {
    root,
    scoretkPkg,
    verovioFile,
    engineFiles: ['scoretk-engrave.js', 'scoretk_engrave.js', 'scoretk_engrave_bg.wasm'],
  };
  return { root, scoretkPkg, classic, verovioFile, options };
}

function makeLocalStorage(rows = {}) {
  const data = new Map(Object.entries(rows));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  };
}

function makeCaches({ reject = null } = {}) {
  const deleted = [];
  const opened = [];
  return {
    deleted,
    opened,
    delete(name) {
      deleted.push(name);
      if (reject && name === reject) return Promise.reject(new Error('purge impossible'));
      return Promise.resolve(true);
    },
    open(name) {
      opened.push(name);
      return Promise.resolve({ keys: () => Promise.resolve([]) });
    },
  };
}

function loadCoffee(file, globals, params) {
  const js = CoffeeScript.compile(fs.readFileSync(path.join(ROOT, 'src', file), 'utf8'), { bare: true });
  const mod = { exports: {} };
  const names = ['window', 'localStorage', 'caches', 'Request'];
  // eslint-disable-next-line no-new-func
  new Function(...names, 'module', 'exports', js)(
    ...names.map((name) => (name in params ? params[name] : globals[name])), mod, mod.exports
  );
  return mod.exports;
}

const SVG_NAME = 'musica-svg-cache-v7';
const LEGACY = ['musica-svg-cache-v1', 'musica-svg-cache-v2', 'musica-svg-cache-v3', 'musica-svg-cache-v4', 'musica-svg-cache-v5', 'musica-svg-cache-v6'];
const PLAYBACK_NAME = 'musica-playback-cache-v12';

function loadPurge({ token = 'r1-0.1.0-abcdef0123456789', stored, localStorage, caches }) {
  const win = {
    __musicaRenderVersion: token,
    __svgCache: { CACHE_NAME: SVG_NAME, LEGACY_CACHE_NAMES: LEGACY },
    __playbackCache: { CACHE_NAME: PLAYBACK_NAME },
  };
  const ls = localStorage || makeLocalStorage(stored === undefined ? {} : { 'musica-render-version': stored });
  const cs = caches || makeCaches();
  loadCoffee('renderVersion.coffee', {}, { window: win, localStorage: ls, caches: cs });
  return { api: win.__musicaRenderCache, win, ls, cs };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('jeton : déterministe, version lisible, 16 hex', () => {
  const fx = makeFixture();
  try {
    const a = renderVersion(fx.options);
    const b = renderVersion(fx.options);
    assert.strictEqual(a, b, 'un moteur inchangé doit donner le même jeton');
    assert.match(a, /^r3-0\.1\.0-[0-9a-f]{16}$/, a);
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('jeton : change avec la version du paquet, le moteur et le code de rendu', () => {
  const fx = makeFixture();
  try {
    const base = renderVersion(fx.options);

    fs.writeFileSync(path.join(fx.scoretkPkg, 'package.json'), '{"name":"scoretk","version":"0.2.0"}');
    assert.notStrictEqual(renderVersion(fx.options), base, 'version du paquet');
    fs.writeFileSync(path.join(fx.scoretkPkg, 'package.json'), '{"name":"scoretk","version":"0.1.0"}');

    fs.writeFileSync(path.join(fx.classic, 'scoretk_engrave_bg.wasm'), 'wasm v2\n');
    assert.notStrictEqual(renderVersion(fx.options), base, 'wasm d’engravement');
    fs.writeFileSync(path.join(fx.classic, 'scoretk_engrave_bg.wasm'), 'wasm v1\n');

    fs.writeFileSync(path.join(fx.classic, 'scoretk-engrave.js'), 'glue v3\n');
    assert.notStrictEqual(renderVersion(fx.options), base, 'glue d’engravement');
    fs.writeFileSync(path.join(fx.classic, 'scoretk-engrave.js'), 'glue v1\n');

    fs.writeFileSync(fx.verovioFile, 'verovio v2\n');
    assert.notStrictEqual(renderVersion(fx.options), base, 'toolkit Verovio');
    fs.writeFileSync(fx.verovioFile, 'verovio v1\n');

    fs.appendFileSync(path.join(fx.root, 'src', 'worker.coffee'), '# correctif de pagination\n');
    assert.notStrictEqual(renderVersion(fx.options), base, 'code de rendu cantus');
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('purge : jeton différent, seuls les caches de rendu sont supprimés', async () => {
  const ls = makeLocalStorage({
    'musica-render-version': 'r1-ancien',
    'musica-settings': '{"zoom":40}',
    'musica-hidden-parts-7': '{"hidden":["Soprano"]}',
    'musica-positions': '{"7":12}',
  });
  const { api, cs } = loadPurge({ stored: undefined, localStorage: ls, caches: makeCaches() });
  assert.strictEqual(api.changed, true);
  await api.ready;
  assert.deepStrictEqual(cs.deleted.sort(), [SVG_NAME, PLAYBACK_NAME, ...LEGACY].sort());
  assert.strictEqual(ls.getItem('musica-render-version'), api.token, 'le jeton courant est mémorisé');
  assert.strictEqual(ls.getItem('musica-settings'), '{"zoom":40}');
  assert.strictEqual(ls.getItem('musica-hidden-parts-7'), '{"hidden":["Soprano"]}');
  assert.strictEqual(ls.getItem('musica-positions'), '{"7":12}');
});

test('purge : jeton identique, rien n’est touché (idempotence)', async () => {
  const token = 'r1-0.1.0-abcdef0123456789';
  const first = loadPurge({ token, stored: 'r1-ancien' });
  await first.api.ready;
  const second = loadPurge({ token, localStorage: first.ls, caches: makeCaches() });
  assert.strictEqual(second.api.changed, false);
  await second.api.ready;
  assert.strictEqual(second.cs.deleted.length, 0, 'aucune suppression au démarrage suivant');
  assert.strictEqual(second.ls.getItem('musica-render-version'), token);
});

test('purge : échec de suppression, le jeton n’est pas mémorisé', async () => {
  const ls = makeLocalStorage({ 'musica-render-version': 'r1-ancien' });
  const { api } = loadPurge({ stored: undefined, localStorage: ls, caches: makeCaches({ reject: PLAYBACK_NAME }) });
  await api.ready;
  assert.strictEqual(ls.getItem('musica-render-version'), 'r1-ancien', 'la purge sera retentée');
});

test('caches : aucune ouverture avant la fin de la purge', async () => {
  const token = 'r1-0.1.0-abcdef0123456789';
  const win = { __musicaRenderVersion: token };
  const ls = makeLocalStorage({ 'musica-render-version': 'r1-ancien' });
  const cs = makeCaches();
  let releasePurge;
  const gate = new Promise((resolve) => { releasePurge = resolve; });
  cs.delete = (name) => { cs.deleted.push(name); return gate; };
  loadCoffee('svgCache.coffee', {}, { window: win, localStorage: ls, caches: cs });
  loadCoffee('playbackCache.coffee', {}, { window: win, localStorage: ls, caches: cs });
  loadCoffee('renderVersion.coffee', {}, { window: win, localStorage: ls, caches: cs });
  const pending = win.__svgCache.keys();
  await Promise.resolve();
  await Promise.resolve();
  assert.strictEqual(cs.opened.length, 0, 'le cache ne doit pas être ouvert pendant la purge');
  releasePurge();
  await win.__musicaRenderCache.ready;
  await pending;
  assert.ok(cs.opened.includes(SVG_NAME), 'le cache est ouvert après la purge');
});

async function main() {
  let passed = 0;
  const failures = [];
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
      console.log(`  ok   ${name}`);
    } catch (err) {
      failures.push({ name, err });
      console.log(`  FAIL ${name}`);
      console.log(`       ${err && err.message}`);
    }
  }

  console.log('');
  console.log(`${passed}/${tests.length} test(s) réussi(s)`);
  if (failures.length) process.exit(1);
  process.exit(0);
}

main();
