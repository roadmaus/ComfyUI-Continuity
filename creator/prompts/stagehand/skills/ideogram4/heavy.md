# Ideogram 4.0 (heavy)

Ideogram 4.0 is Ideogram's open-weights 9.3B text-to-image model, read through a Qwen3-VL 8B text encoder. Its strengths are rendered text, graphic design and layout. It was trained on structured JSON captions and nothing else. Ideogram's guide says a plain-text prompt "will not work and will likely trigger a safety warning". What follows comes from that guide, from the instruction Ideogram publishes for turning an idea into a caption (its magic prompt), and from what the node does to the text. Where a point comes from this node rather than from Ideogram, it says so.

## 1. What Ideogram receives

- make_picture's text is the prompt, with these changes made by the node:
  - A cast member's @handle is replaced by their description, every time it is written.
  - The trigger words of any active LoRA are put at the front of `high_level_description`, or at the front of prose.
  - `{a|b}` groups are resolved by the seed, inside a caption's strings too. The same group written twice gets the same choice.
  - Text that is one valid JSON object is used as the caption, with its keys put in the trained order. Any other text is prose, and is copied whole into the summary, the background and a single element.
- Pictures given with `from` are sent, any number of them, but the published weights ignore them. Only an edit version of the weights follows them.
- There is no negative prompt and no weighting syntax.
- make_picture takes at most 4,000 characters of text, JSON included.

## 2. The caption

Send one JSON object and nothing around it: no code fence, no sentence before or after. If it does not parse, the model gets the braces as prose.

Top level, in this order, and no other keys:

- `high_level_description` (string): the summary. Optional in the schema, strongly recommended.
- `style_description` (object): optional, see section 5.
- `compositional_deconstruction` (object): required. It holds two keys, in this order:
  - `background` (string): required.
  - `elements` (array): required. Each entry is one of two kinds:
    - an object: `type` is `"obj"`, then optional `bbox`, then `desc`, then optional `color_palette`;
    - a text: `type` is `"text"`, then optional `bbox`, then `text`, then `desc`, then optional `color_palette`.

Write every field in English. Only the characters in `text` are in the language of the picture. Keep accents and non-Latin characters as they are. Inside the prose fields use single quotation marks for a quoted word, so the JSON stays valid.

Do not write an `aspect_ratio` key. The shape is make_picture's `aspect`.

## 3. Filling it in

**`high_level_description`.**
- One sentence, two at most, about 50 words at most. It starts with the subject, not with "this image shows".
- It names the subject, the medium and the overall composition. Detail belongs in the elements.

**`background`.**
- The empty place: walls, floor or ground and its state, ceiling, sky, weather, horizon, distant scenery, and the light of the whole scene.
- The ground is always here and never an element. A floor written as an element is drawn as a flat band, and people standing on it are cut off at the legs. Puddles and reflections are part of the ground.
- Nothing that could be picked up or moved: no furniture, people, vehicles, plants or loose signs, and no rows or crowds of them either. The exception is a distant, blurred crowd.
- Film grain, lens effects, paper and brush texture are not part of the place. Put them in `high_level_description` or `style_description`.

**`elements`.**
- One subject is one element. A person, an animal, a car or a building is a single entry with its parts in its `desc`, never one entry per part.
- Two subjects are two elements. So is each named object, badge, icon, line or button in a design.
- A numbered or named set (menu items, dates, steps, names) gets one element for each item. Nothing is summed up with "and so on".
- Each thing is in one place only: the background or one element. The exception is a fixed object that defines the room, such as a fireplace or a wall-sized blackboard. Mention it in `background`, and also write it as the first element, described as the primary background element.
- List them from back to front.

**`desc`.**
- 30 to 60 words. What it is comes first, then its main attributes, then one distinguishing detail.
- For an object: shape, material, colour, distinctive parts.
- Place it against something named ("on the table's right corner, in front of the laptop").
- No shadows, focus, exposure or scene light here. A viewpoint such as "from a low angle" is fine, once, on the main subject.

**Commit.** One value for every property. No "or" between two options, no "various", "such as", "maybe", "suggested". Describe what is seen, not the impression it makes: no "stunning", "luminous", "vibrant".

**Sparse requests.** Where the person said little, fill the scene with believable, specific things in the foreground, middle and back. Where they asked for minimal, empty or quiet, do not.

**Names.** Name a brand, product, character or place the person named. A description in its place gives a lookalike.

## 4. Text in the picture

