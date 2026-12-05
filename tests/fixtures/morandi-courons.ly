\version "2.22.2"

\header {
  title = "Courons à la fête"
  composer = "R. P. Morandi"
  piece = "510"
  % Supprimer le pied de page par défaut
  tagline = ##f
}


#(set-global-staff-size 20)
\paper {
  #(set-paper-size "a4")
}

\layout {
  \context {
    \Voice
    \consists "Melody_engraver"
    \override Stem.neutral-direction = #'()
  }
}

global = {
  \key c \major
  \time 3/4
  \tempo 4 = 150
  \autoBeamOff
}

soprano = \fixed c'' {
  \global
  % En avant la musique.
  \partial 4
  g,4 | c4 c e c c g, d d f d2 \breathe
  c4 | b,4 b, d b, b, g, g g b, c2 \bar "||"
  
  \repeat segno 2 {
    g,4\f | e4 e e f d g, d d d e2 \breathe g,4 | c4 c b, a, a, a, b, b, b, c2 \bar "||"
    \volta 2 \fine
    \volta 1 {
      r4\p | e2 g8 f e2 r4 f2 a8 f f2
      r4 | g2 f8 e d2 b,8 c d4 d g8 f e2
    }
  } \bar "|."
}

alto = \fixed c' {
  \global
  % En avant la musique.
  g4 | g e g g g g g a g g2
  a4 | g g g a g d g g g8[ f] e2
  
  \repeat segno 2 {
    g4 | g g e8[ f] g4 g d8[ e] f4 f e8[ f] g2 g4 | g g f f f d8[ e] f4 e f e2
    \volta 2 \fine
    \volta 1 {
      r4 | g2 4 2 r4 b2 4 2
      r4 | g2 4 2 4 b4 b c'8 d' g2
    }
  }
}

tenor = \fixed c' {
  \global
  % En avant la musique.
  g,4 | g, c c8[ d] e4 e f f f d8[ c] b,2
  d4 | d d b,8[ c] d4 d b, b, b, c8[ d] c2
  
  \repeat segno 2 {
    r4 | c2 4 d2 4 b,2 4 c2 g8[ f] | e4 e e8[ d] c4 c c d d d c2
    \volta 2 \fine
    \volta 1 {
      g,4\f | c c e c c g, d d f d2
      c4 | b, b, d b, b, g, g g b, c2
    }
  }
}

bass = \fixed c {
  \global
  % En avant la musique.
  g8[ f] | e4 c c c' c' d'8[ c'] b4 b b8[ a] g2
  f8[ fis] | g4 g g g g b8[ a] g4 g g <c g>2
  
  \repeat segno 2 {
    r4 | c'2. b g c2 r4 | c2. f d2 g4 <c g> 2
    \volta 2 \fine
    \volta 1 \transpose c c' {
      g,4 | c c e c c g, d d f d2
      c4 | b, b, d b, b, g, g g b, c2
    }
  }
}


coupletI = \lyricmode {
  \set stanza = "1."
  % Ajouter ici des paroles.
  Cou -- rons à la fê -- te, ne dif -- fé -- rons pas_;
  Que cha -- cun s'ap -- prê -- te à sui -- vre mes pas.
}

coupletII = \lyricmode {
  \set stanza = "2."
  Quit -- tons nos hou -- let -- tes, lais -- sons nos trou -- peaux,
  Pre -- nons nos mu -- set -- tes et nos cha -- lu -- meaux.
}

coupletIII = \lyricmode {
  \set stanza = "3."
  Cet en -- fant ai -- ma -- ble et plein de dou -- ceur
  De -- mande en par -- ta -- ge l'a -- mour de nos cœurs.
}

refrain = \lyricmode {
  \set stanza = "R."
  % Ajouter ici des paroles.
  Ber -- gers et ber -- gè -- res, re -- dou -- blez vos pas,
  Il nous vient sur ter -- re un Dieu, Roi des rois.
}

lalala = \lyricmode {
  La la la la, la la la la,
  La la la la, la la la la la la la.
}

sopranoVerseOne = \lyricmode {
  \coupletI
  \refrain
  \lalala
}

sopranoVerseTwo = \lyricmode {
  \coupletIII  
}

