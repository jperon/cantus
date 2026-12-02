# Service Worker for Cantus PWA
# Progressive Web App with offline support and intelligent caching

VERSION = 'dev'
# v3 : passage de SpessaSynth aux échantillons natifs Web Audio (manifeste
# samples/manifest.json + un Ogg par programme). Les anciens caches statiques
# sont supprimés.
STATIC_CACHE = "musica-static-v3-#{VERSION}"
DYNAMIC_CACHE = "musica-dynamic-#{VERSION}"

# Essential assets for offline functionality
STATIC_ASSETS = [
  './'
  './index.html'
  './worker.js'
  './manifest.json'
  './favicon.ico'
  './icons/icon-192.png'
  './icons/icon-512.png'
  './verovio-toolkit-wasm.js'
  './exsurge.min.js'
]

# Import MuseScore (paquet scoretk facultatif, absent des builds sans scoretk)
SCORETK_ASSETS = [
  './scoretk/scoretk.js'
  './scoretk/scoretk_wasm.js'
  './scoretk/scoretk_wasm_bg.wasm'
  # Module d'engravement optionnel : absent d'un build sans engraving, la
  # mise en cache de ces fichiers est alors simplement ignorée (voir install).
  './scoretk/scoretk-engrave.js'
  './scoretk/scoretk_engrave.js'
  './scoretk/scoretk_engrave_bg.wasm'
]

# Polices de neumes NABC (grégorien), chargées à la demande par la page. Elles
# sont précachées pour qu'un gabc avec NABC reste lisible hors ligne, quel que
# soit le choix « Police des neumes » ; leur absence ne fait pas échouer
# l'installation du service worker.
NABC_ASSETS = [
  './nabc-gregall.min.js'
  './nabc-gresgmodern.min.js'
  './nabc-grelaon.min.js'
]

# Échantillons audio (facultatifs : absents des builds sans échantillons).
# Liste injectée par build.js depuis dist/samples ; le manifeste y figure.
SAMPLE_ASSETS = []

# Formats importables : injectés par build.js depuis src/formats.coffee, seule
# source des extensions et types MIME (les marqueurs sont remplacés à la
# compilation, comme PRESERVED_CACHES).
#   MIME_EXTENSIONS : type MIME -> extension du nom de repli (partage)
#   SHARE_EXT_RE    : extensions retirées pour nommer une entrée partagée
MIME_EXTENSIONS = {}
SHARE_EXT_RE = null

# Installation - cache static assets
# Le nouveau SW reste en attente : `src/app/demarrage.coffee` propose la mise à jour,
# puis envoie SKIP_WAITING quand l'utilisateur l'accepte.
self.addEventListener 'install', (event) ->
  console.log 'SW: Installation started'
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then (cache) ->
        console.log 'SW: Caching static assets'
        cache.addAll STATIC_ASSETS.map((u) -> new Request(u, cache: 'reload'))
          .then ->
            # Mise en cache séparée : un paquet scoretk absent ne doit pas
            # faire échouer l'installation du service worker
            Promise.all(
              SCORETK_ASSETS.concat(NABC_ASSETS).concat(SAMPLE_ASSETS).map (u) ->
                cache.add(new Request(u, cache: 'reload')).catch (err) ->
                  console.warn 'SW: asset facultatif non mis en cache', u, err
            )
  )

# Caches de rendus qui contiennent les documents de l'utilisateur : ils ne
# dépendent pas de la version du service worker et sont préservés aux mises à
# jour. Le cache de lecture doit rester ici, sinon MIDI + syncMarks seraient
# recalculés à chaque déploiement.
# Renseigné au build depuis CACHE_NAME de src/svgCache.coffee et
# src/playbackCache.coffee (build.js échoue si une valeur manque).
PRESERVED_CACHES = []

# Un cache est ancien s'il appartient à ce service worker mais pas à cette
# version, et qu'il n'est pas un cache de rendu préservé.
isOldCache = (name) ->
  return false if name in PRESERVED_CACHES
  name is 'musica-v3' or
         (name isnt STATIC_CACHE and name.startsWith('musica-static-')) or
         (name isnt DYNAMIC_CACHE and name.startsWith('musica-dynamic-'))

