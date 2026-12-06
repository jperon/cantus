# Web Worker — moteurs de rendu (scoretk ou Verovio) avec découpage en
# mouvements. Un seul moteur est instancié par Worker : le changement de moteur
# recrée le Worker côté page.

tk = null
# Moteur choisi ("scoretk" par défaut quand le module d'engravement est
# présent, sinon "verovio"). Communiqué par la page avant tout chargement.
renderEngine = "scoretk"
engravingAvailable = false
engine = null  # instance de l'interface de rendu courante
engineInit = null
verovioReadyResolve = null
verovioReady = new Promise (resolve) -> verovioReadyResolve = resolve
verovioLoaded = false
movements = {}  # movementId -> {pageCount, loaded, document, options, pageOffset}
currentMovement = null
# Numéro de chargement d'un mouvement : une conversion scoretk asynchrone
# lancée avant un rechargement ne doit pas resservir ensuite sa pagination
# périmée. La clé du cache de lecture du worker porte ce numéro.
movementLoadSeq = 0
pending = []  # messages waiting for the toolkit, replayed once Verovio is ready
scoretkLoad = null  # scoretk loading promise, created on first MuseScore conversion
scoretkInline = null  # SPA: {glue, wasm} sources sent by the page
timelineApi = self.__musicaTimeline ? null  # src/timeline.coffee, injecté avant ce fichier
playbackCache = {}  # clé mouvement/mode/bornes -> playbackData
# sourceId -> {source, representation, useSource} : source d'origine (octets,
# format, includes) et représentation pour Verovio. `useSource` dit quelle
# entrée scoretk grave, donc sur quoi la timeline doit être calculée.
sources = {}
sourcePlayback = {}  # "sourceId:mode" -> {midi, timeline, staffLabels, trackMap}
sourcePlaybackPending = {}  # même clé -> promesse en cours

# Octets d'une source ou d'un fichier inclus, quels que soient le type reçu du
# clonage structuré (ArrayBuffer, Uint8Array ou vue).
asBytes = (data) ->
  return new Uint8Array data if data instanceof ArrayBuffer
  if data?.buffer? and data.byteLength?
    return new Uint8Array data.buffer, data.byteOffset ? 0, data.byteLength
  new Uint8Array 0

# Clear all movements (call before loading new file). Les sources, leur MIDI et
# leur timeline scoretk ne dépendent ni de la mise en page ni des voix masquées :
# un rechargement à XML inchangé (keepSources) les conserve.
clearMovements = (keepSources = false) ->
  # Le handle scoretk possède la partition parsée : le libérer avant d'en
  # créer un autre (un seul handle vivant à la fois).
  engine?.free()
  movements = {}
  currentMovement = null
  playbackCache = {}
  unless keepSources
    sources = {}
    sourcePlayback = {}
    sourcePlaybackPending = {}

# Les données de lecture sont mises en cache par mouvement ET par mode
# (déroulé / linéaire) : invalider un mouvement doit oublier ses deux entrées.
invalidatePlaybackCache = (movementId) ->
  prefix = "#{movementId}:"
  for own key of playbackCache
    delete playbackCache[key] if key.startsWith prefix

# Load Verovio dynamically and initialize
loadVerovio = (url) ->
  new Promise (resolve, reject) ->
    try
      # Check if Verovio is already loaded in this worker scope
      if verovioLoaded and tk
        console.log "Worker: Verovio already loaded and initialized"
        resolve()
        return

      # Check if it's a blob URL - use fetch+eval instead of importScripts
      if url.startsWith('blob:')
        fetch(url)
          .then (response) -> response.text()
          .then (code) ->
            eval(code)
            verovioLoaded = true
            initVerovio(resolve, reject)
          .catch reject
        return

      # For regular URLs, try to get from cache first (local-first)
      if not verovioLoaded
        console.log "Worker: Loading Verovio from cache/network: #{url}"

        # Try importScripts (will use cache if available via SW)
        try
          importScripts(url)
          verovioLoaded = true
          console.log "Worker: Verovio loaded via importScripts"
        catch importError
          console.error "Worker: importScripts failed, trying fetch:", importError

          # Fallback to fetch+eval
          fetch(url)
            .then (response) ->
              if response.ok
                response.text().then (code) ->
                  eval(code)
                  verovioLoaded = true
                  console.log "Worker: Verovio loaded via fetch+eval"
                  initVerovio(resolve, reject)
              else
                throw new Error "Failed to fetch Verovio: #{response.status}"
            .catch (fetchError) ->
              console.error "Worker: fetch also failed:", fetchError
              reject fetchError
          return

      initVerovio(resolve, reject)
    catch err
      console.error "Worker: Error in loadVerovio:", err
      reject(err)

# Initialize Verovio after loading
initVerovio = (resolve, reject) ->
  mod = verovio.module

  runtimeReady = new Promise (resolveInit) ->
    if mod.calledRun
      resolveInit()
    else
      prevCallback = mod.onRuntimeInitialized
      mod.onRuntimeInitialized = ->
        prevCallback?()
        resolveInit()

  runtimeReady.then ->
    tk = new verovio.toolkit()
    verovioReadyResolve tk
    resolve()
  .catch (err) ->
    reject(err)

# Charge scoretk une seule fois : module de gravure quand le moteur scoretk est
# actif (il contient toute l'API de conversion, il remplace donc le module de
# conversion), module de conversion seul avec Verovio. En SPA, glue et wasm
# sont inlinés ; sinon le wrapper « classic » est importé. Les deux wrappers ne
# doivent jamais être chargés dans le même Worker.
useEngraving = -> renderEngine is "scoretk" and engravingAvailable
loadScoretk = ->
  return scoretkLoad if scoretkLoad
  scoretkLoad = new Promise (resolve, reject) ->
    try
      if scoretkInline
        # SPA : évaluer le glue wasm-bindgen (portée globale) puis lui donner
        # le module compilé depuis le .wasm inliné en base64.
        if useEngraving() and scoretkInline.engraveGlue
          self.eval scoretkInline.engraveGlue + '\nself.__scoretkEngraveBindgen = wasm_bindgen;'
          bytes = Uint8Array.from atob(scoretkInline.engraveWasm), (c) -> c.charCodeAt 0
          module = new WebAssembly.Module bytes
          self.__scoretkEngraveBindgen { module_or_path: module }
            .then -> resolve self.__scoretkEngraveBindgen
            .catch reject
        else
          self.eval scoretkInline.glue + '\nself.wasm_bindgen = wasm_bindgen;'
          bytes = Uint8Array.from atob(scoretkInline.wasm), (c) -> c.charCodeAt 0
          module = new WebAssembly.Module bytes
          self.wasm_bindgen { module_or_path: module }
            .then -> resolve self.wasm_bindgen
            .catch reject
      else
        importScripts if useEngraving()
          'scoretk/scoretk-engrave.js'
        else
          'scoretk/scoretk.js'
        unless self.scoretk?.ready
          reject new Error "paquet scoretk absent : conversion de partitions désactivée"
          return
        self.scoretk.ready
          .then -> resolve self.scoretk
          .catch reject
    catch err
      reject new Error "scoretk indisponible : #{err.message or err}"
  scoretkLoad

# Format d'entrée passé à scoretk, déduit de l'extension du fichier : table
# unique dans src/formats.coffee, injecté avant ce fichier (comme
# timeline.coffee). Une extension inconnue laisse scoretk détecter le format par
# le contenu.
scoretkFrom = self.__musicaFormats?.scoretkFrom

# --- Interface de rendu ------------------------------------------------------
# Une seule interface pour les deux moteurs : load(document), setOptions,
# pageCount, renderPage, relayout, pageOfElement (pages 1-basées ou null) et
# timemap. Tout ce qui est commun (réglages, découpage, pagination, caches,
# suivi) est traité autour de cette interface ; un moteur ne choisit que ce
# qu'il consomme : la source d'origine pour scoretk (le découpage et les voix
# masquées étant des options de gravure), la représentation pour Verovio.
# `timemap` renvoie {ids, pages, ordinals, measures} : `ids`/`pages`/`ordinals`
# forment la liste compacte des mesures gravées qui ont du contenu (le suivi de
# lecture s'en sert), `measures` la liste {ordinal, page 1-basée} de toutes les
# mesures gravées ; `buildPageIndex` en déduit la carte indexée complète et,
# quand scoretk grave une plage du fichier, la fenêtre de pages du mouvement.
# `free` libère le handle scoretk ; le toolkit Verovio est partagé par le
# Worker et n'a rien à libérer ici.

