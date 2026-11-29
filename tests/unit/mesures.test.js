#!/usr/bin/env node
'use strict';

// Tests unitaires du pont page <-> mesure (src/mesures.coffee) : carte locale
// d'un mouvement, numérotation globale et par mouvement, repli quand la carte
// est vide ou absente.
//
// Usage : node tests/unit/mesures.test.js (code 0 si tout passe, 1 sinon)

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const CoffeeScript = require('coffeescript');

function loadMesures() {
  const file = path.join(__dirname, '..', '..', 'src', 'mesures.coffee');
  const js = CoffeeScript.compile(fs.readFileSync(file, 'utf8'), { bare: true });
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
  return mod.exports;
}

const mesures = loadMesures();

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('measureAtPage : première mesure de la page, sinon dernière commencée avant', () => {
  const pages = [1, 1, 2, 3, 3];
  assert.strictEqual(mesures.measureAtPage(pages, 1), 1);
  assert.strictEqual(mesures.measureAtPage(pages, 2), 3);
  assert.strictEqual(mesures.measureAtPage(pages, 3), 4);
  // Page antérieure à tout début de mesure : inconnue.
  assert.strictEqual(mesures.measureAtPage([2, 2, 3], 1), null);
  // Page postérieure à la carte : dernière mesure commencée.
  assert.strictEqual(mesures.measureAtPage(pages, 9), 5);
  // Entrées nulles ignorées.
  assert.strictEqual(mesures.measureAtPage([null, 1, null, 2], 2), 4);
});

test('pageOfMeasure : page de la mesure, null -> suivante connue puis précédente', () => {
  const pages = [1, 1, 2, 3, 3];
  assert.strictEqual(mesures.pageOfMeasure(pages, 1), 1);
  assert.strictEqual(mesures.pageOfMeasure(pages, 3), 2);
  assert.strictEqual(mesures.pageOfMeasure(pages, 5), 3);
  assert.strictEqual(mesures.pageOfMeasure([1, null, 2], 2), 2);
  assert.strictEqual(mesures.pageOfMeasure([1, null, null], 2), 1);
  assert.strictEqual(mesures.pageOfMeasure([1, 1], 9), null);
});

test('carte à trous : la position dans la carte est l’ordinal de mesure', () => {
  // Mesures 2 et 3 sans entrée (multi-repos replié) : elles ne décalent pas
  // les suivantes.
  const pages = [1, null, null, 2, 2, 3];
  assert.strictEqual(mesures.measureAtPage(pages, 1), 1);
  assert.strictEqual(mesures.measureAtPage(pages, 2), 4);
  assert.strictEqual(mesures.measureAtPage(pages, 3), 6);
  assert.strictEqual(mesures.pageOfMeasure(pages, 2), 2);
  assert.strictEqual(mesures.pageOfMeasure(pages, 3), 2);
});

test('pageByMeasure prime sur la carte compacte du suivi', () => {
  // Sept mesures écrites, mais la carte compacte n'a que les trois mesures
  // gravées : l'indicateur doit lire les sept entrées indexées.
  const movements = [{
    pageCount: 3,
    pageByMeasure: [1, 1, 1, 2, 2, 2, 3],
    pageByWrittenIndex: [1, 2, 3],
  }];
  assert.deepStrictEqual(mesures.locateMeasure(movements, 2, 'global'), {
    mode: 'global', measure: 4, total: 7, totalComplete: true, movement: 1, movementCount: 1,
  });
  assert.strictEqual(mesures.locateMeasure(movements, 2, 'movement').measure, 4);
  assert.strictEqual(mesures.pageForMeasure(movements, 'global', 0, 3), 1);
  assert.strictEqual(mesures.pageForMeasure(movements, 'global', 0, 4), 2);
  assert.strictEqual(mesures.pageForMeasure(movements, 'global', 0, 7), 3);
  assert.deepStrictEqual(mesures.knownMeasureTotals(movements), { total: 7, complete: true });
});

