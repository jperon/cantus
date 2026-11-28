#!/usr/bin/env node
'use strict';

// Régression « tac-tac-tac » sur les notes tenues : le MIDI scoretk écrit un
// seul note-on pour une note liée sur plusieurs mesures (vérifié sur la sortie
// CLI), et le worker fournit un segment par mesure. Le remappage ne doit pas
// couper la note à chaque frontière de mesure : chaque coupure programmait un
// relâchement puis une nouvelle attaque, audible comme un « tac ».
//
// Usage : node --test tests/unit/audio-sustain.test.js

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const CoffeeScript = require('coffeescript');
const fake = require('./audio-fake');

function loadAudio() {
  const file = path.join(__dirname, '..', '..', 'src', 'audio.coffee');
  const js = CoffeeScript.compile(fs.readFileSync(file, 'utf8'), { bare: true });
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
  return mod.exports;
}

const audio = loadAudio();
const { sleep, waitForMode } = fake;

// Quatre mesures de 4 s, contiguës : c'est la forme produite par
// timeline.buildSegments pour un movement sans pause.
const MEASURES = [0, 1, 2, 3].map((i) => ({
  fromMs: i * 4000,
  toMs: (i + 1) * 4000,
  offsetMs: i * 4000,
  measure: i + 1,
}));

function install(duration = 16) {
  const manifest = fake.makeManifest(['0']);
  Object.assign(manifest.programs['0'].zones[0], {
    loop: true, loopStart: 1000, loopEnd: 20000, frames: 32000,
    attack: 0.001, hold: 0, decay: 0.001, sustain: 1, release: 0.3,
  });
  const midi = {
    duration: 16000,
    tracks: [{ index: 0, channel: 0, program: 0, notes: [{ start: 0, dur: duration, pitch: 60, velocity: 96 }] }],
  };
  const harness = fake.installWindow({ midi, manifest });
  const engine = audio.createEngine();
  engine.load({ midi: 'x', duration: 16000, segments: MEASURES });
  return { engine, harness };
}

function segmentsInSeconds(segments) {
  return segments.map((s) => ({ from: s.fromMs / 1000, to: s.toMs / 1000, offset: s.offsetMs / 1000 }));
}

// Valeur de l'enveloppe à l'instant t, reconstruite depuis les opérations
// réellement programmées sur le GainNode (les double Web Audio les enregistrent).
function gainAt(ops, t) {
  let value = 0;
  let previousTime = null;
  for (const op of ops) {
    if (op[0] === 'cancel') continue;
    const [kind, target, when] = op;
    if (when > t) {
      if (previousTime === null) return value;
      const span = when - previousTime;
      if (span <= 0) return value;
      if (kind === 'linear') return value + (target - value) * (t - previousTime) / span;
      if (kind === 'exponential' && value > 0 && target > 0) {
        return value * Math.pow(target / value, (t - previousTime) / span);
      }
      return value;
    }
    value = target;
    previousTime = when;
  }
  return value;
}

test('une note liée de 16 s reste une seule note de 16 s sur 4 mesures contiguës', () => {
  const notes = [{ start: 0, dur: 16, pitch: 60, velocity: 96, track: 0 }];
  const out = audio.remapNotesToSegments(notes, segmentsInSeconds(MEASURES));
  assert.equal(out.length, 1, 'un seul note-on, pas un par mesure');
  assert.equal(out[0].start, 0);
  assert.equal(out[0].dur, 16, 'la durée n’est pas tronquée à la première mesure');
});

test('un trou entre segments reste une borne (reprises linéaires)', () => {
  const segments = segmentsInSeconds([MEASURES[0], MEASURES[2]]);
  const out = audio.remapNotesToSegments(
    [{ start: 0, dur: 16, pitch: 60, velocity: 96, track: 0 }], segments);
  assert.equal(out.length, 1);
  assert.equal(out[0].dur, 4, 'tronquée au début du trou, à 4 s');
});

test('held note : aucune automation ni discontinuité d’enveloppe aux frontières de mesure', async () => {
  const { engine, harness } = install();
  try {
    engine.play(0);
    assert.equal(await waitForMode(engine), 'samples');
    await sleep(80);

    const sources = harness.counters.sources;
    assert.equal(sources.length, 1, 'une seule source pour toute la tenue');
    const source = sources[0];
    assert.equal(source.loop, true);
    const at = source.started.when;
    assert.ok(Math.abs(source.stopped - (at + 16 + 0.3 + 0.02)) < 1e-6,
      `arrêt après la note entière et son relâchement : ${source.stopped}`);

    const gain = source.destinations[0];
    const ops = gain.gain.ops;
    // Avant correction, la note était coupée à 4 s : ces ops portaient
    // cancel/set/exponential à la première frontière de mesure.
    const boundaryOps = ops.filter((op) => op[0] !== 'cancel' &&
      op[2] > at + 3.98 && op[2] < at + 12.02);
    assert.deepEqual(boundaryOps, [],
      `aucune automation aux frontières 4/8/12 s : ${JSON.stringify(boundaryOps)}`);

    let worst = 0;
    for (const boundary of [4, 8, 12]) {
      let previous = gainAt(ops, at + boundary - 0.02);
      for (let dt = -0.019; dt <= 0.021; dt += 0.001) {
        const current = gainAt(ops, at + boundary + dt);
        worst = Math.max(worst, Math.abs(current - previous));
        previous = current;
      }
    }
    // Avant correction : ~4,3e-4 par ms sur le relâchement à 4 s ; après : 0.
    assert.ok(worst < 1e-4,
      `discontinuité maximale de l’enveloppe sur 1 ms : ${worst} (seuil 1e-4)`);
  } finally {
    engine.destroy();
    harness.restore();
  }
});

test('des vraies notes séparées restent réattaquées à chaque mesure', async () => {
  const manifest = fake.makeManifest(['0']);
  const midi = {
    duration: 16000,
    tracks: [{
      index: 0, channel: 0, program: 0,
      notes: [0, 4, 8, 12].map((start) => ({ start, dur: 3.999, pitch: 60, velocity: 96 })),
    }],
  };
  const harness = fake.installWindow({ midi, manifest });
  const engine = audio.createEngine();
  try {
    engine.load({ midi: 'x', duration: 16000, segments: MEASURES });
    const notes = engine.getNotes();
    assert.equal(notes.length, 4, 'quatre notes distinctes conservées');
    assert.deepEqual(notes.map((n) => n.start), [0, 4, 8, 12]);
    engine.play(0);
    assert.equal(await waitForMode(engine), 'samples');
    await sleep(80);
    assert.ok(harness.counters.sources.length >= 1, 'la première note est programmée');
  } finally {
    engine.destroy();
    harness.restore();
  }
});