# Verovio 4.5.1 n'a pas d'option de taille pour les glyphes SMuFL gravés dans
# une indication de tempo : il leur donne un `font-size="720px"` figé dans ses
# unités SVG, alors que le texte (« = 90 ») suit `lyricSize` (donc « Taille du
# texte »). scoretk fait varier les deux ensemble : la hauteur du glyphe vaut
# 1,43 fois celle des chiffres à toutes les tailles. Les polices embarquées par
# Verovio donnent 2,99 fois la taille de police en hauteur pour le glyphe
# Leipzig contre 1,11 pour le texte ; le rapport de tailles de police visé est
# donc 1,43 × 1,11 / 2,99 ≈ 0,534. Ce rapport est appliqué au SVG gravé, en
# prenant la taille du texte comme référence : le glyphe suit le réglage au lieu
# d'être une valeur fixe, sans second réglage dans l'interface.
TEMPO_GLYPH_FONT_RATIO = 0.534

# Le MEI garde les glyphes métronomiques privés de MuseScore ; Verovio les
# grave en police de musique avec les codepoints SMuFL du MusicXML.
TEMPO_GLYPHS_MEI =
  "\uECA5": "\uE1D5"  # noire
  "\uECA3": "\uE1D3"  # blanche
  "\uECA7": "\uE1D6"  # croche
  "\uECA9": "\uE1D7"  # double croche

ajusteGlypheTempo = (svg) ->
  String(svg).replace /(<g\b[^>]*\bclass="[^"]*\btempo\b[^"]*"[^>]*>)([\s\S]*?)(<\/g>)/g, (match, open, body, close) ->
    textSize = null
    body.replace /<tspan\b([^>]*)>/g, (tspan, attrs) ->
      if not textSize? and not /font-family=/.test(attrs)
        size = /font-size="([\d.]+)px"/.exec attrs
        textSize = parseFloat(size[1]) if size?
      tspan
    return match unless textSize? and isFinite(textSize)
    fontSize = Math.round(textSize * TEMPO_GLYPH_FONT_RATIO * 100) / 100
    adjusted = body.replace /<tspan\b([^>]*)>/g, (tspan, attrs) ->
      return tspan unless /font-family=/.test(attrs) and /font-size="[\d.]+px"/.test(attrs)
      tspan.replace /font-size="[\d.]+px"/, "font-size=\"#{fontSize}px\""
    return open + adjusted + close if /font-family=/.test body

    # Avec le MEI de scoretk, Verovio grave le glyphe en tête du texte de
    # l'indication («  = 90 ») sans police ni taille propre. Le détacher dans
    # un tspan de police de musique, à la même taille relative que ci-dessus.
    adjusted = body.replace /<tspan\b([^>]*)>([^<]*)<\/tspan>/g, (tspan, attrs, inner) ->
      return tspan if /font-family=/.test attrs
      size = /font-size="([\d.]+)px"/.exec attrs
      return tspan unless size?
      glyph = /^(\s*)([\uE000-\uF8FF])([\s\S]*)$/.exec inner
      return tspan unless glyph?
      fontSize = Math.round(parseFloat(size[1]) * TEMPO_GLYPH_FONT_RATIO * 100) / 100
      sym = TEMPO_GLYPHS_MEI[glyph[2]] ? glyph[2]
      # Le texte reste dans son propre tspan : les mesures de « Taille du texte »
      # (s24) lisent sa hauteur, sans compter le glyphe plus haut.
      "<tspan#{attrs}>#{glyph[1]}<tspan font-family=\"Verovio Leipzig\" " +
        "font-size=\"#{fontSize}px\">#{sym}</tspan>" +
        "<tspan font-size=\"#{size[1]}px\">#{glyph[3]}</tspan></tspan>"
    open + adjusted + close

class VerovioEngine
  constructor: (@tk) -> @name = "verovio"

  setOptions: (options) -> @tk.setOptions options
  # Verovio ne consomme que le MEI produit par scoretk : aucun repli MusicXML.
  load: (document) ->
    data = String document.representation ? ""
    throw new Error "Verovio n'accepte que le MEI exporté par scoretk" unless /<mei\b/i.test data
    @tk.loadData data
  pageCount: -> @tk.getPageCount()
  renderPage: (page) -> ajusteGlypheTempo @tk.renderToSVG page
  relayout: (options) ->
    @tk.setOptions options if options?
    @tk.redoLayout()
  # getPageWithElement renvoie déjà une page 1-basée.
  pageOfElement: (id) -> @tk.getPageWithElement id
  timemap: (measureStart = 0) ->
    timemap = @tk.renderToTimemap {includeMeasures: true}
    unless Array.isArray timemap
      throw new Error "Verovio n'a produit aucun timemap"
    ids = []
    pages = []
    entries = []
    seen = new Set()
    ordinals = []
    idsOrdinals = []
    for entry in timemap
      continue unless entry?.measureOn?
      id = String entry.measureOn
      base = id.replace /-rend\d+$/, ''
      continue if seen.has base
      seen.add base
      ids.push id
      page = @tk.getPageWithElement id
      pages.push if page > 0 then page else null
      # MusicXML : `p0-m37` ; MEI : `m37` (scoretk numérote globalement).
      match = /(?:^|-)m(\d+)$/.exec base
      continue unless match? and page > 0
      ordinal = parseInt match[1], 10
      ordinals.push ordinal
      idsOrdinals.push ordinal
      entries.push {ordinal, page}
    # `ensureMeasureIds` numérote les mesures du FICHIER (p0-m37) : l'ordinal
    # est global, les mesures du mouvement commencent à `measureStart`. Une
    # mesure repliée (multi-repos) n'a pas d'entrée : elle hérite ensuite de la
    # page précédente.
    baseOrdinal = measureStart
    if measureStart > 0 and ordinals.length > 0 and Math.min(ordinals...) < measureStart
      baseOrdinal = 0
    measures = ({ordinal: entry.ordinal - baseOrdinal, page: entry.page} for entry in entries)
    {ids, pages, ordinals: idsOrdinals, measures}
  free: -> null

class ScoretkEngine
  constructor: (@api) ->
    @name = "scoretk"
    @handle = null
    @options = {}

  setOptions: (options) -> @options = Object.assign {}, options

  # scoretk consomme les octets fournis par l'entrée (avec leur format et
  # leurs includes) quand le document le permet : le découpage et le masquage
  # des voix sont des options de gravure, non des réécritures de la
  # représentation. Le gabc de la vue classique arrive avec son texte réécrit
  # et `from: "gabc"` (voir sourceDirectePossible côté page). Le handle est
  # unique : libérer le précédent avant d'en créer un autre.
  load: (document) ->
    @handle?.free()
    @handle = null
    options = Object.assign {}, @options
    if document.useSource
      bytes = asBytes document.source.bytes
      options.from = document.source.from if document.source.from?
      options.lyScore = document.lyScore if typeof document.lyScore is 'number'
      if document.source.includes?
        includes = {}
        for path, data of document.source.includes
          includes[path] = asBytes data
        options.includes = includes
      # Bornes 0-basées du fichier entier, comme les ordinaux et les ids de la
      # timeline : `end` est exclusif. Une dernière mesure sans borne utilise
      # le nombre total de mesures de la représentation complète.
      start = document.measureStart ? 0
      index = document.metadata ? document.representation
      stop = document.measureEnd ? countWrittenMeasures(index)
      options.measureRange = {start, end: stop} if isFinite(start) and isFinite(stop) and start < stop
      options.excludeParts = document.excludeParts if document.excludeParts?.length > 0
    else
      bytes = new TextEncoder().encode document.representation
      options.from = "musicxml"
    try
      @handle = @api.engrave bytes, options
    catch err
      console.error "Gravure scoretk impossible : #{err.message or err}"
      return false
    true
  pageCount: -> @handle?.pageCount() ? 0
  # renderPage est 0-basé côté scoretk, l'interface du worker est 1-basée.
  renderPage: (page) -> @handle?.renderPage(page - 1) ? ""
  relayout: (options) ->
    return unless @handle?
    if options?
      @options = Object.assign {}, @options, options
      # La source est déjà lue : seul le formatage change lors d'un relayout.
      layout = Object.assign {}, options
      delete layout.from
      delete layout.includes
      @handle.relayout layout
    else
      @handle.relayout()
  pageOfElement: (id) ->
    page = @handle?.pageOfElement id
    return null unless page?
    page + 1  # 0-basé côté scoretk
  # scoretk n'a pas de renderToTimemap : la layout JSON porte les ids de note
  # (m{n}-s…), dont on tire l'ordinal de mesure, la page de chaque note, et les
  # mesures gravées (même sans note : silence, mesure vide). Ces ordinaux sont
  # ceux du fichier entier, y compris avec `measureRange`. `measures` sert à la
  # carte indexée par ordinal, `ids`/`pages` restent la liste compacte du suivi.
  # pageOfElement fait la jointure id -> page demandée par le suivi.
  timemap: (measureStart = 0) ->
    return {ids: [], pages: [], ordinals: [], measures: []} unless @handle?
    layouts = JSON.parse @handle.layout()
    layouts = [layouts] unless Array.isArray layouts
    entries = []
    measures = []
    seen = new Set()
    seenMeasures = new Set()
    for layout, pageIndex in layouts
      page = Number layout.page  # 0-basé dans la layout JSON
      page = pageIndex unless isFinite page
      for measure in (layout.measures ? [])
        ordinal = Number measure.ordinal
        continue unless isFinite(ordinal) and ordinal >= 0
        continue if seenMeasures.has ordinal
        seenMeasures.add ordinal
        measures.push {ordinal, page: page + 1}
      for note in (layout.notes ? [])
        match = /^m(\d+)-/.exec String(note.id ? "")
        continue unless match
        ordinal = parseInt match[1], 10
        # Les ids de la timeline scoretk sont globaux au fichier. Avec une plage,
        # l'ordinal de la layout l'est déjà et measureStart vaut 0 ; avec une
        # représentation extraite, la layout repart de zéro et il faut le
        # décaler pour retrouver l'ordinal du fichier.
        id = "p0-m#{ordinal + measureStart}"
        continue if seen.has id
        seen.add id
        notePage = Number note.page  # 0-basé dans la layout JSON
        notePage = page unless isFinite(notePage)
        resolved = @pageOfElement note.id  # 1-basé dans l'interface du moteur
        notePage = resolved - 1 if resolved?
        entries.push {ordinal, id, page: notePage + 1}
    entries.sort (a, b) -> a.ordinal - b.ordinal
    measures.sort (a, b) -> a.ordinal - b.ordinal
    {
      ids: (entry.id for entry in entries)
      pages: (entry.page for entry in entries)
      # Ordinaux globaux au fichier, alignés sur `ids` : les ids du pont sont
      # décalés de measureStart quand la gravure ne porte qu'un mouvement.
      ordinals: (entry.ordinal + measureStart for entry in entries)
      measures
    }
  free: ->
    @handle?.free()
    @handle = null

