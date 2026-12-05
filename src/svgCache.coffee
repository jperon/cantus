# SVG Cache with compression using Cache API
# Simpler than IndexedDB, works reliably

# v2 : les versions précédentes pouvaient enregistrer sous la clé courante une
# page rendue avec une autre variante de voix (un SVG en vol au moment d'un
# changement de tailles). Ces entrées ne sont pas fiables : le cache change de
# nom et l'ancien est supprimé.
# v3 : le masquage d'une voix retire désormais les part-group devenus vides,
# ce qui peut changer la pagination ; une page v2 ne correspondrait plus au
# pont mesure→page reconstruit (suivi sur la mauvaise page).
# v4 : en mode horizontal, une page ne contient plus qu'un système
# (systemMaxPerPage) : la pagination de ces fichiers change, et une page v3
# pouvait en superposer deux. Ces entrées ne sont jamais resservies.
# v5 : ajout du moteur de rendu scoretk (défaut). Une entrée v4 a été gravée
# par Verovio : sa pagination et ses ids ne sont pas ceux de scoretk.
# v6 : scoretk grave la source d'origine au lieu du MusicXML converti. Une
# entrée v5 a été gravée depuis cette représentation intermédiaire : sa
# pagination, ses doubles barres et ses ids de notes ne correspondent plus.
# v7 : les mouvements et les voix masquées sont désormais gravés depuis la
# source (measureRange/excludeParts) au lieu de la représentation découpée.
# Une entrée v6 de ces variantes a une autre pagination et d'autres ids.
CACHE_NAME = "musica-svg-cache-v7"
LEGACY_CACHE_NAMES = ["musica-svg-cache-v1", "musica-svg-cache-v2", "musica-svg-cache-v3", "musica-svg-cache-v4", "musica-svg-cache-v5", "musica-svg-cache-v6"]
MAX_STORAGE_BYTES = 100 * 1024 * 1024  # 100 MB limit

# Un put sur ce nombre déclenche la vérification du plafond de stockage :
# parcourir toutes les entrées à chaque page coûterait trop cher.
TRIM_EVERY = 10

cache = null
putsSinceTrim = 0

# Le jeton de rendu peut changer entre deux déploiements : renderVersion.coffee
# purge alors ce cache au démarrage. Attendre la fin de cette purge avant toute
# ouverture évite de resservir une page gravée par l'ancien moteur.
renderCacheReady = ->
  api = if typeof window isnt 'undefined' then window.__musicaRenderCache else null
  return Promise.resolve() unless api?.ready?.then
  api.ready

# Get or create cache
getCache = ->
  return Promise.resolve(cache) if cache
  renderCacheReady().then ->
    # Purge unique des caches de rendu d'anciennes versions
    Promise.all(LEGACY_CACHE_NAMES.map (name) -> caches.delete name).catch ->
      null
    .then ->
      caches.open(CACHE_NAME).then (c) ->
        cache = c
        c

# Compress string to gzip Blob
compress = (str) ->
  new Response(new Blob([str]).stream().pipeThrough(new CompressionStream("gzip"))).blob()

# Decompress gzip Blob back to string
decompress = (blob) ->
  new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text()

# Generate cache key as full URL (includes dimensions for portrait/landscape
# and the visible-parts variant). La dernière partie de la géométrie étiquette
# la mise en page (« h1 » : un système par page en mode horizontal, « v » :
# mise en page naturelle) : à mêmes dimensions et voix, les deux paginations
# ne se mélangent pas.
makeKey = (fileId, page, width, height, layout, variant) ->
  "http://cache.local/svg/#{fileId}/#{page}/#{width}x#{height}@#{layout}/#{variant or ''}"

# Variante contenue dans une clé (« fichier/page/largeurxhauteur@mise en
# page/variante »)
variantOf = (url) ->
  parts = url.split "/"
  geometry = parts[parts.length - 2]
  return "" unless /^\d+x\d+@[a-z0-9]+$/.test geometry
  decodeURIComponent parts[parts.length - 1]

fileOf = (url) ->
  marker = "/svg/"
  index = url.indexOf marker
  return "" if index < 0
  rest = url.slice(index + marker.length)
  rest.slice 0, rest.indexOf "/"

# Vide les plus anciennes entrées (ordre d'insertion de Cache.keys) tant que
# le total compressé dépasse le plafond.
trim = (c) ->
  c.keys().then (requests) ->
    Promise.all requests.map (request) ->
      c.match(request).then (response) ->
        return null unless response
        response.blob().then (blob) -> {request, size: blob.size}
    .then (entries) ->
      list = (entry for entry in entries when entry?)
      total = list.reduce ((sum, entry) -> sum + entry.size), 0
      return if total <= MAX_STORAGE_BYTES
      for entry in list
        break if total <= MAX_STORAGE_BYTES
        total -= entry.size
        c.delete entry.request
      return

# Store SVG in cache (includes dimensions, layout and parts variant)
set = (fileId, page, svg, width, height, layout, variant) ->
  return Promise.resolve() unless svg and fileId
  getCache().then (c) ->
    compress(svg).then (blob) ->
      # Cache API requires a Request object as key
      c.put(new Request(makeKey(fileId, page, width, height, layout, variant), method: "GET"), new Response(blob))
    .then ->
      putsSinceTrim += 1
      return unless putsSinceTrim >= TRIM_EVERY
      putsSinceTrim = 0
      trim c

# Retrieve SVG from cache (includes dimensions, layout and parts variant)
get = (fileId, page, width, height, layout, variant) ->
  return Promise.resolve(null) unless fileId
  getCache().then (c) ->
    c.match(new Request(makeKey(fileId, page, width, height, layout, variant))).then (response) ->
      return null unless response
      response.blob().then decompress

# Supprime les pages d'un fichier dont la variante de voix n'est plus la
# variante courante : changer de tailles rend les anciennes inutiles (elles
# s'accumuleraient sinon à chaque essai de réglage). Les entrées des autres
# géométries (zoom, rotation) sont conservées.
pruneVariants = (fileId, keepVariant) ->
  return Promise.resolve() unless fileId
  getCache().then (c) ->
    c.keys().then (requests) ->
      stale = requests.filter (request) ->
        url = request.url
        fileOf(url) is String(fileId) and variantOf(url) isnt (keepVariant or "")
      Promise.all stale.map (request) -> c.delete request

# Clear all cached SVGs
clearAll = ->
  caches.delete(CACHE_NAME).then ->
    cache = null

# Clés présentes (tests et mise au point)
keys = ->
  getCache().then (c) -> c.keys().then (requests) -> (request.url for request in requests)

window.__svgCache =
  get: get
  set: set
  pruneVariants: pruneVariants
  keys: keys
  clearAll: clearAll
  makeKey: makeKey
  CACHE_NAME: CACHE_NAME
  LEGACY_CACHE_NAMES: LEGACY_CACHE_NAMES
