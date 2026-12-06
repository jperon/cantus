\version "2.22.2"
\header { title = "Encantada" }
upper = \relative a' { \numericTimeSignature\time 4/4 \key c \major c'4 d' e' f' }
lower = \relative a' { \numericTimeSignature\time 4/4 \key c \major c4 d e f }
piano = \new PianoStaff <<
    \new Staff <<
        \clef "treble"
        \context Staff <<
            \context Voice = "upper" { \upper }
        >>
    >>
    \new Staff <<
        \clef "bass"
        \context Staff <<
            \context Voice = "lower" { \lower }
        >>
    >>
>>
\book {
    \header { bookOutputSuffix = "piano" }
    \score { \transpose a g \piano \layout { indent = #0 } }
    \score { \transpose a g \unfoldRepeats \piano \midi { \tempo 4 = 70 } }
}
\book {
    \header { bookOutputSuffix = "chords" }
    \score {
        <<
            \new ChordNames { c1 }
            \new Staff << \context Staff << \context Voice = "upper" { \upper } >> >>
        >>
        \layout { }
    }
    \score {
        \unfoldRepeats
        <<
            \new ChordNames { c1 }
            \new Staff << \context Staff << \context Voice = "upper" { \upper } >> >>
        >>
        \midi { }
    }
}