# Prépare le moteur choisi, une seule fois. Verovio n'est même pas chargé quand
# le moteur scoretk est actif ; avec Verovio, scoretk reste chargé à la demande
# pour le MIDI et la timeline.
ensureEngine = ->
  return Promise.resolve(engine) if engine
  return engineInit if engineInit
  engineInit = (if renderEngine is "scoretk" then loadScoretk() else verovioReady)
    .then (module) ->
      engine = if renderEngine is "scoretk"
        new ScoretkEngine module
      else
        new VerovioEngine module
      engine
  engineInit

# Options de rendu d'un mouvement, traduites une seule fois pour le moteur
# courant à partir des réglages communs du document. La transposition est un
# nombre de demi-tons partout ; seule la syntaxe diffère (nombre pour scoretk,
# chaîne pour Verovio). Les tailles de voix sont une option pour scoretk et
# écrites dans la représentation pour Verovio, qui n'a pas cette option.
renderOptions = (document, overrides = {}) ->
  settings = Object.assign {}, document.réglages, overrides
  base = {
    adjustPageHeight: true
    pageWidth: settings.pageWidth
    pageHeight: settings.pageHeight
    scale: settings.scale
    # Taille des paroles en unités MEI (défaut 4,5 ; bornes 2 à 8), relative à
    # la portée. Verovio 4.5.1 n'a pas d'option fontSize : `lyricSize` est la
    # police de base de TOUTE indication écrite (doc.cpp m_drawingLyricFontSize
    # = unit * lyricSize, puis view_control.cpp GetDrawingLyricFont pour les
    # <harm>, <dir>, <tempo>, <reh>, <dynam> et <mNum>). Le réglage « Taille du
    # texte » ne fait donc varier que cette valeur, et les accords la suivent.
    lyricSize: 4.5 * settings.textSize / 100
    # Condensation des portées vides : « auto » masque celles des systèmes
    # suivants ; Verovio exempte le premier système, scoretk reçoit un booléen.
    condense: if settings.hideEmptyStaves then "auto" else "none"
    condenseFirstPage: false
    condenseNotLastSystem: false
    header: "none"
    footer: "none"
    # Toujours posé : le toolkit sert à plusieurs fichiers et une valeur
    # laissée à 1 forcerait la mise en page du fichier suivant.
    systemMaxPerPage: if settings.mode is "horizontal" then 1 else 0
    transposeSemitones: parseInt(settings.transpose, 10) or 0
  }
  if renderEngine is "scoretk"
    options = {
      pageWidth: base.pageWidth
      pageHeight: base.pageHeight
      scale: base.scale
      lyricSize: base.lyricSize
      adjustPageHeight: base.adjustPageHeight
      condense: base.condense is "auto"
      systemMaxPerPage: base.systemMaxPerPage
      transposeSemitones: base.transposeSemitones
    }
    # Les tailles sont indexées par partie : la lecture de la représentation
    # donne les mêmes libellés et le même ordre que l'interface de réglages.
    {parts, staffSize} = readPartInfo(document.metadata ? document.representation)
    partSizes = {}
    for part, index in parts
      size = settings.partSizes?[part.label]
      continue unless size? and size isnt 100
      baseSize = staffSize?[part.id] ? 100
      partSizes[index] = Math.round(baseSize * size / 100)
    options.partSizes = partSizes
    from = if document.useSource then document.source?.from else "musicxml"
    options.from = from if from?
    options.lyScore = document.lyScore if typeof document.lyScore is 'number'
    options
  else
    {
      pageWidth: base.pageWidth
      pageHeight: base.pageHeight
      scale: base.scale
      lyricSize: base.lyricSize
      adjustPageHeight: base.adjustPageHeight
      condense: base.condense
      condenseFirstPage: base.condenseFirstPage
      condenseNotLastSystem: base.condenseNotLastSystem
      header: base.header
      footer: base.footer
      systemMaxPerPage: base.systemMaxPerPage
      # La valeur vide annule une transposition précédente du toolkit.
      transpose: if base.transposeSemitones then String(base.transposeSemitones) else ""
    }

# Render one page of the currently loaded movement and send it back. Quand
# scoretk a gravé le fichier entier, la page locale est décalée dans sa pagination.
postPage = (movementId, pageNumber) ->
  mv = movements[movementId]
  self.postMessage {
    type: "svg"
    movementId
    page: pageNumber
    loadToken: mv?.loadToken
    svg: engine.renderPage pageNumber + (mv?.pageOffset ? 0)
  }

# Nombre de systèmes d'une page SVG : les deux moteurs écrivent <g class="system">.
systemCount = (svgString) ->
  (String(svgString ? "").match(/<g\b[^>]*class="system"/g) or []).length

# Rend un mouvement décrit par son document. `mode` (« horizontal » ou
# « vertical ») est le mode effectif : imposé par le réglage « Disposition » ou
# déjà décidé pour ce chargement. Il vaut null pour le premier mouvement d'un
# chargement en disposition automatique : il est alors détecté sur la première
# page. En mode horizontal, une page ne contient qu'un système
# (systemMaxPerPage) : sans cela, une page suivante ou un mouvement moins fourni
# en afficherait deux, superposés dans la vue paginée.
loadMovement = (movementId, document, loadToken = null) ->
  settings = document.réglages ? {}
  mode = settings.mode
  options = renderOptions document
  engine.setOptions options
  loaded = engine.load document
  unless loaded
    self.postMessage {
      type: "error"
      movementId
      loadToken
      message: "Failed to load movement data"
    }
    return
  # La timeline doit venir de la même entrée que la gravure (source d'origine
  # ou représentation) : le signaler au registre des sources avant toute
  # demande de lecture.
  setSourceUseSource document
  mv = {
    loaded: true
    document
    options
    sourceId: document.sourceId
    measureStart: document.measureStart ? 0
    measureEnd: document.measureEnd ? null
    pageCount: 0
    pageOffset: 0
    pageByWrittenIndex: []
    verovioIdByWrittenIndex: []
    pageByMeasure: []
  }
  refreshPageIndex movementId, mv
  # Mode détecté sur la première page : elle est renvoyée telle quelle plutôt
  # que rendue une seconde fois.
  firstPageSvg = null
  unless mode in ["horizontal", "vertical"]
    firstPageSvg = if mv.pageCount > 0 then engine.renderPage(1 + mv.pageOffset) else null
    mode = if systemCount(firstPageSvg) <= 1 then "horizontal" else "vertical"
    if mode is "horizontal" and mv.pageCount > 0
      options = renderOptions document, {mode: "horizontal"}
      engine.setOptions options
      engine.relayout options
      mv.options = options
      refreshPageIndex movementId, mv
      firstPageSvg = null
  mv.loadSeq = ++movementLoadSeq
  mv.loadToken = loadToken
  movements[movementId] = mv
  pageCount = mv.pageCount
  # Les données de lecture dépendent du contenu chargé : recharger invalide
  # leurs marqueurs et leurs segments.
  invalidatePlaybackCache movementId
  currentMovement = movementId
  # Only the first pages are pushed now; the rest are rendered on demand
  # (renderMovementPage), so a big file is not rendered and cached entirely.
  pushed = Math.min pageCount, 2
  self.postMessage {
    type: "movementLoaded"
    movementId
    pageCount
    pushed
    scrollMode: mode
    loadToken
    # Pont mesure écrite (indice local 0-basé) -> page locale 1-basée, pour
    # l'indicateur et le saut de mesure. Tableau vide si le pont a échoué.
    pageByWrittenIndex: mv.pageByWrittenIndex
    # Carte indexée par ordinal de mesure écrite (longueur = mesures du
    # mouvement, trous comblés) : c'est elle qui donne l'indicateur et le saut.
    pageByMeasure: mv.pageByMeasure
  }
  if pushed > 0
    for page in [1..pushed]
      if page is 1 and firstPageSvg?
        self.postMessage {type: "svg", movementId, page, loadToken, svg: firstPageSvg}
      else
        postPage movementId, page

