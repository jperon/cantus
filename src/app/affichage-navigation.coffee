# Affichage des pages (mode horizontal ou vertical), préchargement, indicateur
# de page et navigation (boutons, tap, clavier, sauts de mouvement).
# DOM refs
$ = (id) -> document.getElementById id

showLoading = ->
  $("overlay-loading").classList.remove "hidden"

hideLoading = ->
  $("overlay-loading").classList.add "hidden"

hideError = ->
  $("overlay-error").classList.remove "visible"

showImport = ->
  renderRecentFiles?()
  $("import-section").classList.remove "hidden"
  $("btn-library").classList.add "hidden"
  $("btn-menu").classList.add "hidden"
  hideTransport()
  resetPlayback()
  hideCommandBar()

hideImport = ->
  $("import-section").classList.add "hidden"

showLibraryBtn = ->
  # Hors partition chargée, l'écran d'accueil reste sans barre : les boutons
  # de la barre ne sont révélés qu'avec un score affiché.
  return unless fileLoaded
  $("btn-library").classList.remove "hidden"
  $("btn-menu").classList.remove "hidden"
  showCommandBar()

# --- Barre du bas ----------------------------------------------------------
# Elle n'existe pas hors partition chargée. Une touche au centre de la
# partition la masque ou la réveille ; le contenu récupère alors sa hauteur
# (la zone de lecture est réduite de la hauteur mesurée de la barre).
updateCommandBarSpace = ->
  bar = $("command-bar")
  height = if bar and not bar.classList.contains("hidden") then bar.offsetHeight else 0
  document.documentElement.style.setProperty "--command-bar-height", "#{height}px"

showCommandBar = ->
  $("command-bar")?.classList.remove "hidden"
  updateCommandBarSpace()

hideCommandBar = ->
  closeCommandMenu()
  closePageJump()
  $("command-bar")?.classList.add "hidden"
  updateCommandBarSpace()

toggleCommandBar = ->
  return unless fileLoaded
  # Avec « Suivre le défilement », la barre de position reste visible en
  # permanence, y compris à l'arrêt : la touche au centre ne la masque pas
  # (elle la réaffiche si elle était masquée). Réglage désactivé : comportement
  # inchangé.
  if followPlaybackEnabled
    showCommandBar()
    return
  if $("command-bar")?.classList.contains "hidden"
    showCommandBar()
  else
    hideCommandBar()

# Actions secondaires : menu déroulant accessible (clavier, Échap, clic
# extérieur) qui remplace les anciens boutons Exporter et Réglages de la barre.
closeCommandMenu = (focusButton = false) ->
  menu = $("command-menu")
  return unless menu
  wasOpen = not menu.classList.contains "hidden"
  menu.classList.add "hidden"
  $("btn-menu")?.setAttribute "aria-expanded", "false"
  $("btn-menu")?.focus() if focusButton and wasOpen

openCommandMenu = ->
  menu = $("command-menu")
  return unless menu
  closePageJump()
  menu.classList.remove "hidden"
  $("btn-menu")?.setAttribute "aria-expanded", "true"
  menu.querySelector("[role=menuitem]:not([hidden])")?.focus()

toggleCommandMenu = ->
  if $("command-menu")?.classList.contains "hidden" then openCommandMenu() else closeCommandMenu()

# Sélecteur de mesure : champ numérique et curseur synchronisés, Valider /
# Annuler, Échap. Il s'ouvre depuis l'indicateur de mesure. La numérotation
# (globale ou par mouvement) est un réglage persistant ; en mode par mouvement,
# le mouvement à viser se choisit dans la même boîte. Si la carte
# mesure→page manque (gabc carré, pont indisponible), la boîte revient au saut
# de page.
measurePages = (movementIndex) ->
  movement = movements[movementIndex]
  # `pageByMeasure` est indexée par ordinal de mesure écrite (trous comblés) ;
  # `pageByWrittenIndex` n'est que la carte compacte du suivi de lecture.
  pages = movement?.pageByMeasure
  pages = movement?.pageByWrittenIndex unless Array.isArray(pages) and pages.length > 0
  if Array.isArray(pages) and pages.length > 0 then pages else null

knownMeasureTotal = (mode, movementIndex) ->
  if mode is "movement"
    measurePages(movementIndex)?.length ? 0
  else
    window.__musicaMesures?.knownMeasureTotals(movements).total ? 0

# Page locale de la page globale affichée dans un mouvement donné.
localPageInMovement = (movementIndex) ->
  displayedPage() - getMovementStartPage(movementIndex) + 1

fillMeasureJumpMovements = (selected) ->
  select = $("page-jump-movement")
  return unless select
  select.innerHTML = ""
  for movement, index in movements
    option = document.createElement "option"
    option.value = String index
    option.textContent = t "nav.movementOption", {n: index + 1}
    select.appendChild option
  select.value = String Math.max 0, Math.min movements.length - 1, selected

setMeasureJumpBounds = (value, total) ->
  input = $("page-jump-input")
  range = $("page-jump-range")
  return unless input and range
  total = parseInt total, 10
  total = 1 unless isFinite(total) and total >= 1
  value = parseInt value, 10
  value = 1 unless isFinite value
  value = Math.max 1, Math.min total, value
  input.min = 1
  input.max = total
  input.value = value
  range.min = 1
  range.max = total
  range.value = value
  $("page-jump-total").textContent = "/ #{total}"

