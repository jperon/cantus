# Découpage de la représentation pour Verovio (aujourd'hui MusicXML) en
# mouvements et application des réglages de voix (masquage, tailles).
# La représentation est produite par une seule fonction, representationVerovio
# (sources.coffee) : ce fichier ne fait que la découper et l'adapter.
# Capture the attributes in effect at each split point, in one pass per part
# Returns {splitIndex: [attributes per part]}
captureSplitAttrs = (parts, splitPoints) ->
  splitAttrs = {}
  for splitIndex in splitPoints
    splitAttrs[splitIndex] = []
  for part in parts
    state =
      staves: null
      clefs: []
      key: null
      time: null
      divisions: null
      transpose: null
    for measure, i in part.querySelectorAll("measure")
      # Snapshot the state before this measure, i.e. as it starts
      splitAttrs[i].push Object.assign({}, state) if splitAttrs[i]?
      attrs = measure.querySelector("attributes")
      if attrs
        staves = attrs.querySelector("staves")
        state.staves = staves if staves
        clefs = attrs.querySelectorAll("clef")
        state.clefs = Array.from(clefs) if clefs.length > 0
        key = attrs.querySelector("key")
        state.key = key if key
        time = attrs.querySelector("time")
        state.time = time if time
        divisions = attrs.querySelector("divisions")
        state.divisions = divisions if divisions
        transpose = attrs.querySelector("transpose")
        state.transpose = transpose if transpose
  splitAttrs

# Aligne les identifiants de mesure sur ceux de la timeline scoretk : scoretk
# nomme la mesure m d'une partie p « p{p}-m{m} » dans sa timeline, mais son
# export MusicXML simple n'écrit pas d'id. On les pose donc ici, une fois, pour
# que Verovio conserve ces ids (son measureOn) et que la jointure page↔temps
# puisse se faire par identifiant et non par position, y compris quand Verovio
# replie les mesures d'un multi-repos.
ensureMeasureIds = (doc) ->
  for part, p in Array.from doc.querySelectorAll "part"
    for measure, m in Array.from part.querySelectorAll "measure"
      continue if measure.getAttribute "id"
      id = "p#{p}-m#{m}"
      measure.setAttribute "id", id
      measure.setAttributeNS "http://www.w3.org/XML/1998/namespace", "xml:id", id
  doc

# Detect split points and capture attributes at each point (lazy approach)
# Returns {doc, splitPoints, splitAttrs, totalMeasures}
detectSplitPoints = (xmlString) ->
  doc = new DOMParser().parseFromString xmlString, "application/xml"

  # Insert system breaks once, in place: preprocessMusicXML only adds <print>
  # elements, which neither detection below nor the measure list observe.
  preprocessMusicXML doc
  ensureMeasureIds doc

  parts = doc.querySelectorAll("part")
  unless parts.length > 0
    return {doc, splitPoints: [], splitAttrs: {}, totalMeasures: 0}

  firstPartMeasures = parts[0].querySelectorAll("measure")
  totalMeasures = firstPartMeasures.length
  MAX_MEASURES_PER_MOVEMENT = 50

  splitPoints = []

  # PHASE 1: Movement metadata
  for measure, i in firstPartMeasures
    mn = measure.querySelector("movement-number")
    if mn and i > 0
      splitPoints.push i
      console.log "Mouvement déclaré à la mesure #{i}"

  # PHASE 2: Split at double barlines if needed
  if splitPoints.length is 0 and totalMeasures > MAX_MEASURES_PER_MOVEMENT
    allDoubleBarlines = []
    for measure, i in firstPartMeasures
      continue if i is 0 or i >= totalMeasures - 2
      barlines = measure.querySelectorAll('barline[location="right"]')
      for barline in Array.from(barlines)
        barStyle = barline.querySelector("bar-style")
        if barStyle
          style = barStyle.textContent.trim()
          if style is "light-heavy"
            hasDS = measure.querySelector('sound[dalsegno]')
            hasDC = measure.querySelector('sound[dacapo]')
            unless hasDS or hasDC
              nextMeasure = firstPartMeasures[i + 1]
              if nextMeasure and nextMeasure.querySelector("note")
                allDoubleBarlines.push i + 1

    prevSplit = 0
    for sp in allDoubleBarlines
      segmentSize = sp - prevSplit
      if segmentSize >= MAX_MEASURES_PER_MOVEMENT
        splitPoints.push sp
        prevSplit = sp

    lastSplit = if splitPoints.length > 0 then splitPoints[splitPoints.length - 1] else 0
    remainingMeasures = totalMeasures - lastSplit

    while remainingMeasures > MAX_MEASURES_PER_MOVEMENT
      foundSplit = false
      for sp in allDoubleBarlines
        if sp > lastSplit and sp - lastSplit >= MAX_MEASURES_PER_MOVEMENT
          splitPoints.push sp
          lastSplit = sp
          remainingMeasures = totalMeasures - lastSplit
          foundSplit = true
          break
      break unless foundSplit

    console.log "Double barres trouvées: #{allDoubleBarlines.join(', ')}" if allDoubleBarlines.length > 0

  splitPoints = [...new Set(splitPoints)].sort((a, b) -> a - b)
  console.log "Points de découpage: #{splitPoints.join(', ')}" if splitPoints.length > 0

  # Capture attributes at each split point
  splitAttrs = captureSplitAttrs parts, splitPoints

  bounds = [0, ...splitPoints, totalMeasures]
  {doc, splitPoints, splitAttrs, totalMeasures, bounds}

