# MusicXML contre MEI devant Verovio — mesure et décision

Décision de l'utilisateur : Verovio doit recevoir du MEI **dès que l'aller-retour
MEI est au moins aussi bon que MusicXML**. La mesure ci-dessous, faite le
2026-12-06 avec scoretk 0.1.0 et Verovio 4.5.1-deb523f, montre que ce n'est pas
le cas : **la bascule est refusée**, aucun chemin MusicXML n'est retiré du code.

## Protocole

- 27 partitions : 26 fichiers existants (22 de `tests/fixtures/` et 4 données
  de test Cantus : ly avec `segno`/`Fine` et deux couplets, ABC, gabc, MEI
  neumatique, MusicXML, CapXML, Finale, MuseScore), plus un ly synthétique
  couvrant nuances, tempo et sauts. Au moins 10, dont les trois cas exigés.
- Deux gravures de chaque partition, avec **les mêmes options Verovio** que le
  worker (`renderOptions`, taille du texte 100 %) :
  `pageWidth 1250`, `pageHeight 2250`, `scale 40`, `lyricSize 4.5`,
  `adjustPageHeight`, `header/footer: none`, `condense: auto`,
  `systemMaxPerPage: 0`, `transpose: ''`. MusicXML = représentation actuelle
  (source lue telle quelle pour les `.xml`, conversion scoretk sinon) ; MEI =
  conversion scoretk `to: 'mei'`. Option `gabcModernClef` non appliquée à MEI :
  scoretk ne la prend en charge que pour MusicXML, ce qui fait déjà partie du
  constat.
- Comptage sur **toutes les pages** des SVG rendus : `pages`, `systems`,
  `measures`, `noteheads`, `rests`, `neumes`, `chantSyllables`, `syllables`
  (`syl`), numéros de couplet gravés (`verseLabels`) ou en infobulle
  (`verseTooltips`), `segno`, `coda`, `fine`, marqueurs de barres (`barMarkers`,
  dans les données), `dynamics`, `tempo`, `titles`, `harm`, `chord`, `beams`,
  `flags`, `dir`, `mNum`, textes visibles. Les fichiers gravés et les SVG sont
  conservés dans `OUT`.

Reproductible avec :

```sh
SCORETK_PKG=/chemin/vers/scoretk OUT=/tmp/cantus-mei \
  node tools/compare-verovio-mei.mjs
```

Le script n'appelle pas l'application : il isole les deux représentations
devant Verovio. Les tests navigateur, eux, se lancent uniquement avec
`SCORETK_PKG=… bash tests/run.sh <spec>.js`.

## Tableau des écarts (MusicXML → MEI)

Chaque cellule donne `valeur MusicXML→valeur MEI` pour les seuls compteurs qui
changent. Une hausse n'est pas automatiquement un gain (voir les réserves).

