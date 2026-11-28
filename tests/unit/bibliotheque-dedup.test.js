#!/usr/bin/env node
'use strict';

// Tests unitaires de src/storage.coffee : identité des entrées (nom + SHA-256
// des octets de tous les fichiers), déduplication à l'import, fusion des
// doublons existants avec remappage des positions et réglages, et tri par
// dernière utilisation.
//
// Usage : node --test tests/unit/bibliotheque-dedup.test.js

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const CoffeeScript = require('coffeescript');

// --- IndexedDB minimaliste (getAll/get/put/delete/clear, transactions) --------

class FakeRequest {
  constructor(result) {
    this.result = result;
    this.error = null;
    this.onsuccess = null;
    this.onerror = null;
  }

  resolve(value) {
    this.result = value;
    queueMicrotask(() => this.onsuccess?.({ target: this }));
  }
}

class FakeStore {
  constructor(rows) { this.rows = rows; }

  getAll() {
    const req = new FakeRequest();
    req.resolve([...this.rows.values()].map((v) => structuredClone(v)));
    return req;
  }

  get(key) {
    const req = new FakeRequest();
    req.resolve(this.rows.has(key) ? structuredClone(this.rows.get(key)) : undefined);
    return req;
  }

  put(value) {
    const key = value.id ?? value.fileId;
    this.rows.set(key, structuredClone(value));
    const req = new FakeRequest(key);
    req.resolve(key);
    return req;
  }

  delete(key) {
    this.rows.delete(key);
    const req = new FakeRequest();
    req.resolve(undefined);
    return req;
  }

  clear() {
    this.rows.clear();
    const req = new FakeRequest();
    req.resolve(undefined);
    return req;
  }
}

class FakeTransaction {
  constructor(db, names) {
    this.stores = new Map(names.map((name) => [name, db.store(name)]));
    this.oncomplete = null;
    this.onerror = null;
    this.error = null;
    // Une transaction se termine après les callbacks de ses requêtes : les
    // microtâches des requêtes sont donc toutes passées avant ce `setImmediate`.
    setImmediate(() => this.oncomplete?.({ target: this }));
  }

  objectStore(name) { return this.stores.get(name); }
}

class FakeDB {
  constructor() {
    this.version = 0;
    this.rows = new Map();
    this.objectStoreNames = { contains: (name) => this.rows.has(name) };
  }

  createObjectStore(name) { this.rows.set(name, new Map()); }
  store(name) { return new FakeStore(this.rows.get(name)); }
  transaction(names, _mode) { return new FakeTransaction(this, Array.isArray(names) ? names : [names]); }
}

function makeIndexedDB() {
  const dbs = new Map();
  return {
    open(name, version) {
      const req = new FakeRequest();
      queueMicrotask(() => {
        let db = dbs.get(name);
        if (!db) {
          db = new FakeDB();
          dbs.set(name, db);
        }
        if (version > db.version) {
          db.version = version;
          req.onsuccess = req.onsuccess || null;
          // L'événement d'upgrade porte la base dans `target.result`.
          const upgrade = req.onupgradeneeded;
          if (upgrade) upgrade({ target: { result: db, version } });
        }
        req.result = db;
        req.onsuccess?.({ target: req });
      });
      return req;
    },
    database: (name) => dbs.get(name),
  };
}

function makeLocalStorage() {
  const rows = new Map();
  return {
    getItem: (key) => (rows.has(key) ? rows.get(key) : null),
    setItem: (key, value) => rows.set(key, String(value)),
    removeItem: (key) => rows.delete(key),
    clear: () => rows.clear(),
    rows,
  };
}