# Libellé de chaque voix d'un document : part-name, sinon part-abbreviation,
# sinon id (la règle d'affichage du panneau). Les voix sont identifiées par ce
# libellé et non par leur id : chaque fichier d'une entrée renumérote ses
# parties à partir de P1. Un même libellé répété dans le document est suffixé
# « #2 », « #3 »... dans l'ordre du part-list.
partLabels = (doc) ->
  labels = {}
  used = new Set()
  for part in Array.from doc.querySelectorAll "score-part"
    id = part.getAttribute "id"
    name = part.querySelector("part-name")?.textContent.trim()
    name = part.querySelector("part-abbreviation")?.textContent.trim() unless name
    base = name or id
    label = base
    n = 1
    while used.has label
      n += 1
      label = "#{base} ##{n}"
    used.add label
    labels[id] = label
  labels

# Indices des voix masquées dans l'ordre des `score-part` de la représentation,
# qui est aussi celui des parties lues par scoretk (comme pour `partSizes`).
# Une seule table des libellés : partLabels, partagée avec le masquage Verovio.
# Toutes les voix masquées -> aucune exclusion : une partition sans portée ne
# doit jamais être affichée (même garde que applyPartsSettings).
indicesPartsMasquees = (doc, hidden = hiddenParts) ->
  return [] unless doc? and hidden.size > 0
  labels = partLabels doc
  parts = Array.from doc.querySelectorAll "score-part"
  indices = (i for part, i in parts when hidden.has labels[part.getAttribute "id"])
  return [] if indices.length is parts.length
  indices

# Vrai si un des score-part retirés appartient à un <part-group>. Le groupe
# perd alors un membre, et s'il les perd tous il ne contient plus aucune
# partie : Verovio rend les pages mais n'émet plus de timemap du tout
# (`renderToTimemap` renvoie `{}`), donc plus aucun marqueur de suivi. Les
# bornes des groupes ne décrivent plus le score réduit : on les retire tous.
partGroupAffected = (doc, removed) ->
  list = doc.querySelector "part-list"
  return false unless list
  active = []
  for child in Array.from list.children
    if child.tagName is "part-group"
      number = child.getAttribute "number"
      if child.getAttribute("type") is "start"
        active.push number
      else
        index = active.lastIndexOf number
        active.splice index, 1 if index >= 0
    else if child.tagName is "score-part" and active.length > 0 and removed.has child.getAttribute("id")
      return true
  false

# Retire d'un document les parties masquées et leur entrée de <part-list>
removeHiddenParts = (doc, hidden, labels = partLabels doc) ->
  return doc unless hidden.size > 0
  removed = new Set()
  for el in Array.from doc.querySelectorAll "score-part"
    id = el.getAttribute "id"
    removed.add id if labels[id]? and hidden.has labels[id]
  return doc unless removed.size > 0
  if partGroupAffected doc, removed
    for el in Array.from doc.querySelectorAll "part-group"
      el.parentNode.removeChild el
  for el in Array.from doc.querySelectorAll "part, score-part"
    id = el.getAttribute "id"
    el.parentNode.removeChild el if removed.has id
  doc