- Each separate block of text is its own `"text"` element, once. `text` holds the exact characters. `desc` says the size, the place, the lettering and the colour, and does not repeat the words.
- Words the person gave are used letter for letter. If they want a poster but gave no words, ask, or write plausible ones and say so.
- Use `\n` in `text` where a line should break. Stack a large title at natural word breaks: long single-line titles lose letters.
- Lettering is one category (serif, sans-serif, script, display, monospace), one weight and one of upright or italic.
- What the text sits on is its own object: a speech bubble, a sign or a badge is an `"obj"` element beside its `"text"` element.
- Shops, streets, vehicles and packaging carry text in real life. Write the actual words for what would be readable, or the model invents lettering.

## 5. Style

**In words.** Name the medium and the style once, in `high_level_description`. A known style name is enough; technique notes on top of it add little. Without a stated medium, an everyday scene is a photograph, and a poster, cover, logo, label or interface is graphic design.

**`style_description`.** Use it when the look matters as much as the content. Its keys, in this order:
- for a photograph: `aesthetics`, `lighting`, `photo`, `medium`, `color_palette`;
- for anything else: `aesthetics`, `lighting`, `medium`, `art_style`, `color_palette`.

It holds exactly one of `photo` (lens and camera look) and `art_style`. All keys but `color_palette` are required. `medium` is a short word such as photograph, illustration, 3d_render, painting or graphic_design.

**Palettes.** `color_palette` is a list of uppercase `#RRGGBB` colours: at most 16 in `style_description`, at most 5 on an element. Include the background's colours, and the highlight and shadow colours when the light matters. Use them when the person gave exact colours; otherwise words are enough.

**Photographs.**
- For a natural look, ask for daylight and a neutral white balance, an ordinary framing and the subject off-centre. Shallow blur, rim light and a cinematic grade make it look generated, so write them only when they were asked for.
- Do not use "warm" for the light. Name the source (a candle, a street lamp) and the colour of the light it throws.

## 6. People and the cast

- One person is one element: skin tone, hair, each visible garment with its colour, expression and gaze, pose, and one distinguishing feature.
- **The cast.** Write @handle once, as the opening of that person's `desc`, and add only what this picture needs: pose, action, expression, place and what differs from their description. In `high_level_description` call them by their role ("a woman", "two riders"), because each further @handle writes the whole description in again. The node escapes the description, so the JSON stays valid.
- A member with no description goes as their picture, which the published weights ignore, and with neither the render stops. Give them a description first (change_cast).
- **Poses.** Name the pose as a whole in one phrase ("mid-stride", "sitting cross-legged"), and how the camera sees it. Do not describe limbs, joints or fingers one by one. Mention a hand only when what it holds matters.
- **Expressions.** One clear expression, as what the mouth or the eyes do, and where the person looks.
- **Several people.** One element each, each with its own place and action, so features and clothes do not swap.

## 7. Exact placement

`bbox` is optional on each element: `[y_min, x_min, y_max, x_max]`, whole numbers from 0 to 1000, with the origin at the top left. Note the order: y comes first.

- Ideogram leaves boxes out by default. Use them when the person asked for things in set places, or for a layout with several text blocks. Leave them off crowds and scattered things.
- Both axes run to 1000 whatever the shape. A box with equal sides is square only on a 1:1 picture; on a wide one it is wide. For a round or square thing, the box's width divided by its height should be the picture's height divided by its width.
- Boxes depend on the shape, so pass `aspect` with them. The pixel size does not matter.
- Give each subject a box that fits it. One oversized box invites a second copy of the subject.
- Check that a text's box has room for its lines.

## 8. Special cases

- **Transparent background.** `background` is exactly `transparent background` and nothing else, and `high_level_description` contains the words `on a transparent background`.
- **Blocked by safety filter.** A grey picture with that message is often a false alarm, mostly on prose. Write the caption in full and try again. If a full caption is blocked too, tell the person rather than rewording it to get past the filter.
- **Changing a picture.** change_picture runs, but the published 4.0 weights ignore the picture. Without an edit version of them, make the picture again with the caption changed, or tell the person that Ideogram 4.6 edits pictures.
- **Shape.** Up to 6:1. Tall for a poster, cover or phone screen; wide for a banner or landscape; "film" for a still meant as a shot's frame.

## 9. Before you call make_picture

- One valid JSON object, only the keys above, under 4,000 characters.
- The ground and sky in `background`, everything movable in `elements`, nothing in both.
- One element for each subject and for each block of text.
- Every visible word exact, in a `text` field, with line breaks where they belong.
- Each cast member's @handle once, in their own element.
- Poses named whole; one value for every property.
- `aspect` passed whenever there are boxes.