# Construit le pont mesure -> page et, quand scoretk grave le fichier entier,
# la fenêtre de pages locale du mouvement. Routines communes aux deux moteurs.
refreshPageIndex = (movementId, mv) ->
  try
    pageIndex = buildPageIndex movementId, mv
    mv.pageByWrittenIndex = pageIndex.pages
    mv.verovioIdByWrittenIndex = pageIndex.ids
    mv.pageByMeasure = pageIndex.pageByMeasure
    mv.pageCount = pageIndex.count
    mv.pageOffset = pageIndex.offset
  catch err
    mv.pageByWrittenIndex = []
    mv.verovioIdByWrittenIndex = []
    mv.pageByMeasure = []
    mv.pageCount = engine.pageCount()
    mv.pageOffset = 0
    console.warn "Pont mesure→page indisponible (mouvement #{movementId}) : #{err.message or err}"

# Switch to a different movement if needed
switchToMovement = (movementId) ->
  return true if currentMovement is movementId
  mv = movements[movementId]
  unless mv?.loaded
    return false
  # Reload the movement data only if movement changed
  engine.setOptions mv.options
  loaded = engine.load mv.document
  unless loaded
    return false
  currentMovement = movementId
  # loadData remplace les données du toolkit : le cache de lecture est périmé
  invalidatePlaybackCache movementId
  true

# --- Données de lecture (MIDI + synchronisation) -----------------------------

# Décode une chaîne base64 en octets, sans dépendance (atob existe en Worker)
decodeBase64 = (b64) ->
  binary = atob b64
  bytes = new Uint8Array binary.length
  bytes[i] = binary.charCodeAt i for i in [0...binary.length]
  bytes

readU16 = (bytes, offset) ->
  (bytes[offset] << 8) | bytes[offset + 1]

readU32 = (bytes, offset) ->
  ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]

# Lecture d'un entier à longueur variable (VLQ) du standard MIDI
readVlq = (bytes, offset) ->
  value = 0
  loop
    byte = bytes[offset] ? 0
    offset += 1
    value = (value << 7) | (byte & 0x7F)
    break unless byte & 0x80
  [value, offset]

# Cherche l'événement méta « Track Name » (FF 03) d'une piste SMF
findTrackName = (bytes, start, end) ->
  pos = start
  running = 0
  decoder = new TextDecoder()
  while pos < end
    res = readVlq bytes, pos
    pos = res[1]
    break if pos >= end
    status = bytes[pos]
    if status is 0xFF
      break if pos + 1 >= end
      metaType = bytes[pos + 1]
      res = readVlq bytes, pos + 2
      length = res[0]
      pos = res[1]
      if metaType is 0x03 and length > 0
        return decoder.decode bytes.subarray(pos, pos + length)
      break if metaType is 0x2F  # End of Track
      pos += length
    else if status is 0xF0 or status is 0xF7
      res = readVlq bytes, pos + 1
      length = res[0]
      pos = res[1] + length
    else
      if status < 0x80
        # Running status : on réutilise l'octet d'état courant
      else
        running = status
        pos += 1
      high = running & 0xF0
      if high is 0xC0 or high is 0xD0
        pos += 1
      else if high is 0x80 or high is 0x90 or high is 0xA0 or high is 0xB0 or high is 0xE0
        pos += 2
      else
        break
  null

# Liste les pistes d'un SMF : {index, name}. Le nom vient de FF 03 ; il peut
# être absent (certains fichiers MusicXML sans libellé de partie).
parseMidiTracks = (midiBase64) ->
  return [] unless midiBase64
  try
    bytes = decodeBase64 midiBase64
  catch err
    return []
  return [] if bytes.length < 14
  magic = String.fromCharCode bytes[0], bytes[1], bytes[2], bytes[3]
  return [] unless magic is "MThd"
  headerLength = readU32 bytes, 4
  trackCount = readU16 bytes, 10
  offset = 8 + headerLength
  tracks = []
  index = 0
  while index < trackCount and offset + 8 <= bytes.length
    chunkMagic = String.fromCharCode bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]
    chunkLength = readU32 bytes, offset + 4
    start = offset + 8
    end = Math.min start + chunkLength, bytes.length
    name = if chunkMagic is "MTrk" then findTrackName(bytes, start, end) else null
    tracks.push {index, name}
    offset = start + chunkLength
    index += 1
  tracks

# Décode les entités XML utiles aux libellés (part-name, part-abbreviation)
decodeXmlText = (text) ->
  text.replace /&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (match, entity) ->
    switch entity
      when "amp" then "&"
      when "lt" then "<"
      when "gt" then ">"
      when "quot" then "\""
      when "apos" then "'"
      else
        if entity.charAt(0) is "#"
          code = if entity.charAt(1).toLowerCase() is "x"
            parseInt entity.slice(2), 16
          else
            parseInt entity.slice(1), 10
          return String.fromCodePoint code if isFinite code
        match

# Texte du premier élément <tag> d'un fragment XML (DOMParser n'existe pas en
# Web Worker : lecture ciblée par expressions régulières)
xmlTagText = (xml, tag) ->
  pattern = new RegExp "<#{tag}(?:\\s[^>]*)?>([\\s\\S]*?)</#{tag}>", "i"
  match = xml.match pattern
  return null unless match
  decodeXmlText match[1].replace(/<[^>]*>/g, "").trim()

# Libellés de voix et nombre de portées, avec exactement la logique de
# partLabels() / applyPartSizes() côté page. La représentation du mouvement est
# conservée dans movements[id].document.representation, mais DOMParser n'est pas
# disponible en Web Worker : on extrait uniquement score-part, part-name,
# part-abbreviation et staves.
readPartInfo = (xmlString) ->
  parts = []
  labels = {}
  staves = {}
  staffSize = {}
  used = new Set()
  return {parts, labels, staves} unless xmlString
  scorePartRe = /<score-part(?:\s[^>]*)?>([\s\S]*?)<\/score-part>/gi
  while match = scorePartRe.exec xmlString
    attrs = match[0].slice 0, match[0].indexOf ">"
    idMatch = attrs.match /\bid\s*=\s*"([^"]*)"/
    continue unless idMatch
    id = idMatch[1]
    name = xmlTagText match[1], "part-name"
    name = xmlTagText match[1], "part-abbreviation" unless name
    base = name or id
    label = base
    n = 1
    while used.has label
      n += 1
      label = "#{base} ##{n}"
    used.add label
    labels[id] = label
    parts.push {id, label}
  # Nombre de portées de chaque <part> (une partie piano en couvre plusieurs)
  partMatches = []
  partRe = /<part(?:\s[^>]*)?>/gi
  while match = partRe.exec xmlString
    partMatches.push {index: match.index, end: partRe.lastIndex, attrs: match[0]}
  for partMatch, index in partMatches
    idMatch = partMatch.attrs.match /\bid\s*=\s*"([^"]*)"/
    continue unless idMatch
    nextIndex = partMatches[index + 1]?.index ? xmlString.length
    body = xmlString.slice partMatch.end, nextIndex
    stavesMatch = body.match /<staves(?:\s[^>]*)?>([\s\S]*?)<\/staves>/i
    count = parseInt(stavesMatch?[1] ? "1")
    count = 1 unless count > 0
    staves[idMatch[1]] = count
    sizeMatch = body.match /<staff-size(?:\s[^>]*)?>([\d.]+)<\/staff-size>/i
    staffSize[idMatch[1]] = if sizeMatch then parseFloat(sizeMatch[1]) else 100
  {parts, labels, staves, staffSize}

# --- Export ----------------------------------------------------------------

# Échappe un texte inséré dans un élément XML (instrument-name).
escapeXmlText = (text) ->
  String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")

# Insère <midi-program> dans un <midi-instrument> qui n'en a pas, à la place
# qu'impose le schéma MusicXML : après midi-bank, avant midi-unpitched puis
# volume, pan et elevation.
insertMidiProgram = (inner, value) ->
  tag = "<midi-program>#{value}</midi-program>"
  for name in ["midi-unpitched", "volume", "pan", "elevation"]
    match = inner.match new RegExp "<#{name}(?:\\s[^>]*)?>", "i"
    return inner.slice(0, match.index) + tag + inner.slice(match.index) if match
  inner + tag

