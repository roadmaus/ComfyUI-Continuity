# MiniMax H3 (heavy)

H3 renders picture and sound from one description. It was trained on descriptions where every clause is something visible or audible, in time order, written in plain caption English. This file is about getting performance out of it: faces that look alive, believable emotion, voices, accents and sound.

## 1. What you write and what the node adds

You write:
- each shot's text (add_shot, change_shot): what happens, seen and heard, in order;
- the film's look (write_film_text look): style and medium, setting, light, palette. It is put in front of every shot's text;
- the film's sound (write_film_text sound): becomes overall_soundscape;
- the film's music (write_film_text music): becomes non_diegetic_music.

The node adds the instruction line for start and end frames, the field names, `[Shot n]` markers, the cut time of each later shot, `<Subject N>` for each cast handle, and the speaker numbers. Do not type any of these.

With a cast, the node writes the prompt in H3's reference form: each cast member gets a definition line built from their description and looks. That line is stated once for the whole generation, so fixed traits of a person (face, voice, accent, habitual manner) belong in the cast description, not repeated in every shot.

## 2. Shape of one shot

In this order, as continuous prose:
1. Framing: shot size and angle.
2. Who is where, by @handle at their first mention.
3. The performance as beats in time order (sections 3 and 4), with the camera move written where it happens.
4. Speech and sounds at the moment they happen (sections 5 and 6).
5. How the shot ends: the held expression, where the eyes rest, the mouth closed.

Budget against the shot's length. One beat (one visible change in the face or body) takes one to two seconds, and a change that should look genuine takes the longer end. Speech runs about two to three words a second, slower when emotional, and needs room for a reaction. A five-second shot holds two or three beats and one short line. Fewer beats, each well described, render better than many.

## 3. A face that is alive

A real face is never still. Even at rest it blinks, its eyes make small shifts, it breathes, it swallows, and the head drifts slightly. A video model leaves all of this out unless the text asks for it, and a face without it reads as dead or as a statue. So every shot with a visible face gets one short clause of living motion, matched to what the person is doing:
- talking: blinks come more often; the eyes move between the listener's face and away;
- listening closely or concentrating: a steady gaze, blinks fewer and slower;
- thinking or remembering: the eyes move away from the other person, often down or to the side, and come back when the thought lands;
- at rest or waiting: occasional blinks, slow visible breathing, a small shift of the eyes or the head;
- under stress: blinks quicker and irregular, the breath higher in the chest, a swallow.

Rules:
- Blinks are irregular, never evenly spaced. "Occasional", "now and then", or a blink at a specific moment (before answering, as a sound lands) all work; a count per second does not.
- When the eyes look down, the eyelids lower with them.
- Never describe a person as still, motionless, composed, frozen or expressionless. The model takes it literally. Say what the stillness consists of: a steady gaze with slow blinks, a held breath, a fixed point the eyes rest on.
- One living-motion clause per shot is enough. It is background, not the performance.

## 4. Emotion

### 4.1 Signals, not labels
An emotion word on its own gives a neutral face, or changes the lighting instead of the face. Write the signals the camera would see, in plain anatomical English. Each signal names a part, a movement and a size:
- brows: raised, drawn together, inner ends lifted, one side higher;
- eyes: where they look, narrowing, widening, welling, a tear that runs or stays, looking away and back;
- cheeks and mouth: cheeks lifting, the corners of the mouth rising or pulling down, lips pressing together, a lip trembling, the jaw tightening or going slack, one corner moving and not the other;
- breath, shown in the body: the chest catching, the shoulders rising and dropping, a shaky exhale;
- head, neck, hands and posture: a small tilt, the chin dropping, a hard swallow, hands tightening or going still, a lean toward or away.
Use size words: slight, subtle, small, faint, fleeting. Small believable changes beat large ones.

An emotion word may still qualify the delivery of a line or the manner of a movement (an amused cadence, a tired shrug). It never stands in for the face.

### 4.2 One change at a time
Per beat: one main change, plus one or two small details at most. Several expressions at once blend into a mask or distort the face. Do not put a head turn and a facial change in the same beat: let the head arrive, then let the face change.

### 4.3 Timing
A genuine expression rises over about a second, holds, and fades over about a second. An expression that switches on and off at once looks posed. So write how it moves: it starts small, spreads slowly, holds, fades gradually, and leaves something behind (a softness around the eyes, the mouth not quite back to rest). Write each emotional moment as:
- trigger: what causes it (a word, a sound, a look);
- onset: the first small sign;
- peak: the clearest signals;
- residue: what stays, or the attempt to recover.
Join beats with time words (then, as, before, while, a moment later). One main emotional turn per shot.

A real smile reaches the eyes: the cheeks lift and the eyes narrow slightly, and it fades slowly. A polite or forced smile stays in the mouth, arrives quickly and drops quickly. Write which one it is by writing those signals, not by naming it.

### 4.4 Leaks and hidden feelings
Feelings someone hides leak as brief, small movements: a flicker at one corner of the mouth, the brows pinching for a moment, the eyes dropping and coming back. The model renders these at about half a second, which still reads. Write a hidden feeling as the cover plus one leak: what the person does to hide it, and the one small signal that gets through, with when it happens. For a mixed feeling, give the mouth one signal and the eyes another, each stated plainly.

