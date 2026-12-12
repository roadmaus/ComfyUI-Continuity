# MiniMax H3 (heavy)

H3 renders picture and sound from one description. It was trained on descriptions where every clause is something visible or audible, in time order. This file is about getting performance out of it: believable emotion, faces, voices, accents and sound.

## 1. What you write and what the node adds

You write:
- each shot's text (add_shot, change_shot): what happens, seen and heard, in order;
- the film's look (write_film_text look): style and medium, setting, light, palette. It is put in front of every shot's text;
- the film's sound (write_film_text sound): becomes overall_soundscape;
- the film's music (write_film_text music): becomes non_diegetic_music.

The node adds the instruction line for start and end frames, the field names, `[Shot n]` markers, the cut time of each later shot, `<Subject N>` for each cast handle, and the speaker numbers. Do not type any of these. A shot that carries its own markers is passed through and checked, which mostly causes errors.

With a cast, the node writes the prompt in H3's reference form: each cast member gets a definition line built from their description and looks. That line is the one place a fact about a person is stated once for the whole generation, so fixed traits belong there, not in every shot.

## 2. Shape of one shot

In this order, as continuous prose:
1. Framing: shot size and angle (close-up, medium close-up, medium, wide, over-the-shoulder).
2. Who is where, by @handle at their first mention, with what they wear or hold if it matters to the action.
3. The performance, as beats in time order (section 3), with the camera move written where it happens.
4. Speech and sounds at the moment they happen (sections 4 and 5).
5. How the shot ends: the held expression, the final position, the mouth closed.

Budget it against the shot's length. A beat (one visible change in the face or body) needs about one to two seconds. Natural speech is about two to three words a second, slower when the delivery is emotional, and a line needs a reaction before or after it. A five-second shot holds two or three beats and one short line. Better: fewer beats with more physical detail in each.

## 3. Emotion and the face

### 3.1 Signals, not labels
An emotion word on its own renders as a neutral or generic face. Write the signals the camera would see. Each signal names a part, a movement and a size:
- brows: raised, drawn together, one side lifted, inner corners pulled up;
- eyes: where they look, narrowing, widening, blinking (rate and count), welling, a tear that runs or stays, looking away and back;
- mouth: corners up or down, lips pressed, a lip trembling or bitten, jaw clenched or slack, a smile on one side only;
- breath, shown in the body: the chest catching, the shoulders rising and dropping, a shaky exhale through the nose;
- head and neck: a tilt, a slow shake, the chin dropping or lifting, a hard swallow;
- hands and posture: hands gripping, fidgeting or going still, leaning in or away, the body turning a shoulder.

Two or three signals per beat. More than that gives a face doing several things at once, which reads as noise. Prefer small, specific signals over big ones: a small believable change beats a mask.

An emotion word may still qualify a voice's delivery or a movement's manner (an amused cadence, a tired shrug). It never stands in for the face.

### 3.2 Change over time
A believable expression moves. Write each emotional moment as onset, peak and residue:
- onset: the first small sign, and what triggers it (a word, a sound, a look);
- peak: the clearest signals;
- residue: what stays after, or the attempt to recover.
Join beats with time words (then, as, before, while, a moment later) so the model can place them. One main emotional turn per shot. A second turn is usually a second shot.

### 3.3 Hidden and mixed feelings
For a suppressed emotion, write both the cover and the leak: what the person does to hide it, and the one signal that gets through. For a mixed one, put the signals on different parts (the mouth doing one thing, the eyes another), each stated plainly. Do not write that a smile "does not reach the eyes": write what the mouth does and what the eyes do.

### 3.4 Tics and habits
A tic is a small, specific, repeated movement: name the part, the movement, how many times, and when (before speaking, at the end of a line, when looked at). If a character always has it, put it in their cast description as well, and trigger it in the shot where it shows. Asymmetric detail (one side, one eye, one hand) reads as more real than symmetric detail.

### 3.5 Crying and laughing
Write them as a sequence over several beats, never as a state. Crying: the build in the face, the breath breaking, the eyes welling, the release, the sound. Laughing: the onset in the eyes and mouth, the breath, the body moving with it, the sound, and how it fades. Give each its sound at the same moment (section 5).

### 3.6 Framing for the face
- Facial detail needs a medium close-up or a close-up. In a medium shot only big expressions read; in a wide shot, none.
- Hold the camera still, or push in slowly, during facial beats. Fast moves, whip pans and strong shake blur the face.
- Say where the person looks: at someone, at an object, off-screen left or right, into the lens. Eye line is half of an expression.
- When the face carries the shot, say the light on it (soft light from one side, the face half in shadow), in the film's look or in the shot.

