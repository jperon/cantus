# Sources d’une entrée : source d'origine, représentation pour Verovio,
# chargement séquentiel des mouvements dans le worker et suivi de la
# progression.
#
# Deux objets distincts, à ne pas confondre :
#   - la `source` : octets d'origine, format d'entrée (`from`) et table des
#     `\include`. C'est ce que scoretk grave quand aucune transformation ne
#     l'en empêche ; c'est aussi ce qui alimente `convertWithTimeline`, pour
#     que les identifiants de lecture soient ceux de la gravure ;
#   - la `representation` : aujourd'hui MusicXML, produite par une seule
#     fonction (representationVerovio) et consommée par Verovio. Demain MEI,
#     sans toucher au reste de l'application.
# Extensions lues par scoretk et `from` associés : décrits une seule fois dans
# src/formats.coffee (injecté avant l'application). .mid et .midi sont des
# transcriptions, sans notation d'origine.
SCORETK_EXTENSIONS = window.__musicaFormats.scoretkExtensions

# Octets d'origine d'une source, copiés : le worker et la conversion reçoivent
# des vues indépendantes, la source stockée reste réutilisable.
octetsSource = (source) ->
  data = source?.data
  return new TextEncoder().encode String(data) if typeof data is "string"
  return new Uint8Array 0 unless data?
  return new Uint8Array data.slice 0 if data instanceof ArrayBuffer
  return new Uint8Array data.slice 0 if data.buffer?
  new Uint8Array data

# Source explicite d'une entrée : aucun décodage, aucune conversion ici.
sourceDe = (source) ->
  name = String source?.name or ""
  src = {
    name
    bytes: octetsSource source
    from: window.__musicaFormats?.scoretkFrom? name
    includes: source?.includes
  }
  # Le choix du \score LilyPond est une option de lecture de la source : il
  # suit la source dans la conversion MusicXML/MEI, la gravure et le MIDI.
  score = lyScorePourSource source
  src.lyScore = score if typeof score is 'number'
  src

# Vue classique d'un gabc : le texte est réécrit avant gravure (accords
# [alt:] et transposition visuelle). Le format d'entrée est forcé à `gabc`,
# quel que soit le nom du fichier converti en gabc (.mei, .musicxml…), pour
# que scoretk grave directement ce texte réécrit.
sourceGabcClassique = (source) ->
  texte = decoderTexteGabc source
  texte = window.__musicaAccords.reecrireTexteGabc texte,
    actif: readAltChords
    transpose: visualTranspose
  bytes = new TextEncoder().encode texte
  {
    name: source.name
    bytes
    from: "gabc"
    includes: source.includes
    gabc: true
  }

# Détecte un chant grégorien encodé autrement que gabc (MEI neumatique,
# MusicXML produit par scoretk depuis un gabc) et le convertit en gabc, à la
# demande, au chargement. Le texte obtenu est mémorisé sur la source
# (`gabcTexte`) : estGabc et tout le chargement suivent ensuite le chemin gabc.
# Résout false — source laissée intacte — pour un fichier ordinaire ou si la
# conversion échoue : le chemin normal du fichier reprend, sans écran vide.
preparerGabcAutre = (source) ->
  return Promise.resolve true if estGabc source
  name = String source?.name or ""
  data = source?.data
  return Promise.resolve false unless data? and GABC_AUTRE_EXT_RE.test name
  estMxl = /\.mxl$/i.test name
  Promise.resolve()
    .then ->
      if typeof data is "string" then data
      else if estMxl then window.__musicaMxl.extractMxl data
      else new TextDecoder().decode new Uint8Array data
    .then (texte) ->
      if /\.mei$/i.test name
        # MEI neumatique seulement : un autre MEI garde la conversion
        # MusicXML habituelle.
        return null unless MEI_NEUMES_RE.test texte
        from = "mei"
      else
        return null unless MUSICXML_GABC_RE.test texte
        from = "musicxml"
      unless window.__musicaScoretkAvailable
        throw new Error "import de ce format indisponible : paquet scoretk absent de cette version"
      # Le worker détache le tampon : lui donner une copie, pour que le fichier
      # reste disponible si la conversion échoue. Un .mxl se convertit depuis
      # le MusicXML extrait.
      octets = if estMxl or typeof data is "string"
        new TextEncoder().encode texte
      else
        new Uint8Array data.slice 0
      convertScoretkToGabc octets.buffer, name, from, source.includes
    .then (texte) ->
      return false unless texte?
      source.gabcTexte = texte
      true
    .catch (err) ->
      console.warn "Conversion gabc impossible pour #{name} : #{err?.message or err}"
      false