# Met à jour les libellés et les contrôles visibles selon la nature du saut
# (mesure ou repli page) et le mode de numérotation.
updatePageJumpChrome = ->
  box = $("page-jump")
  return unless box
  pageKind = box.dataset.kind is "page"
  titleKey = if pageKind then "nav.pageFallbackTitle" else "nav.pageSelectorTitle"
  inputKey = if pageKind then "nav.pageFallbackInputAria" else "nav.pageInputAria"
  rangeKey = if pageKind then "nav.pageFallbackRangeAria" else "nav.pageRangeAria"
  $("page-jump-title")?.textContent = t titleKey
  $("page-jump-input")?.setAttribute "aria-label", t inputKey
  $("page-jump-range")?.setAttribute "aria-label", t rangeKey
  # Le choix du mode n'a de sens qu'avec plusieurs mouvements.
  singleMovement = movements.length <= 1
  $("page-jump-modes")?.classList.toggle "hidden", pageKind or singleMovement
  if pageKind
    $("page-jump-movement-row")?.classList.add "hidden"
    return
  mode = measureMode()
  for btn in document.querySelectorAll ".measure-mode-btn"
    active = btn.dataset.mode is mode
    btn.classList.toggle "active", active
    btn.setAttribute "aria-pressed", String active
  $("page-jump-movement-row")?.classList.toggle "hidden",
    singleMovement or mode isnt "movement"

# Remplit la boîte pour la position affichée : mesure courante en global, ou
# mouvement courant + mesure locale en mode par mouvement.
resetMeasureJumpFields = ->
  box = $("page-jump")
  return unless box
  box.dataset.kind = "measure"
  mode = measureMode()
  index = getCurrentMovementIndex()
  if mode is "movement"
    fillMeasureJumpMovements index
    pages = measurePages index
    unless pages
      box.dataset.kind = "page"
      setMeasureJumpBounds displayedPage(), pageCount
      return
    measure = window.__musicaMesures?.measureAtPage pages, localPageInMovement(index)
    setMeasureJumpBounds (measure ? 1), pages.length
  else
    descriptor = window.__musicaMesures?.locateMeasure movements, displayedPage(), "global"
    total = knownMeasureTotal "global"
    if descriptor? and total > 0
      setMeasureJumpBounds descriptor.measure, total
    else
      box.dataset.kind = "page"
      setMeasureJumpBounds displayedPage(), pageCount

closePageJump = ->
  $("page-jump")?.classList.add "hidden"

openPageJump = ->
  return unless fileLoaded and pageCount > 0
  closeCommandMenu()
  resetMeasureJumpFields()
  updatePageJumpChrome()
  $("page-jump").classList.remove "hidden"
  input = $("page-jump-input")
  input.focus()
  try
    input.select()
  catch
    null

syncPageJump = (source) ->
  input = $("page-jump-input")
  range = $("page-jump-range")
  return unless input and range
  max = parseInt input.max, 10
  max = 1 unless isFinite(max) and max >= 1
  if source is input
    value = parseInt input.value
    return unless isFinite value
    value = Math.max 1, Math.min max, value
    input.value = value
    range.value = value
  else
    input.value = range.value

applyPageJump = ->
  input = $("page-jump-input")
  value = parseInt input.value
  return unless isFinite value
  max = parseInt input.max, 10
  value = Math.max 1, Math.min (if isFinite(max) and max >= 1 then max else value), value
  pageKind = $("page-jump")?.dataset.kind is "page"
  if pageKind
    closePageJump()
    goToPage value
    return
  mode = measureMode()
  movementIndex = if mode is "movement"
    parseInt $("page-jump-movement")?.value
  else
    0
  page = window.__musicaMesures?.pageForMeasure movements, mode, movementIndex, value
  return unless page?
  closePageJump()
  goToPage page

setMeasureNumbering = (mode) ->
  settings = loadSettings()
  settings.measureNumbering = if mode is "movement" then "movement" else "global"
  saveSettings settings
  resetMeasureJumpFields()
  updatePageJumpChrome()
  showIndicator()

nodeContains = (container, target) -> !!container and (container is target or container.contains target)

