# scroll-target.coffee — cible du défilement vertical avec recouvrement en
# systèmes (nombre de systèmes), sans DOM.
#
# Entrées : tops et bottoms des systèmes affichés, en coordonnées de défilement
# du slot (même référentiel que slot.scrollTop), scrollTop courant, hauteur de
# la zone visible, nombre n de systèmes à recouvrir, sens (1 avant, -1 arrière)
# et tolérance en pixels.
#
# Le recouvrement en systèmes ne s'applique que si au moins DEUX systèmes sont
# entièrement visibles. `n` est alors limité à (visibles - 1) : les n derniers
# systèmes entièrement visibles restent en haut de l'écran en avançant, les n
# premiers restent en bas en reculant. Avec un seul système visible, la
# fonction renvoie null : l'appelant se replie sur le recouvrement en
# pourcentage ou sur le pas de page.
#
# API exposée (window.__musicaScrollTarget dans le navigateur, module.exports
# en CommonJS pour les tests Node) :
#   systemOverlapTarget(tops, bottoms, scrollTop, height, n, dir, tolerance)
#       -> nouvelle valeur de scrollTop, ou null si le mode ne s'applique pas
#   systemFollowTarget(tops, bottoms, scrollTop, height, n, playedIndex, tolerance)
#       -> même cible (vers l'avant) si le système joué est l'un des n derniers
#          entièrement visibles et qu'un système suivant est incomplet, sinon null

isFiniteNumber = (value) ->
  typeof value is "number" and isFinite value

# Indices des systèmes entièrement visibles, dans l'ordre vertical. La
# tolérance est une marge : un système posé exactement en haut (ou en bas) de
# l'écran compte comme visible, malgré les arrondis de mise en page.
visibleSystems = (tops, bottoms, current, view, tol) ->
  visible = []
  for top, index in tops
    bottom = bottoms[index]
    continue unless isFiniteNumber(top) and isFiniteNumber(bottom)
    if top >= current - tol and bottom <= current + view + tol
      visible.push index
  visible

systemOverlapTarget = (tops, bottoms, scrollTop, height, n, dir, tolerance = 0) ->
  return null unless Array.isArray(tops) and Array.isArray(bottoms)
  return null unless tops.length is bottoms.length and tops.length > 0

  current = Number scrollTop
  view = Number height
  count = Math.floor Number n
  tol = Number tolerance
  direction = if Number(dir) < 0 then -1 else 1
  return null unless isFiniteNumber(current) and isFiniteNumber(view)
  return null unless view > 0 and isFiniteNumber(count) and count > 0
  tol = 0 unless isFiniteNumber tol

  visible = visibleSystems tops, bottoms, current, view, tol
  return null if visible.length < 2

  # n ne peut pas dépasser le nombre de systèmes qui resteront à l'écran.
  overlap = Math.min count, visible.length - 1

  if direction > 0
    # Premier système qui commence dans l'écran sans y tenir entièrement :
    # c'est lui qui borne les n systèmes entièrement visibles à conserver.
    firstIncomplete = null
    for top, index in tops
      continue unless isFiniteNumber top
      continue if top < current - tol
      unless index in visible
        firstIncomplete = index
        break
    return null unless firstIncomplete?
    targetIndex = firstIncomplete - overlap
    return null if targetIndex < 0
    # Avancer vers le haut d'un système déjà en haut n'est pas un pas.
    return null unless tops[targetIndex] > current + tol
    tops[targetIndex]
  else
    # La cible amène le n-ième système entièrement visible en bas de l'écran :
    # les n premiers systèmes visibles restent donc en bas.
    index = visible[0] + overlap - 1
    bottom = bottoms[index]
    return null unless isFiniteNumber bottom
    target = bottom - view
    return null unless target < current - tol
    Math.max 0, target

# Suivi de lecture avec recouvrement en systèmes. Le système joué est désigné
# par son index dans `tops`/`bottoms` ; s'il fait partie des n derniers systèmes
# entièrement visibles et qu'un système suivant ne tient pas entièrement dans
# l'écran, on renvoie la cible du tourne-page avant (les n derniers systèmes
# remontent en haut, le système joué reste visible). Sinon null : l'appelant
# garde son comportement (saut de page, suivi par système, etc.).
systemFollowTarget = (tops, bottoms, scrollTop, height, n, playedIndex, tolerance = 0) ->
  return null unless Array.isArray(tops) and Array.isArray(bottoms)
  return null unless tops.length is bottoms.length and tops.length > 0

  current = Number scrollTop
  view = Number height
  count = Math.floor Number n
  played = Number playedIndex
  tol = Number tolerance
  return null unless isFiniteNumber(current) and isFiniteNumber(view)
  return null unless view > 0 and isFiniteNumber(count) and count > 0
  return null unless isFiniteNumber played
  tol = 0 unless isFiniteNumber tol

  visible = visibleSystems tops, bottoms, current, view, tol
  return null if visible.length < 2
  position = visible.indexOf played
  return null if position < 0
  overlap = Math.min count, visible.length - 1
  return null if position < visible.length - overlap

  # Un système suivant incomplet est nécessaire : en fin de partition il n'y a
  # rien à faire remonter.
  followingIncomplete = false
  for top, index in tops when index > played
    continue unless isFiniteNumber(top) and top >= current - tol
    unless index in visible
      followingIncomplete = true
      break
  return null unless followingIncomplete

  systemOverlapTarget tops, bottoms, current, view, count, 1, tol

api = {systemOverlapTarget, systemFollowTarget}

window.__musicaScrollTarget = api if typeof window isnt 'undefined'
module.exports = api if typeof module isnt 'undefined' and module.exports?