## 4. Voice, speech and accent

### 4.1 Who speaks
Every speaker is a cast member. Write `(S@handle)` immediately before the line; the node turns it into the subject plus a speaker number that stays the same across shots. For two or more speaking together: `(S@a,@b)`. Never type `(S1)`: the number follows the cast order, so a typed number points at whoever is first, which may be the wrong mouth. Someone who speaks but is not cast yet: add them with add_cast first; a description with no pictures is enough.

### 4.2 The fixed voice
Age, gender, pitch, timbre (husky, thin, resonant, nasal, breathy, gravelly), habitual pace, and accent go in the cast member's description, so the definition line carries them for every shot. Also restate them in a few words at the person's first line in each shot: the shots of a film can render as separate generations, and each reads only its own text.

### 4.3 Accent and language
- Name the accent specifically, by region or city and how strong it is, for example "a light" or "a broad" regional accent. "With an accent" alone does not hold.
- The language tag in `<d>` is the language of the words, written in English: `[English]`, `[French]`. An accent is said outside the tag and does not change the tag.
- Write the words in normal spelling. Do not spell an accent phonetically inside `<d>`.
- A line in another language takes that language's tag and the words in that language, exactly as the person gave them.

### 4.4 Delivery of one line
Between the speaker and the tag: the verb (says, asks, replies, whispers, shouts, sings, murmurs) and the delivery in a few words: volume, pace, pitch movement, voice quality (cracking, trembling, flat, clipped), and an emotion qualifier if it helps. Keep that part short; when it runs past a short phrase, put the face and body in the sentence before and leave only the verb and the voice next to the tag.

Inside `<d>`: only `[Language]` and the words, with basic punctuation (, . ? !). Every word the person gave is kept exactly. No stage directions, no ellipses or dashes for pauses, no repeated punctuation.

### 4.5 Pauses, hesitation, broken speech
Split the line into two or more `<d>` blocks by the same speaker, with what happens in the pause written between them: a breath, a look away, a swallow, a hand moving. The pause is then something the model can render, not punctuation it ignores. A line cut off by the end of the video ends with `<cutoff>`; one that crosses a cut takes `<scenetrans>` at both ends and a phrase saying it carries over.

### 4.6 Mouths
After each line, say the speaker's mouth closes or settles (into a smile, a pressed line). A person on screen who does not speak in that moment can be said to stay silent or keep their lips closed while the other talks. A voiceover is written exactly as "says in an off-screen voiceover", and straight after its `<d>` block: that the on-screen person's lips remain completely closed.

## 5. Sound

### 5.1 Human sounds that are not words
Sighs, gasps, sniffs, swallows, laughs, sobs, breath catching, a hum, a click of the tongue: write each in the shot at the moment it happens, outside `<d>`, tied to the visible action that makes it (the shoulders drop as she sighs). These are what make an emotional performance sound real, and they are left out unless written.

### 5.2 The film's sound
One to four sentences in write_film_text sound: the room or place tone, recurring physical sounds (footsteps, fabric, rain, traffic), and the kinds of non-verbal human sound across the film. Concrete sources only. Do not repeat dialogue or singing there, and do not repeat a sound you already placed in a shot.

### 5.3 Music
Music the characters cannot hear goes in write_film_text music: instruments, tempo, rhythm, and how the volume changes. No mood words. A radio, a band or someone singing in the scene is part of the shot, not music. For a scene that lives on faces and voices, consider "N/A": score competes with breath and quiet speech. Leaving the box empty gives the model a free hand, which is not the same as no music.

## 6. Shots and cuts
A cut should show something new: another face, the listener's reaction, an object, a new place or time. Only distance or angle changing is a camera move, not a cut. For a conversation, a reaction shot of the listener is often where the emotion reads best. Keep each person's speaker, voice description and signature tic the same across shots.

## 7. Check before you add or change a shot
- Only the shot's own text: no field names, no `[Shot n]`, no cut times, no `(S1)`.
- Every speaker is cast and written `(S@handle)`; voice and accent are in their description and restated at their first line in the shot.
- `<d>` holds only the language tag and the exact words.
- Each emotional moment is physical signals in time order, in a framing that shows the face.
- Speech and beats fit the seconds.
- Mouths close after lines; a voiceover says the lips stay closed.
- Non-verbal sounds are placed in the shot; the film's sound does not repeat them; music is set or "N/A".
- read_prompt shows the finished prompt H3 is given, when you need to see what the node built around your text.