setupCommandBar = ->
  $("btn-menu")?.addEventListener "click", (e) ->
    e.stopPropagation()
    toggleCommandMenu()

  $("menu-export")?.addEventListener "click", ->
    closeCommandMenu()
    openExportDialog()

  $("menu-settings")?.addEventListener "click", ->
    closeCommandMenu()
    openSettings()

  menu = $("command-menu")
  menu?.addEventListener "keydown", (e) ->
    items = Array.from menu.querySelectorAll "[role=menuitem]:not([hidden])"
    return if items.length is 0
    index = items.indexOf document.activeElement
    switch e.key
      when "ArrowDown"
        e.preventDefault()
        items[(index + 1) % items.length].focus()
      when "ArrowUp"
        e.preventDefault()
        items[(index - 1 + items.length) % items.length].focus()
      when "Home"
        e.preventDefault()
        items[0].focus()
      when "End"
        e.preventDefault()
        items[items.length - 1].focus()
      when "Escape"
        e.preventDefault()
        closeCommandMenu true

  $("page-number")?.addEventListener "click", (e) ->
    e.stopPropagation()
    openPageJump()

  $("page-jump-input")?.addEventListener "input", -> syncPageJump $("page-jump-input")
  $("page-jump-range")?.addEventListener "input", -> syncPageJump $("page-jump-range")
  $("page-jump-confirm")?.addEventListener "click", applyPageJump
  $("page-jump-cancel")?.addEventListener "click", -> closePageJump()
  $("page-jump-movement")?.addEventListener "change", ->
    box = $("page-jump")
    return unless box and box.dataset.kind isnt "page"
    index = parseInt $("page-jump-movement").value
    pages = measurePages index
    if pages then setMeasureJumpBounds 1, pages.length else setMeasureJumpBounds 1, 1
  Array.from(document.querySelectorAll(".measure-mode-btn")).forEach (btn) ->
    btn.addEventListener "click", -> setMeasureNumbering btn.dataset.mode
  $("page-jump")?.addEventListener "keydown", (e) ->
    switch e.key
      when "Escape"
        e.preventDefault()
        closePageJump()
      when "Enter"
        e.preventDefault()
        applyPageJump()

  # Clic extérieur et Échap ferment les panneaux ; le focus revient au bouton
  # du menu quand c'est lui qui l'a ouvert.
  document.addEventListener "click", (e) ->
    closeCommandMenu() if not nodeContains $("command-menu"), e.target
    closePageJump() if not nodeContains $("page-jump"), e.target
  document.addEventListener "keydown", (e) ->
    return unless e.key is "Escape"
    if not $("command-menu")?.classList.contains "hidden"
      e.preventDefault()
      closeCommandMenu true
    else if not $("page-jump")?.classList.contains "hidden"
      e.preventDefault()
      closePageJump()

  # Touche au centre de la partition : masquer / afficher la barre. Les zones
  # gauche et droite (#tap-left, #tap-right, transparentes aux événements)
  # gardent le changement de page. Leur largeur vient du réglage « Zone de
  # tap » : elle est lue sur l'élément, déjà dimensionné par applyTapSize.
  tapZoneFraction = ->
    container = $("score-container")
    zone = $("tap-left")
    ratio = if container and zone and container.clientWidth > 0
      zone.offsetWidth / container.clientWidth
    else
      0.3
    if ratio > 0 and ratio < 0.5 then ratio else 0.3

  $("page-current")?.addEventListener "click", (e) ->
    return unless fileLoaded
    # Un glissement à la souris ne doit pas changer de page au relâchement.
    if slotDrag.suppressClick
      slotDrag.suppressClick = false
      return
    rect = $("page-current").getBoundingClientRect()
    ratio = (e.clientX - rect.left) / rect.width
    zone = tapZoneFraction()
    if ratio < zone
      goPrev()
    else if ratio > 1 - zone
      goNext()
    else
      toggleCommandBar()

  window.addEventListener "resize", -> updateCommandBarSpace()

# --- Défilement vertical à la souris (mode horizontal) ---------------------
# Le toucher et la molette atteignent le slot nativement : les zones de tap ne
# captent plus les événements (voir #tap-left/#tap-right dans styles.css). La
# souris, elle, ne fait pas défiler un élément par glissement : on le fait ici.
# Un appui sans déplacement reste un clic de navigation ; un glissement
# au-delà du seuil fait défiler #page-current et neutralise le clic final.
SLOT_DRAG_THRESHOLD = 6
slotDrag =
  tracking: false
  dragging: false
  suppressClick: false
  startX: 0
  startY: 0
  lastY: 0

$("page-current")?.addEventListener "pointerdown", (e) ->
  slotDrag.suppressClick = false
  return unless scrollMode isnt "vertical"
  return unless e.pointerType is "mouse" and (not e.button? or e.button is 0)
  slotDrag.tracking = true
  slotDrag.dragging = false
  slotDrag.startX = e.clientX
  slotDrag.startY = e.clientY
  slotDrag.lastY = e.clientY
  $("page-current").setPointerCapture? e.pointerId

$("page-current")?.addEventListener "pointermove", (e) ->
  return unless slotDrag.tracking
  unless slotDrag.dragging
    dx = e.clientX - slotDrag.startX
    dy = e.clientY - slotDrag.startY
    return unless Math.abs(dy) > SLOT_DRAG_THRESHOLD and Math.abs(dy) > Math.abs(dx)
    slotDrag.dragging = true
  e.preventDefault()
  step = e.clientY - slotDrag.lastY
  slotDrag.lastY = e.clientY
  $("page-current").scrollTop -= step
  manualScrollAt = Date.now()
  applyVerticalAlignment()

finishSlotDrag = (e) ->
  return unless slotDrag.tracking
  wasDragging = slotDrag.dragging
  slotDrag.tracking = false
  slotDrag.dragging = false
  slotDrag.suppressClick = wasDragging
  slot = $("page-current")
  if slot?.hasPointerCapture? e.pointerId
    slot.releasePointerCapture e.pointerId

$("page-current")?.addEventListener "pointerup", finishSlotDrag
$("page-current")?.addEventListener "pointercancel", finishSlotDrag

# Tolérance (px) sur le haut du slot en mode vertical. Le défilement est
# arrondi au pixel et les pages d'un moteur peuvent avoir des hauteurs
# fractionnaires (scoretk) : une page amenée en haut peut laisser le bas de la
# précédente à moins d'un pixel sous le haut du slot. Ce reste n'est pas visible
# et ne doit pas faire croire que la page précédente est encore affichée
# (sinon la cale de lecture vise la mauvaise page).
PAGE_TOP_TOLERANCE = 1

