# Réglages persistants (zoom, thème, défilement…), voix masquées ou coupées,
# tailles et volumes, tempo de lecture par fichier, et variantes de cache qui en
# dérivent. « Masquée » ne concerne que le rendu ; « coupée » que la lecture.
# Only returns loaded movements, falls back to movement 1 if not loaded
getMovementForPage = (globalPage) ->
  offset = 0
  for m in movements
    if m.loaded and offset + m.pageCount >= globalPage
      return {movement: m, localPage: globalPage - offset}
    offset += m.pageCount or 0
  # Fallback: use first loaded movement (movement 1 should always be loaded first)
  firstMv = movements[0]
  if firstMv?.loaded
    return {movement: firstMv, localPage: 1}
  null

# Settings defaults
defaultSettings = { zoom: 40, theme: "white", tapSize: 30, scrollUnit: "page", overlap: 0, overlapSystems: 0, layout: "auto", renderEngine: "scoretk", masterVolume: 80, followPlayback: true, hideEmptyStaves: false, readAltChords: false, highlightMeasure: false, expandRepeats: true, pianoOnly: false, textSize: 100, nabcFont: "gregall", measureNumbering: "global" }

# Bornes et pas du réglage « Taille du texte » : pourcentage de la taille de
# base du texte chanté, indépendant du zoom.
TEXT_SIZE_MIN = 50
TEXT_SIZE_MAX = 175
TEXT_SIZE_STEP = 5

# Bornes des transpositions visuelle et auditive, en demi-tons.
TRANSPOSE_MIN = -12
TRANSPOSE_MAX = 12

# Réglages de voix : taille et volume d'une voix sans réglage enregistré.
# DEFAULT_PART_VOLUME doit rester aligné sur DEFAULT_VOICE_VOLUME du moteur
# (audio.coffee) : 70 % du maximum, pour laisser de la marge au volume général.
DEFAULT_PART_SIZE = 100
DEFAULT_PART_VOLUME = 70

# Une source grégorienne (gabc, ou sa conversion en vue classique : le
# mouvement garde alors `gabc` sans `gregorien`) lit à 120 et chante à 100 %.
# Ces défauts ne valent que sans réglage du fichier : un tempo ou un volume
# choisi par l'utilisateur reste prioritaire. `movementId` permet de viser un
# mouvement qui n'est pas encore celui de la page affichée.
estMouvementGrec = (movementId) ->
  mv = if movementId?
    movements.find (m) -> m.id is movementId
  else if typeof mouvementAffiche is "function"
    mouvementAffiche()
  !!mv?.gabc

# Défaut du volume de voix du fichier affiché.
defaultPartVolume = -> if estMouvementGrec() then 100 else DEFAULT_PART_VOLUME

# Valeur d'un réglage en pourcentage, unité comprise (« 40 % »).
formatPercent = (value) -> "#{parseInt value, 10} %"

# Bornes et pas des réglages par voix, repris par les menus « Tailles à » et
# « Volumes à ».
PART_SIZE_MIN = 50
PART_SIZE_MAX = 150
PART_SIZE_STEP = 10
PART_VOLUME_MIN = 10
PART_VOLUME_MAX = 100
PART_VOLUME_STEP = 10

loadSettings = ->
  try
    saved = localStorage.getItem "musica-settings"
    parsed = if saved then JSON.parse(saved) else {}
    # Les réglages ajoutés depuis une version antérieure prennent leur défaut
    Object.assign {}, defaultSettings, parsed
  catch
    Object.assign({}, defaultSettings)

saveSettings = (settings) ->
  try
    localStorage.setItem "musica-settings", JSON.stringify(settings)
  catch
    # localStorage unavailable (file:// on some browsers)

applyTheme = (theme) ->
  document.body.classList.remove "theme-sepia", "theme-dark"
  document.body.classList.add "theme-#{theme}" if theme isnt "white"
  # Update active button
  for btn in document.querySelectorAll(".theme-btn")
    btn.classList.toggle "active", btn.dataset.theme is theme

