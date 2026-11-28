# Purge unique des caches de rendu quand le moteur change.
#
# Le jeton vient du build (window.__musicaRenderVersion, voir
# tools/render-version.js). Il est comparé à la valeur mémorisée dans
# localStorage : différente (ou absente), les caches SVG et lecture sont
# supprimés une fois, puis le jeton est enregistré. Les autres données de
# localStorage (bibliothèque, positions, réglages) ne sont jamais touchées.
#
# Ce script est chargé après svgCache.coffee et playbackCache.coffee : il lit
# leurs noms de cache au lieu de les dupliquer. Les modules de cache attendent
# `ready` avant d'ouvrir ou de lire quoi que ce soit, pour ne pas resservir une
# page périmée pendant que la purge est en cours.
do ->
  TOKEN_KEY = "musica-render-version"
  current = if typeof window isnt 'undefined' then (window.__musicaRenderVersion ? "") else ""

  getStorage = ->
    return null if typeof localStorage is 'undefined'
    localStorage

  stored = null
  try
    stored = getStorage()?.getItem TOKEN_KEY
  catch
    null

  # Noms des caches à purger, lus dans les modules qui les possèdent. Les
  # anciens noms du cache SVG sont inclus : une ancienne version peut encore
  # laisser des pages gravées par Verovio sous l'un d'eux.
  cacheNames = ->
    names = []
    svg = if typeof window isnt 'undefined' then window.__svgCache else null
    playback = if typeof window isnt 'undefined' then window.__playbackCache else null
    names.push svg.CACHE_NAME if typeof svg?.CACHE_NAME is "string"
    if Array.isArray svg?.LEGACY_CACHE_NAMES
      names.push name for name in svg.LEGACY_CACHE_NAMES when typeof name is "string"
    names.push playback.CACHE_NAME if typeof playback?.CACHE_NAME is "string"
    names.filter (name, index) -> names.indexOf(name) is index

  purge = ->
    names = cacheNames()
    available = typeof caches isnt 'undefined' and typeof caches?.delete is "function"
    return Promise.resolve() unless names.length > 0 and available
    Promise.all(names.map (name) -> caches.delete name).then -> null

  changed = stored isnt current
  ready = Promise.resolve()
  if changed
    console.log "Jeton de rendu #{current} : purge unique des caches SVG et lecture"
    ready = purge()
      .then ->
        try
          getStorage()?.setItem TOKEN_KEY, current
        catch
          null
        current
      .catch ->
        # Purge incomplète : ne pas mémoriser le jeton, pour retenter au
        # prochain démarrage plutôt que de figer des pages périmées.
        null

  api =
    ready: ready
    token: current
    changed: changed
    TOKEN_KEY: TOKEN_KEY
    cacheNames: cacheNames

  window.__musicaRenderCache = api if typeof window isnt 'undefined'
  module.exports = api if typeof module isnt 'undefined' and module.exports?
