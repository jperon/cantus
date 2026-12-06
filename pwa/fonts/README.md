# Polices embarquées

- `CantusSerif-Regular.woff` : Liberation Serif renommée, voir `OFL.txt`.
- `VerovioLeipzig.woff2` : police de musique que Verovio 4.5.1 (`LGPL-3.0-or-later`)
  embarque dans ses SVG quand il grave un `<metronome>` MusicXML. Le MEI de
  scoretk écrit le glyphe de tempo en texte simple, sans embarquer cette police :
  Cantus la fournit donc au rendu pour que le glyphe garde la même hauteur que
  sous MusicXML. Extraite du SVG de référence de `accords-taille.xml` (voir
  `tools/compare-verovio-mei.mjs`).
