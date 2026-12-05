# Cibler un sous-test pendant le débogage

Une passe complète de `s3-settings.js` dure plusieurs minutes et reconstruit
`dist/` à chaque lancement. Pour ne rejouer qu'une vérification, trois
variables suffisent :

- `CANTUS_TEST_ONLY=<regex>` : motif JavaScript (insensible à la casse)
  appliqué aux libellés d'assertions. Les assertions non retenues sont
  comptées **SAUTÉ**, jamais OK ; les échecs restent des échecs. Les scénarios
  dont les étapes sont dépendantes découpent leur travail en blocs de plus
  haut niveau (`L.run('runTelemann', runTelemann, ...)` dans
  `tests/s3-settings.js`). Le filtre porte alors sur ces blocs : si aucune de
  leurs assertions ne correspond, le bloc n'est pas exécuté du tout, ce qui
  évite les longues attentes Playwright.
- `CANTUS_TEST_PAGES=<liste>` : pages à tester, séparées par des virgules
  (`index.html,spa.html` par défaut).
- `CANTUS_TEST_NOBUILD=1` : réutilise le `dist/` existant (erreur claire si la
  page demandée n'y est pas). Construire `dist/` une fois sans cette variable
  avant de s'en servir.

Exemple, après un premier build :

```sh
SCORETK_PKG=… CANTUS_TEST_ONLY='Taille de voix' CANTUS_TEST_PAGES=index.html \
  CANTUS_TEST_NOBUILD=1 bash tests/run.sh s3-settings.js
```

**Rappel :** le filtre est un outil de débogage, pas une validation. Relancer
le scénario complet, sans aucune de ces variables, avant de rendre la main.
