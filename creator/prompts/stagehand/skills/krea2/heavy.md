# Krea 2 (heavy)

Krea 2 is Krea's open-weights text-to-image model, read through a Qwen3-VL text encoder. It comes as two checkpoints: RAW (the base, about 52 steps at cfg 3.5) and Turbo (an 8-step distillation at cfg 1, which the turbo switch loads). The base model follows a picture its text encoder is shown, and an edit LoRA or an edit checkpoint keeps closer to it. The two best known are the community LoRAs Krea 2 Identity Edit V2 and Krea 2 General Edit V2, which this node wires the way they were trained; any other goes through ComfyUI's own reference input. What follows comes from Krea's own prompting notes and model card, the Edit LoRAs' model card, and what the node does to the text before Krea 2 reads it. Krea's official guidance is short; where a point comes from testing rather than from Krea, it says so.

## 1. What Krea 2 receives

- make_picture's text is the prompt, with these changes made by the node:
  - An attached picture's @handle becomes "image 1", "image 2" and so on, in slot order. With an edit LoRA other than the two in section 5, or none, it is "Picture 1", "Picture 2".
  - A cast member's @handle becomes their picture's "image N" with their description after it in brackets. If no picture of them is sent, it becomes their description alone.
  - The trigger words of any active LoRA are put in front, separated by commas.
  - `{a|b}` groups are resolved by the seed.
- There is no negative prompt to write. Turbo never uses one; RAW gets an empty one.
- There is no weighting syntax. The encoder reads the whole prompt as language, and pushing one word's weight shifts the whole picture. Use a more precise word instead of emphasis.

## 2. Writing the description

- **Form.** Natural language. Krea's guidance: natural-language prompts, and "long detailed prompts yield best results", though short prompts also give good pictures. Krea's training also says dense prompts reliably do better. Write prose, not tag lists or JSON.
- **Length.** A full paragraph. Testing outside Krea found that about a hundred words controlled the picture better than a line. Don't pad it: every sentence should say something about what is seen.
- **Order.** Start with the medium or style (a photograph and what kind, an oil painting, a flat vector illustration, an anime frame, a 3D render), so the rest is read in that look. Then composition and framing, then the subjects and what they do, then the setting. Then light, materials, palette and mood.
- **Camera words.** Krea's own example prompts use plain framing and angle phrases: low-angle close-up, high-angle wide shot, medium close-up, macro photograph, shallow depth of field. Use those. Lens and camera-model jargon that changes nothing visible adds nothing.
- **Style by description.** If the person names an artist, a film or a franchise, name it and then describe what it looks like: the line, the brushwork or grain, the palette, the proportions, how light falls.
- **Variety.** Krea notes that every added detail narrows what the model will try. When the person wants to explore, leave the open parts open, or use `{a|b}` groups for alternatives rolled by seed. When they want one exact picture, be specific.
- **Leave out:**
  - quality tags ("masterpiece", "8k", "best quality");
  - notes about the process ("generate", "render", "make sure");
  - long lists of things that should not appear. Testing found that negated objects show up in the picture; describe what is there instead.

## 3. Text in the picture

- **Quote every word.** Krea's guidance: put quotation marks around the words to be rendered. Write them exactly as they should read: spelling, capitals, punctuation.
- **Write the copy.** A sign or poster described without its words comes out with invented lettering. Ask for the words, or write plausible ones.
- **Give each block its place.** Say what the text is written on, where it is in the frame, how big it is, how it is lettered (handwritten, brush, serif, sans-serif, neon, painted) and its colour.
- **Amount.** Short text renders most reliably. Keep what matters biggest and clearest.

## 4. People and the cast

