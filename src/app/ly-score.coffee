# Choix d'un `\score` LilyPond quand un fichier en contient plusieurs.
#
# scoretk lit par défaut le candidat gravé qu'il recommande (les `\score`
# `\midi` seuls sont écartés) ; `lyScores()` expose la liste complète et
# l'option `lyScore` permet de lire un autre candidat. Cantus demande à
# l'utilisateur avant le premier chargement, mémorise le choix par entrée de la
# bibliothèque (localStorage, comme les autres réglages de partition) et passe
# cet index à TOUTES les lectures de la source : conversion MusicXML/MEI pour
# Verovio, gravure scoretk et MIDI/timeline de la lecture audio.
#
# Les indices sont ceux de `lyScores` : stables dans l'ordre du fichier, y
# compris les candidats MIDI-seuls filtrés hors du dialogue.

# Lecture/écriture du réglage. Une seule clé par entrée, contenant un objet
# {nom de source -> index} : un dossier peut réunir plusieurs fichiers .ly et
# le choix de l'un ne doit pas écraser celui de l'autre.
loadLyScoreChoices = ->
  lyScoreChoices = {}
  return unless currentFileId
  try
    saved = localStorage.getItem "musica-ly-score-#{currentFileId}"
    data = if saved then JSON.parse saved else {}
    for own name, value of data when typeof value is 'number' and isFinite(value) and value >= 0 and Math.floor(value) is value
      lyScoreChoices[name] = value
  catch
    # localStorage indisponible (file:// sur certains navigateurs)

saveLyScoreChoices = ->
  return unless currentFileId
  try
    key = "musica-ly-score-#{currentFileId}"
    if Object.keys(lyScoreChoices).length is 0
      localStorage.removeItem key
    else
      localStorage.setItem key, JSON.stringify(lyScoreChoices)
  catch
    # localStorage indisponible (file:// sur certains navigateurs)

estSourceLilypond = (source) ->
  name = String source?.name or ""
  from = source?.from ? window.__musicaFormats?.scoretkFrom? name
  from is 'ly' or from is 'lilypond'

# Index mémorisé pour une source, ou null pour suivre la recommandation.
lyScorePourSource = (source) ->
  name = String source?.name or ""
  return null unless name and estSourceLilypond source
  value = lyScoreChoices[name]
  return null unless typeof value is 'number' and isFinite(value) and value >= 0 and Math.floor(value) is value
  value

# Candidats gravables d'une liste scoretk, avec la recommandation ramenée à
# l'un d'eux (le lecteur ne recommande jamais un \midi seul, mais une source
# sans \layout explicite peut être recommandée sans l'être dans la liste filtrée).
lyScoreGravables = (list) ->
  scores = (score for score in (list?.scores ? []) when not score.midiOnly)
  {scores, recommended: list?.recommended}

lyScoreRecommande = (gravables) ->
  recommended = gravables.recommended
  for score in gravables.scores when score.index is recommended
    return recommended
  gravables.scores[0]?.index ? null

# Demande au worker la liste des \score : opération pure sur les octets, sans
# modifier l'état de lecture. Le gestionnaire de réponse vit dans etat.coffee,
# avec les autres demandes scoretk.
lyScoresForSource = (source) ->
  new Promise (resolve, reject) ->
    unless worker?
      reject new Error "worker indisponible pour lire les candidats LilyPond"
      return
    id = ++lyScoresRequestId
    pendingLyScores.set id, {resolve, reject}
    buffer = octetsSource(source).buffer
    message = {
      type: "lyScores"
      id
      bytes: buffer
      name: String source?.name or ""
      from: window.__musicaFormats?.scoretkFrom? source.name
    }
    message.includes = source.includes if source.includes?
    worker.postMessage message, [buffer]

# Libellé lisible d'un candidat : titre ou morceau, livre, nombre de portées,
# types de groupes puis drapeaux. Tout est traduit ; aucun nom technique n'est
# écrit en dur dans l'interface.
lyScoreLabel = (score) ->
  parts = []
  title = String(score.title or score.piece or "").trim()
  parts.push title if title
  parts.push if score.book? then t('lyScore.book', {index: score.book + 1}) else t('lyScore.noBook')
  parts.push t('lyScore.staves', {count: score.staves})
  groups = (score.groupTypes ? []).join ", "
  parts.push t('lyScore.groups', {groups}) if groups.trim()
  flags = []
  flags.push t('lyScore.flagLayout') if score.layout
  flags.push t('lyScore.flagMidiOnly') if score.midiOnly
  flags.push t('lyScore.flagUnfoldRepeats') if score.unfoldRepeats
  flags.push t('lyScore.flagTranspose') if score.transpose
  parts.push "(#{flags.join ' · '})" if flags.length
  parts.join ' · '

lyScoreDialogResolve = null

# Masque le dialogue et résout une éventuelle attente (annulation). Appelé
# aussi quand un nouveau chargement remplace celui qui avait posé la question.
hideLyScoreDialog = ->
  overlay = $("ly-score-overlay")
  overlay?.classList.add "hidden"
  resolve = lyScoreDialogResolve
  lyScoreDialogResolve = null
  resolve? null

