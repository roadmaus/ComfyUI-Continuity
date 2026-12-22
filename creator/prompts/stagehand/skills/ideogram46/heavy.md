# Ideogram 4.6 (heavy)

Ideogram 4.6 Dev is Ideogram 4.0's 9.3B model retrained to read pictures, to change one in place and to render in 12 steps without guidance. It keeps 4.0's strengths: rendered text, graphic design and layout. Ideogram's guide says plain prose works and a structured caption works better. What follows comes from that guide, from the instructions Ideogram publishes for writing both captions (its magic prompts), and from what the node does to the text.

## 1. What Ideogram receives

- The tool's text is the prompt, with these changes made by the node:
  - A cast member's @handle becomes "image N" with their description after it in brackets, or the description alone if no picture of them is sent. This happens every time it is written.
  - The trigger words of any active LoRA are put at the front of `high_level_description` or `high_level_instruction`, or at the front of prose.
  - `{a|b}` groups are resolved by the seed, inside a caption's strings too.
  - Text that is one valid JSON object is used as the caption, with its keys put in the trained order. Prose is wrapped into the smallest caption that fits.
- There are two captions. **No pictures: the image caption (section 3). Any picture, whether from `from`, change_picture or the cast: the instruction caption (section 4).** The node does not correct the wrong one.
- **The magic prompt.** A switch on the pre-stage that has Ideogram's own model write the caption during the render. It is off by default, and the pre-stage's screen says which it is. When it is on, write prose: a caption would be rewritten as if it were an idea.
- There is no negative prompt and no weighting syntax.
- The tools take at most 4,000 characters of text, JSON included.

## 2. Pictures

- Cite them as "image 1", "image 2", in lowercase. That is how Ideogram's own captions do it.
- **Numbering.** change_picture's picture is image 1. make_picture's `from` pictures are numbered in their order. Cast pictures come after them; write those as @handle and let the node number them.
- **change_picture** renders at image 1's own size and shape, so no change of shape is possible there. **make_picture with `from`** draws a new picture in the shape of `aspect`, using the pictures as references. Use it to combine pictures or to reframe one.
- **Sizes.** Each picture must be 256 to 8192 px a side and no longer than 6:1. There is no limit on how many. All of them together share about 21 megapixels (five at 2048×2048); past that the node makes them smaller to fit, so many pictures each keep less detail.

## 3. The image caption (no pictures)

One JSON object with nothing around it, and only these keys, in this order:

- `high_level_description` (string): one sentence, about 50 words at most, starting with the subject and naming the medium and the composition.
- `style_description` (object): optional, for when the look matters as much as the content. For a photograph: `aesthetics`, `lighting`, `photo`, `medium`, `color_palette`. For anything else: `aesthetics`, `lighting`, `medium`, `art_style`, `color_palette`. Only the palette is optional.
- `compositional_deconstruction` (object): required, with two keys:
  - `background` (string): the empty place and its light.
  - `elements` (array): each is `type` `"obj"` with optional `bbox`, `desc` and optional `color_palette`, or `type` `"text"` with optional `bbox`, `text`, `desc` and optional `color_palette`.

**Background and elements.**
- Walls, sky, weather, distant scenery and the ground with its puddles and reflections go in `background`. Everything that could be moved is an element. Nothing is in both.
- A floor written as an element is drawn as a flat band that cuts off the legs of whoever stands on it.
- One subject is one element with its parts in its `desc`. Two subjects are two elements. Each item of a list or a numbered set is its own element.
- A `desc` is 30 to 60 words: what it is, then material, colour and distinctive parts, then one detail. Scene light and shadows do not belong there.

**Text.**
- Each block is one `"text"` element. `text` holds the exact characters, with `\n` where a line breaks. `desc` gives the size, place, lettering and colour.
- Stack a large title at natural word breaks: long single lines lose letters.
- A sign, badge or speech bubble is an `"obj"` beside its text.

**Boxes.** `bbox` is `[y_min, x_min, y_max, x_max]`, whole numbers from 0 to 1000 on both axes, with the origin at the top left. Use it only when places were asked for, and pass `aspect` with it. Equal sides are square only on a 1:1 picture.

**Palettes.** Uppercase `#RRGGBB`: at most 16 in `style_description`, at most 5 on an element.

**Transparent background.** `background` is exactly `transparent background`, and `high_level_description` contains the words `on a transparent background`.

**Photographs.** For a natural look, ask for daylight, a neutral white balance and an ordinary framing. Do not use "warm" for the light; name the source and its colour.

## 4. The instruction caption (any picture)