applyTapSize = (size) ->
  $("tap-left").style.width = "#{size}%"
  $("tap-right").style.width = "#{size}%"
  for btn in document.querySelectorAll(".tap-btn")
    btn.classList.toggle "active", btn.dataset.size is String(size)

applyZoom = (zoom) ->
  currentScale = zoom
  $("zoom-range").value = zoom
  $("zoom-value").textContent = formatPercent zoom

# Taille du texte chanté, en pourcentage de la taille de base. Une valeur
# illisible ou hors bornes est ramenée à un pourcentage valide (pas du
# curseur), pour que l'affichage et le rendu restent cohérents.
applyTextSize = (size) ->
  value = parseInt size, 10
  value = 100 unless isFinite value
  value = Math.max TEXT_SIZE_MIN, Math.min TEXT_SIZE_MAX, value
  value = Math.round(value / TEXT_SIZE_STEP) * TEXT_SIZE_STEP
  textSize = value
  $("text-size-range").value = value
  $("text-size-value").textContent = formatPercent value

# Le recouvrement en systèmes n'a de sens qu'avec au moins DEUX systèmes
# visibles : en mode horizontal (un système par page) ou quand un seul système
# tient à l'écran, sa ligne reste visible (comme le pourcentage) mais elle est
# désactivée, avec une indication courte plutôt que masquée.
overlapSystemsAvailable = ->
  return false unless fileLoaded and scrollMode is "vertical"
  systemsOnScreenCount() >= 2

applyOverlapSystemsAvailability = ->
  select = $("overlap-systems-select")
  return unless select
  available = overlapSystemsAvailable()
  select.disabled = not available
  # L'indication « indisponible » ne s'affiche que si la ligne elle-même est
  # visible (mode « Par page »).
  rowHidden = $("overlap-systems-row")?.classList.contains "hidden"
  $("overlap-systems-hint")?.classList.toggle "hidden", available or rowHidden

applyScrollSettings = (unit, overlap, overlapSystems) ->
  currentScrollUnit = unit or "page"
  for btn in document.querySelectorAll ".scroll-unit-btn"
    btn.classList.toggle "active", btn.dataset.unit is unit
  $("overlap-select").value = String overlap
  $("overlap-row").classList.toggle "hidden", unit isnt "page"
  systemsSelect = $("overlap-systems-select")
  if systemsSelect
    systemsSelect.value = String overlapSystems
    $("overlap-systems-row").classList.toggle "hidden", unit isnt "page"
    $("overlap-priority-hint")?.classList.toggle "hidden", unit isnt "page"
    applyOverlapSystemsAvailability()

# Réglage « Disposition » : "auto" décide sur la première page, "horizontal"
# ou "vertical" impose la mise en page. Il ne change le rendu qu'au prochain
# chargement, comme le zoom.
applyLayoutSetting = (layout) ->
  layoutPreference = if layout is "horizontal" or layout is "vertical" then layout else "auto"
  for btn in document.querySelectorAll ".layout-btn"
    btn.classList.toggle "active", btn.dataset.layout is layoutPreference

# Moteur de rendu des scores non grégoriens. Sans module d'engravement dans ce
# build, le réglage est forcé à Verovio et désactivé dans l'interface ; le
# chant grégorien (exsurge) n'est pas concerné.
updateEngineButtons = (engine) ->
  for btn in document.querySelectorAll ".engine-btn"
    btn.classList.toggle "active", btn.dataset.engine is engine

applyRenderEngine = (engine) ->
  renderEngine = if engravingAvailable and engine is "verovio" then "verovio" else "scoretk"
  renderEngine = "verovio" unless engravingAvailable
  window.__musicaRenderEngine = renderEngine
  updateEngineButtons renderEngine
  for btn in document.querySelectorAll ".engine-btn"
    btn.disabled = not engravingAvailable
  $("engine-hint")?.classList.toggle "hidden", engravingAvailable