# Réécrit le <midi-program> d'un <midi-instrument> existant, ou l'y ajoute.
setInstrumentProgram = (instrument, value) ->
  openEnd = instrument.indexOf ">"
  closeAt = instrument.lastIndexOf "</midi-instrument>"
  return instrument if openEnd < 0 or closeAt < openEnd
  opening = instrument.slice 0, openEnd + 1
  inner = instrument.slice openEnd + 1, closeAt
  if /<midi-program(?:\s[^>]*)?>[\s\S]*?<\/midi-program>/i.test inner
    inner = inner.replace /<midi-program(?:\s[^>]*)?>[\s\S]*?<\/midi-program>/i,
      "<midi-program>#{value}</midi-program>"
  else
    inner = insertMidiProgram inner, value
  "#{opening}#{inner}</midi-instrument>"

# Ajoute score-instrument (si nécessaire) puis midi-instrument à un score-part
# qui n'en a pas. L'id de midi-instrument est un IDREF : il reprend celui d'un
# score-instrument existant, sinon on en crée un avant lui.
addMidiInstrument = (attrs, body, value) ->
  partId = attrs.match(/\bid\s*=\s*"([^"]*)"/)?[1] ? "P1"
  existing = body.match /<score-instrument\b[^>]*\bid\s*=\s*"([^"]*)"/i
  instrumentId = existing?[1]
  addition = ""
  unless instrumentId?
    instrumentId = "#{partId}-I1"
    name = xmlTagText(body, "part-name") or partId
    addition += "<score-instrument id=\"#{escapeXmlText instrumentId}\">" +
      "<instrument-name>#{escapeXmlText name}</instrument-name></score-instrument>"
  addition += "<midi-instrument id=\"#{escapeXmlText instrumentId}\">" +
    "<midi-program>#{value}</midi-program></midi-instrument>"
  "#{body}#{addition}"

# Remplace le programme General MIDI des score-part visés. `programs` associe
# l'id d'un score-part au programme GM (0..127) ; MusicXML numérote
# <midi-program> à partir de 1. Une partie de batterie (canal MIDI 10) n'est
# jamais modifiée : son programme désigne un kit de percussions. Les score-part
# absents de `programs` restent intacts.
replaceMidiPrograms = (xml, programs) ->
  return xml unless typeof xml is "string" and programs?
  xml.replace /<score-part\b([^>]*)>([\s\S]*?)<\/score-part>/gi, (whole, attrs, body) ->
    id = attrs.match(/\bid\s*=\s*"([^"]*)"/)?[1]
    return whole unless id?
    raw = programs[id]
    return whole unless raw?
    program = parseInt raw, 10
    return whole unless isFinite(program) and program >= 0 and program <= 127
    return whole if /<midi-channel(?:\s[^>]*)?>\s*10\s*<\/midi-channel>/i.test body
    value = program + 1
    newBody = if /<midi-instrument\b/i.test body
      body.replace /<midi-instrument\b[^>]*>[\s\S]*?<\/midi-instrument>/gi,
        (instrument) -> setInstrumentProgram instrument, value
    else
      addMidiInstrument attrs, body, value
    "<score-part#{attrs}>#{newBody}</score-part>"

# Choix d'instrument par libellé de voix (partPrograms côté page) -> id de
# score-part. Les libellés sont calculés comme côté page (readPartInfo), jamais
# par position : une partie peut manquer dans le mouvement élagué.
programsByPartId = (xml, programsByLabel) ->
  result = {}
  return result unless programsByLabel?
  {parts} = readPartInfo xml
  for part in parts
    program = programsByLabel[part.label]
    result[part.id] = program if program?
  result

# Exporte la source complète (toutes ses voix) vers un format que scoretk sait
# écrire, après application des choix d'instrument de l'utilisateur. Les choix
# sont écrits dans la représentation : un instrument par partie, indépendamment
# du format d'origine et de ce que le moteur de rendu consomme.
exportSource = (sourceId, to, programsByLabel) ->
  entry = sources[sourceId]
  return Promise.reject new Error "Source #{sourceId} inconnue dans le worker" unless entry
  xml = replaceMidiPrograms entry.representation,
    programsByPartId(entry.representation, programsByLabel)
  loadScoretk().then (api) ->
    bytes = api.convert new TextEncoder().encode(xml), {from: 'musicxml', to}
    throw new Error "scoretk n'a produit aucun octet pour #{to}" unless bytes?
    bytes

# Mapping libellé -> indices de pistes MIDI. Les pistes de portée suivent
# l'ordre du document ; les noms FF 03 servent à confirmer/affiner, puis
# l'ordre du document remplit les portées restantes. Une partie à plusieurs
# portées (piano) donne le même libellé pour plusieurs pistes. La piste 0 du
# format 1, sans nom, est la piste de tempo : elle est exclue.
buildTrackMap = (midiBase64, staffLabels, staffSequence) ->
  trackMap = {}
  trackMap[label] = [] for label in staffLabels
  quota = {}
  quota[label] = (quota[label] or 0) + 1 for label in staffSequence
  tracks = parseMidiTracks midiBase64
  candidates = tracks
  if candidates.length > staffSequence.length and candidates.length > 0 and not candidates[0].name
    candidates = candidates.slice 1
  normalized = (value) -> (value or "").trim().toLowerCase()
  labelBase = (label) -> label.replace /\s+#\d+$/, ""
  used = {}
  # Première passe : appariement par trackName, dans l'ordre des libellés
  for track in candidates
    name = normalized track.name
    continue unless name
    for label in staffLabels
      continue if trackMap[label].length >= (quota[label] or 0)
      if name is normalized(label) or name is normalized(labelBase label)
        trackMap[label].push track.index
        used[track.index] = true
        break
  # Seconde passe : les portées restantes suivent l'ordre du document
  for label in staffSequence
    continue if trackMap[label].length >= (quota[label] or 0)
    track = candidates.find (candidate) -> not used[candidate.index]
    continue unless track
    trackMap[label].push track.index
    used[track.index] = true
  trackMap

# --- Source complète et pont mesure -> page ---------------------------------

# Enregistre une source complète (source d'origine + représentation), par
# sourceId. Le MIDI scoretk est global au fichier : le mouvement élagué ne
# suffit pas, sinon les voix masquées disparaîtraient du mapping et
# redeviendraient audibles.
registerSource = (sourceId, data) ->
  return unless sourceId? and data?.source? and typeof data.representation is 'string'
  src = data.source
  sources[sourceId] ?= {
    source: {
      bytes: asBytes src.bytes
      from: src.from
      includes: src.includes
    }
    representation: data.representation
    useSource: data.useSource is true
    lyScore: src.lyScore
    generation: 0
  }

# La timeline doit être calculée sur la même entrée que la gravure : un
# changement de réglage qui force le chemin de la représentation (par exemple
# un moteur Verovio) invalide les données de lecture déjà calculées.
setSourceUseSource = (document) ->
  entry = sources[document.sourceId]
  return unless entry?
  wanted = document.useSource is true
  wantedScore = if typeof document.lyScore is 'number' then document.lyScore else null
  return if entry.useSource is wanted and (entry.lyScore ? null) is wantedScore
  entry.useSource = wanted
  entry.lyScore = wantedScore
  # Le MIDI et la timeline dépendent du \score lu : un rechoix invalide les
  # données déjà calculées pour cette source, comme un changement de moteur.
  entry.generation = (entry.generation ? 0) + 1
  prefix = "#{document.sourceId}:"
  for own key of sourcePlayback
    delete sourcePlayback[key] if key.startsWith prefix
  for own key of sourcePlaybackPending
    delete sourcePlaybackPending[key] if key.startsWith prefix

# Nombre de mesures écrites d'une représentation (première partie : toutes les
# parties ont le même nombre de mesures).
countWrittenMeasures = (representation) ->
  match = String(representation ? "").match /<part(?:\s[^>]*)?>([\s\S]*?)<\/part>/i
  return 0 unless match
  (match[1].match(/<measure(?=[\s>])/g) ? []).length