One JSON object with the single key `instruction_caption`. It holds five keys, all present, in this order:

1. `high_level_instruction` (string): the whole request as one concrete sentence.
2. `content_change_instructions` (array): what is different in the result.
3. `content_that_stay_the_same` (array): what is kept.
4. `style_change_instructions` (array): changes of colour, material, light or art style. Empty if there are none.
5. `style_that_stay_the_same` (array): the style that is kept, and from which picture. Empty if nothing needs saying.

The spelling "that_stay" is the trained one. Every entry has exactly two strings: `type`, then `desc`. There are no boxes or coordinates in this caption. Do not write `target_canvas`; the node drops it.

**Types in `content_change_instructions`.** Pick the one that fits best:
- Objects: `object_add`, `object_remove`, `object_reference:object_modify`, `object_reference:object_move`.
- People: `character_add`, `character_remove`, `character_reference:character_modify` (pose, expression, clothes, looks), `character_reference:character_move`.
- Text: `text_add`, `text_remove`, `text_reference:text_modify`, `text_reference:text_move`.
- Scene: `background_variation` (same subject, other background), `background_removal`, `perspective_shift` (same scene from another viewpoint), `layout_reference` (same layout, other content).
- Small or bounded changes: `spot_change` (one element, the rest as it was), `inpainting` (one clearly bounded region).
- Look: `style_reference` (same art style on another subject), `color_palette`.
- Whole picture: `aspect_ratio_changes`, `upscale`, `resolution_changes`, and `ui_change` (a real software interface in another state).
- `general_edits`, only when none of the others fits.

The three `_remove` types are for one picture only. When several are combined, leave a thing out by not listing it.

**Types in `content_that_stay_the_same`:** `object_reference:object_same`, `character_reference:character_same`, `text_reference:text_same`, `background_reference`, `layout_reference`, `style_reference`.

**Types in `style_change_instructions`:** `style_transfer`, `style_reference`, `color_palette`.

**Types in `style_that_stay_the_same`:** `style_reference`, `color_palette`.

**Writing a `desc`.**
- One to five sentences in the active voice. Say which picture each thing comes from in the same phrase that first names it.
- Give a colour and a material for each thing that is added, and its size against something already in the picture.
- Say where it is in words from the viewer's side: top-left, center, bottom-right.
- Quote every visible word exactly, in double quotation marks, escaped as JSON needs (`\"`). Do not translate it.
- A change of look names both ends: from what, to what. A recolour or a new material has an entry in the content changes and one in the style changes.
- One reading only: no "or", "likely", "appears to be". No "there is no X" about what is gone. No promises that it "blends naturally".
- Describe only what was asked for. Everything else goes in `content_that_stay_the_same`, and nothing is in both lists.

## 5. Editing well

- **Look first.** Use look_at on the picture before writing, so the caption names what is really in it.
- **One change at a time.** Ideogram's advice: make one change, then use the result as the next source.
- **Say what stays.** List the person's identity, pose and clothes, the background and the text wherever the change comes near them.
- **Snapback** puts back the pixels an edit did not change, so they do not drift over a chain of edits. It also partly undoes a subtle change to the whole picture, such as a light regrade. For those, ask the person to switch it off on the pre-stage. It applies only to change_picture.
- **Combining.** Say what each picture gives: the person from one, the place from another, the style from a third. Give each person their own entry.

## 6. People and the cast

- **The cast.** Write @handle once, in the entry that is about them, and add only what this picture needs: pose, action, expression, place, other clothes. Elsewhere call them by their role, because each @handle writes the whole description in again. The sentence has to read correctly with "image 2 (their description)" or the description alone in its place. The node escapes the description, so the JSON stays valid.
- A cast member with a picture makes it a render with pictures, so it takes the instruction caption. One with only a description does not, and takes the image caption.
- A member with neither a picture nor a description stops the render.
- **Poses.** Name the pose as a whole ("mid-stride", "sitting cross-legged"), and how the camera sees it. Do not describe limbs, joints or fingers one by one. Mention a hand only when what it holds matters.
- **Expressions.** One clear expression, as what the mouth or the eyes do, and where the person looks.

## 7. Before you call the tool

- Pictures or not decides the caption: instruction with, image without. Prose if the magic prompt is on.
- One valid JSON object, only the keys above, under 4,000 characters.
- Pictures cited as "image N" in the right order; each cast member's @handle once.
- Every visible word exact and quoted.
- For an edit: one change, what stays the same listed, nothing in both lists, both ends of a change of look.
- One value for every property; poses named whole.