# Activation - clean up old caches
self.addEventListener 'activate', (event) ->
  console.log 'SW: Activation started'
  event.waitUntil(
    caches.keys().then (keys) ->
      Promise.all(
        keys.filter(isOldCache)
          .map (k) ->
            console.log 'SW: Deleting old cache', k
            caches.delete k
      )
    .then ->
      console.log 'SW: Activation complete'
      self.clients.claim()
  )

# Local First strategy
self.addEventListener 'fetch', (event) ->
  { request } = event
  url = new URL request.url

  # Partage Android : le manifest déclare un share_target POST multipart vers
  # ./share. La requête est traitée ici, les fichiers écrits dans IndexedDB,
  # puis une redirection 303 ramène l'application sur ./?shared=<jeton>.
  if request.method is 'POST' and isShareRequest url
    event.respondWith handleShare request
    return

  # Ignore requests with query params for static assets
  if url.search and isStaticAsset(url.pathname)
    # Create request without query params for cache
    cleanUrl = url.origin + url.pathname
    cleanRequest = new Request cleanUrl, request
    event.respondWith cacheFirst cleanRequest
    return

  # Different strategies based on resource type
  if isStaticAsset request.url
    # Cache first for static assets
    event.respondWith cacheFirst request
  else if isNavigationRequest request
    # Navigation : index.html d'abord depuis le cache (voir navigationFromCache)
    event.respondWith navigationFromCache request
  else
    # Stale while revalidate for dynamic resources
    event.respondWith staleWhileRevalidate request

# Partage : l'action déclarée dans le manifest, résolue dans la portée du SW
# (le slash initial peut être absent selon le déploiement).
isShareRequest = (url) ->
  try
    share = new URL './share', self.registration.scope
    url.origin is share.origin and url.pathname.replace(/\/+$/, '') is share.pathname.replace(/\/+$/, '')
  catch then false

# IndexedDB du module de stockage (src/storage.coffee) : même base, même magasin
# « files », même forme d'entrée {id, name, files:[{name, data}], addedAt}. Le
# service worker n'a pas accès aux globals de la page, on écrit donc ici la
# même structure afin que storage.getFile la relise sans adaptation.
# `shareToken` marque une entrée temporaire : la page la supprime dès qu'elle
# a consommé le jeton, puis l'import habituel déduplique la vraie partition
# (storage.saveEntry). La migration des doublons ignore ces entrées.
SHARE_DB_NAME = 'musica'
SHARE_DB_VERSION = 1

generateShareId = ->
  Date.now().toString(36) + Math.random().toString(36).substr(2, 5)

writeShareEntry = (name, files) ->
  new Promise (resolve, reject) ->
    req = indexedDB.open SHARE_DB_NAME, SHARE_DB_VERSION
    req.onupgradeneeded = (e) ->
      d = e.target.result
      unless d.objectStoreNames.contains 'files'
        d.createObjectStore 'files', { keyPath: 'id' }
      unless d.objectStoreNames.contains 'positions'
        d.createObjectStore 'positions', { keyPath: 'fileId' }
    req.onerror = -> reject req.error
    req.onsuccess = ->
      d = req.result
      id = generateShareId()
      tx = d.transaction 'files', 'readwrite'
      tx.objectStore('files').put { id, name, files, addedAt: Date.now(), shareToken: true }
      tx.oncomplete = ->
        d.close()
        resolve id
      tx.onerror = -> reject tx.error

# Nom du fichier : Chrome transmet normalement File.name ; si le nom est perdu
# (« blob »), on se rabat sur le titre du partage puis sur un nom générique.
shareFileName = (file, fallback) ->
  name = file?.name
  unless name and name isnt 'blob'
    name = fallback or "partage-#{Date.now()}"
    ext = MIME_EXTENSIONS[file?.type]
    name += ext if ext and not /\.\w+$/.test name
  name.replace /[\/\\]/g, '_'

baseShareName = (name) -> name.replace SHARE_EXT_RE, ''

shareEntryName = (files, title) ->
  return baseShareName(files[0].name) if files.length is 1
  return title if title
  prefix = baseShareName files[0].name
  for f in files[1..]
    other = baseShareName f.name
    i = 0
    i++ while i < prefix.length and i < other.length and prefix[i] is other[i]
    prefix = prefix[0...i]
  prefix = prefix.replace /[\s\-_.]+$/, ''
  prefix or 'Partage'