# Liste [index écrit local -> page] pour un mouvement. `measureOn` donne
# l'ordre d'exécution ; les copies « -rendN » sont ramenées à leur première
# occurrence. Verovio ne rend PAS les mesures repliées dans un multi-repos :
# `ids`/`pages` ne contient donc pas une entrée par mesure écrite ; c'est la
# carte compacte utilisée par le suivi de lecture (indexée par entrée du
# timemap, pas par ordinal). `measures` de la carte indexée garde l'ordinal de
# chaque mesure gravée, et `buildMeasureMap` comble les mesures sans entrée.
#
# Quand scoretk a gravé une plage du fichier, le timemap garde les ordinaux et
# les ids globaux : on ramène ses pages et ses ids à la fenêtre du mouvement
# avant de les envoyer à la page. Le pont reste ainsi exprimé en pages locales
# 1-basées pour les deux moteurs, sans dupliquer la logique de suivi.
buildPageIndex = (movementId, mv) ->
  document = mv.document
  start = mv.measureStart ? 0
  stop = mv.measureEnd ? null
  offset = if document.useSource then 0 else start
  {ids, pages, ordinals, measures} = engine.timemap offset
  written = countWrittenMeasures(document.metadata ? document.representation)
  globalMap = buildMeasureMap measures, written
  if document.useSource
    allOrdinals = ordinals ? []
    indices = (i for ordinal, i in allOrdinals when ordinal >= start and (not stop? or ordinal < stop))
    selectedPages = (pages[i] for i in indices when pages[i]?)
    firstPage = if selectedPages.length > 0 then Math.min(selectedPages...) else 1
    toLocal = (page) -> if page? then page - firstPage + 1 else null
    localIds = (ids[i] for i in indices)
    localPages = (toLocal pages[i] for i in indices)
    localMap = []
    for ordinal in [start...globalMap.length] when (not stop? or ordinal < stop)
      localMap.push toLocal globalMap[ordinal]
    count = (new Set(page for page in localMap when page?)).size
    # Un seul mouvement : la pagination du moteur est la bonne, y compris si
    # une page ne porte aucune mesure gravée. Les bornes ne servent alors qu'à
    # vérifier la cohérence du pont.
    count = engine.pageCount() if count is 0 or (start is 0 and not stop?)
    offset = firstPage - 1 if count > 0
    warnIncomplete movementId, localMap, localPages.length, written
    {pages: localPages, ids: localIds, pageByMeasure: localMap, count, offset}
  else
    warnIncomplete movementId, globalMap, pages.length, written
    {pages, ids, pageByMeasure: globalMap, count: engine.pageCount(), offset: 0}

# Un multi-repos replié n'a pas d'entrée au timemap : l'écart entre la carte
# compacte et le nombre de mesures écrites est normal. Seules les mesures
# restées sans page dans la carte indexée sont signalées.
warnIncomplete = (movementId, pageByMeasure, engraved, written) ->
  unresolved = 0
  unresolved += 1 for page in pageByMeasure when not page?
  if unresolved > 0
    console.warn "Pont mesure→page incomplet (mouvement #{movementId}) : " +
      "#{unresolved} mesure(s) sans page, #{engraved} gravée(s) / #{written} écrite(s)"
  unresolved

# Carte indexée par ordinal de mesure écrite (0-basé), de la longueur du
# mouvement. Une mesure absente du timemap — silence multiple replié, mesure
# sans élément gravé — hérite de la page de la dernière mesure connue
# précédente : un multi-repos reste sur la page de son début. Les mesures
# d'avant la première entrée restent null (page inconnue).
buildMeasureMap = (measures, written) ->
  pageByOrdinal = {}
  for entry in measures ? []
    ordinal = Number entry?.ordinal
    page = Number entry?.page
    continue unless isFinite(ordinal) and ordinal >= 0
    continue unless isFinite(page) and page >= 1
    pageByOrdinal[ordinal] = page unless pageByOrdinal[ordinal]?
  count = Number written
  count = 0 unless isFinite(count) and count > 0
  unless count > 0
    for own ordinal of pageByOrdinal
      count = Math.max count, Number(ordinal) + 1
  pageByMeasure = []
  previous = null
  for i in [0...count]
    page = pageByOrdinal[i]
    previous = page if page?
    pageByMeasure[i] = previous
  pageByMeasure

# --- Données de lecture (MIDI + timeline scoretk) ---------------------------

# Encode les octets MIDI en base64, par tranches pour ne pas saturer la pile.
encodeBase64 = (bytes) ->
  parts = []
  chunk = 0x8000
  for offset in [0...bytes.length] by chunk
    parts.push String.fromCharCode.apply null, bytes.subarray(offset, offset + chunk)
  btoa parts.join ''

# Clé du cache de lecture : mode (déroulé / linéaire), bornes du mouvement et
# numéro de chargement (une pagination recalculée ne réutilise jamais les
# marqueurs d'un rendu antérieur, même si la conversion était encore en vol).
playbackCacheKey = (movementId, linearRepeats, measureStart = 0, measureEnd = null, loadSeq = null) ->
  bounds = "#{measureStart}:#{measureEnd ? ''}"
  "#{renderEngine}:#{movementId}:#{if linearRepeats then 'linear' else 'expanded'}:#{bounds}:#{loadSeq ? ''}"

sourcePlaybackKey = (sourceId, linearRepeats) ->
  "#{sourceId}:#{if linearRepeats then 'linear' else 'expanded'}"

# MIDI + timeline scoretk pour une source et un mode, calculés une seule fois.
# La timeline est calculée exactement sur l'entrée que scoretk grave : les octets
# et le format d'origine, ou la représentation quand un réglage impose ce
# chemin. Les ids de la lecture sont donc ceux du SVG affiché.
loadSourcePlayback = (sourceId, linearRepeats) ->
  key = sourcePlaybackKey sourceId, linearRepeats
  return Promise.resolve sourcePlayback[key] if sourcePlayback[key]
  return sourcePlaybackPending[key] if sourcePlaybackPending[key]
  entry = sources[sourceId]
  unless entry
    return Promise.reject new Error "Source #{sourceId} inconnue dans le worker"
  generation = entry.generation ? 0
  if entry.useSource
    bytes = entry.source.bytes
    options = {from: entry.source.from, expandRepeats: not linearRepeats}
    delete options.from unless entry.source.from?
    options.lyScore = entry.lyScore if typeof entry.lyScore is 'number'
    if entry.source.includes?
      includes = {}
      for path, data of entry.source.includes
        includes[path] = asBytes data
      options.includes = includes
  else
    bytes = new TextEncoder().encode entry.representation
    options = {from: 'musicxml', expandRepeats: not linearRepeats}
  promise = loadScoretk()
    .then (api) ->
      result = api.convertWithTimeline bytes, options
      unless result?.midi and result?.timeline
        throw new Error "scoretk n'a produit ni MIDI ni timeline pour la source #{sourceId}"
      midi = encodeBase64 result.midi
      {parts, staves} = readPartInfo entry.representation
      staffLabels = (part.label for part in parts)
      staffSequence = []
      for part in parts
        count = staves[part.id] ? 1
        count = 1 unless count > 0
        staffSequence.push part.label for n in [1..count]
      data = {
        midi
        timeline: result.timeline
        # Tempo initial du FICHIER (la timeline scoretk est globale à la
        # source) : sa carte de tempo commence toujours au tick 0. `explicit`
        # distingue une indication réelle du défaut implicite de 120 BPM.
        # L'unité est lue dans la représentation MusicXML, quel que soit le
        # format d'origine gravé.
        fileTempo: timelineApi.fileTempoInfo result.timeline, entry.representation
        staffLabels
        trackMap: buildTrackMap midi, staffLabels, staffSequence
      }
      sourcePlayback[key] = data if (sources[sourceId]?.generation ? 0) is generation
      data
  promise.then ((-> delete sourcePlaybackPending[key])), ((-> delete sourcePlaybackPending[key]))
  sourcePlaybackPending[key] = promise
  promise

# Données communes à un intervalle de la source : MIDI global, durée, segments,
# pauses, libellés de voix, correspondance des pistes et tempo. La pagination
# (marqueurs de synchronisation) reste à la charge de l'appelant.
playbackDataForSlice = (source, linearRepeats, start, stop) ->
  slice = timelineApi.movementSlice source.timeline, start, stop
  # Durée totale du fichier : la position affichée peut ainsi être cumulée sur
  # toute la partition, pas seulement sur le mouvement courant.
  fileSlice = timelineApi.movementSlice source.timeline, 0, null
  {
    data: {
      midi: source.midi
      staffLabels: source.staffLabels
      trackMap: source.trackMap
      duration: slice.durationMs
      # Position absolue du mouvement dans la source et durée de la source : le
      # transport affiche et cumule sur toute la partition.
      offsetMs: slice.offsetMs
      sourceDurationMs: fileSlice.durationMs
      # Le MIDI scoretk est global à la source : les segments visent ses notes
      # aux temps absolus du flux (`baseUs`), tout en gardant `offsetMs` cumulé
      # depuis le début du mouvement pour la sortie audio.
      segments: timelineApi.buildSegments slice, null, slice.offsetUs
      pauses: slice.pauses
      linearRepeats: !!linearRepeats
      # Tempo initial du fichier, dans son unité de battue : le réglage
      # « Tempo » en dérive son défaut et son symbole.
      fileTempoBpm: source.fileTempo?.bpm ? 120
      fileTempoExplicit: source.fileTempo?.explicit is true
      fileTempoUnit: source.fileTempo?.unit ? 'quarter'
    }
    slice
  }

