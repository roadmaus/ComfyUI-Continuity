# MOSS-Image (heavy)

MOSS-Image is OpenMOSS's 5B text-to-image model, read through a Qwen3.5 9B text encoder. The published checkpoints were trained on words alone. Their text encoder does see an attached picture, which steers the result; an edit LoRA or an edit checkpoint follows it closely. What it does better than most open models is rendered text in English and Chinese. What follows comes from OpenMOSS's own user guide and prompt-enhancer notes, plus what the node does to the text before MOSS reads it. The guide was written for the Base model; the SFT model most people run follows the same prompt format.

## 1. What MOSS receives

- make_picture's text is the prompt, with these changes made by the node:
  - Each cast member's @handle is replaced by their description. When a picture of them is sent, it becomes "Picture N" with the description after it.
  - An attached picture's @handle becomes "Picture N".
  - The trigger words of any active LoRA are put in front, separated by commas. In a JSON layout they go at the front of `summary.caption` instead, so the layout stays valid.
  - `{a|b}` groups are resolved by the seed.
- There is no negative prompt to write. The node sends an empty one, as the model card does.
- `from` and change_picture work, with any number of pictures, but only an edit LoRA or an edit checkpoint follows them closely. Without one the text encoder alone sees them, so describe in words too whatever should carry over from a picture (a place, a costume, a layout).
- MOSS accepts prose, comma-separated tags and a JSON layout. Use prose unless section 5 applies.

## 2. Writing the caption

MOSS was trained on long captions written by a vision model for each training picture. Those captions covered the composition, subjects, setting, colours, lighting and style, kept every visible word exactly as written, and described where the text sat. A prompt that reads like that kind of caption of the finished picture is the closest thing to what it learned from.

- **Language.** English, which has the most training data. Chinese and other languages also work. Words that appear in the picture stay in their own language whatever language the caption is in.
- **Length.** Long is fine: the model reads up to about 4,000 tokens. The node renders at guidance 3, which OpenMOSS calls enough for long prompts. Short prompts need higher guidance, which is the person's setting, not yours. So write a full paragraph rather than a line, and spend its length on the setting, light, materials, palette and text. Do not spend it on the subject's anatomy (see Poses in section 4).
- **Order.** Start with the medium or style (a photograph and what kind, an oil painting, a flat vector illustration, an anime frame, a 3D render), so everything after it is read in that look. Then the composition and framing, then the subjects with their appearance and action, then the setting. Then the light, materials, palette and mood.
- **Style by description.** If the person names an artist, a film or a franchise, name it and then describe what it looks like: the line, the brushwork or the grain, the palette, the proportions, how light falls. The model may not know the name.
- **Leave out:**
  - quality and score tags;
  - camera jargon that does not change what is seen;
  - notes about the process ("generate", "render", "make sure");
  - coordinates or boxes inside a prose caption.
- **Variety.** Use `{a|b}` groups for alternatives the person wants rolled by seed. Otherwise give one concrete choice.

## 3. Text in the picture

- **Quote every word.** Put it in quotation marks exactly as it should read: same spelling, capitals, punctuation and language. Never paraphrase or translate it.
- **Write the copy.** If the person wants a poster but gave no words, ask for the words or write plausible ones yourself. A sign described without its words comes out as invented lettering.
- **Give each block its place.** Say what the text is written on, where it is in the frame, how big it is relative to the frame or the object, and how it is lettered: handwritten, brush, printed serif or sans-serif, neon tubes, embroidered, carved, chalk. Give the colour, and the colour of what it sits on.
- **Line breaks.** MOSS wraps text on its own, and not always where you want. To control the breaks, put real line breaks in the quoted text where the lines should break.
- **Amount.** Short text renders most reliably. Each extra block and each extra line is a chance for letters to merge or drift. Keep what matters biggest and clearest. For dense material (a full page, a menu, an infographic) say how many lines or items there are and give each one, in reading order.
- **Chinese.** Chinese text works, with the same rules: quoted (「」 or quotation marks), exact characters.

## 4. People and the cast