altoVerseOne = \lyricmode {}
altoVerseTwo = \lyricmode {}

tenorVerseOne = \lyricmode {
  \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1
  \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1 \skip1
  La la la la la la la,
  Il nous vient sur ter -- re un Dieu, Roi des rois.
  \coupletII
}

tenorVerseTwo = \lyricmode {
}

bassVerseOne = \lyricmode {
  \coupletI
  La la la la,
  La la la la la
}

bassVerseTwo = \lyricmode {
  \coupletIII
}

pianoReduction = \new PianoStaff \with {
  fontSize = #-1
  \override StaffSymbol.staff-space = #(magstep -1)
} <<
  \new Staff \with {
    \consists "Mark_engraver"
    \consists "Metronome_mark_engraver"
    \remove "Staff_performer"
  } {
    #(set-accidental-style 'piano)
    <<
      \soprano \\
      \alto
    >>
  }
  \new Staff \with {
    \remove "Staff_performer"
  } {
    \clef bass
    #(set-accidental-style 'piano)
    <<
      \tenor \\
      \bass
    >>
  }
>>

rehearsalMidi = #
(define-music-function
 (parser location name midiInstrument lyrics) (string? string? ly:music?)
 #{ \transpose g e
   \unfoldRepeats <<
     \new Staff = "soprano" \new Voice = "soprano" { \soprano }
     \new Staff = "alto" \new Voice = "alto" { \alto }
     \new Staff = "tenor" \new Voice = "tenor" { \tenor }
     \new Staff = "bass" \new Voice = "bass" { \bass }
     \context Staff = $name {
       \set Score.midiMinimumVolume = #0.5
       \set Score.midiMaximumVolume = #0.5
       \set Staff.midiMinimumVolume = #0.8
       \set Staff.midiMaximumVolume = #1.0
       \set Staff.midiInstrument = $midiInstrument
     }
     \new Lyrics \with {
       alignBelowContext = $name
     } \lyricsto $name $lyrics
   >>
 #})

musique = { \transpose g e
  <<
    \new ChoirStaff <<
      \new Staff = "sa" \with {
        midiInstrument = "ocarina"
      } <<
        \new Voice = "soprano" { \voiceOne \soprano }
        \new Voice = "alto" { \voiceTwo \alto }
      >>
      \new Lyrics \lyricsto "soprano" \sopranoVerseOne
      \new Lyrics \lyricsto "alto" \altoVerseOne
      \new Lyrics \lyricsto "soprano" \sopranoVerseTwo
      \new Lyrics \lyricsto "alto" \altoVerseTwo
      \new Staff = "tb" \with {
        midiInstrument = "bassoon"
      } <<
        \clef bass
        \new Voice = "tenor" { \voiceOne \tenor }
        \new Voice = "bass" { \voiceTwo \bass }
      >>
      \new Lyrics \with {
        alignAboveContext = "tb"
        \override VerticalAxisGroup.staff-affinity = #DOWN
      } \lyricsto "tenor" \tenorVerseOne
      \new Lyrics \with {
        alignAboveContext = "tb"
        \override VerticalAxisGroup.staff-affinity = #DOWN
      } \lyricsto "tenor" \tenorVerseTwo
      \new Lyrics \lyricsto "bass" \bassVerseOne
      \new Lyrics \lyricsto "bass" \bassVerseTwo
    >>
  >>
}

\score { 
  \musique
    %\pianoReduction
  \layout { }
}

\score {
  \unfoldRepeats \musique
  \midi { }
}

% Fichiers MIDI pour répétitions :
\book {
  \bookOutputSuffix "soprano"
  \score {
    \rehearsalMidi "soprano" "soprano sax" \sopranoVerseOne
    \midi { }
  }
}

\book {
  \bookOutputSuffix "alto"
  \score {
    \rehearsalMidi "alto" "soprano sax" \altoVerseOne
    \midi { }
  }
}

\book {
  \bookOutputSuffix "tenor"
  \score {
    \rehearsalMidi "tenor" "tenor sax" \tenorVerseOne
    \midi { }
  }
}

\book {
  \bookOutputSuffix "bass"
  \score {
    \rehearsalMidi "bass" "tenor sax" \bassVerseOne
    \midi { }
  }
}