| Partition | MusicXML → MEI : écarts |
| --- | --- |
| `tests/fixtures/morandi-courons.ly` | pages 2→3, systems 6→7, verseLabels 0→5, verseTooltips 5→0, segno 1→4, fine 1→4, barMarkers 2→3, beams 22→0, flags 0→44, directions 3→0, visibleTexts 193→205 |
| `tests/fixtures/morandi-courons-a-la-fete.ly` | pages 2→3, systems 6→7, verseLabels 0→5, verseTooltips 5→0, segno 1→4, fine 1→4, barMarkers 2→3, beams 22→0, flags 0→44, directions 3→0, visibleTexts 193→205 |
| `tests/fixtures/petit-essai.ly` | aucune différence |
| `tests/fixtures/petit-essai.abc` | visibleTexts 4→8 |
| `tests/fixtures/alde-friezen/fideo.ly` | beams 88→0, flags 8→296, mNum 25→24, visibleTexts 345→336 |
| `tests/fixtures/alde-friezen/partituer.ly` | measures 25→24, barMarkers 2→1, beams 22→0, flags 2→74, visibleTexts 202→200 |
| `tests/fixtures/gabc/kyrie.gabc` | systems 10→4, measures 28→0, noteheads 112→0, neumes 0→98, chantSyllables 0→126, syllables 98→0, barMarkers 1→0, mNum 9→0, visibleTexts 107→0 |
| `tests/fixtures/gabc/accords.gabc` | measures 1→0, noteheads 6→0, neumes 0→6, chantSyllables 0→7, syllables 3→0, barMarkers 1→0, directions 4→0, visibleTexts 7→0 |
| `tests/fixtures/gabc/long.gabc` | pages 3→2, systems 21→11, measures 72→0, noteheads 270→0, neumes 0→243, chantSyllables 0→323, syllables 234→0, barMarkers 1→0, mNum 20→0, visibleTexts 254→0 |
| `tests/fixtures/gabc/malveillant.gabc` | systems 2→1, measures 6→0, noteheads 23→0, neumes 0→21, chantSyllables 0→27, syllables 20→0, barMarkers 1→0, mNum 1→0, visibleTexts 21→0 |
| `tests/fixtures/gabc/nabc.gabc` | measures 1→0, noteheads 11→0, neumes 0→11, chantSyllables 0→10, syllables 4→10, visibleTexts 4→8 |
| `tests/fixtures/gabc/kyrie.mei` | systems 10→4, measures 28→0, noteheads 112→0, neumes 0→98, chantSyllables 0→126, syllables 98→0, barMarkers 1→0, mNum 9→0, visibleTexts 107→0 |
| `tests/fixtures/gabc/kyrie-gabc.musicxml` | systems 10→4, measures 28→0, noteheads 112→0, neumes 0→98, chantSyllables 0→126, syllables 98→0, barMarkers 1→0, mNum 9→0, visibleTexts 107→0 |
| `tests/fixtures/scoretk/pauses-tempo.xml` | beams 4→11, visibleTexts 11→12 |
| `tests/fixtures/scoretk/tempo-6-8.xml` | visibleTexts 2→3 |
| `tests/fixtures/accords-taille.xml` | aucune différence |
| `tests/fixtures/paroles.xml` | visibleTexts 18→19 |
| `tests/fixtures/movements.xml` | visibleTexts 2→3 |
| `tests/fixtures/enchainement.xml` | tempo 0→1, visibleTexts 2→3 |
| `tests/fixtures/suivi-groupes.xml` | pages 2→3, visibleTexts 12→14 |
| `tests/fixtures/capx-musx/Nu_rue_mit_sorgen.capx` | verseLabels 0→9, verseTooltips 9→0, barMarkers 3→0, directions 0→17, visibleTexts 604→630 |
| `tests/fixtures/capx-musx/1grave.musx` | pages 4→3, systems 10→9, barMarkers 3→0, beams 40→0, flags 22→142, directions 0→1, mNum 9→8, visibleTexts 72→74 |
| `~/.local/share/cantus/test-data/telemann/telemann-sonatas-for-two-recorders.xml` | systems 26→27, barMarkers 2→1, beams 290→820, mNum 25→26, visibleTexts 26→27 |
| `~/.local/share/cantus/test-data/bach/Magnificat_Bach.xml` | pages 40→60, systems 80→119, measures 204→247, rests 564→479, syllables 5052→2716, barMarkers 5→1, tempo 0→1, beams 1242→3426, flags 664→728, mNum 79→117, visibleTexts 2830→2871 |
| `~/.local/share/cantus/test-data/downloads/Ave_Verum_Corpus_-_William_Byrd.mscz` | measures 46→45, verseTooltips 0→2, barMarkers 12→1, beams 13→2, flags 34→61, visibleTexts 481→550 |
| `~/.local/share/cantus/test-data/magnificat/01- Magnificat.mscz` | pages 11→19, systems 22→37, measures 47→90, barMarkers 5→0, tempo 0→1, beams 388→0, flags 63→1077, mNum 21→36, visibleTexts 783→1059 |
| ly synthétique `sauts-nuances.ly` | measures 6→5, verseTooltips 0→2, barMarkers 2→1, directions 1→0, visibleTexts 9→8 |

## Gains confirmés de MEI

