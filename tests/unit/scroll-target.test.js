#!/usr/bin/env node
'use strict';

// Tests unitaires du recouvrement en systèmes (src/scroll-target.coffee).
// Aucun DOM : on donne les tops et bottoms des systèmes (coordonnées de
// défilement), le scrollTop courant, la hauteur visible, n et le sens.
//
// Usage : node --test tests/unit/scroll-target.test.js

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { test } = require('node:test');
const CoffeeScript = require('coffeescript');

function loadScrollTarget() {
  const file = path.join(__dirname, '..', '..', 'src', 'scroll-target.coffee');
  const js = CoffeeScript.compile(fs.readFileSync(file, 'utf8'), { bare: true });
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
  return mod.exports;
}

const { systemOverlapTarget, systemFollowTarget } = loadScrollTarget();

// Six systèmes de 90 px, espacés de 10 px, dans un écran de 300 px.
const TOPS = [0, 100, 200, 300, 400, 500];
const BOTTOMS = [90, 190, 290, 390, 490, 590];
const HEIGHT = 300;

test('n=1 vers l’avant : le dernier système entièrement visible vient en haut', () => {
  // Visibles : S0, S1, S2 ; le premier incomplet est S3 (bottom 390 > 300).
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 0, HEIGHT, 1, 1), 200);
});

test('n=2 vers l’avant : les deux derniers systèmes visibles restent en haut', () => {
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 0, HEIGHT, 2, 1), 100);
});

test('vers l’arrière, n=1 : le premier système visible descend en bas', () => {
  // À scrollTop 300 : S3, S4 et S5 sont entièrement visibles.
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 300, HEIGHT, 1, -1), 90);
});

test('vers l’arrière, n=2 : les deux premiers systèmes visibles restent en bas', () => {
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 300, HEIGHT, 2, -1), 190);
});

test('n supérieur au nombre de systèmes visibles : limité à visibles - 1', () => {
  // Trois systèmes visibles : n=10 se comporte comme n=2.
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 0, HEIGHT, 10, 1), 100);
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 300, HEIGHT, 10, -1), 190);
});

test('tolérance : un système posé exactement en haut reste entièrement visible', () => {
  const tops = [0, 100, 200];
  const bottoms = [90, 190, 290];
  // Sans la marge, le système à top=0 serait exclu et il n'en resterait qu'un.
  assert.strictEqual(systemOverlapTarget(tops, bottoms, 0, 200, 1, 1, 10), 100);
});

test('un seul système visible : repli (null)', () => {
  assert.strictEqual(systemOverlapTarget([0], [90], 0, HEIGHT, 1, 1), null);
  assert.strictEqual(systemOverlapTarget([0, 100], [90, 190], 0, 150, 1, 1), null);
});

test('n nul ou négatif, entrées invalides : repli (null)', () => {
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 0, HEIGHT, 0, 1), null);
  assert.strictEqual(systemOverlapTarget(TOPS, BOTTOMS, 0, HEIGHT, -1, 1), null);
  assert.strictEqual(systemOverlapTarget(null, null, 0, HEIGHT, 1, 1), null);
});

// Suivi de lecture avec recouvrement : la cible est celle du tourne-page
// avant, mais seulement quand le système joué est l'un des n derniers
// entièrement visibles (et qu'un système suivant ne tient pas à l'écran).
test('suivi n=1 : lecture sur le dernier système visible → cible du recouvrement', () => {
  // Visibles S0, S1, S2 ; le système joué est S2, S3 est incomplet.
  assert.strictEqual(systemFollowTarget(TOPS, BOTTOMS, 0, HEIGHT, 1, 2), 200);
});

test('suivi : lecture avant les n derniers visibles → pas de cible', () => {
  assert.strictEqual(systemFollowTarget(TOPS, BOTTOMS, 0, HEIGHT, 1, 1), null);
  assert.strictEqual(systemFollowTarget(TOPS, BOTTOMS, 0, HEIGHT, 2, 0), null);
  // Système joué hors de l'écran (saut/seek) : comportement antérieur.
  assert.strictEqual(systemFollowTarget(TOPS, BOTTOMS, 0, HEIGHT, 2, 4), null);
});

test('suivi : n limité à visibles - 1', () => {
  assert.strictEqual(systemFollowTarget(TOPS, BOTTOMS, 0, HEIGHT, 10, 1), 100);
  assert.strictEqual(systemFollowTarget(TOPS, BOTTOMS, 0, HEIGHT, 10, 2), 100);
});

test('suivi : un seul système visible → null', () => {
  assert.strictEqual(systemFollowTarget([0], [90], 0, HEIGHT, 1, 0), null);
  assert.strictEqual(systemFollowTarget([0, 100], [90, 190], 0, 150, 1, 1), null);
});