applyFollowPlayback = (enabled) ->
  followPlaybackEnabled = enabled isnt false
  box = $("follow-playback")
  box.checked = followPlaybackEnabled if box
  # Suivi actif : la barre de position reste visible en permanence.
  showCommandBar() if followPlaybackEnabled and fileLoaded

# Portées vides masquées : option Verovio de condensation. Elle ne change le
# rendu qu'au prochain chargement (comme les tailles de voix et la
# transposition visuelle) ; sa valeur entre dans la variante de cache.
applyHideEmptyStaves = (enabled) ->
  hideEmptyStaves = enabled is true
  box = $("hide-empty-staves")
  box.checked = hideEmptyStaves if box

# Lire les accords dans [alt:] : purement visuel, appliqué au prochain
# chargement (comme la transposition visuelle) ; sa valeur entre dans la
# variante de cache SVG.
applyReadAltChords = (enabled) ->
  readAltChords = enabled is true
  box = $("read-alt-chords")
  box.checked = readAltChords if box

# Surligner la mesure jouée : purement visuel, appliqué à chaud, sans rendu.
applyHighlightMeasure = (enabled) ->
  highlightMeasureEnabled = enabled is true
  box = $("highlight-measure")
  box.checked = highlightMeasureEnabled if box
  clearMeasureHighlight() unless highlightMeasureEnabled

applyExpandRepeats = (enabled) ->
  expandRepeats = enabled isnt false
  box = $("expand-repeats")
  box.checked = expandRepeats if box

applyPianoOnly = (enabled) ->
  pianoOnly = enabled isnt false
  box = $("piano-only")
  box.checked = pianoOnly if box
  engine = audioEngine()
  engine?.setPianoOnly pianoOnly

applyMasterVolume = (volume) ->
  value = parseInt volume
  value = 80 unless isFinite value
  value = Math.max 0, Math.min 100, value
  engine = audioEngine()
  engine?.setMasterVolume value
  range = $("master-volume-range")
  range.value = value if range
  label = $("master-volume-value")
  label.textContent = formatPercent value if label

applyAllSettings = ->
  settings = loadSettings()
  applyTheme settings.theme
  applyTapSize settings.tapSize
  applyZoom settings.zoom
  applyTextSize settings.textSize
  applyNabcFont settings.nabcFont
  applyScrollSettings settings.scrollUnit or "page", settings.overlap or 0, settings.overlapSystems or 0
  applyLayoutSetting settings.layout
  applyRenderEngine settings.renderEngine
  applyMasterVolume settings.masterVolume
  applyFollowPlayback settings.followPlayback
  applyHideEmptyStaves settings.hideEmptyStaves
  applyReadAltChords settings.readAltChords
  applyHighlightMeasure settings.highlightMeasure
  applyExpandRepeats settings.expandRepeats
  applyPianoOnly settings.pianoOnly

# Applique les volumes, les voix coupées et les choix d'instrument au moteur
# audio, par libellé. C'est le seul réglage de voix audible : le masquage ne
# touche que le rendu. Les libellés inconnus du mouvement chargé sont acceptés
# sans erreur : une voix coupée peut avoir disparu du MIDI, et le volume reste
# mémorisé pour son retour. Aucun re-rendu n'est déclenché ici.
applyVoiceAudio = (labels) ->
  engine = audioEngine()
  return unless engine?.setVoiceVolume?
  list = []
  seen = new Set()
  add = (label) ->
    return unless label? and not seen.has label
    seen.add label
    list.push label
  add label for label in (labels ? [])
  add label for label in Object.keys partVolumes
  add label for label in Object.keys partPrograms
  add label for label in Array.from mutedParts
  engine.setPianoOnly pianoOnly if engine.setPianoOnly?
  fallback = defaultPartVolume()
  for label in list
    volume = parseInt partVolumes[label] ? fallback
    volume = fallback unless isFinite volume
    engine.setVoiceVolume label, volume
    engine.setVoiceMuted label, mutedParts.has(label) if engine.setVoiceMuted?
    engine.setVoiceProgram label, (partPrograms[label] ? null) if engine.setVoiceProgram?