# Données de lecture d'un mouvement déjà chargé. La timeline scoretk est
# globale au fichier : on en découpe les mesures du mouvement, puis on en
# dérive segments et marqueurs avec le module timeline.
buildPlaybackData = (movementId, linearRepeats = false, measureStart, measureEnd) ->
  mv = movements[movementId]
  throw new Error "Mouvement #{movementId} non chargé" unless mv?.loaded
  unless timelineApi?.movementSlice?
    throw new Error "Module timeline absent du worker"
  start = if measureStart? then measureStart else (mv.measureStart ? 0)
  stop = if measureEnd? then measureEnd else (mv.measureEnd ? null)
  cacheKey = playbackCacheKey movementId, linearRepeats, start, stop, mv.loadSeq
  cached = playbackCache[cacheKey]
  return Promise.resolve cached if cached
  loadSourcePlayback(mv.sourceId, linearRepeats).then (source) ->
    # Un rechargement a pu remplacer le mouvement pendant la conversion
    # scoretk : la pagination capturée n'est plus celle du toolkit. Recalculer
    # avec le mouvement courant plutôt que de figer des marqueurs périmés.
    current = movements[movementId]
    throw new Error "Mouvement #{movementId} déchargé pendant sa conversion" unless current?.loaded
    return buildPlaybackData movementId, linearRepeats, measureStart, measureEnd unless current is mv
    {data, slice} = playbackDataForSlice source, linearRepeats, start, stop
    # Pont mesure écrite -> page par xmlId (et non par position) : Verovio
    # n'émet pas de measureOn pour les mesures repliées d'un multi-repos, donc
    # l'index Verovio et l'ordinal scoretk divergent dès la première mesure
    # repliée. On associe les ids de measureOn aux xmlId de la timeline, puis
    # on remplit les mesures absentes (repliées) avec la page précédente.
    verovioIds = mv.verovioIdByWrittenIndex ? []
    verovioPages = mv.pageByWrittenIndex ? []
    pageByVerovioId = {}
    for id, i in verovioIds
      vid = String id
      pageByVerovioId[vid] = verovioPages[i]
    writtenIds = {}
    for entry in (slice.measures ? [])
      writtenIds[String entry.xmlId] = true if entry.xmlId?
    idMode = false
    for vid of pageByVerovioId
      if writtenIds[vid]
        idMode = true
        break
    pageByWrittenIndex = verovioPages
    idUnresolved = 0
    if idMode
      resolved = {}
      entryLocals = {}
      maxLocal = 0
      for entry in (slice.measures ? [])
        local = Number(entry.measure) - start
        continue unless local >= 0
        entryLocals[local] = true
        maxLocal = local if local > maxLocal
        page = if entry.xmlId? then pageByVerovioId[String entry.xmlId] else null
        page = Number page
        resolved[local] = page if isFinite(page) and page > 0
      pageByWrittenIndex = []
      previous = null
      # Mesures repliées (multi-repos) : page de la mesure résolue précédente.
      # Les entrées sans page sont comptées ; celles d'avant toute page
      # résolue restent non résolues dans buildSyncMarks (comptées là aussi).
      for i in [0..maxLocal]
        if resolved[i]?
          previous = resolved[i]
        else if previous? and entryLocals[i]
          idUnresolved += 1
        pageByWrittenIndex[i] = previous
    {marks, unresolved} = timelineApi.buildSyncMarks slice, pageByWrittenIndex, start
    unresolved += idUnresolved
    if unresolved > 0
      console.warn "Marqueurs non résolus en page (mouvement #{movementId}) : #{unresolved}"
    # Le suivi vertical et getElementById utilisent les ids de Verovio. En mode
    # xmlId ils sont égaux (Verovio conserve xml:id) ; sinon on retombe sur
    # l'ancien pont positionnel, qui n'est valable que sans multi-repos.
    if idMode
      previousVid = null
      for mark in marks
        key = String mark.id
        if pageByVerovioId[key]?
          previousVid = key
          mark.id = key
        else if previousVid?
          mark.id = previousVid
      if renderEngine is "scoretk" and not mv.document.useSource
        # Le SVG scoretk d'un mouvement découpé nomme ses mesures
        # p{part}-m{ordinal local} ; la timeline et le pont utilisent l'ordinal
        # global au fichier. Ramener l'id au repère local pour que
        # getElementById et le surlignage trouvent la mesure affichée
        # (multi-repos compris, par repli). Quand le fichier entier est gravé,
        # les ids sont déjà globaux des deux côtés : aucun décalage.
        for mark in marks
          suffix = /-m(\d+)$/.exec String(mark.id)
          continue unless suffix?
          local = Math.max 0, (parseInt(suffix[1], 10) - start)
          mark.id = String(mark.id).replace(/-m\d+$/, "-m#{local}")
    else
      verovioByXmlId = new Map()
      for entry in (source.timeline.measures ? [])
        xmlId = String entry.xmlId ? "m#{entry.measure}"
        continue if verovioByXmlId.has xmlId
        bridged = mv.verovioIdByWrittenIndex?[entry.measure - start]
        verovioByXmlId.set xmlId, bridged if bridged?
      for mark in marks
        bridged = verovioByXmlId.get String(mark.id)
        mark.id = bridged if bridged?
    data.syncMarks = marks
    # Suivi et surlignage fins : les ids de note de convertWithTimeline sont
    # ceux des <g class="note"> du SVG scoretk, et pageOfElement les retrouve.
    if renderEngine is "scoretk"
      data.noteMarks = []
      for note in (source.timeline.notes ? [])
        measure = Number note.measure
        continue unless measure >= start and (not stop? or measure < stop)
        t = Number note.timeUs
        continue unless isFinite t and note.xmlId?
        data.noteMarks.push {
          t: Math.round((t - slice.offsetUs) / 1000)
          id: String note.xmlId
          measure
        }
    playbackCache[cacheKey] = data
    data

# Marqueurs de note d'une source grégorienne : début de la note (ms de
# lecture) et offset dans le gabc. Le rendu carré n'a pas de pagination
# Verovio ; la page retrouve la note par cet offset (source-index + longueur
# d'en-tête mesurée par exsurge).
buildNoteMarks = (timeline) ->
  notes = timeline?.notes
  return [] unless Array.isArray notes
  marks = []
  for note in notes
    t = Number note.timeUs
    offset = Number note.sourceOffset
    continue unless isFinite(t) and isFinite(offset)
    marks.push {t: Math.round(t / 1000), offset}
  marks.sort (a, b) -> (a.t - b.t) or (a.offset - b.offset)
  marks

# Données de lecture d'une source entière, sans pagination : notation carrée
# d'un gabc. Mêmes MIDI, durées, segments, pauses, libellés, correspondance des
# pistes et tempo que la vue classique, avec les bornes de la source (0/null)
# et sans marqueurs de synchronisation par mesure : il n'y a ni pagination
# Verovio ni suivi de partition. `noteMarks` donne en revanche le début de
# chaque note et son offset source, pour suivre la note carrée jouée.
buildSourcePlaybackData = (sourceId, linearRepeats = false) ->
  unless timelineApi?.movementSlice?
    throw new Error "Module timeline absent du worker"
  cacheKey = "source:#{sourceId}:#{if linearRepeats then 'linear' else 'expanded'}"
  cached = playbackCache[cacheKey]
  return Promise.resolve cached if cached
  loadSourcePlayback(sourceId, linearRepeats).then (source) ->
    {data} = playbackDataForSlice source, linearRepeats, 0, null
    data.syncMarks = []
    data.noteMarks = buildNoteMarks source.timeline
    playbackCache[cacheKey] = data
    data

# Réponse commune des deux chemins de données de lecture (mouvement paginé ou
# source entière) : mêmes champs, la page les met en cache sous sa propre clé.
postPlaybackData = (movementId, loadToken, data) ->
  self.postMessage {
    type: "playbackData"
    movementId
    loadToken
    midi: data.midi
    syncMarks: data.syncMarks
    noteMarks: data.noteMarks ? []
    staffLabels: data.staffLabels
    trackMap: data.trackMap
    duration: data.duration
    offsetMs: data.offsetMs
    sourceDurationMs: data.sourceDurationMs
    segments: data.segments ? []
    pauses: data.pauses ? []
    linearRepeats: !!data.linearRepeats
    fileTempoBpm: data.fileTempoBpm
    fileTempoExplicit: data.fileTempoExplicit
    fileTempoUnit: data.fileTempoUnit
  }

renderMovementPage = (movementId, pageNumber) ->
  # Switch to the requested movement
  unless switchToMovement(movementId)
    self.postMessage {
      type: "error"
      movementId
      message: "Movement not loaded"
    }
    return

  postPage movementId, pageNumber

