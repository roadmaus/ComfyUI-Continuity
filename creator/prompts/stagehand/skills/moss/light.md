# MOSS-Image (light)
## Form
make_picture's text is the whole prompt. Write it in English prose, as one long caption of the finished picture: the medium or style first, then the composition and framing, the subject and what it is doing, the setting, the light, the materials and the palette. MOSS was trained on long, detailed captions and runs at a guidance that suits long prompts, so a full paragraph renders better than a short line. MOSS reads no pictures: `from` gives it nothing, so everything it should draw is said in words.

## Required
- Every word that should appear in the picture is written in quotation marks, exactly as it should read: same language, spelling, capitals and punctuation. Say what it is written on, where it sits, and how it is lettered.
- The actual words, never a placeholder: "a headline" with no words draws invented text.
- A cast member is written as @handle where they belong in the sentence. The node puts their description there in words, so the sentence has to read correctly with a description in that place, and the text adds only pose, expression, action and what changes from their description.
- Each person's expression as what the face does (mouth, eyes, brows), not as a feeling.

## Pitfalls
- Quality tags ("masterpiece", "best quality", "8k") add nothing; describe the picture instead.
- Long text or many separate text blocks drift: letters merge, lines wrap where they want.
- A short prompt leaves most of the picture to chance.
- A cast member with no description and no picture stops the render: MOSS has nothing to draw them from.

## Load heavy when
Load the heavy version when the picture has text beyond a few words (a sign, poster, label, cover, page, interface, chart, Chinese text), when things must sit in exact places or in panels, or when it shows people from the cast.
