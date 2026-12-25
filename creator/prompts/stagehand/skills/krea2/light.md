# Krea 2 (light)
## Form
make_picture's text is the whole prompt. Write it in English prose, as one detailed description of the finished picture: the medium or style first, then the composition and framing, the subject and what it is doing, the setting, the light, the materials and the palette. Krea's own guidance is natural language, with long detailed prompts giving the best results, so a full paragraph renders better than a short line. Spend that length on the setting, light, materials, palette and any text, not on the subject's body.

## Required
- Every word that should appear in the picture is written in quotation marks, exactly as it should read. Say what it is written on and where it sits.
- A cast member or an attached picture is written as @handle where it belongs in the sentence. The node turns it into "image 1", "image 2" and so on, with a cast member's description after it, or into the description alone when no picture of them is sent.
- A pose named as a whole, the way a caption would ("mid-stride", "leaning on a railing", "crouched over a map"), plus how the camera sees it: side view, three-quarter, from behind, low or high angle, close-up or full figure.
- Each person's expression as one clear thing the face does (one or two features: the mouth, the eyes), not as a feeling.

## Pitfalls
- Krea 2 follows a picture without an edit LoRA too, but details shift, and on Turbo it copies the person along with whatever was asked for. To take only a jacket or a place from a picture, describe the new person fully: age, hair, face.
- With a Krea 2 Edit LoRA, send one or two pictures: the scene first, the person last. Swapping them gives worse results, and more than two is less reliable.
- Describing limbs, joints, hands or fingers one by one gives extra or twisted limbs. Name the pose instead; mention a hand only when what it holds or does matters.
- Quality tags ("masterpiece", "best quality", "8k") add nothing. There is no negative prompt and no weighting: say what should be there, not what should not.

## Load heavy when
Load the heavy version when pictures are attached (an edit, a removal, or putting a person into a new scene), when the picture has text beyond a few words, or when it shows several people.
