# MOSS-Image (light)
## Form
make_picture's text is the whole prompt. Write it in English prose, as one long caption of the finished picture: the medium or style first, then the composition and framing, the subject and what it is doing, the setting, the light, the materials and the palette. MOSS was trained on long, detailed captions and runs at a guidance that suits long prompts, so a full paragraph renders better than a short line. Spend that length on the setting, light, materials, palette and any text, not on the subject's body. Pictures given with `from` are seen by the text encoder and steer the picture; only an edit LoRA or edit checkpoint follows them closely, so say in words too what should carry over.

## Required
- Every word that should appear in the picture is written in quotation marks, exactly as it should read: same language, spelling, capitals and punctuation. Say what it is written on, where it sits, and how it is lettered.
- The actual words, never a placeholder: "a headline" with no words draws invented text.
- A cast member is written as @handle where they belong in the sentence. The node puts their description there in words, so the sentence has to read correctly with a description in that place, and the text adds only pose, expression, action and what changes from their description.
- A pose named as a whole, the way a caption would ("mid-stride", "leaning on a railing", "crouched over a map"), plus how the camera sees it: side view, three-quarter, from behind, low or high angle, close-up or full figure.
- Each person's expression as one clear thing the face does (one or two features: the mouth, the eyes), not as a feeling.

## Pitfalls
- Quality tags ("masterpiece", "best quality", "8k") add nothing; describe the picture instead.
- Long text or many separate text blocks drift: letters merge, lines wrap where they want.
- Describing limbs, joints, hands or fingers one by one gives extra or twisted limbs. Name the pose instead; mention a hand only when what it holds or does matters.
- A prompt that says little about the scene leaves most of the picture to chance.
- A cast member with no description and no picture stops the render: MOSS has nothing to draw them from.

## Load heavy when
Load the heavy version when the picture has text beyond a few words (a sign, poster, label, cover, page, interface, chart, Chinese text), when things must sit in exact places or in panels, or when it shows people from the cast.