# Page shown in the indicator: in vertical mode, the page containing the top of
# the visible area (at the very end, the last rendered page: it may be shorter
# than the viewport). This is the single notion of "displayed page" shared by
# the indicator, position saving, reloads and movement jumps.
displayedPage = ->
  return Math.floor(scrollPos / 2) + 1 unless scrollMode is "vertical"
  slot = $("page-current")
  pages = slot.querySelectorAll(".scroll-page")
  return 1 if pages.length is 0
  firstPage = parseInt pages[0].dataset.page
  lastPage = parseInt pages[pages.length - 1].dataset.page
  maxScroll = slot.scrollHeight - slot.clientHeight
  # Bottom of the score: the last page stays displayed even if a shorter page
  # leaves the top of the viewport in the previous one
  shown = if maxScroll > 0 and slot.scrollTop >= maxScroll - 1
    lastPage
  else
    slotTop = slot.getBoundingClientRect().top
    page = firstPage
    for div in pages
      if div.getBoundingClientRect().bottom > slotTop + PAGE_TOP_TOLERANCE
        page = parseInt div.dataset.page
        break
    page
  return shown unless pageCount > 0
  Math.max 1, Math.min shown, pageCount

# Bring a page to the top of the scrolling area in vertical mode
scrollToPageTop = (page) ->
  slot = $("page-current")
  pages = Array.from slot.querySelectorAll ".scroll-page"
  return if pages.length is 0
  firstPage = parseInt pages[0].dataset.page
  target = pages.find (div) -> parseInt(div.dataset.page) is page
  if target? and firstPage isnt page
    slotTop = slot.getBoundingClientRect().top
    slot.scrollTop = target.getBoundingClientRect().top - slotTop + slot.scrollTop
  else
    slot.scrollTop = 0

# Texte de l'indicateur : « mesure/total », préfixé du mouvement en mode par
# mouvement quand la partition en compte plusieurs. Repli page / pages quand la
# carte mesure→page manque.
measureMode = ->
  if loadSettings().measureNumbering is "movement" then "movement" else "global"

measureIndicatorText = (descriptor, page) ->
  return "#{page} / #{pageCount}" unless descriptor?
  text = "#{descriptor.measure}/#{descriptor.total}"
  if descriptor.mode is "movement" and descriptor.movementCount > 1
    text = "#{t 'nav.movementShort', {n: descriptor.movement, total: descriptor.movementCount}} · #{text}"
  text

setIndicatorData = (el, page, descriptor) ->
  return unless el
  el.dataset.page = page
  el.dataset.pageCount = pageCount
  if descriptor?
    el.dataset.measure = descriptor.measure
    el.dataset.measureCount = descriptor.total
  else
    delete el.dataset.measure
    delete el.dataset.measureCount

refreshIndicatorText = ->
  return if pageCount <= 0
  page = displayedPage()
  descriptor = window.__musicaMesures?.locateMeasure movements, page, measureMode()
  text = measureIndicatorText descriptor, page
  for target in [$("page-indicator"), $("page-number")]
    continue unless target
    target.textContent = text
    setIndicatorData target, page, descriptor

showIndicator = ->
  el = $("page-indicator")
  refreshIndicatorText()
  el.classList.add "visible"
  clearTimeout indicatorTimeout if indicatorTimeout
  indicatorTimeout = setTimeout ->
    el.classList.remove "visible"
  , 1500

renderPageAsync = (globalPage) ->
  syncMemoryVariant()
  return Promise.resolve(memoryCache.get(globalPage)) if memoryCache.has(globalPage)
  result = getMovementForPage(globalPage)
  return Promise.resolve("") unless result
  {movement, localPage} = result
  requestPage(movement.id, localPage)

