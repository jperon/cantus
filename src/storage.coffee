# storage.coffee — IndexedDB persistence for files and reading positions

DB_NAME = "musica"
# lastUsedAt et contentHash sont des champs optionnels des entrées : aucune
# évolution de schéma n'est nécessaire, la version 1 reste compatible.
DB_VERSION = 1
db = null

openDB = ->
  new Promise (resolve, reject) ->
    req = indexedDB.open DB_NAME, DB_VERSION
    req.onupgradeneeded = (e) ->
      d = e.target.result
      unless d.objectStoreNames.contains "files"
        d.createObjectStore "files", { keyPath: "id" }
      unless d.objectStoreNames.contains "positions"
        d.createObjectStore "positions", { keyPath: "fileId" }
    req.onsuccess = ->
      db = req.result
      resolve db
    req.onerror = ->
      reject req.error

ensureDB = ->
  if db then Promise.resolve(db) else openDB()

generateId = ->
  Date.now().toString(36) + Math.random().toString(36).substr(2, 5)

# Les écritures qui lisent avant d'écrire (déduplication, fusion) sont
# sérialisées : deux imports simultanés du même fichier ne peuvent pas créer
# deux entrées en lisant la même bibliothèque avant l'écriture de l'autre.
writeChain = Promise.resolve()
serializeWrites = (operation) ->
  result = writeChain.then operation
  writeChain = result.catch -> undefined
  result

readStore = (name, d) ->
  new Promise (resolve, reject) ->
    req = d.transaction(name, "readonly").objectStore(name).getAll()
    req.onsuccess = -> resolve req.result
    req.onerror = -> reject req.error

# Octets d'une source, quel que soit le type renvoyé par FileReader, le service
# worker ou IndexedDB (ArrayBuffer, Uint8Array, view sur un ArrayBuffer).
normalizeBytes = (data) ->
  if data instanceof Uint8Array
    new Uint8Array data
  else if data?.buffer? and data.byteOffset? and data.byteLength?
    new Uint8Array data.buffer, data.byteOffset, data.byteLength
  else if data?.byteLength?
    new Uint8Array data
  else
    new Uint8Array 0

toHex = (buffer) ->
  (("0" + byte.toString(16)).slice(-2) for byte in new Uint8Array buffer).join ""

# Contenu pris en compte pour l'identité : les octets de tous les fichiers de
# l'entrée, dans leur ordre. Les anciennes entrées {xml} n'ont pas de tableau
# `files` : leur texte est traité comme une source unique.
entryFilesData = (entry) ->
  if entry?.files?.length
    (normalizeBytes source.data for source in entry.files)
  else if entry?.xml?
    [new TextEncoder().encode String(entry.xml)]
  else
    []

# SHA-256 du contenu. Chaque fichier est préfixé par sa longueur : deux jeux
# de fichiers aux frontières différentes mais aux octets concaténés identiques
# ne doivent pas être confondus.
hashFiles = (datas) ->
  total = 0
  total += 8 + data.byteLength for data in datas
  bytes = new Uint8Array total
  view = new DataView bytes.buffer
  offset = 0
  for data in datas
    view.setUint32 offset, Math.floor(data.byteLength / 0x100000000)
    view.setUint32 offset + 4, data.byteLength >>> 0
    offset += 8
    bytes.set data, offset
    offset += data.byteLength
  crypto.subtle.digest("SHA-256", bytes).then toHex

entryHash = (entry) -> hashFiles entryFilesData entry

entryIdentity = (entry) ->
  entryHash(entry).then (hash) -> "#{entry.name}\u0000#{hash}"

# Une suppression différée retire temporairement l'entrée de la bibliothèque :
# la réimporter dans ce laps ne doit pas réutiliser son identifiant.
pendingDeleteIds = ->
  try
    JSON.parse(localStorage.getItem("musica-deletes-pending") or "[]")
  catch
    []

hasHash = (entry) -> typeof entry.contentHash is "string" and entry.contentHash.length > 0

# Deux entrées sont identiques si leur nom ET le SHA-256 de leur contenu
# coïncident. Les fichiers de même nom mais de contenu différent ne le sont pas.
findDuplicate = (entries, name, hash) ->
  candidates = (entry for entry in entries when entry.name is name and entry.id not in pendingDeleteIds())
  Promise.all(candidates.map (entry) ->
    if hasHash entry then Promise.resolve(entry.contentHash) else entryHash entry
  ).then (hashes) ->
    for entry, index in candidates when hashes[index] is hash
      return entry
    null

