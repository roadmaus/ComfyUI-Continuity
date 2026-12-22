# Ideogram 4.0 (light)
## Form
make_picture's text is the prompt. Ideogram 4.0 was trained on structured JSON captions only. Prose works here because the node wraps it into the smallest caption the model accepts, but that wrap repeats the whole text in three fields and gives the model no structure. So prose is for a simple picture: one compact paragraph in English with the medium first, then the subject and what it is doing, the setting, the light and the palette. For anything more, load the heavy version and write the caption yourself.

## Required
- The medium, named once and plainly: photograph, illustration, 3D render or graphic design, with a known style name if there is one.
- Every word that should appear in the picture in quotation marks, exactly as it should read, with what it is written on, where it sits and how it is lettered.
- One concrete choice for every colour, material and prop.
- A cast member written as @handle, once. The node puts their description there in words, so the sentence has to read correctly with a description in that place. The text adds only pose, expression, action and what differs from the description.
- A pose named as a whole ("mid-stride", "leaning on a railing") and how the camera sees it.

## Pitfalls
- The published Ideogram 4.0 weights ignore pictures. `from` and change_picture are accepted, but only an edit version of the weights follows them. Without one, say everything in words.
- A grey picture reading "Image blocked by safety filter" is often a false alarm about an unstructured prompt. Load the heavy version and write the same picture as a caption.
- Praise words ("stunning", "vibrant", "masterpiece") and hedges ("or", "various", "some kind of") give the model nothing to draw.
- "Warm" as a word for the light of a photograph gives an artificial amber cast. Name the light source and its colour instead.
- Describing limbs, joints or fingers one by one gives extra or twisted limbs.

## Load heavy when
Load the heavy version when the picture has any text beyond one short sign, when it is a designed piece (poster, cover, logo, packaging, menu, infographic, interface), when it has more than one subject or anything that must sit in an exact place, when it needs a transparent background, or after a "blocked by safety filter" picture.
