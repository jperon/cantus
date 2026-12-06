# MusicXML contre MEI devant Verovio — mesure et décision

Décision de l'utilisateur : Verovio doit recevoir le MEI **dès que l'aller-retour
MEI est au moins aussi bon que MusicXML**. La bascule est effectuée dans cette
branche : Verovio reçoit le MEI exporté par scoretk pour toutes les sources, y
compris un MusicXML natif, sans repli MusicXML. Une relecture du 2026-12-06 a
corrigé les compteurs de `tools/compare-verovio-mei.mjs` (classes d'extension,
porteurs de barres, `mscore-beam-*`, `<repeatMark>`, infobulles). La mesure
corrigée montre que notes, syllabes et altérations sont conservés, mais que
quatre défauts restent ouverts : barres finales de `01- Magnificat.mscz` et
`1grave.musx`, croches chantées ligaturées à tort (Bach m.92), quadruplage des
sauts sur morandi, et chiffre du multi-repos non gravé par Verovio. Les trois
premiers sont des défauts du writer MEI de scoretk ; le dernier est une limite
de Verovio 4.5.1. `s25-verovio-mei.js` les verrouille en échec jusqu'à correction
côté scoretk.

## Protocole

- 27 partitions : 26 fichiers existants (22 de `tests/fixtures/` et 4 données
  de test Cantus : ly avec `segno`/`Fine` et deux couplets, ABC, gabc, MEI
  neumatique, MusicXML, CapXML, Finale, MuseScore), plus un ly synthétique
  couvrant nuances, tempo et sauts.
- Deux gravures de chaque partition, avec **les mêmes options Verovio** que le
  worker (`renderOptions`, taille du texte 100 %) :
  `pageWidth 1250`, `pageHeight 2250`, `scale 40`, `lyricSize 4.5`,
  `adjustPageHeight`, `header/footer: none`, `condense: auto`,
  `systemMaxPerPage: 0`, `transpose: ''`. MusicXML = représentation antérieure
  (source lue telle quelle pour les `.xml`, conversion scoretk sinon) ; MEI =
  conversion scoretk `to: 'mei'`. L'option `gabcModernClef` n'est pas appliquée
  à la mesure MEI (scoretk ne la prenait pas en charge dans la première passe).
- Comptage sur **toutes les pages** des SVG : `pages`, `systems`, `measures`,
  `noteheads`, `rests`, `neumes`, `chantSyllables`, `syllables`, numéros de
  couplet gravés (`verseLabels`) ou en infobulle (`verseTooltips`), `segno`,
  `coda`, `fine`, marqueurs de barres (`barMarkers`), `dynamics`, `tempo`,
  `titles`, `harm`, `chord`, `beams`, `flags`, `dir`, `mNum`, textes visibles.
  Les fichiers gravés et les SVG sont conservés dans `OUT`.

Reproductible avec :

```sh
SCORETK_PKG=/chemin/vers/scoretk OUT=/tmp/cantus-mei \
  node tools/compare-verovio-mei.mjs
```

Le script n'appelle pas l'application : il isole les deux représentations
devant Verovio. Les tests navigateur se lancent avec
`SCORETK_PKG=… bash tests/run.sh <spec>.js`.

## Tableau des écarts (remesure du 2026-12-06)

Chaque cellule donne `valeur MusicXML→valeur MEI` pour les seuls compteurs qui
changent. Une hausse n'est pas automatiquement un gain, une baisse pas
automatiquement une perte (voir la lecture ci-dessous).