test('locateMeasure : deux mouvements, numérotation globale', () => {
  const movements = [
    { pageCount: 2, pageByWrittenIndex: [1, 1, 2] },
    { pageCount: 2, pageByWrittenIndex: [1, 2, 2] },
  ];
  const first = mesures.locateMeasure(movements, 2, 'global');
  assert.deepStrictEqual(first, {
    mode: 'global', measure: 3, total: 6, totalComplete: true, movement: 1, movementCount: 2,
  });
  const second = mesures.locateMeasure(movements, 3, 'global');
  assert.deepStrictEqual(second, {
    mode: 'global', measure: 4, total: 6, totalComplete: true, movement: 2, movementCount: 2,
  });
  const late = mesures.locateMeasure(movements, 4, 'global');
  assert.strictEqual(late.measure, 5);
  assert.strictEqual(late.movement, 2);
});

test('locateMeasure : numérotation par mouvement', () => {
  const movements = [
    { pageCount: 2, pageByWrittenIndex: [1, 1, 2] },
    { pageCount: 2, pageByWrittenIndex: [1, 2, 2] },
  ];
  assert.deepStrictEqual(mesures.locateMeasure(movements, 3, 'movement'), {
    mode: 'movement', measure: 1, total: 3, totalComplete: true, movement: 2, movementCount: 2,
  });
  assert.strictEqual(mesures.locateMeasure(movements, 4, 'movement').measure, 2);
});

test('locateMeasure : carte vide ou absente -> repli (null)', () => {
  assert.strictEqual(mesures.locateMeasure([{ pageCount: 2, pageByWrittenIndex: [] }], 1, 'global'), null);
  assert.strictEqual(mesures.locateMeasure([{ pageCount: 2 }], 1, 'movement'), null);
  // Un mouvement précédent sans carte rend l'ordinal global inconnu.
  const movements = [
    { pageCount: 1, pageByWrittenIndex: [] },
    { pageCount: 1, pageByWrittenIndex: [1] },
  ];
  assert.strictEqual(mesures.locateMeasure(movements, 2, 'global'), null);
  // Un mouvement suivant sans carte laisse un total partiel mais affichable.
  const partial = mesures.locateMeasure([
    { pageCount: 1, pageByWrittenIndex: [1, 1] },
    { pageCount: 1 },
  ], 1, 'global');
  assert.strictEqual(partial.measure, 1);
  assert.strictEqual(partial.total, 2);
  assert.strictEqual(partial.totalComplete, false);
});

test('pageForMeasure : saut global et par mouvement', () => {
  const movements = [
    { pageCount: 2, pageByWrittenIndex: [1, 1, 2] },
    { pageCount: 2, pageByWrittenIndex: [1, 2, 2] },
  ];
  assert.strictEqual(mesures.pageForMeasure(movements, 'global', 0, 1), 1);
  assert.strictEqual(mesures.pageForMeasure(movements, 'global', 0, 4), 3);
  assert.strictEqual(mesures.pageForMeasure(movements, 'global', 0, 6), 4);
  assert.strictEqual(mesures.pageForMeasure(movements, 'global', 0, 7), null);
  assert.strictEqual(mesures.pageForMeasure(movements, 'movement', 1, 1), 3);
  assert.strictEqual(mesures.pageForMeasure(movements, 'movement', 1, 3), 4);
  assert.strictEqual(mesures.pageForMeasure(movements, 'movement', 0, 3), 2);
  assert.strictEqual(mesures.pageForMeasure(movements, 'movement', 1, 4), null);
});

test('knownMeasureTotals : total connu et complétude', () => {
  assert.deepStrictEqual(mesures.knownMeasureTotals([
    { pageCount: 2, pageByWrittenIndex: [1, 1] },
    { pageCount: 1, pageByWrittenIndex: [1] },
  ]), { total: 3, complete: true });
  assert.deepStrictEqual(mesures.knownMeasureTotals([
    { pageCount: 2, pageByWrittenIndex: [1, 1] },
    { pageCount: 1 },
  ]), { total: 2, complete: false });
});

let failures = 0;
for (const { name, fn } of tests) {
  try {
    fn();
    console.log(`[OK] ${name}`);
  } catch (err) {
    failures++;
    console.error(`[ÉCHEC] ${name} — ${err.message}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} test(s) réussi(s)`);
process.exitCode = failures ? 1 : 0;