displayView = ->
  # Un autre mouvement est affiché alors que rien ne joue : les données de
  # lecture en cours ne concernent plus l'écran. Pendant la lecture, ne pas
  # libérer le moteur : le saut de page change de mouvement sans interrompre
  # la lecture (voir seekToDisplayedPage).
  if fileLoaded and playback.movementId? and playback.state isnt "playing"
    current = getMovementForPage displayedPage()
    resetPlayback() if current? and current.movement.id isnt playback.movementId
  slot = $("page-current")
  topPage = Math.floor(scrollPos / 2) + 1
  bottomPage = topPage + 1
  offset = (scrollPos % 2) * 50
  vertical = scrollMode is "vertical"
  # Les zones de tap laissent passer le défilement natif en horizontal
  # (styles.css) ; en vertical elles gardent leur comportement d'origine.
  document.body.classList.toggle "scroll-horizontal", not vertical

  # Pages to show: the current system (and the next one if any) horizontally,
  # up to 10 pages of systems vertically
  wanted = if vertical
    pagesToLoad = Math.min(pageCount - topPage + 1, 10)
    [topPage .. Math.min(topPage + pagesToLoad - 1, pageCount)]
  else
    if bottomPage <= pageCount then [topPage, bottomPage] else [topPage]

  # Reuse the existing wrapper so its pages keep their parsed SVG
  wrapper = slot.querySelector ".scroll-wrapper"
  unless wrapper
    slot.innerHTML = ""
    wrapper = document.createElement "div"
    wrapper.className = "scroll-wrapper"
    slot.appendChild wrapper

  # Restore the vertical scroll position and alignment once pages are in place
  refreshVerticalLayout = ->
    requestAnimationFrame ->
      if not vertical and slot.scrollHeight > slot.clientHeight and verticalScrollRatio > 0
        slot.scrollTop = verticalScrollRatio * (slot.scrollHeight - slot.clientHeight)
      applyVerticalAlignment()

  # Create a page container, filled asynchronously
  newPage = (page) ->
    div = document.createElement "div"
    div.className = "scroll-page"
    div.dataset.page = page  # Identify page by number
    div.innerHTML = "<div class=\"loading-placeholder\">#{t 'loading'}</div>"
    renderPageAsync(page).then (svg) ->
      return unless svg and div.isConnected  # Page was removed meanwhile
      div.innerHTML = svg
      refreshVerticalLayout()
    div

  # Index the pages already displayed, drop those no longer wanted
  existing = {}
  for div in Array.from(wrapper.querySelectorAll ".scroll-page")
    page = parseInt div.dataset.page
    if page in wanted and not existing[page]
      existing[page] = div
    else
      wrapper.removeChild div

  # Create missing pages and put them all in order: appendChild moves an
  # existing node without re-parsing its SVG
  for page in wanted
    div = existing[page] or newPage(page)
    wrapper.appendChild div

  if vertical
    wrapper.classList.add "vertical"
    wrapper.style.transform = ""
    # A jump changed the page list: move the scroll to its target page. If the
    # mode is not known yet (first render of a restored page), keep the target
    # for the next vertical display.
    if pendingPageScroll?
      scrollToPageTop pendingPageScroll
      pendingPageScroll = null
  else
    wrapper.classList.remove "vertical"
    wrapper.style.transform = "translateX(-#{offset}vw)"
    pendingPageScroll = null if scrollMode is "horizontal"

  refreshVerticalLayout()
  # Le bouton de bascule ne concerne que les mouvements issus d'un gabc ; il
  # est réévalué à chaque changement de page ou de mouvement.
  rafraichirBasculeNotation?()
  # Le mouvement affiché reste ou devient jouable (changement de page,
  # rechargement) : précharger ses données active la barre de position. Sans
  # effet si elles sont déjà là ; ne déplace pas la vue.
  preloadPlayback()

prefetch = ->
  page = displayedPage()
  # Reading order: the next pages, nearest first, then the one before
  pages = [page + 1 .. page + PREFETCH_AHEAD]
  pages.push page - PREFETCH_BEHIND if PREFETCH_BEHIND > 0
  for p in pages
    continue unless p >= 1 and p <= pageCount
    continue if memoryCache.has(p)
    result = getMovementForPage(p)
    # Skip pages of a movement that is not loaded yet
    continue unless result and getGlobalPage(result.movement.id, result.localPage) is p
    {movement, localPage} = result
    requestPage(movement.id, localPage)
  purgeCacheFarPages(page)

purgeCacheFarPages = (page) ->
  first = page - PREFETCH_BEHIND
  last = page + PREFETCH_AHEAD
  # Never drop a page of the prefetch window: it would be requested again
  for key from memoryCache.keys()
    memoryCache.delete key if key < first or key > last

savePositionDebounced = ->
  return unless currentFileId
  clearTimeout positionTimer if positionTimer
  # La partition peut être fermée ou supprimée avant l'échéance : la position
  # n'est enregistrée que si l'entrée est toujours celle qui est affichée.
  fileId = currentFileId
  positionTimer = setTimeout ->
    return unless currentFileId is fileId
    page = displayedPage()
    storage.savePosition fileId, page
  , 1000

maxScrollPos = -> (pageCount * 2) - 2

# Proportional vertical alignment: each page's SVG gets independent translateY
# so pages with different heights stay aligned based on scroll ratio
# Only used in horizontal mode - in vertical mode, native scroll works
applyVerticalAlignment = ->
  return if scrollMode is "vertical"  # Native scroll handles alignment
  slot = $("page-current")
  scrollTop = slot.scrollTop
  maxScroll = slot.scrollHeight - slot.clientHeight
  return unless maxScroll > 0
  ratio = scrollTop / maxScroll
  viewH = slot.clientHeight
  # Read every height first, then write every transform: interleaving the two
  # would force a layout at each iteration
  svgs = []
  heights = []
  for page in slot.querySelectorAll(".scroll-page")
    svg = page.querySelector("svg")
    continue unless svg
    svgs.push svg
    heights.push svg.getBoundingClientRect().height
  for svg, i in svgs
    idealY = ratio * Math.max(0, heights[i] - viewH)
    svg.style.transform = "translateY(#{scrollTop - idealY}px)"

captureVerticalScroll = ->
  slot = $("page-current")
  return unless slot
  maxScroll = slot.scrollHeight - slot.clientHeight
  if maxScroll > 0
    verticalScrollRatio = slot.scrollTop / maxScroll

# Vertical scroll position (in system height units)
verticalPos = 0  # Current position in vertical mode

# Ajoute une page à la fin de la fenêtre rendue, sans toucher au défilement.
appendRenderedPage = (page) ->
  wrapper = $("page-current").querySelector ".scroll-wrapper"
  return unless wrapper
  div = document.createElement "div"
  div.className = "scroll-page"
  div.dataset.page = page  # Identify page by number
  div.innerHTML = "<div class=\"loading-placeholder\">#{t 'loading'}</div>"
  wrapper.appendChild div
  renderPageAsync(page).then (svg) ->
    if svg and div.isConnected
      div.innerHTML = svg
      requestAnimationFrame -> applyVerticalAlignment()