# Index MusicXML d'une source : il sert au découpage en mouvements, aux libellés
# de voix, au tempo et à la timeline. Verovio NE le consomme plus : il reçoit le
# MEI produit par scoretk (representationMei). Un .mxl est dézippé ; les autres
# fichiers sont pris tels quels. Aucune transformation de voix ici : elles sont
# appliquées au moment de produire le document d'un mouvement.
representationVerovio = (source) ->
  if source.from is "gabc"
    convertScoretkToXml source.bytes.slice().buffer, source.name, source.includes, "gabc", source.lyScore
  else if /\.mxl$/i.test source.name
    # Le paquet est dézippé depuis les octets de la source : l'entrée explicite
    # ne garde pas le tampon d'origine, seulement sa copie.
    Promise.resolve().then -> window.__musicaMxl.extractMxl source.bytes.buffer
  else if source.from?
    unless window.__musicaScoretkAvailable
      return Promise.reject new Error "import de ce format indisponible : paquet scoretk absent de cette version"
    # Un .mid ne porte pas de notation : la partition sera une transcription.
    showTranscriptionNotice() if /\.midi?$/i.test source.name
    convertScoretkToXml source.bytes.slice().buffer, source.name, source.includes, source.from, source.lyScore
  else
    Promise.resolve new TextDecoder().decode source.bytes

# Seule représentation gravée par Verovio : scoretk convertit TOUTES les
# sources vers le MEI, y compris un MusicXML natif (ou dézippé). Pas de repli :
# sans paquet scoretk, il n'y a pas de MEI à graver.
representationMei = (source) ->
  unless window.__musicaScoretkAvailable
    return Promise.reject new Error "import de ce format indisponible : paquet scoretk absent de cette version"
  if /\.mxl$/i.test source.name
    Promise.resolve()
      .then -> window.__musicaMxl.extractMxl source.bytes.buffer
      .then (xml) ->
        convertScoretkToMei new TextEncoder().encode(xml).buffer, source.name, source.includes, "musicxml"
  else
    from = source.from ? "musicxml"
    convertScoretkToMei source.bytes.slice().buffer, source.name, source.includes, from, source.lyScore

# Source, représentation et découpage d'une source, gardés pour la partition
# courante (le zoom, le redimensionnement et les voix rechargent sans
# reconvertir). `token` empêche une conversion remplacée par une bascule
# d'écrire son résultat dans le cache de la nouvelle vue.
ensureSource = (index, token) ->
  cached = sourceCache.get index
  if cached
    # La conversion classique d'un gabc dépend des accords [alt:] et de la
    # transposition visuelle, tous deux écrits dans le texte avant scoretk :
    # une signature différente impose de reconvertir.
    if cached.gabc and cached.accordsSignature isnt accordsSignature()
      sourceCache.delete index
    else
      return Promise.resolve cached
  source = currentSources?[index]
  return Promise.reject new Error "source inconnue" unless source
  preparerGabcAutre(source).then (gabc) ->
    return if token? and token isnt loadToken
    if gabc
      if notationView is "classic"
        unless window.__musicaScoretkAvailable
          throw new Error t "errors.notationNeedsScoretk"
        src = sourceGabcClassique source
        Promise.all([representationVerovio(src), representationMei(src)]).then ([representation, mei]) ->
          return if token? and token isnt loadToken
          info = {
            source: src
            representation
            mei
            splitInfo: detectSplitPoints representation
            gabc: true
            notation: "classic"
            accordsSignature: accordsSignature()
          }
          sourceCache.set index, info
          info
      else
        info = preparerSourceGabc source
        info.notation = "square"
        sourceCache.set index, info
        info
    else
      src = sourceDe source
      Promise.all([representationVerovio(src), representationMei(src)]).then ([representation, mei]) ->
        return if token? and token isnt loadToken
        info = {
          source: src
          representation
          mei
          splitInfo: detectSplitPoints representation
        }
        sourceCache.set index, info
        info

# scoretk grave la source fournie par l'entrée : `measureRange` découpe les
# mouvements et `excludeParts` masque les voix, sans réécrire la
# représentation. Le gabc de la vue classique arrive ici avec son texte déjà
# réécrit (accords [alt:] et transposition visuelle) et `from: "gabc"`, donc
# il suit le même chemin que les autres sources, sans détour par MusicXML.
sourceDirectePossible = (info) ->
  info?.source?.bytes?

