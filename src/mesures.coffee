# mesures.coffee — passage entre pages et mesures, sans DOM.
#
# Le worker renvoie pour chaque mouvement `pageByMeasure` (voir
# `buildPageIndex` dans worker.coffee) : une entrée par mesure écrite LOCALE au
# mouvement, indexée par son ordinal 0-basé (longueur = nombre réel de mesures).
# Les mesures de silence (multi-repos replié) n'ont pas d'entrée au timemap et
# héritent de la page de la dernière mesure connue. `pageByWrittenIndex` reste
# la carte compacte du suivi de lecture (elle ne sert ici qu'en son absence).
# Ce module traduit entre cette carte et les numéros de mesure affichés, en
# numérotation globale (à la suite sur toute la partition) ou par mouvement.
#
# API exposée (window.__musicaMesures dans la page, module.exports en CommonJS
# pour les tests Node) :
#   measureAtPage(pages, localPage) -> numéro de mesure 1-basé ou null
#       Première mesure dont la page est `localPage` ; sur une page sans début
#       de mesure, la dernière mesure commencée avant. null si aucune mesure ne
#       commence avant cette page.
#   pageOfMeasure(pages, measure) -> page locale 1-basée ou null
#       Page de la mesure ; une entrée null (pont non résolu) prend la page de
#       la mesure suivante connue, sinon de la précédente.
#   locateMeasure(movements, globalPage, mode) -> indication ou null
#       {mode, measure, total, totalComplete, movement, movementCount} pour la
#       page globale affichée. `movements` sont les objets de l'application
#       ({pageCount, pageByMeasure, pageByWrittenIndex}). null quand la carte
#       manque ou est vide : l'appelant retombe sur l'affichage page / pages.
#   pageForMeasure(movements, mode, movementIndex, measure) -> page globale ou null
#       Index de mouvement 0-basé ; ignoré en mode global. Sert au saut.
#   MODE_GLOBAL, MODE_MOVEMENT

MODE_GLOBAL = 'global'
MODE_MOVEMENT = 'movement'

normalizeMode = (mode) ->
  if mode is MODE_MOVEMENT then MODE_MOVEMENT else MODE_GLOBAL

# Une carte utilisable porte au moins une mesure.
hasMap = (pages) ->
  Array.isArray(pages) and pages.length > 0

# Carte mesure → page d'un mouvement. `pageByMeasure` est indexée par ordinal
# et doit primer : la carte compacte du suivi n'a pas la même longueur dès
# qu'une mesure de silence multiple n'est pas gravée. `pageByWrittenIndex` ne
# sert de repli que pour un mouvement sans carte indexée (gabc, ancien worker).
measureMap = (movement) ->
  pages = movement?.pageByMeasure
  return pages if hasMap pages
  movement?.pageByWrittenIndex

positivePage = (value) ->
  page = Number value
  if isFinite(page) and page >= 1 then page else null

# Première mesure dont la page est `localPage`, sinon dernière mesure commencée
# avant. La carte est ordonnée par page croissante (ordre du XML).
measureAtPage = (pages, localPage) ->
  return null unless Array.isArray pages
  target = positivePage localPage
  return null unless target?
  last = null
  for value, index in pages
    page = positivePage value
    continue unless page?
    if page is target
      return index + 1
    if page < target
      last = index + 1
    else
      break
  last

# Page locale d'une mesure. Une mesure sans page (repliée, non résolue) prend
# la page de la mesure suivante connue, sinon de la précédente.
pageOfMeasure = (pages, measure) ->
  return null unless Array.isArray pages
  index = Number(measure) - 1
  return null unless isFinite(index) and index >= 0 and index < pages.length
  value = positivePage pages[index]
  return value if value?
  i = index + 1
  while i < pages.length
    value = positivePage pages[i]
    return value if value?
    i++
  i = index - 1
  while i >= 0
    value = positivePage pages[i]
    return value if value?
    i--
  null

# Total de mesures connues. `complete` est faux quand un mouvement paginé n'a
# pas de carte : en numérotation globale, son total resterait alors inconnu et
# l'affichage ne prétend pas le connaître.
knownMeasureTotals = (movements) ->
  total = 0
  complete = true
  for movement in movements or []
    count = Number(movement?.pageCount) or 0
    continue if count is 0
    pages = measureMap movement
    if hasMap pages
      total += pages.length
    else
      complete = false
  {total, complete}

# Indication de mesure pour la page globale affichée. null = repli page/pages.
locateMeasure = (movements, globalPage, mode = MODE_GLOBAL) ->
  return null unless Array.isArray movements
  page = positivePage globalPage
  return null unless page?
  offset = 0
  for movement, index in movements
    count = Number(movement?.pageCount) or 0
    continue if count is 0
    if page <= offset + count
      pages = measureMap movement
      return null unless hasMap pages
      localMeasure = measureAtPage pages, page - offset
      return null unless localMeasure?
      if normalizeMode(mode) is MODE_MOVEMENT
        return {
          mode: MODE_MOVEMENT
          measure: localMeasure
          total: pages.length
          totalComplete: true
          movement: index + 1
          movementCount: movements.length
        }
      # Numérotation globale : il faut les cartes de tous les mouvements
      # précédents pour connaître l'ordinal. Un total partiel reste affichable
      # (mouvements suivants pas encore chargés) mais est signalé incomplet.
      before = 0
      for previous, previousIndex in movements when previousIndex < index
        previousCount = Number(previous?.pageCount) or 0
        continue if previousCount is 0
        previousPages = measureMap previous
        return null unless hasMap previousPages
        before += previousPages.length
      total = before + pages.length
      complete = true
      for next, nextIndex in movements when nextIndex > index
        nextCount = Number(next?.pageCount) or 0
        continue if nextCount is 0
        nextPages = measureMap next
        unless hasMap nextPages
          complete = false
          continue
        total += nextPages.length
      return {
        mode: MODE_GLOBAL
        measure: before + localMeasure
        total
        totalComplete: complete
        movement: index + 1
        movementCount: movements.length
      }
    offset += count
  null

# Page globale qui contient une mesure. En mode par mouvement, `movementIndex`
# désigne le mouvement choisi (0-basé) ; en mode global il est ignoré.
pageForMeasure = (movements, mode, movementIndex, measure) ->
  return null unless Array.isArray movements
  wanted = Number measure
  return null unless isFinite(wanted) and wanted >= 1
  if normalizeMode(mode) is MODE_MOVEMENT
    index = Number movementIndex
    return null unless isFinite(index) and index >= 0 and index < movements.length
    movement = movements[index]
    pages = measureMap movement
    return null unless hasMap pages
    localPage = pageOfMeasure pages, wanted
    return null unless localPage?
    start = 0
    for previous, previousIndex in movements when previousIndex < index
      start += Number(previous?.pageCount) or 0
    return start + localPage
  cumulative = 0
  offset = 0
  for movement in movements
    count = Number(movement?.pageCount) or 0
    continue if count is 0
    pages = measureMap movement
    return null unless hasMap pages
    if wanted <= cumulative + pages.length
      localPage = pageOfMeasure pages, wanted - cumulative
      return null unless localPage?
      return offset + localPage
    cumulative += pages.length
    offset += count
  null

api = {
  MODE_GLOBAL, MODE_MOVEMENT
  measureAtPage, pageOfMeasure, knownMeasureTotals
  locateMeasure, pageForMeasure
}

window.__musicaMesures = api if typeof window isnt 'undefined'
self.__musicaMesures = api if typeof self isnt 'undefined'
module.exports = api if typeof module isnt 'undefined' and module.exports?