- **The cast.** Write a cast member as @handle where they are mentioned, as the subject of their action. The sentence has to read correctly with "image 2 (their description)" or their description alone standing in for the handle.
- **What you add.** Their description and picture already say how they look. Add only what this picture needs: pose, action, expression, where they are, and what differs, such as other clothes.
- **Poses.** Name the pose as a whole, the way a caption would: "mid-stride", "sitting cross-legged", "leaning on a railing", "crouched over a map", "arms crossed". Then say how the camera sees it: side view, three-quarter, from behind, low or high angle, close-up, waist up, full figure. Don't describe limbs, joints, hands or fingers one by one; a limb-by-limb description gives extra, merged or twisted limbs. Mention a hand only when what it holds or does matters ("holding a lantern").
- **How much of the person.** Say it: "full body", "waist up", "head and shoulders". The Edit LoRA card notes that "standing on a ridge" alone is ambiguous, while "full body" or "sitting cross-legged on a log" gets the whole person.
- **Expressions.** One clear expression, in one or two features: the mouth and the eyes are usually enough. Say where the person looks: at the viewer, at each other, at an object.
- **Several people.** Give each a place ("on the left", "in the foreground") and their own action, so features and clothes do not swap.

## 5. Pictures: the Edit LoRAs

Without an edit LoRA, Krea 2 sees a picture through its text encoder alone. That is enough to change a scene or carry something over, but details shift, and Turbo copies the person in the picture along with whatever was asked for: describe the new person fully, or tell the person that RAW follows the words more closely. An edit LoRA on the stack, named as the reference adapter, or an edit checkpoint keeps closer to the picture. The two Krea 2 Edit LoRAs do different jobs; use one per render.

- **Identity Edit V2** puts a person from a picture somewhere new: a new scene, pose, outfit or light. It is not a general editor and tends to ignore removals, recolours and camera changes.
- **General Edit V2** changes a picture: remove or add objects, recolour, relight, change the season, swap the background, rewrite sign text, change an outfit, restyle.

**Which picture is which.**
- Any number can be sent, but these LoRAs were trained on one or two, so more is less reliable. With two, the scene is image 1 and the person is image 2. Swapping them gives clearly worse results.
- With one, it is the person (Identity Edit) or the picture being changed (General Edit).
- A cast member's picture is always placed after plain pictures, so a cast member cited next to a scene picture comes out as image 2.

**The instruction.** The LoRA card gives no fixed template, only "a plain-language instruction". So:
- Write what the finished picture shows, or the change, in one or two plain sentences, citing the pictures by @handle where they belong.
- For a new outfit, describe it concretely and say what is gone. Naming a new garment alone works far worse.
- Describe light by where it lands on the person, not by a label ("a magenta sign paints the left half of her face pink", not "neon lighting").
- Expect the reference's clothing to carry over unless you describe the new clothes.

**Limits and routing.**
- A removal ("remove", "erase", "take out") needs RAW. Turbo at cfg 1 tends to redraw what it was asked to delete: tell the person to turn the turbo switch off for a removal.
- With pictures, stay at 2 MP or under; past that, the picture bleeds into the render and people duplicate. Upscale afterwards.
- A group comes out best built one person at a time: the LoRAs were trained on one person picture per render.
- Low-resolution face restoration and outpainting are not reliable.

## 6. Shape

- RAW renders up to about 1 megapixel; Turbo from 1 to about 4 megapixels (2048×2048). With pictures, keep to 2 MP.
- Choose make_picture's aspect for what the picture is:
  - tall for a poster, a cover or a phone screen;
  - wide for a banner or a landscape;
  - "film" for a still meant as a shot's frame.

## 7. Before you call make_picture

- Natural-language paragraph: medium or style first, then composition, subject, setting, light, palette.
- Every visible word quoted and exact, with its place and lettering.
- Cast and pictures as @handle; scene before person; one Edit LoRA, and the right one for the job.
- Poses named as a whole with the camera's angle and how much of the person shows, no limb-by-limb description.
- Expressions as one or two things the face does.
- No quality tags, no weights, no list of what should not appear.
- A removal only on RAW.
