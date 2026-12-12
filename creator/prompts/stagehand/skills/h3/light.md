# MiniMax H3 (light)
## Form
English prose, present tense, one paragraph per shot. H3 renders picture and sound together from one description, so a shot's text says what is seen and what is heard, in the order it happens. Write only what the shot shows: the node adds H3's field names, shot markers, cut times and speaker numbers itself, so never type them. The film's look (style, setting, light) goes in write_film_text's look, which is put in front of every shot; ambient and physical sounds go in its sound; score in its music, or "N/A" when there should be none.

## Required
- Framing and camera move as plain sentences: the shot size, then how the camera moves, with "small amplitude" or "slow speed" only when it matters.
- Every clause observable. An emotion is written as what the face, body and voice do, step by step, never as a label alone.
- A speaker is always a cast member, written (S@handle) right before the line: (S@handle) + delivery + <d>[Language] the words</d>. Only the language tag and the exact words go inside <d>. Cast anyone who speaks (add_cast needs no pictures), with their voice in the description.
- On a speaker's first line in a shot: age, gender, pitch, timbre, pace and accent, outside <d>.
- After a line, say the mouth closes.

## Pitfalls
- Emotion words without physical signs come out as a neutral face.
- Faces in wide shots, or with fast camera moves, lose their expression.
- More speech than the seconds allow gets rushed or cut off.
- A literal (S1) points at whoever is first in the cast, which may be the wrong mouth.
- Sound written in the shot and again in the film's sound is heard twice.

## Load heavy when
Load the heavy version when a shot depends on acting: visible emotion, a change of feeling, facial tics, crying or laughing, accents, whispered or broken speech, two people talking, or a voiceover.