showLyScoreDialog = (scores, selected) ->
  new Promise (resolve) ->
    overlay = $("ly-score-overlay")
    list = $("ly-score-list")
    unless overlay? and list?
      resolve null
      return
    hideLyScoreDialog()
    lyScoreDialogResolve = resolve
    list.innerHTML = ""
    firstInput = null
    for score in scores
      do (score) ->
        option = document.createElement "label"
        option.className = "ly-score-option"
        input = document.createElement "input"
        input.type = "radio"
        input.name = "ly-score-choice"
        input.value = String score.index
        input.checked = score.index is selected
        text = document.createElement "span"
        text.className = "ly-score-option-text"
        text.textContent = lyScoreLabel score
        option.appendChild input
        option.appendChild text
        if score.recommended
          badge = document.createElement "span"
          badge.className = "ly-score-badge"
          badge.textContent = t 'lyScore.recommended'
          option.appendChild badge
        list.appendChild option
        firstInput = input unless firstInput?
    overlay.classList.remove "hidden"
    (firstInput ? $("ly-score-confirm"))?.focus()

confirmLyScoreDialog = ->
  checked = $("ly-score-list")?.querySelector "input[name=ly-score-choice]:checked"
  return unless checked
  resolve = lyScoreDialogResolve
  lyScoreDialogResolve = null
  $("ly-score-overlay")?.classList.add "hidden"
  index = parseInt checked.value, 10
  resolve? if isFinite(index) then index else null

# Le menu n'apparaît que si le fichier chargé a réellement plusieurs candidats
# gravables : proposer un choix unique n'aurait aucun sens.
updateLyScoreMenuItem = ->
  button = $("menu-ly-score")
  return unless button
  multiple = false
  for own name, list of lyScoreLists
    if lyScoreGravables(list).scores.length > 1
      multiple = true
      break
  visible = !!fileLoaded and multiple
  button.classList.toggle "hidden", not visible
  button.hidden = not visible

setupLyScore = ->
  $("ly-score-confirm")?.addEventListener "click", confirmLyScoreDialog
  $("ly-score-cancel")?.addEventListener "click", -> hideLyScoreDialog()
  $("ly-score-overlay")?.addEventListener "click", (e) ->
    hideLyScoreDialog() if e.target is $("ly-score-overlay")
  document.addEventListener "keydown", (e) ->
    return unless e.key is "Escape"
    hideLyScoreDialog() unless $("ly-score-overlay")?.classList.contains "hidden"
  $("menu-ly-score")?.addEventListener "click", ->
    closeCommandMenu()
    rechoisirLyScore()

# Avant le premier chargement : interroger scoretk pour chaque source
# LilyPond, mémoriser les listes pour le menu et ne poser la question que pour
# les fichiers qui offrent plusieurs partitions gravables et n'ont pas encore
# de choix. Le chargement attend toutes les réponses (et les dialogues).
preparerChoixLyScore = (startPage) ->
  token = ++lyScoreDialogToken
  hideLyScoreDialog()
  lyScoreLists = {}
  loadLyScoreChoices()
  chain = Promise.resolve()
  for source in (currentSources ? [])
    continue unless estSourceLilypond source
    do (source) ->
      chain = chain.then ->
        return unless token is lyScoreDialogToken and currentSources?.includes source
        lyScoresForSource(source).then (list) ->
          return unless token is lyScoreDialogToken
          lyScoreLists[String source.name] = list
          gravables = lyScoreGravables list
          return if gravables.scores.length <= 1
          return if lyScorePourSource(source)?
          recommended = lyScoreRecommande gravables
          showLyScoreDialog(gravables.scores, recommended).then (choice) ->
            return unless token is lyScoreDialogToken and choice?
            lyScoreChoices[String source.name] = choice
            saveLyScoreChoices()
  chain
    .then ->
      return unless token is lyScoreDialogToken
      updateLyScoreMenuItem()
      startLoad startPage
    .catch (err) ->
      console.warn "Candidats LilyPond indisponibles : #{err?.message or err}"
      return unless token is lyScoreDialogToken
      updateLyScoreMenuItem()
      startLoad startPage

# Rechoix depuis le menu : repart de la partition affichée (ou de la première
# source LilyPond) et recharge complètement, puisque la source, le MEI, le MIDI
# et la pagination dépendent du \score lu.
rechoisirLyScore = ->
  active = mouvementAffiche?()
  source = currentSources?[active?.sourceIndex]
  unless estSourceLilypond source
    source = (item for item in (currentSources ? []) when estSourceLilypond(item))[0]
  return unless source
  name = String source.name
  ouvrirRechoix = (list) ->
    lyScoreLists[name] = list
    gravables = lyScoreGravables list
    return if gravables.scores.length <= 1
    current = lyScorePourSource(source) ? lyScoreRecommande(gravables)
    showLyScoreDialog(gravables.scores, current).then (choice) ->
      return unless choice?
      lyScoreChoices[name] = choice
      saveLyScoreChoices()
      sourceCache.clear()
      startLoad 1, false
  if lyScoreLists[name]?
    ouvrirRechoix lyScoreLists[name]
  else
    lyScoresForSource(source).then ouvrirRechoix
      .catch (err) -> showError t("errors.lyScores", {error: err?.message or err})