# Taille des voix : <staff-details><staff-size>N</staff-size></staff-details>
# Réutilise (et met à l'échelle) les staff-details existants de la partie :
# Verovio ignore un second staff-details. La taille choisie est relative à
# leur staff-size d'origine (100 s'il est absent).
applyPartSizes = (doc, labels = partLabels doc) ->
  return doc if Object.keys(partSizes).length is 0
  for part in Array.from doc.querySelectorAll "part"
    size = partSizes[labels[part.getAttribute "id"]]
    continue unless size? and size isnt 100
    measure = part.querySelector "measure"
    continue unless measure
    attrs = measure.querySelector "attributes"
    unless attrs
      attrs = doc.createElement "attributes"
      measure.insertBefore attrs, measure.firstChild
    staves = parseInt attrs.querySelector("staves")?.textContent ? "1"
    staves = 1 unless staves > 1
    # staff-details sans number : toutes les portées ; avec number : une portée
    existing = Array.from part.querySelectorAll "staff-details"
    covers = (details, n) ->
      num = details.getAttribute "number"
      not num? or parseInt(num) is n
    # staff-details se place après les clefs, avant transpose et suivants
    anchor = null
    for child in attrs.children
      if child.tagName in ["transpose", "for-part", "directive", "measure-style"]
        anchor = child
        break
    # Taille relative à la valeur d'origine de chaque staff-details
    setSize = (details) ->
      sizeEl = details.querySelector "staff-size"
      origin = if sizeEl then parseFloat(sizeEl.textContent) else 100
      unless sizeEl
        sizeEl = doc.createElement "staff-size"
      # staff-size est le dernier enfant prévu par le schéma
      details.appendChild sizeEl
      sizeEl.textContent = String Math.round(origin * size) / 100
    # Tous les staff-details de la partie, quelle que soit la mesure
    setSize details for details in existing
    # Portée sans staff-details : en créer un dans la première mesure
    for n in [1..staves]
      continue if existing.some (el) -> covers el, n
      details = doc.createElement "staff-details"
      details.setAttribute "number", String(n) if staves > 1
      attrs.insertBefore details, anchor
      setSize details
  doc

# Applique masquage et tailles à un mouvement. Les voix sont identifiées par
# leur libellé (partLabels), pas par leur id renuméroté dans chaque fichier.
# Un mouvement dont toutes les voix sont masquées est affiché sans masquage :
# il ne doit jamais devenir vide.
#
# Un seul réglage, deux destinations possibles décidées ici et nulle part
# ailleurs : `sizesInRepresentation` vaut pour le moteur qui ne connaît pas
# l'option `partSizes` (Verovio). scoretk reçoit les mêmes pourcentages en
# option, sans réécrire la représentation.
applyPartsSettings = (doc, options = {}) ->
  labels = partLabels doc
  hidden = hiddenParts
  parts = Array.from doc.querySelectorAll "score-part"
  if parts.length > 0 and parts.every((part) -> hiddenParts.has labels[part.getAttribute "id"])
    hidden = new Set()
  removeHiddenParts doc, hidden, labels
  applyPartSizes doc, labels if options.sizesInRepresentation
  doc

# Extract a single movement by index (lazy extraction)
# movementIndex: 0-based, where 0 is first movement
extractMovement = (splitInfo, movementIndex, options = {}) ->
  {doc, splitPoints, splitAttrs, totalMeasures} = splitInfo
  serializer = new XMLSerializer()

  # No splits: the whole document is movement 0
  if splitPoints.length is 0
    return null unless movementIndex is 0
    clone = doc.cloneNode true
    applyPartsSettings clone, options
    return serializer.serializeToString clone

  # Calculate start and end measure indices for this movement
  allPoints = [0, ...splitPoints, totalMeasures]
  startMeasure = allPoints[movementIndex]
  endMeasure = allPoints[movementIndex + 1]

  unless startMeasure? and endMeasure?
    return null

  # Work on a copy: the split document stays intact for the other movements
  clone = doc.cloneNode true

  for part, pIdx in clone.querySelectorAll("part")
    # Remove measures outside this movement
    for measure, i in Array.from(part.querySelectorAll("measure")) when i < startMeasure or i >= endMeasure
      measure.parentNode.removeChild measure

    # Insert attributes at start if not first movement
    if startMeasure > 0 and splitAttrs[startMeasure]?[pIdx]
      attrs = splitAttrs[startMeasure][pIdx]
      firstMeasure = part.querySelector("measure")
      if firstMeasure
        existingAttrs = firstMeasure.querySelector("attributes")

        newAttrsEl = clone.createElement("attributes")
        if attrs.divisions
          newAttrsEl.appendChild attrs.divisions.cloneNode(true)
        if attrs.key
          newAttrsEl.appendChild attrs.key.cloneNode(true)
        if attrs.time
          newAttrsEl.appendChild attrs.time.cloneNode(true)
        if attrs.staves
          newAttrsEl.appendChild attrs.staves.cloneNode(true)
        for clef in attrs.clefs or []
          newAttrsEl.appendChild clef.cloneNode(true)
        if attrs.transpose
          newAttrsEl.appendChild attrs.transpose.cloneNode(true)

        if existingAttrs
          for child in Array.from(newAttrsEl.children)
            # Pour les clefs, vérifier par numéro de portée
            if child.tagName is "clef"
              staffNum = child.getAttribute("number")
              existingClef = existingAttrs.querySelector("clef[number=\"#{staffNum}\"]")
              unless existingClef
                existingAttrs.insertBefore child.cloneNode(true), existingAttrs.firstChild
            else if child.tagName is "staves"
              unless existingAttrs.querySelector("staves")
                existingAttrs.insertBefore child.cloneNode(true), existingAttrs.firstChild
            else
              unless existingAttrs.querySelector(child.tagName)
                existingAttrs.insertBefore child.cloneNode(true), existingAttrs.firstChild
        else if newAttrsEl.children.length > 0
          firstMeasure.insertBefore newAttrsEl, firstMeasure.firstChild

  applyPartsSettings clone, options
  serializer.serializeToString clone