# Réglages de voix propres à chaque fichier : voix masquées (rendu), voix
# coupées (lecture), tailles, volumes et instruments choisis. Le champ `muted`
# absent vaut aucune voix coupée ; `volumes` absent vaut le volume par défaut
# (70 % sur un fichier ordinaire, 100 % sur une source grégorienne) ; `programs`
# absent vaut l'instrument de la partition pour toutes les voix.
loadPartSettings = ->
  hiddenParts = new Set()
  mutedParts = new Set()
  partSizes = {}
  partVolumes = {}
  partPrograms = {}
  return unless currentFileId
  try
    saved = localStorage.getItem "musica-hidden-parts-#{currentFileId}"
    return unless saved
    data = JSON.parse saved
    if Array.isArray data
      # ancien format : tableau d'ids, ignorés s'ils ne sont pas des libellés
      hiddenParts = new Set data
    else
      hiddenParts = new Set data.hidden or []
      mutedParts = new Set data.muted or []
      partSizes = data.sizes or {}
      partVolumes = data.volumes or {}
      partPrograms = {}
      for own label, value of (data.programs ? {})
        program = parseInt value, 10
        partPrograms[label] = program if isFinite(program) and program >= 0 and program <= 127
  catch
    # localStorage unavailable (file:// on some browsers)

savePartSettings = ->
  return unless currentFileId
  try
    data =
      hidden: Array.from hiddenParts
      muted: Array.from mutedParts
      sizes: partSizes
      volumes: partVolumes
      programs: partPrograms
    localStorage.setItem "musica-hidden-parts-#{currentFileId}", JSON.stringify(data)
  catch
    # localStorage unavailable (file:// on some browsers)

# Tempo de lecture propre au fichier, sur le même modèle que les réglages de
# voix : une clé localStorage par identifiant de bibliothèque. Absence de clé
# (ou valeur hors bornes) = pas de réglage : le tempo du fichier fait foi.
loadPlaybackTempo = ->
  playbackTempoOverride = null
  return unless currentFileId
  try
    saved = localStorage.getItem "musica-tempo-#{currentFileId}"
    value = parseInt saved, 10
    playbackTempoOverride = value if isFinite(value) and value >= TEMPO_MIN_BPM and value <= TEMPO_MAX_BPM
  catch
    # localStorage unavailable (file:// on some browsers)

savePlaybackTempo = ->
  return unless currentFileId
  try
    if playbackTempoOverride?
      localStorage.setItem "musica-tempo-#{currentFileId}", String(playbackTempoOverride)
    else
      localStorage.removeItem "musica-tempo-#{currentFileId}"
  catch
    # localStorage unavailable (file:// on some browsers)

# Tempo initial du fichier chargé, s'il a déjà été obtenu des données de
# lecture. Le cache est lié au fichier : changer de mouvement n'y touche pas.
currentFileTempo = ->
  return null unless fileTempo? and fileTempo.fileId is currentFileId
  fileTempo

# Transpositions visuelle et auditive, propres au fichier, sur le modèle du
# tempo : une clé localStorage par identifiant et par sorte. Absence de clé,
# valeur illisible ou hors bornes = 0 (aucune transposition).
clampTranspose = (value) ->
  number = parseInt value, 10
  return 0 unless isFinite number
  Math.max TRANSPOSE_MIN, Math.min TRANSPOSE_MAX, number

readTranspose = (kind) ->
  return 0 unless currentFileId
  try
    clampTranspose localStorage.getItem "musica-transpose-#{kind}-#{currentFileId}"
  catch
    0

loadTransposition = ->
  visualTranspose = readTranspose "visual"
  auditoryTranspose = readTranspose "audio"

saveTranspose = (kind, value) ->
  return unless currentFileId
  try
    key = "musica-transpose-#{kind}-#{currentFileId}"
    if value is 0
      localStorage.removeItem key
    else
      localStorage.setItem key, String(value)
  catch
    # localStorage unavailable (file:// on some browsers)