htmlResponse = (status, message) ->
  escaped = String(message).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  body = "<!doctype html><meta charset=\"utf-8\"><title>Sharing failed</title>" +
    "<h1>Sharing failed</h1><p>#{escaped}</p><p>Go back to Cantus and use “Open a file”.</p>"
  new Response body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }

# Réception d'un partage : accepte tous les fichiers (l'application décide
# ensuite, via isCompatibleFile / la conversion), les stocke, puis redirige.
handleShare = (request) ->
  try
    form = await request.formData()
    candidates = form.getAll('file').concat form.getAll('files')
    blobs = (item for item in candidates when item and item.arrayBuffer and item.size > 0)
    unless blobs.length
      return htmlResponse 400, "No file was received."

    title = String(form.get('title') or form.get('text') or '').trim()
    files = []
    for blob in blobs
      name = shareFileName blob, (title if blobs.length is 1)
      data = await blob.arrayBuffer()
      files.push { name, data }

    entryName = shareEntryName files, title
    id = await writeShareEntry entryName, files
    console.log "SW: partage stocké '#{entryName}' (#{files.length} fichier(s), id: #{id})"
    # 303 : le navigateur repasse en GET sur l'application ; le jeton est
    # consommé puis retiré de l'URL par `src/app/integration.coffee`.
    new Response null, { status: 303, headers: { Location: "./?shared=#{encodeURIComponent id}" } }
  catch err
    console.error 'SW: échec du partage', err
    htmlResponse 500, "The shared file could not be saved: #{err?.message or err}"

# Check if it's a static asset (pathname only)
isStaticAsset = (urlOrPath) ->
  path = if urlOrPath.startsWith('/') then urlOrPath else new URL(urlOrPath, 'http://x').pathname
  STATIC_ASSETS.some((asset) -> path is asset or path is asset + '/') or
         path.includes('/verovio') or
         path.includes('/scoretk/') or
         path.includes('/icons/') or
         path.endsWith('.js') or
         path.endsWith('.css') or
         path.endsWith('.wasm') or
         path.includes('/samples/') or
         path.endsWith('.ogg') or
         path.endsWith('.png') or
         path.endsWith('.ico') or
         path.endsWith('.svg')

# Check if it's a navigation request
isNavigationRequest = (request) ->
  request.mode is 'navigate' or
         (request.method is 'GET' and (request.headers.get('accept') or '').includes('text/html'))

# Cache First : sert le cache, sinon le réseau
cacheFirst = (request) ->
  cache = await caches.open STATIC_CACHE
  cached = await cache.match request
  if cached
    return cached

  response = await fetch request
  if response.ok
    await cache.put request, response.clone()
  response

# Navigation : on sert index.html depuis STATIC_CACHE, sans attendre le réseau.
# La page est précachée à l'installation et les mises à jour passent par un
# nouveau service worker (SKIP_WAITING proposé par demarrage.coffee) : interroger
# le réseau d'abord ne ferait que retarder l'ouverture en cas de lie-fi, et
# risquerait de mélanger un index.html neuf avec des .js encore anciens.
# Les paramètres de l'URL (?file=…, ?shared=…) restent ceux du navigateur :
# integration.coffee les lit dans window.location.search, indépendamment de la
# réponse servie ici.
navigationFromCache = (request) ->
  cache = await caches.open STATIC_CACHE
  # Même Request qu'à l'installation : résolue relativement à l'emplacement du
  # service worker, donc correcte sous GitHub Pages (/cantus/) comme en racine.
  cached = await cache.match new Request('./index.html', cache: 'reload')
  return cached if cached

  # Premier lancement : rien en cache, on va au réseau.
  fetch request

# Stale While Revalidate for dynamic resources
staleWhileRevalidate = (request) ->
  cache = await caches.open DYNAMIC_CACHE
  cached = await cache.match request

  # Always try to update
  fetchPromise = fetch(request).then (response) ->
    if response.ok
      responseClone = response.clone()
      await cache.put request, responseClone
    return response
  .catch (error) ->
    console.error 'SW: Background update failed', request.url, error

  # Return cache if available, otherwise wait for network
  return cached or fetchPromise

# Listen for messages from clients
self.addEventListener 'message', (event) ->
  { type } = event.data

  switch type
    when 'SKIP_WAITING'
      self.skipWaiting()

    when 'GET_VERSION'
      event.ports[0].postMessage {
        version: VERSION
        timestamp: Date.now()
      }