# MEI produit par scoretk : les mouvements et les réglages de voix sont écrits
# dans le MEI lui-même, puisque c'est cette représentation que Verovio grave.
# L'index MusicXML garde les libellés de parties, les staves et les bornes : un
# seul découpage sert aux deux moteurs.
meiStaffMap = (index) ->
  return {map: {}, total: 0} unless index?
  labels = partLabels index
  stavesById = {}
  for part in Array.from index.querySelectorAll "part"
    id = part.getAttribute "id"
    count = parseInt(part.querySelector("attributes staves")?.textContent ? "1")
    count = 1 unless count > 0
    stavesById[id] = count
  map = {}
  next = 1
  for part, p in Array.from index.querySelectorAll "score-part"
    id = part.getAttribute "id"
    count = stavesById[id] ? 1
    label = labels[id] ? String(p + 1)
    map[label] = (n for n in [next...next + count])
    next += count
  {map, total: next - 1}

extractMovementMei = (mei, splitInfo, localIndex, hidden = hiddenParts, sizes = partSizes) ->
  doc = new DOMParser().parseFromString mei, "application/xml"
  bounds = splitInfo?.bounds ? [0, 0]
  start = bounds[localIndex] ? 0
  stop = bounds[localIndex + 1] ? null
  measures = Array.from doc.querySelectorAll "section > measure"
  for measure, i in measures
    measure.parentNode.removeChild measure if i < start or (stop? and i >= stop)

  {map, total} = meiStaffMap splitInfo?.doc
  removed = new Set()
  for label, staves of map when hidden.has label
    removed.add n for n in staves
  removed.clear() if removed.size >= total

  for measure in Array.from doc.querySelectorAll "measure"
    for staff in Array.from measure.querySelectorAll "staff"
      n = parseInt staff.getAttribute "n"
      staff.parentNode.removeChild staff if removed.has n

  for def in Array.from doc.querySelectorAll "staffDef"
    n = parseInt def.getAttribute "n"
    if removed.has n
      def.parentNode.removeChild def
      continue
    label = (name for name, staves of map when n in staves)[0]
    target = sizes[label]
    if target? and target isnt 100
      origin = parseFloat def.getAttribute "scale"
      origin = 100 unless isFinite(origin) and origin > 0
      def.setAttribute "scale", "#{Math.round(origin * target / 100 * 100) / 100}%"
  # Un <staffGrp> devenu vide ne doit pas réserver de portée fantôme.
  for group in Array.from doc.querySelectorAll "staffGrp"
    continue if group.querySelector "staffDef"
    group.parentNode.removeChild group unless group.querySelector "staffGrp"

  new XMLSerializer().serializeToString doc

# Preprocess MusicXML: insert system breaks after double barlines (in place)
preprocessMusicXML = (doc) ->
  measures = Array.from doc.querySelectorAll("measure")
  for measure, i in measures
    barlines = measure.querySelectorAll('barline[location="right"]')
    hasBreak = false
    for barline in Array.from(barlines)
      barStyle = barline.querySelector("bar-style")
      if barStyle
        style = barStyle.textContent.trim()
        if style is "light-heavy" or style is "light-light"
          hasBreak = true
          break
    if hasBreak and i < measures.length - 1
      nextMeasure = measures[i + 1]
      existingPrint = nextMeasure.querySelector("print")
      if existingPrint
        existingPrint.setAttribute "new-system", "yes"
      else
        printEl = doc.createElementNS(
          nextMeasure.namespaceURI or "http://www.w3.org/1999/xhtml",
          "print"
        )
        printEl.setAttribute "new-system", "yes"
        nextMeasure.insertBefore printEl, nextMeasure.firstChild
  doc