# Suffixe de clé du cache SVG : une page rendue avec une autre sélection ou une
# autre transposition visuelle diffère. Les voix coupées et la transposition
# auditive sont purement audio et n'entrent donc jamais dans une clé de cache.
partsVariant = ->
  hidden = Array.from(hiddenParts).sort().join ","
  sizes = (for id in Object.keys(partSizes).sort() when partSizes[id] isnt 100
    "#{id}=#{partSizes[id]}")
  variant = if sizes.length is 0 then hidden else "#{hidden}|#{sizes.join ','}"  # clé inchangée quand toutes les voix sont à 100 %
  # Condensation des portées vides : le rendu et la pagination changent, donc
  # la variante aussi. Suffixe absent quand l'option est au défaut (aucune
  # condensation) : les clés existantes restent valables.
  variant = "#{variant}|c" if hideEmptyStaves
  # Taille du texte chanté : le rendu Verovio et le viewBox grégorien en
  # dépendent, donc la variante aussi.
  variant = "#{variant}|x#{textSize}" if textSize isnt 100
  # Police des neumes NABC (grégorien) : le rendu carré en dépend. Suffixe
  # absent au défaut (Saint-Gall) : les clés existantes restent valables.
  variant = "#{variant}|n#{nabcFont}" if nabcFont isnt "gregall"
  # Accords lus dans les [alt:] : le texte gabc est réécrit avant rendu, donc
  # la page diffère de celle du texte brut.
  variant = "#{variant}|a" if readAltChords
  # Deux moteurs produisent des SVG et une pagination différents : les caches
  # persistent (SVG et lecture) ne doivent jamais être partagés. Le défaut
  # scoretk garde la clé historique ; les versions de cache sont bumpées pour
  # ne pas resservir les pages Verovio d'avant l'ajout du moteur.
  variant = "#{variant}|everovio" if renderEngine is "verovio"
  # Le \score LilyPond choisi change la source gravée, le MEI et le MIDI : les
  # pages et les données de lecture d'un autre choix ne peuvent pas être
  # resservies, y compris depuis le cache persistant.
  ly = (for own name, index of lyScoreChoices when isFinite(index)
    "#{name}=#{index}").sort().join ','
  variant = "#{variant}|l#{ly}" if ly
  return variant if visualTranspose is 0
  "#{variant}|t#{visualTranspose}"

# Signature du texte gabc réécrit pour les accords : la conversion en MusicXML
# dépend du réglage et, quand il est actif, de la transposition visuelle. Sert à
# invalider le XML converti en cache quand l'un des deux change.
accordsSignature = -> if readAltChords then "a#{visualTranspose}" else "off"

# Vue des sources gabc, réglage par fichier : "square" (défaut) ou "classic".
# En dossier mixte, la valeur vaut pour toutes les sources gabc de l'entrée.
notationView = "square"

loadNotationView = ->
  notationView = "square"
  return unless currentFileId
  try
    saved = localStorage.getItem "musica-notation-#{currentFileId}"
    notationView = "classic" if saved is "classic"
  catch
    # localStorage unavailable (file:// on some browsers)

saveNotationView = ->
  return unless currentFileId
  try
    if notationView is "classic"
      localStorage.setItem "musica-notation-#{currentFileId}", "classic"
    else
      localStorage.removeItem "musica-notation-#{currentFileId}"
  catch
    # localStorage unavailable (file:// on some browsers)

# Variante du XML que le worker a chargé pour un mouvement (voir
# movementVariants). Tant qu'un mouvement n'a pas été chargé, les réglages
# courants font foi.
loadedVariant = (movementId) -> movementVariants[movementId] ? partsVariant()

# Le cache mémoire ne porte pas la variante dans sa clé : dès que les réglages
# de voix changent, ses pages ne valent plus (le rechargement le vide aussi,
# mais une page peut être demandée entre le changement et le rechargement).
syncMemoryVariant = ->
  variant = partsVariant()
  return variant if variant is memoryVariant
  memoryVariant = variant
  memoryCache.clear()
  pendingRequests.clear()
  variant