function loadStorage(idb, localStorage) {
  const file = path.join(__dirname, '..', '..', 'src', 'storage.coffee');
  const js = CoffeeScript.compile(fs.readFileSync(file, 'utf8'), { bare: true });
  const mod = { exports: {} };
  const logs = [];
  const consoleFake = { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')) };
  // eslint-disable-next-line no-new-func
  new Function('window', 'indexedDB', 'crypto', 'localStorage', 'console', 'module', 'exports', js)(
    {}, idb, webcrypto, localStorage, consoleFake, mod, mod.exports
  );
  return { api: mod.exports, logs };
}

const bytes = (text) => Uint8Array.from(Buffer.from(text, 'utf8'));
const source = (text) => ({ name: 'partition.musicxml', data: bytes(text) });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('identité : nom + SHA-256 des octets de tous les fichiers dans l’ordre', async () => {
  const idb = makeIndexedDB();
  const { api } = loadStorage(idb, makeLocalStorage());

  const hashA = await api.entryHash({ name: 'X', files: [source('AAAA')] });
  assert.equal(hashA, await api.entryHash({ name: 'Y', files: [source('AAAA')] }), 'le nom n’entre pas dans l’empreinte');
  assert.notEqual(hashA, await api.entryHash({ name: 'X', files: [source('BBBB')] }), 'contenu différent');
  assert.notEqual(hashA, await api.entryHash({ name: 'X', files: [source('AAA'), source('A')] }), 'frontières des fichiers');
  assert.equal(
    await api.entryHash({ name: 'X', files: [source('AAAA')] }),
    await api.entryHash({ name: 'X', files: [{ name: 'a', data: bytes('AAAA').buffer }] }),
    'ArrayBuffer et Uint8Array donnent la même empreinte'
  );

  const identity = await api.entryIdentity({ name: 'X', files: [source('AAAA')] });
  assert.equal(identity, await api.entryIdentity({ name: 'X', files: [source('AAAA')] }));
  assert.notEqual(identity, await api.entryIdentity({ name: 'Y', files: [source('AAAA')] }), 'nom différent');
});

test('saveEntry réutilise l’id pour un contenu identique, pas pour un autre', async () => {
  const idb = makeIndexedDB();
  const { api } = loadStorage(idb, makeLocalStorage());

  const id1 = await api.saveEntry('Partition', [source('AAAA')]);
  const addedAt = (await api.getFile(id1)).addedAt;
  await sleep(5);
  const id2 = await api.saveEntry('Partition', [source('AAAA')]);
  assert.equal(id2, id1, 'un second import identique réutilise l’entrée');
  let files = await api.listFiles();
  assert.equal(files.length, 1);
  assert.ok(files[0].lastUsedAt > addedAt, 'la date d’utilisation est rafraîchie');
  assert.equal(files[0].contentHash, await api.entryHash({ files: [source('AAAA')] }));

  const id3 = await api.saveEntry('Partition', [source('BBBB')]);
  assert.notEqual(id3, id1, 'même nom mais contenu différent : nouvelle entrée');
  const id4 = await api.saveEntry('Autre nom', [source('AAAA')]);
  assert.notEqual(id4, id1, 'même contenu mais nom différent : nouvelle entrée');
  files = await api.listFiles();
  assert.equal(files.length, 3);
});

test('deux imports simultanés du même fichier ne créent qu’une entrée', async () => {
  const idb = makeIndexedDB();
  const { api } = loadStorage(idb, makeLocalStorage());
  const [id1, id2] = await Promise.all([
    api.saveEntry('Partition', [source('AAAA')]),
    api.saveEntry('Partition', [source('AAAA')]),
  ]);
  assert.equal(id1, id2);
  assert.equal((await api.listFiles()).length, 1);
});

test('saveEntry déduplique aussi une ancienne entrée sans contentHash', async () => {
  const idb = makeIndexedDB();
  const { api } = loadStorage(idb, makeLocalStorage());
  // Ouvrir la base via une première écriture pour que la fixture puisse être
  // insérée directement dans le magasin.
  await api.clearAll();
  const store = idb.database('musica').rows.get('files');
  store.set('ancienne', {
    id: 'ancienne', name: 'Partition', files: [source('AAAA')], addedAt: 1000,
  });

  const id = await api.saveEntry('Partition', [source('AAAA')]);
  assert.equal(id, 'ancienne', 'l’empreinte est calculée à la volée pour une entrée legacy');
  assert.equal((await api.listFiles()).length, 1);
});

test('listFiles trie par dernière utilisation, avec repli sur addedAt', async () => {
  const idb = makeIndexedDB();
  const { api } = loadStorage(idb, makeLocalStorage());
  await api.clearAll();
  const store = idb.database('musica').rows.get('files');
  store.set('ancienne', { id: 'ancienne', name: 'A', addedAt: 3000 });
  store.set('recente', { id: 'recente', name: 'B', addedAt: 2000 });

  let list = await api.listFiles();
  assert.deepEqual(list.map((f) => f.id), ['ancienne', 'recente'], 'repli sur addedAt');
  assert.equal(await api.touchFile('recente'), true);
  list = await api.listFiles();
  assert.deepEqual(list.map((f) => f.id), ['recente', 'ancienne'], 'ouverture remet en tête');
  assert.equal(await api.touchFile('inconnu'), false);
  assert.equal((await api.getFile('ancienne')).lastUsedAt, undefined, 'toucher une entrée ne modifie pas les autres');
});

test('migration : garde l’entrée avec données, remappe position et réglages', async () => {
  const idb = makeIndexedDB();
  const localStorage = makeLocalStorage();
  const { api, logs } = loadStorage(idb, localStorage);
  await api.clearAll();

  const store = idb.database('musica').rows.get('files');
  const positions = idb.database('musica').rows.get('positions');
  const entry = (id, name, text, addedAt, extras = {}) => ({
    id, name, files: [source(text)], addedAt, ...extras,
  });
  store.set('keep', entry('keep', 'Même partition', 'AAAA', 1000));
  store.set('drop', entry('drop', 'Même partition', 'AAAA', 2000));
  store.set('different', entry('different', 'Même partition', 'BBBB', 3000));
  store.set('autre-nom', entry('autre-nom', 'Autre partition', 'AAAA', 4000));
  store.set('partage', entry('partage', 'Même partition', 'AAAA', 5000, { shareToken: true }));

  positions.set('keep', { fileId: 'keep', page: 3, savedAt: 100 });
  positions.set('drop', { fileId: 'drop', page: 12, savedAt: 300 });
  localStorage.setItem('musica-tempo-keep', '72');
  localStorage.setItem('musica-hidden-parts-keep', '{"hidden":["Soprano"]}');
  localStorage.setItem('musica-transpose-visual-keep', '2');
  localStorage.setItem('musica-notation-drop', 'classic');

  const report = await api.migrateDuplicates();
  assert.deepEqual(report, { merged: 1, removed: 1, positions: 1, settings: 1 });

  const ids = (await api.listFiles()).map((f) => f.id).sort();
  assert.deepEqual(ids, ['autre-nom', 'different', 'keep', 'partage'], 'seuls les vrais doublons fusionnent');
  assert.equal(await api.getPosition('keep'), 12, 'la position la plus récente est remappée sur l’entrée gardée');
  assert.equal(positions.has('drop'), false, 'la position de l’entrée supprimée est effacée');
  assert.equal(localStorage.getItem('musica-notation-keep'), 'classic', 'réglage de l’autre copie conservé');
  assert.equal(localStorage.getItem('musica-notation-drop'), null, 'ancienne clé de réglage effacée');
  assert.equal(localStorage.getItem('musica-tempo-keep'), '72', 'réglages de l’entrée gardée intacts');
  assert.ok(logs.some((line) => /fusion/.test(line)), 'la fusion est journalisée');

  const again = await api.migrateDuplicates();
  assert.equal(again.merged, 0, 'migration idempotente');
  assert.equal((await api.listFiles()).length, 4);
});

test('migration : les entrées {xml} anciennes suivent la même identité', async () => {
  const idb = makeIndexedDB();
  const { api } = loadStorage(idb, makeLocalStorage());
  await api.clearAll();
  const store = idb.database('musica').rows.get('files');
  store.set('xml-a', { id: 'xml-a', name: 'Ancienne', xml: '<score-partwise/>', addedAt: 1000 });
  store.set('xml-b', { id: 'xml-b', name: 'Ancienne', xml: '<score-partwise/>', addedAt: 2000 });
  store.set('xml-c', { id: 'xml-c', name: 'Ancienne', xml: '<score-timewise/>', addedAt: 3000 });

  const report = await api.migrateDuplicates();
  assert.equal(report.merged, 1);
  const ids = (await api.listFiles()).map((f) => f.id).sort();
  assert.deepEqual(ids, ['xml-b', 'xml-c'], 'deux textes différents ne fusionnent pas');
});