# Document d'un mouvement : source + représentation + réglages.
# C'est la seule unité échangée avec le worker ; chaque moteur y prend ce qu'il
# consomme. Quand scoretk grave la source (y compris le gabc réécrit de la vue
# classique), la représentation complète est tout de même jointe (parties,
# mesures, tempo initial) : elle n'est pas découpée, le découpage et les voix
# masquées passant par les options d'engravement.
documentMouvement = (info, localIndex, sourceId, pageWidth, pageHeight, mode) ->
  # Verovio ne consomme jamais la source ni l'index MusicXML : il reçoit le MEI
  # de scoretk, découpé et adapté aux voix. L'index reste joint sous `metadata`
  # pour les fonctions du worker qui ont besoin des libellés et du tempo.
  useSource = renderEngine is "scoretk" and sourceDirectePossible info
  representation = if useSource
    info.representation
  else if renderEngine is "verovio"
    extractMovementMei info.mei, info.splitInfo, localIndex, hiddenParts, partSizes
  else
    extractMovement info.splitInfo, localIndex,
      sizesInRepresentation: renderEngine is "verovio"
  metadata = if renderEngine is "verovio" then info.representation else representation
  bounds = info.splitInfo?.bounds ? []
  # Les libellés masqués sont convertis une seule fois, depuis la
  # représentation complète : l'ordre des parties est celui que scoretk lit.
  excludeParts = indicesPartsMasquees info.splitInfo?.doc, hiddenParts
  {
    source: info.source
    lyScore: info.source?.lyScore
    sourceId
    representation
    metadata
    useSource
    excludeParts
    measureStart: bounds[localIndex] ? 0
    measureEnd: bounds[localIndex + 1] ? null
    réglages: {
      pageWidth
      pageHeight
      scale: currentScale
      textSize
      transpose: visualTranspose
      hideEmptyStaves
      partSizes
      mode
    }
  }

# Ajoute les mouvements d'une source à la fin de la liste globale
appendSourceMovements = (index, info) ->
  gabc = estGabc currentSources?[index]
  if info.gregorien
    # Une source gabc en notation carrée est un seul mouvement, sans découpage.
    movements.push
      id: movements.length + 1
      pageCount: 0
      pushed: 0
      loaded: false
      sourceIndex: index
      localIndex: 0
      gregorien: true
      gabc: true
    console.log "Source #{index + 1}/#{currentSources.length} : 1 mouvement(s), #{movements.length} au total"
    return
  splitPoints = info.splitInfo.splitPoints ? []
  bounds = info.splitInfo.bounds ? [0, (info.splitInfo.totalMeasures ? 0)]
  count = splitPoints.length + 1
  for localIndex in [0...count]
    movement =
      id: movements.length + 1
      pageCount: 0
      pushed: 0
      loaded: false
      sourceIndex: index
      localIndex: localIndex
      # Bornes globales au fichier (indices de mesures écrites) : le worker
      # en découpe la timeline scoretk.
      measureStart: bounds[localIndex] ? 0
      measureEnd: bounds[localIndex + 1] ? null
    if gabc
      # Vue classique d'un gabc : le mouvement est gravé depuis la source
      # réécrite, mais garde son origine pour le bouton de bascule.
      movement.gabc = true
    movements.push movement
  console.log "Source #{index + 1}/#{currentSources.length} : #{count} mouvement(s), #{movements.length} au total"

# Enregistre une fois par source la source d'origine et sa représentation
# complète dans le worker : le MIDI scoretk est global au fichier, pas au
# mouvement élagué. La timeline est calculée sur les octets que le moteur grave
# (source directe ou représentation), pour garder les mêmes identifiants.
ensureWorkerSource = (index, info, useSource) ->
  return unless info?.source? and info?.representation?
  return if workerSources.has index
  workerSources.add index
  worker.postMessage
    type: "registerSource"
    sourceId: index
    source: info.source
    representation: info.representation
    useSource: useSource