- **The cast.** A cast member is written as @handle, and the node puts their description in its place as words. The sentence has to read correctly with a description standing in for the handle. Write the handle where the person is mentioned, as the subject of their action.
- **What you add.** Their description already says how they look. Your text adds only what this picture needs: pose, action, expression, where they are in the frame, and anything that differs from the description, such as other clothes or wet hair. If a detail conflicts with the description, MOSS gets two answers and picks one.
- **No description.** A member with neither a picture nor a description stops the render, because there is nothing to draw them from. Without an edit LoRA a picture alone is not enough. Give the member a description first (change_cast), or describe the person in the text instead of casting them.
- **Poses.** Name the pose as a whole, the way a caption would: "mid-stride", "sitting cross-legged", "leaning on a railing", "crouched over a map", "arms crossed". Then say how the camera sees it: side view, three-quarter, from behind, low or high angle, close-up, waist up, full figure. Do not describe limbs, joints, hands or fingers one by one. MOSS learned poses from captions that name them, and a limb-by-limb description gives extra, merged or twisted limbs. Mention a hand only when what it holds or does matters to the picture ("holding a lantern").
- **Expressions.** Write an expression as what the face does, in one or two features: the mouth and the eyes are usually enough. A feeling word alone gives a neutral face. Give each person one clear expression. Say where people look: at the viewer, at each other, at an object.
- **Several people.** Several people in one picture each need a place ("on the left", "in the foreground", "behind her") and their own action, so features and clothes do not swap between them.

## 5. Exact placement: the JSON layout

OpenMOSS calls this experimental. Use it only when the person wants things in exact places: a poster with set text blocks, panels, a layout they describe by position. Otherwise prose handles placement well enough ("the title across the top third").

The prompt is then a JSON object instead of prose:

- `summary` (object):
  - `caption`: the whole scene and its style in prose.
  - `meta`: optional, an array of medium or genre tags.
  - `canvas`: optional, `"single"`, `"multi_panel"` or `"collage"`.
- `items` (array): one entry per element.
  - `label`: `"object"`, `"character"` or `"text"`.
  - `caption`: a prose description of the element.
  - `bbox`: the element's box.
  - `text`: required on a text item. The exact characters, with `\n` for line breaks.
  - `tags` and `palette`: optional arrays of strings.
- `bbox_coord_space`: `"abs_centralized"`.
- `bbox_format`: `"yxyx"`.

**Coordinates.** Boxes are `[y_min, x_min, y_max, x_max]` in pixels, with the origin at the centre of the canvas: x grows to the right, y grows downward. On a 1024×1024 canvas each axis runs from −512 to 512. To convert from ordinary top-left coordinates, subtract half the width from x and half the height from y.

**Rules:**
- The boxes are in pixels of the actual render, so you need its exact width and height. The pre-stage screen gives you only its aspect, so ask the person for the size shown on the pre-stage. Changing the shape afterwards puts every box in the wrong place.
- Add no field the format does not have.
- A box marks where something goes. It does not tell MOSS to draw a frame or a panel around it.
- Check that the text fits its box at that size: line count, length, letter size.
- Cast members are @handle here too, inside `caption` strings: on a character item, or in `summary.caption`. The node writes their description in as valid JSON, and puts LoRA trigger words in `summary.caption`, so neither is your concern.
- The whole prompt must be one valid JSON object. Anything before or after it makes MOSS read it as prose.
- If the shape or size is unknown, use prose.

## 6. Shape

- MOSS works at any aspect ratio. OpenMOSS recommends 1 to 2 megapixels in total. The pre-stage keeps the size inside its own range.
- Choose make_picture's aspect for what the picture is:
  - tall for a poster, a cover or a phone screen;
  - wide for a banner or a landscape;
  - "film" for a still meant as a shot's frame.

## 7. Before you call make_picture

- Medium or style first, then composition, subject, setting, light, palette.
- Every visible word quoted and exact, with its place and lettering.
- Cast as @handle, their looks left to their description.
- Poses named as a whole with the camera's angle, no limb-by-limb description.
- Expressions as one or two things the face does.
- Nothing left to `from` unless an edit LoRA is on; no quality tags.
- A layout only when exact placement was asked for and the size is known; cast still as @handle.
