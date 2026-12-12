# MiniMax H3 (light)
## Form
English prose, present tense, one paragraph per shot. H3 renders picture and sound together from one description, so a shot's text says what is seen and heard, in the order it happens. Write only what the shot shows: the node adds H3's field names, shot markers, cut times and speaker numbers itself, so never type them. The film's look (style, setting, light) goes in write_film_text's look, which is put in front of every shot; ambient and physical sounds go in its sound; score in its music, or "N/A" for none.

## Required
- Framing and camera move as plain sentences. Faces that must act need a medium close-up or closer, a still or slowly moving camera, and soft light.
- Every clause observable. A feeling is written as what the face, body and voice do, in time order: one main change per moment, with one or two small details, rising and fading gradually.
- Every visible face gets a little living motion: blinks, small eye shifts, breathing, a swallow, matched to what the person is doing.
- A speaker is always a cast member, written (S@handle) right before the line: (S@handle) + delivery + <d>[Language] the words</d>. Only the language tag and the exact words go inside <d>. Cast anyone who speaks (add_cast needs no pictures), with voice and accent in the description.
- After a line, the mouth closes.

## Pitfalls
- Emotion words without physical signs give a neutral face.
- "Still", "motionless", "composed" or "frozen" on a person give a statue.
- Several expressions at once blur into a mask; a head turn during a facial change distorts the face.
- Expressions that switch on and off instantly look posed.
- More speech than the seconds allow gets rushed or cut off.
- A literal (S1) can move the wrong mouth.

## Load heavy when
Load the heavy version when a shot depends on a face or a voice: emotion or a change of feeling, close-ups, listening, crying or laughing, accents, whispered or broken speech, conversations, or a voiceover.