# Charge une entrée : un fichier seul est une source, un dossier en a plusieurs.
# Les sources auxiliaires d'un dossier (.ily, fichiers inclus) sont conservées
# dans l'entrée mais ne deviennent pas des pièces. Les anciennes entrées, sans
# `role`, gardent leur comportement : toutes leurs sources sont chargées.
# La première source est convertie et affichée tout de suite, les suivantes
# sont ajoutées en tâche de fond.
loadSources = (sources, startPage = 1) ->
  currentSources = (source for source in sources when source.role isnt "aux")
  sourceCache.clear()
  reinitialiserBascule()
  # Lire les choix mémorisés avant toute conversion : un \score déjà choisi
  # n'ouvre pas le dialogue. Les sources sans choix font l'objet d'une demande
  # de candidats au worker, puis le chargement normal reprend.
  preparerChoixLyScore startPage

# Recharge la partition courante (redimensionnement, zoom, voix) : sources,
# représentations et découpages restent en cache
reloadScore = (startPage) ->
  return unless currentSources?.length
  startLoad startPage, true

# Reset the render state and start converting the first source. `keepSources`
# (rechargement à XML inchangé) laisse au worker ses sources, son MIDI et sa
# timeline scoretk, qui ne dépendent ni de la mise en page ni des voix masquées.
startLoad = (startPage = 1, keepSources = false) ->
  token = ++loadToken
  # Une restauration de position d'une bascule précédente ne vaut plus rien :
  # la bascule courante la repose après startLoad.
  positionBascule = null
  derniereCibleBascule = null
  # Nouveau chargement (fichier, rechargement, zoom, voix) : le transport
  # repart de zéro et le moteur audio libère son contexte.
  hideTransport()
  resetPlayback()
  partsChanged = false
  loadPartSettings()
  loadPlaybackTempo()
  loadTransposition()
  loadNotationView()
  loadLyScoreChoices()
  fileTempoRequest = null
  fileTempoError = false
  scrollPos = 0
  pendingPageScroll = null
  clearTimeout pageSeekTimer if pageSeekTimer
  pageSeekTimer = null
  lastDisplayedPage = null
  followSuppressSeek = false
  followTargetPage = null
  pageSeekPending = false
  lastWidth = window.innerWidth
  # Drop the displayed pages: they belong to the previous render
  $("page-current").innerHTML = ""
  memoryCache.clear()
  memoryVariant = partsVariant()
  movementVariants = {}
  pendingRequests.clear()
  pendingRenders.clear()
  pendingMovementLoads.clear()
  # Les données de lecture du chargement précédent ne sont plus valides. Les
  # demandes en cours sont rejetées : leur réponse pourrait arriver trop tard.
  pendingPlayback.forEach (pending) -> pending.reject new Error "Chargement remplacé"
  pendingPlayback.clear()
  playbackCache.clear()
  workerSources.clear() unless keepSources
  gabcPlaybackSource.clear() unless keepSources
  pushedPages = {}
  movements = []
  awaitingLoad = true
  nextSourceToLoad = 0
  allSourcesLoaded = false
  fileLoaded = false
  targetPage = if startPage > 1 then startPage else null  # Navigate later if needed
  showLoading()
  hideLoadingIndicator()

  # Le mode de mise en page est redécidé à chaque chargement, y compris un
  # rechargement (zoom, voix, redimensionnement, transposition) : la première
  # page du premier mouvement est relue en mise en page naturelle. Le réglage
  # « Disposition » peut l'imposer d'avance. Il est ensuite transmis aux
  # mouvements suivants de ce chargement.
  scrollMode = if layoutPreference is "auto" then null else layoutPreference
  scrollModeVientDeGregorien = false
  natureTransportAffichee = null
  verticalPos = 0

  currentPageWidth = Math.round(window.innerWidth * 100 / currentScale)
  currentPageHeight = Math.round(window.innerHeight * 100 / currentScale)

  # Les pages des autres variantes de voix ne seront plus demandées : les
  # purger évite que le cache enfle à chaque essai de taille.
  if currentFileId
    svgStore.pruneVariants(currentFileId, partsVariant()).catch (err) ->
      console.warn "Purge du cache SVG impossible : #{err?.message or err}"

  # Clear previous movements before loading new file. Les marques de synchro
  # dépendent de la mise en page : elles repartent toujours de zéro.
  clearMsg = { type: "clearMovements" }
  clearMsg.keepSources = true if keepSources
  worker.postMessage clearMsg

  loadFirstSource token

