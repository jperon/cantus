#!/usr/bin/env node
// Mesure ce que Verovio grave réellement depuis deux représentations d'une
// même source : MusicXML (chemin actuel de Cantus) et MEI (chemin envisagé).
//
// Le paquet scoretk est fourni par SCORETK_PKG (même convention que les tests
// navigateur). Les fichiers gravés et leurs SVG sont écrits dans OUT, pour
// pouvoir comparer les éléments à la main. Aucune modification de src/ ni de
// dist/ : cet outil ne teste pas l'application, il mesure les deux entrées
// avec les mêmes options de rendu que le worker Verovio.
//
//   SCORETK_PKG=/chemin/vers/scoretk \
//     OUT=/tmp/cantus-mei node tools/compare-verovio-mei.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(os.homedir(), '.local/share/cantus/test-data');
const PKG = process.env.SCORETK_PKG;
if (!PKG) throw new Error('SCORETK_PKG absent : paquet scoretk à fournir');
const OUT = process.env.OUT || path.join(os.tmpdir(), 'cantus-mei-compare');
fs.mkdirSync(OUT, {recursive: true});

const tk = await import(path.join(PKG, 'esm/scoretk_wasm.js'));
tk.initSync({
  module: new WebAssembly.Module(
    new Uint8Array(fs.readFileSync(path.join(PKG, 'esm/scoretk_wasm_bg.wasm')))
  )
});
// Le module UMD de Verovio (dist/verovio-toolkit-wasm.js) enveloppe le module
// Emscripten dans `{module, toolkit}` ; l'API CommonJS veut le module nu.
const V = require(path.join(ROOT, 'node_modules/verovio/dist/verovio-toolkit-wasm.js'));
const {VerovioToolkit} = require(path.join(ROOT, 'node_modules/verovio/dist/verovio.cjs'));
while (!V.module.calledRun) await new Promise(r => setTimeout(r, 50));

// Options du worker pour le moteur Verovio (renderOptions, taille du texte 100 %).
const OPTIONS = {
  pageWidth: 1250, pageHeight: 2250, scale: 40, lyricSize: 4.5,
  adjustPageHeight: true, header: 'none', footer: 'none',
  condense: 'auto', condenseFirstPage: false, condenseNotLastSystem: false,
  systemMaxPerPage: 0, transpose: ''
};

// Un ly synthétique couvre les nuances, le tempo et les sauts écrits.
const synth = path.join(OUT, 'sauts-nuances.ly');
fs.writeFileSync(synth, `\\header { title = "Sauts et nuances" }
\\score {
  <<
    \\new Staff \\relative c' {
      \\tempo 4 = 120
      \\segno \\mark \\fine
      c4\\f d e f | \\coda g2 a | b1 \\bar "||" |
      \\repeat volta 2 { c4 d e f } \\alternative { { g1 } { a1 \\fine } }
    }
    \\addlyrics { Cou\\break let deu }
  >>
  \\layout { }
}
`);

const SOURCES = [
  ['tests/fixtures/morandi-courons.ly', 'ly'],
  ['tests/fixtures/morandi-courons-a-la-fete.ly', 'ly'],
  ['tests/fixtures/petit-essai.ly', 'ly'],
  ['tests/fixtures/petit-essai.abc', 'abc'],
  ['tests/fixtures/alde-friezen/fideo.ly', 'ly', {includes: {'noaten.ily': 'tests/fixtures/alde-friezen/noaten.ily'}}],
  ['tests/fixtures/alde-friezen/partituer.ly', 'ly', {includes: {'noaten.ily': 'tests/fixtures/alde-friezen/noaten.ily'}}],
  ['tests/fixtures/gabc/kyrie.gabc', 'gabc'],
  ['tests/fixtures/gabc/accords.gabc', 'gabc'],
  ['tests/fixtures/gabc/long.gabc', 'gabc'],
  ['tests/fixtures/gabc/malveillant.gabc', 'gabc'],
  ['tests/fixtures/gabc/nabc.gabc', 'gabc'],
  ['tests/fixtures/gabc/kyrie.mei', 'mei'],
  ['tests/fixtures/gabc/kyrie-gabc.musicxml', 'musicxml'],
  ['tests/fixtures/scoretk/pauses-tempo.xml', 'musicxml'],
  ['tests/fixtures/scoretk/tempo-6-8.xml', 'musicxml'],
  ['tests/fixtures/accords-taille.xml', 'musicxml'],
  ['tests/fixtures/paroles.xml', 'musicxml'],
  ['tests/fixtures/movements.xml', 'musicxml'],
  ['tests/fixtures/enchainement.xml', 'musicxml'],
  ['tests/fixtures/suivi-groupes.xml', 'musicxml'],
  ['tests/fixtures/capx-musx/Nu_rue_mit_sorgen.capx', 'capx'],
  ['tests/fixtures/capx-musx/1grave.musx', 'musx'],
  [path.join(DATA, 'telemann/telemann-sonatas-for-two-recorders.xml'), 'musicxml'],
  [path.join(DATA, 'bach/Magnificat_Bach.xml'), 'musicxml'],
  [path.join(DATA, 'downloads/Ave_Verum_Corpus_-_William_Byrd.mscz'), 'mscz'],
  [path.join(DATA, 'magnificat/01- Magnificat.mscz'), 'mscz'],
  [synth, 'ly'],
];

