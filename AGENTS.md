# Instructions du dépôt

## Documentation des agents

- docs/agents/tests.md — cibler un sous-test pendant le débogage ; lire avant d'utiliser les variables CANTUS_TEST_*.
- docs/agents/verovio-mei.md — mesure MusicXML contre MEI et décision de ne pas basculer Verovio ; lire avant toute reprise de ce chantier.
- docs/agents/scoretk-font.md — police Edwin des textes scoretk (paroles et annotations) ; lire avant de toucher au CSS des partitions ou aux polices embarquées.

## Règles de rendu

- Toute indication écrite gravée (paroles, accords, nuances en toutes lettres, indications de tempo, titres de couplet…) suit le réglage « Taille du texte », avec scoretk comme avec Verovio. Si une raison fondée impose d'en dissocier une annotation, sa taille devient un réglage distinct dans l'UI, jamais une valeur figée.