- **Numéros de couplet réellement gravés** : `<lyric number="1" name="1.">`
  devient `<verse n="1"><label>1.</label>` ; Verovio en fait un texte visible
  (`<g class="label">…1.</tspan>`) au lieu d'un simple `<title>` infobulle.
  Cas : `morandi-courons.ly` (5 couplets), `Nu_rue_mit_sorgen.capx` (9).
  C'est le gain visible qui aurait justifié un scénario rouge.
- **Segno/Fine conservés** et même plus explicites : `1→4` segno et `1→4` Fine
  sur les deux morandi (marqueurs `repeatMark`/`mscore-marker-…` au lieu de
  `<direction>`).
- Tempo et accords : aucun recul. `accords-taille.xml` est strictement égal
  (2 accords `<harm>`, tempo et directions identiques) ; `enchainement.xml`
  gagne même un tempo rendu.
- Notes : hors gabc, le nombre de têtes de notes est identique des deux côtés
  (par exemple 5053 pour le Magnificat de Bach) — le recul observé sur
  `notes` dans une première passe venait de variantes de la classe SVG
  `note`, pas d'une perte de notes.

## Reculs MEI à corriger dans scoretk

1. **Gabc / chant grégorien — perte totale du texte et de la notation moderne**
   (`tests/fixtures/gabc/kyrie.gabc`, `accords.gabc`, `long.gabc`,
   `malveillant.gabc`, `nabc.gabc`, `kyrie.mei`, `kyrie-gabc.musicxml`).
   - Élément : `<syl>` dans `<syllable>`. scoretk les écrit bien dans le MEI,
     mais Verovio 4.5.1 n'en grave aucun (`visibleTexts 107→0`, `syllables
     98→0` sur `kyrie.gabc`). Les paroles du chant disparaissent de la page.
   - Élément : `<staffDef lines="4"><clef shape="C" line="3">`. L'option
     `gabcModernClef`, qui donne la portée à 5 lignes et la clé de sol dans le
     MusicXML de la vue classique, est sans effet sur la sortie MEI (vérifié
     avec `gabcModernClef: true` et `xmlFullSupport/xmlLosslessRoundTrip`).
     Résultat : 112 têtes de notes et 28 mesures en MusicXML contre 98 neumes
     et aucune mesure en MEI.
   - Élément : numéros de mesure (`mNum 9→0`) et marqueurs de barres
     (`barMarkers 1→0`).
   - Ce n'est pas un correctif simple côté Cantus : il faudrait soit une
     representation gabc moderne en MEI côté scoretk, soit conserver le
     MusicXML pour ce cas — ce que la décision exclut (`pas de legacy`).
2. **Lyrics — perte massive sur une vraie partition**
   (`~/.local/share/cantus/test-data/bach/Magnificat_Bach.xml`).
   - Élément : `<lyric number="1">` (5052 occurrences) → `<syl>` (2716
     occurrences) dans le MEI produit par scoretk ; la gravure suit
     (`syllables 5052→2716`). 2336 syllabes manquantes.
   - Correction attendue dans l'export MEI de scoretk, pas dans Cantus.
3. **Liaisons de croches — systématiquement remplacées par des drapeaux**
   (`morandi-courons.ly` 22→0 beams et 0→44 flags ; `alde-friezen/fideo.ly`
   88→0 et 8→296 ; `1grave.musx` 40→0 et 22→142 ; `01- Magnificat.mscz`
   388→0 et 63→1077). Le MEI de scoretk n'écrit pas de `<beam>` ; les notes
   sont là, mais la lecture rythmique gravée change. Correctif scoretk.
4. **Mesures et pagination altérées**
   (`Magnificat_Bach.xml` 40→60 pages, 204→247 mesures gravées ;
   `01- Magnificat.mscz` 11→19 pages, 47→90 mesures ; `morandi-courons.ly`
   2→3 pages ; `suivi-groupes.xml` 2→3 pages). Même une page de plus change
   les marqueurs de suivi et les positions mémorisées. Correctif scoretk.
5. **Barres doubles / marqueurs de fin de mesure**
   (`Nu_rue_mit_sorgen.capx` 3→0, `1grave.musx` 3→0, `paroles.xml` conservé,
   `morandi-courons.ly` 2→3). scoretk n'écrit pas les `<barLine form="dbl">`
   explicites pour CapXML/Finale ; Verovio n'en déduit qu'une partie. À noter
   que `barMarkers` compte des marqueurs dans les données, dont `right="end"`
   qui n'est pas forcément une barre double gravée.
6. **Directions textuelles** (`morandi-courons.ly` 3→0) : les marqueurs
   `segno`/`Fine` sont conservés autrement (voir gains), mais les
   `<direction>` autres que tempo disparaissent de la gravure MEI.

## Décision

MEI n'est **pas** au moins aussi bon que MusicXML partout, et les reculs ne
se réduisent pas à un correctif simple côté Cantus (paroles gabc, lyrics du
Magnificat, beams, pagination). **Aucune bascule** : `representationVerovio`
continue de produire du MusicXML, `renderEngine: "verovio"` consomme la même
représentation qu'avant, et aucun repli n'est à retirer puisqu'aucun n'a été
ajouté. Aucun scénario rouge de gain n'est introduit : il n'y a pas de gain
à verrouiller tant que scoretk n'a pas corrigé les points ci-dessus.

La règle « Taille du texte » reste vérifiée par le scénario existant
`s21-accords-taille.js` (commit f508a6e) : accords et indications écrites
suivent bien `lyricSize`, la portée ne bouge pas.

## Glyphe de tempo et taille du texte (2026-12-06)

Cause de l'écart signalé sous Verovio sur `♩ = 90` : Verovio 4.5.1 n'a aucune
option de taille pour les glyphes SMuFL gravés dans une indication de tempo.
Son SVG porte `font-size="720px"` sur le glyphe, quelle que soit `lyricSize`,
tandis que la partie textuelle (« = 90 ») passe de 202 px à 708 px quand
« Taille du texte » va de 50 % à 175 %. Ni le CSS de Cantus (le SVG gravé est
inséré tel quel) ni le post-traitement du réglage (qui ne modifie que
`lyricSize`) ne touchaient à ce glyphe : c'est bien la taille figée dans le SVG
Verovio, pas une option de rendu ni une règle CSS, qui casse la proportion.
scoretk, lui, fait varier les deux ensemble.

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
de 0,534 issu des métriques des polices embarquées (hauteur du glyphe Leipzig
= 2,99 × sa taille de police, hauteur du texte = 1,11 × la sienne, rapport
visé 1,43). Le post-traitement est dans `VerovioEngine.renderPage` ;
`s24-tempo-glyphe.js` verrouille le rapport et sa constance (16 assertions,
0 échec), `s21-accords-taille.js` reste vert et voit désormais le glyphe passer
de 216,27 à 324,14 px entre 100 % et 150 %.

## Tests exécutés (premier plan, un à la fois)

Commande, pour chaque scénario :

```sh
SCORETK_PKG=/tmp/nix-shell.OAQNvb/claude-1000/-home-jacques-programmes-musique-cantus/fd623416-a2cd-4743-a6ca-da9ce50eeb33/scratchpad/scoretk-result \
  bash tests/run.sh <spec>.js
```

| Scénario | Résultat |
| --- | --- |
| `s21-accords-taille.js` (taille du texte sous Verovio) | 10 assertions, 0 échec |
| `s1-import.js` | 56 assertions, 0 échec |
| `s12-export.js` | 16 assertions, 0 échec |
| `s22-gabc-classique-direct.js` | 8 assertions, 0 échec |
| `s15-engine.js` (bascule des moteurs) | 26 assertions, 0 échec |
| `s24-tempo-glyphe.js` (glyphe de tempo et taille du texte) | 16 assertions, 0 échec |
| `s3-settings.js` | 172 assertions, 4 échecs préexistants sur les accroches d'accueil (CapXML/Finale ajoutés sans mise à jour des attentes), sans rapport avec le rendu |

Les tests unitaires Node exécutés en préambule par `run.sh` passent également.