const count = (text, re) => (String(text).match(re) || []).length;
const cls = (text, name) => count(text, new RegExp('class="[^"]*\\b' + name + '\\b[^"]*"', 'g'));
// Classe exacte d'un groupe SVG : `beam` ne doit pas compter `mscore-beam-*`,
// ni `measure` les classes d'extension (`measure mscore-repeat-2`).
const clsExact = (text, name) =>
  count(text, new RegExp('<g\\b[^>]*class="(?:[^"]*\\s)?' + name + '(?:\\s[^"]*)?"', 'g'));

// Barres : une seule par mesure côté MEI (les porteurs `right=` et `<barLine>`
// se doublent parfois), les `<barline location="right">` côté MusicXML.
function barMarkers(data) {
  const d = String(data || '');
  if (/<mei\b/i.test(d)) {
    const measures = d.match(/<measure\b[^>]*>[\s\S]*?<\/measure>/g) || [];
    return measures.filter((m) =>
      /right="(?:end|dbl|rptend)"/i.test(m) ||
      /<barLine\b[^>]*form="(?:end|dbl|rptend)"/i.test(m)
    ).length;
  }
  const bars = d.match(/<barline\b[^>]*>[\s\S]*?<\/barline>/gi) || [];
  return bars.filter((b) => /light-heavy|heavy-light|heavy-heavy/i.test(b)).length;
}

function features(svg, data) {
  const s = String(svg || '');
  const d = String(data || '');
  return {
    pages: 0,
    systems: count(s, /class="system"/g),
    measures: clsExact(s, 'measure'),
    noteheads: count(s, /class="notehead"/g),
    rests: count(s, /class="rest"/g),
    neumes: cls(s, 'neume'),
    chantSyllables: count(s, /class="syllable"/g),
    syllables: count(s, /class="syl"/g),
    // Les numéros de couplet sont gravés en texte dans un <g class="label">
    // côté MEI ; côté MusicXML ils ne sont que dans un <title> (infobulle).
    verseLabels: count(s, /class="label"[\s\S]{0,260}?<tspan[^>]*>\s*[IVX0-9]+\.\s*<\/tspan>/g),
    verseTooltips: count(s, /<title class="labelAttr">[IVX0-9]+\.<\/title>/g),
    // Un groupe gravé par marqueur ; les <title> d'infobulle ne comptent pas.
    segno: cls(s, 'segno'),
    coda: cls(s, 'coda'),
    fine: count(s, /<tspan[^>]*>\s*[Ff]ine\s*<\/tspan>/g),
    barMarkers: barMarkers(d),
    dynamics: cls(s, 'dynam') + count(d, /<dynam|\\f\b|\\p\b|\\mf\b|<f>|<p>|<mf>/g),
    tempo: cls(s, 'tempo'),
    titles: cls(s, 'title'),
    harm: cls(s, 'harm'),
    chord: cls(s, 'chord'),
    beams: clsExact(s, 'beam'),
    flags: cls(s, 'flag'),
    // Le MEI encode les marqueurs de reprise en <repeatMark>, pas en <dir>.
    directions: clsExact(s, 'dir') + clsExact(s, 'repeatMark'),
    mNum: cls(s, 'mNum'),
    visibleTexts: count(s, /<tspan font-size="\d+px">[^<]+<\/tspan>/g),
  };
}
const KEYS = Object.keys(features('', '')).filter(k => k !== 'pages');

function engrave(full, from, to, includes) {
  const options = {from, to};
  if (from === 'musicxml') delete options.from;
  const bytes = fs.readFileSync(full);
  let data;
  if (to === 'musicxml' && ['musicxml', 'xml'].includes(from) && !/\.mxl$/i.test(full)) {
    data = new TextDecoder().decode(bytes); // représentation actuelle de Cantus
  } else {
    if (includes) {
      const entries = {};
      for (const [p, file] of Object.entries(includes)) {
        entries[p] = new Uint8Array(fs.readFileSync(path.join(ROOT, file)));
      }
      options.includes = entries;
    }
    data = new TextDecoder().decode(tk.convert(new Uint8Array(bytes), options));
  }
  const file = path.join(OUT, path.basename(full).replace(/\s/g, '_') + '.' + to);
  fs.writeFileSync(file, data);
  const vv = new VerovioToolkit(V.module);
  vv.setOptions(OPTIONS);
  if (!vv.loadData(data)) throw new Error('loadData a refusé ' + to);
  let svg = '';
  const pages = vv.getPageCount();
  for (let p = 1; p <= pages; p++) svg += vv.renderToSVG(p);
  fs.writeFileSync(file + '.svg', svg);
  const result = features(svg, data);
  result.pages = pages;
  return {result, file};
}

const lines = ['| Partition | MusicXML → MEI : écarts |', '| --- | --- |'];
for (const [rel, from, extra] of SOURCES) {
  const full = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  let a, b;
  try { a = engrave(full, from, 'musicxml', extra?.includes).result; }
  catch (err) { console.error('MusicXML', full, err.message); continue; }
  try { b = engrave(full, from, 'mei', extra?.includes).result; }
  catch (err) { console.error('MEI', full, err.message); continue; }
  const diffs = ['pages', ...KEYS].filter(k => a[k] !== b[k]).map(k => `${k} ${a[k]}→${b[k]}`);
  lines.push(`| \`${path.relative(ROOT, full)}\` | ${diffs.join(', ') || 'aucune différence'} |`);
  console.log(path.relative(ROOT, full), diffs.join(', ') || 'aucune différence');
}
fs.writeFileSync(path.join(OUT, 'table.md'), lines.join('\n') + '\n');
console.log('\nTableau :', path.join(OUT, 'table.md'));