# Convertit les sources dans l'ordre jusqu'à la première qui donne un
# mouvement, et charge son premier mouvement
loadFirstSource = (token) ->
  return unless token is loadToken
  return finishLoad(token) if nextSourceToLoad >= currentSources.length

  index = nextSourceToLoad++
  ensureSource(index, token)
    .then (info) ->
      return unless token is loadToken
      appendSourceMovements index, info
      if info.gregorien
        # Mise en page dans la page, sans worker : le mouvement n'est déclaré
        # chargé qu'une fois ses SVG produits. Un gabc invalide est retiré et
        # signalé, sans empêcher les sources suivantes.
        firstMovement = movements[movements.length - 1]
        chargerGregorienMovement(firstMovement.id, info)
          .then (result) ->
            return unless token is loadToken
            fileLoaded = true
            hideImport()
            showLibraryBtn()
            showTransport()
            natureTransportAffichee = "gregorien"
            applyMovementLoaded firstMovement.id, result.svgs.length,
              result.svgs.length, result.mode
          .catch (err) ->
            return unless token is loadToken
            retirerMouvementGregorien firstMovement
            reportSourceError index, err
            loadFirstSource token
        return
      firstMovement = movements[0]
      unless firstMovement?
        return loadFirstSource token
      mvDocument = documentMouvement info, 0, index, currentPageWidth,
        currentPageHeight, modePourWorker()
      unless mvDocument.representation?
        return loadFirstSource token
      ensureWorkerSource index, info, mvDocument.useSource
      loadMovementAndWait 1, mvDocument
      # Subsequent movements and sources are loaded once this one is displayed
      # (see movementLoaded handler)
      fileLoaded = true
      hideImport()
      showLibraryBtn()
      showTransport()
      natureTransportAffichee = "xml"
    .catch (err) ->
      return unless token is loadToken
      if estGabc(currentSources?[index]) and notationView is "classic"
        return replierEnNotationCarree err
      reportSourceError index, err
      loadFirstSource token

# La vue classique d'un gabc a échoué (conversion scoretk ou absence du
# paquet) : revenir à la notation carrée, qui n'en dépend pas, plutôt que de
# laisser un écran vide. Le retour est mémorisé pour ne pas répéter l'échec à
# chaque ouverture.
#
# Le rechargement repart de zéro par startLoad : reprendre la chaîne au milieu
# laisserait les mouvements déjà chargés en classique alors que notationView
# vaut square (positions lues dans le mauvais repère, choix incohérent).
replierEnNotationCarree = (err) ->
  cible = positionBascule
  notationView = "square"
  saveNotationView()
  showError t "errors.notationFallback", {error: err?.message or err}
  sourceCache.clear()
  startLoad 1, true
  notationView = "square"
  # startLoad a invalidé la restauration précédente : la refaire avec le
  # nouveau jeton, si une bascule était en cours.
  positionBascule = if cible? then {
    sourceIndex: cible.sourceIndex
    pos: cible.pos
    token: loadToken
  } else null

# Report a source that could not be converted, without stopping the others
reportSourceError = (index, err) ->
  console.log "Conversion impossible pour la source #{index + 1}:", err
  name = currentSources?[index]?.name or "source #{index + 1}"
  showError t("errors.sourceSkipped", {name, error: err?.message or err})

# Load remaining movements (and sources) sequentially after the first page is
# displayed. A source is converted only when the previous one is fully loaded.
loadRemainingMovements = ->
  return unless currentSources?.length
  token = loadToken
  # Show loading indicator while loading remaining movements
  showLoadingIndicator()
  stepLoad token

stepLoad = (token) ->
  return unless token is loadToken and currentSources?.length

  # 1. A movement is known but not rendered yet
  pending = movements.find (m) -> not m.loaded
  if pending
    info = sourceCache.get pending.sourceIndex
    return finishLoad token unless info
    if pending.gregorien
      chargerGregorienMovement(pending.id, info)
        .then (result) ->
          return unless token is loadToken
          applyMovementLoaded pending.id, result.svgs.length,
            result.svgs.length, result.mode
          stepLoad token
        .catch (err) ->
          return unless token is loadToken
          retirerMouvementGregorien pending
          reportSourceError pending.sourceIndex, err
          stepLoad token
      return
    pageWidth = Math.round(window.innerWidth * 100 / currentScale)
    pageHeight = Math.round(window.innerHeight * 100 / currentScale)
    mvDocument = documentMouvement info, pending.localIndex, pending.sourceIndex,
      pageWidth, pageHeight, modePourWorker()
    unless mvDocument.representation?
      pending.loaded = true
      return stepLoad token
    ensureWorkerSource pending.sourceIndex, info, mvDocument.useSource
    loadMovementAndWait(pending.id, mvDocument).then ->
      stepLoad token
    return

  # 2. Convert the next source, then append its movements
  if nextSourceToLoad < currentSources.length
    index = nextSourceToLoad++
    ensureSource(index, token)
      .then (info) ->
        return unless token is loadToken
        appendSourceMovements index, info
        stepLoad token
      .catch (err) ->
        return unless token is loadToken
        if estGabc(currentSources?[index]) and notationView is "classic"
          return replierEnNotationCarree err
        reportSourceError index, err
        stepLoad token
    return

  finishLoad token