# Files store
# Une entrée est un fichier seul ou un dossier : files contient le contenu brut
# des sources ({name, data}), sans conversion à l'import. Dans un dossier, les
# fichiers auxiliaires d'un \include gardent `role: "aux"` et les pièces .ly
# portent une table `includes` (chemin relatif -> octets) ; les anciennes
# entrées, sans ces champs, restent lisibles telles quelles. Les anciennes
# entrées {xml} restent lisibles aussi.
# contentHash sert à retrouver une entrée identique sans relire ses octets ;
# lastUsedAt classe la bibliothèque par utilisation la plus récente.
doSaveEntry = (name, files) ->
  timestamp = Date.now()
  hashFiles(entryFilesData({name, files})).then (hash) ->
    ensureDB().then (d) ->
      readStore("files", d)
        .then (entries) -> findDuplicate entries, name, hash
        .then (duplicate) ->
          new Promise (resolve, reject) ->
            tx = d.transaction "files", "readwrite"
            store = tx.objectStore "files"
            if duplicate?
              # Même contenu : on garde l'identifiant (et donc la position et
              # les réglages mémorisés) et on rafraîchit la date d'utilisation.
              id = duplicate.id
              store.put Object.assign {}, duplicate, {contentHash: hash, lastUsedAt: timestamp}
            else
              id = generateId()
              store.put {
                id, name, files
                addedAt: timestamp
                lastUsedAt: timestamp
                contentHash: hash
              }
            tx.oncomplete = -> resolve id
            tx.onerror = -> reject tx.error

saveEntry = (name, files) -> serializeWrites -> doSaveEntry name, files

# Date d'activité d'une entrée : lastUsedAt pour les entrées récentes, addedAt
# pour les anciennes.
lastActivity = (file) ->
  fallback = file.addedAt or 0
  value = file.lastUsedAt ? fallback
  if typeof value is "number" and isFinite value then value else fallback

listFiles = ->
  ensureDB().then (d) ->
    new Promise (resolve, reject) ->
      tx = d.transaction "files", "readonly"
      req = tx.objectStore("files").getAll()
      req.onsuccess = ->
        files = req.result.sort (a, b) ->
          diff = lastActivity(b) - lastActivity(a)
          if diff isnt 0 then diff else (b.addedAt or 0) - (a.addedAt or 0)
        console.log "IndexedDB lecture: liste fichiers (#{files.length} fichiers)"
        resolve files
      req.onerror = -> reject req.error

getFile = (id) ->
  ensureDB().then (d) ->
    new Promise (resolve, reject) ->
      tx = d.transaction "files", "readonly"
      req = tx.objectStore("files").get id
      req.onsuccess = ->
        if req.result
          console.log "IndexedDB lecture: fichier '#{req.result.name}' (id: #{id})"
        resolve req.result
      req.onerror = -> reject req.error

# Marque une partition comme ouverte, sans toucher à son contenu ni à sa date
# d'ajout. Appelé à chaque ouverture depuis la bibliothèque.
touchFile = (id) ->
  ensureDB().then (d) ->
    new Promise (resolve, reject) ->
      touched = false
      tx = d.transaction "files", "readwrite"
      store = tx.objectStore "files"
      req = store.get id
      req.onsuccess = ->
        return unless req.result
        touched = true
        store.put Object.assign {}, req.result, {lastUsedAt: Date.now()}
      tx.oncomplete = -> resolve touched
      tx.onerror = -> reject tx.error

deleteFile = (id) ->
  ensureDB().then (d) ->
    new Promise (resolve, reject) ->
      tx = d.transaction ["files", "positions"], "readwrite"
      tx.objectStore("files").delete id
      tx.objectStore("positions").delete id
      tx.oncomplete = ->
        console.log "IndexedDB suppression: fichier id #{id}"
        resolve()
      tx.onerror = -> reject tx.error

# Vide toute la bibliothèque : partitions et positions de lecture.
clearAll = ->
  ensureDB().then (d) ->
    new Promise (resolve, reject) ->
      tx = d.transaction ["files", "positions"], "readwrite"
      tx.objectStore("files").clear()
      tx.objectStore("positions").clear()
      tx.oncomplete = ->
        console.log "IndexedDB suppression: bibliothèque entière"
        resolve()
      tx.onerror = -> reject tx.error

# Positions store
savePosition = (fileId, page) ->
  ensureDB().then (d) ->
    new Promise (resolve, reject) ->
      tx = d.transaction "positions", "readwrite"
      tx.objectStore("positions").put { fileId, page, savedAt: Date.now() }
      tx.oncomplete = ->
        console.log "IndexedDB écriture: position fichier #{fileId} page #{page}"
        resolve()
      tx.onerror = -> reject tx.error

getPosition = (fileId) ->
  ensureDB().then (d) ->
    new Promise (resolve, reject) ->
      tx = d.transaction "positions", "readonly"
      req = tx.objectStore("positions").get fileId
      req.onsuccess = ->
        page = req.result?.page or 1
        console.log "IndexedDB lecture: position fichier #{fileId} page #{page}"
        resolve page
      req.onerror = -> reject req.error