# Check if we need to load more pages in vertical mode
checkAndLoadMorePages = ->
  return unless scrollMode is "vertical"
  slot = $("page-current")
  wrapper = slot.querySelector(".scroll-wrapper")
  return unless wrapper
  pages = wrapper.querySelectorAll ".scroll-page"
  return if pages.length is 0
  # After a jump, the rendered pages do not start at page 1: the next page is
  # the one following the last rendered page
  lastPage = parseInt pages[pages.length - 1].dataset.page
  # If scrolled past 70% of loaded content, add more pages
  scrollProgress = slot.scrollTop / (slot.scrollHeight - slot.clientHeight)
  appendRenderedPage lastPage + 1 if scrollProgress > 0.7 and lastPage < pageCount
  prefetch()

# Une source chargée en arrière-plan augmente le total de pages : la fenêtre
# rendue a été dimensionnée sur le total connu au premier affichage et doit
# être recalculée, comme après une navigation, sinon le défilement s'arrête à
# la fin de la première source.
#
# Le rendu n'est refait que si la fenêtre change : les pages déjà affichées
# gardent leur SVG et le défilement n'est pas déplacé. En vertical, la fenêtre
# est seulement complétée vers l'avant (même étendue de 10 pages que
# displayView) : retirer des pages déjà rendues ferait sauter le défilement en
# cours.
refreshRenderedWindow = ->
  wrapper = $("page-current").querySelector ".scroll-wrapper"
  pages = wrapper?.querySelectorAll ".scroll-page"
  rendered = (parseInt(div.dataset.page, 10) for div in (pages ? []))
  unless scrollMode is "vertical"
    # Même fenêtre que displayView : page courante et suivante.
    topPage = Math.floor(scrollPos / 2) + 1
    wanted = if topPage + 1 <= pageCount then [topPage, topPage + 1] else [topPage]
    return if wanted.length is rendered.length and wanted.every (p) -> p in rendered
    # Le rendu va remplacer les pages : mémoriser le décalage vertical courant,
    # sinon refreshVerticalLayout rétablirait un ratio plus ancien.
    captureVerticalScroll()
    displayView()
    prefetch()
    return
  unless rendered.length
    displayView()
    prefetch()
    return
  target = Math.min pageCount, rendered[0] + 9
  lastPage = rendered[rendered.length - 1]
  if target > lastPage
    appendRenderedPage p for p in [lastPage + 1 .. target]
  prefetch()

# Première page de la fenêtre rendue (1 si le wrapper est vide)
firstRenderedPage = ->
  pages = $("page-current").querySelectorAll ".scroll-page"
  if pages.length > 0 then parseInt(pages[0].dataset.page) else 1

# Insère une page avant la fenêtre rendue sans déplacer le contenu visible :
# la page rendue qui suit sert de repère, sa position à l'écran est conservée
# dans scrollTop. Le placeholder réserve une hauteur d'écran ; quand le SVG
# arrive avec une autre hauteur, le repère est réaligné de la même façon.
prependPage = (page) ->
  slot = $("page-current")
  wrapper = slot.querySelector ".scroll-wrapper"
  return Promise.resolve() unless wrapper
  return Promise.resolve() if wrapper.querySelector ".scroll-page[data-page=\"#{page}\"]"
  div = document.createElement "div"
  div.className = "scroll-page"
  div.dataset.page = page
  div.innerHTML = "<div class=\"loading-placeholder\">#{t 'loading'}</div>"
  # Repère : la première page déjà rendue (celle que l'insertion repousse)
  anchor = wrapper.querySelector ".scroll-page"
  before = anchor?.getBoundingClientRect().top
  wrapper.insertBefore div, wrapper.firstChild
  slot.scrollTop += anchor.getBoundingClientRect().top - before if anchor?
  renderPageAsync(page).then (svg) ->
    return unless svg and div.isConnected
    before = anchor?.getBoundingClientRect().top if anchor?.isConnected
    div.innerHTML = svg
    if anchor?.isConnected and before?
      slot.scrollTop += anchor.getBoundingClientRect().top - before
    requestAnimationFrame -> applyVerticalAlignment()

# Symétrique de checkAndLoadMorePages vers le haut : près du haut de la
# fenêtre rendue, la page précédente est insérée au-dessus (repère conservé,
# donc le contenu visible reste immobile). Seul un défilement manuel récent
# peut le déclencher : les sauts programmés de la navigation ne doivent pas
# ajouter une page que l'utilisateur n'a pas demandée.
manualScrollAt = 0

checkAndLoadPreviousPage = ->
  return unless scrollMode is "vertical"
  return unless Date.now() - manualScrollAt < 300
  slot = $("page-current")
  first = firstRenderedPage()
  return if first <= 1
  return unless slot.scrollTop < slot.clientHeight * 0.3
  prependPage first - 1

# Find the last completely visible SVG in vertical mode
findLastCompleteSvg = ->
  return null unless scrollMode is "vertical"

  slot = $("page-current")
  wrapper = slot.querySelector(".scroll-wrapper")
  return null unless wrapper

  svgs = wrapper.querySelectorAll(".scroll-page > svg")
  return null if svgs.length is 0

  slotRect = slot.getBoundingClientRect()
  viewBottom = slotRect.bottom

  lastCompleteSvg = null
  for svg in svgs
    svgRect = svg.getBoundingClientRect()
    # Une page entièrement au-dessus de la zone visible n'est pas une page
    # « visible » : la ignorer, sinon la cible resterait la page courante.
    continue if svgRect.bottom <= slotRect.top
    # Check if SVG is completely visible
    if svgRect.bottom <= viewBottom
      lastCompleteSvg = svg
    else
      break  # Stop as soon as we find a partially visible SVG

  return lastCompleteSvg