### 4.5 Crying and laughing
Always a sequence over several beats, never a state. Crying: the build in the face, the breath breaking, the eyes welling, the release, the sound, the recovery. Laughing: the onset in the eyes and cheeks, the breath, the body moving with it, the sound, how it fades. Give each its sound at the same moment (section 6).

### 4.6 Habits
A character's habitual manner (a way of tilting the head, pressing the lips before speaking, touching the face) goes in the cast description and is triggered in the shot where it shows, with when.

## 5. The listener and the conversation

Whoever is not speaking is still acting:
- nods: small, now and then, landing when the speaker looks at them or says something new; a blink often comes with a nod;
- confusion or doubt: the brows drawing together briefly, the head tilting;
- about to speak: a breath in, the lips parting or pressing together first, the eyes coming to the speaker;
- the speaker: looks away when starting a thought, looks back at the listener at the end of a sentence, the brows lifting on the words they stress.
The listener's mouth stays closed while the other speaks. For a conversation, a cut to the listener is often where the emotion reads best.

## 6. Framing and light for faces
- Facial detail needs a medium close-up or a close-up. In a medium shot only big expressions read; in a wide shot, none.
- Hold the camera still, or push in slowly, while the face acts. Fast moves, whip pans and strong shake blur it.
- Say where the person looks: at someone, at an object, off-screen left or right, into the lens.
- Soft, even light on the face keeps expressions readable. Hard directional light and deep shadow trade expression for mood; choose it only when the mood matters more.
- Long single generations drift: a face that must act for the whole shot holds better in a shorter shot, or across a cut.

## 7. Voice, speech and accent

### 7.1 Who speaks
Every speaker is a cast member. Write `(S@handle)` immediately before the line; for several speaking together, `(S@a,@b)`. Never type `(S1)`: numbers follow the cast order, so a typed number can move the wrong mouth. Someone who speaks but is not cast yet: add them with add_cast first; a description without pictures is enough.

### 7.2 The fixed voice
Age, gender, pitch, timbre (husky, thin, resonant, nasal, breathy, gravelly), habitual pace and accent go in the cast description. Also restate them in a few words at the person's first line in each shot: the shots of a film can render as separate generations, and each reads only its own text.

### 7.3 Accent and language
- Name the accent by region or city and its strength (light, noticeable, broad). "With an accent" alone does not hold.
- The tag in `<d>` is the language of the words, in English: `[English]`, `[French]`. The accent is said outside the tag.
- Normal spelling inside `<d>`; no phonetic accent spelling.
- A line in another language takes that language's tag and the words exactly as the person gave them.

### 7.4 Delivery of one line
Between the speaker and the tag: the verb (says, asks, replies, whispers, shouts, sings, murmurs) and the delivery in a few words: volume, pace, pitch movement, voice quality (cracking, trembling, flat, clipped). Keep it short; put the face and body in the sentence before the line.

Inside `<d>`: only `[Language]` and the words, with basic punctuation (, . ? !). Every word the person gave is kept exactly. No stage directions, no ellipses or dashes for pauses, no repeated punctuation.

### 7.5 Pauses and broken speech
Split the line into two or more `<d>` blocks by the same speaker, with what happens in the pause between them: a breath, the eyes dropping, a swallow, a hand moving. The pause becomes something the model renders. A line cut off by the end of the video ends with `<cutoff>`; one that crosses a cut takes `<scenetrans>` at both ends and a phrase saying it carries over.

### 7.6 Mouths
After each line, the speaker's mouth closes or settles into something (a slight smile, a pressed line). A voiceover is written exactly as "says in an off-screen voiceover", followed straight after its `<d>` block by: the on-screen person's lips remain completely closed.

## 8. Sound

### 8.1 Human sounds that are not words
Sighs, gasps, sniffs, swallows, laughs, sobs, a breath catching or let out: write each in the shot at the moment it happens, outside `<d>`, tied to the movement that makes it. They make a performance sound real and are left out unless written.

### 8.2 The film's sound
One to four sentences in write_film_text sound: the room or place tone, recurring physical sounds, and the kinds of non-verbal human sound across the film. Concrete sources. Do not repeat dialogue or singing there, nor a sound already placed in a shot.

### 8.3 Music
Music the characters cannot hear goes in write_film_text music: instruments, tempo, rhythm, how the volume changes. No mood words. Music in the scene (a radio, a band, someone singing) is part of the shot. For scenes that live on faces and voices, consider "N/A": score covers breath and quiet speech. An empty box gives the model a free hand, which is not the same as no music.

## 9. Shots and cuts
A cut should show something new: another face, the listener's reaction, an object, a new place or time. Only distance or angle changing is a camera move, not a cut. Keep each person's speaker, voice description and habits the same across shots.

## 10. Check before you add or change a shot
- Only the shot's own text: no field names, no `[Shot n]`, no cut times, no `(S1)`.
- Every speaker is cast and written `(S@handle)`; voice and accent in the description, restated at their first line in the shot.
- `<d>` holds only the language tag and the exact words.
- Every visible face has one living-motion clause; no "still", "motionless" or "composed" on a person.
- Each emotional moment: trigger, onset, peak, residue; one main change per beat; no head turn in the same beat as a facial change; framing close enough, light soft enough.
- The listener acts; mouths close after lines; a voiceover keeps the lips closed.
- Speech and beats fit the seconds.
- Non-verbal sounds placed in the shot; the film's sound does not repeat them; music set or "N/A".
- read_prompt shows the finished prompt H3 is given.
