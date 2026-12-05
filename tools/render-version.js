'use strict';

// Jeton de version du rendu, calculé au build et exposé à la page.
//
// Les caches persistants (SVG et lecture) survivent aux déploiements : une page
// gravée par une ancienne version du moteur reste valable pour le navigateur,
// qui la resservit indéfiniment. Le jeton ne dépend donc PAS de la date de
// build : un moteur inchangé doit continuer à profiter de son cache. Il change
// seulement quand quelque chose qui modifie la gravure ou la pagination change :
// version du paquet scoretk, contenu du module d'engravement et de Verovio, ou
// code de rendu de cantus.
//
// Module séparé de build.js pour être testable sans déclencher de build.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_ENGINE_FILES = [
  'scoretk-engrave.js',
  'scoretk_engrave.js',
  'scoretk_engrave_bg.wasm',
];

// Code cantus dont une modification doit invalider les pages gravées : le
// worker (appel au moteur), les caches, la demande de pages, les variantes de
// voix, l'état global, le gabc et la mise en page (CSS).
const RENDER_SOURCES = [
  'src/worker.coffee',
  'src/svgCache.coffee',
  'src/playbackCache.coffee',
  'src/app/etat.coffee',
  'src/app/pages-lecture.coffee',
  'src/app/reglages-voix.coffee',
  'src/app/gregorien.coffee',
  // Source d'origine et représentation : un changement de l'une ou de l'autre
  // change la gravure et les ids de suivi.
  'src/app/sources.coffee',
  'src/app/decoupage-xml.coffee',
  'src/app/bibliotheque-import.coffee',
  'src/styles.css',
];

function scoretkVersion(scoretkPkg) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(scoretkPkg, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : 'inconnue';
  } catch {
    return 'inconnue';
  }
}

function renderVersion({
  root = path.join(__dirname, '..'),
  scoretkPkg = path.join(root, '..', 'musescore', 'result'),
  verovioFile = path.join(root, '..', 'partitura', 'verovio-toolkit-wasm.js'),
  engineFiles = DEFAULT_ENGINE_FILES,
} = {}) {
  const version = scoretkVersion(scoretkPkg);
  const hash = crypto.createHash('sha256');
  hash.update(`scoretk:${version}\0`);
  const addFile = (label, file) => {
    if (!fs.existsSync(file)) return;
    hash.update(`${label}\0`).update(fs.readFileSync(file)).update('\0');
  };
  for (const name of engineFiles) {
    addFile(name, path.join(scoretkPkg, 'classic', name));
  }
  addFile('verovio-toolkit-wasm.js', verovioFile);
  for (const name of RENDER_SOURCES) {
    addFile(name, path.join(root, name));
  }
  // La version lisible du paquet aide au diagnostic ; l'empreinte distingue
  // deux builds du même numéro de version (correctif de gravure non publié).
  const label = version.replace(/[^A-Za-z0-9._-]/g, '_');
  // r2 : scoretk grave la source d'origine ; les pages r1 proviennent du
  // détour par le MusicXML et ne doivent jamais être resservies.
  // r3 : le découpage et les voix masquées sont aussi gravés depuis la source ;
  // les pages r2 de ces variantes venaient de la représentation découpée.
  return `r3-${label}-${hash.digest('hex').slice(0, 16)}`;
}

module.exports = { renderVersion, scoretkVersion, RENDER_SOURCES, DEFAULT_ENGINE_FILES };