# Set horizontal position and refresh the view
setScrollPos = (pos) ->
  # Tous les changements de page horizontaux passent par ici (boutons, saut,
  # mouvements, suivi de lecture) : capturer avant de remplacer les pages, sinon
  # le décalage vertical du geste serait perdu par les sauts qui ne passent pas
  # par goNext/goPrev.
  captureVerticalScroll() if scrollMode isnt "vertical"
  scrollPos = pos
  # In vertical mode the jump must also move the scroll to the target page
  pendingPageScroll = Math.floor(scrollPos / 2) + 1
  displayView()
  showIndicator()
  prefetch()
  savePositionDebounced()
  # Saut explicite (boutons de page, sélecteur de page) : cale la lecture sur
  # la page
  noteDisplayedPage()

# Tolérance (px) : un système plus proche que ça du haut de l'écran y est
# considéré comme déjà amené
SYSTEM_TOLERANCE = 10

# Hauts et bas des systèmes affichés, en coordonnées de défilement du slot.
# Toutes les positions sont lues d'un coup, avant le scrollTo de l'appelant.
systemGeometry = ->
  slot = $("page-current")
  tops = []
  bottoms = []
  return {tops, bottoms} unless slot
  base = slot.getBoundingClientRect().top - slot.scrollTop
  for system in slot.querySelectorAll ".scroll-page svg g.system"
    rect = system.getBoundingClientRect()
    tops.push rect.top - base
    bottoms.push rect.bottom - base
  {tops, bottoms}

systemTops = -> systemGeometry().tops

# Nombre de systèmes qui occupent l'écran, au moins partiellement. Sert à
# désactiver le recouvrement en systèmes quand il ne peut pas s'appliquer
# (mode horizontal, ou un seul système à l'écran).
systemsOnScreenCount = ->
  slot = $("page-current")
  return 0 unless slot
  {tops, bottoms} = systemGeometry()
  current = slot.scrollTop
  view = slot.clientHeight
  count = 0
  for top, index in tops
    count++ if top < current + view and bottoms[index] > current
  count

# Haut du système qui croise le haut de l'écran une fois défilé à pos
systemTopBefore = (tops, pos) ->
  found = null
  for top in tops when top <= pos
    found = top
  found

# Cible du défilement vertical selon le réglage « Défilement »
# dir vaut 1 vers l'avant, -1 vers l'arrière.
# Priorité : le recouvrement en systèmes l'emporte quand il s'applique (au
# moins deux systèmes entièrement visibles et n > 0) ; sinon le recouvrement
# en pourcentage ; sinon le pas de page.
verticalTarget = (dir) ->
  slot = $("page-current")
  current = slot.scrollTop
  {scrollUnit, overlap, overlapSystems} = loadSettings()
  target = null

  if scrollUnit is "system"
    # Premier système sous le haut de l'écran (ou dernier au-dessus)
    for top in systemTops()
      if dir > 0
        if top > current + SYSTEM_TOLERANCE
          target = top
          break
      else if top < current - SYSTEM_TOLERANCE
        target = top
  else
    # Recouvrement en systèmes : la cible vient de la fonction pure
    # (src/scroll-target.coffee), testée sans DOM. Une cible qui n'avance pas
    # dans le sens demandé est ignorée : repli sur le pourcentage/page.
    if overlapSystems > 0
      {tops, bottoms} = systemGeometry()
      computeTarget = window.__musicaScrollTarget?.systemOverlapTarget
      if computeTarget?
        target = computeTarget tops, bottoms, current, slot.clientHeight, overlapSystems, dir, SYSTEM_TOLERANCE
      target = null unless target? and (target - current) * dir > SYSTEM_TOLERANCE

    unless target?
      if overlap > 0
        # Par page avec recouvrement : (1 - r) écran, puis retour au haut du
        # système qui croise le haut de l'écran, à condition que cela avance
        raw = current + dir * slot.clientHeight * (1 - overlap / 100)
        target = systemTopBefore systemTops(), raw
        target = raw unless target? and (target - current) * dir > 0
      else
        # Par page sans recouvrement : page SVG suivante après la dernière
        # entièrement visible, ou page précédente (comportement historique)
        svgs = slot.querySelectorAll ".scroll-page > svg"
        base = slot.getBoundingClientRect().top - slot.scrollTop
        svgTop = (svg) -> svg.getBoundingClientRect().top - base
        if dir > 0
          lastComplete = findLastCompleteSvg()
          if lastComplete
            index = Array.prototype.indexOf.call svgs, lastComplete
            target = svgTop svgs[index + 1] if index + 1 < svgs.length
          target = null unless target? and target > current + SYSTEM_TOLERANCE
          # Aucune page entièrement visible (page plus haute que la zone de
          # lecture, cas de la barre du bas) : viser le début de la page suivante
          # plutôt qu'une demi-page, sinon « par page » ne changerait jamais de
          # page. Le repli demi-page ne sert plus qu'en fin de partition.
          unless target?
            for svg in svgs when svgTop(svg) > current + SYSTEM_TOLERANCE
              target = svgTop svg
              break
        else
          for svg in svgs when svgTop(svg) < current - SYSTEM_TOLERANCE
            target = svgTop svg

  # Repli quand aucun système/page ne donne de cible : une demi-page
  target ?= current + dir * window.innerHeight * 0.5
  Math.max 0, Math.min slot.scrollHeight - slot.clientHeight, target