finishLoad = (token) ->
  return unless token is loadToken
  allSourcesLoaded = true
  hideLoading()
  hideLoadingIndicator()
  unless fileLoaded
    # Nothing could be displayed: back to the import screen, with access to the
    # library (the entry is saved even if its files cannot be read)
    showImport()
    showLibraryBtn()
  tryNavigateTarget()
  # Bascule carré / classique : retrouver la note repère une fois tous les
  # mouvements connus.
  restaurerPositionBascule()

# Go to the remembered page as soon as its movement is loaded, without waiting
# for the remaining sources
tryNavigateTarget = ->
  return unless targetPage
  offset = 0
  for m in movements
    count = m.pageCount or 0
    if offset + count >= targetPage
      break unless m.loaded
      page = targetPage
      targetPage = null
      goToPage page
      return
    break unless m.loaded
    offset += count
  return unless allSourcesLoaded
  # The page no longer exists (fewer pages than when it was saved)
  page = Math.min targetPage, pageCount
  targetPage = null
  goToPage page

# Mode transmis au worker : un mode vertical venu d'un gabc ne doit pas lui être
# imposé pour un MusicXML suivant, qui doit détecter le sien (null = détection).
modePourWorker = ->
  if scrollModeVientDeGregorien then null else scrollMode

# Charge le document d'un mouvement dans le worker et résout quand il est prêt.
# Le document porte la source, sa représentation, les réglages communs et les
# bornes de mesure ; le moteur ne choisit que ce qu'il consomme.
loadMovementAndWait = (movementId, document) ->
  new Promise (resolve) ->
    # Store resolver to be called when movementLoaded message arrives
    pendingMovementLoads.set movementId, resolve
    # Retain the load this reply belongs to, so a superseded one is ignored
    movementLoadTokens.set movementId, loadToken
    # La variante décrit les réglages effectivement chargés : les pages que le
    # worker va produire ne vaudront que pour elle.
    movementVariants[movementId] = partsVariant()

    worker.postMessage
      type: "loadMovement"
      movementId: movementId
      document: document
      # Jeton du chargement : les pages d'un rendu remplacé (mise en page
      # différente) seront ignorées même si elles arrivent après le nouveau.
      loadToken: loadToken

# Met en page un mouvement grégorien et garde ses SVG sur le mouvement. La
# promesse résout avec {svgs, mode} ; elle échoue si un chargement plus récent a
# remplacé celui-ci.
chargerGregorienMovement = (movementId, info) ->
  new Promise (resolve, reject) ->
    # Jeton figé au départ : comparer movementLoadTokens.get(id) à loadToken
    # plus tard comparerait deux valeurs courantes, réécrites ensemble par un
    # rechargement, et laisserait l'ancienne mise en page écraser la nouvelle.
    jeton = loadToken
    miseEnPageGabc(info.texte, {scale: currentScale, textSize: textSize})
      .then (result) ->
        return reject new Error "Chargement remplacé" unless jeton is loadToken
        mv = movements.find (m) -> m.id is movementId
        return reject new Error "mouvement inconnu" unless mv
        mv.gregorienSvgs = result.svgs
        # Longueur d'en-tête mesurée par exsurge : le repère des source-index
        # est exactement celui de la mise en page.
        mv.enteteLongueur = result.enteteLongueur if result.enteteLongueur?
        resolve result
      .catch (err) ->
        reject err

# Retire un mouvement grégorien qui n'a pas pu être mis en page : il est le
# dernier ajouté (les sources sont chargées dans l'ordre), donc retirer la fin
# de liste laisse les identifiants des mouvements chargés cohérents.
retirerMouvementGregorien = (movement) ->
  index = movements.indexOf movement
  return unless index >= 0
  movements.splice index, 1

# Loading indicator for background movement loading
showLoadingIndicator = ->
  el = $("loading-indicator")
  el?.classList.remove "hidden"

hideLoadingIndicator = ->
  el = $("loading-indicator")
  el?.classList.add "hidden"

