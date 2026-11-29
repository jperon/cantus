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

isFiniteNumber = (value) ->
  typeof value is "number" and isFinite value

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

  # Indices des systèmes entièrement visibles, dans l'ordre vertical. La
  # tolérance est une marge : un système posé exactement en haut (ou en bas) de
  # l'écran compte comme visible, malgré les arrondis de mise en page.
  visible = []
  for top, index in tops
    bottom = bottoms[index]
    continue unless isFiniteNumber(top) and isFiniteNumber(bottom)
    if top >= current - tol and bottom <= current + view + tol
      visible.push index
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

api = {systemOverlapTarget}

window.__musicaScrollTarget = api if typeof window isnt 'undefined'
module.exports = api if typeof module isnt 'undefined' and module.exports?