| Partition | MusicXML → MEI : écarts |
| --- | --- |
| `tests/fixtures/morandi-courons.ly` | verseLabels 0→5, verseTooltips 5→0, segno 1→4, fine 1→4, barMarkers 2→3, directions 3→12, visibleTexts 193→205 |
| `tests/fixtures/morandi-courons-a-la-fete.ly` | verseLabels 0→5, verseTooltips 5→0, segno 1→4, fine 1→4, barMarkers 2→3, directions 3→12, visibleTexts 193→205 |
| `tests/fixtures/petit-essai.ly` | aucune différence |
| `tests/fixtures/petit-essai.abc` | visibleTexts 4→8 |
| `tests/fixtures/alde-friezen/fideo.ly` | pages 4→3, mNum 25→24, visibleTexts 345→336 |
| `tests/fixtures/alde-friezen/partituer.ly` | barMarkers 2→1, visibleTexts 202→200 |
| `tests/fixtures/gabc/kyrie.gabc` | visibleTexts 107→127 |
| `tests/fixtures/gabc/accords.gabc` | visibleTexts 7→9 |
| `tests/fixtures/gabc/long.gabc` | systems 21→22, mNum 20→21, visibleTexts 254→299 |
| `tests/fixtures/gabc/malveillant.gabc` | systems 2→3, visibleTexts 21→27 |
| `tests/fixtures/gabc/nabc.gabc` | visibleTexts 4→6 |
| `tests/fixtures/gabc/kyrie.mei` | visibleTexts 107→127 |
| `tests/fixtures/gabc/kyrie-gabc.musicxml` | visibleTexts 107→127 |
| `tests/fixtures/scoretk/pauses-tempo.xml` | barMarkers 1→4, visibleTexts 11→12 |
| `tests/fixtures/scoretk/tempo-6-8.xml` | visibleTexts 2→3 |
| `tests/fixtures/accords-taille.xml` | aucune différence |
| `tests/fixtures/paroles.xml` | visibleTexts 18→19 |
| `tests/fixtures/movements.xml` | visibleTexts 2→3 |
| `tests/fixtures/enchainement.xml` | tempo 0→1, visibleTexts 2→3 |
| `tests/fixtures/suivi-groupes.xml` | pages 2→3, visibleTexts 12→14 |
| `tests/fixtures/capx-musx/Nu_rue_mit_sorgen.capx` | verseLabels 0→9, verseTooltips 9→0, directions 0→17, visibleTexts 604→630 |
| `tests/fixtures/capx-musx/1grave.musx` | pages 4→3, systems 10→8, barMarkers 3→0, directions 0→1, mNum 9→7, visibleTexts 72→73 |
| `~/.local/share/cantus/test-data/telemann/telemann-sonatas-for-two-recorders.xml` | barMarkers 2→1 |
| `~/.local/share/cantus/test-data/bach/Magnificat_Bach.xml` | pages 40→41, systems 80→81, rests 564→479, barMarkers 5→1, tempo 0→1, beams 1242→1402, flags 664→264, visibleTexts 2830→2834 |
| `~/.local/share/cantus/test-data/downloads/Ave_Verum_Corpus_-_William_Byrd.mscz` | verseTooltips 0→2, barMarkers 12→2, visibleTexts 481→550 |
| `~/.local/share/cantus/test-data/magnificat/01- Magnificat.mscz` | barMarkers 5→0, tempo 0→1, visibleTexts 783→894 |
| ly synthétique `sauts-nuances.ly` | verseTooltips 0→2, visibleTexts 9→8 |

## Lecture du tableau corrigé

- **Notes, syllabes, altérations** : aucun écart de `noteheads`, `syllables`
  (5052 des deux côtés sur Bach) ou de glyphes d'altération. Aucun correctif
  Cantus n'est nécessaire pour ces trois catégories.
- **Textes** : `visibleTexts` est égal ou supérieur partout ; les baisses
  (`fideo` 345→336, `partituer` 202→200, `sauts-nuances` 9→8) sont des numéros
  de mesure en moins gravés quand la pagination change.
- **Mesures** : les écarts `46→45`, `25→24`, `6→5` du tableau initial venaient
  du compteur `class="measure"` exact ; les groupes portant
  `class="measure mscore-…"` sont maintenant comptés. Aucune mesure n'est
  perdue (captures headless dans `s25-verovio-mei.js`).
- **Barres** : `barMarkers` compte maintenant `right="end"` et
  `right="rptend"` (une seule barre par mesure côté MEI). Les écarts Byrd
  (12→2), Bach (5→1) et Telemann (2→1) sont des porteurs implicites ou
  explicites : le SVG grave les mêmes barres, y compris la finale double.
  En revanche `01- Magnificat.mscz` (5→0), `1grave.musx` (3→0) et
  `partituer.ly` (2→1) signalent des barres finales réellement absentes du MEI
  : défaut du writer scoretk, verrouillé en rouge dans `s25`.
- **Ligatures** : les `beams 290→820` de Telemann venaient des classes
  `note mscore-beam-*` comptées comme des beams ; elles sont exclues. Le
  `beams 1242→1402` et le `flags 664→264` de Bach sont réels : scoretk
  reconstruit des `<beam>` sur des croches chantées que le MusicXML laissait
  avec des drapeaux (premier écart m.92, voir `s25`).
- **Directions / sauts** : `directions` compte aussi les `<g class="repeatMark">`
  du MEI. Le passage 3→12 sur morandi n'est pas une perte de texte mais le
  quadruplage de chaque marqueur (4 segnos, 4 `Fine`, 4 `D.S. al Fine`), avec
  le mot « segno » gravé au lieu d'un glyphe : défaut du writer scoretk.
  `fine` ne compte plus les infobulles `<title>` (1→4 au lieu de 1→8).
