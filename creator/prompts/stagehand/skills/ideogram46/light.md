# Ideogram 4.6 (light)
## Form
Ideogram 4.6 draws from words, combines pictures and changes a picture. It reads plain English prose, and does better on the structured JSON caption it was trained on, which the heavy version describes.
- A new picture (make_picture): one compact paragraph with the medium first, then the subject and what it is doing, the setting, the light and the palette.
- A change (change_picture): one or two plain sentences saying what changes and what stays as it is.

## Required
- Pictures are cited as "image 1", "image 2", in lowercase. With change_picture, image 1 is the picture being changed. With make_picture, they are numbered in the order of `from`. Say what is taken from each.
- A cast member is written as @handle, once. The node turns it into their "image N" with their description after it, or into the description alone when they have no picture. Their pictures come after those in `from`.
- Every word that should appear in the picture in quotation marks, exactly as it should read, with its place and lettering.
- For a change of look, both ends: from what, to what.
- A pose named as a whole ("mid-stride", "leaning on a railing") and how the camera sees it.

## Pitfalls
- Several changes at once are followed less well than one at a time. Make one, then change the result.
- What is not mentioned may drift. Say what has to stay: the face, the pose, the clothes, the background.
- Snapback, on by default, puts back pixels that changed only a little, so a subtle restyle of the whole picture comes back partly undone. The person turns it off on the pre-stage.
- Hedges ("or", "maybe", "various") and praise words ("stunning", "vibrant") give the model nothing to draw.
- Describing limbs, joints or fingers one by one gives extra or twisted limbs.
- When the pre-stage's magic prompt is on, write prose only: the render writes the caption itself. The pre-stage's screen says whether it is on.

## Load heavy when
Load the heavy version when a change did not come out as asked or has several parts, when two or more pictures are combined, when the picture has text beyond one short sign or is a designed piece (poster, cover, logo, packaging, menu, infographic, interface), or when things must sit in exact places.