goNext = ->
  return unless fileLoaded
  if scrollMode is "vertical"
    slot = $("page-current")
    return if slot.scrollTop >= slot.scrollHeight - slot.clientHeight
    slot.scrollTo top: verticalTarget(1), behavior: "instant"
    verticalPos++
    checkAndLoadMorePages()
    showIndicator()
    savePositionDebounced()
    # goNext vertical ne passe pas par setScrollPos : signaler le saut explicite
    schedulePageSeek displayedPage()
  else
    return if scrollPos >= maxScrollPos()
    captureVerticalScroll()
    setScrollPos(scrollPos + 1)

# Recul vertical. Un appui peut devoir attendre le rendu de la page
# précédente : les appuis successifs sont sérialisés pour ne pas viser une
# cible calculée sur une fenêtre encore incomplète.
verticalBack = null

verticalStepBack = ->
  slot = $("page-current")
  return unless slot
  # En haut de la fenêtre rendue alors que des pages précèdent : les rendre
  # au-dessus (hauteur compensée), sinon scrollTop resterait à 0 et le recul
  # serait impossible hors saut de 5 pages.
  prepare = if slot.scrollTop <= SYSTEM_TOLERANCE and firstRenderedPage() > 1
    prependPage firstRenderedPage() - 1
  else
    Promise.resolve()
  prepare.then ->
    return unless fileLoaded and scrollMode is "vertical"
    slot = $("page-current")
    return if slot.scrollTop <= 0
    slot.scrollTo top: verticalTarget(-1), behavior: "instant"
    verticalPos = Math.max(0, verticalPos - 1)
    showIndicator()
    savePositionDebounced()
    schedulePageSeek displayedPage()

enqueueVerticalBack = ->
  done = (verticalBack ? Promise.resolve())
    .then -> verticalStepBack()
    .catch (err) -> console.error "Recul vertical impossible : #{err?.message or err}"
  verticalBack = done
  done.then -> verticalBack = null if verticalBack is done

goPrev = ->
  return unless fileLoaded
  if scrollMode is "vertical"
    enqueueVerticalBack()
  else
    return if scrollPos <= 0
    captureVerticalScroll()
    setScrollPos(scrollPos - 1)

# Get current movement index from the displayed page
getCurrentMovementIndex = ->
  topPage = displayedPage()
  offset = 0
  for m, i in movements
    offset += m.pageCount or 0
    if offset >= topPage
      return i
  movements.length - 1

# Get first page of a movement (1-indexed)
getMovementStartPage = (movIndex) ->
  page = 1
  for m, i in movements when i < movIndex
    page += m.pageCount or 0
  page

# Navigation functions
goToPage = (page) ->
  return unless fileLoaded and page >= 1 and page <= pageCount
  setScrollPos (page - 1) * 2

# Au-delà de ce seuil dans le mouvement courant, « précédent » ramène d'abord
# à son début, comme un lecteur audio, au lieu de changer de mouvement.
PREV_RESTART_MS = 2000

# Index du mouvement courant : celui de la lecture quand elle joue (la vue
# peut être en retard d'une frame), sinon celui de la page affichée.
currentMovementIndex = ->
  if playback.state is "playing" and playback.movementId?
    idx = movements.findIndex (m) -> m.id is playback.movementId
    return idx if idx >= 0
  getCurrentMovementIndex()

# Mouvement visé par « précédent » : le courant pour le reprendre au début si
# la lecture en est sortie (position > seuil, ou page affichée après la
# première page à l'arrêt), sinon le précédent. -1 quand rien ne précède.
# La position locale ne compte que si les données chargées sont bien celles du
# mouvement courant : une page d'un mouvement tout juste affiché peut encore
# avoir, à l'arrêt, la position de la lecture précédente.
prevMovementTarget = ->
  currentIdx = currentMovementIndex()
  currentId = movements[currentIdx]?.id
  startPage = getMovementStartPage currentIdx
  localPosition = playback.hasData and playback.movementId is currentId
  beyondStart = (localPosition and currentPlaybackPosition() > PREV_RESTART_MS) or
    (playback.state isnt "playing" and displayedPage() > startPage)
  if beyondStart then currentIdx else currentIdx - 1

goToPrevMovement = ->
  return unless fileLoaded
  currentIdx = currentMovementIndex()
  targetIdx = prevMovementTarget()
  return if targetIdx < 0
  startPage = getMovementStartPage(targetIdx)
  setScrollPos (startPage - 1) * 2
  # Reprise au début du mouvement courant : la lecture y revient et continue
  # si elle était en cours ; la vue a déjà été calée sur la première page.
  seekPlayback 0 if targetIdx is currentIdx and playback.hasData

goToNextMovement = ->
  return unless fileLoaded
  currentIdx = getCurrentMovementIndex()
  return if currentIdx >= movements.length - 1
  startPage = getMovementStartPage(currentIdx + 1)
  setScrollPos (startPage - 1) * 2