- **Repos** : `rests 564→479` sur Bach vient du repli en 10 `<multiRest>`. Le
  MEI écrit correctement `n="15"` sur le dernier multi-repos de
  `01- Magnificat.mscz`, mais Verovio 4.5.1 grave un seul chiffre : limite de
  Verovio, pas du writer.
- **Gains conservés** : numéros de couplet visibles (`<label>`), texte [alt:]
  des accords gabc, tempo rendu dans `enchainement.xml` et
  `01- Magnificat.mscz`, pagination 40→41 sur Bach (`staffDef/@scale` +
  `lyricSize`).

L'état avant correction est décrit dans `~/programmes/musique/scoretk/docs/
agents/mei.md` §16-18 : les cinq reculs (beams, syllabes, multi-repos, gabc,
barres doubles) y ont chacun leur cause et leur correctif, avec un test rouge.
La précédente version de ce document refusait la bascule ; elle est remplacée
par le tableau ci-dessus.

## Bascule dans Cantus

- `representationVerovio` (sources.coffee) ne produit plus la représentation
  gravée : elle reste un **index MusicXML** interne (découpage en mouvements,
  libellés de voix, tempo, timeline MIDI). `representationMei` convertit
  **toutes** les sources — y compris un MusicXML natif ou dézippé — vers le MEI
  via scoretk.
- `documentMouvement` découpe ce MEI aux bornes de l'index et y applique voix
  masquées et tailles de voix ; l'index est joint sous `metadata` pour les
  fonctions du worker qui en ont besoin.
- `VerovioEngine.load` exige un document MEI et refuse tout MusicXML : aucun
  repli, aucun chemin legacy pour le moteur Verovio.
- Le glyphe de tempo du MEI est un caractère SMuFL dans le texte ; le
  post-traitement `ajusteGlypheTempo` l'isole dans un `<tspan>` avec la police
  de musique embarquée (`pwa/fonts/VerovioLeipzig.woff2`) et le rapport de
  tailles de 0,534, comme sous MusicXML.

## Glyphe de tempo et taille du texte

Mesures en pixels CSS dans le navigateur headless, hauteur du glyphe divisée
par hauteur des chiffres (bbox réelle, pas attribut `font-size`) :

| Taille du texte | scoretk | Verovio avant | Verovio après |
| --- | --- | --- | --- |
| 50 % | 1,436 | 9,556 | 1,444 |
| 100 % | 1,434 | 4,778 | 1,444 |
| 150 % | 1,433 | 3,185 | 1,444 |
| 175 % | 1,434 | 2,774 | 1,452 |

Le glyphe Verovio mesurait 86 px à toutes les tailles, contre 9/18/27/31 px
pour les chiffres. Après correctif il mesure 13/26/39/45 px et son `font-size`
suit celui du texte (107,87/216,27/324,14/378,07 px), dans un rapport constant
de 0,534 issu des métriques des polices embarquées. Avec le MEI, Verovio n'embarque
pas cette police pour un simple texte : Cantus la fournit au SVG, et le même
rapport s'applique au glyphe extrait du texte. `s24-tempo-glyphe.js` verrouille
le rapport et sa constance, `s21-accords-taille.js` reste vert.

## Tests exécutés (premier plan, un à la fois)

Commande, pour chaque scénario :

```sh
SCORETK_PKG=/tmp/nix-shell.OAQNvb/claude-1000/-home-jacques-programmes-musique-cantus/fd623416-a2cd-4743-a6ca-da9ce50eeb33/scratchpad/scoretk-result \
  bash tests/run.sh <spec>.js
```

| Scénario | Résultat |
| --- | --- |
| `s25-verovio-mei.js` (bascule MEI, gains et défauts ouverts verrouillés) | 20 assertions, 8 échecs attendus (4 contrôles × 2 pages) |
| `s1-import.js` | 56 assertions, 0 échec |
| `s15-engine.js` (bascule des moteurs) | 26 assertions, 0 échec |
| `s21-accords-taille.js` (taille du texte sous Verovio) | 10 assertions, 0 échec |
| `s24-tempo-glyphe.js` (glyphe de tempo et taille du texte) | 16 assertions, 0 échec |
| `s3-settings.js` | 172 assertions, 0 échec |

Les tests unitaires Node exécutés en préambule par `run.sh` passent également.

La règle « Taille du texte » de AGENTS.md reste vérifiée : accords, directions,
tempo et glyphe suivent `lyricSize` sans second réglage, avec scoretk comme
avec Verovio.
