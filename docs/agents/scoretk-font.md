# Police du texte sous scoretk (2026-12-06)

À lire avant de modifier le CSS des partitions, le chargement des polices ou
le format de texte produit par scoretk.

## Constat mesuré

Dans le SVG gravé par scoretk, les paroles et les indications étaient des
`<path class="Lyrics|Text|Tempo|Harmony|…">` : **aucune `font-family`**, aucun
`<text>`. Les contours venaient bien du sous-ensemble Edwin généré par
scoretk (police de MuseScore 4.7.4, OFL 1.1), mais le navigateur les
rasterisait comme des tracés mis à l'échelle, sans indicage de police. Le
repli du navigateur ne jouait donc aucun rôle pour scoretk.

À côté :

- Verovio écrit `font-family="Times, serif"` sur ses `<tspan>`, mais la règle
  CSS `.scroll-page svg.definition-scale` la remplace par « Cantus Serif »,
  une version renommée de Liberation Serif 2.1.5 (OFL, métriques Times) ;
- MuseScore 4.7.4 exporte lui aussi des contours (cubiques) pour Edwin, avec
  l'indicage de son rasteriseur.

## Correctif

- scoretk émet désormais un `<text font-family="Edwin" font-size="…"
  font-weight="400|700">` par glyphe de texte ; la largeur des syllabes reste
  mesurée avec les avances du même Edwin (voir `docs/agents/engraving.md` §55
  dans scoretk).
- `build.js` inline `Edwin-Roman.otf` (400) et `Edwin-Bold.otf` (700), fournis
  par le paquet scoretk dans `fonts/`, en data URI dans le CSS. La PWA et le
  SPA restent autonomes ; sans paquet d'engravement, le CSS utilise
  `local("Edwin"), serif`.
- Licence et nom réservé : `pwa/fonts/Edwin-OFL.txt`, `THIRD-PARTY.md`. Les
  OTF distribués ne sont pas modifiés.

## Vérifications

`s25-scoretk-font.js` vérifie sur `index.html` et `spa.html` que les paroles
et les indications sont des `<text>` Edwin, que les deux graisses sont chargées
et qu'aucun ancien contour de texte ne subsiste. Les scénarios qui comptaient
les glyphes (`s3-settings`, `s14`, `s18`, `s22`) acceptent les deux formes ;
`s14` et `s24` mesurent l'em (`font-size`) plutôt que la boîte de ligne d'un
`<text>`, dont l'arrondi au pixel fausse le rapport 1,5.

Captures headless avant/après : voir le rapport de la tâche (dossiers
`po-shots` / `po-shots1x` du répertoire temporaire Nix de la session).