handleMessage = (e) ->
  { type } = e.data
  # Ces messages attendent le moteur choisi (et, avec Verovio, le module
  # scoretk de conversion). registerSource doit rester dans la file pour
  # préserver son ordre relatif avec clearMovements.
  if not engine and type in ["loadMovement", "renderMovementPage", "clearMovements", "getPlaybackData", "registerSource"]
    pending.push e.data
    return
  try
    switch type
      when "setEngine"
        # Toujours premier message du Worker, avant tout chargement.
        renderEngine = if e.data.engine is "verovio" then "verovio" else "scoretk"
        engravingAvailable = e.data.engravingAvailable is true
        if renderEngine is "scoretk" and not engravingAvailable
          renderEngine = "verovio"

      when "verovioInline"
        # Verovio est inliné dans le SPA ; avec le moteur scoretk, ne pas
        # l'instancier : un seul moteur à la fois.
        verovioLoaded = true
        return unless renderEngine is "verovio"
        initVerovio(
          -> ensureEngine().then notifyReady
          (err) ->
            self.postMessage {
              type: "error"
              message: "Failed to initialize Verovio: #{err.message or String(err)}"
            }
        )

      when "setVerovioUrl"
        if renderEngine is "verovio"
          loadVerovio(e.data.url)
            .then -> ensureEngine()
            .then notifyReady
            .catch (err) ->
              self.postMessage {
                type: "error"
                message: "Failed to load Verovio: #{err.message or String(err)}"
              }
        else
          # scoretk suffit : ni import ni création du toolkit Verovio.
          ensureEngine()
            .then notifyReady
            .catch (err) ->
              self.postMessage {
                type: "error"
                message: "Failed to load scoretk: #{err.message or String(err)}"
              }

      when "init"
        ensureEngine()
          .then notifyReady
          .catch (err) ->
            self.postMessage {
              type: "error"
              message: "Failed to initialize render engine: #{err.message or String(err)}"
            }

      when "scoretkInline"
        scoretkInline = e.data
        # En SPA, Verovio n'est pas initialisé quand scoretk est le moteur :
        # c'est ce message qui déclenche la préparation du moteur.
        if renderEngine is "scoretk"
          ensureEngine()
            .then notifyReady
            .catch (err) ->
              self.postMessage {
                type: "error"
                message: "Failed to load scoretk: #{err.message or String(err)}"
              }

      when "registerSource"
        registerSource e.data.sourceId, e.data

      when "lyScores"
        { id, bytes, name, includes } = e.data
        from = e.data.from ? scoretkFrom name
        options = { from }
        if includes?
          entries = {}
          for path, data of includes
            entries[path] = new Uint8Array data
          options.includes = entries
        loadScoretk()
          .then (api) -> api.lyScores new Uint8Array(bytes), options
          .then (list) ->
            self.postMessage { type: "lyScoresResult", id, scores: list }
          .catch (err) ->
            self.postMessage {
              type: "lyScoresError"
              id
              message: err.message or String(err)
            }

      when "convertScoretk"
        { id, bytes, name, includes } = e.data
        from = e.data.from ? scoretkFrom name
        # "musicxml" par défaut ; "gabc" pour un MEI neumatique ou un MusicXML
        # issu de gabc, converti ensuite en notation carrée (sources.coffee).
        to = e.data.to ? 'musicxml'
        options = { from }
        options.to = to
        # Même choix que la gravure et la lecture : l'index d'un \score passe
        # par toutes les lectures de la source LilyPond.
        options.lyScore = e.data.lyScore if typeof e.data.lyScore is 'number'
        if includes?
          # Les fichiers d'un dossier arrivent comme ArrayBuffers (clonage
          # structuré) ; scoretk attend des Uint8Array pour l'option `includes`.
          entries = {}
          for path, data of includes
            entries[path] = new Uint8Array data
          options.includes = entries
        loadScoretk()
          .then (api) ->
            # Le MusicXML simple de scoretk n'identifie pas les notes. La vue
            # classique d'un gabc a besoin de leurs positions source
            # (`-oDEBUT-eFIN`) pour conserver la position à la bascule :
            # convertWithTimeline les ajoute, sans changer le chemin
            # MusicXML ensuite. Les reprises restent écrites, comme pour tout
            # MusicXML : le worker les déroule à la lecture.
            if from is 'gabc' and to isnt 'gabc' and to isnt 'mei'
              options.to = 'musicxml'
              options.expandRepeats = false
              # Vue classique : clef de sol sur cinq lignes (sol 8vb si la
              # tessiture l'exige), plutôt que la clef de do grégorienne.
              options.gabcModernClef = true
              # convertWithTimeline est synchrone : l'envelopper pour garder
              # une chaîne de promesses unique avec les autres formats.
              Promise.resolve().then ->
                result = api.convertWithTimeline new Uint8Array(bytes), options
                throw new Error "scoretk n'a produit aucun MusicXML pour le gabc" unless result?.musicxml?
                result.musicxml
            else
              # La vue classique d'un gabc garde sa clé de sol sur cinq lignes
              # dans le MEI comme dans le MusicXML.
              options.gabcModernClef = true if from is 'gabc' and to is 'mei'
              api.convert new Uint8Array(bytes), options
          .then (result) ->
            texte = new TextDecoder().decode result
            # `gabc` ou `xml` selon le format demandé : la page résout le champ
            # correspondant.
            if to is 'gabc'
              self.postMessage { type: "scoretkConverted", id, gabc: texte }
            else
              self.postMessage { type: "scoretkConverted", id, xml: texte }
          .catch (err) ->
            self.postMessage {
              type: "scoretkError"
              id
              message: err.message or String(err)
            }

      when "listFormats"
        { id } = e.data
        loadScoretk()
          .then (api) -> api.formats()
          .then (formats) ->
            self.postMessage { type: "formatsResult", id, formats }
          .catch (err) ->
            self.postMessage {
              type: "formatsError"
              id
              message: err.message or String(err)
            }

      when "exportSource"
        { id, sourceId, to, programs } = e.data
        exportSource sourceId, to, programs
          .then (bytes) ->
            self.postMessage { type: "exportResult", id, bytes }
          .catch (err) ->
            self.postMessage {
              type: "exportError"
              id
              message: err.message or String(err)
            }

      when "clearMovements"
        clearMovements e.data.keepSources

      when "loadMovement"
        {movementId, document, loadToken} = e.data
        loadMovement movementId, document, loadToken

      when "renderMovementPage"
        {
          movementId
          page
        } = e.data
        renderMovementPage movementId, page

      when "getPlaybackData"
        {movementId, linearRepeats, measureStart, measureEnd, loadToken, sourceId} = e.data
        # Une source entière (notation carrée d'un gabc) n'a pas de pagination
        # Verovio : ses données sont calculées depuis le MusicXML enregistré,
        # avec les bornes de la source et sans marqueurs.
        build = if sourceId?
          -> buildSourcePlaybackData sourceId, !!linearRepeats
        else
          -> buildPlaybackData movementId, !!linearRepeats, measureStart, measureEnd
        # Une erreur de lecture ne doit jamais bloquer le rendu des pages. Le
        # calcul peut aussi échouer de façon synchrone (module absent, source
        # inconnue) : il passe donc par une promesse, pour que la page reçoive
        # toujours une réponse et ne reste pas en attente.
        Promise.resolve()
          .then build
          .then (data) ->
            postPlaybackData movementId, loadToken, data
          .catch (playbackErr) ->
            self.postMessage {
              type: "playbackError"
              movementId
              loadToken
              linearRepeats: !!linearRepeats
              message: playbackErr.message or String(playbackErr)
            }

  catch err
    console.error "Worker error (#{type}): #{err.stack or err.message or err}"
    self.postMessage {
      type: "error"
      message: err.message or String(err)
    }

# Replay the messages received before the render engine was ready, in order
flushPending = ->
  queued = pending
  pending = []
  handleMessage {data} for data in queued

# Tell the app the engine is ready, then process the messages that arrived early
notifyReady = ->
  self.postMessage {type: "ready"}
  flushPending()

self.onmessage = handleMessage

# Tests unitaires Node : le worker n'est pas un module, on expose seulement les
# fonctions pures de construction des segments. En Worker, `module` n'existe
# pas et cette branche est ignorée.
if typeof module isnt 'undefined' and module?.exports?
  module.exports = {
    countWrittenMeasures
    playbackCacheKey
    replaceMidiPrograms
    programsByPartId
    # Crochets de test : injecter un toolkit factice, déclencher le flush des
    # messages en attente et lire l'état interne des sources.
    __test: {
      setToolkit: (value) ->
        tk = value
        engine = new VerovioEngine value
      setEngine: (name, available = true) ->
        renderEngine = name
        engravingAvailable = available
        engine = null
        engineInit = null
      getEngineName: -> engine?.name ? null
      notifyReady
      getSources: -> sources
      getSourcePlayback: -> sourcePlayback
      setSourcePlayback: (key, value) -> sourcePlayback[key] = value
      getPending: -> pending
    }
  }
