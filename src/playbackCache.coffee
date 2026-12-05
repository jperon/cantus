# Cache persistant des données de lecture (MIDI + syncMarks), compressé.
# Même modèle que svgCache.coffee : Cache API + gzip, mais dans un cache
# DISTINCT pour pouvoir le purger et le préserver indépendamment des SVG.
#
# La clé inclut tout ce qui change la géométrie du rendu Verovio : fichier,
# mouvement, largeur, hauteur, échelle et variante (voix masquées/tailles et
# mode de reprise). Un zoom, une rotation, un redimensionnement, un masquage
# ou « Dérouler les reprises » produit donc une autre clé : les données des
# modes déroulé et linéaire ne se mélangent jamais.
#
# v3 : la forme des données change (segments/linearRepeats) et la variante
# porte le mode de reprise. Bumper le cache garantit qu'aucune entrée v2
# (sans ces champs, toujours déroulée) ne soit resservie après la mise à jour.
# v4 : les données portent le tempo initial du fichier (fileTempoBpm,
# fileTempoExplicit). Une entrée v3 n'a pas ces champs et ferait retomber le
# défaut du réglage sur 80 sans savoir si le fichier a un tempo : elle n'est
# jamais resservie.
# v5 : fileTempoBpm est exprimé dans l'unité de battue du fichier
# (fileTempoUnit) et non plus en noires/minute. Une entrée v4 interpréterait
# l'ancienne valeur dans la mauvaise unité : elle n'est jamais resservie. Le
# cache SVG n'est pas concerné.
# v6 : masquer une voix peut laisser un <part-group> vide, que Verovio rend
# sans timemap ; les marqueurs de cette variante étaient alors vides. Ces
# entrées v5 ne doivent jamais être resservies après la correction.
# v7 : les segments sont calés sur le temps absolu de la source et les données
# portent offsetMs/sourceDurationMs. Une entrée v6 d'un mouvement autre que le
# premier jouerait les notes du début du fichier : elle n'est jamais resservie.
# v8 : en mode horizontal, la pagination impose un système par page ; les
# marqueurs de synchronisation (numéros de page) d'une entrée v7 visaient
# l'ancienne pagination et le suivi sauterait sur la mauvaise page.
# v9 : la lecture en notation carrée porte les notes de la source (noteMarks)
# pour suivre et surligner la note jouée. Une entrée v8 n'a pas ces marqueurs
# et ne doit jamais être resservie.
# v10 : les marqueurs dépendent du moteur de rendu (scoretk par défaut). Une
# entrée v9 calculée pour Verovio visait une autre pagination et d'autres ids.
# v11 : la timeline scoretk vient de la source d'origine gravée, et non du
# MusicXML converti. Les ids de note d'une entrée v10 ne sont pas ceux du SVG.
# v12 : les mouvements et les voix masquées sont gravés depuis la source
# (measureRange/excludeParts) ; une entrée v11 de ces variantes venait de la
# représentation découpée, avec une autre timeline.

# IIFE : les modules inline partagent la portée globale. Sans cela, `cache`,
# `get`, `set`… écraseraient ceux de svgCache.coffee (même page, scripts inline).
do ->
  CACHE_NAME = "musica-playback-cache-v12"
  MAX_STORAGE_BYTES = 50 * 1024 * 1024  # 50 MB

  cache = null

  # Même discipline que svgCache.coffee : ne pas rouvrir le cache avant que
  # renderVersion.coffee ait fini de purger les données de l'ancien moteur.
  renderCacheReady = ->
    api = if typeof window isnt 'undefined' then window.__musicaRenderCache else null
    return Promise.resolve() unless api?.ready?.then
    api.ready

  getCache = ->
    return Promise.resolve(cache) if cache
    renderCacheReady().then ->
      caches.open(CACHE_NAME).then (c) ->
        cache = c
        c

  compress = (str) ->
    new Response(new Blob([str]).stream().pipeThrough(new CompressionStream("gzip"))).blob()

  decompress = (blob) ->
    new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text()

  makeKey = (fileId, movementId, width, height, scale, variant) ->
    file = encodeURIComponent(String(fileId ? ""))
    move = encodeURIComponent(String(movementId ? ""))
    geo = "#{Math.round(width ? 0)}x#{Math.round(height ? 0)}@#{Number(scale ? 0)}"
    "http://cache.local/playback/#{file}/#{move}/#{geo}/#{encodeURIComponent(variant or '')}"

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

  set = (fileId, movementId, data, width, height, scale, variant) ->
    return Promise.resolve() unless fileId? and movementId? and data?.midi
    try
      json = JSON.stringify data
    catch
      return Promise.resolve()
    getCache().then (c) ->
      compress(json).then (blob) ->
        return if blob.size > MAX_STORAGE_BYTES
        c.put(new Request(makeKey(fileId, movementId, width, height, scale, variant), method: "GET"), new Response(blob))
        .then -> trim c

  get = (fileId, movementId, width, height, scale, variant) ->
    return Promise.resolve(null) unless fileId? and movementId?
    getCache().then (c) ->
      c.match(new Request(makeKey(fileId, movementId, width, height, scale, variant))).then (response) ->
        return null unless response
        response.blob().then(decompress).then (text) ->
          try
            data = JSON.parse text
            return null unless data? and typeof data is "object" and data.midi
            data
          catch
            null

  clearAll = ->
    caches.delete(CACHE_NAME).then ->
      cache = null

  api =
    get: get
    set: set
    clearAll: clearAll
    makeKey: makeKey
    CACHE_NAME: CACHE_NAME
    MAX_STORAGE_BYTES: MAX_STORAGE_BYTES

  window.__playbackCache = api if typeof window isnt 'undefined'
  module.exports = api if typeof module isnt 'undefined' and module.exports?