# Réglages propres à une partition (localStorage, clés suffixées par l'id).
SETTINGS_PREFIXES = [
  "musica-hidden-parts-"
  "musica-tempo-"
  "musica-transpose-visual-"
  "musica-transpose-audio-"
  "musica-notation-"
  "musica-ly-score-"
]

settingsKeysFor = (id) -> ("#{prefix}#{id}" for prefix in SETTINGS_PREFIXES)

readSetting = (key) ->
  try
    localStorage.getItem key
  catch
    null

writeSetting = (key, value) ->
  try
    localStorage.setItem key, value
  catch
    undefined

removeSetting = (key) ->
  try
    localStorage.removeItem key
  catch
    undefined

# Fusion unique au démarrage des entrées déjà dupliquées (imports ou partages
# antérieurs). On garde l'entrée qui porte des données (position mémorisée,
# réglages), en remappant ces données sur son identifiant ; à défaut, la plus
# récemment utilisée. L'opération est idempotente.
doMigrateDuplicates = ->
  ensureDB().then (d) ->
    Promise.all([readStore("files", d), readStore("positions", d)]).then ([entries, positions]) ->
      positionsById = {}
      for position in positions
        positionsById[position.fileId] = position

      byName = {}
      for entry in entries
        # Les entrées temporaires du partage ne sont pas des partitions de la
        # bibliothèque : elles sont consommées et supprimées par la page.
        continue if entry.shareToken is true
        name = String(entry.name or "")
        (byName[name] ?= []).push entry
      # Hacher seulement les groupes où un doublon est possible.
      candidates = (group for own name, group of byName when group.length > 1)

      Promise.all(candidates.map (group) ->
        Promise.all(group.map (entry) ->
          if hasHash entry then Promise.resolve(entry.contentHash) else entryHash entry
        ).then (hashes) -> {group, hashes}
      ).then (groups) ->
        updates = []
        removals = []
        positionWrites = []
        positionDeletes = []
        settingsMoved = 0
        groupsMerged = 0

        score = (entry) ->
          value = if positionsById[entry.id]? then 1 else 0
          value++ for key in settingsKeysFor(entry.id) when readSetting(key)?
          value

        for {group, hashes} in groups
          buckets = {}
          for entry, index in group
            (buckets[hashes[index]] ?= []).push entry
            updates.push Object.assign({}, entry, {contentHash: hashes[index]}) unless hasHash entry

          for own hash, bucket of buckets when bucket.length > 1
            groupsMerged++
            keeper = bucket.slice().sort((a, b) ->
              diff = score(b) - score(a)
              return diff unless diff is 0
              diff = (positionsById[b.id]?.savedAt or 0) - (positionsById[a.id]?.savedAt or 0)
              return diff unless diff is 0
              lastActivity(b) - lastActivity(a)
            )[0]
            for entry in bucket when entry isnt keeper
              removals.push entry.id
              position = positionsById[entry.id]
              if position?
                kept = positionsById[keeper.id]
                unless kept? and (kept.savedAt or 0) >= (position.savedAt or 0)
                  positionWrites.push Object.assign {}, position, {fileId: keeper.id}
                positionDeletes.push entry.id
              for prefix in SETTINGS_PREFIXES
                fromKey = "#{prefix}#{entry.id}"
                toKey = "#{prefix}#{keeper.id}"
                value = readSetting fromKey
                if value? and not readSetting(toKey)?
                  writeSetting toKey, value
                  settingsMoved++
                removeSetting fromKey

        unless updates.length or removals.length or positionWrites.length or positionDeletes.length
          return {merged: 0, removed: 0, positions: 0, settings: 0}

        new Promise (resolve, reject) ->
          tx = d.transaction ["files", "positions"], "readwrite"
          filesStore = tx.objectStore "files"
          positionsStore = tx.objectStore "positions"
          filesStore.put entry for entry in updates
          filesStore.delete id for id in removals
          positionsStore.put position for position in positionWrites
          positionsStore.delete id for id in positionDeletes
          tx.oncomplete = ->
            console.log "IndexedDB fusion: #{groupsMerged} groupe(s), #{removals.length} entrée(s) retirée(s)"
            resolve {
              merged: groupsMerged
              removed: removals.length
              positions: positionWrites.length
              settings: settingsMoved
            }
          tx.onerror = -> reject tx.error

migrateDuplicates = -> serializeWrites doMigrateDuplicates

# Export as global
api = {
  saveEntry
  listFiles
  getFile
  deleteFile
  clearAll
  savePosition
  getPosition
  touchFile
  migrateDuplicates
  # Fonctions pures et crochets pour les tests unitaires (noeud) ; ignorés dans
  # le navigateur, où `module` n'existe pas.
  entryFilesData
  hashFiles
  entryHash
  entryIdentity
  findDuplicate
  lastActivity
}
window.__musicaStorage = api
module.exports = api if typeof module isnt 'undefined' and module?.exports?
